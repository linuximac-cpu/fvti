import { DetectedField, PageInspectionResult, SharedFieldKey } from '../core/schema';
import {
  buildUniqueSelector,
  extractLabelForControl,
  FormControlElement,
  hasAsterisk,
  hasOrangeRequiredBorder,
  hasYellowRequiredBg,
  isVisible,
} from './domUtils';

/**
 * 提取主内容区/可见弹窗文本（排除左侧常驻导航菜单，防止菜单项「采购验收入库」干扰当前页判定）
 */
function extractMainContentText(): string {
  const dialogSelectors =
    '[role="dialog"], .el-dialog__body, .el-dialog, .ant-modal-content, .layui-layer-content, .modal.show';
  const visibleDialogs = Array.from(document.querySelectorAll<HTMLElement>(dialogSelectors)).filter(
    (el) => isVisible(el)
  );
  if (visibleDialogs.length > 0) {
    const dialogText = visibleDialogs.map((el) => el.innerText || el.textContent || '').join('\n');
    if (dialogText.trim().length > 0) return dialogText.slice(0, 4000);
  }

  const mainSelectors = 'main, .main-content, .app-main, .el-main, .content-wrapper, #main, form';
  const mainEls = Array.from(document.querySelectorAll<HTMLElement>(mainSelectors)).filter((el) =>
    isVisible(el)
  );
  if (mainEls.length > 0) {
    const combined = mainEls.map((el) => el.innerText || el.textContent || '').join('\n');
    if (combined.trim().length > 0) return combined.slice(0, 4000);
  }

  if (!document.body) return '';
  const clone = document.body.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('nav, aside, .sidebar, .el-menu, .el-aside, .left-menu, .menu-wrapper, [role="navigation"]')
    .forEach((n) => n.remove());
  return (clone.innerText || clone.textContent || '').slice(0, 4000);
}

/**
 * 提取当前激活的导航菜单/面包屑文本
 */
function extractActiveNavText(): string {
  const activeEls = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.el-menu-item.is-active, .is-active, .active, .el-breadcrumb, .breadcrumb, h1, h2, h3, .page-title'
    )
  ).filter((el) => isVisible(el));
  return activeEls
    .map((el) => el.innerText || el.textContent || '')
    .join(' ')
    .slice(0, 1000);
}

export function detectAdapterId(): {
  adapterId: PageInspectionResult['adapterId'];
  adapterName: string;
  subPage: string;
} {
  const url = window.location.href;
  const bodyText = (document.body?.innerText || document.body?.textContent || '').slice(0, 4000);
  const mainText = extractMainContentText();
  const activeNavText = extractActiveNavText();
  const title = document.title || '';

  if (/seeyon/i.test(url) || bodyText.includes('校内请示报告文件传阅单')) {
    let subPage = '《校内请示报告文件传阅单》详情/表单';
    if (/printForm/i.test(url)) {
      subPage = '打印预览弹窗（可采集/打印存PDF）';
    } else if (/main\.do/i.test(url) && !bodyText.includes('校内请示报告文件传阅单')) {
      subPage = '致远 OA 主页列表（请点开事项弹窗）';
    } else if (/collaboration\.do/i.test(url)) {
      subPage = '事项详情弹窗（可一键采集）';
    }
    return { adapterId: 'seeyon_oa', adapterName: '致远 OA 协同审批', subPage };
  }

  // 采购管理系统与采购验收入库同属一套系统，左侧导航栏常驻「采购验收入库」；
  // 必须依据主内容区、当前激活菜单、URL 与表单特征区分，避免把采购页误判为验收页。
  const hasProcurementStepSignal =
    mainText.includes('填写项目信息') ||
    mainText.includes('填写采购明细') ||
    mainText.includes('导入excel文件') ||
    mainText.includes('添加经费') ||
    mainText.includes('选择经费') ||
    mainText.includes('确认提交信息') ||
    mainText.includes('发起采购申请') ||
    mainText.includes('我的采购项目') ||
    mainText.includes('申购理由') ||
    activeNavText.includes('发起采购申请') ||
    activeNavText.includes('我的采购项目');

  const hasAcceptanceFormSignal =
    /(?:accept|yanshou)/i.test(url) ||
    mainText.includes('验收报告') ||
    mainText.includes('验收时间') ||
    mainText.includes('发起验收') ||
    mainText.includes('提交验收') ||
    activeNavText.includes('采购验收入库') ||
    activeNavText.includes('项目验收');

  if (hasAcceptanceFormSignal && !hasProcurementStepSignal) {
    let subPage = '项目验收填报';
    if (mainText.includes('办结通知书')) subPage = '验收办结与通知书导出';
    return { adapterId: 'acceptance', adapterName: '采购验收入库模块', subPage };
  }

  if (
    hasProcurementStepSignal ||
    bodyText.includes('采购管理系统') ||
    bodyText.includes('发起采购申请') ||
    bodyText.includes('我的采购项目')
  ) {
    let subPage = '采购管理系统';
    if (mainText.includes('填写项目信息')) subPage = 'Step 2 填写项目信息';
    else if (mainText.includes('填写采购明细') || mainText.includes('导入excel文件')) subPage = 'Step 3 填写采购明细';
    else if (mainText.includes('添加经费') || mainText.includes('选择经费')) subPage = 'Step 4 选择经费';
    else if (mainText.includes('确认提交信息')) subPage = 'Step 5 确认提交信息';
    else if (mainText.includes('我的采购项目')) subPage = '我的采购项目列表';
    return { adapterId: 'procurement', adapterName: '采购管理系统', subPage };
  }

  if (
    bodyText.includes('资产综合管理系统') ||
    bodyText.includes('资产登记管理') ||
    bodyText.includes('教育部分类号') ||
    bodyText.includes('低值耐用品') ||
    bodyText.includes('易耗品材料')
  ) {
    let subPage = '资产综合管理系统';
    if (mainText.includes('教育部分类号') || bodyText.includes('教育部分类号')) subPage = '固定/无形资产登记';
    else if (bodyText.includes('耗材打印') || bodyText.includes('已审入账单') || bodyText.includes('已审低值')) {
      subPage = '入库单打印预览';
    }
    return { adapterId: 'asset', adapterName: '普诺迪资产综合管理系统', subPage };
  }

  if (
    bodyText.includes('网上自助报账平台') ||
    bodyText.includes('日常报销') ||
    bodyText.includes('资产报销') ||
    bodyText.includes('支付信息录入') ||
    bodyText.includes('发票查验明细') ||
    bodyText.includes('网上审批单')
  ) {
    let subPage = '网上自助报账平台';
    if (mainText.includes('发票查验明细') || bodyText.includes('发票查验明细')) {
      subPage = '发票查验明细弹窗（可反采银行账号）';
    } else if (mainText.includes('新增票据录入区') || mainText.includes('价税合计')) {
      subPage = 'Step 3 税票录入与绑定';
    } else if (mainText.includes('费用明细填写') || mainText.includes('委托业务费')) {
      subPage = 'Step 2 费用明细填写';
    } else if (mainText.includes('支付方式') && mainText.includes('对公支付')) {
      subPage = 'Step 3 支付方式录入';
    } else if (mainText.includes('网上审批单')) {
      subPage = 'Step 4 提交线上审批与附件上传';
    } else if (mainText.includes('项目选择或录入')) {
      subPage = 'Step 1 经费项目选择';
    }
    return { adapterId: 'finance', adapterName: '神州浩天网上报账平台', subPage };
  }

  return {
    adapterId: 'generic',
    adapterName: '通用网页表单嗅探模式',
    subPage: title || '未预设系统页面',
  };
}

export function probeFillTargetInCurrentFrame(): {
  score: number;
  adapterId: PageInspectionResult['adapterId'];
  adapterName: string;
  fieldCount: number;
  frameUrl: string;
} {
  const { adapterId, adapterName } = detectAdapterId();
  const visibleControls = Array.from(
    document.querySelectorAll<FormControlElement>('input, textarea, select')
  ).filter((el) => {
    if (el instanceof HTMLInputElement) {
      if (['hidden', 'submit', 'button', 'reset', 'file', 'image'].includes(el.type)) return false;
    }
    return isVisible(el);
  });
  const hasVisibleEditor = Boolean(
    document.querySelector('[contenteditable="true"]') &&
      Array.from(document.querySelectorAll('[contenteditable="true"]')).some((el) => isVisible(el))
  );
  const fieldCount = visibleControls.length + (hasVisibleEditor ? 1 : 0);
  const hasVisibleDialog = Array.from(
    document.querySelectorAll('[role="dialog"], .el-dialog, .ant-modal-content, .layui-layer, .modal.show')
  ).some((el) => isVisible(el));

  let score = 0;
  if (fieldCount > 0) {
    score = (adapterId !== 'generic' ? 1000 : 100) + Math.min(fieldCount, 80) * 10 + (hasVisibleDialog ? 150 : 0);
  }
  return {
    score,
    adapterId,
    adapterName,
    fieldCount,
    frameUrl: window.location.href,
  };
}

const LABEL_TO_SUGGESTED_FIELD: {
  keywords: string[];
  field: SharedFieldKey;
  source: DetectedField['sourceCategory'];
}[] = [
  { keywords: ['项目名称', '文件标题', '关键字摘要', '备注'], field: 'projectName', source: 'prev_stage' },
  { keywords: ['经费来源'], field: 'fundingSource', source: 'prev_stage' },
  { keywords: ['申购理由', '正文'], field: 'applyReason', source: 'prev_stage' },
  { keywords: ['项目用途'], field: 'projectUsage', source: 'manual' },
  { keywords: ['申购单位', '拟稿部门'], field: 'applicantDept', source: 'system_auto' },
  { keywords: ['联系人', '拟稿人', '经手人', '报销人'], field: 'applicantName', source: 'system_auto' },
  { keywords: ['供应商', '对方单位'], field: 'supplierName', source: 'prefill' },
  { keywords: ['供应商联系人'], field: 'supplierContact', source: 'prefill' },
  { keywords: ['供应商联系电话'], field: 'supplierPhone', source: 'prefill' },
  { keywords: ['供应商地址'], field: 'supplierAddress', source: 'prefill' },
  { keywords: ['相关人员'], field: 'reviewerName', source: 'prefill' },
  { keywords: ['发票号码', '发票号'], field: 'invoiceNumber', source: 'invoice' },
  { keywords: ['开票日期', '取得日期'], field: 'invoiceDate', source: 'invoice' },
  { keywords: ['厂家', '开发方'], field: 'invoiceSeller', source: 'invoice' },
  { keywords: ['价税合计', '金额'], field: 'invoiceAmount', source: 'invoice' },
  { keywords: ['保修期限', '保修日期'], field: 'warrantyDate', source: 'computed' },
  { keywords: ['单据数'], field: 'docPageCount', source: 'computed' },
  { keywords: ['验收时间'], field: 'acceptanceDate', source: 'prefill' },
];

export function inspectCurrentFrame(): PageInspectionResult {
  const { adapterId, adapterName, subPage } = detectAdapterId();
  const controls = Array.from(
    document.querySelectorAll<FormControlElement>('input, textarea, select')
  );

  const fields: DetectedField[] = [];
  let hasFileUpload = false;

  controls.forEach((el, idx) => {
    if (el instanceof HTMLInputElement) {
      if (el.type === 'file') {
        hasFileUpload = true;
        return;
      }
      if (['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type)) {
        return;
      }
    }
    if (!isVisible(el)) return;

    const { rawText, cleanLabel, labelElement } = extractLabelForControl(el);
    const reasons: DetectedField['requiredReason'] = [];
    if (hasAsterisk(rawText) || (labelElement && hasAsterisk(labelElement.textContent || ''))) {
      reasons.push('asterisk');
    }
    if (hasYellowRequiredBg(el)) {
      reasons.push('yellow_bg');
    }
    if (hasOrangeRequiredBorder(el)) {
      reasons.push('orange_border');
    }
    if (el.required || el.getAttribute('aria-required') === 'true') {
      reasons.push('html_required');
    }
    if (cleanLabel === '相关人员' && adapterId === 'procurement') {
      reasons.push('business_default');
    }

    const suggestion = LABEL_TO_SUGGESTED_FIELD.find((s) =>
      s.keywords.some((k) => cleanLabel === k || cleanLabel.includes(k))
    );

    fields.push({
      id: `f_${idx}_${el.name || el.id || 'anon'}`,
      label: cleanLabel || `(未命名控件 #${idx + 1})`,
      name: el.name || el.id || '',
      tagName: el.tagName.toLowerCase(),
      inputType: el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase(),
      value: el.value || '',
      required: reasons.length > 0,
      requiredReason: reasons,
      selector: buildUniqueSelector(el),
      frameUrl: window.location.href,
      suggestedMapping: suggestion?.field,
      sourceCategory: suggestion?.source ?? 'manual',
    });
  });

  // 也扫描只读审批/打印表格中的「<td>标签</td><td>值</td>」（如已办结致远 OA 传阅单与打印预览弹窗）
  const READONLY_TABLE_LABELS = new Set([
    '文件标题',
    '正文',
    '日期',
    '缓急',
    '拟稿人',
    '拟稿部门',
    '项目名称',
    '申购单位',
    '联系人',
    '经费来源',
    '项目用途',
    '申购理由',
    '供应商',
    '供应商联系人',
    '供应商联系电话',
  ]);
  const existingLabels = new Set(fields.map((f) => f.label));
  const tableCells = Array.from(document.querySelectorAll<HTMLTableCellElement>('td, th'));
  tableCells.forEach((td, tIdx) => {
    if (!isVisible(td) || td.querySelector('table')) return;
    const labelText = (td.textContent || '').replace(/[：:*＊\s]+/g, '');
    if (!labelText || !READONLY_TABLE_LABELS.has(labelText) || existingLabels.has(labelText)) {
      return;
    }
    const next = td.nextElementSibling as HTMLElement | null;
    if (!next || next.querySelector('input, textarea, select')) return;
    const rawVal = (next.innerText || next.textContent || '').trim();
    if (!rawVal) return;

    const suggestion = LABEL_TO_SUGGESTED_FIELD.find((s) =>
      s.keywords.some((k) => labelText === k || labelText.includes(k))
    );
    existingLabels.add(labelText);
    fields.push({
      id: `ro_${tIdx}_${labelText}`,
      label: labelText,
      name: '',
      tagName: 'td',
      inputType: 'readonly',
      value: rawVal.slice(0, 200),
      required: false,
      requiredReason: [],
      selector: buildUniqueSelector(next),
      frameUrl: window.location.href,
      suggestedMapping: suggestion?.field,
      sourceCategory: suggestion?.source ?? 'prev_stage',
    });
  });

  // 也检测自定义附件上传按钮（如「上传文件」「电脑上传」「电脑端附件上传」）
  const uploadButtons = Array.from(document.querySelectorAll<HTMLElement>('button, a, div, span')).filter(
    (el) =>
      isVisible(el) &&
      (el.textContent?.trim() === '上传文件' ||
        el.textContent?.trim() === '电脑上传' ||
        el.textContent?.trim() === '电脑端附件上传')
  );
  if (uploadButtons.length > 0) hasFileUpload = true;

  const supportsDragDrop = Boolean(
    Array.from(document.querySelectorAll<HTMLElement>('div, section')).find(
      (el) => isVisible(el) && /拖拽|拖放|拖到此处/i.test(el.textContent || '')
    )
  );

  // 采集页面关键只读元数据（如业务编号 YB...）
  const detectedMeta: Record<string, string> = {};
  const bodyText = document.body?.innerText || '';
  const ybMatch = bodyText.match(/\b(YB\d{10,16})\b/);
  if (ybMatch) detectedMeta.financeBizNo = ybMatch[1];

  return {
    adapterId,
    adapterName,
    subPage,
    url: window.location.href,
    title: document.title || '',
    isPopupOrIframe: window.self !== window.top || window.opener !== null,
    fields,
    hasFileUpload,
    supportsDragDrop,
    detectedMeta,
  };
}
