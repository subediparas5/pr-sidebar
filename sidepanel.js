import {
  SECTIONS, TIME_RANGES, ATTENTION_REASONS, rankStatuses, getSettings, markRead, markUnread, unreadIds, togglePin,
} from './github.js';
import { icon, esc, avatar, folderIcon, handleAvatarErrors, applyAccent } from './ui.js';

handleAvatarErrors();
const $ = (id) => document.getElementById(id);
const COLLAPSE_KEY = 'collapsedFolders';

let state = null;
let refreshing = false;
let seen = {};
let collapsed = {};
let currentUrl = '';
let settings;
let pinned = {};
let view = { groupByRepo: false, hideDrafts: false, hiddenRepos: [] };
let quick = null; // 'review' | 'changes' | 'failing' | 'ready'

function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const sameUrl = (tabUrl, prUrl) => !!tabUrl && (tabUrl === prUrl || tabUrl.startsWith(prUrl + '/') || tabUrl.startsWith(prUrl + '#') || tabUrl.startsWith(prUrl + '?'));

// ---------- Rendering ----------

function render() {
  const ready = !!state?.sections && !state.needsLogin;
  const signedOut = !ready && !refreshing && !!state?.needsLogin;
  const failed = !ready && !refreshing && !signedOut && !!state?.error;
  $('loading').hidden = ready || signedOut || failed;
  $('app').hidden = !ready;
  $('empty').hidden = !signedOut;
  $('failed').hidden = !failed;
  renderHeader();
  if (!ready) {
    $('folders').replaceChildren();
    $('stats').replaceChildren();
    if (failed) $('failure').textContent = state.error;
    if (signedOut) $('signin-help').textContent = state.error || 'Sign in to GitHub in this Chrome profile, then refresh to see your pull requests.';
    return;
  }

  $('error').hidden = !state.error;
  $('error').textContent = state.error ? `Showing saved results. ${state.error}` : '';
  $('warning').hidden = !state.warnings?.length;
  $('warning').textContent = (state.warnings || []).join(' ');
  renderOrgs();
  $('view').classList.toggle('active', view.groupByRepo || view.hideDrafts || view.hiddenRepos.length > 0);

  // Storage changes (including pin and read actions) rebuild the list.
  // Keep keyboard focus in the same folder even when a second copy is pinned.
  const active = document.activeElement;
  const key = active?.closest('.folder')?.dataset.key;
  const id = active?.closest('.item')?.dataset.id;
  const stat = active?.closest('.qf')?.dataset.key;
  renderFolders();
  if (stat) $('stats').querySelector(`[data-key="${stat}"]`)?.focus({ preventScroll: true });
  if (key) {
    const folder = [...$('folders').children].find(f => f.dataset.key === key);
    const item = folder && [...folder.querySelectorAll('.item')].find(el => el.dataset.id === id);
    const target = active.matches('.pin-btn') ? item?.querySelector('.pin-btn') : item;
    (target || folder?.querySelector('.folder-row') || $('filter')).focus({ preventScroll: true });
  }
}

function renderFolders() {
  const q = $('filter').value.trim().toLowerCase();
  const unread = unreadIds(state, seen);
  const matches = p => (!view.hideDrafts || !p.isDraft) && !view.hiddenRepos.includes(p.repo) &&
    (!q || `${p.title} ${p.repo} #${p.number} ${p.author}`.toLowerCase().includes(q));
  const days = Number(settings?.timeRangeDays) || 0;
  const cutoff = days ? Date.now() - days * 864e5 : -Infinity;
  const inRange = p => Date.parse(p.updatedAt) >= cutoff;
  const sections = Object.fromEntries((state.order || []).map(key =>
    [key, (state.sections?.[key] || []).filter(p => matches(p) && inRange(p))]));
  const pins = Object.values(pinned).filter(p => (!p.accountLogin || p.accountLogin === state.viewer?.login) && matches(p) && inRange(p));
  const statuses = rankStatuses({ ...sections, pinned: pins });
  renderStats(statuses);
  const quickIds = new Set(statuses.filter(p => p.reason === quick).map(p => p.id));
  const matchesQuick = p => !quick || quickIds.has(p.id);
  const main = $('folders');
  main.innerHTML = '';
  const shownPins = pins.filter(matchesQuick);
  if (shownPins.length) main.appendChild(renderFolder('pinned', 'Pinned', shownPins, unread));
  for (const key of state.order || []) {
    const title = state.titles?.[key] || SECTIONS[key]?.title || key;
    const prs = sections[key].filter(matchesQuick);
    if ((quick || q) && !prs.length) continue;
    main.appendChild(renderFolder(key, title, prs, unread));
  }
  if (main.querySelector('.item')) return;

  if (q || quick) {
    const action = q && quick ? 'Clear search and status' : q ? 'Clear search' : 'Clear status filter';
    renderMessage('search-off', 'No matches', 'Try another search or change your filters.', action, () => {
      $('filter').value = '';
      quick = null;
      render();
      $('filter').focus();
    });
  } else if (view.hideDrafts || view.hiddenRepos.length) {
    renderMessage('eye', 'No visible pull requests', 'Check your repository and draft filters.', 'View options', () => $('view').click());
  } else if (!main.children.length) {
    renderMessage('folder-plus', 'Choose your folders', 'Turn on a folder or add a custom search in settings.', 'Edit folders', openSettings);
  } else if (days) {
    renderMessage('clock', 'No recent updates', 'Try a longer time range to see older pull requests.', 'Show any time', () => {
      $('range').value = '0';
      $('range').dispatchEvent(new Event('change'));
      $('range').focus();
    });
  } else {
    renderMessage('inbox', 'No pull requests', 'New pull requests will appear here when they match your folders.', 'Edit folders', openSettings);
  }
}

function renderMessage(glyph, title, hint, action, onClick) {
  $('folders').innerHTML = `<div class="message" role="status">${icon(glyph)}
    <h2>${title}</h2><p>${hint}</p><button class="btn">${action}</button></div>`;
  $('folders').querySelector('button').addEventListener('click', onClick);
}

function renderHeader() {
  const v = state?.viewer;
  $('account').hidden = !v;
  if (v) {
    $('initial').textContent = v.login[0].toUpperCase();
    if ($('avatar').getAttribute('src') !== v.avatarUrl) {
      $('avatar').hidden = !v.avatarUrl;
      if (v.avatarUrl) $('avatar').src = v.avatarUrl;
      else $('avatar').removeAttribute('src');
    }
    $('account').title = `@${v.login} · Open GitHub`;
    $('account').setAttribute('aria-label', $('account').title);
  } else {
    $('avatar').removeAttribute('src');
    $('initial').textContent = '';
    $('account').title = 'Open GitHub';
    $('account').setAttribute('aria-label', 'Open GitHub');
  }
  const loading = !$('loading').hidden;
  const busy = loading || refreshing;
  $('refresh').disabled = busy;
  $('refresh').classList.toggle('spinning', busy);
  $('app').setAttribute('aria-busy', String(busy));

  let status;
  if (loading) status = v ? 'Loading pull requests…' : 'Checking your session…';
  else if (refreshing) status = 'Refreshing…';
  else if (state.needsLogin) status = 'Not signed in';
  else if (!state.sections) status = 'Refresh failed';
  else {
    const age = ago(state.lastSync);
    status = age === 'now' ? 'Updated just now' : `Updated ${age} ago`;
  }
  if ($('status').textContent !== status) $('status').textContent = status;
}

function renderStats(statuses) {
  const glyphs = { review: 'eye', changes: 'message-exclamation', failing: 'circle-x', ready: 'circle-check' };
  $('stats').innerHTML = Object.keys(glyphs).map(key => {
    const n = statuses.filter(p => p.reason === key).length;
    return `<button class="qf ${key}${n ? '' : ' zero'}" data-key="${key}" aria-pressed="${quick === key}"
      title="${quick === key ? 'Show all folders' : ATTENTION_REASONS[key].label}">
      <span class="count">${icon(glyphs[key])}<span class="n">${n}</span></span>${ATTENTION_REASONS[key].short}</button>`;
  }).join('');
  $('stats').querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    quick = quick === button.dataset.key ? null : button.dataset.key;
    render();
  }));
}

function renderOrgs() {
  const blocked = state?.blockedOrgs || [];
  $('orgs').hidden = !blocked.length;
  $('orgs').innerHTML = blocked.map(o => `<p><b>${esc(o.login)}</b> needs SSO. <a href="https://github.com/orgs/${encodeURIComponent(o.login)}/sso" target="_blank" rel="noreferrer">Sign in on GitHub</a>, then refresh.</p>`).join('');
}

function renderFolder(key, title, prs, unread) {
  const peek = prs.filter(p => unread.has(p.id) || sameUrl(currentUrl, p.url)).slice(0, 3);
  const nUnread = prs.filter((p) => unread.has(p.id)).length;
  const folder = document.createElement('section');
  folder.className = 'folder' + (collapsed[key] ? ' collapsed' : '');
  folder.dataset.key = key;
  folder.innerHTML = `
    <button class="folder-row" aria-expanded="${!collapsed[key]}">
      ${icon('chevron-down', 'chev')}${folderIcon(key)}
      <span class="folder-name">${esc(title)}</span>
      <span class="folder-count">${prs.length}</span>
      <span class="peek">${peek.map(p => avatar(p.repo, p.repoAvatar)).join('')}</span>
      ${nUnread ? `<span class="folder-unread">${nUnread} new</span>` : ''}
    </button>
    <div class="items"></div>`;
  const row = folder.querySelector('.folder-row');
  const toggle = () => {
    collapsed[key] = !collapsed[key];
    chrome.storage.local.set({ [COLLAPSE_KEY]: collapsed });
    folder.classList.toggle('collapsed');
    row.setAttribute('aria-expanded', String(!collapsed[key]));
  };
  row.addEventListener('click', toggle);
  row.addEventListener('contextmenu', (e) => showMenu(e, [
    ['Mark all as read', () => markRead(prs.map((p) => p.id)), 'check'],
    ['Open all in tab group', async () => { for (const p of prs) await openPR(p, false); }, 'git-pull-request'],
  ]));

  const items = folder.querySelector('.items');
  if (!prs.length) {
    const range = TIME_RANGES.find(([d]) => d === Number(settings?.timeRangeDays));
    const hint = range?.[0] ? `Nothing updated in the ${range[1].toLowerCase()}` : 'All clear';
    items.innerHTML = `<div class="folder-empty">${esc(hint)}</div>`;
  }
  if (view.groupByRepo && prs.length) {
    const byRepo = new Map();
    prs.forEach((p) => { if (!byRepo.has(p.repo)) byRepo.set(p.repo, []); byRepo.get(p.repo).push(p); });
    for (const [repo, list] of [...byRepo].sort((x, y) => x[0].localeCompare(y[0]))) {
      const head = document.createElement('div');
      head.className = 'repo-head';
      head.innerHTML = `${avatar(repo, list[0].repoAvatar)}${esc(repo)}`;
      items.appendChild(head);
      list.forEach((p) => items.appendChild(renderItem(p, unread, true, key)));
    }
  } else {
    prs.forEach((p) => items.appendChild(renderItem(p, unread, false, key)));
  }
  return folder;
}

function statusChip(p, folderKey) {
  if (p.state === 'MERGED') return '<span class="chip chip-merged">Merged</span>';
  if (p.state === 'CLOSED') return '<span class="chip chip-closed">Closed</span>';
  if (p.isDraft) return '<span class="chip chip-draft">Draft</span>';
  if (p.reviewDecision === 'CHANGES_REQUESTED') return '<span class="chip chip-changes">Changes</span>';
  if (p.ci === 'FAILURE' || p.ci === 'ERROR') return '<span class="chip chip-failing">Checks failing</span>';
  if (p.reviewDecision === 'APPROVED') return '<span class="chip chip-approved">Approved</span>';
  if (folderKey === 'review') return '<span class="chip chip-review">Needs review</span>';
  if (folderKey === 'team') return '<span class="chip chip-review">Team review</span>';
  if (folderKey === 'created') return '<span class="chip chip-opened">Opened by you</span>';
  if (folderKey === 'assigned') return '<span class="chip chip-assigned">Assigned to you</span>';
  return '';
}

function ciBadge(p) {
  if (!p.ci || p.state === 'MERGED') return '';
  const glyph = p.ci === 'SUCCESS' ? 'check' : p.ci === 'FAILURE' || p.ci === 'ERROR' ? 'x' : 'clock';
  return `<span class="ci ci-${p.ci}" title="Checks: ${p.ci.toLowerCase()}">${icon(glyph)}</span>`;
}

function renderItem(p, unread, inRepoGroup, folderKey) {
  const accountLogin = state?.viewer?.login;
  const el = document.createElement('div');
  const isUnread = unread.has(p.id);
  const isPinned = !!pinned[p.id];
  el.className = 'item ' + (isUnread ? 'unread' : 'read') + (sameUrl(currentUrl, p.url) ? ' current' : '');
  el.dataset.id = p.id;
  el.tabIndex = 0;
  el.setAttribute('role', 'link');
  const prState = p.state?.toLowerCase() || 'open';
  el.setAttribute('aria-label', `${isUnread ? 'New: ' : ''}${p.title}, ${prState}, ${p.repo} pull request ${p.number} by ${p.author}${p.ci ? `, checks ${p.ci.toLowerCase()}` : ''}`);
  el.title = `${p.title}\n${p.repo} #${p.number} by ${p.author} · ${prState}`;
  if (sameUrl(currentUrl, p.url)) el.setAttribute('aria-current', 'page');
  const img = inRepoGroup ? p.authorAvatar || p.repoAvatar : p.repoAvatar;
  el.innerHTML = `
    <span class="node"></span>
    <span class="pr-avatar">${avatar(inRepoGroup ? p.author : p.repo, img)}${ciBadge(p)}</span>
    <div class="text">
      <div class="line1"><span class="title">${esc(p.title)}</span><span class="time">${ago(p.updatedAt)}</span></div>
      <div class="meta">
        <span class="where">${inRepoGroup ? '' : `<span class="repo">${esc(p.repo.split('/')[1])}</span> `}#${p.number} by ${esc(p.author)}</span>
        ${statusChip(p, folderKey)}
      </div>
    </div>
    <button class="pin-btn${isPinned ? ' on' : ''}" title="${isPinned ? 'Unpin' : 'Pin to top'}" aria-label="${isPinned ? 'Unpin' : 'Pin to top'}">${icon(isPinned ? 'pinned-off' : 'pinned')}</button>`;
  el.addEventListener('click', (e) => openPR(p, true, e.metaKey || e.ctrlKey));
  el.addEventListener('auxclick', e => { if (e.button === 1 && !e.target.closest('.pin-btn')) { e.preventDefault(); openPR(p, false, true); } });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    if (e.key === 'Enter') { e.preventDefault(); openPR(p, true, e.metaKey || e.ctrlKey); }
    if (e.key === 'p') togglePin(p, accountLogin);
    if (e.key === 'u') (isUnread ? markRead([p.id]) : markUnread(p.id));
  });
  el.querySelector('.pin-btn').addEventListener('click', (e) => { e.stopPropagation(); togglePin(p, accountLogin); });
  el.addEventListener('contextmenu', (e) => showMenu(e, [
    [isPinned ? 'Unpin' : 'Pin to top', () => togglePin(p, accountLogin), isPinned ? 'pinned-off' : 'pinned'],
    isUnread ? ['Mark as read', () => markRead([p.id]), 'check'] : ['Mark as unread', () => markUnread(p.id), 'eye'],
    '-',
    ['Copy link', () => navigator.clipboard.writeText(p.url), 'link'],
    ['Copy as Markdown', () => navigator.clipboard.writeText(`[${p.repo}#${p.number}: ${p.title}](${p.url})`), 'copy'],
    '-',
    ['Open in new window', () => { markRead([p.id]); chrome.windows.create({ url: p.url }); }, 'external-link'],
  ]));
  return el;
}

// ---------- Actions ----------

// Reuse an existing PR tab in this window when possible.
async function openPR(p, activate = true, background = false) {
  markRead([p.id]);
  const win = await chrome.windows.getCurrent();
  const tabs = await chrome.tabs.query({ windowId: win.id });
  let tab = tabs.find((t) => sameUrl(t.url || t.pendingUrl, p.url));
  if (tab) {
    if (activate && !background) await chrome.tabs.update(tab.id, { active: true });
  } else {
    tab = await chrome.tabs.create({ url: p.url, windowId: win.id, active: activate && !background });
  }
  await chrome.runtime.sendMessage({ type: 'groupTab', tabId: tab.id, expand: activate && !background });
}

let menuTrigger;
function closeMenu(restoreFocus = false) {
  $('menu').hidden = true;
  $('view').setAttribute('aria-expanded', 'false');
  if (restoreFocus) menuTrigger?.focus();
  menuTrigger = null;
}

// Entries are [label, action, checked or icon name], a heading, or a divider.
function showMenu(e, entries) {
  e.preventDefault();
  const menu = $('menu');
  menuTrigger = e.currentTarget;
  $('view').setAttribute('aria-expanded', String(menuTrigger === $('view')));
  menu.replaceChildren();
  for (const entry of entries) {
    if (entry === '-') { menu.append(document.createElement('hr')); continue; }
    if (entry.label) {
      const heading = document.createElement('div');
      heading.className = 'menu-label';
      heading.textContent = entry.label;
      menu.append(heading);
      continue;
    }
    const [label, run, marker] = entry;
    const checkbox = typeof marker === 'boolean';
    const button = document.createElement('button');
    button.setAttribute('role', checkbox ? 'menuitemcheckbox' : 'menuitem');
    if (checkbox) button.setAttribute('aria-checked', String(marker));
    const glyph = checkbox ? (marker && 'check') : marker;
    button.innerHTML = `<span class="check">${glyph ? icon(glyph) : ''}</span><span>${esc(label)}</span>`;
    button.addEventListener('click', () => { closeMenu(true); run(); });
    menu.append(button);
  }
  menu.hidden = false;
  const x = menuTrigger === $('view') ? e.clientX - menu.offsetWidth : e.clientX;
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)) + 'px';
  menu.querySelector('button')?.focus();
}

document.addEventListener('pointerdown', e => {
  if (!$('menu').hidden && !$('menu').contains(e.target) && !$('view').contains(e.target)) closeMenu();
});

async function refresh() {
  if (refreshing) return;
  if (!settings) return initialize();
  refreshing = true;
  if (!$('app').hidden) renderHeader();
  else render();
  try {
    const response = await chrome.runtime.sendMessage({ type: 'sync' });
    if (!response?.ok) throw new Error('Sync failed');
  } catch {
    state = { ...state, needsLogin: false, error: 'Could not refresh. Reload PR Sidebar in chrome://extensions and try again.' };
  } finally {
    refreshing = false;
    if (state?.sections && !state.error) renderHeader();
    else render();
  }
}

async function trackActiveTab() {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const url = t?.url || '';
  if (currentUrl === url) return;
  currentUrl = url;
  if (state?.sections) render();
}

async function openSettings() {
  const url = chrome.runtime.getURL('options.html');
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

$('refresh').addEventListener('click', refresh);
$('settings').addEventListener('click', openSettings);
const openGitHub = () => chrome.tabs.create({ url: 'https://github.com/pulls/authored' });
$('signin').addEventListener('click', openGitHub);
$('account').addEventListener('click', openGitHub);
$('retry').addEventListener('click', refresh);
$('try-again').addEventListener('click', refresh);
$('check-account').addEventListener('click', openGitHub);

// ---------- Toolbar ----------

$('filter').addEventListener('input', render);
$('filter').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('filter').value = ''; render(); $('filter').blur(); } });
document.addEventListener('keydown', e => {
  if (!$('menu').hidden && (e.key === 'Escape' || e.key === 'Tab')) {
    closeMenu(true);
    return;
  }
  if (e.key === 'Escape' && quick) { quick = null; render(); }
  if (e.target.matches('input, select, textarea')) return;
  if (e.key === '/' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); $('filter').focus(); }
  if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && !$('refresh').disabled) refresh();
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const selector = $('menu').hidden ? '#folders .folder-row, #folders .folder:not(.collapsed) .item' : '#menu button';
    const stops = [...document.querySelectorAll(selector)];
    if (!stops.length) return;
    e.preventDefault();
    const i = stops.indexOf(document.activeElement);
    stops[i < 0 ? 0 : Math.max(0, Math.min(stops.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  }
});

const SHORT_RANGE = { 1: '24 hours', 3: '3 days', 7: '1 week', 14: '2 weeks', 30: '1 month', 90: '3 months', 0: 'Any time' };
$('range').innerHTML = TIME_RANGES.map(([d, label]) => `<option value="${d}" title="${label}">${SHORT_RANGE[d] || label}</option>`).join('');
$('range').addEventListener('change', async () => {
  const days = Number($('range').value);
  settings = { ...settings, timeRangeDays: days };
  render(); // Filtering is immediate; saving the preference is the only async work.
  const latest = await getSettings();
  await chrome.storage.local.set({ settings: { ...latest, timeRangeDays: days } });
});

$('view').addEventListener('click', e => {
  e.stopPropagation();
  if (!$('menu').hidden && menuTrigger === $('view')) { closeMenu(true); return; }
  const r = $('view').getBoundingClientRect();
  const toggle = key => () => { view[key] = !view[key]; chrome.storage.local.set({ view }); render(); };
  const pins = Object.values(pinned).filter(p => !p.accountLogin || p.accountLogin === state?.viewer?.login);
  const repos = [...new Set([...Object.values(state?.sections || {}).flat(), ...pins].map(p => p.repo))].sort();
  showMenu({ preventDefault() {}, currentTarget: $('view'), clientX: r.right, clientY: r.bottom + 6 }, [
    ['Group by repository', toggle('groupByRepo'), view.groupByRepo],
    ['Hide drafts', toggle('hideDrafts'), view.hideDrafts],
    ...(repos.length ? ['-', { label: 'Repositories' }] : []),
    ...repos.map(repo => [repo, () => {
      view.hiddenRepos = view.hiddenRepos.includes(repo) ? view.hiddenRepos.filter(r => r !== repo) : [...view.hiddenRepos, repo];
      chrome.storage.local.set({ view }); render();
    }, !view.hiddenRepos.includes(repo)]),
    '-',
    ['Mark everything as read', () => markRead([...unreadIds(state, seen)]), 'check'],
    ['Edit folders…', openSettings, 'folder'],
    ['Open GitHub', openGitHub, 'external-link'],
  ]);
});

// ---------- Live updates ----------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.state) {
    if (state?.viewer?.login !== changes.state.newValue?.viewer?.login || changes.state.newValue?.needsLogin) {
      closeMenu(); $('menu').replaceChildren(); quick = null;
      $('filter').value = '';
    }
    state = changes.state.newValue;
  }
  if (changes.seen) seen = changes.seen.newValue || {};
  if (changes.pinned) pinned = changes.pinned.newValue || {};
  if (changes.settings) {
    settings = changes.settings.newValue;
    $('range').value = String(settings?.timeRangeDays ?? 0);
    applyAccent(settings?.groupColor);
  }
  if (changes.state || changes.seen || changes.pinned || changes.settings) render();
});
chrome.tabs.onActivated.addListener(trackActiveTab);
chrome.tabs.onUpdated.addListener((_id, info, tab) => { if (info.url && tab.active) trackActiveTab(); });
setInterval(() => { if (state?.sections) render(); }, 60_000);

async function initialize() {
  try {
    const [data, prefs] = await Promise.all([
      chrome.storage.local.get(['state', 'seen', 'pinned', 'view', COLLAPSE_KEY]), getSettings(),
    ]);
    settings = prefs;
    const trusted = data.state?.authMethod === 'browser';
    state = trusted ? data.state : { needsLogin: data.state?.needsLogin, error: data.state?.error };
    pinned = trusted ? data.pinned || {} : {};
    seen = trusted ? data.seen || {} : {};
    view = { ...view, ...data.view };
    collapsed = data[COLLAPSE_KEY] || {};
    $('range').value = String(settings.timeRangeDays);
    applyAccent(settings.groupColor);
    const stale = !state?.lastSync || Date.now() - state.lastSync >= settings.intervalMinutes * 60000;
    if (stale || state.cacheVersion !== 1) refresh();
    else render();
    trackActiveTab();
  } catch {
    state = { error: 'Could not load your settings. Try again or reopen the sidebar.' };
    render();
  }
}
initialize();
