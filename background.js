import { sync, getSettings, unreadIds, markRead } from './github.js';
import { prKey, addToPrGroup, wantedPRs, syncPrTabs } from './tab-group.js';

async function setup() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const { intervalMinutes } = await getSettings();
  await chrome.alarms.clear('sync');
  chrome.alarms.create('sync', { periodInMinutes: Math.max(1, intervalMinutes) });
  sync();
}

function start() {
  setup();
  groupOpenPrTabs().then(scheduleTabSync);
}
chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') sync();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'sync') {
    sync().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'groupTab') {
    addToPrGroup(msg.tabId, { expand: msg.expand }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'settingsChanged') {
    setup().then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function updateBadge() {
  const { state, seen } = await chrome.storage.local.get(['state', 'seen']);
  const n = unreadIds(state, seen).size;
  await chrome.action.setBadgeBackgroundColor({ color: '#3b82f6' });
  await chrome.action.setBadgeText({ text: state?.error ? '!' : n ? String(n) : '' });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.state || changes.seen)) updateBadge();
  if (area === 'local' && (changes.state || changes.pinned || changes.settings || changes.view)) scheduleTabSync();
});

// Clicking a notification opens the PR (or the sidebar's PRs for a summary notification).
chrome.notifications.onClicked.addListener(async (nid) => {
  chrome.notifications.clear(nid);
  if (!nid.startsWith('pr-sidebar:')) return;
  const [id, url] = nid.slice('pr-sidebar:'.length).split('|');
  if (!url) return;
  await markRead([id]);
  const win = await chrome.windows.getLastFocused();
  const tab = await chrome.tabs.create({ url, windowId: win.id, active: true });
  await addToPrGroup(tab.id, { expand: true });
  await chrome.windows.update(win.id, { focused: true });
});

// ---------- Direct PR tabs ----------
// Any tab that lands on a PR (pasted URL, link click, GitHub navigation) joins the PR group.
// A tab is grouped only when it arrives at a different PR, so a PR tab the user drags out of the
// group stays out until it navigates to another PR. Tabs in the user's own groups are left alone.

// Last PR seen per tab, kept in session storage so it survives the service worker sleeping.
let keysLoaded;
const lastKeys = () => (keysLoaded ||= chrome.storage.session.get('prTabKeys').then((r) => r.prTabKeys || {}));

async function onTabUrl(tab, url) {
  const key = prKey(url);
  const keys = await lastKeys();
  if ((keys[tab.id] ?? null) === key) return;
  if (key) keys[tab.id] = key; else delete keys[tab.id];
  await chrome.storage.session.set({ prTabKeys: keys });
  if (!key) return;
  if (tab.active) markReadByKey(key);
  if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  await addToPrGroup(tab.id, { expand: tab.active });
}

async function markReadByKey(key) {
  const { state, pinned } = await chrome.storage.local.get(['state', 'pinned']);
  const prs = [...Object.values(state?.sections || {}).flat(), ...Object.values(pinned || {})];
  const ids = [...new Set(prs.filter((p) => p?.url && prKey(p.url) === key).map((p) => p.id))];
  if (ids.length) await markRead(ids);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) onTabUrl(tab, changeInfo.url).catch(() => {});
});

// Viewing a PR tab (not just having it open in the background) marks it read.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const key = (await lastKeys())[tabId];
  if (key) markReadByKey(key);
});

// Closing a PR tab yourself means "not now": the live folder won't reopen it until Chrome restarts.
chrome.tabs.onRemoved.addListener(async (tabId, { isWindowClosing }) => {
  const keys = await lastKeys();
  if (!(tabId in keys)) return;
  const key = keys[tabId];
  delete keys[tabId];
  await chrome.storage.session.set({ prTabKeys: keys });
  if (!isWindowClosing) {
    const { dismissedPrs = {} } = await chrome.storage.session.get('dismissedPrs');
    dismissedPrs[key] = true;
    await chrome.storage.session.set({ dismissedPrs });
  }
});

// On startup/install, gather PR tabs that are already open and ungrouped.
async function groupOpenPrTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://github.com/*/*/pull/*' });
  for (const tab of tabs) await onTabUrl(tab, tab.url || tab.pendingUrl).catch(() => {});
}

// ---------- Live folder ----------
// Every PR the sidebar shows stays open as a tab in the PR group, updated after each refresh.
// New tabs load in the background and are then discarded, so they cost little memory but keep their titles.

let tabSyncTimer;
function scheduleTabSync() {
  clearTimeout(tabSyncTimer);
  tabSyncTimer = setTimeout(() => syncLiveFolder().catch((e) => console.warn('PR tab sync failed', e)), 1000);
}

async function syncLiveFolder() {
  const settings = await getSettings();
  if (!settings.keepTabsOpen) return;
  const { state, pinned, view } = await chrome.storage.local.get(['state', 'pinned', 'view']);
  if (!state?.sections || state.needsLogin) return;
  // Chrome tab IDs are only meaningful within the browser session.
  const { dismissedPrs, autoOpenedPrs } = await chrome.storage.session.get(['dismissedPrs', 'autoOpenedPrs']);
  const next = await syncPrTabs(wantedPRs(state, pinned, settings, view), {
    autoOpened: autoOpenedPrs, dismissed: dismissedPrs, onOpened: discardWhenLoaded,
  });
  await chrome.storage.session.set({ autoOpenedPrs: next });
}

function discardWhenLoaded(tabId) {
  const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(timer); discard(); };
  const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
  const timer = setTimeout(done, 20000);
  const discard = async () => {
    try { const t = await chrome.tabs.get(tabId); if (!t.active && !t.discarded) await chrome.tabs.discard(tabId); } catch {}
  };
  chrome.tabs.onUpdated.addListener(listener);
}
