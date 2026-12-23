import {
  buildSafeFileName,
  extractHostFromUrl,
  matchesPendingDownloadRule,
  sanitizeFileSegment,
} from '../core/fileNaming';
import { PageInspectionResult } from '../core/schema';
import {
  CandidateTabInfo,
  LastUserActionTarget,
  selectTargetTab,
} from '../core/targetResolver';
import {
  AggregatedInspectionResponse,
  CollectResult,
  ExtensionMessage,
  FileTargetProbeResult,
  FillResult,
  FillTargetProbeResult,
  PendingDownloadRule,
  TargetTabSummary,
} from '../shared/messages';

const SESSION_KEYS = {
  pendingDownloadRule: 'fvti_pending_download_rule',
  lastArchivedDownloadId: 'fvti_last_archived_download_id',
  lastBusinessTabId: 'fvti_last_business_tab_id',
  recentPopupWindowIds: 'fvti_recent_popup_window_ids',
  detachedPanelWindowId: 'fvti_detached_panel_window_id',
  lastUserAction: 'fvti_last_user_action',
} as const;

async function getSessionValue<T>(key: string): Promise<T | undefined> {
  const area = chrome.storage?.session ?? chrome.storage?.local;
  if (!area) return undefined;
  const res = await area.get([key]);
  return res[key] as T | undefined;
}

async function setSessionValue(key: string, value: unknown): Promise<void> {
  const area = chrome.storage?.session ?? chrome.storage?.local;
  if (!area) return;
  if (value === null || value === undefined) {
    await area.remove([key]);
  } else {
    await area.set({ [key]: value });
  }
}

async function setLastUserAction(target: LastUserActionTarget): Promise<void> {
  await setSessionValue(SESSION_KEYS.lastUserAction, target);
}

async function recordPopupWindowActivity(windowId: number): Promise<void> {
  try {
    const win = await chrome.windows.get(windowId, { populate: true });
    if (win.type !== 'popup') return;
    // 排除插件自己的独立浮窗
    const isExtPopup = win.tabs?.some((t) => (t.url || '').startsWith('chrome-extension://'));
    const activeTab = win.tabs?.find((t) => t.active && t.id !== undefined);
    if (isExtPopup && !isInspectableUrl(activeTab?.url)) return;

    const existing = (await getSessionValue<number[]>(SESSION_KEYS.recentPopupWindowIds)) || [];
    const next = [windowId, ...existing.filter((id) => id !== windowId)].slice(0, 10);
    await setSessionValue(SESSION_KEYS.recentPopupWindowIds, next);

    if (activeTab?.id !== undefined && isInspectableUrl(activeTab.url)) {
      await setLastUserAction({
        tabId: activeTab.id,
        windowId,
        windowType: 'popup',
        url: activeTab.url || '',
        timestamp: Date.now(),
      });
    }
  } catch {
    // 窗口可能已关闭，忽略
  }
}

async function removeWindowRecords(windowId: number): Promise<void> {
  const existing = (await getSessionValue<number[]>(SESSION_KEYS.recentPopupWindowIds)) || [];
  if (existing.includes(windowId)) {
    await setSessionValue(
      SESSION_KEYS.recentPopupWindowIds,
      existing.filter((id) => id !== windowId)
    );
  }
  const detachedId = await getSessionValue<number>(SESSION_KEYS.detachedPanelWindowId);
  if (detachedId === windowId) {
    await setSessionValue(SESSION_KEYS.detachedPanelWindowId, null);
  }
  const lastAction = await getSessionValue<LastUserActionTarget>(SESSION_KEYS.lastUserAction);
  if (lastAction && lastAction.windowId === windowId) {
    await setSessionValue(SESSION_KEYS.lastUserAction, null);
  }
}

// 1) 追踪业务弹窗的创建与聚焦
chrome.windows.onCreated?.addListener((win) => {
  if (win.id !== undefined && win.type === 'popup') {
    recordPopupWindowActivity(win.id).catch(() => {});
  }
});

chrome.windows.onFocusChanged?.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE && windowId >= 0) {
    recordPopupWindowActivity(windowId).catch(() => {});
  }
});

chrome.windows.onRemoved?.addListener((windowId) => {
  removeWindowRecords(windowId).catch(() => {});
});

// 2) 追踪主窗口标签页切换（即使旧 OA 弹窗没关，切到采购/资产/财务标签页时立刻切为主窗口！）
chrome.tabs.onActivated?.addListener(({ tabId, windowId }) => {
  (async () => {
    try {
      const [tab, win] = await Promise.all([chrome.tabs.get(tabId), chrome.windows.get(windowId)]);
      if (!isInspectableUrl(tab.url)) return;
      const winType = win.type === 'popup' ? 'popup' : 'normal';
      await setLastUserAction({
        tabId,
        windowId,
        windowType: winType,
        url: tab.url || '',
        timestamp: Date.now(),
      });
    } catch {
      // 忽略瞬间关闭的标签
    }
  })();
});

// 3) 追踪当前活动标签页或新弹窗的 URL 导航（处理 window.open 初始 about:blank 后加载真实 URL，以及主窗页内跳转）
chrome.tabs.onUpdated?.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url || !tab.active || tab.windowId === undefined) return;
  if (!isInspectableUrl(changeInfo.url)) return;
  (async () => {
    try {
      const win = await chrome.windows.get(tab.windowId);
      if (win.type !== 'popup' && win.type !== 'normal') return;
      if (win.type === 'popup') {
        await recordPopupWindowActivity(tab.windowId);
      } else if (win.focused) {
        await setLastUserAction({
          tabId,
          windowId: tab.windowId,
          windowType: 'normal',
          url: changeInfo.url || '',
          timestamp: Date.now(),
        });
      }
    } catch {
      // ignore
    }
  })();
});

chrome.tabs.onRemoved?.addListener((tabId) => {
  (async () => {
    const lastAction = await getSessionValue<LastUserActionTarget>(SESSION_KEYS.lastUserAction);
    if (lastAction && lastAction.tabId === tabId) {
      await setSessionValue(SESSION_KEYS.lastUserAction, null);
    }
  })().catch(() => {});
});

// 点击插件图标直接打开侧边栏
chrome.sidePanel
  ?.setPanelBehavior?.({ openPanelOnActionClick: true })
  .catch(() => {});

function isInspectableUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

async function getCandidateTabs(): Promise<CandidateTabInfo[]> {
  const windows = await chrome.windows.getAll({ populate: true });
  const candidates: CandidateTabInfo[] = [];

  for (const w of windows) {
    if (!w.tabs || w.id === undefined) continue;
    if (w.type !== 'popup' && w.type !== 'normal') continue;
    const active = w.tabs.find((t) => t.active && t.id !== undefined && isInspectableUrl(t.url));
    if (!active || active.id === undefined) continue;
    candidates.push({
      tabId: active.id,
      windowId: w.id,
      windowType: w.type,
      focused: Boolean(w.focused),
      url: active.url || '',
      title: active.title || active.url || (w.type === 'popup' ? '独立弹窗' : '主窗口'),
    });
  }

  return candidates;
}

/**
 * 列出所有可识别的业务标签页与独立弹窗，并标注自动模式当前将命中的目标（isAutoTarget）
 */
async function listTargetTabs(): Promise<TargetTabSummary[]> {
  const [candidates, recentIds, lastUserAction, lastBusinessTabId] = await Promise.all([
    getCandidateTabs(),
    getSessionValue<number[]>(SESSION_KEYS.recentPopupWindowIds),
    getSessionValue<LastUserActionTarget>(SESSION_KEYS.lastUserAction),
    getSessionValue<number>(SESSION_KEYS.lastBusinessTabId),
  ]);

  const autoPicked = selectTargetTab({
    candidates,
    lastUserAction,
    lastBusinessTabId,
    recentPopupWindowIds: recentIds || [],
  });

  const popups = candidates
    .filter((c) => c.windowType === 'popup')
    .sort((a, b) => {
      const ra = (recentIds || []).indexOf(a.windowId);
      const rb = (recentIds || []).indexOf(b.windowId);
      const rankA = ra >= 0 ? ra : 1000;
      const rankB = rb >= 0 ? rb : 1000;
      return rankA !== rankB ? rankA - rankB : b.windowId - a.windowId;
    });

  const normals = candidates.filter((c) => c.windowType === 'normal');

  const toSummary = (c: CandidateTabInfo, isRecentPopup = false): TargetTabSummary => ({
    tabId: c.tabId,
    windowId: c.windowId,
    windowType: c.windowType,
    title: c.title,
    url: c.url,
    isRecentPopup,
    isAutoTarget: autoPicked?.tabId === c.tabId,
  });

  // 把自动目标排在最前面，方便用户一眼看到
  const ordered = [
    ...popups.map((p, idx) => toSummary(p, idx === 0)),
    ...normals.map((n) => toSummary(n, false)),
  ];
  ordered.sort((a, b) => Number(Boolean(b.isAutoTarget)) - Number(Boolean(a.isAutoTarget)));
  return ordered;
}

/**
 * 精准识别目标业务窗口（调用纯函数 selectTargetTab）
 */
async function resolveTargetTab(
  preferredTabId?: number
): Promise<{ tab: chrome.tabs.Tab; windowType: string } | null> {
  const [candidates, recentIds, lastUserAction, lastBusinessTabId] = await Promise.all([
    getCandidateTabs(),
    getSessionValue<number[]>(SESSION_KEYS.recentPopupWindowIds),
    getSessionValue<LastUserActionTarget>(SESSION_KEYS.lastUserAction),
    getSessionValue<number>(SESSION_KEYS.lastBusinessTabId),
  ]);

  const picked = selectTargetTab({
    candidates,
    preferredTabId,
    lastUserAction,
    lastBusinessTabId,
    recentPopupWindowIds: recentIds || [],
  });
  if (!picked) return null;

  try {
    const tab = await chrome.tabs.get(picked.tabId);
    return { tab, windowType: picked.windowType };
  } catch {
    return null;
  }
}

async function ensureContentInjected(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING_CONTENT' }, { frameId: 0 });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['content.js'],
      });
    } catch {
      // 某些受限页面无法注入，忽略
    }
  }
}

async function getAllFrameIds(tabId: number): Promise<number[]> {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => true,
    });
    const ids = frames.map((f) => f.frameId).filter((id): id is number => typeof id === 'number');
    return ids.length > 0 ? ids : [0];
  } catch {
    return [0];
  }
}

async function sendToAllFramesWithIds<T>(
  tabId: number,
  message: ExtensionMessage
): Promise<{ frameId: number; result: T }[]> {
  await ensureContentInjected(tabId);
  const frameIds = await getAllFrameIds(tabId);
  const collected: { frameId: number; result: T }[] = [];
  await Promise.all(
    frameIds.map(async (frameId) => {
      try {
        const res = (await chrome.tabs.sendMessage(tabId, message, { frameId })) as T | undefined;
        if (res !== undefined && res !== null) {
          collected.push({ frameId, result: res });
        }
      } catch {
        // 忽略未就绪或受限 iframe
      }
    })
  );
  return collected;
}

async function sendToAllFrames<T>(tabId: number, message: ExtensionMessage): Promise<T[]> {
  const entries = await sendToAllFramesWithIds<T>(tabId, message);
  return entries.map((e) => e.result);
}

/**
 * 综合排序挑选最核心的表单 Frame（适配器精准命中 > 字段最多 > 含详情/打印表单）
 */
function pickPrimaryFrame(frames: PageInspectionResult[]): PageInspectionResult | null {
  if (frames.length === 0) return null;
  const sorted = [...frames].sort((a, b) => {
    const scoreA =
      (a.adapterId !== 'generic' ? 1000 : 0) +
      a.fields.length * 10 +
      (a.hasFileUpload ? 5 : 0) +
      (a.subPage.includes('打印') || a.subPage.includes('传阅单') ? 80 : 0);
    const scoreB =
      (b.adapterId !== 'generic' ? 1000 : 0) +
      b.fields.length * 10 +
      (b.hasFileUpload ? 5 : 0) +
      (b.subPage.includes('打印') || b.subPage.includes('传阅单') ? 80 : 0);
    return scoreB - scoreA;
  });
  return sorted[0];
}

// 插件主动发起 blob: URL 归档下载时的目标路径映射（内存快路径 + session 兜底），
// 解决 Chrome 对 blob: URL 忽略 downloads.download(filename) 退回成 UUID.pdf 的问题
const registeredArchiveByUrl = new Map<string, { filename: string; expiresAt: number }>();

async function registerArchiveDownloadTarget(url: string, filename: string): Promise<void> {
  const now = Date.now();
  const entry = { filename, expiresAt: now + 120_000 };
  registeredArchiveByUrl.set(url, entry);
  for (const [k, v] of registeredArchiveByUrl.entries()) {
    if (v.expiresAt <= now) registeredArchiveByUrl.delete(k);
  }
  const stored =
    (await getSessionValue<Record<string, { filename: string; expiresAt: number }>>(
      'fvti_archive_targets_by_url'
    )) || {};
  const cleaned: Record<string, { filename: string; expiresAt: number }> = {};
  for (const [k, v] of Object.entries(stored)) {
    if (v.expiresAt > now) cleaned[k] = v;
  }
  cleaned[url] = entry;
  await setSessionValue('fvti_archive_targets_by_url', cleaned);
}

// 拦截浏览器下载，自动归档到「事项归档/{项目简称}/」并规范重命名（含 ≤50 字护栏）
// 注意：Chrome「打印 → 另存为 PDF」不经过 chrome.downloads，需引导用户另存后导入附件库重命名。
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  // 1) 插件主动触发的归档下载：必须显式 suggest({ filename })，否则 Chrome 对 blob: URL 会保存成 UUID.pdf！
  const syncTarget =
    registeredArchiveByUrl.get(item.url) ||
    (item.finalUrl ? registeredArchiveByUrl.get(item.finalUrl) : undefined);
  if (syncTarget) {
    registeredArchiveByUrl.delete(item.url);
    if (item.finalUrl) registeredArchiveByUrl.delete(item.finalUrl);
    setSessionValue(SESSION_KEYS.lastArchivedDownloadId, item.id).catch(() => {});
    suggest({ filename: syncTarget.filename, conflictAction: 'overwrite' });
    return;
  }

  if (item.byExtensionId === chrome.runtime.id) {
    // 若 Service Worker 刚被唤醒导致内存 Map 为空，从 session 兜底取回目标路径并显式 suggest
    (async () => {
      try {
        await setSessionValue(SESSION_KEYS.lastArchivedDownloadId, item.id);
        const stored =
          (await getSessionValue<Record<string, { filename: string; expiresAt: number }>>(
            'fvti_archive_targets_by_url'
          )) || {};
        const hit = stored[item.url] || (item.finalUrl ? stored[item.finalUrl] : undefined);
        if (hit && hit.expiresAt > Date.now()) {
          delete stored[item.url];
          if (item.finalUrl) delete stored[item.finalUrl];
          await setSessionValue('fvti_archive_targets_by_url', stored);
          suggest({ filename: hit.filename, conflictAction: 'overwrite' });
          return;
        }
        suggest();
      } catch {
        suggest();
      }
    })();
    return true;
  }

  (async () => {
    try {
      const now = Date.now();
      // 2) H2: 从 chrome.storage.session 读取待命规则，抵抗 MV3 Service Worker 休眠回收
      const rule = await getSessionValue<PendingDownloadRule>(SESSION_KEYS.pendingDownloadRule);
      if (rule && rule.expiresAt <= now) {
        await setSessionValue(SESSION_KEYS.pendingDownloadRule, null);
      } else if (matchesPendingDownloadRule(rule, item, now)) {
        await setSessionValue(SESSION_KEYS.pendingDownloadRule, null);
        const folder = sanitizeFileSegment(rule!.projectShortName) || '未命名事项';
        const filename = `事项归档/${folder}/${rule!.targetFileName}`;
        await setSessionValue(SESSION_KEYS.lastArchivedDownloadId, item.id);
        suggest({ filename, conflictAction: 'uniquify' });
        return;
      }

      // 3) 自动识别已知业务系统的 PDF 导出文件名（无需手动触发）
      const rawName = item.filename || '';
      const knownPdfMatch =
        rawName.includes('采购申请表') ||
        rawName.includes('办结通知书') ||
        rawName.includes('入账单') ||
        rawName.includes('入库单') ||
        rawName.includes('传阅单');

      if (knownPdfMatch && rawName.toLowerCase().endsWith('.pdf')) {
        const res = await chrome.storage.local.get(['activeCaseShortName']);
        const shortName = (res.activeCaseShortName as string) || '';
        if (!shortName) {
          suggest();
          return;
        }
        let suffix = '单据';
        if (rawName.includes('采购申请表')) suffix = '采购申请表';
        else if (rawName.includes('办结通知书')) suffix = '办结通知书';
        else if (rawName.includes('低值')) suffix = '低值品入库单';
        else if (rawName.includes('耗材')) suffix = '易耗品入库单';
        else if (rawName.includes('入账单') || rawName.includes('入库单')) suffix = '固定资产入库单';
        else if (rawName.includes('传阅单')) suffix = '请示审批单';

        const safe = buildSafeFileName(shortName, suffix, '.pdf');
        const folder = sanitizeFileSegment(shortName) || '未命名事项';
        await setSessionValue(SESSION_KEYS.lastArchivedDownloadId, item.id);
        suggest({
          filename: `事项归档/${folder}/${safe.fileName}`,
          conflictAction: 'uniquify',
        });
        return;
      }

      suggest();
    } catch {
      suggest();
    }
  })();

  return true;
});

// M3: 仅允许本扩展自身页面（Side Panel / 独立浮窗）触发特权操作，禁止网页内容脚本直接发起归档或填报指令
const EXTENSION_PAGE_ONLY_TYPES = new Set<ExtensionMessage['type']>([
  'LIST_TARGET_TABS',
  'OPEN_DETACHED_PANEL',
  'INSPECT_ACTIVE_TAB',
  'FILL_ACTIVE_TAB',
  'COLLECT_ACTIVE_TAB',
  'TOGGLE_ANNOTATIONS_ACTIVE_TAB',
  'INJECT_FILE_ACTIVE_TAB',
  'SET_PENDING_DOWNLOAD_RULE',
  'ARCHIVE_FILE_DOWNLOAD',
  'REGISTER_ARCHIVE_DOWNLOAD_TARGET',
  'RECORD_ARCHIVED_DOWNLOAD',
  'SHOW_ARCHIVE_IN_FOLDER',
]);

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    sendResponse({ error: '拒绝未授权的外部扩展消息' });
    return false;
  }
  // 允许扩展自身页面（sidepanel.html 或独立浮窗 popup 中的 sidepanel.html），拒绝普通网页 tab
  const senderUrl = sender.url || '';
  const isExtensionOrigin = senderUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`);
  if (EXTENSION_PAGE_ONLY_TYPES.has(message.type) && !isExtensionOrigin) {
    sendResponse({ error: '拒绝来自普通网页标签页的特权消息' });
    return false;
  }

  (async () => {
    try {
      switch (message.type) {
        case 'USER_INTERACTED_WITH_PAGE': {
          const tab = sender.tab;
          if (tab?.id !== undefined && tab.windowId !== undefined && tab.active && isInspectableUrl(tab.url)) {
            try {
              const win = await chrome.windows.get(tab.windowId);
              if (win.focused && (win.type === 'popup' || win.type === 'normal')) {
                await setLastUserAction({
                  tabId: tab.id,
                  windowId: tab.windowId,
                  windowType: win.type,
                  url: tab.url || '',
                  timestamp: Date.now(),
                });
              }
            } catch {
              // ignore
            }
          }
          sendResponse({ ok: true });
          return;
        }

        case 'LIST_TARGET_TABS': {
          const tabs = await listTargetTabs();
          sendResponse({ tabs });
          return;
        }

        case 'OPEN_DETACHED_PANEL': {
          const existingWinId = await getSessionValue<number>(SESSION_KEYS.detachedPanelWindowId);
          if (typeof existingWinId === 'number') {
            try {
              await chrome.windows.update(existingWinId, { focused: true });
              sendResponse({ success: true, windowId: existingWinId });
              return;
            } catch {
              await setSessionValue(SESSION_KEYS.detachedPanelWindowId, null);
            }
          }
          const created = await chrome.windows.create({
            url: chrome.runtime.getURL('sidepanel.html?detached=1'),
            type: 'popup',
            width: 430,
            height: 780,
            focused: true,
          });
          if (created?.id !== undefined) {
            await setSessionValue(SESSION_KEYS.detachedPanelWindowId, created.id);
          }
          sendResponse({ success: true, windowId: created?.id });
          return;
        }

        case 'INSPECT_ACTIVE_TAB': {
          const target = await resolveTargetTab(message.payload?.targetTabId);
          if (!target?.tab.id) {
            sendResponse({ error: '未找到可识别的业务网页标签页或弹窗，请先切换到对应系统页面。' });
            return;
          }
          const frames = await sendToAllFrames<PageInspectionResult>(target.tab.id, {
            type: 'INSPECT_FRAME',
          });
          const primary = pickPrimaryFrame(frames);
          if (primary && primary.adapterId !== 'generic') {
            await setSessionValue(SESSION_KEYS.lastBusinessTabId, target.tab.id);
          }
          const resp: AggregatedInspectionResponse = {
            tabId: target.tab.id,
            windowType: target.windowType,
            tabUrl: target.tab.url || '',
            tabTitle: target.tab.title || '',
            frames,
            primary,
          };
          sendResponse(resp);
          return;
        }

        case 'FILL_ACTIVE_TAB': {
          const target = await resolveTargetTab(message.payload.targetTabId);
          if (!target?.tab.id) {
            sendResponse({ error: '未找到活动业务页面' });
            return;
          }
          // H7: 两阶段探测——先向全部 Frame 打分，只向得分最高的单个目标 Frame 执行填报，避免跨 iframe 重复误填
          const probes = await sendToAllFramesWithIds<FillTargetProbeResult>(target.tab.id, {
            type: 'PROBE_FILL_TARGET_FRAME',
            payload: { mode: message.payload.mode },
          });
          const ranked = probes
            .filter((p) => p.result && p.result.score > 0)
            .sort((a, b) => b.result.score - a.result.score);

          if (ranked.length === 0) {
            sendResponse({
              success: false,
              totalFilled: 0,
              results: [],
            });
            return;
          }

          const best = ranked[0];
          if (best.result.adapterId !== 'generic') {
            await setSessionValue(SESSION_KEYS.lastBusinessTabId, target.tab.id);
          }
          const singleRes = (await chrome.tabs.sendMessage(
            target.tab.id,
            { type: 'FILL_FRAME', payload: message.payload },
            { frameId: best.frameId }
          )) as FillResult | undefined;

          const results = singleRes ? [singleRes] : [];
          const filled = results.filter((r) => r.filledCount > 0);
          sendResponse({
            success: filled.length > 0,
            totalFilled: filled.reduce((s, r) => s + r.filledCount, 0),
            results,
          });
          return;
        }

        case 'COLLECT_ACTIVE_TAB': {
          const target = await resolveTargetTab(message.payload.targetTabId);
          if (!target?.tab.id) {
            sendResponse({ error: '未找到活动业务页面' });
            return;
          }
          const results = await sendToAllFrames<CollectResult>(target.tab.id, {
            type: 'COLLECT_FRAME',
            payload: { caseData: message.payload.caseData },
          });
          sendResponse({
            success: results.some((r) => r.success),
            targetTitle: target.tab.title || '',
            windowType: target.windowType,
            results: results.filter((r) => r.success),
          });
          return;
        }

        case 'TOGGLE_ANNOTATIONS_ACTIVE_TAB': {
          const target = await resolveTargetTab(message.payload.targetTabId);
          if (!target?.tab.id) {
            sendResponse({ error: '未找到活动业务页面' });
            return;
          }
          await sendToAllFrames(target.tab.id, {
            type: 'TOGGLE_ANNOTATIONS_FRAME',
            payload: { enabled: message.payload.enabled, caseData: message.payload.caseData },
          });
          sendResponse({ success: true });
          return;
        }

        case 'INJECT_FILE_ACTIVE_TAB': {
          const target = await resolveTargetTab(message.payload.targetTabId);
          if (!target?.tab.id) {
            sendResponse({ error: '未找到活动业务页面' });
            return;
          }
          // H7: 两阶段探测——先给所有 Frame 内的上传控件打分，只向最高分的单个 Frame 注入，杜绝多处重复上传
          const probes = await sendToAllFramesWithIds<FileTargetProbeResult>(target.tab.id, {
            type: 'PROBE_FILE_TARGET_FRAME',
            payload: { targetHint: message.payload.targetHint },
          });
          const ranked = probes
            .filter((p) => p.result && p.result.score > 0)
            .sort((a, b) => b.result.score - a.result.score);

          if (ranked.length === 0) {
            sendResponse({
              success: false,
              message: '当前页面未找到可见的上传控件，建议点击「打开归档文件夹」手动选择文件。',
            });
            return;
          }

          const best = ranked[0];
          const res = (await chrome.tabs.sendMessage(
            target.tab.id,
            { type: 'INJECT_FILE_FRAME', payload: message.payload },
            { frameId: best.frameId }
          )) as { success: boolean; message: string } | undefined;

          sendResponse(
            res ?? {
              success: false,
              message: '目标帧未响应文件注入请求，建议点击「打开归档文件夹」手动选择。',
            }
          );
          return;
        }

        case 'SET_PENDING_DOWNLOAD_RULE': {
          const target = await resolveTargetTab(message.payload.targetTabId);
          const sourceHost = message.payload.sourceHost || extractHostFromUrl(target?.tab.url);
          const rule: PendingDownloadRule = {
            ...message.payload,
            sourceHost: sourceHost || undefined,
          };
          await setSessionValue(SESSION_KEYS.pendingDownloadRule, rule);
          sendResponse({ success: true });
          return;
        }

        case 'ARCHIVE_FILE_DOWNLOAD': {
          const folder = sanitizeFileSegment(message.payload.projectFolder) || '未命名事项';
          const downloadId = await chrome.downloads.download({
            url: message.payload.dataUrl,
            filename: `事项归档/${folder}/${message.payload.fileName}`,
            saveAs: false,
            conflictAction: 'overwrite',
          });
          await setSessionValue(SESSION_KEYS.lastArchivedDownloadId, downloadId);
          sendResponse({ success: true, downloadId });
          return;
        }

        case 'REGISTER_ARCHIVE_DOWNLOAD_TARGET': {
          await registerArchiveDownloadTarget(message.payload.url, message.payload.filename);
          sendResponse({ success: true });
          return;
        }

        case 'RECORD_ARCHIVED_DOWNLOAD': {
          await setSessionValue(SESSION_KEYS.lastArchivedDownloadId, message.payload.downloadId);
          sendResponse({ success: true });
          return;
        }

        case 'SHOW_ARCHIVE_IN_FOLDER': {
          const lastId = await getSessionValue<number>(SESSION_KEYS.lastArchivedDownloadId);
          const id = message.payload.downloadId ?? lastId;
          if (typeof id === 'number') {
            chrome.downloads.show(id);
            sendResponse({ success: true });
          } else {
            chrome.downloads.showDefaultFolder();
            sendResponse({ success: true, fallback: true });
          }
          return;
        }

        default:
          sendResponse({ error: '未知消息类型' });
      }
    } catch (err) {
      sendResponse({ error: String(err) });
    }
  })();

  return true;
});
