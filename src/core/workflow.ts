import {
  AssetBucket,
  AssetTabType,
  AttachmentMeta,
  CaseData,
  ProcurementItem,
  WorkflowStageId,
} from './schema';

export type WorkflowBranchType =
  | 'pure_service'
  | 'goods_no_fixed'
  | 'mixed_no_fixed'
  | 'has_fixed_asset';

export interface AssetClassificationResult {
  bucket: AssetBucket;
  tabHint: AssetTabType | null;
  reason: string;
}

export interface WorkflowPlan {
  branch: WorkflowBranchType;
  branchLabel: string;
  needOa: boolean;
  needFastAcceptanceDoc: boolean;
  fastAcceptanceReason: string;
  needPhysicalPhoto: boolean;
  needAssetEntry: boolean;
  /** 资产与验收的推荐先后顺序 */
  orderedStages: WorkflowStageId[];
  skippedStages: WorkflowStageId[];
  financeEntry: '日常报销' | '资产报销';
  assetBuckets: {
    fixed: ProcurementItem[];
    lowValue: ProcurementItem[];
    consumable: ProcurementItem[];
  };
  hints: string[];
}

/**
 * 根据普诺迪资产系统规则，自动判定单条明细所属资产类别：
 * 1. 固定资产（含无形资产）：
 *    - 一般设备 >= 1000 元
 *    - 家具/用具 >= 500 元
 *    - 图书不论金额全部固定资产
 *    - 无形资产（软件） >= 1000 元
 * 2. 低值耐用品：200 <= 单价 < 1000（家具 < 500）且非固定资产
 * 3. 易耗品：单价 < 200
 * 4. 服务类：不入资产
 */
export function classifyProcurementItem(item: ProcurementItem): AssetClassificationResult {
  if (item.assetBucketOverride) {
    return {
      bucket: item.assetBucketOverride,
      tabHint: inferTabHint(item, item.assetBucketOverride),
      reason: '经办人手动调整分类',
    };
  }

  if (item.itemKind === 'service') {
    return {
      bucket: 'none',
      tabHint: null,
      reason: '服务类明细不进入资产入库',
    };
  }

  const price = Number(item.unitPrice) || 0;

  if (item.goodsSubType === 'book') {
    return {
      bucket: 'fixed',
      tabHint: '图书和档案',
      reason: '图书不论金额大小均入固定资产',
    };
  }

  if (item.goodsSubType === 'furniture') {
    if (price >= 500) {
      return {
        bucket: 'fixed',
        tabHint: '家具',
        reason: '家具/用具单价 ≥ 500 元，入固定资产（家具）',
      };
    }
    if (price >= 200) {
      return {
        bucket: 'low_value',
        tabHint: '低值耐用品',
        reason: '家具单价 200~500 元（不含500），入低值耐用品',
      };
    }
    return {
      bucket: 'consumable',
      tabHint: '易耗品',
      reason: '单价 < 200 元，入易耗品材料',
    };
  }

  if (item.goodsSubType === 'software') {
    if (price >= 1000) {
      return {
        bucket: 'fixed',
        tabHint: '无形资产',
        reason: '软件/无形资产单价 ≥ 1000 元，入无形资产（固定资产管理）',
      };
    }
    if (price >= 200) {
      return {
        bucket: 'low_value',
        tabHint: '低值耐用品',
        reason: '单价 200~1000 元（不含1000），入低值耐用品',
      };
    }
    return {
      bucket: 'consumable',
      tabHint: '易耗品',
      reason: '单价 < 200 元，入易耗品材料',
    };
  }

  // 默认一般设备 / 常规货物
  if (price >= 1000) {
    return {
      bucket: 'fixed',
      tabHint: '设备',
      reason: '一般设备单价 ≥ 1000 元，入固定资产（设备）',
    };
  }
  if (price >= 200) {
    return {
      bucket: 'low_value',
      tabHint: '低值耐用品',
      reason: '单价 200~1000 元（不含1000），入低值耐用品',
    };
  }
  return {
    bucket: 'consumable',
    tabHint: '易耗品',
    reason: '单价 < 200 元，入易耗品材料',
  };
}

function inferTabHint(item: ProcurementItem, bucket: AssetBucket): AssetTabType | null {
  if (bucket === 'none') return null;
  if (bucket === 'low_value') return '低值耐用品';
  if (bucket === 'consumable') return '易耗品';
  if (item.goodsSubType === 'furniture') return '家具';
  if (item.goodsSubType === 'book') return '图书和档案';
  if (item.goodsSubType === 'software') return '无形资产';
  return '设备';
}

/**
 * 计算全链路五道环节动态流转计划（严格对齐审定蓝图第一、二节）：
 * - 前置：非本部门经费走 OA，本部门经费跳过 OA。
 * - 纯服务类：需《快速验收单》签章扫描 → 验收 → 跳过入库 → 日常报销。
 * - 全货物且不含固定资产（仅低值品/易耗品）：无需实物照、免纸质快速验收单 → 先入库 → 入库单视同验收单回采购验收 → 日常报销。
 * - 货+服混合且不含固定资产：需《快速验收单》、无需实物照 → 货物部分入低值/易耗品 → 验收 → 日常报销。
 * - 含固定资产（全货物或货+服混合）：需《快速验收单》+ 实物照 → 入库（固定资产传快速验收单和实物照）→ 验收 → 资产报销。
 */
export function computeWorkflowPlan(caseData: CaseData): WorkflowPlan {
  const needOa = !caseData.isOwnDeptFunding;
  const fixed: ProcurementItem[] = [];
  const lowValue: ProcurementItem[] = [];
  const consumable: ProcurementItem[] = [];

  let hasGoods = false;
  let hasService = false;

  for (const item of caseData.items) {
    if (item.itemKind === 'service') {
      hasService = true;
    } else {
      hasGoods = true;
    }
    const cls = classifyProcurementItem(item);
    if (cls.bucket === 'fixed') fixed.push(item);
    else if (cls.bucket === 'low_value') lowValue.push(item);
    else if (cls.bucket === 'consumable') consumable.push(item);
  }

  const hasFixedAsset = fixed.length > 0;
  const hasAnyAssetGoods = fixed.length + lowValue.length + consumable.length > 0;

  let branch: WorkflowBranchType;
  let branchLabel: string;
  let needFastAcceptanceDoc: boolean;
  let fastAcceptanceReason: string;
  let needPhysicalPhoto: boolean;
  let needAssetEntry: boolean;
  let financeEntry: '日常报销' | '资产报销';
  const orderedStages: WorkflowStageId[] = [];
  const skippedStages: WorkflowStageId[] = [];
  const hints: string[] = [];

  if (needOa) {
    orderedStages.push('oa');
    hints.push('经费支出部门为非本部门：须先在致远 OA 完成《校内请示报告文件传阅单》审批并打印 PDF。');
  } else {
    skippedStages.push('oa');
    hints.push('使用本部门经费：跳过 OA 审批环节，直接进入采购管理系统。');
  }

  orderedStages.push('procurement');

  if (!hasGoods && hasService) {
    branch = 'pure_service';
    branchLabel = '纯服务类（跳过入库 → 日常报销）';
    needFastAcceptanceDoc = true;
    fastAcceptanceReason = '含服务类明细，必须填写纸质《快速验收单》签字盖章后扫描覆盖上传。';
    needPhysicalPhoto = false;
    needAssetEntry = false;
    financeEntry = '日常报销';
    orderedStages.push('acceptance', 'finance');
    skippedStages.push('asset');
    hints.push('纯服务类直接跳过资产入库，不含固定资产无需实物照，最终进入「日常报销」。');
  } else if (hasFixedAsset) {
    branch = 'has_fixed_asset';
    branchLabel = hasService
      ? '含固定资产（货+服混合 → 资产报销）'
      : '含固定资产（全货物 → 资产报销）';
    needFastAcceptanceDoc = true;
    fastAcceptanceReason = '明细涉及固定资产，资产登记页`*验收文件`必须上传签章版《快速验收单》。';
    needPhysicalPhoto = true;
    needAssetEntry = true;
    financeEntry = '资产报销';
    orderedStages.push('asset', 'acceptance', 'finance');
    hints.push('含固定资产：需准备签章版《快速验收单》和实物照片；资产入库单与办结通知书备齐后进入「资产报销」。');
  } else if (hasGoods && hasService) {
    branch = 'mixed_no_fixed';
    branchLabel = '货物+服务混合且不含固定资产（→ 日常报销）';
    needFastAcceptanceDoc = true;
    fastAcceptanceReason = '明细含服务项，必须填写纸质《快速验收单》签字盖章后扫描上传。';
    needPhysicalPhoto = false;
    needAssetEntry = hasAnyAssetGoods;
    financeEntry = '日常报销';
    orderedStages.push('asset', 'acceptance', 'finance');
    hints.push('不含固定资产：不需要实物照；货物部分录入低值品/易耗品，服务与整体通过《快速验收单》验收，最终进入「日常报销」。');
  } else {
    // 全货物且不含固定资产（或尚未添加明细时的默认展示）
    branch = 'goods_no_fixed';
    branchLabel =
      caseData.items.length === 0
        ? '待添加采购明细（添加后自动判定分支）'
        : '全货物且不含固定资产（先入库再验收 → 日常报销）';
    needFastAcceptanceDoc = false;
    fastAcceptanceReason = '5 万元以下全货物且不含固定资产，可先入资打印入库单 PDF 视同快速验收单（省略纸质验收单）。';
    needPhysicalPhoto = false;
    needAssetEntry = true;
    financeEntry = '日常报销';
    orderedStages.push('asset', 'acceptance', 'finance');
    if (caseData.items.length > 0) {
      hints.push('不含固定资产（仅低值品/易耗品）：无需实物照、免纸质《快速验收单》；先到资产系统入库导 PDF，再回采购系统上传入库单视同快速验收，最后进入「日常报销」。');
    }
  }

  return {
    branch,
    branchLabel,
    needOa,
    needFastAcceptanceDoc,
    fastAcceptanceReason,
    needPhysicalPhoto,
    needAssetEntry,
    orderedStages,
    skippedStages,
    financeEntry,
    assetBuckets: { fixed, lowValue, consumable },
    hints,
  };
}

export function calcItemsTotalAmount(items: ProcurementItem[]): number {
  const sum = items.reduce((acc, it) => acc + (Number(it.unitPrice) || 0) * (Number(it.quantity) || 0), 0);
  return Math.round(sum * 100) / 100;
}

export function calcInvoicesTotalAmount(caseData: CaseData): number {
  const sum = caseData.invoices.reduce((acc, inv) => acc + (Number(inv.totalAmount) || 0), 0);
  return Math.round(sum * 100) / 100;
}

export function getEffectiveTotalAmount(caseData: CaseData): number {
  const invSum = calcInvoicesTotalAmount(caseData);
  if (invSum > 0) return invSum;
  return calcItemsTotalAmount(caseData.items);
}

/**
 * 保修日期 = 开票日期 + 1 年（YYYY-MM-DD）
 */
export function calcWarrantyDate(issueDate: string): string {
  const m = issueDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const year = parseInt(m[1], 10) + 1;
  const month = parseInt(m[2], 10);
  let day = parseInt(m[3], 10);
  // 处理闰年 02-29 -> 02-28
  if (month === 2 && day === 29) day = 28;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * 统计财务报销 Step 2「单据数」（所有勾选计入的 PDF 页数总和）
 * - 预算明细/上级纪要：PDF 按需计入（勾选上传报销附件区即自动计入）
 * - 电子发票：由附件自身的 includeInDocCount 开关控制（用户可灵活勾选）
 */
export function calcFinanceDocPageCount(attachments: AttachmentMeta[]): {
  totalPages: number;
  pdfCount: number;
  breakdown: { fileName: string; pages: number }[];
} {
  const breakdown: { fileName: string; pages: number }[] = [];
  let totalPages = 0;

  for (const att of attachments) {
    const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
    if (!isPdf) continue;

    // 预算明细/上级纪要严格按「有上传报销附件区就计入」
    const shouldCount =
      att.kind === 'budget_or_minutes' ? att.uploadToFinanceStep4 : att.includeInDocCount;

    if (shouldCount) {
      const pages = Math.max(1, att.pageCount || 1);
      totalPages += pages;
      breakdown.push({ fileName: att.fileName, pages });
    }
  }

  return {
    totalPages,
    pdfCount: breakdown.length,
    breakdown,
  };
}

export const STAGE_LABELS: Record<WorkflowStageId, string> = {
  oa: '环节一：办公协同审批（致远OA）',
  procurement: '环节二：采购管理系统',
  asset: '环节四：资产入库（普诺迪）',
  acceptance: '环节三：采购验收入库',
  finance: '环节五：财务报销（网报）',
};
