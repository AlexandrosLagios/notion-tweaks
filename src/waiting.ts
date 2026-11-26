import type { Comment, RichText } from './notion-api.ts';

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
  blockId?: string;
}

export interface Thread {
  resolved?: boolean;
  alive?: boolean;
  comments?: string[];
}

export interface ThreadComment {
  id: string;
  created_by_id: string;
  created_time: number;
  alive?: boolean;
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

export function threadState(entry: WaitingEntry, thread: Thread | undefined, comments: ThreadComment[]): State {
  if (!thread || thread.alive === false) {
    return STATE.GONE;
  }
  if (thread.resolved) {
    return STATE.RESOLVED;
  }
  const live = comments.filter((comment) => comment.alive !== false);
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

// A new comment from the send arrow of Notion has no thread id at the send, so the check finds the thread later.
export function newThreadOf(entry: WaitingEntry, threads: Record<string, Thread>, firstComments: Record<string, ThreadComment>) {
  return Object.entries(threads)
    .flatMap(([id, thread]) => {
      const first = firstComments[thread.comments?.[0] ?? ''];
      return first && isFromSend(entry, first) ? [{ id, distance: Math.abs(first.created_time - entry.sentAt) }] : [];
    })
    .sort((a, b) => a.distance - b.distance)[0]?.id;
}

export const isDue = (entry: WaitingEntry, now: number) => Boolean(entry.discussionId) && now - entry.sentAt >= WAIT_MS;

export const addWaiting = (list: WaitingEntry[], entry: WaitingEntry) => [
  ...list.filter((other) => !entry.discussionId || other.discussionId !== entry.discussionId),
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

export const pathWithThread = (path: string, discussionId: string) =>
  path.includes('?d=') ? path : `${path.split('?')[0]}?d=${discussionId.replaceAll('-', '')}`;

// The comment box and the scheduler both end here: a comment that mentions another person or a group waits for a reply.
export function waitingEntryOf(comment: Comment, page: { title: string; path: string }, sentAt: number, discussionId?: string): WaitingEntry | undefined {
  if (!mentionsOthers(comment.richText, comment.userId)) {
    return undefined;
  }
  const { userId, spaceId, text } = comment;
  const thread = discussionId ?? ('discussionId' in comment ? comment.discussionId : undefined);
  const base = { id: crypto.randomUUID(), userId, spaceId, sentAt, title: page.title, text };
  return thread
    ? { ...base, path: pathWithThread(page.path, thread), discussionId: thread }
    : { ...base, path: page.path, blockId: (comment as { blockId: string }).blockId };
}

// The only Chrome calls of this module, so the tests run the rest without Chrome.
export const readWaiting = async () =>
  (await chrome.storage.local.get<{ [WAITING_KEY]?: WaitingEntry[] }>(WAITING_KEY))[WAITING_KEY] ?? [];

export const saveWaiting = (list: WaitingEntry[]) => chrome.storage.local.set({ [WAITING_KEY]: list });
