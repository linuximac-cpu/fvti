import React from 'react';
import {
  AttachmentKind,
  AttachmentMeta,
  CaseData,
  PresetLibraries,
  StageState,
  WorkflowStageId,
} from '../../core/schema';
import {
  calcFinanceDocPageCount,
  calcItemsTotalAmount,
  classifyProcurementItem,
  computeWorkflowPlan,
  getEffectiveTotalAmount,
  STAGE_LABELS,
} from '../../core/workflow';

interface Props {
  caseData: CaseData;
  attachments: AttachmentMeta[];
  presets: PresetLibraries;
  selectedAssetItemIdx: number;
  setSelectedAssetItemIdx: (idx: number) => void;
  selectedFundingCardId: string;
  setSelectedFundingCardId: (id: string) => void;
  onUpdateCase: (patch: Partial<CaseData>) => void;
  onGenerateExcel: () => void;
  onGenerateFastAcceptance: () => void;
  onArmDownloadRename: (kind: AttachmentKind, label: string) => void;
  onFillCurrentPage: (opts?: { selectedItemIndex?: number; selectedFundingCardId?: string }) => void;
  onOpenArchiveFolder: () => void;
}

const NEXT_STATE: Record<StageState, StageState> = {
  pending: 'in_progress',
  in_progress: 'done',
  done: 'pending',
  skipped: 'skipped',
};

const STATE_LABEL: Record<StageState, { text: string; cls: string }> = {
  pending: { text: '待办', cls: 'badge-gray' },
  in_progress: { text: '办理中', cls: 'badge-blue' },
  done: { text: '已完成', cls: 'badge-green' },
  skipped: { text: '已跳过', cls: 'badge-gray' },
};

export const WorkflowTab: React.FC<Props> = ({
  caseData,
  attachments,
  presets,
  selectedAssetItemIdx,
  setSelectedAssetItemIdx,
  selectedFundingCardId,
  setSelectedFundingCardId,
  onUpdateCase,
  onGenerateExcel,
  onGenerateFastAcceptance,
  onArmDownloadRename,
  onFillCurrentPage,
  onOpenArchiveFolder,
}) => {
  const plan = computeWorkflowPlan(caseData);
  const docStats = calcFinanceDocPageCount(attachments);
  const itemsTotal = calcItemsTotalAmount(caseData.items);
  const effectiveTotal = getEffectiveTotalAmount(caseData);

  const toggleStageState = (stage: WorkflowStageId) => {
    const cur = plan.skippedStages.includes(stage) ? 'skipped' : caseData.stageStatus[stage] || 'pending';
    if (cur === 'skipped') return;
    onUpdateCase({
      stageStatus: {
        ...caseData.stageStatus,
        [stage]: NEXT_STATE[cur],
      },
    });
  };

  const allStagesOrdered: WorkflowStageId[] = [
    ...plan.orderedStages,
    ...plan.skippedStages.filter((s) => !plan.orderedStages.includes(s)),
  ];

  const fastAccSigned = attachments.some((a) => a.kind === 'fast_acceptance_signed_pdf');
  const fastAccDraft = attachments.some((a) => a.kind === 'fast_acceptance_draft');

  return (
    <>
      {/* 前置分支判断与决策摘要 */}
      <div className="card">
        <div className="card-title">
          <span>前置判断与智能流转分支</span>
          <span className={`badge ${plan.financeEntry === '资产报销' ? 'badge-purple' : 'badge-green'}`}>
            报销入口：{plan.financeEntry}
          </span>
        </div>

        <div className="row-between" style={{ marginBottom: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 12 }}>经费支出部门是否为本部门？</span>
          <div className="toggle-pill">
            <button
              className={caseData.isOwnDeptFunding ? 'active' : ''}
              onClick={() =>
                onUpdateCase({
                  isOwnDeptFunding: true,
                  stageStatus: { ...caseData.stageStatus, oa: 'skipped' },
                })
              }
            >
              是（跳过OA）
            </button>
            <button
              className={!caseData.isOwnDeptFunding ? 'active' : ''}
              onClick={() =>
                onUpdateCase({
                  isOwnDeptFunding: false,
                  stageStatus: {
                    ...caseData.stageStatus,
                    oa: caseData.stageStatus.oa === 'skipped' ? 'pending' : caseData.stageStatus.oa,
                  },
                })
              }
            >
              否（先走OA）
            </button>
          </div>
        </div>

        <div className="hint-box" style={{ marginBottom: 8 }}>
          <div style={{ fontWeight: 700, marginBottom: 3 }}>当前分支：{plan.branchLabel}</div>
          <div className="row-wrap" style={{ marginTop: 4 }}>
            <span className={`badge ${plan.needOa ? 'badge-amber' : 'badge-gray'}`}>
              {plan.needOa ? '需走 OA 传阅单' : '免 OA'}
            </span>
            <span className={`badge ${plan.needFastAcceptanceDoc ? 'badge-amber' : 'badge-green'}`}>
              {plan.needFastAcceptanceDoc ? '需纸质《快速验收单》' : '免纸质验收单（入库单视同）'}
            </span>
            <span className={`badge ${plan.needPhysicalPhoto ? 'badge-amber' : 'badge-gray'}`}>
              {plan.needPhysicalPhoto ? '需实物照片' : '无需实物照'}
            </span>
            <span className="badge badge-blue">
              明细 {caseData.items.length} 条 / ¥{itemsTotal.toFixed(2)}
            </span>
          </div>
        </div>

        {plan.hints.map((h, i) => (
          <div key={i} className="muted" style={{ marginBottom: 2 }}>
            • {h}
          </div>
        ))}
      </div>

      {/* 按实际办理顺序展示各环节卡片 */}
      <div className="card">
        <div className="card-title">
          <span>办理顺序看板（点击状态切换进度）</span>
          <button className="btn btn-sm" onClick={onOpenArchiveFolder}>
            📂 归档目录
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {allStagesOrdered.map((stage, idx) => {
            const isSkipped = plan.skippedStages.includes(stage);
            const state: StageState = isSkipped ? 'skipped' : caseData.stageStatus[stage] || 'pending';
            const badge = STATE_LABEL[state];

            return (
              <div key={stage} className={`stage-item ${state}`}>
                <div className="stage-header">
                  <div style={{ fontWeight: 700, fontSize: 12 }}>
                    {isSkipped ? '— ' : `${idx + 1}. `}
                    {STAGE_LABELS[stage]}
                  </div>
                  <button
                    className={`badge ${badge.cls}`}
                    style={{ border: 'none', cursor: isSkipped ? 'default' : 'pointer' }}
                    onClick={() => toggleStageState(stage)}
                  >
                    {badge.text}
                  </button>
                </div>

                {/* 环节一：致远 OA 快捷动作 */}
                {stage === 'oa' && !isSkipped && (
                  <div className="row-wrap">
                    <button
                      className="btn btn-sm"
                      onClick={() => onArmDownloadRename('oa_approval_pdf', 'OA请示审批单')}
                    >
                      ⬇️ 监听网页下载「请示审批单.pdf」
                    </button>
                    <span className="muted">
                      审批完结后在打印页点击采集可提炼字段；若通过浏览器「打印→另存为 PDF」导出，请保存到本地后在「附件库」导入即可自动重命名并计页。
                    </span>
                  </div>
                )}

                {/* 环节二：采购管理系统快捷动作 */}
                {stage === 'procurement' && (
                  <>
                    <div className="row-wrap">
                      <button className="btn btn-sm btn-primary" onClick={onGenerateExcel}>
                        📊 生成采购明细导入 Excel
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => onArmDownloadRename('procurement_application_pdf', '采购申请表')}
                      >
                        ⬇️ 监听导出「采购申请表.pdf」
                      </button>
                    </div>
                    {presets.fundingCards.length > 0 && (
                      <div className="row-wrap" style={{ marginTop: 2 }}>
                        <select
                          style={{ width: 'auto', flex: 1 }}
                          value={selectedFundingCardId}
                          onChange={(e) => setSelectedFundingCardId(e.target.value)}
                        >
                          <option value="">Step 4 常用经费卡（仅采购本步选用）</option>
                          {presets.fundingCards.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.fundName || c.accountNo} - {c.department} ({c.owner})
                            </option>
                          ))}
                        </select>
                        <button
                          className="btn btn-sm"
                          disabled={!selectedFundingCardId}
                          onClick={() => onFillCurrentPage({ selectedFundingCardId })}
                        >
                          填入经费弹窗
                        </button>
                      </div>
                    )}
                    <div className="muted">
                      Step 5 相关人员（部门副职，一般必填）：{caseData.reviewerName || '未预设（可在共享数据页配置）'}
                    </div>
                  </>
                )}

                {/* 环节四：资产入库分流队列 */}
                {stage === 'asset' && !isSkipped && (
                  <>
                    <div className="row-wrap">
                      <span className="badge badge-purple">固定资产 {plan.assetBuckets.fixed.length}</span>
                      <span className="badge badge-blue">低值品 {plan.assetBuckets.lowValue.length}</span>
                      <span className="badge badge-gray">易耗品 {plan.assetBuckets.consumable.length}</span>
                    </div>
                    {caseData.items.some((i) => classifyProcurementItem(i).bucket !== 'none') && (
                      <div className="row-wrap">
                        <select
                          style={{ width: 'auto', flex: 1 }}
                          value={selectedAssetItemIdx}
                          onChange={(e) => setSelectedAssetItemIdx(Number(e.target.value))}
                        >
                          {caseData.items.map((item, i) => {
                            const cls = classifyProcurementItem(item);
                            if (cls.bucket === 'none') return null;
                            return (
                              <option key={item.id} value={i}>
                                [{cls.tabHint}] {item.name} (¥{item.unitPrice}×{item.quantity})
                              </option>
                            );
                          })}
                        </select>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => onFillCurrentPage({ selectedItemIndex: selectedAssetItemIdx })}
                        >
                          回填当前明细
                        </button>
                      </div>
                    )}
                    <div className="row-wrap">
                      {plan.assetBuckets.fixed.length > 0 && (
                        <button
                          className="btn btn-sm"
                          onClick={() => onArmDownloadRename('asset_fixed_pdf', '固定资产入库单')}
                        >
                          ⬇️ 监听网页下载「固定资产入库单」
                        </button>
                      )}
                      {plan.assetBuckets.lowValue.length > 0 && (
                        <button
                          className="btn btn-sm"
                          onClick={() => onArmDownloadRename('asset_low_value_pdf', '低值品入库单')}
                        >
                          ⬇️ 监听网页下载「低值品入库单」
                        </button>
                      )}
                      {plan.assetBuckets.consumable.length > 0 && (
                        <button
                          className="btn btn-sm"
                          onClick={() => onArmDownloadRename('asset_consumable_pdf', '易耗品入库单')}
                        >
                          ⬇️ 监听网页下载「易耗品入库单」
                        </button>
                      )}
                    </div>
                    <div className="muted">
                      提示：*发票图片可直接上传电子发票 PDF；销售商/电话非必填无需填。若入库单是通过浏览器「打印→另存为 PDF」生成的，Chrome 不会经过下载拦截，请在「附件库」导入自动规范命名。
                    </div>
                  </>
                )}

                {/* 环节三：验收 */}
                {stage === 'acceptance' && (
                  <>
                    <div className="row-wrap">
                      {plan.needFastAcceptanceDoc && (
                        <button className="btn btn-sm btn-primary" onClick={onGenerateFastAcceptance}>
                          📄 生成《快速验收单.docx》
                        </button>
                      )}
                      <button
                        className="btn btn-sm"
                        onClick={() => onArmDownloadRename('completion_notice_pdf', '办结通知书')}
                      >
                        🖨️ 监听导出「办结通知书.pdf」
                      </button>
                    </div>
                    {plan.needFastAcceptanceDoc ? (
                      <div className="muted">
                        快速验收单状态：
                        {fastAccSigned
                          ? '✅ 已上传签章扫描件'
                          : fastAccDraft
                            ? '⏳ 已生成草稿，待打印签字盖章后去「附件库」扫描覆盖'
                            : '未生成（点击上方按钮自动填充生成）'}
                      </div>
                    ) : (
                      <div className="muted">
                        无固定资产全货物项目：直接上传资产系统导出的「低值品/易耗品入库单.pdf」视同快速验收单。
                      </div>
                    )}
                  </>
                )}

                {/* 环节五：财务报销 */}
                {stage === 'finance' && (
                  <>
                    <div className="row-wrap">
                      <span className="badge badge-blue">推荐入口：{plan.financeEntry}</span>
                      <span className="badge badge-green">
                        单据数：{docStats.totalPages} 页（{docStats.pdfCount} 份 PDF）
                      </span>
                      <span className="badge badge-amber">
                        报销额：¥{effectiveTotal.toFixed(2)}
                      </span>
                    </div>
                    <div className="muted">
                      Step 2 默认填「{caseData.financeExpenseRow || '委托业务费'}」行；Step 4 上传弹窗自动过滤已绑定的电子发票并校验文件名 ≤50 字。
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
};
