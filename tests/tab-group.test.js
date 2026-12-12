import test from 'node:test';
import assert from 'node:assert/strict';
import { prKey, addToPrGroup, wantedPRs, syncPrTabs } from '../tab-group.js';

test('prKey recognises PR URLs and their sub-pages only', () => {
  assert.equal(prKey('https://github.com/Foo/Bar/pull/12'), 'foo/bar#12');
  assert.equal(prKey('https://github.com/foo/bar/pull/12/files?w=1#diff'), 'foo/bar#12');
  assert.equal(prKey('https://github.com/foo/bar/pull/12#issuecomment-1'), 'foo/bar#12');
  assert.equal(prKey('https://github.com/foo/bar/pulls'), null);
  assert.equal(prKey('https://github.com/foo/bar/pull/abc'), null);
  assert.equal(prKey('https://github.com/foo/bar/issues/12'), null);
  assert.equal(prKey('https://evil.com/foo/bar/pull/12'), null);
  assert.equal(prKey('not a url'), null);
});

function fakeChrome() {
  const tabs = { 1: { id: 1, windowId: 9, groupId: -1 }, 2: { id: 2, windowId: 9, groupId: -1 }, 3: { id: 3, windowId: 9, groupId: -1, pinned: true } };
  const groups = []; let next = 100;
  globalThis.chrome = {
    tabs: {
      get: async (id) => { if (!tabs[id]) throw Error('gone'); return { ...tabs[id] }; },
      group: async ({ groupId, tabIds }) => { const id = groupId ?? next++; if (groupId == null) groups.push({ id, windowId: 9, title: '', collapsed: true }); tabIds.forEach((t) => (tabs[t].groupId = id)); return id; },
    },
    windows: { get: async () => ({ type: 'normal' }) },
    tabGroups: {
      query: async ({ title }) => groups.filter((g) => g.title === title),
      update: async (id, props) => Object.assign(groups.find((g) => g.id === id), props),
    },
    storage: { local: { get: async () => ({ settings: { groupName: 'PRs', groupColor: 'purple' } }) } },
  };
  return { tabs, groups };
}

test('concurrent PR tabs share one group; pinned and closed tabs are skipped', async () => {
  const { tabs, groups } = fakeChrome();
  const [a, b, c, d] = await Promise.all([addToPrGroup(1), addToPrGroup(2, { expand: true }), addToPrGroup(3), addToPrGroup(42)]);
  assert.equal(groups.length, 1);
  assert.equal(a, b);
  assert.equal(tabs[1].groupId, tabs[2].groupId);
  assert.deepEqual([c, d], [null, null]);
  assert.equal(groups[0].title, 'PRs');
  assert.equal(groups[0].color, 'purple');
  assert.equal(groups[0].collapsed, false);
});

const pr = (n, extra = {}) => ({ id: String(n), url: `https://github.com/acme/api/pull/${n}`, repo: 'acme/api', updatedAt: new Date().toISOString(), ...extra });

test('wantedPRs mirrors the sidebar: pins first, deduped, filtered', () => {
  const state = { viewer: { login: 'me' }, order: ['review', 'created'], sections: {
    review: [pr(1), pr(2, { isDraft: true })], created: [pr(1), pr(3, { repo: 'acme/hidden' }), pr(4, { updatedAt: '2000-01-01T00:00:00Z' })], mentioned: [pr(9)] } };
  const pinned = { 5: pr(5), 6: pr(6, { accountLogin: 'someone-else' }) };
  const keys = (w) => w.map((x) => x.key.split('#')[1]);
  assert.deepEqual(keys(wantedPRs(state, pinned, { timeRangeDays: 7 }, { hideDrafts: true, hiddenRepos: ['acme/hidden'] })), ['5', '1']);
  assert.deepEqual(keys(wantedPRs(state, {}, {}, {})), ['1', '2', '3', '4']);
  assert.deepEqual(keys(wantedPRs(state, {}, {}, {}, 2)), ['1', '2']);
  assert.deepEqual(wantedPRs({ ...state, needsLogin: true }), []);
});

test('syncPrTabs opens missing PRs in one group, skips dismissed and closes stale ones', async () => {
  const tabs = new Map([[1, { id: 1, windowId: 9, url: 'https://github.com/acme/api/pull/1', active: false, groupId: -1 }],
    [2, { id: 2, windowId: 9, url: 'https://github.com/acme/api/pull/7', active: false, groupId: -1 }]]);
  const groups = []; let next = 10; const opened = [];
  globalThis.chrome = {
    storage: { local: { get: async () => ({ settings: { groupName: 'PRs' } }) } },
    windows: { getAll: async () => [{ id: 9, focused: true }] },
    tabGroups: { query: async ({ title }) => groups.filter((g) => g.title === title), update: async (id, p) => Object.assign(groups.find((g) => g.id === id), p) },
    tabs: {
      query: async () => [...tabs.values()],
      create: async ({ url, windowId }) => { const t = { id: next++, url, windowId, groupId: -1 }; tabs.set(t.id, t); return t; },
      group: async ({ groupId, tabIds }) => { const id = groupId ?? 100 + groups.length; if (groupId == null) groups.push({ id, windowId: 9 }); tabIds.forEach((t) => (tabs.get(t).groupId = id)); return id; },
      remove: async (id) => tabs.delete(id),
    },
  };
  const wanted = [1, 2, 3].map((n) => ({ key: `acme/api#${n}`, url: `https://github.com/acme/api/pull/${n}` }));
  const result = await syncPrTabs(wanted, { autoOpened: { 'acme/api#7': 2 }, dismissed: { 'acme/api#3': true }, onOpened: (id) => opened.push(id) });
  assert.deepEqual(result, { 'acme/api#2': opened[0] });
  assert.equal(opened.length, 1);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, 'PRs');
  assert.ok(!tabs.has(2), 'tab for a PR that left the sidebar is closed');
  assert.ok(tabs.has(1), 'user-opened tab is kept');
});

test('tab cleanup leaves a manually reopened PR and pinned tabs alone', async () => {
  const { tabs } = fakeChrome();
  tabs[1].url = pr(1).url;
  tabs[2].url = pr(2).url;
  tabs[3].url = pr(3).url;
  chrome.windows.getAll = async () => [{ id: 9, focused: true }];
  chrome.tabs.query = async () => Object.values(tabs);
  const closed = [];
  chrome.tabs.remove = async id => { closed.push(id); };

  const autoOpened = { 'acme/api#1': 99, 'acme/api#2': 2, 'acme/api#3': 3 };
  await syncPrTabs([], { autoOpened });
  assert.deepEqual(closed, [2]);
});
