export type WorkflowStageId = 'oa' | 'procurement' | 'asset' | 'acceptance' | 'finance';

export type StageState = 'pending' | 'in_progress' | 'done' | 'skipped';

export type ItemKind = 'goods' | 'service';

export type GoodsSubType = 'equipment' | 'furniture' | 'book' | 'software' | 'general';

export type AssetBucket = 'fixed' | 'low_value' | 'consumable' | 'none';

export type AssetTabType = '设备' | '家具' | '软件' | '图书和档案' | '无形资产' | '低值耐用品' | '易耗品';

export type AttachmentKind =
  | 'oa_approval_pdf'
  | 'budget_or_minutes'
  | 'procurement_excel'
  | 'procurement_application_pdf'
  | 'fast_acceptance_draft'
  | 'fast_acceptance_signed_pdf'
  | 'invoice_original'
  | 'physical_photo'
  | 'asset_fixed_pdf'
  | 'asset_low_value_pdf'
  | 'asset_consumable_pdf'
  | 'completion_notice_pdf'
  | 'other';

export type AttachmentStatus = 'draft' | 'awaiting_sign' | 'signed' | 'ready' | 'uploaded';

export const ALLOWED_UNITS: readonly string[] = [
  '项', '台', '瓶', '套', '件', '组', '个', '张', '打', '卷',
  '袋', '把', '包', '本', '尺', '寸', '斗', '堵', '吨', '朵',
  '方', '根', '公斤', '罐', '盒', '架', '斤', '颗', '口', '辆',
  '枚', '面', '匹', '片', '升', '丝', '条', '月', '丈', '支',
  '只', '年', '箱', '桶', '萝', '令', '双', '米', '克', '千克',
  '平方米', '提', '粒', '盘', '批', '人', '次', '块', '幅', '付', '对',
];

export interface ProcurementItem {
  id: string;
  name: string;
  itemKind: ItemKind;
  goodsSubType: GoodsSubType;
  unitPrice: number;
  quantity: number;
  brand: string;
  spec: string;
  techParams: string;
  unit: string;
  acceptanceResult: string;
  assetBucketOverride?: AssetBucket;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  invoiceCode?: string;
  issueDate: string; // YYYY-MM-DD
  sellerName: string;
  sellerTaxId?: string;
  sellerBankName?: string;
  sellerBankAccount?: string;
  sellerBankRegion?: string;
  sellerAddressPhone?: string;
  totalAmount: number;
  taxAmount?: number;
  amountWithoutTax?: number;
  attachmentId?: string;
}

export interface AttachmentMeta {
  id: string;
  caseId: string;
  kind: AttachmentKind;
  fileName: string;
  mimeType: string;
  size: number;
  pageCount: number; // PDF 页数；非 PDF 为 0
  status: AttachmentStatus;
  uploadToFinanceStep4: boolean; // 是否在财务报销 Step 4 附件弹窗上传
  includeInDocCount: boolean; // 是否计入财务报销 Step 2「单据数」
  stageOrigin: WorkflowStageId | 'pre';
  createdAt: string;
  updatedAt: string;
  note?: string;
}

export interface CustomFieldBinding {
  id: string;
  hostPattern: string;
  pageKeyword?: string;
  labelText: string;
  selector: string;
  sharedFieldKey: SharedFieldKey;
  mode: 'fill' | 'collect' | 'both';
}

export type SharedFieldKey =
  | 'projectName'
  | 'fundingSource'
  | 'applyReason'
  | 'projectUsage'
  | 'applicantName'
  | 'applicantPhone'
  | 'applicantDept'
  | 'supplierName'
  | 'supplierContact'
  | 'supplierPhone'
  | 'supplierAddress'
  | 'reviewerName'
  | 'procurementTrackingNo'
  | 'deliveryDate'
  | 'acceptanceDate'
  | 'acceptanceSummary'
  | 'totalAmount'
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'invoiceSeller'
  | 'invoiceAmount'
  | 'warrantyDate'
  | 'docPageCount';

export interface CaseData {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** 前置分支：经费支出部门是否为本部门（true=直接进采购，false=先走致远OA） */
  isOwnDeptFunding: boolean;
  /** 预算档位（首版聚焦 1 万以下直购备案，预留 1万以上扩展） */
  budgetTier: 'under_10k' | '10k_to_100k' | 'over_100k';
  projectName: string;
  shortName: string;
  fundingSource: string;
  applyReason: string;
  projectUsage: string; // 如 教学 / 科研 / 行政
  needSecretaryApproval: 'yes' | 'no' | '';
  applicantName: string;
  applicantPhone: string;
  applicantDept: string;
  oaTitle: string;
  oaBody: string;
  oaDate: string;
  supplierName: string;
  supplierContact: string;
  supplierPhone: string;
  supplierAddress: string;
  /** 采购 Step 5 相关人员（如部门副职，业务一般必填） */
  reviewerName: string;
  procurementTrackingNo: string;
  procurementSubmitDate: string;
  deliveryDate: string;
  acceptanceDate: string;
  acceptanceSummary: string;
  financeBizNo: string;
  financeExpenseRow: string; // 默认：委托业务费
  assetEntryNos: string[];
  items: ProcurementItem[];
  invoices: InvoiceRecord[];
  stageStatus: Record<WorkflowStageId, StageState>;
  /** @deprecated 兼容历史数据，新绑定统一存储在 PresetLibraries.customBindings */
  customBindings: CustomFieldBinding[];
}

export interface SupplierPreset {
  id: string;
  name: string;
  contact: string;
  phone: string;
  address?: string;
  bankName?: string;
  bankAccount?: string;
  bankRegion?: string;
}

export interface FundingCardPreset {
  id: string;
  accountNo: string;
  fundName: string;
  department: string;
  owner: string;
}

export interface AssetPrefsPreset {
  useDept: string;
  eduCategoryCode: string;
  fundSubject: string;
  useDirection: string;
  userName: string;
  storageLocation: string;
}

export interface PresetLibraries {
  suppliers: SupplierPreset[];
  fundingCards: FundingCardPreset[]; // 仅采购 Step 4 快捷预填
  reviewers: string[]; // 采购 Step 5 副职领导、验收人、网报增补审批人
  assetPrefs: AssetPrefsPreset;
  /** 全局跨事项共享的自定义字段绑定（按站点 hostPattern 区分） */
  customBindings?: CustomFieldBinding[];
  /** 发票解析时用于排除本单位的购买方关键字（默认：福州职业技术） */
  buyerNameKeyword?: string;
}

export interface DetectedField {
  id: string;
  label: string;
  name: string;
  tagName: string;
  inputType: string;
  value: string;
  required: boolean;
  requiredReason: ('asterisk' | 'yellow_bg' | 'orange_border' | 'html_required' | 'business_default')[];
  selector: string;
  frameUrl: string;
  isAttachmentArea?: boolean;
  suggestedMapping?: SharedFieldKey;
  sourceCategory?: 'system_auto' | 'prefill' | 'prev_stage' | 'invoice' | 'computed' | 'manual';
}

export interface PageInspectionResult {
  adapterId: 'seeyon_oa' | 'procurement' | 'acceptance' | 'asset' | 'finance' | 'generic';
  adapterName: string;
  subPage: string;
  url: string;
  title: string;
  isPopupOrIframe: boolean;
  fields: DetectedField[];
  hasFileUpload: boolean;
  supportsDragDrop: boolean;
  detectedMeta?: Record<string, string>;
}

export function createEmptyCase(partial?: Partial<CaseData>): CaseData {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  return {
    id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
    updatedAt: now,
    isOwnDeptFunding: true,
    budgetTier: 'under_10k',
    projectName: '',
    shortName: '',
    fundingSource: '',
    applyReason: '',
    projectUsage: '教学',
    needSecretaryApproval: '',
    applicantName: '',
    applicantPhone: '',
    applicantDept: '',
    oaTitle: '',
    oaBody: '',
    oaDate: today,
    supplierName: '',
    supplierContact: '',
    supplierPhone: '',
    supplierAddress: '',
    reviewerName: '',
    procurementTrackingNo: '',
    procurementSubmitDate: '',
    deliveryDate: today,
    acceptanceDate: today,
    acceptanceSummary: '按要求完成供货及服务，经查验符合要求，验收合格。',
    financeBizNo: '',
    financeExpenseRow: '委托业务费',
    assetEntryNos: [],
    items: [],
    invoices: [],
    stageStatus: {
      oa: 'skipped',
      procurement: 'pending',
      asset: 'pending',
      acceptance: 'pending',
      finance: 'pending',
    },
    customBindings: [],
    ...partial,
  };
}

export function createDefaultPresets(): PresetLibraries {
  return {
    suppliers: [],
    fundingCards: [],
    reviewers: [],
    assetPrefs: {
      useDept: '',
      eduCategoryCode: '',
      fundSubject: '教学',
      useDirection: '教学',
      userName: '',
      storageLocation: '',
    },
    customBindings: [],
    buyerNameKeyword: '福州职业技术',
  };
}
