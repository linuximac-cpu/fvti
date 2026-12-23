import { CaseData } from '../core/schema';
import { ExtensionMessage } from '../shared/messages';
import { collectCurrentFrame, fillCurrentFrame } from './adapters';
import { clearAnnotations, renderAnnotations } from './annotator';
import { injectFileToCurrentPage, probeFileTargetInCurrentFrame } from './domUtils';
import { inspectCurrentFrame, probeFillTargetInCurrentFrame } from './inspector';

declare global {
  interface Window {
    __fvtiContentLoaded?: boolean;
  }
}

// M4: 防止动态 executeScript 重复挂载消息监听器和 MutationObserver
if (!window.__fvtiContentLoaded) {
  window.__fvtiContentLoaded = true;

  let annotationsEnabled = false;
  let latestCaseForAnnotations: CaseData | null = null;
  let mutationTimer: number | null = null;

  // 监听页内弹窗（Modal）与动态 DOM 变更（例如输入数电票号后 校验码 -> *价税合计）
  const observer = new MutationObserver(() => {
    if (!annotationsEnabled || !latestCaseForAnnotations) return;
    if (mutationTimer !== null) window.clearTimeout(mutationTimer);
    mutationTimer = window.setTimeout(() => {
      if (annotationsEnabled && latestCaseForAnnotations) {
        renderAnnotations(latestCaseForAnnotations);
      }
    }, 350);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // 当用户在页面内点击/输入时（节流 600ms），通知后台刷新「最近实际操作的业务页」
  // 注意：点击 Chrome 侧边栏不会触发网页内的 pointerdown/focusin，从而精准区分「操作网页」与「点侧边栏」
  let lastPingAt = 0;
  const notifyUserInteracted = () => {
    const now = Date.now();
    if (now - lastPingAt < 600) return;
    lastPingAt = now;
    try {
      chrome.runtime.sendMessage({ type: 'USER_INTERACTED_WITH_PAGE' }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // 扩展重新加载后忽略失效上下文
    }
  };
  window.addEventListener('pointerdown', notifyUserInteracted, { capture: true, passive: true });
  window.addEventListener('focusin', notifyUserInteracted, { capture: true, passive: true });

  chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
    (async () => {
      try {
        switch (message.type) {
          case 'PING_CONTENT':
            sendResponse({ ok: true, frameUrl: window.location.href });
            return;

          case 'INSPECT_FRAME':
            sendResponse(inspectCurrentFrame());
            return;

          case 'PROBE_FILL_TARGET_FRAME':
            sendResponse(probeFillTargetInCurrentFrame());
            return;

          case 'FILL_FRAME':
            sendResponse(await fillCurrentFrame(message.payload));
            return;

          case 'COLLECT_FRAME':
            sendResponse(collectCurrentFrame(message.payload.caseData));
            return;

          case 'TOGGLE_ANNOTATIONS_FRAME':
            annotationsEnabled = message.payload.enabled;
            latestCaseForAnnotations = message.payload.caseData;
            if (annotationsEnabled) {
              renderAnnotations(message.payload.caseData);
            } else {
              clearAnnotations();
            }
            sendResponse({ ok: true });
            return;

          case 'PROBE_FILE_TARGET_FRAME':
            sendResponse(probeFileTargetInCurrentFrame(message.payload.targetHint));
            return;

          case 'INJECT_FILE_FRAME':
            sendResponse(injectFileToCurrentPage(message.payload));
            return;

          default:
            return;
        }
      } catch (err) {
        sendResponse({ error: String(err) });
      }
    })();
    return true;
  });
}
