// Comments as the server sends them (docs/specs/20-comments.md), and the pure rules the screens use.
export type Person = { id: string; name: string };
export type Comment = {
  id: string;
  boardId: string;
  objectId: string | null;
  parentId: string | null;
  author: Person;
  body: string;
  deleted: boolean;
  // written by the AI; the author is then the person who asked for it
  ai?: boolean;
  createdAt: string;
  mentions: { userId: string; name: string }[];
};
export type CommentEvent =
  | { type: 'comment.created'; comment: Comment }
  | { type: 'comment.deleted'; boardId: string; commentId: string };
export type Notification = {
  id: string;
  read: boolean;
  createdAt: string;
  boardId: string;
  boardTitle: string;
  commentId: string;
  author: Person;
  excerpt: string;
};
export type Thread = { root: Comment; replies: Comment[] };

// Same rule as the server's list: a deleted comment stays (without its text) only while it has replies.
export function applyEvent(list: Comment[], ev: CommentEvent): Comment[] {
  if (ev.type === 'comment.created') {
    const rest = list.filter((c) => c.id !== ev.comment.id);
    return [...rest, ev.comment];
  }
  const marked = list.map((c) => (c.id === ev.commentId ? { ...c, deleted: true, body: '', mentions: [] } : c));
  const parents = new Set(marked.filter((c) => c.parentId && !c.deleted).map((c) => c.parentId));
  return marked.filter((c) => !c.deleted || parents.has(c.id));
}

// newest thread first, replies oldest first
export function threadsOf(list: Comment[]): Thread[] {
  const byTime = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const threads = new Map<string, Thread>();
  for (const c of byTime) if (!c.parentId) threads.set(c.id, { root: c, replies: [] });
  for (const c of byTime) if (c.parentId) threads.get(c.parentId)?.replies.push(c);
  return [...threads.values()].reverse();
}

export const countByObject = (list: Comment[]) => {
  const n = new Map<string, number>();
  for (const c of list) if (c.objectId && !c.deleted) n.set(c.objectId, (n.get(c.objectId) ?? 0) + 1);
  return n;
};

export type TextPart = { text: string; mention: boolean };

// Splits a text at "@Name" for the given names. Longer names win, so "@Ann Lee" is not read as "@Ann".
export function splitMentions(text: string, names: string[]): TextPart[] {
  const sorted = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  const parts: TextPart[] = [];
  let plain = '';
  for (let i = 0; i < text.length; ) {
    const name = text[i] === '@' ? sorted.find((n) => text.slice(i + 1, i + 1 + n.length).toLowerCase() === n.toLowerCase() && !/[\p{L}\p{N}]/u.test(text[i + 1 + n.length] ?? '')) : undefined;
    if (!name) {
      plain += text[i++];
      continue;
    }
    if (plain) parts.push({ text: plain, mention: false });
    plain = '';
    parts.push({ text: text.slice(i, i + 1 + name.length), mention: true });
    i += 1 + name.length;
  }
  if (plain) parts.push({ text: plain, mention: false });
  return parts;
}

// Who a text mentions. When two people share a name, only the one picked from the list is mentioned.
export function mentionedIds(text: string, people: Person[], picked: Set<string>): string[] {
  const found = splitMentions(text, people.map((p) => p.name)).filter((p) => p.mention).map((p) => p.text.slice(1).toLowerCase());
  const ids: string[] = [];
  for (const name of new Set(found)) {
    const same = people.filter((p) => p.name.toLowerCase() === name);
    const chosen = same.length > 1 ? same.filter((p) => picked.has(p.id)) : same;
    ids.push(...chosen.map((p) => p.id));
  }
  return ids.slice(0, 20); // the server's limit
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
