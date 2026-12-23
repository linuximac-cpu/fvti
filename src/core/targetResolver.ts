import { extractHostFromUrl } from './fileNaming';

export interface CandidateTabInfo {
  tabId: number;
  windowId: number;
  windowType: 'popup' | 'normal';
  focused: boolean;
  url: string;
  title: string;
}

export interface LastUserActionTarget {
  tabId: number;
  windowId: number;
  windowType: 'popup' | 'normal';
  url: string;
  timestamp: number;
}

/**
 * 纯函数：根据用户最近一次实际交互目标、窗口焦点与同源关系，精准决定自动模式应操作的业务标签页/弹窗。
 *
 * 优先级：
 * 1) 若用户在下拉框显式锁定了 preferredTabId 且该标签仍存在 → 严格使用它；
 * 2) 若记录了用户最近一次实际交互的业务目标（点开/聚焦弹窗、主窗口切页/导航/点击网页）且该标签仍存在 → 跟随它；
 *    （点击主窗口侧边栏按钮本身不会触发主网页点击或切页，因此点完弹窗再去点侧边栏仍会精准命中弹窗；
 *      反之，即便旧弹窗没关，只要切到采购/资产/财务标签或在主网页点击，lastUserAction 会立刻切为主窗口！）
 * 3) 若尚未产生交互记录（如刚加载扩展）：若当前聚焦主窗与某个打开弹窗同主机（如均在致远 OA），优先该弹窗；
 *    否则优先当前聚焦的普通窗口活动页；
 * 4) 回退到最近业务页 → 任意普通窗口活动页 → 任意弹窗。
 */
export function selectTargetTab(params: {
  candidates: CandidateTabInfo[];
  preferredTabId?: number;
  lastUserAction?: LastUserActionTarget | null;
  lastBusinessTabId?: number;
  recentPopupWindowIds?: number[];
}): CandidateTabInfo | null {
  const {
    candidates,
    preferredTabId,
    lastUserAction,
    lastBusinessTabId,
    recentPopupWindowIds = [],
  } = params;

  if (candidates.length === 0) return null;

  // 1) 显式手动锁定目标
  if (typeof preferredTabId === 'number') {
    const exact = candidates.find((c) => c.tabId === preferredTabId);
    if (exact) return exact;
  }

  // 2) 严格跟随用户最近一次真实交互目标（弹窗打开/聚焦、主窗切页/跳转/点击网页）
  if (lastUserAction) {
    const byTab = candidates.find((c) => c.tabId === lastUserAction.tabId);
    if (byTab) return byTab;
    // 若该窗口仍存在（如 popup 内发生了重定向但 windowId 未变）
    if (lastUserAction.windowType === 'popup') {
      const byWin = candidates.find(
        (c) => c.windowType === 'popup' && c.windowId === lastUserAction.windowId
      );
      if (byWin) return byWin;
    }
  }

  // 3) 尚无交互记录时的智能默认：
  const focusedNormal = candidates.find((c) => c.windowType === 'normal' && c.focused);
  const popups = candidates.filter((c) => c.windowType === 'popup');
  const sortPopups = (list: CandidateTabInfo[]) =>
    [...list].sort((a, b) => {
      const ra = recentPopupWindowIds.indexOf(a.windowId);
      const rb = recentPopupWindowIds.indexOf(b.windowId);
      const rankA = ra >= 0 ? ra : 1000;
      const rankB = rb >= 0 ? rb : 1000;
      if (rankA !== rankB) return rankA - rankB;
      return b.windowId - a.windowId;
    });

  if (focusedNormal) {
    // 只有当弹窗与当前主窗口属于同一系统/主机（如 OA 主页 + OA 传阅单弹窗）时，才在无交互记录时默认优先弹窗
    const normalHost = extractHostFromUrl(focusedNormal.url);
    if (normalHost && popups.length > 0) {
      const sameHostPopups = sortPopups(
        popups.filter((p) => extractHostFromUrl(p.url) === normalHost)
      );
      if (sameHostPopups.length > 0) {
        return sameHostPopups[0];
      }
    }
    return focusedNormal;
  }

  // 若当前聚焦的本身就是某个弹窗
  const focusedPopup = popups.find((p) => p.focused);
  if (focusedPopup) return focusedPopup;

  // 4) 回退到最近一次识别成功的业务页
  if (typeof lastBusinessTabId === 'number') {
    const lastBiz = candidates.find((c) => c.tabId === lastBusinessTabId);
    if (lastBiz) return lastBiz;
  }

  // 5) 回退到普通窗口活动页 → 最新弹窗
  const anyNormal = candidates.find((c) => c.windowType === 'normal');
  if (anyNormal) return anyNormal;

  return sortPopups(popups)[0] ?? candidates[0];
}
