import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REACTION_EMOJIS, reactionKey, nextReactionAction, groupReactions,
  myReaction, applyReactionToggle, isReactionsSetupError,
} from './reactions.js';

test('emoji set is the six Facebook-style reactions', () => {
  assert.deepEqual(REACTION_EMOJIS, ['❤️', '👍', '😂', '😮', '😢', '😡']);
  assert.equal(reactionKey('dm', 'abc'), 'dm:abc');
  assert.equal(reactionKey('grp', 'abc'), 'grp:abc');
});

test('toggle: add, remove on same emoji, replace on different', () => {
  assert.equal(nextReactionAction(null, '❤️'), 'add');
  assert.equal(nextReactionAction('❤️', '❤️'), 'remove');
  assert.equal(nextReactionAction('❤️', '😂'), 'replace');
  assert.equal(nextReactionAction(null, '🎉'), 'none');
});

test('groupReactions groups counts in emoji order and flags mine', () => {
  const rows = [
    { user_id: 'a', emoji: '😂' },
    { user_id: 'b', emoji: '❤️' },
    { user_id: 'me', emoji: '😂' },
    { user_id: 'c', emoji: '🎉' },
  ];
  assert.deepEqual(groupReactions(rows, 'me'), [
    { emoji: '❤️', count: 1, mine: false },
    { emoji: '😂', count: 2, mine: true },
  ]);
  assert.deepEqual(groupReactions([], 'me'), []);
  assert.equal(myReaction(rows, 'me'), '😂');
  assert.equal(myReaction(rows, 'nobody'), null);
});

test('applyReactionToggle keeps one reaction per user', () => {
  let rows = [{ user_id: 'a', emoji: '👍' }];
  rows = applyReactionToggle(rows, 'me', '❤️');
  assert.equal(myReaction(rows, 'me'), '❤️');
  rows = applyReactionToggle(rows, 'me', '😂'); // replace
  assert.deepEqual(rows.filter(r => r.user_id === 'me'), [{ user_id: 'me', emoji: '😂' }]);
  rows = applyReactionToggle(rows, 'me', '😂'); // remove
  assert.equal(myReaction(rows, 'me'), null);
  assert.deepEqual(rows, [{ user_id: 'a', emoji: '👍' }]);
});

test('missing-table errors are recognised as setup-missing', () => {
  assert.equal(isReactionsSetupError({ code: '42P01', message: 'relation "public.message_reactions" does not exist' }), true);
  assert.equal(isReactionsSetupError({ code: 'PGRST205', message: "Could not find the table 'public.message_reactions' in the schema cache" }), true);
  assert.equal(isReactionsSetupError({ code: '42501', message: 'permission denied for table message_reactions' }), false);
  assert.equal(isReactionsSetupError(null), false);
});
