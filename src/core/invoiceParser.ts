import { InvoiceRecord } from './schema';

export interface ParsedInvoiceResult {
  success: boolean;
  invoice: Omit<InvoiceRecord, 'id' | 'attachmentId'>;
  rawText: string;
  warnings: string[];
}

/**
 * 从电子发票 PDF 提取纯文本并解析核心字段（100% 离线本地运行）：
 * - 发票号码（优先 20 位全电/数电票号，兼容 8 位传统电子票号）
 * - 开票日期（YYYY年MM月DD日 / YYYY-MM-DD → 统一 YYYY-MM-DD）
 * - 销售方名称（作为资产系统 *厂家 / 开发方）
 * - 销售方纳税人识别号、开户行及账号
 * - 价税合计（小写金额）
 */
export async function parseInvoicePdf(
  buffer: ArrayBuffer,
  options?: { buyerNameKeyword?: string }
): Promise<ParsedInvoiceResult> {
  let rawText = '';
  try {
    const pdfjs = await import('pdfjs-dist');
    let cMapUrl: string | undefined;
    let standardFontDataUrl: string | undefined;
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
      cMapUrl = chrome.runtime.getURL('pdfjs/cmaps/');
      standardFontDataUrl = chrome.runtime.getURL('pdfjs/standard_fonts/');
    }
    const task = pdfjs.getDocument({
      data: new Uint8Array(buffer.slice(0)),
      cMapUrl,
      cMapPacked: true,
      standardFontDataUrl,
      isEvalSupported: false,
    });
    const doc = await task.promise;
    const pageTexts: string[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, 3); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      pageTexts.push(lines);
    }
    await doc.destroy();
    rawText = pageTexts.join('\n');
  } catch (err) {
    return {
      success: false,
      invoice: {
        invoiceNumber: '',
        issueDate: '',
        sellerName: '',
        totalAmount: 0,
      },
      rawText: '',
      warnings: [`PDF 文本层解析失败（可能为扫描件图片型发票），请手动补充字段：${String(err)}`],
    };
  }

  return parseInvoiceText(rawText, options);
}

/**
 * 对电子发票提取文本进行规则解析（纯函数，便于单测和兼容发票查验页文本提取）
 */
export function parseInvoiceText(
  rawText: string,
  options?: { buyerNameKeyword?: string }
): ParsedInvoiceResult {
  const normalized = rawText.replace(/\u3000/g, ' ').replace(/[ \t]+/g, ' ');
  const warnings: string[] = [];
  const buyerKeyword = (options?.buyerNameKeyword || '福州职业技术').trim();

  // 1. 发票号码（优先 20 位全电/数电票号，兼容 8 位）
  let invoiceNumber = '';
  const numLabeled =
    normalized.match(/发票号码[：:\s]*([0-9]{20}|[0-9]{8})/) ||
    normalized.match(/\b(2[0-9]{19})\b/);
  if (numLabeled) {
    invoiceNumber = numLabeled[1];
  } else {
    warnings.push('未能自动识别发票号码，请核对补充');
  }

  // 2. 发票代码（传统票才有，数电票为空）
  const codeMatch = normalized.match(/发票代码[：:\s]*([0-9]{10,12})/);
  const invoiceCode = codeMatch ? codeMatch[1] : '';

  // 3. 开票日期 -> YYYY-MM-DD
  let issueDate = '';
  const dateMatch =
    normalized.match(/开票日期[：:\s]*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/) ||
    normalized.match(/开票日期[：:\s]*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/) ||
    normalized.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (dateMatch) {
    issueDate = `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`;
  } else {
    warnings.push('未能自动识别开票日期，请核对补充');
  }

  // 4. 价税合计（小写）
  let totalAmount = 0;
  const amountMatch =
    normalized.match(/[（(]小写[）)]\s*[¥￥]?\s*([0-9]+(?:\.[0-9]{1,2})?)/) ||
    normalized.match(/价税合计[\s\S]{0,60}?[¥￥]\s*([0-9]+(?:\.[0-9]{1,2})?)/);
  if (amountMatch) {
    totalAmount = parseFloat(amountMatch[1]);
  } else {
    warnings.push('未能自动识别价税合计金额，请核对补充');
  }

  // 5. 销售方名称、税号、开户行及账号
  // 数电票常见有两处「名称：」，第一处为购买方，第二处为销售方
  let sellerName = '';
  let sellerTaxId = '';
  let sellerBankName = '';
  let sellerBankAccount = '';

  const sellerBlockMatch = normalized.match(/销[\s]*售[\s]*方[\s\S]{0,300}/);
  const searchArea = sellerBlockMatch ? sellerBlockMatch[0] : normalized;

  const sellerNameExplicit = searchArea.match(/名\s*称[：:\s]*([^\s，,；;：:]{2,50})/);
  if (sellerNameExplicit) {
    sellerName = sellerNameExplicit[1].trim();
  } else {
    // 备选：找所有「名称：xxx」，取第二个非本单位名称
    const allNames = [...normalized.matchAll(/名\s*称[：:\s]*([^\s，,；;：:]{2,50})/g)].map((m) => m[1].trim());
    const nonBuyer = buyerKeyword ? allNames.find((n) => !n.includes(buyerKeyword)) : undefined;
    if (nonBuyer) sellerName = nonBuyer;
    else if (allNames.length >= 2) sellerName = allNames[1];
  }
  if (!sellerName) {
    warnings.push('未能自动识别销售方名称（厂家），请核对补充');
  }

  const taxMatch = searchArea.match(/(?:统一社会信用代码|纳税人识别号)[/／纳税人识别号]*[：:\s]*([0-9A-Z]{15,20})/);
  if (taxMatch) {
    sellerTaxId = taxMatch[1];
  }

  const bankMatch = searchArea.match(/开户行及账号[：:\s]*([^\d\n]{4,40}?)\s*([0-9]{10,25})/);
  if (bankMatch) {
    sellerBankName = bankMatch[1].trim();
    sellerBankAccount = bankMatch[2].trim();
  }

  const success = Boolean(invoiceNumber || totalAmount > 0 || sellerName);

  return {
    success,
    invoice: {
      invoiceNumber,
      invoiceCode,
      issueDate,
      sellerName,
      sellerTaxId,
      sellerBankName,
      sellerBankAccount,
      totalAmount,
    },
    rawText,
    warnings,
  };
}
