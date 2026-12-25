/** The answer format for a review: one reply per comment, and a word on the whole. */

export interface Replies {
  summary: string;
  byComment: Map<number, string>;
}

export function askForReplies(ids: readonly number[]): string {
  return (
    `When you are done, reply with only this JSON, one entry for each of ${ids.length ? `the comments ${ids.join(', ')}` : 'no comments'}:\n` +
    `{"summary":"one or two sentences on what you did","replies":[{"comment":123,"reply":"what you changed, or the answer, or why not"}]}`
  );
}

/** Undefined when the text is not in that format. */
export function readReplies(text: string): Replies | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || !('replies' in raw) || !Array.isArray(raw.replies)) return undefined;
  const byComment = new Map<number, string>();
  for (const r of raw.replies) {
    if (typeof r !== 'object' || r === null || !('comment' in r) || !('reply' in r)) continue;
    if (typeof r.reply === 'string' && r.reply.trim() && Number.isInteger(Number(r.comment))) byComment.set(Number(r.comment), r.reply.trim());
  }
  return { summary: 'summary' in raw && typeof raw.summary === 'string' ? raw.summary.trim() : '', byComment };
}
