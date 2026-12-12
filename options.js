import { SECTIONS, getSettings } from './github.js';
import { applyAccent, avatar, esc, folderIcon, handleAvatarErrors, icon } from './ui.js';

const $ = id => document.getElementById(id);
handleAvatarErrors();

function renderAccount(state) {
  const v = state?.authMethod === 'browser' ? state.viewer : null;
  $('account').innerHTML = v
    ? `${avatar(v.login, v.avatarUrl)}<span>@${esc(v.login)}<small>Using your GitHub session in this Chrome profile.</small></span>`
    : `<span class="avatar">${icon('user')}</span><span>GitHub<small>Sign in with this Chrome profile, then refresh the sidebar.</small></span>`;
}

async function initialize() {
  $('loading').hidden = false;
  $('load-error').hidden = true;
  try {
    const [s, { state }] = await Promise.all([getSettings(), chrome.storage.local.get('state')]);
    renderAccount(state);
    $('interval').value = String(s.intervalMinutes);
    $('color').value = s.groupColor;
    applyAccent(s.groupColor);
    $('notify').checked = s.notify;
    $('keep-tabs').checked = s.keepTabsOpen;
    (s.customFolders || []).forEach(addFolderRow);
    $('sections').innerHTML = Object.entries(SECTIONS).map(([key, section]) =>
      `<label class="row" data-key="${key}">${folderIcon(key)}<span>${esc(section.title)}</span>
        <input type="checkbox" ${s.sections[key] ? 'checked' : ''} /></label>`
    ).join('');
    $('preferences').hidden = false;
  } catch {
    $('load-error').hidden = false;
  } finally {
    $('loading').hidden = true;
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.state) renderAccount(changes.state.newValue);
});

function modified() {
  document.querySelector('.savebar').classList.add('active');
  $('msg').className = '';
  $('msg').textContent = 'Unsaved changes';
}

function addFolderRow(f = {}) {
  const row = document.createElement('div');
  row.className = 'cf';
  row.dataset.id = f.id || Math.random().toString(36).slice(2, 10);
  row.innerHTML = `<input class="t" placeholder="Folder name" aria-label="Folder name" />
    <input class="q" placeholder="repo:owner/name is:open" aria-label="GitHub search query" required pattern=".*\\S.*" />
    <button type="button" class="icon-btn" title="Remove folder" aria-label="Remove folder">${icon('trash')}</button>`;
  row.querySelector('.t').value = f.title || '';
  row.querySelector('.q').value = f.query || '';
  row.querySelector('button').addEventListener('click', () => {
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    modified();
    (next?.querySelector('.t') || $('add-folder')).focus();
  });
  $('custom').appendChild(row);
}

$('retry').addEventListener('click', initialize);
$('color').addEventListener('change', () => applyAccent($('color').value));
$('preferences').addEventListener('input', modified);
$('add-folder').addEventListener('click', () => {
  addFolderRow();
  modified();
  $('custom').lastElementChild.querySelector('.t').focus();
  $('custom').lastElementChild.scrollIntoView({ block: 'nearest' });
});

$('preferences').addEventListener('submit', async event => {
  event.preventDefault();
  if ($('save').disabled) return;
  $('controls').disabled = $('save').disabled = true;
  $('save').innerHTML = `${icon('loader-2', 'spinning')} Saving…`;
  const msg = $('msg');
  msg.className = '';
  msg.textContent = 'Saving settings…';
  let stored = false;
  try {
    const prev = await getSettings();
    const sections = {};
    document.querySelectorAll('#sections .row').forEach(row => {
      sections[row.dataset.key] = row.querySelector('input').checked;
    });
    await chrome.storage.local.set({
      settings: {
        ...prev, sections,
        notify: $('notify').checked,
        keepTabsOpen: $('keep-tabs').checked,
        customFolders: [...document.querySelectorAll('.cf')].map(r => ({
          id: r.dataset.id, title: r.querySelector('.t').value.trim(), query: r.querySelector('.q').value.trim(),
        })),
        intervalMinutes: Number($('interval').value), intervalChosen: true, groupColor: $('color').value,
      },
    });
    stored = true;
    const response = await chrome.runtime.sendMessage({ type: 'settingsChanged' });
    if (!response?.ok) throw new Error();
    msg.className = 'ok';
    msg.textContent = 'Settings saved.';
  } catch {
    msg.className = 'err';
    msg.textContent = stored ? 'Settings saved. Reopen the sidebar to refresh.' : 'Couldn’t save settings. Try again.';
  } finally {
    $('controls').disabled = $('save').disabled = false;
    $('save').textContent = 'Save settings';
  }
});

initialize();
