// Facebook-style emoji reactions on chat messages (DMs and group posts).
// Rows live in public.message_reactions (migration 0028); only the emoji
// is stored, as plaintext metadata — message content stays encrypted.
// Until 0028 is applied in Supabase every query here fails with a
// missing-table error, which callers treat as "reactions unavailable"
// and hide the UI instead of surfacing an error.

export const REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '😡'];

// State key for one message's reactions: 'dm:<id>' or 'grp:<id>'.
export const reactionKey = (kind, id) => `${kind}:${id}`;

// What tapping `emoji` should do given my current reaction (or null):
// same emoji again removes it, a different one replaces it.
export function nextReactionAction(currentEmoji, emoji) {
  if (!REACTION_EMOJIS.includes(emoji)) return 'none';
  if (currentEmoji === emoji) return 'remove';
  return currentEmoji ? 'replace' : 'add';
}

// Group rows into chips in REACTION_EMOJIS order:
// [{ emoji, count, mine }] with empty groups omitted.
export function groupReactions(rows, userId) {
  const byEmoji = new Map();
  for (const row of rows || []) {
    if (!REACTION_EMOJIS.includes(row.emoji)) continue;
    const chip = byEmoji.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false };
    chip.count += 1;
    if (row.user_id === userId) chip.mine = true;
    byEmoji.set(row.emoji, chip);
  }
  return REACTION_EMOJIS.filter(emoji => byEmoji.has(emoji)).map(emoji => byEmoji.get(emoji));
}

export const myReaction = (rows, userId) =>
  (rows || []).find(row => row.user_id === userId)?.emoji || null;

// Apply a toggle to a local rows array (optimistic UI); returns new array.
export function applyReactionToggle(rows, userId, emoji) {
  const current = myReaction(rows, userId);
  const action = nextReactionAction(current, emoji);
  if (action === 'none') return rows || [];
  const rest = (rows || []).filter(row => row.user_id !== userId);
  return action === 'remove' ? rest : [...rest, { user_id: userId, emoji }];
}

// PostgREST reports a missing table as 42P01 / PGRST205 ("Could not find
// the table ... in the schema cache") before migration 0028 is applied.
export function isReactionsSetupError(error) {
  if (!error) return false;
  const text = `${error.code || ''} ${error.message || ''}`;
  return /42P01|PGRST205|message_reactions/.test(text)
    && /does not exist|Could not find|schema cache|42P01|PGRST205/.test(text);
}

const targetColumn = kind => (kind === 'dm' ? 'direct_message_id' : 'group_post_id');

// Load reactions for a set of message ids of one kind.
// Returns { byKey: Map<key, rows>, setupMissing: boolean }.
export async function loadReactions(supabase, kind, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return { byKey: new Map(), setupMissing: false };
  const column = targetColumn(kind);
  const { data, error } = await supabase.from('message_reactions')
    .select(`id,${column},user_id,emoji`).in(column, unique);
  if (error) {
    if (isReactionsSetupError(error)) return { byKey: new Map(), setupMissing: true };
    throw error;
  }
  const byKey = new Map();
  for (const row of data || []) {
    const key = reactionKey(kind, row[column]);
    byKey.set(key, [...(byKey.get(key) || []), row]);
  }
  return { byKey, setupMissing: false };
}

// Persist a toggle. `rows` is the current local rows for the message.
export async function saveReactionToggle(supabase, kind, messageId, userId, rows, emoji) {
  const action = nextReactionAction(myReaction(rows, userId), emoji);
  if (action === 'none') return;
  const column = targetColumn(kind);
  let result;
  if (action === 'remove') {
    result = await supabase.from('message_reactions').delete()
      .eq(column, messageId).eq('user_id', userId);
  } else if (action === 'replace') {
    result = await supabase.from('message_reactions').update({ emoji })
      .eq(column, messageId).eq('user_id', userId);
  } else {
    result = await supabase.from('message_reactions')
      .insert({ [column]: messageId, user_id: userId, emoji });
  }
  if (result.error) throw result.error;
}
