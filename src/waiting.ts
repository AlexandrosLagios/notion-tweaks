import { isLiveComment, isThreaded, rootIdOf } from './notion-api.ts';
import { threadQuery } from './page-tools.ts';
import type { Comment, Discussion, RichText } from './notion-api.ts';

export const WAITING_KEY = 'waitingForReply';
export const WAITING_ALARM = 'waiting-for-reply';
const DAY_MS = 24 * 60 * 60_000;
export const WAIT_MS = 3 * DAY_MS;
export const EXPIRE_MS = 30 * DAY_MS;
// Notion saves a comment a moment after the send, and the clocks of Notion and of the computer differ.
const SEND_SLACK_MS = 60_000;
const MENTION_TOKEN = '‣';
const USER_MENTION = 'u';
const GROUP_MENTION = 'g';

export interface WaitingEntry {
  id: string;
  userId: string;
  spaceId: string;
  sentAt: number;
  title: string;
  path: string;
  text: string;
  discussionId?: string;
  rootCommentId?: string;
  blockId?: string;
}

export interface ThreadComment {
  id: string;
  created_by_id: string;
  created_time: number;
  alive?: boolean;
  deleted_at?: number;
  reply_to_id?: string;
  resolved?: boolean;
}

export const STATE = {
  WAITING: 'waiting',
  ANSWERED: 'answered',
  RESOLVED: 'resolved',
  NOT_SENT: 'not-sent',
  GONE: 'gone',
} as const;
export type State = (typeof STATE)[keyof typeof STATE];

export function mentionsOthers(richText: RichText | undefined, userId: string) {
  return (richText ?? []).some(
    ([text, annotations]) =>
      text === MENTION_TOKEN &&
      ((annotations ?? []) as unknown[][]).some(
        ([kind, id]) => kind === GROUP_MENTION || (kind === USER_MENTION && id !== userId),
      ),
  );
}

const isFromSend = (entry: WaitingEntry, comment: ThreadComment) =>
  comment.created_by_id === entry.userId && comment.created_time >= entry.sentAt - SEND_SLACK_MS;

// In a page discussion, the thread of the user is the thread of the sent comment. A reply names its root at the send,
// so a sent comment without a known root is a root comment; a reply of the user from the minute before does not count.
// A discussion without threads is one thread, with its first comment as the root.
export function threadRootOf(entry: WaitingEntry, discussion: Discussion, comments: ThreadComment[]) {
  if (entry.rootCommentId) {
    return entry.rootCommentId;
  }
  if (!isThreaded(discussion)) {
    return discussion.comments?.[0];
  }
  const sent = comments.filter((comment) => isLiveComment(comment) && isFromSend(entry, comment)).sort((a, b) => a.created_time - b.created_time);
  const first = sent.find((comment) => !comment.reply_to_id) ?? sent[0];
  return first && rootIdOf(first);
}

export function threadState(entry: WaitingEntry, discussion: Discussion | undefined, comments: ThreadComment[]): State {
  if (!discussion || discussion.alive === false) {
    return STATE.GONE;
  }
  if (discussion.resolved) {
    return STATE.RESOLVED;
  }
  let thread = comments;
  if (isThreaded(discussion)) {
    const rootId = threadRootOf(entry, discussion, comments);
    thread = comments.filter((comment) => rootId && rootIdOf(comment) === rootId);
    if (thread.find((comment) => comment.id === rootId)?.resolved) {
      return STATE.RESOLVED;
    }
  }
  const live = thread.filter(isLiveComment);
  const sent = live.filter((comment) => isFromSend(entry, comment));
  if (!sent.length) {
    return STATE.NOT_SENT;
  }
  const sentTime = Math.min(...sent.map((comment) => comment.created_time));
  if (live.some((comment) => comment.created_by_id !== entry.userId && comment.created_time > sentTime)) {
    return STATE.ANSWERED;
  }
  return STATE.WAITING;
}

// The outcome of a check: while the thread waits, the entry keeps its discussion and thread root, so the panel opens the
// thread, and a later send in the same thread replaces the entry. Only a page discussion needs its thread in the path.
export function checkedEntry(entry: WaitingEntry, discussionId: string, discussion: Discussion | undefined, comments: ThreadComment[]) {
  if (!discussion) {
    return undefined;
  }
  const rootCommentId = threadRootOf(entry, discussion, comments);
  const checked = { ...entry, discussionId, ...(rootCommentId && { rootCommentId }) };
  if (threadState(checked, discussion, comments) !== STATE.WAITING) {
    return undefined;
  }
  return { ...checked, path: pathWithThread(entry.path, discussionId, isThreaded(discussion) ? rootCommentId : undefined) };
}

// A new comment from the send arrow of Notion has no thread id at the send, so the check finds the thread later.
export function newThreadOf(entry: WaitingEntry, threads: Record<string, Discussion>, firstComments: Record<string, ThreadComment>) {
  return Object.entries(threads)
    .flatMap(([id, thread]) => {
      const first = firstComments[thread.comments?.[0] ?? ''];
      return first && isFromSend(entry, first) ? [{ id, distance: Math.abs(first.created_time - entry.sentAt) }] : [];
    })
    .sort((a, b) => a.distance - b.distance)[0]?.id;
}

export const isDue = (entry: WaitingEntry, now: number) => Boolean(entry.discussionId) && now - entry.sentAt >= WAIT_MS;

export const addWaiting = (list: WaitingEntry[], entry: WaitingEntry) => [
  ...list.filter((other) => !entry.rootCommentId || other.rootCommentId !== entry.rootCommentId),
  entry,
];

export const isExpired = (entry: WaitingEntry, now: number) => now - entry.sentAt > EXPIRE_MS;

export function applyOutcomes(current: WaitingEntry[], outcomes: Map<string, WaitingEntry | null>) {
  return current
    .flatMap((entry) => {
      const outcome = outcomes.get(entry.id);
      return outcome === undefined ? [entry] : outcome ? [outcome] : [];
    })
    .reduce(addWaiting, [] as WaitingEntry[]);
}

export const pathWithThread = (path: string, discussionId: string, rootCommentId?: string) =>
  `${path.split('?')[0]}${threadQuery(discussionId, rootCommentId)}`;

// The comment box and the scheduler both end here: a comment that mentions another person or a group waits for a reply.
export function waitingEntryOf(comment: Comment, page: { title: string; path: string }, sentAt: number, discussionId?: string): WaitingEntry | undefined {
  if (!mentionsOthers(comment.richText, comment.userId)) {
    return undefined;
  }
  const { userId, spaceId, text } = comment;
  const thread = discussionId ?? ('discussionId' in comment ? comment.discussionId : undefined);
  const rootCommentId = 'discussionId' in comment ? comment.rootCommentId : undefined;
  const base = { id: crypto.randomUUID(), userId, spaceId, sentAt, title: page.title, text };
  return thread
    ? { ...base, path: pathWithThread(page.path, thread, rootCommentId), discussionId: thread, ...(rootCommentId && { rootCommentId }) }
    : { ...base, path: page.path, blockId: (comment as { blockId: string }).blockId };
}

// The only Chrome calls of this module, so the tests run the rest without Chrome.
export const readWaiting = async () =>
  (await chrome.storage.local.get<{ [WAITING_KEY]?: WaitingEntry[] }>(WAITING_KEY))[WAITING_KEY] ?? [];

export const saveWaiting = (list: WaitingEntry[]) => chrome.storage.local.set({ [WAITING_KEY]: list });
