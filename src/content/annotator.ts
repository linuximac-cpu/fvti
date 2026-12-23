import { CaseData } from '../core/schema';
import { inspectCurrentFrame } from './inspector';

const HOST_ID = 'fvti-workflow-annotation-host';

const SOURCE_BADGE: Record<string, { text: string; bg: string; fg: string }> = {
  system_auto: { text: '系统带出', bg: '#e5e7eb', fg: '#374151' },
  prev_stage: { text: '上环节可填', bg: '#dcfce7', fg: '#166534' },
  prefill: { text: '可预填', bg: '#dbeafe', fg: '#1e40af' },
  invoice: { text: '发票解析', bg: '#fef3c7', fg: '#92400e' },
  computed: { text: '自动计算', bg: '#ede9fe', fg: '#5b21b6' },
  manual: { text: '手填项', bg: '#f3f4f6', fg: '#4b5563' },
};

let activeCleanup: (() => void) | null = null;

export function clearAnnotations(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  document.getElementById(HOST_ID)?.remove();
}

export function renderAnnotations(_caseData: CaseData): void {
  clearAnnotations();
  const inspection = inspectCurrentFrame();
  if (inspection.fields.length === 0) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.pointerEvents = 'none';
  host.style.zIndex = '2147483640';

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .badge {
      position: fixed;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 11px;
      line-height: 16px;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid rgba(0,0,0,0.08);
      box-shadow: 0 1px 3px rgba(0,0,0,0.12);
      white-space: nowrap;
      font-weight: 600;
    }
    .req {
      color: #dc2626;
      margin-right: 3px;
    }
  `;
  shadow.appendChild(style);

  const pairs: { targetEl: Element; badge: HTMLDivElement }[] = [];

  for (const field of inspection.fields) {
    let targetEl: Element | null = null;
    try {
      targetEl = document.querySelector(field.selector);
    } catch {
      continue;
    }
    if (!targetEl) continue;

    const meta = SOURCE_BADGE[field.sourceCategory || 'manual'] || SOURCE_BADGE.manual;
    const badge = document.createElement('div');
    badge.className = 'badge';
    badge.style.background = meta.bg;
    badge.style.color = meta.fg;
    badge.innerHTML = `${field.required ? '<span class="req">*</span>' : ''}${meta.text}`;
    shadow.appendChild(badge);
    pairs.push({ targetEl, badge });
  }

  const updatePositions = () => {
    for (const { targetEl, badge } of pairs) {
      if (!targetEl.isConnected) {
        badge.style.display = 'none';
        continue;
      }
      const rect = targetEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) {
        badge.style.display = 'none';
        continue;
      }
      badge.style.display = 'block';
      badge.style.left = `${Math.min(window.innerWidth - 110, Math.max(4, rect.right - 88))}px`;
      badge.style.top = `${Math.max(4, rect.top - 16)}px`;
    }
  };

  updatePositions();
  document.documentElement.appendChild(host);

  let rafId: number | null = null;
  const scheduleReposition = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      updatePositions();
    });
  };

  window.addEventListener('scroll', scheduleReposition, true);
  window.addEventListener('resize', scheduleReposition);
  activeCleanup = () => {
    window.removeEventListener('scroll', scheduleReposition, true);
    window.removeEventListener('resize', scheduleReposition);
    if (rafId !== null) window.cancelAnimationFrame(rafId);
  };
}
