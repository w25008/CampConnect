// Pure state helpers for comment heart likes (migration 0029).
// Rows are { comment_id, user_id } from public.comment_likes.

export function buildCommentLikeState(rows, userId) {
  const counts = {};
  const mine = [];
  for (const row of rows || []) {
    counts[row.comment_id] = (counts[row.comment_id] || 0) + 1;
    if (row.user_id === userId) mine.push(row.comment_id);
  }
  return { counts, mine };
}

// Merge freshly loaded rows for one post's comments into existing state,
// replacing whatever we previously knew about those comments.
export function mergeCommentLikeState(prev, commentIds, rows, userId) {
  const fresh = buildCommentLikeState(rows, userId);
  const counts = { ...prev.counts };
  for (const id of commentIds) {
    if (fresh.counts[id]) counts[id] = fresh.counts[id];
    else delete counts[id];
  }
  const mine = [
    ...prev.mine.filter(id => !commentIds.includes(id)),
    ...fresh.mine,
  ];
  return { counts, mine };
}

// Optimistic toggle: returns the next state after liking/unliking.
export function toggleCommentLikeState(prev, commentId) {
  const liked = prev.mine.includes(commentId);
  const counts = { ...prev.counts };
  const next = (counts[commentId] || 0) + (liked ? -1 : 1);
  if (next > 0) counts[commentId] = next;
  else delete counts[commentId];
  return {
    counts,
    mine: liked
      ? prev.mine.filter(id => id !== commentId)
      : [...prev.mine, commentId],
  };
}
