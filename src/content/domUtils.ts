import { InjectFilePayload } from '../shared/messages';

export type FormControlElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export function isVisible(el: Element): boolean {
  const htmlEl = el as HTMLElement;
  if (!htmlEl) return false;
  const style = window.getComputedStyle(htmlEl);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = htmlEl.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function normalizeLabel(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[：:*＊]+/g, '')
    .trim();
}

export function hasAsterisk(raw: string): boolean {
  return /[*＊]/.test(raw);
}

/**
 * 检测致远 OA 浅黄底色必填（例如 #fef0b0 / #fff2b2 / rgb(252, 224, 146) 等偏黄背景）
 */
export function hasYellowRequiredBg(el: Element): boolean {
  const candidates = [el, el.parentElement].filter((x): x is Element => Boolean(x));
  for (const node of candidates) {
    const bg = window.getComputedStyle(node).backgroundColor;
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) continue;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    // 明显暖黄色调：R 高、G 较高、B 偏低
    if (r >= 230 && g >= 190 && b <= 170 && r - b >= 65) {
      return true;
    }
  }
  return false;
}

/**
 * 检测普诺迪资产系统橙色边框高亮必填
 */
export function hasOrangeRequiredBorder(el: Element): boolean {
  const candidates = [el, el.parentElement].filter((x): x is Element => Boolean(x));
  for (const node of candidates) {
    const bc = window.getComputedStyle(node).borderColor;
    const m = bc.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) continue;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    if (r >= 210 && g >= 110 && g <= 200 && b <= 110) {
      return true;
    }
  }
  return false;
}

export function extractLabelForControl(el: FormControlElement): {
  rawText: string;
  cleanLabel: string;
  labelElement: Element | null;
} {
  // 1. 显式 <label for="id">
  if (el.id) {
    try {
      const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit?.textContent?.trim()) {
        return {
          rawText: explicit.textContent.trim(),
          cleanLabel: normalizeLabel(explicit.textContent),
          labelElement: explicit,
        };
      }
    } catch {
      // ignore selector escape error
    }
  }

  // 2. 表单项容器（ElementUI / AntD / 采购系统常见结构）
  const formItem = el.closest('.el-form-item, .ant-form-item, .form-group, .form-item, .layui-form-item');
  if (formItem) {
    const lbl = formItem.querySelector('label, .el-form-item__label, .ant-form-item-label, .control-label');
    if (lbl && !lbl.contains(el) && lbl.textContent?.trim()) {
      return {
        rawText: lbl.textContent.trim(),
        cleanLabel: normalizeLabel(lbl.textContent),
        labelElement: lbl,
      };
    }
  }

  // 3. 表格相邻单元格（致远 OA、普诺迪、神州浩天常用 <td>标签</td><td><input/></td>）
  const td = el.closest('td, th');
  if (td) {
    const prevTd = td.previousElementSibling;
    if (prevTd && prevTd.textContent?.trim()) {
      const txt = prevTd.textContent.trim();
      if (txt.length <= 30) {
        return {
          rawText: txt,
          cleanLabel: normalizeLabel(txt),
          labelElement: prevTd,
        };
      }
    }
  }

  // 4. 前置兄弟文本节点或 label/span
  let prev: Element | null = el.previousElementSibling;
  for (let steps = 0; steps < 3 && prev; steps++) {
    const txt = prev.textContent?.trim() || '';
    if (txt && txt.length <= 28) {
      return {
        rawText: txt,
        cleanLabel: normalizeLabel(txt),
        labelElement: prev,
      };
    }
    prev = prev.previousElementSibling;
  }

  // 5. 父容器直接前文
  if (el.parentElement) {
    const parentPrev = el.parentElement.previousElementSibling;
    const txt = parentPrev?.textContent?.trim() || '';
    if (txt && txt.length <= 28 && !parentPrev?.querySelector('input, select, textarea')) {
      return {
        rawText: txt,
        cleanLabel: normalizeLabel(txt),
        labelElement: parentPrev,
      };
    }
  }

  // 6. 回退到 placeholder / title / aria-label / name
  const fallback =
    el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    el.name ||
    el.id ||
    '';

  return {
    rawText: fallback,
    cleanLabel: normalizeLabel(fallback),
    labelElement: null,
  };
}

export function buildUniqueSelector(el: Element): string {
  if (el.id) {
    return `#${CSS.escape(el.id)}`;
  }
  const name = el.getAttribute('name');
  if (name) {
    const tag = el.tagName.toLowerCase();
    const matches = document.querySelectorAll(`${tag}[name="${CSS.escape(name)}"]`);
    if (matches.length === 1) {
      return `${tag}[name="${CSS.escape(name)}"]`;
    }
  }

  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 6) {
    let seg = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`#${CSS.escape(cur.id)}`);
      break;
    }
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const sameTagSiblings = Array.from(parent.children).filter(
        (c) => c.tagName === cur!.tagName
      );
      if (sameTagSiblings.length > 1) {
        const index = sameTagSiblings.indexOf(cur) + 1;
        seg += `:nth-of-type(${index})`;
      }
    }
    parts.unshift(seg);
    cur = parent;
  }
  return parts.join(' > ');
}

/**
 * 兼容 Vue / React / jQuery / 传统 JSP 的表单值设置器
 */
export function setControlValue(el: FormControlElement, value: string): boolean {
  if (el.disabled) return false;

  if (el instanceof HTMLSelectElement) {
    const trimmedValue = value.trim();
    const opts = Array.from(el.options).filter((o) => !o.disabled);
    const placeholderTexts = new Set(['', '请选择', '全部', '无', '--请选择--', '请选择...']);

    // 1. 精确匹配（跳过空占位值，除非目标值本身为空）
    const exact = opts.find((o) => {
      const optText = o.text.trim();
      const optVal = o.value.trim();
      if (trimmedValue && !optVal && placeholderTexts.has(optText)) return false;
      return optVal === trimmedValue || optText === trimmedValue;
    });

    // 2. 模糊包含匹配（严格跳过空选项与占位提示项，且至少 2 字）
    const fuzzy =
      exact ||
      (trimmedValue.length >= 2
        ? opts.find((o) => {
            const optText = o.text.trim();
            const optVal = o.value.trim();
            if (!optVal || !optText || placeholderTexts.has(optText)) return false;
            return (
              optText.includes(trimmedValue) ||
              (optText.length >= 2 && trimmedValue.includes(optText))
            );
          })
        : undefined);

    const target = exact || fuzzy;
    if (!target) return false;
    el.value = target.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

  // 若是只读日期输入框（如神州浩天开票日期），临时移除 readonly 后赋标准值再恢复
  const wasReadOnly = el.readOnly;
  if (wasReadOnly) {
    el.readOnly = false;
  }

  el.focus();
  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));

  if (wasReadOnly) {
    el.readOnly = true;
  }
  return true;
}

export interface FindControlOptions {
  root?: Document | Element;
  excludeKeywords?: string[];
}

/**
 * 按候选中文标签名列表查找可见表单控件（防止宽松反向包含误填）
 */
export function findControlByLabels(
  candidateLabels: string[],
  rootOrOptions: Document | Element | FindControlOptions = document
): FormControlElement | null {
  const isOptionsObj =
    rootOrOptions !== null &&
    typeof rootOrOptions === 'object' &&
    !('querySelectorAll' in rootOrOptions);
  const root: Document | Element = isOptionsObj
    ? (rootOrOptions as FindControlOptions).root ?? document
    : (rootOrOptions as Document | Element);
  const excludeKeywords = isOptionsObj
    ? ((rootOrOptions as FindControlOptions).excludeKeywords ?? []).map((k) => normalizeLabel(k))
    : [];

  const controls = Array.from(
    root.querySelectorAll<FormControlElement>('input, textarea, select')
  ).filter((el) => {
    if (el instanceof HTMLInputElement) {
      if (['hidden', 'submit', 'button', 'reset', 'file', 'image'].includes(el.type)) {
        return false;
      }
    }
    return isVisible(el);
  });

  const normCandidates = candidateLabels.map((l) => normalizeLabel(l)).filter(Boolean);
  if (normCandidates.length === 0) return null;

  const isExcluded = (label: string) =>
    excludeKeywords.length > 0 && excludeKeywords.some((ex) => ex && label.includes(ex));

  // 第一轮：标签精确匹配
  for (const el of controls) {
    const { cleanLabel } = extractLabelForControl(el);
    if (cleanLabel && normCandidates.includes(cleanLabel)) {
      return el;
    }
  }

  // 第二轮：placeholder 精确匹配
  for (const el of controls) {
    const { cleanLabel } = extractLabelForControl(el);
    if (cleanLabel && isExcluded(cleanLabel)) continue;
    const placeholder = normalizeLabel(el.getAttribute('placeholder') || '');
    if (placeholder && normCandidates.includes(placeholder)) {
      return el;
    }
  }

  // 第三轮：仅允许正向包含（cleanLabel.includes(c) 且候选词 >= 2 字），绝不允许反向 c.includes(cleanLabel)，
  // 并过滤排除词；若命中多个，取标签最短、最贴近候选词的控件。
  const fuzzyMatches: { el: FormControlElement; labelLen: number }[] = [];
  for (const el of controls) {
    const { cleanLabel } = extractLabelForControl(el);
    if (!cleanLabel || isExcluded(cleanLabel)) continue;
    if (normCandidates.some((c) => c.length >= 2 && cleanLabel.includes(c))) {
      fuzzyMatches.push({ el, labelLen: cleanLabel.length });
    }
  }

  if (fuzzyMatches.length === 1) {
    return fuzzyMatches[0].el;
  }
  if (fuzzyMatches.length > 1) {
    fuzzyMatches.sort((a, b) => a.labelLen - b.labelLen);
    // 只有最短项明显比第二短项更精确时才返回，避免同长度歧义误填
    if (fuzzyMatches[0].labelLen < fuzzyMatches[1].labelLen) {
      return fuzzyMatches[0].el;
    }
  }

  return null;
}

/**
 * 等待动态出现的表单控件（如财务报销输入 20 位全电发票号后由「校验码」切换为「*价税合计」）
 */
export function waitForControlByLabels(
  candidateLabels: string[],
  timeoutMs = 2500,
  options?: FindControlOptions
): Promise<FormControlElement | null> {
  const immediate = findControlByLabels(candidateLabels, options ?? document);
  if (immediate) return Promise.resolve(immediate);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (el: FormControlElement | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      window.clearTimeout(timer);
      resolve(el);
    };

    const observer = new MutationObserver(() => {
      const found = findControlByLabels(candidateLabels, options ?? document);
      if (found) finish(found);
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
    }

    const timer = window.setTimeout(() => {
      finish(findControlByLabels(candidateLabels, options ?? document));
    }, timeoutMs);
  });
}

const AUTOCOMPLETE_OPTION_SELECTOR = [
  '.el-select-dropdown__item',
  '.el-autocomplete-suggestion li',
  '.ant-select-item-option',
  '.layui-form-select dd',
  '.select2-results__option',
  '[role="option"]',
  '.dropdown-item',
  '.suggest-item',
  'ul.ui-autocomplete li',
].join(', ');

/**
 * 适配可搜索下拉框 / 联想输入控件（供应商、经费负责人、相关人员、使用单位/存放地/使用人）：
 * 聚焦并输入关键词 → 等待下拉选项渲染 → 优先点击精确/唯一匹配项；若需人工点选则高亮提示。
 */
export async function fillAutocompleteControl(
  el: FormControlElement,
  value: string
): Promise<{ ok: boolean; selectedFromDropdown: boolean; reason?: string }> {
  if (el.disabled) return { ok: false, selectedFromDropdown: false, reason: '控件已禁用' };

  if (el instanceof HTMLSelectElement) {
    const ok = setControlValue(el, value);
    return {
      ok,
      selectedFromDropdown: ok,
      reason: ok ? undefined : '下拉选项未匹配，请手动选择',
    };
  }

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

  const wasReadOnly = el.readOnly;
  if (wasReadOnly) el.readOnly = false;

  el.focus();
  el.click();
  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));

  const targetNorm = value.trim();
  let sawDropdown = false;

  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise((r) => window.setTimeout(r, 90));
    const items = Array.from(
      document.querySelectorAll<HTMLElement>(AUTOCOMPLETE_OPTION_SELECTOR)
    ).filter(
      (item) =>
        isVisible(item) &&
        !item.classList.contains('is-disabled') &&
        item.getAttribute('aria-disabled') !== 'true'
    );

    if (items.length === 0) continue;
    sawDropdown = true;

    const exact = items.find((item) => (item.textContent || '').trim() === targetNorm);
    const partialMatches = items.filter((item) =>
      (item.textContent || '').trim().includes(targetNorm)
    );
    const picked = exact || (partialMatches.length === 1 ? partialMatches[0] : null);

    if (picked) {
      picked.click();
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (wasReadOnly) el.readOnly = true;
      return { ok: true, selectedFromDropdown: true };
    }
  }

  if (wasReadOnly) el.readOnly = true;

  if (sawDropdown) {
    // 出现了下拉候选项但存在多个重名/不完全匹配，保留输入并高亮提醒经办人点选
    const prevOutline = el.style.outline;
    el.style.outline = '2px solid #f59e0b';
    window.setTimeout(() => {
      el.style.outline = prevOutline;
    }, 4000);
    return {
      ok: true,
      selectedFromDropdown: false,
      reason: '已输入关键词但存在多项候选，请在下拉列表中点击确认',
    };
  }

  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
  return { ok: true, selectedFromDropdown: false };
}

/**
 * 适配致远 OA 等富文本/iframe 正文编辑器；若无法直接写入则尝试复制到剪贴板提醒粘贴
 */
export async function fillRichTextBody(
  value: string
): Promise<{ ok: boolean; mode: 'control' | 'rich_text' | 'clipboard' | 'none'; reason?: string }> {
  const ctrl = findControlByLabels(['正文']);
  if (ctrl) {
    const ok = setControlValue(ctrl, value);
    if (ok) return { ok: true, mode: 'control' };
  }

  // 1) 同文档内 contenteditable 区域（如 UEditor / CKEditor / 致远表单富文本）
  const editable = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[contenteditable="true"], .edui-body-container, .cke_editable'
    )
  ).find((el) => isVisible(el));
  if (editable) {
    editable.focus();
    editable.innerText = value;
    editable.dispatchEvent(new Event('input', { bubbles: true }));
    editable.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, mode: 'rich_text' };
  }

  // 2) 同源子 iframe 富文本编辑器
  const iframes = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe')).filter((f) =>
    isVisible(f)
  );
  for (const frame of iframes) {
    try {
      const fdoc = frame.contentDocument;
      if (!fdoc?.body) continue;
      if (fdoc.designMode === 'on' || fdoc.body.isContentEditable) {
        fdoc.body.focus();
        fdoc.body.innerText = value;
        fdoc.body.dispatchEvent(new Event('input', { bubbles: true }));
        return { ok: true, mode: 'rich_text' };
      }
    } catch {
      // 跨域 iframe 跳过
    }
  }

  // 3) 回退：复制到剪贴板并提示手动粘贴
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return {
        ok: false,
        mode: 'clipboard',
        reason: '正文编辑器不支持直接写入，已将正文复制到剪贴板，请直接 Ctrl+V 粘贴',
      };
    }
  } catch {
    // 忽略剪贴板权限异常
  }

  return { ok: false, mode: 'none', reason: '未检测到可写入的正文控件或富文本编辑器' };
}

const FILE_HINT_KEYWORDS: Record<NonNullable<InjectFilePayload['targetHint']>, string[]> = {
  acceptance: ['验收', '报告'],
  invoice: ['发票', '票据', '税票', 'pdf', 'ofd'],
  photo: ['实物', '照片', '图片'],
  excel: ['excel', '导入', '模板', 'xls'],
  finance_attachments: ['附件', '上传', '拖拽'],
  any: [],
};

interface FileCandidate {
  kind: 'input' | 'dropzone';
  el: HTMLElement;
  score: number;
  reason: string;
}

function isFileInputEffectivelyVisible(inp: HTMLInputElement): boolean {
  if (isVisible(inp)) return true;
  // 兼容 ElementUI / AntD / WebUploader 将 <input type="file"> 隐藏在可见上传按钮容器内的场景
  const uploadHost = inp.closest(
    '.el-upload, .ant-upload, .webuploader-container, .upload-btn, .layui-upload, label, button'
  );
  return Boolean(uploadHost && isVisible(uploadHost));
}

function isInsideVisibleDialog(el: Element): boolean {
  const dlg = el.closest(
    '[role="dialog"], .el-dialog, .ant-modal-content, .layui-layer, .modal.show'
  );
  return Boolean(dlg && isVisible(dlg));
}

function findBestFileTarget(
  targetHint: InjectFilePayload['targetHint'] = 'any'
): FileCandidate | null {
  const kws = FILE_HINT_KEYWORDS[targetHint] || [];
  const candidates: FileCandidate[] = [];

  const fileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  for (const inp of fileInputs) {
    if (inp.disabled) continue;
    const directVisible = isVisible(inp);
    const widgetVisible = isFileInputEffectivelyVisible(inp);
    if (!directVisible && !widgetVisible) continue;

    const containerText = (
      (inp.closest('tr, .el-form-item, .form-group, .el-upload, .ant-upload, div')?.textContent ||
        '') +
      ' ' +
      (inp.accept || '')
    ).toLowerCase();

    const kwMatch = kws.length > 0 && kws.some((k) => containerText.includes(k));
    const inDialog = isInsideVisibleDialog(inp);

    let score = directVisible ? 60 : 40;
    if (kwMatch) score += 80;
    if (inDialog) score += 35;

    candidates.push({
      kind: 'input',
      el: inp,
      score,
      reason: `${directVisible ? '可见上传框' : '上传组件控件'}${kwMatch ? '+语义命中' : ''}${inDialog ? '+弹窗内' : ''}`,
    });
  }

  const dropZones = Array.from(document.querySelectorAll<HTMLElement>('div, section, form')).filter(
    (el) =>
      isVisible(el) &&
      /拖拽|拖放|拖到此处|upload-dragger/i.test((el.textContent || '') + ' ' + el.className)
  );
  for (const dz of dropZones) {
    const txt = ((dz.textContent || '') + ' ' + dz.className).toLowerCase();
    const kwMatch = kws.length > 0 && kws.some((k) => txt.includes(k));
    const inDialog = isInsideVisibleDialog(dz);
    const score = 35 + (kwMatch ? 40 : 0) + (inDialog ? 30 : 0);
    candidates.push({
      kind: 'dropzone',
      el: dz,
      score,
      reason: `拖拽上传区${kwMatch ? '+语义命中' : ''}${inDialog ? '+弹窗内' : ''}`,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

/**
 * 探测当前 Frame 内最佳文件上传目标得分（供后台按最高分只向单个 Frame 注入，避免跨 Frame 重复上传）
 */
export function probeFileTargetInCurrentFrame(
  targetHint: InjectFilePayload['targetHint'] = 'any'
): { score: number; reason: string; frameUrl: string } {
  const best = findBestFileTarget(targetHint);
  return {
    score: best ? best.score : 0,
    reason: best ? best.reason : '无可见上传控件',
    frameUrl: window.location.href,
  };
}

/**
 * 向网页的 <input type="file"> 或拖放上传区注入共享附件（通过 DataTransfer）
 */
export function injectFileToCurrentPage(payload: InjectFilePayload): {
  success: boolean;
  message: string;
} {
  const best = findBestFileTarget(payload.targetHint ?? 'any');
  if (!best) {
    return {
      success: false,
      message: '当前页面未找到可见的上传控件或拖拽区域，建议点击「打开归档文件夹」手动选择。',
    };
  }

  const binary = atob(payload.base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const file = new File([bytes], payload.fileName, { type: payload.mimeType });
  const dt = new DataTransfer();
  dt.items.add(file);

  if (best.kind === 'input') {
    const chosen = best.el as HTMLInputElement;
    try {
      chosen.files = dt.files;
      chosen.dispatchEvent(new Event('input', { bubbles: true }));
      chosen.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        success: true,
        message: `已将「${payload.fileName}」注入当前页上传控件（${best.reason}），请在页面确认并点击上传/保存。`,
      };
    } catch (err) {
      return {
        success: false,
        message: `文件控件拒绝脚本注入（${String(err)}），请使用「打开归档文件夹」手动选择。`,
      };
    }
  }

  const dropEvent = new DragEvent('drop', {
    bubbles: true,
    cancelable: true,
    dataTransfer: dt,
  });
  best.el.dispatchEvent(dropEvent);
  return {
    success: true,
    message: `已将「${payload.fileName}」投递到拖拽上传区（${best.reason}），请在页面点击「开始上传」。`,
  };
}
