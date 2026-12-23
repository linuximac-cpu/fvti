import React, { useState } from 'react';
import {
  CaseData,
  CustomFieldBinding,
  DetectedField,
  PresetLibraries,
  SharedFieldKey,
} from '../../core/schema';
import { AggregatedInspectionResponse } from '../../shared/messages';

interface Props {
  caseData: CaseData;
  presets: PresetLibraries;
  inspection: AggregatedInspectionResponse | null;
  onRefreshInspect: () => void;
  onSavePresets: (next: PresetLibraries) => void;
  onToast: (msg: string) => void;
}

const SHARED_FIELD_OPTIONS: { key: SharedFieldKey; label: string }[] = [
  { key: 'projectName', label: '项目名称 / 摘要 / 备注' },
  { key: 'fundingSource', label: '经费来源' },
  { key: 'applyReason', label: '申购理由' },
  { key: 'projectUsage', label: '项目用途' },
  { key: 'applicantName', label: '经办人 / 联系人' },
  { key: 'applicantPhone', label: '联系电话' },
  { key: 'applicantDept', label: '申购单位 / 拟稿部门' },
  { key: 'supplierName', label: '供应商名称' },
  { key: 'supplierContact', label: '供应商联系人' },
  { key: 'supplierPhone', label: '供应商联系电话' },
  { key: 'supplierAddress', label: '供应商地址' },
  { key: 'reviewerName', label: '相关人员（部门副职）' },
  { key: 'procurementTrackingNo', label: '采购追踪号' },
  { key: 'deliveryDate', label: '供货时间' },
  { key: 'acceptanceDate', label: '验收时间' },
  { key: 'acceptanceSummary', label: '验收意见' },
  { key: 'totalAmount', label: '项目/报销总金额' },
  { key: 'invoiceNumber', label: '电子发票号码' },
  { key: 'invoiceDate', label: '开票日期' },
  { key: 'invoiceSeller', label: '发票销售方（资产厂家）' },
  { key: 'invoiceAmount', label: '发票价税合计' },
  { key: 'warrantyDate', label: '保修期限（开票+1年）' },
  { key: 'docPageCount', label: '单据数（PDF总页数）' },
];

const REASON_LABELS: Record<string, string> = {
  asterisk: '红*必填',
  yellow_bg: '黄底必填(OA)',
  orange_border: '橙框必填(资产)',
  html_required: 'HTML必填',
  business_default: '业务一般必填',
};

const SOURCE_LABELS: Record<string, { text: string; cls: string }> = {
  system_auto: { text: '系统带出', cls: 'badge-gray' },
  prev_stage: { text: '上环节提取', cls: 'badge-green' },
  prefill: { text: '可预填', cls: 'badge-blue' },
  invoice: { text: '发票解析', cls: 'badge-amber' },
  computed: { text: '规则计算', cls: 'badge-purple' },
  manual: { text: '手动填写', cls: 'badge-gray' },
};

export const InspectorTab: React.FC<Props> = ({
  caseData,
  presets,
  inspection,
  onRefreshInspect,
  onSavePresets,
  onToast,
}) => {
  const [selectedMapping, setSelectedMapping] = useState<Record<string, SharedFieldKey>>({});

  const allFields: DetectedField[] = inspection
    ? inspection.frames.flatMap((f) => f.fields)
    : [];

  // M7: 优先读取全局预设中的自定义映射（同时兼容展示当前事项历史残留绑定）
  const globalBindings = presets.customBindings || [];
  const legacyOnly = (caseData.customBindings || []).filter(
    (lb) => !globalBindings.some((gb) => gb.hostPattern === lb.hostPattern && gb.selector === lb.selector)
  );
  const allBindings = [...globalBindings, ...legacyOnly];

  const bindField = (field: DetectedField) => {
    const key = selectedMapping[field.id] || field.suggestedMapping || 'projectName';
    let host = '';
    try {
      host = new URL(field.frameUrl).hostname;
    } catch {
      host = '';
    }
    const newBinding: CustomFieldBinding = {
      id: `bind_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      hostPattern: host,
      labelText: field.label,
      selector: field.selector,
      sharedFieldKey: key,
      mode: 'fill',
    };
    const next = [
      ...globalBindings.filter((b) => !(b.hostPattern === host && b.selector === field.selector)),
      newBinding,
    ];
    onSavePresets({ ...presets, customBindings: next });
    onToast(
      `已全局绑定字段「${field.label}」→「${SHARED_FIELD_OPTIONS.find((o) => o.key === key)?.label}」（新建事项也会自动复用）`
    );
  };

  const removeBinding = (id: string) => {
    onSavePresets({
      ...presets,
      customBindings: globalBindings.filter((b) => b.id !== id),
    });
  };

  return (
    <>
      <div className="card">
        <div className="card-title">
          <span>通用页面/弹窗字段嗅探器</span>
          <button className="btn btn-sm btn-primary" onClick={onRefreshInspect}>
            🔍 重新扫描全部帧
          </button>
        </div>

        <div className="muted" style={{ marginBottom: 6 }}>
          自动穿透主页面、嵌套 iframe 与独立弹窗，识别字段名称、必填星号/黄底/橙框与附件区；遇到 1 万以上变体、暂缺验收页或资产报销页时，可直接将任意字段绑定到共享数据实现自动填报（全局生效，跨事项复用）。
        </div>

        {inspection ? (
          <div className="row-wrap">
            <span className="badge badge-blue">
              窗口类型：{inspection.windowType === 'popup' ? '独立弹窗' : '普通标签页'}
            </span>
            <span className="badge badge-purple">扫描帧数：{inspection.frames.length}</span>
            <span className="badge badge-green">发现字段：{allFields.length}</span>
            <span className="badge badge-amber">
              必填项：{allFields.filter((f) => f.required).length}
            </span>
          </div>
        ) : (
          <div className="warn-box">请先点击「重新扫描全部帧」以分析当前打开的业务网页或弹窗。</div>
        )}
      </div>

      {/* 已保存的全局自定义绑定规则 */}
      {allBindings.length > 0 && (
        <div className="card">
          <div className="card-title">
            <span>全局自定义字段映射（{allBindings.length} · 跨事项复用）</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {allBindings.map((b) => (
              <div key={b.id} className="row-between item-card">
                <div style={{ fontSize: 12 }}>
                  <strong>{b.labelText}</strong> →{' '}
                  <span className="badge badge-blue">
                    {SHARED_FIELD_OPTIONS.find((o) => o.key === b.sharedFieldKey)?.label || b.sharedFieldKey}
                  </span>
                  <div className="muted">站点：{b.hostPattern || '任意'} | {b.selector}</div>
                </div>
                <button className="btn btn-sm btn-danger" onClick={() => removeBinding(b.id)}>
                  移除
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 扫描出的页面字段列表 */}
      <div className="card">
        <div className="card-title">
          <span>当前页面识别到的字段分析列表（{allFields.length}）</span>
        </div>

        {allFields.length === 0 ? (
          <div className="muted">当前页未检测到可见输入控件。若目标页面为弹窗或切换了子 Tab，请重新点击扫描。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {allFields.map((f) => {
              const src = SOURCE_LABELS[f.sourceCategory || 'manual'] || SOURCE_LABELS.manual;
              return (
                <div key={f.id} className="item-card">
                  <div className="row-between">
                    <span style={{ fontWeight: 700, fontSize: 12 }}>
                      {f.required && <span className="req-star">*</span>}
                      {f.label}
                    </span>
                    <span className={`badge ${src.cls}`}>{src.text}</span>
                  </div>

                  <div className="row-wrap">
                    <span className="badge badge-gray">{f.tagName}/{f.inputType}</span>
                    {f.requiredReason.map((r) => (
                      <span key={r} className="badge badge-red">
                        {REASON_LABELS[r] || r}
                      </span>
                    ))}
                    {f.value && (
                      <span className="muted">
                        当前值：{f.value.slice(0, 26)}
                        {f.value.length > 26 ? '…' : ''}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 4 }}>
                    <select
                      style={{ flex: 1 }}
                      value={selectedMapping[f.id] || f.suggestedMapping || 'projectName'}
                      onChange={(e) =>
                        setSelectedMapping({
                          ...selectedMapping,
                          [f.id]: e.target.value as SharedFieldKey,
                        })
                      }
                    >
                      {SHARED_FIELD_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          映射到：{opt.label}
                        </option>
                      ))}
                    </select>
                    <button className="btn btn-sm btn-primary" onClick={() => bindField(f)}>
                      绑定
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
