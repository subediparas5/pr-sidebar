import test from 'node:test';
import assert from 'node:assert/strict';
import { prKey, addToPrGroup } from '../tab-group.js';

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
