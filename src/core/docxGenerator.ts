import JSZip from 'jszip';
import { CaseData } from './schema';
import { getEffectiveTotalAmount } from './workflow';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

function setCellText(tc: Element, text: string, doc: Document): void {
  const paragraphs = Array.from(tc.getElementsByTagNameNS(W_NS, 'p'));
  let p = paragraphs[0];
  if (!p) {
    p = doc.createElementNS(W_NS, 'w:p');
    tc.appendChild(p);
  }
  // 删除多余段落
  for (let i = 1; i < paragraphs.length; i++) {
    paragraphs[i].parentNode?.removeChild(paragraphs[i]);
  }

  // 保留首个 run 的样式 rPr（字体/字号），清除所有旧 run 内容
  const runs = Array.from(p.getElementsByTagNameNS(W_NS, 'r'));
  const existingRPr = runs[0]?.getElementsByTagNameNS(W_NS, 'rPr')[0]?.cloneNode(true) ?? null;

  for (const r of runs) {
    r.parentNode?.removeChild(r);
  }

  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const r = doc.createElementNS(W_NS, 'w:r');
    if (existingRPr) {
      r.appendChild(existingRPr.cloneNode(true));
    }
    if (idx > 0) {
      const br = doc.createElementNS(W_NS, 'w:br');
      r.appendChild(br);
    }
    const t = doc.createElementNS(W_NS, 'w:t');
    if (/^\s|\s$/.test(line)) {
      t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
    }
    t.textContent = line;
    r.appendChild(t);
    p.appendChild(r);
  });
}

function getDirectCells(tr: Element): Element[] {
  return Array.from(tr.childNodes).filter(
    (n): n is Element => n.nodeType === 1 && (n as Element).localName === 'tc'
  );
}

function cleanDeptName(rawDept: string): string {
  // 例如 "204 - 信息工程学院" -> "信息工程学院"
  return rawDept.replace(/^\d+\s*[-—_]\s*/, '').trim();
}

function formatChineseDate(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return isoDate;
  return `${m[1]}年${parseInt(m[2], 10)}月${parseInt(m[3], 10)}日`;
}

/**
 * 基于单位原版《福州职业技术学院信息工程学院快速验收单.docx》模板填充数据：
 * - 100% 保留原有表格结构、列宽、边框、字体；
 * - 根据 *项目用途 自动勾选 □科研项目 / □其他项目；
 * - 自动填入 5 行明细，超过 5 行自动克隆第 5 行结构动态扩行；
 * - 供经办人打印签字盖章后扫描覆盖回传至共享附件库。
 */
export async function generateFastAcceptanceDocx(
  templateBuffer: ArrayBuffer,
  caseData: CaseData
): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(templateBuffer);
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('模板文件缺少 word/document.xml');
  }

  const xmlString = await docXmlFile.async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');

  const tables = Array.from(doc.getElementsByTagNameNS(W_NS, 'tbl'));
  if (tables.length === 0) {
    throw new Error('模板文档中未找到主表格');
  }

  const tbl = tables[0];
  const rows = Array.from(tbl.childNodes).filter(
    (n): n is Element => n.nodeType === 1 && (n as Element).localName === 'tr'
  );

  if (rows.length < 16) {
    throw new Error(`模板表格行数异常（期望 >=16，实际 ${rows.length}）`);
  }

  const totalAmount = getEffectiveTotalAmount(caseData);
  const supplierContactLine = [caseData.supplierContact, caseData.supplierPhone]
    .filter(Boolean)
    .join(' ');
  const applicantLine = [caseData.applicantName, caseData.applicantPhone]
    .filter(Boolean)
    .join(' ');

  // R0: 采购项目
  setCellText(getDirectCells(rows[0])[1], caseData.projectName || '', doc);

  // R1: 供货时间 | 货物金额
  const r1Cells = getDirectCells(rows[1]);
  setCellText(r1Cells[1], caseData.deliveryDate ? formatChineseDate(caseData.deliveryDate) : '', doc);
  setCellText(r1Cells[3], totalAmount > 0 ? `${totalAmount.toFixed(2)}元` : '', doc);

  // R2: 供应商 | 供应商负责人、电话
  const r2Cells = getDirectCells(rows[2]);
  setCellText(r2Cells[1], caseData.supplierName || '', doc);
  setCellText(r2Cells[3], supplierContactLine, doc);

  // R3: 申购单位（盖章） | 申购项目负责人、电话
  const r3Cells = getDirectCells(rows[3]);
  setCellText(r3Cells[1], cleanDeptName(caseData.applicantDept || ''), doc);
  setCellText(r3Cells[3], applicantLine, doc);

  // R4: 采购类别（根据 *项目用途 自动勾选科研/其他）
  const isResearch = (caseData.projectUsage || '').includes('科研');
  const categoryText = isResearch
    ? '☑科研项目                  □其他项目（除科研外）'
    : '□科研项目                  ☑其他项目（除科研外）';
  setCellText(getDirectCells(rows[4])[1], categoryText, doc);

  // R6..R10 为 5 行预设明细行；若超过 5 行，在 R10 之后动态克隆插入
  const templateRow = rows[10];
  const items = caseData.items;
  const targetRows: Element[] = [rows[6], rows[7], rows[8], rows[9], rows[10]];

  if (items.length > 5) {
    const insertAnchor = rows[11];
    for (let i = 5; i < items.length; i++) {
      const cloned = templateRow.cloneNode(true) as Element;
      tbl.insertBefore(cloned, insertAnchor);
      targetRows.push(cloned);
    }
  }

  for (let i = 0; i < targetRows.length; i++) {
    const cells = getDirectCells(targetRows[i]);
    const item = items[i];
    if (item) {
      setCellText(cells[0], String(i + 1), doc);
      setCellText(cells[1], item.name || '', doc);
      setCellText(cells[2], `${item.quantity}${item.unit || ''}`, doc);
      setCellText(cells[3], Number(item.unitPrice || 0).toFixed(2), doc);
      const standardText =
        item.techParams && item.techParams !== '/' && item.techParams !== '*'
          ? item.techParams
          : item.spec && item.spec !== '/' && item.spec !== '*'
            ? item.spec
            : '符合采购技术及安全要求';
      setCellText(cells[4], standardText, doc);
      setCellText(cells[5], item.acceptanceResult || '合格', doc);
    } else {
      setCellText(cells[0], String(i + 1), doc);
      setCellText(cells[1], '', doc);
      setCellText(cells[2], '', doc);
      setCellText(cells[3], '', doc);
      setCellText(cells[4], '', doc);
      setCellText(cells[5], '', doc);
    }
  }

  // R11（原第11行，即使上面扩行，引用依然指向「总体评价及验收意见」行）
  setCellText(getDirectCells(rows[11])[1], caseData.acceptanceSummary || '验收合格。', doc);

  // 底部段落：验收时间
  if (caseData.acceptanceDate) {
    const m = caseData.acceptanceDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      const bodyParagraphs = Array.from(doc.getElementsByTagNameNS(W_NS, 'p'));
      for (const p of bodyParagraphs) {
        const full = p.textContent || '';
        if (full.includes('验收时间：')) {
          const runs = Array.from(p.getElementsByTagNameNS(W_NS, 'r'));
          const rPr = runs[0]?.getElementsByTagNameNS(W_NS, 'rPr')[0]?.cloneNode(true) ?? null;
          runs.forEach((r) => r.parentNode?.removeChild(r));
          const r = doc.createElementNS(W_NS, 'w:r');
          if (rPr) r.appendChild(rPr);
          const t = doc.createElementNS(W_NS, 'w:t');
          t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
          t.textContent = `                                    验收时间：${m[1]}年${parseInt(m[2], 10)}月${parseInt(m[3], 10)}日`;
          r.appendChild(t);
          p.appendChild(r);
          break;
        }
      }
    }
  }

  const serializer = new XMLSerializer();
  const updatedXml = serializer.serializeToString(doc);
  zip.file('word/document.xml', updatedXml);

  return zip.generateAsync({ type: 'arraybuffer' });
}
