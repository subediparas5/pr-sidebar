export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const icon = (name, css = '') =>
  `<svg class="${css}" aria-hidden="true"><use href="icons/ui.svg#${name}"></use></svg>`;

const folderIcons = {
  pinned: 'pinned', review: 'eye', team: 'users', created: 'git-pull-request',
  assigned: 'user', mentioned: 'at', reviewed: 'circle-check', merged: 'git-merge',
};
export const folderIcon = key => icon(folderIcons[key] || 'folder', 'folder-glyph');

// Reserve space and show initials while remote avatars load or if they fail.
export function avatar(name, url) {
  const initial = Array.from(name || '?')[0].toUpperCase();
  return `<span class="avatar" aria-hidden="true">${esc(initial)}${url ?
    `<img src="${esc(url)}" alt="" loading="lazy">` : ''}</span>`;
}

export function handleAvatarErrors() {
  document.addEventListener('error', e => {
    if (e.target.matches?.('.avatar img')) e.target.hidden = true;
  }, true);
}

// The panel's accent follows the PR tab group's color, so both read as one space.
const GROUP_COLORS = {
  grey: '#6b7280', blue: '#2563eb', red: '#dc2626', yellow: '#c58a00', green: '#16a34a',
  pink: '#db2777', purple: '#7c3aed', cyan: '#0891b2', orange: '#ea580c',
};
export function applyAccent(color) {
  document.documentElement.style.setProperty('--accent', GROUP_COLORS[color] || GROUP_COLORS.blue);
}
