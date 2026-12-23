import {
  AttachmentKind,
  CaseData,
  PageInspectionResult,
  PresetLibraries,
} from '../core/schema';

export interface FillPayload {
  caseData: CaseData;
  presets: PresetLibraries;
  docPageCount: number;
  selectedItemIndex?: number; // 资产系统逐条录入时的当前明细索引
  selectedFundingCardId?: string; // 采购 Step 4 选用常用经费卡
  selectedInvoiceIndex?: number; // 财务税票录入 / 资产发票选择
  mode?: 'auto' | 'custom_only';
}

export interface FillResult {
  success: boolean;
  adapterName: string;
  filledCount: number;
  details: { label: string; value: string; status: 'filled' | 'skipped' | 'failed'; reason?: string }[];
  frameUrl: string;
}

export interface CollectResult {
  success: boolean;
  adapterName: string;
  collected: Partial<CaseData> & {
    oaExtracted?: {
      projectName: string;
      budgetAmount: number | null;
      fundingSource: string;
      applyReason: string;
    };
    invoiceParsedFromVerify?: {
      invoiceNumber?: string;
      issueDate?: string;
      sellerName?: string;
      sellerTaxId?: string;
      sellerBankName?: string;
      sellerBankAccount?: string;
      totalAmount?: number;
    };
    detectedFundingCard?: {
      accountNo: string;
      fundName: string;
      department: string;
      owner: string;
    };
    detectedAssetEntryNos?: string[];
  };
  summary: string[];
  frameUrl: string;
}

export interface InjectFilePayload {
  fileName: string;
  mimeType: string;
  base64Data: string;
  targetHint?: 'acceptance' | 'invoice' | 'photo' | 'excel' | 'finance_attachments' | 'any';
}

export interface PendingDownloadRule {
  caseId: string;
  projectShortName: string;
  kind: AttachmentKind;
  targetFileName: string;
  expiresAt: number;
  expectedExt?: string;
  sourceHost?: string;
}

export interface FileTargetProbeResult {
  score: number;
  reason: string;
  frameUrl: string;
}

export interface FillTargetProbeResult {
  score: number;
  adapterId: PageInspectionResult['adapterId'];
  adapterName: string;
  fieldCount: number;
  frameUrl: string;
}

export interface TargetTabSummary {
  tabId: number;
  windowId: number;
  windowType: string;
  title: string;
  url: string;
  isRecentPopup?: boolean;
  isAutoTarget?: boolean;
}

export type ExtensionMessage =
  | { type: 'LIST_TARGET_TABS' }
  | { type: 'OPEN_DETACHED_PANEL' }
  | { type: 'USER_INTERACTED_WITH_PAGE' }
  | { type: 'INSPECT_ACTIVE_TAB'; payload?: { targetTabId?: number } }
  | { type: 'INSPECT_FRAME' }
  | { type: 'PROBE_FILL_TARGET_FRAME'; payload: { mode?: FillPayload['mode'] } }
  | { type: 'FILL_ACTIVE_TAB'; payload: FillPayload & { targetTabId?: number } }
  | { type: 'FILL_FRAME'; payload: FillPayload }
  | { type: 'COLLECT_ACTIVE_TAB'; payload: { caseData: CaseData; targetTabId?: number } }
  | { type: 'COLLECT_FRAME'; payload: { caseData: CaseData } }
  | { type: 'TOGGLE_ANNOTATIONS_ACTIVE_TAB'; payload: { enabled: boolean; caseData: CaseData; targetTabId?: number } }
  | { type: 'TOGGLE_ANNOTATIONS_FRAME'; payload: { enabled: boolean; caseData: CaseData } }
  | { type: 'PROBE_FILE_TARGET_FRAME'; payload: { targetHint?: InjectFilePayload['targetHint'] } }
  | { type: 'INJECT_FILE_ACTIVE_TAB'; payload: InjectFilePayload & { targetTabId?: number } }
  | { type: 'INJECT_FILE_FRAME'; payload: InjectFilePayload }
  | { type: 'SET_PENDING_DOWNLOAD_RULE'; payload: PendingDownloadRule & { targetTabId?: number } }
  | { type: 'ARCHIVE_FILE_DOWNLOAD'; payload: { fileName: string; projectFolder: string; dataUrl: string } }
  | { type: 'REGISTER_ARCHIVE_DOWNLOAD_TARGET'; payload: { url: string; filename: string } }
  | { type: 'RECORD_ARCHIVED_DOWNLOAD'; payload: { downloadId: number } }
  | { type: 'SHOW_ARCHIVE_IN_FOLDER'; payload: { downloadId?: number } }
  | { type: 'PING_CONTENT' };

export interface AggregatedInspectionResponse {
  tabId: number;
  windowType: string;
  tabUrl: string;
  tabTitle: string;
  frames: PageInspectionResult[];
  primary: PageInspectionResult | null;
}
