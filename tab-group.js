// Keeps every GitHub pull request tab in the window's "Pull Requests" tab group (the Arc-style space),
// whether it was opened from the sidebar, a notification, a pasted link or a link on a page.

const PR_PATH = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#]|$)/;

// "owner/repo#123" for any github.com PR URL (including /files, /commits, ?query and #anchors), else null.
export function prKey(url) {
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com') return null;
  const m = u.pathname.match(PR_PATH);
  return m ? `${m[1]}/${m[2]}#${m[3]}`.toLowerCase() : null;
}

// Group operations run one at a time so two PR tabs opening together never create two groups.
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

// Moves a tab into its window's PR group, creating the group if needed. Returns the group id, or null if skipped.
export function addToPrGroup(tabId, { expand = false } = {}) {
  return serial(async () => {
    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch { return null; } // closed meanwhile
    if (tab.pinned || tab.incognito) return null;
    const win = await chrome.windows.get(tab.windowId);
    if (win.type !== 'normal') return null;
    const { settings } = await chrome.storage.local.get('settings');
    const title = settings?.groupName || 'Pull Requests';
    const color = settings?.groupColor || 'blue';
    const [group] = await chrome.tabGroups.query({ windowId: tab.windowId, title });
    if (group) {
      if (tab.groupId !== group.id) await chrome.tabs.group({ groupId: group.id, tabIds: [tab.id] });
      if (expand && group.collapsed) await chrome.tabGroups.update(group.id, { collapsed: false });
      return group.id;
    }
    const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
    await chrome.tabGroups.update(groupId, { title, color });
    return groupId;
  });
}

// ---------- Live folder: keep every sidebar PR open in the group ----------

export const MAX_TABS = 40;

// The PRs the sidebar currently shows (pins first, then folders in order), with the same time,
// draft and hidden-repo filters, one entry per PR: [{ key, url }].
export function wantedPRs(state, pinned = {}, settings = {}, view = {}, limit = MAX_TABS) {
  if (!state?.sections || state.needsLogin) return [];
  const days = Number(settings.timeRangeDays) || 0;
  const cutoff = days ? Date.now() - days * 864e5 : -Infinity;
  const shown = (p) => Date.parse(p.updatedAt) >= cutoff && (!view.hideDrafts || !p.isDraft) && !(view.hiddenRepos || []).includes(p.repo);
  const pins = Object.values(pinned).filter((p) => !p.accountLogin || p.accountLogin === state.viewer?.login);
  const out = new Map();
  for (const p of [...pins, ...(state.order || []).flatMap((k) => state.sections[k] || [])]) {
    const key = prKey(p?.url);
    if (key && !out.has(key) && shown(p)) out.set(key, p.url);
  }
  return [...out].slice(0, limit).map(([key, url]) => ({ key, url }));
}

// Opens a background tab for each wanted PR that has none, and closes tabs this opened whose PR left
// the sidebar. PRs whose tab the user closed (`dismissed`) are not reopened. Returns the new autoOpened map.
export function syncPrTabs(wanted, { autoOpened = {}, dismissed = {}, onOpened = () => {} } = {}) {
  return serial(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    const title = settings?.groupName || 'Pull Requests';
    const color = settings?.groupColor || 'blue';
    const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
    const normal = wins.filter((w) => !w.incognito);
    if (!normal.length) return autoOpened;
    const groups = (await chrome.tabGroups.query({ title })).filter((g) => normal.some((w) => w.id === g.windowId));
    const winId = groups[0]?.windowId ?? (normal.find((w) => w.focused) || normal[0]).id;
    let groupId = groups.find((g) => g.windowId === winId)?.id;

    const tabs = await chrome.tabs.query({ windowId: winId });
    const tabByKey = new Map();
    for (const t of tabs) { const k = prKey(t.url || t.pendingUrl); if (k && !tabByKey.has(k)) tabByKey.set(k, t); }

    const next = {};
    const wantedKeys = new Set(wanted.map((w) => w.key));
    for (const { key, url } of wanted) {
      if (tabByKey.has(key)) { if (autoOpened[key]) next[key] = true; continue; }
      if (dismissed[key]) continue;
      const tab = await chrome.tabs.create({ url, windowId: winId, active: false });
      if (groupId == null) {
        groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: winId } });
        await chrome.tabGroups.update(groupId, { title, color, collapsed: false });
      } else await chrome.tabs.group({ groupId, tabIds: [tab.id] });
      next[key] = true;
      onOpened(tab.id);
    }
    // Close tabs we opened for PRs that are no longer in the sidebar (merged, closed, filtered out).
    for (const key of Object.keys(autoOpened)) {
      if (wantedKeys.has(key)) continue;
      const tab = tabByKey.get(key);
      if (tab && !tab.active) await chrome.tabs.remove(tab.id).catch(() => {});
    }
    return next;
  });
}
