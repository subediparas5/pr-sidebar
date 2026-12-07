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
