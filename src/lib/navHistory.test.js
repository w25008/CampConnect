import test from 'node:test';
import assert from 'node:assert/strict';
import { makeNavSnapshot, navSnapshotKey, parseNavSnapshot } from './navHistory.js';

test('snapshot keeps the open page details', () => {
  const snap = makeNavSnapshot({ tab: 'profile', viewProfileId: 'u1', focusPostId: '', activeGroup: '', groupView: 'list', recipient: '' });
  assert.equal(snap.tab, 'profile');
  assert.equal(snap.viewProfileId, 'u1');
});

test('unknown tab falls back to feed', () => {
  assert.equal(makeNavSnapshot({ tab: 'nope' }).tab, 'feed');
});

test('same page produces the same key, different page does not', () => {
  const a = { tab: 'groups', activeGroup: 'g1', groupView: 'thread' };
  assert.equal(navSnapshotKey(a), navSnapshotKey({ ...a }));
  assert.notEqual(navSnapshotKey(a), navSnapshotKey({ ...a, groupView: 'list' }));
});

test('parse rejects foreign history state', () => {
  assert.equal(parseNavSnapshot(null), null);
  assert.equal(parseNavSnapshot({ other: true }), null);
  assert.equal(parseNavSnapshot(makeNavSnapshot({ tab: 'messages', recipient: 'u2' })).recipient, 'u2');
});
