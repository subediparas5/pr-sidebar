import { sync, getSettings, unreadIds, markRead } from './github.js';
import { prKey, addToPrGroup } from './tab-group.js';

async function setup() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const { intervalMinutes } = await getSettings();
  await chrome.alarms.clear('sync');
  chrome.alarms.create('sync', { periodInMinutes: Math.max(1, intervalMinutes) });
  sync();
}

chrome.runtime.onInstalled.addListener((details) => {
  setup();
  groupOpenPrTabs();
});
chrome.runtime.onStartup.addListener(() => {
  setup();
  groupOpenPrTabs();
});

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
// Any tab that lands on a PR (pasted URL, link click, GitHub navigation) joins the PR group, like Arc.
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
  markReadByKey(key);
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

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const keys = await lastKeys();
  if (tabId in keys) { delete keys[tabId]; await chrome.storage.session.set({ prTabKeys: keys }); }
});

// On startup/install, gather PR tabs that are already open and ungrouped.
async function groupOpenPrTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://github.com/*/*/pull/*' });
  for (const tab of tabs) await onTabUrl(tab, tab.url || tab.pendingUrl).catch(() => {});
}
