import { readFileSync } from 'fs';
import { resolve } from 'path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { generateFastAcceptanceDocx } from '../src/core/docxGenerator';
import {
  generateProcurementExcelBuffer,
  PROCUREMENT_EXCEL_HEADERS,
  PROCUREMENT_EXCEL_SHEET_NAME,
  validateAndNormalizeItemsForExcel,
} from '../src/core/excelGenerator';
import { matchesPendingDownloadRule } from '../src/core/fileNaming';
import { parseInvoiceText } from '../src/core/invoiceParser';
import { extractFromOaDocument } from '../src/core/oaExtractor';
import {
  buildSafeFileName,
  calcFinanceCharLength,
  countPdfPagesHeuristic,
} from '../src/core/pdfUtils';
import { ALLOWED_UNITS, AttachmentMeta, createEmptyCase, ProcurementItem } from '../src/core/schema';
import { CandidateTabInfo, selectTargetTab } from '../src/core/targetResolver';
import {
  calcFinanceDocPageCount,
  calcWarrantyDate,
  classifyProcurementItem,
  computeWorkflowPlan,
} from '../src/core/workflow';

function makeItem(overrides: Partial<ProcurementItem>): ProcurementItem {
  return {
    id: `it_${Math.random().toString(36).slice(2)}`,
    name: '测试项',
    itemKind: 'goods',
    goodsSubType: 'equipment',
    unitPrice: 500,
    quantity: 1,
    brand: '',
    spec: '',
    techParams: '',
    unit: '台',
    acceptanceResult: '合格',
    ...overrides,
  };
}

describe('Workflow branching & asset classification rules', () => {
  it('classifies fixed assets, low-value goods, consumables, and services accurately', () => {
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'equipment', unitPrice: 1000 })).bucket).toBe('fixed');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'equipment', unitPrice: 999 })).bucket).toBe('low_value');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'furniture', unitPrice: 500 })).bucket).toBe('fixed');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'furniture', unitPrice: 499 })).bucket).toBe('low_value');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'book', unitPrice: 35 })).bucket).toBe('fixed');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'software', unitPrice: 1200 })).bucket).toBe('fixed');
    expect(classifyProcurementItem(makeItem({ goodsSubType: 'general', unitPrice: 40 })).bucket).toBe('consumable');
    expect(classifyProcurementItem(makeItem({ itemKind: 'service', unitPrice: 5000 })).bucket).toBe('none');
  });

  it('routes pure service items: skip asset, need fast acceptance, no physical photo, daily reimbursement', () => {
    const c = createEmptyCase({
      isOwnDeptFunding: true,
      items: [makeItem({ itemKind: 'service', name: '搬运服务', unitPrice: 2400, unit: '项' })],
    });
    const plan = computeWorkflowPlan(c);
    expect(plan.branch).toBe('pure_service');
    expect(plan.needOa).toBe(false);
    expect(plan.needFastAcceptanceDoc).toBe(true);
    expect(plan.needPhysicalPhoto).toBe(false);
    expect(plan.needAssetEntry).toBe(false);
    expect(plan.financeEntry).toBe('日常报销');
    expect(plan.skippedStages).toContain('oa');
    expect(plan.skippedStages).toContain('asset');
  });

  it('routes goods without fixed assets (only low-value/consumable): no photo, no fast acceptance, daily reimbursement', () => {
    const c = createEmptyCase({
      isOwnDeptFunding: true,
      items: [
        makeItem({ name: '软膜灯箱', unitPrice: 391, quantity: 9, unit: '平方米' }),
        makeItem({ name: '高精灯布', unitPrice: 40, quantity: 32, unit: '平方米' }),
      ],
    });
    const plan = computeWorkflowPlan(c);
    expect(plan.branch).toBe('goods_no_fixed');
    expect(plan.needFastAcceptanceDoc).toBe(false);
    expect(plan.needPhysicalPhoto).toBe(false);
    expect(plan.financeEntry).toBe('日常报销');
    expect(plan.orderedStages).toEqual(['procurement', 'asset', 'acceptance', 'finance']);
  });

  it('routes mixed goods+service without fixed assets: need fast acceptance, no photo, daily reimbursement', () => {
    const c = createEmptyCase({
      isOwnDeptFunding: false,
      items: [
        makeItem({ name: '灯布', unitPrice: 40, quantity: 10, unit: '平方米' }),
        makeItem({ itemKind: 'service', name: '安装服务', unitPrice: 800, unit: '项' }),
      ],
    });
    const plan = computeWorkflowPlan(c);
    expect(plan.branch).toBe('mixed_no_fixed');
    expect(plan.needOa).toBe(true);
    expect(plan.needFastAcceptanceDoc).toBe(true);
    expect(plan.needPhysicalPhoto).toBe(false);
    expect(plan.financeEntry).toBe('日常报销');
  });

  it('routes cases with fixed assets: need fast acceptance, need physical photo, asset reimbursement', () => {
    const c = createEmptyCase({
      isOwnDeptFunding: false,
      items: [makeItem({ name: '视频监控综合调度终端', unitPrice: 3700, quantity: 1, unit: '台' })],
    });
    const plan = computeWorkflowPlan(c);
    expect(plan.branch).toBe('has_fixed_asset');
    expect(plan.needFastAcceptanceDoc).toBe(true);
    expect(plan.needPhysicalPhoto).toBe(true);
    expect(plan.financeEntry).toBe('资产报销');
  });
});

describe('OA & electronic invoice extractors', () => {
  it('extracts projectName, budget, fundingSource, and reason from Seeyon OA sample', () => {
    const res = extractFromOaDocument({
      title: '信息工程学院关于采购视频监控综合调度终端的报告',
      body: `尊敬的领导：
信息工程学院现有44间实训室，分布于4栋楼宇。为解决上述问题，实训中心拟采购视频监控综合调度终端。
本次采购预算为4900元，拟从学校实验实训中心实训条件建设经费中列支。
妥否，请批示。
附件：视频监控综合调度终端预算.xlsx(336KB)`,
      applicantName: '林捷',
      applicantDept: '信息工程学院',
      oaDate: '2026年9月16日',
    });

    expect(res.projectName).toBe('视频监控综合调度终端采购');
    expect(res.budgetAmount).toBe(4900);
    expect(res.fundingSource).toBe('学校实验实训中心实训条件建设经费');
    expect(res.applyReason).toContain('视频监控综合调度终端');
    expect(res.applyReason).not.toContain('尊敬的领导');
    expect(res.oaDate).toBe('2026-09-16');
  });

  it('parses real electronic VAT invoice text and computes +1 year warranty date', () => {
    const sample = `电子发票（专用发票）
发票号码：26352000001187974711 开票日期：2026-05-15
购买方 名称：福州职业技术学院 纳税人识别号：12350100741652022H
价税合计（大写） 伍佰玖拾玖元整 （小写） ¥599.00
销售方 名称：福州御天科技有限公司
纳税人识别号：91350102MA32H5DQ66
开户行及账号：中国银行股份有限公司福建省分行 413078869059`;

    const parsed = parseInvoiceText(sample);
    expect(parsed.success).toBe(true);
    expect(parsed.invoice.invoiceNumber).toBe('26352000001187974711');
    expect(parsed.invoice.issueDate).toBe('2026-05-15');
    expect(parsed.invoice.sellerName).toBe('福州御天科技有限公司');
    expect(parsed.invoice.totalAmount).toBe(599);
    expect(parsed.invoice.sellerBankName).toBe('中国银行股份有限公司福建省分行');
    expect(parsed.invoice.sellerBankAccount).toBe('413078869059');
    expect(calcWarrantyDate(parsed.invoice.issueDate)).toBe('2027-05-15');
  });
});

describe('Excel batch import generator & 61-unit whitelist (JSZip OOXML, zero xlsx dep)', () => {
  it('validates units, decimal prices, fills empty placeholders with /, and writes valid xlsx preserving template', async () => {
    expect(ALLOWED_UNITS.length).toBe(61);
    const items = [
      makeItem({ name: '高精灯布', unitPrice: 40, quantity: 32, unit: '平方米', brand: '', spec: '8000*4000厘米', techParams: '' }),
      makeItem({ name: '测试小数项', unitPrice: 12.5, quantity: 2, unit: '非法单位' }),
    ];

    const check = validateAndNormalizeItemsForExcel(items);
    expect(check.hasErrors).toBe(true);
    expect(check.issues.some((i) => i.field === '*单位' && i.severity === 'error')).toBe(true);
    expect(check.issues.some((i) => i.field === '*单价' && i.severity === 'warning')).toBe(true);
    expect(check.rows[0]['*品牌']).toBe('/');
    expect(check.rows[0]['*主要技术参数']).toBe('/');

    const tplPath = resolve(__dirname, '../public/templates/procurement_items.xlsx');
    const tplNodeBuf = readFileSync(tplPath);
    const tplArrBuf = tplNodeBuf.buffer.slice(
      tplNodeBuf.byteOffset,
      tplNodeBuf.byteOffset + tplNodeBuf.byteLength
    );

    const validOut = await generateProcurementExcelBuffer([items[0]], { templateBuffer: tplArrBuf });
    expect(validOut.hasErrors).toBe(false);

    const zip = await JSZip.loadAsync(validOut.buffer);
    const wbXml = await zip.file('xl/workbook.xml')!.async('string');
    const sstXml = await zip.file('xl/sharedStrings.xml')!.async('string');
    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');

    expect(wbXml).toContain(PROCUREMENT_EXCEL_SHEET_NAME);
    for (const h of PROCUREMENT_EXCEL_HEADERS) {
      expect(sstXml).toContain(h);
    }
    expect(sstXml).toContain('高精灯布');
    expect(sstXml).toContain('8000*4000厘米');
    expect(sstXml).toContain('平方米');
    expect(sheetXml).toContain('<v>40</v>');
    expect(sheetXml).toContain('<v>32</v>');

    // 独立生成模式（无 templateBuffer）也应产出完整工作簿
    const standalone = await generateProcurementExcelBuffer([items[0]]);
    const szip = await JSZip.loadAsync(standalone.buffer);
    expect(szip.file('xl/workbook.xml')).toBeTruthy();
    expect(szip.file('xl/worksheets/sheet1.xml')).toBeTruthy();
  });
});

describe('H2 pending download rename rule validation', () => {
  it('matches only non-expired PDF downloads from the same host', () => {
    const now = 1_700_000_000_000;
    const rule = {
      targetFileName: '视频监控采购申请表.pdf',
      expiresAt: now + 60_000,
      expectedExt: '.pdf',
      sourceHost: '10.1.2.3',
    };

    expect(
      matchesPendingDownloadRule(
        rule,
        { filename: 'export.pdf', url: 'http://10.1.2.3/api/download' },
        now
      )
    ).toBe(true);

    // 非 PDF 文件拒绝改名
    expect(
      matchesPendingDownloadRule(
        rule,
        { filename: 'photo.png', mime: 'image/png', url: 'http://10.1.2.3/photo.png' },
        now
      )
    ).toBe(false);

    // 其他无关网站下载拒绝改名
    expect(
      matchesPendingDownloadRule(
        rule,
        { filename: 'other.pdf', url: 'https://example.com/other.pdf' },
        now
      )
    ).toBe(false);

    // 过期规则拒绝改名
    expect(
      matchesPendingDownloadRule(
        rule,
        { filename: 'export.pdf', url: 'http://10.1.2.3/api/download' },
        now + 120_000
      )
    ).toBe(false);
  });
});

describe('Fast Acceptance Word template generator (with dynamic row expansion)', () => {
  it('fills real fast_acceptance.docx template and clones rows when items > 5', async () => {
    const tplPath = resolve(__dirname, '../public/templates/fast_acceptance.docx');
    const tplNodeBuf = readFileSync(tplPath);
    const tplArrBuf = tplNodeBuf.buffer.slice(
      tplNodeBuf.byteOffset,
      tplNodeBuf.byteOffset + tplNodeBuf.byteLength
    );

    const items = Array.from({ length: 7 }, (_, i) =>
      makeItem({
        name: `实训设备_${i + 1}`,
        unitPrice: 1000 + i * 100,
        quantity: i + 1,
        unit: '台',
        techParams: `技术参数_${i + 1}`,
      })
    );

    const caseData = createEmptyCase({
      projectName: '智慧实训室升级采购项目',
      applicantDept: '204 - 信息工程学院',
      applicantName: '林捷',
      applicantPhone: '15394535395',
      supplierName: '福州御天科技有限公司',
      supplierContact: '张工',
      supplierPhone: '13800138000',
      projectUsage: '科研',
      deliveryDate: '2026-12-15',
      acceptanceDate: '2026-12-18',
      items,
    });

    const outBuf = await generateFastAcceptanceDocx(tplArrBuf, caseData);
    const zip = await JSZip.loadAsync(outBuf);
    const xml = await zip.file('word/document.xml')!.async('string');

    expect(xml).toContain('智慧实训室升级采购项目');
    expect(xml).toContain('福州御天科技有限公司');
    expect(xml).toContain('信息工程学院');
    expect(xml).toContain('☑科研项目');
    expect(xml).toContain('实训设备_1');
    expect(xml).toContain('实训设备_7');
    expect(xml).toContain('2026年12月18日');
  });
});

describe('Filename 50-char guardrail & finance PDF page count rules', () => {
  it('enforces <= 100 character budget (50 Chinese chars) while preserving suffix and extension', () => {
    const longTitle = '新大陆智能化产线捐赠暨新大陆人工智能与智能制造产业学院揭牌仪式及全体参会师生纪念宣传物料制作专项采购项目';
    const res = buildSafeFileName(longTitle, '固定资产入库单', '.pdf');
    expect(res.truncated).toBe(true);
    expect(res.charLength).toBeLessThanOrEqual(100);
    expect(calcFinanceCharLength(res.fileName)).toBeLessThanOrEqual(100);
    expect(res.fileName.endsWith('固定资产入库单.pdf')).toBe(true);
  });

  it('counts budget/minutes PDF pages only when uploadToFinanceStep4 is true', () => {
    const base: AttachmentMeta = {
      id: 'a1',
      caseId: 'c1',
      kind: 'procurement_application_pdf',
      fileName: '项目采购申请表.pdf',
      mimeType: 'application/pdf',
      size: 1000,
      pageCount: 2,
      status: 'ready',
      uploadToFinanceStep4: true,
      includeInDocCount: true,
      stageOrigin: 'procurement',
      createdAt: '',
      updatedAt: '',
    };
    const minutesExcluded: AttachmentMeta = {
      ...base,
      id: 'a2',
      kind: 'budget_or_minutes',
      fileName: '上级会议纪要.pdf',
      pageCount: 3,
      uploadToFinanceStep4: false,
      includeInDocCount: true, // 即使原为 true，未勾选上传报销附件区也不应计入
    };
    const minutesIncluded: AttachmentMeta = {
      ...minutesExcluded,
      id: 'a3',
      uploadToFinanceStep4: true,
    };

    expect(calcFinanceDocPageCount([base, minutesExcluded]).totalPages).toBe(2);
    expect(calcFinanceDocPageCount([base, minutesIncluded]).totalPages).toBe(5);
  });

  it('heuristically counts pages in PDF binary stream', () => {
    const fakePdf = '%PDF-1.4\n1 0 obj << /Type /Pages /Count 4 /Kids [2 0 R] >> endobj\n%%EOF';
    const buf = new TextEncoder().encode(fakePdf).buffer;
    expect(countPdfPagesHeuristic(buf)).toBe(4);
  });
});

describe('Smart target window resolver (OA popup vs Procurement main tab)', () => {
  const oaMain: CandidateTabInfo = {
    tabId: 10,
    windowId: 1,
    windowType: 'normal',
    focused: true,
    url: 'https://10-1-3-218.webvpn.fvti.cn/seeyon/main.do?method=main',
    title: '致远OA主页',
  };
  const oaPopup: CandidateTabInfo = {
    tabId: 20,
    windowId: 2,
    windowType: 'popup',
    focused: false,
    url: 'https://10-1-3-218.webvpn.fvti.cn/seeyon/collaboration/collaboration.do?method=summary',
    title: '请示报告文件传阅单',
  };
  const procMain: CandidateTabInfo = {
    tabId: 30,
    windowId: 1,
    windowType: 'normal',
    focused: true,
    url: 'https://10-1-5-100.webvpn.fvti.cn/procurement/apply',
    title: '采购管理系统 - 发起采购申请',
  };

  it('targets OA popup when user just interacted with OA popup and then clicks main window Side Panel', () => {
    const picked = selectTargetTab({
      candidates: [oaMain, oaPopup],
      lastUserAction: {
        tabId: oaPopup.tabId,
        windowId: oaPopup.windowId,
        windowType: 'popup',
        url: oaPopup.url,
        timestamp: Date.now(),
      },
    });
    expect(picked?.tabId).toBe(oaPopup.tabId);
  });

  it('targets Procurement main tab when OA popup stays open in background after user switches to Procurement', () => {
    const picked = selectTargetTab({
      candidates: [procMain, oaPopup],
      lastUserAction: {
        tabId: procMain.tabId,
        windowId: procMain.windowId,
        windowType: 'normal',
        url: procMain.url,
        timestamp: Date.now(),
      },
    });
    expect(picked?.tabId).toBe(procMain.tabId);
  });

  it('prefers focused Procurement main tab over cross-host OA popup even when no lastUserAction is recorded', () => {
    const picked = selectTargetTab({
      candidates: [procMain, oaPopup],
      lastUserAction: null,
    });
    expect(picked?.tabId).toBe(procMain.tabId);
  });

  it('prefers same-host OA popup over OA main list when no lastUserAction is recorded', () => {
    const picked = selectTargetTab({
      candidates: [oaMain, oaPopup],
      lastUserAction: null,
    });
    expect(picked?.tabId).toBe(oaPopup.tabId);
  });

  it('strictly honors explicit preferredTabId selected in dropdown', () => {
    const picked = selectTargetTab({
      candidates: [procMain, oaPopup],
      preferredTabId: oaPopup.tabId,
      lastUserAction: {
        tabId: procMain.tabId,
        windowId: procMain.windowId,
        windowType: 'normal',
        url: procMain.url,
        timestamp: Date.now(),
      },
    });
    expect(picked?.tabId).toBe(oaPopup.tabId);
  });
});
