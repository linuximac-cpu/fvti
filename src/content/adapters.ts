import { parseInvoiceText } from '../core/invoiceParser';
import { extractFromOaDocument } from '../core/oaExtractor';
import { CaseData, CustomFieldBinding, SharedFieldKey } from '../core/schema';
import { calcWarrantyDate, getEffectiveTotalAmount } from '../core/workflow';
import { CollectResult, FillPayload, FillResult } from '../shared/messages';
import {
  fillAutocompleteControl,
  fillRichTextBody,
  findControlByLabels,
  FindControlOptions,
  FormControlElement,
  isVisible,
  setControlValue,
  waitForControlByLabels,
} from './domUtils';
import { detectAdapterId } from './inspector';

function getSharedFieldValue(
  key: SharedFieldKey,
  payload: FillPayload
): string {
  const { caseData, docPageCount, selectedInvoiceIndex = 0 } = payload;
  const inv = caseData.invoices[selectedInvoiceIndex] || caseData.invoices[0];
  switch (key) {
    case 'projectName':
      return caseData.projectName;
    case 'fundingSource':
      return caseData.fundingSource;
    case 'applyReason':
      return caseData.applyReason;
    case 'projectUsage':
      return caseData.projectUsage;
    case 'applicantName':
      return caseData.applicantName;
    case 'applicantPhone':
      return caseData.applicantPhone;
    case 'applicantDept':
      return caseData.applicantDept;
    case 'supplierName':
      return caseData.supplierName;
    case 'supplierContact':
      return caseData.supplierContact;
    case 'supplierPhone':
      return caseData.supplierPhone;
    case 'supplierAddress':
      return caseData.supplierAddress;
    case 'reviewerName':
      return caseData.reviewerName;
    case 'procurementTrackingNo':
      return caseData.procurementTrackingNo;
    case 'deliveryDate':
      return caseData.deliveryDate;
    case 'acceptanceDate':
      return caseData.acceptanceDate;
    case 'acceptanceSummary':
      return caseData.acceptanceSummary;
    case 'totalAmount':
      return String(getEffectiveTotalAmount(caseData) || '');
    case 'invoiceNumber':
      return inv?.invoiceNumber || '';
    case 'invoiceDate':
      return inv?.issueDate || '';
    case 'invoiceSeller':
      return inv?.sellerName || caseData.supplierName || '';
    case 'invoiceAmount':
      return inv?.totalAmount ? String(inv.totalAmount) : '';
    case 'warrantyDate':
      return inv?.issueDate ? calcWarrantyDate(inv.issueDate) : '';
    case 'docPageCount':
      return docPageCount > 0 ? String(docPageCount) : '';
    default:
      return '';
  }
}

interface TryFillOptions extends FindControlOptions {
  onlyIfEmpty?: boolean;
}

function tryFillByLabels(
  details: FillResult['details'],
  label: string,
  candidates: string[],
  value: string,
  options?: TryFillOptions
): boolean {
  if (!value) {
    details.push({ label, value: '', status: 'skipped', reason: '共享数据为空' });
    return false;
  }
  const ctrl = findControlByLabels(candidates, options ?? document);
  if (!ctrl) {
    return false;
  }
  if (options?.onlyIfEmpty && ctrl.value.trim() !== '') {
    details.push({ label, value, status: 'skipped', reason: '页面已有值，按偏好不覆盖' });
    return false;
  }
  const ok = setControlValue(ctrl, value);
  details.push({
    label,
    value,
    status: ok ? 'filled' : 'failed',
    reason: ok ? undefined : '控件禁用或选项不匹配',
  });
  return ok;
}

async function tryFillAutocompleteByLabels(
  details: FillResult['details'],
  label: string,
  candidates: string[],
  value: string,
  options?: TryFillOptions
): Promise<boolean> {
  if (!value) {
    details.push({ label, value: '', status: 'skipped', reason: '共享数据为空' });
    return false;
  }
  const ctrl = findControlByLabels(candidates, options ?? document);
  if (!ctrl) {
    return false;
  }
  if (options?.onlyIfEmpty && ctrl.value.trim() !== '') {
    details.push({ label, value, status: 'skipped', reason: '页面已有值，按偏好不覆盖' });
    return false;
  }
  const res = await fillAutocompleteControl(ctrl, value);
  details.push({
    label,
    value,
    status: res.ok ? 'filled' : 'failed',
    reason: res.reason,
  });
  return res.ok;
}

/**
 * 财务报销 Step 2：在「费用明细填写」表格定位目标子项目行（默认：委托业务费，或当前聚焦行）
 */
function fillFinanceExpenseRow(
  details: FillResult['details'],
  payload: FillPayload
): number {
  let filled = 0;
  const targetRowName = payload.caseData.financeExpenseRow || '委托业务费';
  const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>('tr'));

  // 优先取用户当前已聚焦的输入框所在行，其次按行名匹配「委托业务费」
  const activeTr = document.activeElement?.closest('tr') as HTMLTableRowElement | null;
  let targetTr: HTMLTableRowElement | null = null;

  if (activeTr && activeTr.querySelectorAll('input[type="text"], input:not([type])').length >= 3) {
    targetTr = activeTr;
  } else {
    targetTr =
      rows.find(
        (tr) =>
          isVisible(tr) &&
          (tr.textContent || '').includes(targetRowName) &&
          tr.querySelectorAll('input').length >= 3
      ) || null;
  }

  if (!targetTr) return 0;

  const inputs = Array.from(
    targetTr.querySelectorAll<HTMLInputElement>('input[type="text"], input[type="number"], input:not([type])')
  ).filter((i) => isVisible(i));

  if (inputs.length >= 3) {
    const summaryVal = payload.caseData.projectName;
    const docCountVal = payload.docPageCount > 0 ? String(payload.docPageCount) : '';
    const amountVal = getEffectiveTotalAmount(payload.caseData);

    if (summaryVal && setControlValue(inputs[0], summaryVal)) {
      filled++;
      details.push({ label: `${targetRowName}-关键字摘要`, value: summaryVal, status: 'filled' });
    }
    if (docCountVal && setControlValue(inputs[1], docCountVal)) {
      filled++;
      details.push({ label: `${targetRowName}-单据数(PDF总页数)`, value: docCountVal, status: 'filled' });
    }
    if (amountVal > 0 && setControlValue(inputs[2], String(amountVal))) {
      filled++;
      details.push({ label: `${targetRowName}-金额`, value: String(amountVal), status: 'filled' });
    }
  }

  return filled;
}

/**
 * 合并全局预设自定义绑定与事项历史自定义绑定（按 hostPattern + selector 去重，全局优先）
 */
function mergeCustomBindings(payload: FillPayload): CustomFieldBinding[] {
  const seen = new Set<string>();
  const out: CustomFieldBinding[] = [];
  for (const b of [...(payload.presets.customBindings || []), ...(payload.caseData.customBindings || [])]) {
    const key = `${b.hostPattern}::${b.selector}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
}

/**
 * 执行当前 Frame 的智能填报（站点适配器 + 用户自定义嗅探绑定）
 */
export async function fillCurrentFrame(payload: FillPayload): Promise<FillResult> {
  const { adapterId, adapterName } = detectAdapterId();
  const details: FillResult['details'] = [];
  const { caseData, presets, selectedItemIndex = 0, selectedInvoiceIndex = 0, selectedFundingCardId } = payload;

  if (payload.mode !== 'custom_only') {
    if (adapterId === 'seeyon_oa') {
      tryFillByLabels(details, '文件标题', ['文件标题'], caseData.oaTitle || caseData.projectName);
      const bodyText = caseData.oaBody || caseData.applyReason;
      if (bodyText) {
        const bodyRes = await fillRichTextBody(bodyText);
        if (bodyRes.ok || bodyRes.mode === 'clipboard') {
          details.push({
            label: '正文',
            value: bodyText.slice(0, 40),
            status: bodyRes.ok ? 'filled' : 'failed',
            reason: bodyRes.reason,
          });
        }
      }
    } else if (adapterId === 'procurement') {
      // Step 2 项目信息
      tryFillByLabels(details, '*项目名称', ['项目名称', '采购内容的简写'], caseData.projectName);
      tryFillByLabels(details, '*经费来源', ['经费来源'], caseData.fundingSource);
      tryFillByLabels(details, '*申购理由', ['申购理由'], caseData.applyReason);
      await tryFillAutocompleteByLabels(
        details,
        '*供应商',
        ['供应商', '供应商名称'],
        caseData.supplierName,
        { excludeKeywords: ['联系人', '电话', '地址', '账号', '银行'] }
      );
      tryFillByLabels(details, '*供应商联系人', ['供应商联系人'], caseData.supplierContact);
      tryFillByLabels(details, '*供应商联系电话', ['供应商联系电话'], caseData.supplierPhone);
      tryFillByLabels(details, '供应商地址', ['供应商地址'], caseData.supplierAddress);

      // Step 4 经费弹窗（仅当用户显式指定常用经费卡时快捷预填；不填也不校验 *本次使用）
      if (selectedFundingCardId) {
        const card = presets.fundingCards.find((c) => c.id === selectedFundingCardId);
        if (card) {
          tryFillByLabels(details, '经费账号', ['经费账号'], card.accountNo);
          tryFillByLabels(details, '经费名称', ['经费名称'], card.fundName);
          await tryFillAutocompleteByLabels(details, '*经费主管部门', ['经费主管部门'], card.department);
          await tryFillAutocompleteByLabels(details, '*经费负责人', ['经费负责人'], card.owner, {
            excludeKeywords: ['电话'],
          });
        }
      }

      // Step 5 相关人员（业务一般必填，如部门副职）
      await tryFillAutocompleteByLabels(
        details,
        '相关人员（部门副职）',
        ['相关人员', '支持输入职工号或姓名'],
        caseData.reviewerName
      );
    } else if (adapterId === 'acceptance') {
      tryFillByLabels(details, '*验收时间', ['验收时间'], caseData.acceptanceDate);
    } else if (adapterId === 'asset') {
      const item = caseData.items[selectedItemIndex];
      const inv = caseData.invoices[selectedInvoiceIndex] || caseData.invoices[0];
      if (item) {
        const subtotal = Math.round(Number(item.unitPrice) * Number(item.quantity) * 100) / 100;
        // 兼容不同页签字段别名：台件 / 批量
        tryFillByLabels(details, '*台件 / *批量', ['台件', '批量', '数量'], String(item.quantity));
        tryFillByLabels(details, '*资产名称', ['资产名称', '耗材名称'], item.name);
        tryFillByLabels(details, '*单价(元)', ['单价(元)', '单价'], String(item.unitPrice));
        tryFillByLabels(details, '*金额(元)', ['金额(元)', '金额'], String(subtotal), {
          excludeKeywords: ['单价', '合同'],
        });
        tryFillByLabels(details, '*品牌', ['品牌'], item.brand || '*');
        tryFillByLabels(details, '*规格/型号', ['规格/型号', '规格型号', '型号/规格'], item.spec || '/');
      }

      // 厂家（软件页签叫 开发方），从发票销售方优先，兼容供应商；明确不填「销售商/电话」
      const manufacturer = inv?.sellerName || caseData.supplierName;
      tryFillByLabels(details, '*厂家 / *开发方', ['厂家', '开发方'], manufacturer, {
        excludeKeywords: ['销售商', '电话'],
      });
      if (inv?.issueDate) {
        tryFillByLabels(details, '*取得日期', ['取得日期'], inv.issueDate);
        tryFillByLabels(details, '*保修期限(开票+1年)', ['保修期限', '保修日期'], calcWarrantyDate(inv.issueDate));
      }
      if (inv?.invoiceNumber) {
        tryFillByLabels(details, '*发票号', ['发票号'], inv.invoiceNumber);
      }

      tryFillByLabels(details, '*经手人', ['经手人'], caseData.applicantName, {
        excludeKeywords: ['电话'],
      });
      // 5 万元以下一般无合同（M8：不再局限于 under_10k）
      const totalAmount = getEffectiveTotalAmount(caseData);
      if (caseData.budgetTier !== 'over_100k' && (totalAmount === 0 || totalAmount < 50000)) {
        tryFillByLabels(details, '*是否有合同', ['是否有合同'], '否');
      }
      // 备注填入项目名称
      tryFillByLabels(details, '备注', ['备注'], caseData.projectName);

      // 若用户保存了常用资产偏好（可选快捷记忆），仅在对应栏为空时填入（M9）
      const prefs = presets.assetPrefs;
      if (prefs.useDept) {
        await tryFillAutocompleteByLabels(details, '*使用单位(常用)', ['使用单位'], prefs.useDept, {
          onlyIfEmpty: true,
        });
      }
      if (prefs.storageLocation) {
        await tryFillAutocompleteByLabels(details, '*存放地(常用)', ['存放地'], prefs.storageLocation, {
          onlyIfEmpty: true,
        });
      }
      if (prefs.userName) {
        await tryFillAutocompleteByLabels(
          details,
          '*使用人/管理人(常用)',
          ['使用人', '管理人'],
          prefs.userName,
          { onlyIfEmpty: true, excludeKeywords: ['电话', '单位'] }
        );
      }
    } else if (adapterId === 'finance') {
      // Step 2 费用明细填写（委托业务费 / 当前聚焦行）
      fillFinanceExpenseRow(details, payload);

      // Step 3 税票录入（发票号码、开票日期、动态出现的 *价税合计）
      const inv = caseData.invoices[selectedInvoiceIndex] || caseData.invoices[0];
      if (inv) {
        const filledNum = tryFillByLabels(
          details,
          '发票号码',
          ['发票号码', '请输入发票号码'],
          inv.invoiceNumber
        );
        tryFillByLabels(details, '开票日期', ['开票日期', '请选择开票日期'], inv.issueDate);

        // H6: 严格禁止把价税合计写进「校验码」；输入 20 位全电发票号后用 MutationObserver 等待「价税合计」出现
        if (inv.totalAmount) {
          const amountCtrl = filledNum
            ? await waitForControlByLabels(['价税合计'], 2500)
            : findControlByLabels(['价税合计']);
          if (amountCtrl) {
            const ok = setControlValue(amountCtrl, String(inv.totalAmount));
            details.push({
              label: '*价税合计',
              value: String(inv.totalAmount),
              status: ok ? 'filled' : 'failed',
              reason: ok ? undefined : '控件禁用',
            });
          } else if (filledNum) {
            details.push({
              label: '*价税合计',
              value: String(inv.totalAmount),
              status: 'failed',
              reason: '等待「*价税合计」栏动态出现超时（未写入校验码栏，请手动补填）',
            });
          }
        }

        // Step 3 对公支付辅助回填（如果收款信息栏可见）
        if (inv.sellerName || caseData.supplierName) {
          tryFillByLabels(details, '对方单位', ['对方单位'], inv.sellerName || caseData.supplierName);
        }
        if (inv.sellerBankName) {
          tryFillByLabels(details, '对方银行', ['对方银行'], inv.sellerBankName);
        }
        if (inv.sellerBankAccount) {
          tryFillByLabels(details, '对方账号', ['对方账号'], inv.sellerBankAccount);
        }
      }
    }
  }

  // 执行当前域名下的自定义字段绑定（支持未来 1 万以上变体 / 待补全验收页 / 资产报销页）
  const host = window.location.hostname;
  for (const binding of mergeCustomBindings(payload)) {
    if (binding.mode === 'collect') continue;
    if (binding.hostPattern && !host.includes(binding.hostPattern)) continue;
    try {
      const el = document.querySelector<FormControlElement>(binding.selector);
      if (!el || !isVisible(el)) continue;
      const val = getSharedFieldValue(binding.sharedFieldKey, payload);
      if (!val) continue;
      const ok = setControlValue(el, val);
      details.push({
        label: `[自定义] ${binding.labelText}`,
        value: val,
        status: ok ? 'filled' : 'failed',
      });
    } catch {
      // ignore invalid selector
    }
  }

  const filledCount = details.filter((d) => d.status === 'filled').length;
  return {
    success: filledCount > 0,
    adapterName,
    filledCount,
    details,
    frameUrl: window.location.href,
  };
}

function readByLabels(labels: string[], options?: FindControlOptions): string {
  const ctrl = findControlByLabels(labels, options ?? document);
  if (ctrl) {
    if (ctrl instanceof HTMLSelectElement) {
      return ctrl.options[ctrl.selectedIndex]?.text?.trim() || ctrl.value || '';
    }
    return ctrl.value?.trim() || '';
  }

  // 兼容只读打印页/表格页（<td>标签</td><td>值</td>），跳过外层嵌套布局表格并优先使用 innerText 保留正文换行
  const tds = Array.from(document.querySelectorAll<HTMLElement>('td, th'));
  for (const td of tds) {
    if (td.querySelector('table')) continue;
    const txt = (td.textContent || '').replace(/[：:*＊\s]+/g, '');
    if (labels.some((l) => txt === l.replace(/[：:*＊\s]+/g, ''))) {
      const next = td.nextElementSibling as HTMLElement | null;
      if (!next) continue;
      const val = (next.innerText || next.textContent || '').trim();
      if (val) return val;
    }
  }
  return '';
}

/**
 * 从当前业务页面一键采集共享数据（自动适配 4 个系统 + 发票查验明细反采 + 自定义绑定）
 */
export function collectCurrentFrame(caseData: CaseData): CollectResult {
  const { adapterId, adapterName } = detectAdapterId();
  const collected: CollectResult['collected'] = {};
  const summary: string[] = [];

  if (adapterId === 'seeyon_oa') {
    const oaTitle = readByLabels(['文件标题']);
    let oaBody = readByLabels(['正文']);
    if (!oaBody) {
      const editable = Array.from(
        document.querySelectorAll<HTMLElement>('[contenteditable="true"], .edui-body-container')
      ).find((el) => isVisible(el));
      if (editable) oaBody = (editable.innerText || editable.textContent || '').trim();
    }
    let applicantName = readByLabels(['拟稿人', '发起人']);
    const applicantDept = readByLabels(['拟稿部门', '发起部门']);
    const oaDate = readByLabels(['日期']);

    // 兼容致远 OA 已发详情弹窗顶部栏格式（如「林捷 2026-09-16 16:52」）
    if (!applicantName) {
      const headerText = (document.body?.innerText || document.body?.textContent || '').slice(0, 600);
      const authorMatch = headerText.match(/(?:^|\n)\s*([\u4e00-\u9fa5]{2,4})\s+20\d{2}-\d{2}-\d{2}/);
      if (authorMatch) {
        applicantName = authorMatch[1];
      }
    }

    if (oaTitle || oaBody) {
      const extracted = extractFromOaDocument({
        title: oaTitle,
        body: oaBody,
        applicantName,
        applicantDept,
        oaDate,
      });
      collected.oaTitle = oaTitle;
      collected.oaBody = oaBody;
      if (extracted.applicantName) collected.applicantName = extracted.applicantName;
      if (extracted.applicantDept) collected.applicantDept = extracted.applicantDept;
      if (extracted.oaDate) collected.oaDate = extracted.oaDate;
      collected.oaExtracted = {
        projectName: extracted.projectName,
        budgetAmount: extracted.budgetAmount,
        fundingSource: extracted.fundingSource,
        applyReason: extracted.applyReason,
      };
      summary.push(`已从致远 OA 提取标题、正文及拟稿信息（待确认：项目名称「${extracted.projectName}」）`);
    }
  } else if (adapterId === 'procurement') {
    const projectName = readByLabels(['项目名称']);
    const applicantDept = readByLabels(['申购单位']);
    const contactRaw = readByLabels(['联系人'], { excludeKeywords: ['供应商'] });
    const fundingSource = readByLabels(['经费来源']);
    const projectUsage = readByLabels(['项目用途']);
    const supplierName = readByLabels(['供应商', '供应商名称'], {
      excludeKeywords: ['联系人', '电话', '地址', '账号', '银行'],
    });
    const supplierContact = readByLabels(['供应商联系人']);
    const supplierPhone = readByLabels(['供应商联系电话']);
    const supplierAddress = readByLabels(['供应商地址']);
    const applyReason = readByLabels(['申购理由']);
    const reviewerName = readByLabels(['相关人员']);

    if (projectName) {
      collected.projectName = projectName;
      summary.push(`项目名称：${projectName}`);
    }
    if (applicantDept) {
      collected.applicantDept = applicantDept;
      summary.push(`申购单位：${applicantDept}`);
    }
    if (contactRaw) {
      const phoneMatch = contactRaw.match(/1\d{10}/);
      if (phoneMatch) {
        collected.applicantPhone = phoneMatch[0];
        collected.applicantName = contactRaw.replace(phoneMatch[0], '').trim();
      } else {
        collected.applicantName = contactRaw;
      }
      summary.push(`联系人：${contactRaw}`);
    }
    if (fundingSource) {
      collected.fundingSource = fundingSource;
      summary.push(`经费来源：${fundingSource}`);
    }
    if (projectUsage) {
      collected.projectUsage = projectUsage;
      summary.push(`项目用途：${projectUsage}`);
    }
    if (supplierName) {
      collected.supplierName = supplierName;
      summary.push(`供应商：${supplierName}`);
    }
    if (supplierContact) collected.supplierContact = supplierContact;
    if (supplierPhone) collected.supplierPhone = supplierPhone;
    if (supplierAddress) collected.supplierAddress = supplierAddress;
    if (applyReason) collected.applyReason = applyReason;
    if (reviewerName) collected.reviewerName = reviewerName;

    // 尝试采集「我的采购项目」列表中的追踪号（仅在项目名匹配或列表仅有 1 条含追踪号的行时采集，防止无项目名误抓首行）
    const rows = Array.from(document.querySelectorAll('tr'));
    const trackRows = rows
      .map((tr) => {
        const txt = tr.textContent || '';
        const m = txt.match(/\b(20\d{10})\b/);
        return m ? { txt, trackingNo: m[1] } : null;
      })
      .filter((x): x is { txt: string; trackingNo: string } => Boolean(x));

    const projectKey = (collected.projectName || caseData.projectName || '').trim().slice(0, 6);
    const matchedTrackRow = projectKey
      ? trackRows.find((r) => r.txt.includes(projectKey))
      : trackRows.length === 1
        ? trackRows[0]
        : undefined;

    if (matchedTrackRow) {
      collected.procurementTrackingNo = matchedTrackRow.trackingNo;
      summary.push(`采购追踪号：${matchedTrackRow.trackingNo}`);
    }

    // 若在 Step 4 弹窗，可顺手采集为本地「常用经费卡」（不采集 *本次使用）
    const accNo = readByLabels(['经费账号']);
    const fundName = readByLabels(['经费名称']);
    const dept = readByLabels(['经费主管部门']);
    const owner = readByLabels(['经费负责人'], { excludeKeywords: ['电话'] });
    if (accNo || fundName || dept || owner) {
      collected.detectedFundingCard = {
        accountNo: accNo,
        fundName,
        department: dept,
        owner,
      };
      summary.push(`捕获采购常用经费卡（${fundName || accNo || dept}），未采集「本次使用」`);
    }
  } else if (adapterId === 'asset') {
    const bodyText = document.body?.innerText || document.body?.textContent || '';
    const nos = [...bodyText.matchAll(/\b((?:DJ|DD|CR)\d{8,12})\b/g)].map((m) => m[1]);
    if (nos.length > 0) {
      const unique = Array.from(new Set(nos)).slice(0, 10);
      collected.detectedAssetEntryNos = unique;
      summary.push(`捕获资产入库单号：${unique.join('、')}`);
    }
  } else if (adapterId === 'finance') {
    const bodyText = document.body?.innerText || document.body?.textContent || '';
    const yb = bodyText.match(/\b(YB\d{10,16})\b/);
    if (yb) {
      collected.financeBizNo = yb[1];
      summary.push(`报销业务编号：${yb[1]}`);
    }

    // 如果当前处于「发票查验明细」弹窗，反向解析销售方开户行/账号/税号供对公支付使用！
    if (bodyText.includes('发票查验明细') || bodyText.includes('开户行及账号')) {
      const parsed = parseInvoiceText(bodyText);
      if (parsed.success) {
        collected.invoiceParsedFromVerify = {
          invoiceNumber: parsed.invoice.invoiceNumber,
          issueDate: parsed.invoice.issueDate,
          sellerName: parsed.invoice.sellerName,
          sellerTaxId: parsed.invoice.sellerTaxId,
          sellerBankName: parsed.invoice.sellerBankName,
          sellerBankAccount: parsed.invoice.sellerBankAccount,
          totalAmount: parsed.invoice.totalAmount,
        };
        summary.push(
          `从发票查验明细反采：${parsed.invoice.sellerName || '销售方'} ${parsed.invoice.sellerBankName || ''} ${parsed.invoice.sellerBankAccount || ''}`.trim()
        );
      }
    }
  }

  return {
    success: summary.length > 0,
    adapterName,
    collected,
    summary,
    frameUrl: window.location.href,
  };
}
