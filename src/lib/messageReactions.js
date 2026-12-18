// Emoji reactions on 1-to-1 direct messages.
//
// The message body stays end-to-end encrypted; a reaction is only an emoji
// plus who reacted, stored as plaintext metadata in the existing
// production message_reactions table — the same treatment existing emoji
// reactions get. That table also covers group posts (group_post_id) and
// fixes the emoji set in a database check, so this list must match it
// exactly: ('❤️', '👍', '😂', '😮', '😢', '😡').
// One reaction per person per message (partial unique index on
// (direct_message_id, user_id)): picking the same emoji again removes it,
// picking a different one replaces it.
export const MESSAGE_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '😡'];

// What a tap should store: null removes the reaction.
export function nextReaction(currentEmoji, pickedEmoji) {
  if (!MESSAGE_REACTION_EMOJIS.includes(pickedEmoji)) return currentEmoji || null;
  return currentEmoji === pickedEmoji ? null : pickedEmoji;
}

// Rows from message_reactions -> Map(direct_message_id -> [{ id, emoji,
// user_id }]), oldest first so both participants see the same order.
// Group-post rows (direct_message_id null) are ignored here.
export function groupMessageReactions(rows) {
  const grouped = new Map();
  const sorted = [...(rows || [])].sort((a, b) =>
    String(a.created_at || '').localeCompare(String(b.created_at || '')));
  for (const row of sorted) {
    if (!row?.direct_message_id || !MESSAGE_REACTION_EMOJIS.includes(row.emoji)) continue;
    if (!grouped.has(row.direct_message_id)) grouped.set(row.direct_message_id, []);
    grouped.get(row.direct_message_id).push({ id: row.id, emoji: row.emoji, user_id: row.user_id });
  }
  return grouped;
}
