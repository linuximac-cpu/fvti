import React, { useState } from 'react';
import { calcFinanceCharLength } from '../../core/pdfUtils';
import {
  ALLOWED_UNITS,
  CaseData,
  GoodsSubType,
  ItemKind,
  PresetLibraries,
  ProcurementItem,
} from '../../core/schema';
import { calcItemsTotalAmount, calcWarrantyDate, classifyProcurementItem } from '../../core/workflow';

interface Props {
  caseData: CaseData;
  presets: PresetLibraries;
  onUpdateCase: (patch: Partial<CaseData>) => void;
  onSavePresets: (next: PresetLibraries) => void;
  onImportInvoicePdf: (file: File) => void;
  onToast: (msg: string) => void;
}

export const DataTab: React.FC<Props> = ({
  caseData,
  presets,
  onUpdateCase,
  onSavePresets,
  onImportInvoicePdf,
  onToast,
}) => {
  const [showPresets, setShowPresets] = useState(false);

  const addItem = () => {
    const newItem: ProcurementItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      itemKind: 'goods',
      goodsSubType: 'equipment',
      unitPrice: 0,
      quantity: 1,
      brand: '',
      spec: '',
      techParams: '',
      unit: '台',
      acceptanceResult: '合格',
    };
    onUpdateCase({ items: [...caseData.items, newItem] });
  };

  const updateItem = (id: string, patch: Partial<ProcurementItem>) => {
    onUpdateCase({
      items: caseData.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    });
  };

  const removeItem = (id: string) => {
    onUpdateCase({ items: caseData.items.filter((it) => it.id !== id) });
  };

  const saveCurrentSupplierToPreset = () => {
    if (!caseData.supplierName.trim()) {
      onToast('请先填写供应商名称');
      return;
    }
    const exists = presets.suppliers.some((s) => s.name === caseData.supplierName.trim());
    const nextList = exists
      ? presets.suppliers.map((s) =>
          s.name === caseData.supplierName.trim()
            ? {
                ...s,
                contact: caseData.supplierContact,
                phone: caseData.supplierPhone,
                address: caseData.supplierAddress,
              }
            : s
        )
      : [
          ...presets.suppliers,
          {
            id: `sup_${Date.now()}`,
            name: caseData.supplierName.trim(),
            contact: caseData.supplierContact,
            phone: caseData.supplierPhone,
            address: caseData.supplierAddress,
          },
        ];
    onSavePresets({ ...presets, suppliers: nextList });
    onToast(`已将「${caseData.supplierName}」存入常用供应商库`);
  };

  const saveReviewerToPreset = () => {
    const r = caseData.reviewerName.trim();
    if (!r) return;
    if (!presets.reviewers.includes(r)) {
      onSavePresets({ ...presets, reviewers: [...presets.reviewers, r] });
      onToast(`已将「${r}」存入常用审核人库`);
    }
  };

  const shortNameBase = caseData.shortName || caseData.projectName;
  const worstCaseFileLen = calcFinanceCharLength(`${shortNameBase}固定资产入库单.pdf`);

  return (
    <>
      {/* 共享主数据 */}
      <div className="card">
        <div className="card-title">
          <span>共享主数据（跨环节复用）</span>
          <span className={`badge ${worstCaseFileLen <= 100 ? 'badge-green' : 'badge-red'}`}>
            命名估算 {worstCaseFileLen}/100字符
          </span>
        </div>

        <div className="field-grid">
          <div className="field-group full">
            <label className="field-label">
              <span><span className="req-star">*</span>项目名称（同步采购/资产备注/财务摘要）</span>
            </label>
            <input
              type="text"
              value={caseData.projectName}
              placeholder="例如：视频监控综合调度终端采购"
              onChange={(e) => onUpdateCase({ projectName: e.target.value })}
            />
          </div>

          <div className="field-group full">
            <label className="field-label">
              <span>归档命名简称（留空则自动按项目名称安全截断 ≤50字）</span>
            </label>
            <input
              type="text"
              value={caseData.shortName}
              placeholder="留空则直接取项目名称"
              onChange={(e) => onUpdateCase({ shortName: e.target.value })}
            />
          </div>

          <div className="field-group full">
            <label className="field-label">
              <span><span className="req-star">*</span>经费来源</span>
            </label>
            <input
              type="text"
              value={caseData.fundingSource}
              placeholder="例如：学校实验实训中心实训条件建设经费"
              onChange={(e) => onUpdateCase({ fundingSource: e.target.value })}
            />
          </div>

          <div className="field-group full">
            <label className="field-label">
              <span><span className="req-star">*</span>申购理由</span>
            </label>
            <textarea
              value={caseData.applyReason}
              placeholder="可从 OA 审批正文一键提取，确认修改后回填采购页"
              onChange={(e) => onUpdateCase({ applyReason: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label">项目用途（决定快速验收单分类）</label>
            <select
              value={caseData.projectUsage}
              onChange={(e) => onUpdateCase({ projectUsage: e.target.value })}
            >
              <option value="教学">教学（→其他项目）</option>
              <option value="科研">科研（→科研项目）</option>
              <option value="行政">行政（→其他项目）</option>
              <option value="后勤">后勤（→其他项目）</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label">财务报销子项目行</label>
            <input
              type="text"
              value={caseData.financeExpenseRow}
              placeholder="默认：委托业务费"
              onChange={(e) => onUpdateCase({ financeExpenseRow: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label">经办人 / 联系人</label>
            <input
              type="text"
              value={caseData.applicantName}
              placeholder="系统带出或手填"
              onChange={(e) => onUpdateCase({ applicantName: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label">联系电话</label>
            <input
              type="text"
              value={caseData.applicantPhone}
              placeholder="系统带出或手填"
              onChange={(e) => onUpdateCase({ applicantPhone: e.target.value })}
            />
          </div>

          <div className="field-group full">
            <label className="field-label">申购单位 / 拟稿部门</label>
            <input
              type="text"
              value={caseData.applicantDept}
              placeholder="例如：204 - 信息工程学院"
              onChange={(e) => onUpdateCase({ applicantDept: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label">
              <span>采购 Step 5 相关人员（部门副职，一般必填）</span>
            </label>
            <div style={{ display: 'flex', gap: 4 }}>
              <input
                type="text"
                value={caseData.reviewerName}
                placeholder="姓名或工号"
                onChange={(e) => onUpdateCase({ reviewerName: e.target.value })}
              />
              <button className="btn btn-sm" title="存为常用审核人" onClick={saveReviewerToPreset}>
                存
              </button>
            </div>
            {presets.reviewers.length > 0 && (
              <div className="row-wrap" style={{ marginTop: 3 }}>
                {presets.reviewers.map((r) => (
                  <button
                    key={r}
                    className="btn btn-sm"
                    onClick={() => onUpdateCase({ reviewerName: r })}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="field-group">
            <label className="field-label">供货 / 验收日期</label>
            <input
              type="date"
              value={caseData.acceptanceDate}
              onChange={(e) =>
                onUpdateCase({ acceptanceDate: e.target.value, deliveryDate: e.target.value })
              }
            />
          </div>
        </div>
      </div>

      {/* 供应商预填与常用库 */}
      <div className="card">
        <div className="card-title">
          <span>供应商信息（预填 / 首次手填一键采集）</span>
          <button className="btn btn-sm" onClick={saveCurrentSupplierToPreset}>
            ⭐ 存为常用
          </button>
        </div>

        {presets.suppliers.length > 0 && (
          <div style={{ marginBottom: 8 }}>
            <select
              value=""
              onChange={(e) => {
                const sup = presets.suppliers.find((s) => s.id === e.target.value);
                if (sup) {
                  onUpdateCase({
                    supplierName: sup.name,
                    supplierContact: sup.contact,
                    supplierPhone: sup.phone,
                    supplierAddress: sup.address || '',
                  });
                }
              }}
            >
              <option value="">从常用供应商库一键填入...</option>
              {presets.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}（{s.contact} {s.phone}）
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field-grid">
          <div className="field-group full">
            <label className="field-label">
              <span><span className="req-star">*</span>供应商名称（复用：快速验收单 / 资产*厂家 / 财务对公参考）</span>
            </label>
            <input
              type="text"
              value={caseData.supplierName}
              onChange={(e) => onUpdateCase({ supplierName: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label"><span className="req-star">*</span>供应商联系人</label>
            <input
              type="text"
              value={caseData.supplierContact}
              onChange={(e) => onUpdateCase({ supplierContact: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label"><span className="req-star">*</span>供应商联系电话</label>
            <input
              type="text"
              value={caseData.supplierPhone}
              onChange={(e) => onUpdateCase({ supplierPhone: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* 统一采购明细主表 */}
      <div className="card">
        <div className="card-title">
          <span>统一采购明细主表（合计 ¥{calcItemsTotalAmount(caseData.items).toFixed(2)}）</span>
          <button className="btn btn-sm btn-primary" onClick={addItem}>
            + 新增明细
          </button>
        </div>

        {caseData.items.length === 0 ? (
          <div className="muted" style={{ padding: '6px 0' }}>
            尚未添加明细。填写后可一键校验并生成 7 列采购导入 Excel，并自动判定资产分流与验收/报销分支。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {caseData.items.map((item, idx) => {
              const cls = classifyProcurementItem(item);
              const badgeCls =
                cls.bucket === 'fixed'
                  ? 'badge-purple'
                  : cls.bucket === 'low_value'
                    ? 'badge-blue'
                    : cls.bucket === 'consumable'
                      ? 'badge-amber'
                      : 'badge-gray';
              return (
                <div key={item.id} className="item-card">
                  <div className="row-between">
                    <span style={{ fontWeight: 700, fontSize: 12 }}>
                      #{idx + 1} <span className={`badge ${badgeCls}`}>{cls.tabHint || '服务（不入库）'}</span>
                    </span>
                    <button className="btn btn-sm btn-danger" onClick={() => removeItem(item.id)}>
                      删除
                    </button>
                  </div>

                  <div className="field-grid">
                    <div className="field-group full">
                      <label className="field-label"><span className="req-star">*</span>物资 / 服务名称</label>
                      <input
                        type="text"
                        value={item.name}
                        placeholder="如：视频监控综合调度终端"
                        onChange={(e) => updateItem(item.id, { name: e.target.value })}
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label">明细大类</label>
                      <select
                        value={item.itemKind}
                        onChange={(e) => updateItem(item.id, { itemKind: e.target.value as ItemKind })}
                      >
                        <option value="goods">货物</option>
                        <option value="service">服务</option>
                      </select>
                    </div>

                    <div className="field-group">
                      <label className="field-label">货物子类（定固资门槛）</label>
                      <select
                        disabled={item.itemKind === 'service'}
                        value={item.goodsSubType}
                        onChange={(e) =>
                          updateItem(item.id, { goodsSubType: e.target.value as GoodsSubType })
                        }
                      >
                        <option value="equipment">一般设备（≥1000固资）</option>
                        <option value="furniture">家具/用具（≥500固资）</option>
                        <option value="book">图书（全额固资）</option>
                        <option value="software">软件/无形（≥1000固资）</option>
                        <option value="general">其他常规货物</option>
                      </select>
                    </div>

                    <div className="field-group">
                      <label className="field-label"><span className="req-star">*</span>单价（元）</label>
                      <input
                        type="number"
                        step="0.01"
                        value={item.unitPrice || ''}
                        onChange={(e) => updateItem(item.id, { unitPrice: parseFloat(e.target.value) || 0 })}
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label"><span className="req-star">*</span>数量 & 单位（61白名单）</label>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <input
                          type="number"
                          style={{ width: '52%' }}
                          value={item.quantity || ''}
                          onChange={(e) => updateItem(item.id, { quantity: parseFloat(e.target.value) || 0 })}
                        />
                        <select
                          style={{ width: '48%' }}
                          value={item.unit}
                          onChange={(e) => updateItem(item.id, { unit: e.target.value })}
                        >
                          {ALLOWED_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="field-group">
                      <label className="field-label">品牌（空自动补 /）</label>
                      <input
                        type="text"
                        value={item.brand}
                        placeholder="无则留空"
                        onChange={(e) => updateItem(item.id, { brand: e.target.value })}
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label">规格型号（空自动补 /）</label>
                      <input
                        type="text"
                        value={item.spec}
                        placeholder="无则留空"
                        onChange={(e) => updateItem(item.id, { spec: e.target.value })}
                      />
                    </div>

                    <div className="field-group full">
                      <label className="field-label">主要技术参数（空自动补 /）</label>
                      <input
                        type="text"
                        value={item.techParams}
                        placeholder="同步用于采购导入与快速验收单技术标准列"
                        onChange={(e) => updateItem(item.id, { techParams: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 电子发票离线解析池 */}
      <div className="card">
        <div className="card-title">
          <span>电子发票解析池（离线提取，供资产与税票录入）</span>
          <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
            📄 导入发票 PDF
            <input
              type="file"
              accept=".pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportInvoicePdf(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {caseData.invoices.length === 0 ? (
          <div className="muted">
            导入电子发票 PDF（暂不支持 OFD 自动解析）后自动离线提取：发票号、开票日期（自动推算保修期+1年）、销售方名称（资产*厂家）、价税合计，并可直接复用于资产`*发票图片`！
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {caseData.invoices.map((inv, idx) => (
              <div key={inv.id} className="item-card">
                <div className="row-between">
                  <span style={{ fontWeight: 700, fontSize: 12 }}>
                    发票 #{idx + 1} · ¥{Number(inv.totalAmount || 0).toFixed(2)}
                  </span>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() =>
                      onUpdateCase({ invoices: caseData.invoices.filter((x) => x.id !== inv.id) })
                    }
                  >
                    删除
                  </button>
                </div>
                <div className="field-grid">
                  <div className="field-group full">
                    <label className="field-label">发票号码（20位数电票号）</label>
                    <input
                      type="text"
                      value={inv.invoiceNumber}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, invoiceNumber: e.target.value } : x
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">开票日期（保修期：{calcWarrantyDate(inv.issueDate) || '—'}）</label>
                    <input
                      type="date"
                      value={inv.issueDate}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, issueDate: e.target.value } : x
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">价税合计（元）</label>
                    <input
                      type="number"
                      step="0.01"
                      value={inv.totalAmount || ''}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, totalAmount: parseFloat(e.target.value) || 0 } : x
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="field-group full">
                    <label className="field-label">销售方 / 资产*厂家</label>
                    <input
                      type="text"
                      value={inv.sellerName}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, sellerName: e.target.value } : x
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">开户银行（对公参考）</label>
                    <input
                      type="text"
                      value={inv.sellerBankName || ''}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, sellerBankName: e.target.value } : x
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">收款账号（对公参考）</label>
                    <input
                      type="text"
                      value={inv.sellerBankAccount || ''}
                      onChange={(e) =>
                        onUpdateCase({
                          invoices: caseData.invoices.map((x) =>
                            x.id === inv.id ? { ...x, sellerBankAccount: e.target.value } : x
                          ),
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 资产常用记忆项（可折叠） */}
      <div className="card">
        <div className="card-title">
          <span>资产常用填报项记忆（可选快填）</span>
          <button className="btn btn-sm" onClick={() => setShowPresets(!showPresets)}>
            {showPresets ? '收起' : '展开配置'}
          </button>
        </div>
        {showPresets && (
          <div className="field-grid">
            <div className="field-group">
              <label className="field-label">常用使用单位</label>
              <input
                type="text"
                value={presets.assetPrefs.useDept}
                placeholder="如：实训中心（爱403）"
                onChange={(e) =>
                  onSavePresets({
                    ...presets,
                    assetPrefs: { ...presets.assetPrefs, useDept: e.target.value },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">常用存放地</label>
              <input
                type="text"
                value={presets.assetPrefs.storageLocation}
                placeholder="如：爱心楼403"
                onChange={(e) =>
                  onSavePresets({
                    ...presets,
                    assetPrefs: { ...presets.assetPrefs, storageLocation: e.target.value },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">常用使用人 / 管理人</label>
              <input
                type="text"
                value={presets.assetPrefs.userName}
                onChange={(e) =>
                  onSavePresets({
                    ...presets,
                    assetPrefs: { ...presets.assetPrefs, userName: e.target.value },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">常用经费科目</label>
              <input
                type="text"
                value={presets.assetPrefs.fundSubject}
                onChange={(e) =>
                  onSavePresets({
                    ...presets,
                    assetPrefs: { ...presets.assetPrefs, fundSubject: e.target.value },
                  })
                }
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
};
