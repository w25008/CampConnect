import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCommentLikeState,
  mergeCommentLikeState,
  toggleCommentLikeState,
} from './commentLikes.js';

test('build counts likes per comment and tracks mine', () => {
  const state = buildCommentLikeState([
    { comment_id: 'a', user_id: 'me' },
    { comment_id: 'a', user_id: 'other' },
    { comment_id: 'b', user_id: 'other' },
  ], 'me');
  assert.deepEqual(state.counts, { a: 2, b: 1 });
  assert.deepEqual(state.mine, ['a']);
});

test('build handles empty rows', () => {
  assert.deepEqual(buildCommentLikeState([], 'me'), { counts: {}, mine: [] });
  assert.deepEqual(buildCommentLikeState(null, 'me'), { counts: {}, mine: [] });
});

test('merge replaces only the loaded comments', () => {
  const prev = { counts: { a: 5, z: 3 }, mine: ['a', 'z'] };
  const next = mergeCommentLikeState(prev, ['a', 'b'], [
    { comment_id: 'b', user_id: 'me' },
  ], 'me');
  assert.deepEqual(next.counts, { z: 3, b: 1 });
  assert.deepEqual(next.mine.sort(), ['b', 'z']);
});

test('toggle likes then unlikes, dropping zero counts', () => {
  let state = { counts: {}, mine: [] };
  state = toggleCommentLikeState(state, 'a');
  assert.deepEqual(state, { counts: { a: 1 }, mine: ['a'] });
  state = toggleCommentLikeState(state, 'a');
  assert.deepEqual(state, { counts: {}, mine: [] });
});

test('toggle unlike keeps other students\u2019 likes', () => {
  const state = toggleCommentLikeState({ counts: { a: 3 }, mine: ['a'] }, 'a');
  assert.deepEqual(state, { counts: { a: 2 }, mine: [] });
});
