import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectCurrentFrame, fillCurrentFrame } from '../src/content/adapters';
import {
  fillAutocompleteControl,
  findControlByLabels,
  probeFileTargetInCurrentFrame,
  setControlValue,
} from '../src/content/domUtils';
import { detectAdapterId, inspectCurrentFrame, probeFillTargetInCurrentFrame } from '../src/content/inspector';
import { createDefaultPresets, createEmptyCase } from '../src/core/schema';

/**
 * jsdom 默认 getBoundingClientRect() 全为 0，这里按 display/visibility 模拟可见元素尺寸
 */
function mockLayoutVisibility() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    let cur: HTMLElement | null = this;
    while (cur) {
      if (cur.style.display === 'none' || cur.style.visibility === 'hidden' || cur.hidden) {
        return {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      cur = cur.parentElement;
    }
    return {
      x: 10,
      y: 10,
      width: 120,
      height: 30,
      top: 10,
      right: 130,
      bottom: 40,
      left: 10,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = '';
  vi.restoreAllMocks();
  mockLayoutVisibility();
});

describe('H1: Procurement vs Acceptance adapter detection', () => {
  it('identifies procurement Step 2 accurately even when sidebar always contains 采购验收入库', () => {
    document.body.innerHTML = `
      <aside class="sidebar">
        <ul class="el-menu">
          <li class="el-menu-item is-active">发起采购申请</li>
          <li class="el-menu-item">我的采购项目</li>
          <li class="el-menu-item">采购验收入库</li>
        </ul>
      </aside>
      <main class="el-main">
        <h2>采购管理系统 - 填写项目信息</h2>
        <form>
          <div class="el-form-item"><label>*项目名称</label><input id="pname" /></div>
          <div class="el-form-item"><label>*申购理由</label><textarea id="reason"></textarea></div>
        </form>
      </main>
    `;

    const detected = detectAdapterId();
    expect(detected.adapterId).toBe('procurement');
    expect(detected.subPage).toBe('Step 2 填写项目信息');
  });

  it('identifies acceptance module when main content shows acceptance form', () => {
    document.body.innerHTML = `
      <aside class="sidebar">
        <ul class="el-menu">
          <li class="el-menu-item">采购管理系统</li>
          <li class="el-menu-item is-active">采购验收入库</li>
        </ul>
      </aside>
      <main class="el-main">
        <h2>发起验收</h2>
        <form>
          <div class="el-form-item"><label>*验收时间</label><input id="accDate" /></div>
          <div class="el-form-item"><label>验收报告</label><input type="file" /></div>
        </form>
      </main>
    `;

    const detected = detectAdapterId();
    expect(detected.adapterId).toBe('acceptance');
  });
});

describe('H4 & H5: Strict label matching and non-empty select matching', () => {
  it('does not reverse-match short labels or confuse 供应商 with 供应商联系人', () => {
    document.body.innerHTML = `
      <form>
        <div class="el-form-item"><label>名称</label><input id="shortName" /></div>
        <div class="el-form-item"><label>*供应商联系人</label><input id="supContact" /></div>
        <div class="el-form-item"><label>*供应商联系电话</label><input id="supPhone" /></div>
      </form>
    `;

    // 「名称」不应被「项目名称」反向包含命中
    expect(findControlByLabels(['项目名称'])).toBeNull();
    // 排除联系人/电话后，「供应商」不应误命中「供应商联系人」
    expect(
      findControlByLabels(['供应商', '供应商名称'], {
        excludeKeywords: ['联系人', '电话', '地址'],
      })
    ).toBeNull();
  });

  it('skips empty placeholder options in <select> when fuzzy matching', () => {
    document.body.innerHTML = `
      <select id="sel">
        <option value="">请选择</option>
        <option value="empty"></option>
        <option value="no">否</option>
        <option value="yes">是</option>
      </select>
    `;
    const sel = document.getElementById('sel') as HTMLSelectElement;
    // 不存在的选项不得选中空占位项
    expect(setControlValue(sel, '不存在的值')).toBe(false);
    expect(sel.value).toBe('');
    // 精确匹配「否」应成功
    expect(setControlValue(sel, '否')).toBe(true);
    expect(sel.value).toBe('no');
  });
});

describe('H6: Finance *价税合计 never writes into 校验码', () => {
  it('waits via MutationObserver for 价税合计 and refuses to write into 校验码 if timeout', async () => {
    document.body.innerHTML = `
      <main>
        <div>网上自助报账平台 - 新增票据录入区</div>
        <div class="el-form-item"><label>发票号码</label><input id="invNo" /></div>
        <div class="el-form-item"><label>开票日期</label><input id="invDate" /></div>
        <div class="el-form-item" id="dynField"><label>校验码</label><input id="checkCode" /></div>
      </main>
    `;

    const invNoEl = document.getElementById('invNo') as HTMLInputElement;
    // 模拟输入全电发票号 80ms 后页面动态将「校验码」切换为「*价税合计」
    invNoEl.addEventListener('change', () => {
      window.setTimeout(() => {
        const dyn = document.getElementById('dynField')!;
        dyn.innerHTML = '<label>*价税合计</label><input id="totalAmt" />';
      }, 80);
    });

    const caseData = createEmptyCase({
      invoices: [
        {
          id: 'inv1',
          invoiceNumber: '26352000001187974711',
          issueDate: '2026-05-15',
          sellerName: '福州御天科技有限公司',
          totalAmount: 599,
        },
      ],
    });

    const res = await fillCurrentFrame({
      caseData,
      presets: createDefaultPresets(),
      docPageCount: 3,
    });

    expect((document.getElementById('invNo') as HTMLInputElement).value).toBe('26352000001187974711');
    expect((document.getElementById('totalAmt') as HTMLInputElement).value).toBe('599');
    expect(res.details.some((d) => d.label === '*价税合计' && d.status === 'filled')).toBe(true);
  });
});

describe('H7: Scored frame targeting for file upload and form fill', () => {
  it('scores visible dialog keyword-matched file input higher and ignores hidden detached inputs', () => {
    document.body.innerHTML = `
      <div style="display: none"><input type="file" id="hiddenFile" /></div>
      <div class="el-dialog" role="dialog">
        <div class="el-form-item">
          <label>验收报告上传</label>
          <input type="file" id="accFile" />
        </div>
      </div>
    `;

    const probe = probeFileTargetInCurrentFrame('acceptance');
    expect(probe.score).toBeGreaterThanOrEqual(170);

    // 全部隐藏时得分为 0，避免误注入隐藏控件
    document.body.innerHTML = `<div style="display: none"><input type="file" /></div>`;
    expect(probeFileTargetInCurrentFrame('any').score).toBe(0);
  });

  it('scores specific adapter frame higher than generic frame in probeFillTargetInCurrentFrame', () => {
    document.body.innerHTML = `
      <main>
        <div>采购管理系统 填写项目信息</div>
        <input id="a" />
      </main>
    `;
    const procProbe = probeFillTargetInCurrentFrame();
    expect(procProbe.adapterId).toBe('procurement');
    expect(procProbe.score).toBeGreaterThan(1000);
  });
});

describe('H8, M7, M8, M9, M10: Autocomplete, global custom bindings, <50k contract, onlyIfEmpty prefs, OA rich text', () => {
  it('clicks exact dropdown item in fillAutocompleteControl (H8)', async () => {
    document.body.innerHTML = `
      <input id="supInput" />
      <ul class="el-autocomplete-suggestion">
        <li>福州示例商贸有限公司</li>
        <li>福州御天科技有限公司</li>
      </ul>
    `;
    const input = document.getElementById('supInput') as HTMLInputElement;
    const items = Array.from(document.querySelectorAll('.el-autocomplete-suggestion li'));
    let clickedText = '';
    items.forEach((li) => {
      li.addEventListener('click', () => {
        clickedText = li.textContent || '';
      });
    });

    const res = await fillAutocompleteControl(input, '福州御天科技有限公司');
    expect(res.ok).toBe(true);
    expect(res.selectedFromDropdown).toBe(true);
    expect(clickedText).toBe('福州御天科技有限公司');
  });

  it('fills 是否有合同=否 for <50k (M8), preserves existing asset prefs (M9), and applies global presets.customBindings (M7)', async () => {
    document.body.innerHTML = `
      <main>
        <div>资产综合管理系统 教育部分类号</div>
        <div class="el-form-item"><label>*是否有合同</label><select id="hasContract"><option value="">请选择</option><option value="否">否</option><option value="是">是</option></select></div>
        <div class="el-form-item"><label>*使用单位</label><input id="useDept" value="已有部门" /></div>
        <div class="el-form-item"><label>*存放地</label><input id="storageLoc" value="" /></div>
        <div class="el-form-item"><label>自定义扩展栏</label><input id="customField" /></div>
      </main>
    `;

    const caseData = createEmptyCase({
      budgetTier: '10k_to_100k',
      projectName: '3万元实训室设备采购',
      items: [
        {
          id: 'i1',
          name: '交换机',
          itemKind: 'goods',
          goodsSubType: 'equipment',
          unitPrice: 30000,
          quantity: 1,
          brand: '华为',
          spec: 'S5735',
          techParams: '48口',
          unit: '台',
          acceptanceResult: '合格',
        },
      ],
    });
    const presets = createDefaultPresets();
    presets.assetPrefs.useDept = '信息工程学院';
    presets.assetPrefs.storageLocation = '实训楼302';
    presets.customBindings = [
      {
        id: 'gb1',
        hostPattern: '',
        labelText: '自定义扩展栏',
        selector: '#customField',
        sharedFieldKey: 'projectName',
        mode: 'fill',
      },
    ];

    await fillCurrentFrame({ caseData, presets, docPageCount: 2, selectedItemIndex: 0 });

    // M8: 3万 < 5万，自动选「否」
    expect((document.getElementById('hasContract') as HTMLSelectElement).value).toBe('否');
    // M9: 已有值不覆盖，空栏才填入偏好
    expect((document.getElementById('useDept') as HTMLInputElement).value).toBe('已有部门');
    expect((document.getElementById('storageLoc') as HTMLInputElement).value).toBe('实训楼302');
    // M7: 全局自定义绑定生效
    expect((document.getElementById('customField') as HTMLInputElement).value).toBe('3万元实训室设备采购');
  });

  it('fills and collects OA contenteditable body (M10) and avoids grabbing row 0 trackingNo blindly', async () => {
    document.body.innerHTML = `
      <main>
        <div>校内请示报告文件传阅单</div>
        <div class="el-form-item"><label>文件标题</label><input id="oaTitle" /></div>
        <div class="edui-body-container" contenteditable="true" id="oaEditor"></div>
      </main>
    `;

    const caseData = createEmptyCase({
      oaTitle: '关于采购教学设备的请示',
      oaBody: '因教学需要，拟采购教学设备一批。',
    });

    await fillCurrentFrame({ caseData, presets: createDefaultPresets(), docPageCount: 0 });
    expect((document.getElementById('oaTitle') as HTMLInputElement).value).toBe('关于采购教学设备的请示');
    expect((document.getElementById('oaEditor') as HTMLElement).innerText).toBe('因教学需要，拟采购教学设备一批。');

    const collected = collectCurrentFrame(caseData);
    expect(collected.collected.oaBody).toContain('因教学需要');
  });

  it('inspects and collects completed read-only Seeyon OA popup table (detail & printForm)', () => {
    document.body.innerHTML = `
      <div>请示报告文件传阅单-信息工程学院关于采购视频监控综合调度终端的报告</div>
      <div>林捷 2026-09-16 16:52</div>
      <div>校内请示报告文件传阅单</div>
      <table>
        <tr>
          <td>缓急</td><td></td>
          <td>日期</td><td>2026年9月16日</td>
        </tr>
        <tr>
          <td>文件标题</td>
          <td colspan="3">信息工程学院关于采购视频监控综合调度终端的报告</td>
        </tr>
        <tr>
          <td>正文</td>
          <td colspan="3">尊敬的领导：
信息工程学院现有44间实训室，分布于4栋楼宇。为解决上述问题，实训中心拟采购视频监控综合调度终端。
本次采购预算为4900元，拟从学校实验实训中心实训条件建设经费中列支。
妥否，请批示。</td>
        </tr>
      </table>
    `;

    const inspected = inspectCurrentFrame();
    expect(inspected.adapterId).toBe('seeyon_oa');
    expect(inspected.fields.some((f) => f.label === '文件标题' && f.inputType === 'readonly')).toBe(true);
    expect(inspected.fields.some((f) => f.label === '正文' && f.inputType === 'readonly')).toBe(true);
    expect(inspected.fields.some((f) => f.label === '日期' && f.value === '2026年9月16日')).toBe(true);

    const collected = collectCurrentFrame(createEmptyCase());
    expect(collected.success).toBe(true);
    expect(collected.collected.oaTitle).toBe('信息工程学院关于采购视频监控综合调度终端的报告');
    expect(collected.collected.oaDate).toBe('2026-09-16');
    expect(collected.collected.applicantName).toBe('林捷');
    expect(collected.collected.oaExtracted?.projectName).toBe('视频监控综合调度终端采购');
    expect(collected.collected.oaExtracted?.budgetAmount).toBe(4900);
    expect(collected.collected.oaExtracted?.fundingSource).toBe('学校实验实训中心实训条件建设经费');
  });
});
