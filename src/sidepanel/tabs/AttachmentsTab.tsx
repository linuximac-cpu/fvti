import React, { useState } from 'react';
import { calcFinanceCharLength } from '../../core/pdfUtils';
import { AttachmentKind, AttachmentMeta, CaseData } from '../../core/schema';
import { calcFinanceDocPageCount, computeWorkflowPlan } from '../../core/workflow';

interface Props {
  caseData: CaseData;
  attachments: AttachmentMeta[];
  onImportFile: (file: File, kind: AttachmentKind) => void;
  onReplaceAttachment: (id: string, file: File) => void;
  onRenameAttachment: (id: string, newName: string) => void;
  onUpdateAttachment: (meta: AttachmentMeta) => void;
  onDeleteAttachment: (id: string) => void;
  onInjectToPage: (att: AttachmentMeta) => void;
  onDownloadArchive: (att: AttachmentMeta) => void;
  onOpenArchiveFolder: () => void;
  onGenerateExcel: () => void;
  onGenerateFastAcceptance: () => void;
}

const KIND_LABELS: Record<AttachmentKind, string> = {
  oa_approval_pdf: 'OA请示审批单',
  budget_or_minutes: '预算明细/上级纪要',
  procurement_excel: '采购明细导入Excel',
  procurement_application_pdf: '采购申请表',
  fast_acceptance_draft: '快速验收单(待签章)',
  fast_acceptance_signed_pdf: '快速验收单(已签章)',
  invoice_original: '电子发票原件',
  physical_photo: '实物照片',
  asset_fixed_pdf: '固定资产入库单',
  asset_low_value_pdf: '低值品入库单',
  asset_consumable_pdf: '易耗品入库单',
  completion_notice_pdf: '采购办结通知书',
  other: '其他佐证',
};

const STATUS_BADGE: Record<AttachmentMeta['status'], { text: string; cls: string }> = {
  draft: { text: '草稿', cls: 'badge-gray' },
  awaiting_sign: { text: '待打印签章', cls: 'badge-amber' },
  signed: { text: '已签章扫描件', cls: 'badge-green' },
  ready: { text: '就绪', cls: 'badge-blue' },
  uploaded: { text: '已上传', cls: 'badge-green' },
};

export const AttachmentsTab: React.FC<Props> = ({
  caseData,
  attachments,
  onImportFile,
  onReplaceAttachment,
  onRenameAttachment,
  onUpdateAttachment,
  onDeleteAttachment,
  onInjectToPage,
  onDownloadArchive,
  onOpenArchiveFolder,
  onGenerateExcel,
  onGenerateFastAcceptance,
}) => {
  const [importKind, setImportKind] = useState<AttachmentKind>('invoice_original');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const plan = computeWorkflowPlan(caseData);
  const docStats = calcFinanceDocPageCount(attachments);

  const step4List = attachments.filter((a) => a.uploadToFinanceStep4 && a.kind !== 'invoice_original');
  const folderHint = (caseData.shortName || caseData.projectName || '未命名事项').replace(/[\\/:*?"<>|\s]+/g, '');

  return (
    <>
      {/* 单据数（PDF总页数）与归档汇总 */}
      <div className="card">
        <div className="card-title">
          <span>财务报销「单据数」与附件归档看板</span>
          <button className="btn btn-sm" onClick={onOpenArchiveFolder}>
            📂 打开归档文件夹
          </button>
        </div>

        <div className="hint-box" style={{ marginBottom: 8 }}>
          <div className="row-between">
            <strong>报销 Step 2 单据数（PDF 总页数）：{docStats.totalPages} 页</strong>
            <span className="badge badge-blue">计入 {docStats.pdfCount} 份 PDF</span>
          </div>
          {docStats.breakdown.length > 0 ? (
            <div className="muted" style={{ marginTop: 4 }}>
              {docStats.breakdown.map((b) => `${b.fileName}(${b.pages}页)`).join(' + ')}
            </div>
          ) : (
            <div className="muted" style={{ marginTop: 4 }}>
              暂无计入单据数的 PDF 文档；导入或覆盖扫描 PDF 后将自动解析页数并汇总。
            </div>
          )}
        </div>

        <div className="row-wrap">
          <span className="badge badge-green">
            Step 4 待传非发票佐证：{step4List.length} 份
          </span>
          {!plan.needPhysicalPhoto && (
            <span className="badge badge-gray">不含固定资产：无需实物照</span>
          )}
          <span className="badge badge-amber">网报文件名上限：≤50字(100字符)</span>
        </div>
      </div>

      {/* 导入与一键生成工具栏 */}
      <div className="card">
        <div className="card-title">
          <span>导入附件 / 一键生成标准文档</span>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          <select
            style={{ flex: 1 }}
            value={importKind}
            onChange={(e) => setImportKind(e.target.value as AttachmentKind)}
          >
            <option value="invoice_original">电子发票原件（PDF 自动解析，资产*发票图片直传）</option>
            <option value="oa_approval_pdf">OA 请示审批单（PDF）</option>
            <option value="budget_or_minutes">预算明细 / 上级纪要（PDF按需计入单据数）</option>
            <option value="procurement_application_pdf">采购申请表（PDF）</option>
            <option value="fast_acceptance_signed_pdf">快速验收单签章扫描件（PDF）</option>
            {plan.needPhysicalPhoto && <option value="physical_photo">实物照片（JPG/PNG）</option>}
            <option value="asset_fixed_pdf">固定资产入库单（PDF）</option>
            <option value="asset_low_value_pdf">低值品入库单（PDF）</option>
            <option value="asset_consumable_pdf">易耗品入库单（PDF）</option>
            <option value="completion_notice_pdf">采购办结通知书（PDF）</option>
            <option value="other">其他佐证资料</option>
          </select>

          <label className="btn btn-primary" style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}>
            + 导入文件
            <input
              type="file"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportFile(file, importKind);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="row-wrap">
          <button className="btn btn-sm" onClick={onGenerateExcel}>
            📊 一键生成采购导入 Excel
          </button>
          <button className="btn btn-sm" onClick={onGenerateFastAcceptance}>
            📄 一键生成《快速验收单.docx》
          </button>
        </div>
        <div className="muted" style={{ marginTop: 6 }}>
          提示：导入或覆盖替换文件后，插件会自动将规范重命名后的副本归档至 <strong>Chrome下载目录/事项归档/{folderHint}/</strong>（浏览器安全限制不会修改桌面原文件），点右上角「📂 打开归档文件夹」即可直达。
        </div>
      </div>

      {/* 附件清单 */}
      <div className="card">
        <div className="card-title">
          <span>本事项共享附件库（共 {attachments.length} 份）</span>
        </div>

        {attachments.length === 0 ? (
          <div className="muted">
            尚无附件。可通过上方「导入文件」或「一键生成」，归档后可直接注入网页上传控件或打开本地归档目录选择。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {attachments.map((att) => {
              const charLen = calcFinanceCharLength(att.fileName);
              const isOverLen = charLen > 100;
              const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
              const badge = STATUS_BADGE[att.status];
              const isBudgetOrMinutes = att.kind === 'budget_or_minutes';
              const isInvoice = att.kind === 'invoice_original';
              const isRenaming = renamingId === att.id;

              return (
                <div key={att.id} className="item-card">
                  <div className="row-between">
                    {isRenaming ? (
                      <div style={{ display: 'flex', gap: 4, flex: 1, marginRight: 6 }}>
                        <input
                          type="text"
                          style={{ flex: 1, fontSize: 12, padding: '2px 6px' }}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && renameDraft.trim()) {
                              onRenameAttachment(att.id, renameDraft);
                              setRenamingId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingId(null);
                            }
                          }}
                          autoFocus
                        />
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            if (renameDraft.trim()) onRenameAttachment(att.id, renameDraft);
                            setRenamingId(null);
                          }}
                        >
                          保存
                        </button>
                        <button className="btn btn-sm" onClick={() => setRenamingId(null)}>
                          取消
                        </button>
                      </div>
                    ) : (
                      <div style={{ fontWeight: 700, fontSize: 12, wordBreak: 'break-all' }}>
                        {att.fileName}
                      </div>
                    )}
                    <span className={`badge ${badge.cls}`}>{badge.text}</span>
                  </div>

                  <div className="row-wrap">
                    <span className="badge badge-blue">{KIND_LABELS[att.kind]}</span>
                    {isPdf && <span className="badge badge-purple">{att.pageCount || 1} 页</span>}
                    <span className={`badge ${isOverLen ? 'badge-red' : 'badge-green'}`}>
                      {charLen}/100字符{isOverLen ? ' 超长!' : ''}
                    </span>
                    <span className="muted">{(att.size / 1024).toFixed(1)} KB</span>
                  </div>

                  {/* 复选开关区 */}
                  <div className="row-wrap" style={{ fontSize: 11 }}>
                    {!isInvoice && att.kind !== 'procurement_excel' && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={att.uploadToFinanceStep4}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            // 预算明细/上级纪要：有上传报销附件区即自动计入单据数
                            onUpdateAttachment({
                              ...att,
                              uploadToFinanceStep4: checked,
                              includeInDocCount: isBudgetOrMinutes && isPdf ? checked : att.includeInDocCount,
                            });
                          }}
                        />
                        传至报销Step4附件区
                      </label>
                    )}

                    {isInvoice && (
                      <span className="muted">报销Step4自动排除（防与税票录入重复）</span>
                    )}

                    {isPdf && !isBudgetOrMinutes && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={att.includeInDocCount}
                          onChange={(e) =>
                            onUpdateAttachment({ ...att, includeInDocCount: e.target.checked })
                          }
                        />
                        计入单据数
                      </label>
                    )}

                    {isPdf && isBudgetOrMinutes && (
                      <span className="muted">
                        （{att.uploadToFinanceStep4 ? '已计入单据数' : '未传报销区，不计入单据数'}）
                      </span>
                    )}
                  </div>

                  {/* 操作按钮 */}
                  <div className="row-wrap">
                    <button className="btn btn-sm btn-primary" onClick={() => onInjectToPage(att)}>
                      🚀 注入当前页上传框
                    </button>
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      🔄 覆盖替换{att.kind === 'fast_acceptance_draft' ? '(传签章扫描)' : ''}
                      <input
                        type="file"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onReplaceAttachment(att.id, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setRenamingId(att.id);
                        setRenameDraft(att.fileName);
                      }}
                    >
                      ✏️ 改名
                    </button>
                    <button className="btn btn-sm" onClick={() => onDownloadArchive(att)}>
                      💾 归档到本地
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => onDeleteAttachment(att.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};
