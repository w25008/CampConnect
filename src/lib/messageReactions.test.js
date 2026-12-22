import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_REACTION_EMOJIS, nextReaction, groupMessageReactions } from './messageReactions.js';
import { loadMessageReactions, setMessageReaction } from './chatApi.js';

test('tapping the same emoji removes the reaction', () => {
  assert.equal(nextReaction('❤️', '❤️'), null);
});

test('tapping a different emoji replaces the reaction', () => {
  assert.equal(nextReaction('❤️', '😂'), '😂');
  assert.equal(nextReaction(null, '👍'), '👍');
});

test('unknown emoji never changes the stored reaction', () => {
  assert.equal(nextReaction('❤️', '💣'), '❤️');
  assert.equal(nextReaction(null, '💣'), null);
  // Emojis outside the production table check are rejected too.
  assert.equal(nextReaction(null, '🎉'), null);
  assert.equal(nextReaction('❤️', '🌸'), '❤️');
});

test('reactions group by direct_message_id, oldest first, other rows dropped', () => {
  const grouped = groupMessageReactions([
    { id: 'r2', direct_message_id: 'm1', user_id: 'u2', emoji: '😂', created_at: '2026-12-18T02:00:00Z' },
    { id: 'r1', direct_message_id: 'm1', user_id: 'u1', emoji: '❤️', created_at: '2026-12-18T01:00:00Z' },
    { id: 'r3', direct_message_id: 'm2', user_id: 'u1', emoji: '💣', created_at: '2026-12-18T01:00:00Z' },
    { id: 'r4', direct_message_id: 'm2', user_id: 'u2', emoji: '😮', created_at: '2026-12-18T03:00:00Z' },
    // Group-post reaction row: not a DM reaction.
    { id: 'r5', direct_message_id: null, group_post_id: 'p1', user_id: 'u1', emoji: '👍', created_at: '2026-12-18T04:00:00Z' },
  ]);
  assert.deepEqual(grouped.get('m1'), [
    { id: 'r1', emoji: '❤️', user_id: 'u1' },
    { id: 'r2', emoji: '😂', user_id: 'u2' },
  ]);
  assert.deepEqual(grouped.get('m2'), [{ id: 'r4', emoji: '😮', user_id: 'u2' }]);
  assert.equal(grouped.get('missing'), undefined);
});

test('reaction emoji set matches the production table check exactly', () => {
  assert.deepEqual(MESSAGE_REACTION_EMOJIS, ['❤️', '👍', '😂', '😮', '😢', '😡']);
});

// Minimal chainable stand-in recording the queries chatApi builds.
function fakeSupabase(handlers) {
  const calls = [];
  const query = op => {
    const q = { op, filters: [] };
    for (const method of ['select', 'in', 'eq', 'order']) {
      q[method] = (...args) => { q.filters.push([method, ...args]); return q; };
    }
    q.then = resolve => resolve(handlers[op](q));
    return q;
  };
  return {
    calls,
    from(table) {
      calls.push(['from', table]);
      return {
        select: cols => { const q = query('select'); q.filters.push(['select', cols]); return q; },
        update: values => { calls.push(['update', values]); return query('update'); },
        insert: values => { calls.push(['insert', values]); return query('insert'); },
        delete: () => { calls.push(['delete']); return query('delete'); },
      };
    },
  };
}

test('loadMessageReactions queries direct_message_id', async () => {
  const rows = [{ id: 'r1', direct_message_id: 'm1', user_id: 'u1', emoji: '❤️' }];
  let seen;
  const supabase = fakeSupabase({ select: q => { seen = q; return { data: rows, error: null }; } });
  assert.deepEqual(await loadMessageReactions(supabase, ['m1', 'm1']), rows);
  assert.deepEqual(seen.filters, [
    ['select', 'id,direct_message_id,user_id,emoji,created_at'],
    ['in', 'direct_message_id', ['m1']],
    ['order', 'created_at', { ascending: true }],
  ]);
});

test('setMessageReaction inserts when no reaction exists yet', async () => {
  const supabase = fakeSupabase({
    update: () => ({ data: [], error: null }),
    insert: () => ({ data: null, error: null }),
  });
  await setMessageReaction(supabase, 'u1', 'm1', '👍');
  assert.deepEqual(supabase.calls.filter(c => c[0] === 'insert'),
    [['insert', { direct_message_id: 'm1', user_id: 'u1', emoji: '👍' }]]);
});

test('setMessageReaction updates emoji only when a reaction exists', async () => {
  const supabase = fakeSupabase({
    update: () => ({ data: [{ id: 'r1' }], error: null }),
    insert: () => { throw new Error('must not insert'); },
  });
  await setMessageReaction(supabase, 'u1', 'm1', '😂');
  assert.deepEqual(supabase.calls.filter(c => c[0] === 'update'),
    [['update', { emoji: '😂' }]]);
});

test('setMessageReaction deletes by direct_message_id and user_id', async () => {
  let seen;
  const supabase = fakeSupabase({ delete: q => { seen = q; return { data: null, error: null }; } });
  await setMessageReaction(supabase, 'u1', 'm1', null);
  assert.deepEqual(seen.filters, [
    ['eq', 'direct_message_id', 'm1'],
    ['eq', 'user_id', 'u1'],
  ]);
});
