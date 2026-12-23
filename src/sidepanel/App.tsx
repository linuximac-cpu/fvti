import React, { useCallback, useEffect, useRef, useState } from 'react';
import { generateFastAcceptanceDocx } from '../core/docxGenerator';
import { ExcelValidationIssue, generateProcurementExcelBuffer } from '../core/excelGenerator';
import { parseInvoicePdf } from '../core/invoiceParser';
import {
  buildArchiveRelativePath,
  buildSafeFileName,
  countPdfPages,
  getStandardAttachmentName,
} from '../core/pdfUtils';
import {
  AttachmentKind,
  AttachmentMeta,
  CaseData,
  createDefaultPresets,
  createEmptyCase,
  PresetLibraries,
} from '../core/schema';
import { calcFinanceDocPageCount, classifyProcurementItem } from '../core/workflow';
import {
  AggregatedInspectionResponse,
  CollectResult,
  ExtensionMessage,
  FillResult,
  InjectFilePayload,
  TargetTabSummary,
} from '../shared/messages';
import {
  blobToBase64,
  deleteAttachment,
  deleteCase,
  getActiveCaseId,
  getAttachmentRecord,
  getPresets,
  listAttachments,
  listCases,
  replaceAttachmentBlob,
  saveAttachment,
  saveCase,
  savePresets,
  setActiveCaseId,
} from '../storage/db';
import { AttachmentsTab } from './tabs/AttachmentsTab';
import { DataTab } from './tabs/DataTab';
import { InspectorTab } from './tabs/InspectorTab';
import { WorkflowTab } from './tabs/WorkflowTab';

type TabKey = 'workflow' | 'data' | 'attachments' | 'inspector';

interface OaConfirmState {
  projectName: string;
  fundingSource: string;
  applyReason: string;
  budgetAmount: number | null;
}

function findFirstAssetItemIndex(caseData: CaseData | null): number {
  if (!caseData?.items?.length) return 0;
  const idx = caseData.items.findIndex((item) => classifyProcurementItem(item).bucket !== 'none');
  return idx >= 0 ? idx : 0;
}

function sendBgMessage<T = any>(msg: ExtensionMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      reject(new Error('当前未运行在 Chrome 扩展环境中'));
      return;
    }
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(resp as T);
    });
  });
}

export default function App() {
  const [cases, setCases] = useState<CaseData[]>([]);
  const [activeCase, setActiveCase] = useState<CaseData | null>(null);
  const activeCaseRef = useRef<CaseData | null>(null);
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [presets, setPresets] = useState<PresetLibraries>(createDefaultPresets());
  const [activeTab, setActiveTab] = useState<TabKey>('workflow');
  const [inspection, setInspection] = useState<AggregatedInspectionResponse | null>(null);
  const [targetTabs, setTargetTabs] = useState<TargetTabSummary[]>([]);
  const [selectedTargetTabId, setSelectedTargetTabId] = useState<number | undefined>(undefined);
  const [annotationsOn, setAnnotationsOn] = useState(false);
  const [selectedAssetItemIdx, setSelectedAssetItemIdx] = useState(0);
  const [selectedFundingCardId, setSelectedFundingCardId] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [oaConfirm, setOaConfirm] = useState<OaConfirmState | null>(null);
  const [excelIssuesModal, setExcelIssuesModal] = useState<ExcelValidationIssue[] | null>(null);
  const isDetached =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('detached') === '1';

  const refreshTargetTabs = useCallback(async () => {
    try {
      const resp = await sendBgMessage<{ tabs?: TargetTabSummary[] }>({
        type: 'LIST_TARGET_TABS',
      });
      if (Array.isArray(resp?.tabs)) {
        setTargetTabs(resp.tabs);
        // 若用户之前手动锁定的弹窗已关闭，自动切回「自动优先最新弹窗」
        setSelectedTargetTabId((cur) =>
          cur !== undefined && !resp.tabs!.some((t) => t.tabId === cur) ? undefined : cur
        );
      }
    } catch {
      // 非扩展预览环境忽略
    }
  }, []);

  useEffect(() => {
    refreshTargetTabs();
    const onFocus = () => {
      refreshTargetTabs();
    };
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(refreshTargetTabs, 3000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [refreshTargetTabs]);

  useEffect(() => {
    activeCaseRef.current = activeCase;
  }, [activeCase]);

  // M11: 当明细列表变动或当前索引指向服务类/越界时，自动校正为第一条可入库货物明细
  useEffect(() => {
    if (!activeCase) return;
    const cur = activeCase.items[selectedAssetItemIdx];
    if (!cur || classifyProcurementItem(cur).bucket === 'none') {
      const nextIdx = findFirstAssetItemIndex(activeCase);
      if (nextIdx !== selectedAssetItemIdx) {
        setSelectedAssetItemIdx(nextIdx);
      }
    }
  }, [activeCase, selectedAssetItemIdx]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3600);
  }, []);

  const syncActiveCaseShortNameToChrome = useCallback((c: CaseData | null) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({
        activeCaseShortName: c ? c.shortName || c.projectName || '' : '',
      });
    }
  }, []);

  // 初始化加载本地 IndexedDB 事项与常用库
  useEffect(() => {
    (async () => {
      const [loadedCases, loadedPresets, savedId] = await Promise.all([
        listCases(),
        getPresets(),
        getActiveCaseId(),
      ]);
      setPresets(loadedPresets);
      if (loadedCases.length === 0) {
        const initial = await saveCase(createEmptyCase({ projectName: '示例：新采购事项' }));
        setCases([initial]);
        activeCaseRef.current = initial;
        setActiveCase(initial);
        await setActiveCaseId(initial.id);
        syncActiveCaseShortNameToChrome(initial);
        setAttachments([]);
      } else {
        setCases(loadedCases);
        const picked = loadedCases.find((c) => c.id === savedId) || loadedCases[0];
        activeCaseRef.current = picked;
        setActiveCase(picked);
        setSelectedAssetItemIdx(findFirstAssetItemIndex(picked));
        syncActiveCaseShortNameToChrome(picked);
        setAttachments(await listAttachments(picked.id));
      }
    })();
  }, [syncActiveCaseShortNameToChrome]);

  const switchCase = async (id: string) => {
    const found = cases.find((c) => c.id === id);
    if (!found) return;
    activeCaseRef.current = found;
    setActiveCase(found);
    await setActiveCaseId(id);
    syncActiveCaseShortNameToChrome(found);
    setAttachments(await listAttachments(id));
    setSelectedAssetItemIdx(findFirstAssetItemIndex(found));
  };

  const handleCreateCase = async () => {
    const created = await saveCase(createEmptyCase());
    const nextList = [created, ...cases];
    setCases(nextList);
    activeCaseRef.current = created;
    setActiveCase(created);
    await setActiveCaseId(created.id);
    syncActiveCaseShortNameToChrome(created);
    setAttachments([]);
    setSelectedAssetItemIdx(0);
    setActiveTab('data');
    showToast('已新建空白事项数据包');
  };

  const handleDeleteCurrentCase = async () => {
    const current = activeCaseRef.current;
    if (!current) return;
    if (cases.length <= 1) {
      showToast('至少保留一个事项，可直接编辑或新建后再删除');
      return;
    }
    await deleteCase(current.id);
    const remaining = cases.filter((c) => c.id !== current.id);
    setCases(remaining);
    const next = remaining[0];
    activeCaseRef.current = next;
    setActiveCase(next);
    await setActiveCaseId(next.id);
    syncActiveCaseShortNameToChrome(next);
    setAttachments(await listAttachments(next.id));
    setSelectedAssetItemIdx(findFirstAssetItemIndex(next));
    showToast('已删除当前事项及其归档附件');
  };

  // M6: 通过 activeCaseRef 与函数式更新合并最新状态，避免异步采集/导入覆盖期间的用户修改
  const handleUpdateCase = useCallback(
    async (patchOrUpdater: Partial<CaseData> | ((prev: CaseData) => Partial<CaseData>)) => {
      const latest = activeCaseRef.current;
      if (!latest) return;
      const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(latest) : patchOrUpdater;
      const merged: CaseData = { ...latest, ...patch };
      activeCaseRef.current = merged;
      setActiveCase(merged);
      setCases((prev) => prev.map((c) => (c.id === merged.id ? merged : c)));
      syncActiveCaseShortNameToChrome(merged);
      await saveCase(merged);
    },
    [syncActiveCaseShortNameToChrome]
  );

  const handleSavePresets = async (next: PresetLibraries) => {
    setPresets(next);
    await savePresets(next);
  };

  // 扫描当前业务网页/弹窗全部 Frame
  const handleInspect = async () => {
    try {
      await refreshTargetTabs();
      const resp = await sendBgMessage<AggregatedInspectionResponse & { error?: string }>({
        type: 'INSPECT_ACTIVE_TAB',
        payload: { targetTabId: selectedTargetTabId },
      });
      if (resp.error) {
        showToast(resp.error);
        return;
      }
      setInspection(resp);
      const primary = resp.primary;
      const winPrefix = resp.windowType === 'popup' ? '[独立弹窗] ' : '';
      showToast(
        primary
          ? `已识别${winPrefix}${primary.adapterName} - ${primary.subPage}（共 ${resp.frames.reduce((s, f) => s + f.fields.length, 0)} 个字段）`
          : '已扫描页面，未发现输入字段'
      );
    } catch (err) {
      showToast(`扫描失败：${String(err)}`);
    }
  };

  // 一键采集当前网页信息
  const handleCollect = async () => {
    const startCase = activeCaseRef.current;
    if (!startCase) return;
    try {
      await refreshTargetTabs();
      const resp = await sendBgMessage<{
        success: boolean;
        targetTitle?: string;
        windowType?: string;
        results: CollectResult[];
        error?: string;
      }>({
        type: 'COLLECT_ACTIVE_TAB',
        payload: { caseData: startCase, targetTabId: selectedTargetTabId },
      });
      if (resp.error) {
        showToast(resp.error);
        return;
      }
      if (!resp.success || resp.results.length === 0) {
        showToast('当前目标页未采集到预设字段，可在上方「操作目标」切换至对应弹窗或查看「嗅探器」');
        return;
      }

      const latest = activeCaseRef.current || startCase;
      const patch: Partial<CaseData> = {};
      const summaries: string[] = [];
      let oaPreview: OaConfirmState | null = null;
      let nextPresets = presets;
      let mergedAssetNos = [...latest.assetEntryNos];
      let assetNosChanged = false;
      let mergedInvoices = [...latest.invoices];
      let invoicesChanged = false;

      for (const r of resp.results) {
        summaries.push(...r.summary);
        const col = r.collected;

        if (col.oaTitle) patch.oaTitle = col.oaTitle;
        if (col.oaBody && (!patch.oaBody || col.oaBody.length > patch.oaBody.length)) {
          patch.oaBody = col.oaBody;
        }
        if (col.oaDate) patch.oaDate = col.oaDate;
        if (col.applicantName) patch.applicantName = col.applicantName;
        if (col.applicantPhone) patch.applicantPhone = col.applicantPhone;
        if (col.applicantDept) patch.applicantDept = col.applicantDept;
        if (col.projectName) patch.projectName = col.projectName;
        if (col.fundingSource) patch.fundingSource = col.fundingSource;
        if (col.projectUsage) patch.projectUsage = col.projectUsage;
        if (col.supplierName) patch.supplierName = col.supplierName;
        if (col.supplierContact) patch.supplierContact = col.supplierContact;
        if (col.supplierPhone) patch.supplierPhone = col.supplierPhone;
        if (col.supplierAddress) patch.supplierAddress = col.supplierAddress;
        if (col.applyReason) patch.applyReason = col.applyReason;
        if (col.reviewerName) patch.reviewerName = col.reviewerName;
        if (col.procurementTrackingNo) patch.procurementTrackingNo = col.procurementTrackingNo;
        if (col.financeBizNo) patch.financeBizNo = col.financeBizNo;

        if (col.oaExtracted) {
          const scoreOa = (x: OaConfirmState) =>
            (x.projectName ? 2 : 0) +
            (x.applyReason ? 3 : 0) +
            (x.fundingSource ? 2 : 0) +
            (x.budgetAmount !== null ? 2 : 0);
          if (!oaPreview || scoreOa(col.oaExtracted) >= scoreOa(oaPreview)) {
            oaPreview = col.oaExtracted;
          }
        }

        if (col.detectedAssetEntryNos?.length) {
          mergedAssetNos = Array.from(new Set([...mergedAssetNos, ...col.detectedAssetEntryNos]));
          assetNosChanged = true;
        }

        if (col.detectedFundingCard) {
          const card = col.detectedFundingCard;
          const dup = nextPresets.fundingCards.some(
            (x) => x.accountNo === card.accountNo && x.fundName === card.fundName && x.department === card.department
          );
          if (!dup) {
            nextPresets = {
              ...nextPresets,
              fundingCards: [
                ...nextPresets.fundingCards,
                { id: `fc_${Date.now()}`, ...card },
              ],
            };
          }
        }

        if (col.invoiceParsedFromVerify) {
          const vp = col.invoiceParsedFromVerify;
          const existingIdx = mergedInvoices.findIndex(
            (x) => vp.invoiceNumber && x.invoiceNumber === vp.invoiceNumber
          );
          if (existingIdx >= 0) {
            mergedInvoices = mergedInvoices.map((x, i) =>
              i === existingIdx
                ? {
                    ...x,
                    sellerName: vp.sellerName || x.sellerName,
                    sellerTaxId: vp.sellerTaxId || x.sellerTaxId,
                    sellerBankName: vp.sellerBankName || x.sellerBankName,
                    sellerBankAccount: vp.sellerBankAccount || x.sellerBankAccount,
                    totalAmount: vp.totalAmount || x.totalAmount,
                  }
                : x
            );
            invoicesChanged = true;
          } else if (vp.invoiceNumber || vp.sellerName) {
            mergedInvoices = [
              ...mergedInvoices,
              {
                id: `inv_${Date.now()}`,
                invoiceNumber: vp.invoiceNumber || '',
                issueDate: vp.issueDate || '',
                sellerName: vp.sellerName || '',
                sellerTaxId: vp.sellerTaxId,
                sellerBankName: vp.sellerBankName,
                sellerBankAccount: vp.sellerBankAccount,
                totalAmount: vp.totalAmount || 0,
              },
            ];
            invoicesChanged = true;
          }
        }
      }

      if (assetNosChanged) patch.assetEntryNos = mergedAssetNos;
      if (invoicesChanged) patch.invoices = mergedInvoices;

      if (nextPresets !== presets) {
        await handleSavePresets(nextPresets);
      }
      if (Object.keys(patch).length > 0) {
        await handleUpdateCase(patch);
      }
      if (oaPreview) {
        setOaConfirm(oaPreview);
      }
      const winPrefix = resp.windowType === 'popup' ? '[独立弹窗] ' : '';
      showToast(`${winPrefix}采集成功：${summaries.slice(0, 2).join('；')}`);
    } catch (err) {
      showToast(`采集失败：${String(err)}`);
    }
  };

  // 一键智能填报当前网页/弹窗
  const handleFill = async (opts?: { selectedItemIndex?: number; selectedFundingCardId?: string }) => {
    const latest = activeCaseRef.current;
    if (!latest) return;
    const docStats = calcFinanceDocPageCount(attachments);
    try {
      const resp = await sendBgMessage<{
        success: boolean;
        totalFilled: number;
        results: FillResult[];
        error?: string;
      }>({
        type: 'FILL_ACTIVE_TAB',
        payload: {
          caseData: latest,
          presets,
          docPageCount: docStats.totalPages,
          selectedItemIndex: opts?.selectedItemIndex ?? selectedAssetItemIdx,
          selectedFundingCardId: opts?.selectedFundingCardId ?? (selectedFundingCardId || undefined),
          targetTabId: selectedTargetTabId,
        },
      });
      if (resp.error) {
        showToast(resp.error);
        return;
      }
      if (resp.totalFilled > 0) {
        showToast(`✅ 已自动回填 ${resp.totalFilled} 个字段，请在页面核对确认`);
      } else {
        showToast('当前页未匹配到可自动填写的字段（请检查共享数据是否已填或用嗅探器绑定）');
      }
    } catch (err) {
      showToast(`填报失败：${String(err)}`);
    }
  };

  // 开关页面内 Shadow DOM 字段标注
  const handleToggleAnnotations = async () => {
    const latest = activeCaseRef.current;
    if (!latest) return;
    const next = !annotationsOn;
    setAnnotationsOn(next);
    try {
      await sendBgMessage({
        type: 'TOGGLE_ANNOTATIONS_ACTIVE_TAB',
        payload: { enabled: next, caseData: latest, targetTabId: selectedTargetTabId },
      });
      showToast(next ? '已开启页面字段来源与必填标注' : '已关闭页面标注');
    } catch (err) {
      showToast(`标注切换失败：${String(err)}`);
    }
  };

  // 统一本地归档写入器：使用扩展页 blob: URL 直接写入「Chrome下载目录/事项归档/{项目简称}/{规范文件名}」
  // 相比 base64 data: URL，无 2MB 长度上限，支持大容量扫描件 PDF，并准确反馈成功/失败状态
  const archiveBlobToLocal = useCallback(
    async (
      blob: Blob,
      fileName: string,
      projectFolder: string
    ): Promise<{ ok: boolean; relativePath: string; error?: string }> => {
      const relativePath = buildArchiveRelativePath(projectFolder, fileName);

      if (typeof chrome === 'undefined' || !chrome.downloads?.download) {
        return { ok: false, relativePath, error: '当前非 Chrome 扩展环境，无法写入本地下载目录' };
      }

      const blobUrl = URL.createObjectURL(blob);
      const cleanup = () => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      };

      try {
        // 关键：必须先向后台注册 blobUrl -> 规范路径，由后台 onDeterminingFilename 同步 suggest()，
        // 彻底避免 Chrome 对 blob: URL 忽略 filename 参数保存成 UUID.pdf！
        await sendBgMessage({
          type: 'REGISTER_ARCHIVE_DOWNLOAD_TARGET',
          payload: { url: blobUrl, filename: relativePath },
        });

        const downloadId = await chrome.downloads.download({
          url: blobUrl,
          filename: relativePath,
          saveAs: false,
          conflictAction: 'overwrite',
        });

        if (typeof downloadId !== 'number') {
          cleanup();
          return { ok: false, relativePath, error: '浏览器未创建下载任务' };
        }

        // 同步记录最近归档 ID，确保「打开归档文件夹」直接定位该目录
        sendBgMessage({ type: 'RECORD_ARCHIVED_DOWNLOAD', payload: { downloadId } }).catch(() => {});

        // 等待下载完成后释放 blobUrl（保底 60 秒释放）
        const fallbackTimer = window.setTimeout(cleanup, 60_000);
        const onChanged = (delta: chrome.downloads.DownloadDelta) => {
          if (delta.id !== downloadId) return;
          if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
            chrome.downloads.onChanged?.removeListener(onChanged);
            window.clearTimeout(fallbackTimer);
            cleanup();
          }
        };
        chrome.downloads.onChanged?.addListener(onChanged);

        return { ok: true, relativePath };
      } catch (err) {
        cleanup();
        return { ok: false, relativePath, error: String(err) };
      }
    },
    []
  );

  // 导入附件（自动规范命名 ≤50字、自动统计 PDF 页数、电子发票自动离线解析、自动写入本地归档目录）
  const handleImportFile = async (file: File, kind: AttachmentKind) => {
    const startCase = activeCaseRef.current;
    if (!startCase) return;
    const buf = await file.arrayBuffer();
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const pageCount = isPdf ? await countPdfPages(buf) : 0;
    const latestCase = activeCaseRef.current || startCase;
    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';

    let invoiceLast6: string | undefined;
    let parsedInvoiceNote = '';

    // 电子发票自动离线解析
    if (kind === 'invoice_original' && isPdf) {
      const parsed = await parseInvoicePdf(buf, { buyerNameKeyword: presets.buyerNameKeyword });
      if (parsed.success) {
        invoiceLast6 = parsed.invoice.invoiceNumber.slice(-6) || undefined;
        const newInv = {
          id: `inv_${Date.now()}`,
          ...parsed.invoice,
        };
        await handleUpdateCase((prev) => ({
          invoices: [...prev.invoices, newInv],
        }));
        parsedInvoiceNote = `（已解析票号 ${parsed.invoice.invoiceNumber || '待补'} / ¥${parsed.invoice.totalAmount}）`;
      } else {
        parsedInvoiceNote = '（未能识别PDF文本层，请到「共享数据」手动核补发票字段）';
      }
    }

    const photoCount = attachments.filter((a) => a.kind === 'physical_photo').length + 1;
    const { fileName, truncated } = getStandardAttachmentName(kind, shortBase, {
      invoiceLast6,
      photoIndex: photoCount,
      originalName: file.name,
    });

    const uploadToStep4Default =
      kind === 'oa_approval_pdf' ||
      kind === 'procurement_application_pdf' ||
      kind === 'fast_acceptance_signed_pdf' ||
      kind === 'asset_fixed_pdf' ||
      kind === 'asset_low_value_pdf' ||
      kind === 'asset_consumable_pdf' ||
      kind === 'completion_notice_pdf';

    const includeInDocDefault =
      isPdf && (uploadToStep4Default || kind === 'invoice_original');

    const meta: AttachmentMeta = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      caseId: latestCase.id,
      kind,
      fileName,
      mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
      size: file.size,
      pageCount,
      status: kind === 'fast_acceptance_signed_pdf' ? 'signed' : 'ready',
      uploadToFinanceStep4: uploadToStep4Default,
      includeInDocCount: includeInDocDefault,
      stageOrigin: kind === 'oa_approval_pdf' ? 'oa' : kind.startsWith('asset_') ? 'asset' : 'procurement',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const blob = new Blob([buf], { type: meta.mimeType });
    await saveAttachment(meta, blob);
    setAttachments(await listAttachments(latestCase.id));

    // 自动在「Chrome下载目录/事项归档/{项目简称}/」生成规范命名的本地归档文件
    const archived = await archiveBlobToLocal(blob, fileName, shortBase);
    const archiveHint = archived.ok
      ? `，已归档至「下载/${archived.relativePath}」`
      : `（已存插件附件库；本地归档失败：${archived.error}）`;

    showToast(
      `已导入「${fileName}」${isPdf ? `（${pageCount}页）` : ''}${truncated ? ' [已按≤50字截断]' : ''}${parsedInvoiceNote}${archiveHint}`
    );
  };

  // 扫描件覆盖替换（如：《快速验收单》打印签章后覆盖替换原草稿；并重新按当前项目简称规范命名且同步覆写本地归档）
  const handleReplaceAttachment = async (id: string, file: File) => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;
    const existing = attachments.find((a) => a.id === id);
    if (!existing) return;

    const buf = await file.arrayBuffer();
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const pageCount = isPdf ? await countPdfPages(buf) : 0;
    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';

    const isFastAccDraftUpgrade = existing.kind === 'fast_acceptance_draft';
    const isFastAcc = isFastAccDraftUpgrade || existing.kind === 'fast_acceptance_signed_pdf';
    const nextKind: AttachmentKind = isFastAcc ? 'fast_acceptance_signed_pdf' : existing.kind;

    // 重新按最新项目简称/文件类型计算标准文件名（发票号后6位或照片序号尽量沿用）
    const existingLast6 = existing.fileName.match(/电子发票_([0-9A-Za-z]{4,8})\./)?.[1];
    const existingPhotoIdx = Number(existing.fileName.match(/实物照_(\d+)\./)?.[1]) || 1;
    const { fileName } = getStandardAttachmentName(nextKind, shortBase, {
      invoiceLast6: existingLast6,
      photoIndex: existingPhotoIdx,
      originalName: file.name,
    });

    const blob = new Blob([buf], {
      type: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
    });

    // M11: 仅在「草稿 docx → 签章扫描 PDF」升级时自动启用计入单据数；普通替换严格保留用户原有勾选
    const nextIncludeInDocCount =
      isFastAccDraftUpgrade && isPdf ? true : existing.includeInDocCount;

    await replaceAttachmentBlob(id, blob, {
      kind: nextKind,
      fileName,
      mimeType: blob.type,
      pageCount,
      status: isFastAcc ? 'signed' : 'ready',
      uploadToFinanceStep4: isFastAcc ? true : existing.uploadToFinanceStep4,
      includeInDocCount: nextIncludeInDocCount,
    });
    setAttachments(await listAttachments(latestCase.id));

    // 同步覆写本地「下载/事项归档/{项目简称}/{fileName}」
    const archived = await archiveBlobToLocal(blob, fileName, shortBase);
    const archiveHint = archived.ok
      ? `，已同步更新「下载/${archived.relativePath}」`
      : `（插件内已更新；本地归档失败：${archived.error}）`;

    showToast(
      `已覆盖更新为「${fileName}」${isPdf ? `（${pageCount}页${nextIncludeInDocCount ? '，计入单据数' : ''}）` : ''}${archiveHint}`
    );
  };

  // 手动重命名附件（自动遵守 ≤50 汉字 / 100 字符护栏，并同步生成新名称的本地归档副本）
  const handleRenameAttachment = async (id: string, rawNewName: string) => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;
    const rec = await getAttachmentRecord(id);
    if (!rec) return;

    const trimmed = rawNewName.trim();
    if (!trimmed) return;

    const oldDot = rec.meta.fileName.lastIndexOf('.');
    const oldExt = oldDot > 0 ? rec.meta.fileName.slice(oldDot) : '.pdf';
    const newDot = trimmed.lastIndexOf('.');
    const hasExt = newDot > 0 && /\.[a-zA-Z0-9]{2,5}$/.test(trimmed);
    const stem = hasExt ? trimmed.slice(0, newDot) : trimmed;
    const ext = hasExt ? trimmed.slice(newDot) : oldExt;

    const { fileName, truncated } = buildSafeFileName(stem, '', ext);
    await saveAttachment({ ...rec.meta, fileName }, rec.blob);
    setAttachments(await listAttachments(latestCase.id));

    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';
    const archived = await archiveBlobToLocal(rec.blob, fileName, shortBase);
    showToast(
      `已重命名为「${fileName}」${truncated ? ' [已按≤50字截断]' : ''}${
        archived.ok ? `，并同步至「下载/${archived.relativePath}」` : ''
      }`
    );
  };

  // 一键生成采购明细导入 Excel（基于单位原版模板 + 61单位白名单校验）
  const handleGenerateExcel = async () => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;

    let templateBuffer: ArrayBuffer | undefined;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
        const res = await fetch(chrome.runtime.getURL('templates/procurement_items.xlsx'));
        if (res.ok) templateBuffer = await res.arrayBuffer();
      }
    } catch {
      // 回退到内置标准 OOXML 模板生成
    }

    const { buffer, issues, hasErrors } = await generateProcurementExcelBuffer(latestCase.items, {
      emptyPlaceholder: '/',
      requireIntegerPrice: false,
      templateBuffer,
    });
    if (issues.length > 0) {
      setExcelIssuesModal(issues);
      if (hasErrors) {
        showToast('明细校验存在错误，请根据提示修正后再生成');
        return;
      }
    }

    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';
    const { fileName } = getStandardAttachmentName('procurement_excel', shortBase);
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const blob = new Blob([buffer], { type: mime });

    const existing = attachments.find((a) => a.kind === 'procurement_excel');
    if (existing) {
      await replaceAttachmentBlob(existing.id, blob, { fileName, mimeType: mime, status: 'ready' });
    } else {
      await saveAttachment(
        {
          id: `att_xlsx_${Date.now()}`,
          caseId: latestCase.id,
          kind: 'procurement_excel',
          fileName,
          mimeType: mime,
          size: blob.size,
          pageCount: 0,
          status: 'ready',
          uploadToFinanceStep4: false,
          includeInDocCount: false,
          stageOrigin: 'procurement',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        blob
      );
    }

    setAttachments(await listAttachments(latestCase.id));
    const archived = await archiveBlobToLocal(blob, fileName, shortBase);
    showToast(
      archived.ok
        ? `已生成并归档至「下载/${archived.relativePath}」（可直接注入采购 Step 3 导入弹窗）`
        : `已生成「${fileName}」（本地归档失败：${archived.error}）`
    );
  };

  // 一键生成《快速验收单.docx》（基于单位原版模板）
  const handleGenerateFastAcceptance = async () => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;
    try {
      const tplUrl = chrome.runtime.getURL('templates/fast_acceptance.docx');
      const res = await fetch(tplUrl);
      const tplBuf = await res.arrayBuffer();
      const outBuf = await generateFastAcceptanceDocx(tplBuf, latestCase);

      const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';
      const { fileName } = getStandardAttachmentName('fast_acceptance_draft', shortBase);
      const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const blob = new Blob([outBuf], { type: mime });

      const existing = attachments.find((a) => a.kind === 'fast_acceptance_draft');
      if (existing) {
        await replaceAttachmentBlob(existing.id, blob, {
          fileName,
          mimeType: mime,
          status: 'awaiting_sign',
        });
      } else {
        await saveAttachment(
          {
            id: `att_docx_${Date.now()}`,
            caseId: latestCase.id,
            kind: 'fast_acceptance_draft',
            fileName,
            mimeType: mime,
            size: blob.size,
            pageCount: 0,
            status: 'awaiting_sign',
            uploadToFinanceStep4: false,
            includeInDocCount: false,
            stageOrigin: 'acceptance',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          blob
        );
      }

      setAttachments(await listAttachments(latestCase.id));
      const archived = await archiveBlobToLocal(blob, fileName, shortBase);
      showToast(
        archived.ok
          ? `已生成至「下载/${archived.relativePath}」，请打印签字盖章后在附件库扫描覆盖！`
          : `已生成「${fileName}」（本地下载失败：${archived.error}）`
      );
    } catch (err) {
      showToast(`生成快速验收单失败：${String(err)}`);
    }
  };

  // 将共享附件注入当前网页上传控件
  const handleInjectAttachment = async (att: AttachmentMeta) => {
    const rec = await getAttachmentRecord(att.id);
    if (!rec) {
      showToast('附件数据不存在');
      return;
    }
    const base64Data = await blobToBase64(rec.blob);
    let targetHint: InjectFilePayload['targetHint'] = 'any';
    if (att.kind === 'procurement_excel') targetHint = 'excel';
    else if (att.kind === 'invoice_original') targetHint = 'invoice';
    else if (att.kind === 'physical_photo') targetHint = 'photo';
    else if (att.kind === 'fast_acceptance_signed_pdf') targetHint = 'acceptance';
    else if (att.uploadToFinanceStep4) targetHint = 'finance_attachments';

    try {
      const resp = await sendBgMessage<{ success: boolean; message: string; error?: string }>({
        type: 'INJECT_FILE_ACTIVE_TAB',
        payload: {
          fileName: att.fileName,
          mimeType: att.mimeType,
          base64Data,
          targetHint,
          targetTabId: selectedTargetTabId,
        },
      });
      showToast(resp.error || resp.message);
    } catch (err) {
      showToast(`注入失败：${String(err)}`);
    }
  };

  const handleDownloadArchive = async (att: AttachmentMeta) => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;
    const rec = await getAttachmentRecord(att.id);
    if (!rec) {
      showToast('附件内容不存在，请重新导入');
      return;
    }
    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';
    const archived = await archiveBlobToLocal(rec.blob, att.fileName, shortBase);
    showToast(
      archived.ok
        ? `已归档至「下载/${archived.relativePath}」`
        : `本地归档失败：${archived.error}`
    );
  };

  const handleArmDownloadRename = async (kind: AttachmentKind, label: string) => {
    const latestCase = activeCaseRef.current;
    if (!latestCase) return;
    const shortBase = latestCase.shortName || latestCase.projectName || '未命名事项';
    const { fileName } = getStandardAttachmentName(kind, shortBase);
    await sendBgMessage({
      type: 'SET_PENDING_DOWNLOAD_RULE',
      payload: {
        caseId: latestCase.id,
        projectShortName: shortBase,
        kind,
        targetFileName: fileName,
        expectedExt: fileName.toLowerCase().endsWith('.pdf') ? '.pdf' : undefined,
        expiresAt: Date.now() + 180_000,
        targetTabId: selectedTargetTabId,
      },
    });
    showToast(
      `已开启 3 分钟网页下载监听：在网页点击导出${label} PDF 将自动重命名为「${fileName}」（若使用浏览器打印另存为PDF，请保存到本地后在附件库导入）`
    );
  };

  const handleOpenArchiveFolder = async () => {
    try {
      await sendBgMessage({ type: 'SHOW_ARCHIVE_IN_FOLDER', payload: {} });
    } catch (err) {
      showToast(`打开归档目录失败：${String(err)}`);
    }
  };

  const handleOpenDetachedPanel = async () => {
    try {
      await sendBgMessage({ type: 'OPEN_DETACHED_PANEL' });
      showToast('已打开独立浮窗，可拖动到任意弹窗页面旁操作');
    } catch (err) {
      showToast(`打开独立浮窗失败：${String(err)}`);
    }
  };

  if (!activeCase) {
    return <div style={{ padding: 16 }}>正在加载事项工作台...</div>;
  }

  const popupCount = targetTabs.filter((t) => t.windowType === 'popup').length;
  const autoTarget = targetTabs.find((t) => t.isAutoTarget) || targetTabs[0];
  const autoTargetLabel = autoTarget
    ? `${autoTarget.windowType === 'popup' ? '[弹窗]' : '[主窗]'} ${(autoTarget.title || autoTarget.url).slice(0, 18)}`
    : '当前活动页';

  return (
    <div className="app-shell">
      {/* 顶部栏：事项切换、新建与独立浮窗 */}
      <div className="topbar">
        <div className="topbar-row">
          <span className="topbar-title">校内事项全流程填报助手</span>
          {!isDetached ? (
            <button
              className="btn btn-sm btn-ghost-light"
              title="弹出独立小窗，方便与 OA/打印弹窗并排操作"
              onClick={handleOpenDetachedPanel}
            >
              🪟 浮窗
            </button>
          ) : (
            <span className="badge badge-purple" style={{ fontSize: 10 }}>
              浮窗模式
            </span>
          )}
          <button className="btn btn-sm btn-ghost-light" onClick={handleCreateCase}>
            + 新建
          </button>
          <button className="btn btn-sm btn-ghost-light" onClick={handleDeleteCurrentCase}>
            删除
          </button>
        </div>
        <div className="case-bar">
          <select value={activeCase.id} onChange={(e) => switchCase(e.target.value)}>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.projectName || '（未命名事项）'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 当前网页感知、弹窗目标切换与全局快捷操作 */}
      <div className="page-status-bar">
        <div className="status-line">
          <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {inspection?.primary
              ? `${inspection.primary.adapterName} · ${inspection.primary.subPage}`
              : `当前自动目标：${autoTargetLabel}`}
          </span>
          {(inspection?.windowType === 'popup' || autoTarget?.windowType === 'popup') && (
            <span className="badge badge-purple">
              {popupCount > 1 ? `弹窗×${popupCount}` : '独立弹窗'}
            </span>
          )}
        </div>

        {/* 操作目标窗口选择器：自动精准跟随您最近操作过的弹窗或主窗口，也可手动锁定 */}
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <select
            style={{ flex: 1, fontSize: 11, padding: '3px 6px' }}
            value={selectedTargetTabId ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              setSelectedTargetTabId(v ? Number(v) : undefined);
            }}
            title="自动跟随您最近操作的页面或弹窗；也可在此手动锁定某个窗口"
          >
            <option value="">
              🎯 自动跟随（{autoTargetLabel}）
            </option>
            {targetTabs.map((t) => {
              const tag = t.windowType === 'popup' ? '[弹窗]' : '[主窗]';
              const shortTitle = (t.title || t.url).slice(0, 26);
              return (
                <option key={t.tabId} value={t.tabId}>
                  {tag} {shortTitle}
                  {t.isAutoTarget ? ' ★当前' : ''}
                </option>
              );
            })}
          </select>
          <button
            className="btn btn-sm"
            style={{ padding: '3px 7px' }}
            title="刷新已打开的业务窗口与弹窗列表"
            onClick={refreshTargetTabs}
          >
            ↻
          </button>
        </div>

        <div className="action-grid">
          <button className="btn btn-sm" onClick={handleInspect}>
            🔍 识别页面
          </button>
          <button className="btn btn-sm" onClick={handleCollect}>
            📥 采集数据
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => handleFill()}>
            ⚡ 一键填报
          </button>
          <button
            className={`btn btn-sm ${annotationsOn ? 'btn-success' : ''}`}
            onClick={handleToggleAnnotations}
          >
            🏷️ {annotationsOn ? '标注中' : '标注页'}
          </button>
        </div>
      </div>

      {/* 四大功能标签页 */}
      <div className="tabs">
        <button
          className={`tab-btn ${activeTab === 'workflow' ? 'active' : ''}`}
          onClick={() => setActiveTab('workflow')}
        >
          流程看板
        </button>
        <button
          className={`tab-btn ${activeTab === 'data' ? 'active' : ''}`}
          onClick={() => setActiveTab('data')}
        >
          共享数据
        </button>
        <button
          className={`tab-btn ${activeTab === 'attachments' ? 'active' : ''}`}
          onClick={() => setActiveTab('attachments')}
        >
          附件库({attachments.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'inspector' ? 'active' : ''}`}
          onClick={() => setActiveTab('inspector')}
        >
          嗅探器
        </button>
      </div>

      {/* 主滚动工作区 */}
      <div className="main-scroll">
        {activeTab === 'workflow' && (
          <WorkflowTab
            caseData={activeCase}
            attachments={attachments}
            presets={presets}
            selectedAssetItemIdx={selectedAssetItemIdx}
            setSelectedAssetItemIdx={setSelectedAssetItemIdx}
            selectedFundingCardId={selectedFundingCardId}
            setSelectedFundingCardId={setSelectedFundingCardId}
            onUpdateCase={handleUpdateCase}
            onGenerateExcel={handleGenerateExcel}
            onGenerateFastAcceptance={handleGenerateFastAcceptance}
            onArmDownloadRename={handleArmDownloadRename}
            onFillCurrentPage={handleFill}
            onOpenArchiveFolder={handleOpenArchiveFolder}
          />
        )}

        {activeTab === 'data' && (
          <DataTab
            caseData={activeCase}
            presets={presets}
            onUpdateCase={handleUpdateCase}
            onSavePresets={handleSavePresets}
            onImportInvoicePdf={(file) => handleImportFile(file, 'invoice_original')}
            onToast={showToast}
          />
        )}

        {activeTab === 'attachments' && (
          <AttachmentsTab
            caseData={activeCase}
            attachments={attachments}
            onImportFile={handleImportFile}
            onReplaceAttachment={handleReplaceAttachment}
            onRenameAttachment={handleRenameAttachment}
            onUpdateAttachment={async (meta) => {
              const rec = await getAttachmentRecord(meta.id);
              if (rec) {
                await saveAttachment(meta, rec.blob);
                setAttachments(await listAttachments(activeCase.id));
              }
            }}
            onDeleteAttachment={async (id) => {
              await deleteAttachment(id);
              setAttachments(await listAttachments(activeCase.id));
              showToast('已删除附件');
            }}
            onInjectToPage={handleInjectAttachment}
            onDownloadArchive={handleDownloadArchive}
            onOpenArchiveFolder={handleOpenArchiveFolder}
            onGenerateExcel={handleGenerateExcel}
            onGenerateFastAcceptance={handleGenerateFastAcceptance}
          />
        )}

        {activeTab === 'inspector' && (
          <InspectorTab
            caseData={activeCase}
            presets={presets}
            inspection={inspection}
            onRefreshInspect={handleInspect}
            onSavePresets={handleSavePresets}
            onToast={showToast}
          />
        )}
      </div>

      {/* OA 提炼字段确认修改弹窗 */}
      {oaConfirm && (
        <div className="modal-backdrop">
          <div className="modal-panel">
            <div className="card-title">
              <span>从 OA 审批单提炼采购信息（请确认或修改）</span>
              {oaConfirm.budgetAmount !== null && (
                <span className="badge badge-amber">识别预算 ¥{oaConfirm.budgetAmount}</span>
              )}
            </div>
            <div className="field-group">
              <label className="field-label">提炼项目名称</label>
              <input
                type="text"
                value={oaConfirm.projectName}
                onChange={(e) => setOaConfirm({ ...oaConfirm, projectName: e.target.value })}
              />
            </div>
            <div className="field-group">
              <label className="field-label">提炼经费来源</label>
              <input
                type="text"
                value={oaConfirm.fundingSource}
                onChange={(e) => setOaConfirm({ ...oaConfirm, fundingSource: e.target.value })}
              />
            </div>
            <div className="field-group">
              <label className="field-label">提炼申购理由</label>
              <textarea
                rows={4}
                value={oaConfirm.applyReason}
                onChange={(e) => setOaConfirm({ ...oaConfirm, applyReason: e.target.value })}
              />
            </div>
            <div className="row-between">
              <button className="btn" onClick={() => setOaConfirm(null)}>
                取消
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await handleUpdateCase({
                    projectName: oaConfirm.projectName,
                    fundingSource: oaConfirm.fundingSource,
                    applyReason: oaConfirm.applyReason,
                  });
                  setOaConfirm(null);
                  showToast('已确认并写入共享数据包，可直接到采购页一键回填！');
                }}
              >
                确认写入共享数据
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel 校验提示弹窗 */}
      {excelIssuesModal && (
        <div className="modal-backdrop">
          <div className="modal-panel">
            <div className="card-title">
              <span>采购明细导入 Excel 校验报告</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {excelIssuesModal.map((iss, i) => (
                <div
                  key={i}
                  className={iss.severity === 'error' ? 'warn-box' : 'hint-box'}
                  style={
                    iss.severity === 'error'
                      ? { background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' }
                      : undefined
                  }
                >
                  <strong>
                    [{iss.severity === 'error' ? '错误' : '提示'}] {iss.itemName} · {iss.field}
                  </strong>
                  <div>{iss.message}</div>
                </div>
              ))}
            </div>
            <div style={{ textAlign: 'right' }}>
              <button className="btn btn-primary" onClick={() => setExcelIssuesModal(null)}>
                知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
