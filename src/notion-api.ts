import * as NotionTweaksEnhancements from './enhancements.ts';
import type { NotificationLog } from './grouping.ts';

export const NOTION_ORIGIN = 'https://app.notion.com';
const ACTIVE_USER_COOKIE = 'notion_user_id';
export const ANY_USER = 'any-user';
export const INBOX_TYPE = {
  ALL: 'unread_and_read',
  UNREAD: 'unread_only',
} as const;
export type InboxType = (typeof INBOX_TYPE)[keyof typeof INBOX_TYPE];

export interface Space {
  id: string;
  name: string;
}
const UNREAD_COUNT_REQUEST_SIZE = 20;
const IN_PLACE_TIMEOUT_MS = 5000;
const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVER_ERROR = 500;
const MAX_BADGE_COUNT = 99;

export const pageUrl = (path: string) => `${NOTION_ORIGIN}${path}`;

class NotionApiError extends Error {
  constructor(endpoint: string, detail: string) {
    super(`The extension does not understand the answer from Notion (${detail}). Use the Notion inbox for now.`, { cause: endpoint });
  }
}

class NotionDownError extends Error {
  constructor(endpoint: string, status: number) {
    super(`Notion did not answer (HTTP ${status}). Try again in a minute.`, { cause: endpoint });
  }
}

export class SignedOutError extends Error {
  constructor() {
    super('Sign in to Notion.');
  }
}

async function post(
  endpoint: string,
  body: unknown,
  options?: RequestInit & { headers?: Record<string, string> },
): Promise<any> {
  const response = await fetch(`${NOTION_ORIGIN}/api/v3/${endpoint}`, {
    method: 'POST',
    credentials: 'include',
    body: JSON.stringify(body),
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  });
  if (response.status === HTTP_UNAUTHORIZED) {
    throw new SignedOutError();
  }
  if (response.status >= HTTP_SERVER_ERROR) {
    throw new NotionDownError(endpoint, response.status);
  }
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({}));
    throw new NotionApiError(endpoint, message ? `HTTP ${response.status}: ${message}` : `HTTP ${response.status}`);
  }
  return response.json();
}

// Runs in the Notion tab, so the function can use no outside values.
function readCookie(name: string) {
  const entry = document.cookie.split('; ').find((cookie) => cookie.startsWith(`${name}=`));
  return entry && decodeURIComponent(entry.slice(name.length + 1));
}

export async function activeUserId(): Promise<string> {
  const [tab] = await chrome.tabs.query({ url: `${NOTION_ORIGIN}/*` });
  if (!tab) {
    return ANY_USER;
  }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id! },
      func: readCookie,
      args: [ACTIVE_USER_COOKIE],
    });
    return result ?? ANY_USER;
  } catch {
    return ANY_USER;
  }
}

export function spacesOf(spacesByUser: Record<string, any>, userId: string): Space[] {
  const user = spacesByUser[userId] ?? Object.values(spacesByUser)[0];
  return Object.entries(user?.space ?? {}).map(([id, entry]: [string, any]) => ({ id, name: entry.value?.value?.name ?? id }));
}

export async function listSpaces(userId: string) {
  const spaces = spacesOf(await post('getSpaces', {}), userId);
  if (!spaces.length) {
    throw new SignedOutError();
  }
  return spaces;
}

export async function loadNotifications(spaceId: string, size: number, type: InboxType): Promise<NotificationLog> {
  const response = await post('getNotificationLog', {
    spaceId,
    size,
    type,
    supportsConnectorInstallApprovedNotifications: true,
  });
  if (!Array.isArray(response.notificationIds) || !response.recordMap) {
    throw new NotionApiError('getNotificationLog', 'unexpected response');
  }
  return response;
}

async function loadUnreadCount(spaceId: string): Promise<number> {
  const { results } = await post('getUserNotificationsInitial', { spaceId, size: UNREAD_COUNT_REQUEST_SIZE });
  // ponytail: only `mentions` moved in the probe, for all four notification types; add the other counts if the badge falls short.
  return results[0].unread.mentions;
}

const badgeText = (count: number) => (count > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(count || ''));

// Sets the badge text: empty when the switch is off or the count is unknown.
export async function showBadge(count: number | undefined) {
  const onIcon = NotionTweaksEnhancements.isOn(await NotionTweaksEnhancements.readSettings(), 'toolbar-count');
  await chrome.action.setBadgeText({ text: onIcon && count !== undefined ? badgeText(count) : '' });
}

// Sets the toolbar badge, and passes the count to an open panel through chrome.storage.session.
export async function updateUnreadCount(spaceId: string) {
  try {
    const count = await loadUnreadCount(spaceId);
    await Promise.all([showBadge(count), chrome.storage.session.set({ unreadCount: count })]);
  } catch (error) {
    chrome.action.setBadgeText({ text: '' });
    chrome.storage.session.remove('unreadCount');
    throw error;
  }
}

function updateNotifications(spaceId: string, changes: { id: string; args: Record<string, unknown> }[]) {
  return post(
    'saveTransactionsMain',
    {
      requestId: crypto.randomUUID(),
      transactions: [
        {
          id: crypto.randomUUID(),
          spaceId,
          operations: changes.map(({ id, args }) => ({
            pointer: { table: 'notification', id, spaceId },
            path: [],
            args,
            command: 'update',
          })),
        },
      ],
    },
    // A write takes about 1.6 s, and the side panel can close first.
    // ponytail: keepalive caps the body at 64 KB, about 380 rows; split the request if a group gets that large.
    { keepalive: true },
  );
}

export function archiveNotifications(spaceId: string, notificationIds: string[]) {
  const args = { archived_at: Date.now(), read: true, visited: true };
  return updateNotifications(spaceId, notificationIds.map((id) => ({ id, args })));
}

export function restoreNotifications(spaceId: string, notificationIds: string[], unreadIds: string[]) {
  return updateNotifications(
    spaceId,
    notificationIds.map((id) => ({
      id,
      args: { archived_at: null, visited: false, read: !unreadIds.includes(id) },
    })),
  );
}

export function markNotificationsRead(spaceId: string, notificationIds: string[]) {
  return updateNotifications(spaceId, notificationIds.map((id) => ({ id, args: { read: true } })));
}

// The same fields as an undo of an archive, which Notion shows as unread again.
export function markNotificationsUnread(spaceId: string, notificationIds: string[]) {
  return updateNotifications(spaceId, notificationIds.map((id) => ({ id, args: { read: false, visited: false } })));
}

const MD5_SHIFTS = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
];
const MD5_CONSTANTS = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32));

// Web Crypto has no MD5, and Notion derives the id of a seen record from an MD5 hash.
function md5(text: string) {
  const bytes = new TextEncoder().encode(text);
  const wordCount = (((bytes.length + 8) >>> 6) + 1) * 16;
  const words = new Uint32Array(wordCount);
  bytes.forEach((byte, index) => (words[index >> 2] |= byte << ((index % 4) * 8)));
  words[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
  words[wordCount - 2] = bytes.length * 8;
  const state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  for (let offset = 0; offset < wordCount; offset += 16) {
    let [a, b, c, d] = state;
    for (let step = 0; step < 64; step++) {
      const round = step >> 4;
      const mix = [(b & c) | (~b & d), (d & b) | (~d & c), b ^ c ^ d, c ^ (b | ~d)][round];
      const word = words[offset + ([step, 5 * step + 1, 3 * step + 5, 7 * step][round] % 16)];
      const sum = (a + mix + MD5_CONSTANTS[step] + word) >>> 0;
      const shift = MD5_SHIFTS[round][step % 4];
      [a, d, c, b] = [d, c, b, (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0];
    }
    [a, b, c, d].forEach((value, index) => (state[index] += value));
  }
  const view = new DataView(new ArrayBuffer(16));
  state.forEach((value, index) => view.setUint32(index * 4, value, true));
  return new Uint8Array(view.buffer);
}

// The seen record of the user in a discussion also holds the follow state. Notion derives its id like a version 4 UUID.
export function seenRecordIdOf(discussionId: string, userId: string) {
  const bytes = md5(`discussion:${discussionId}:${userId}`);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// A comment goes into a discussion, and a reply in a thread also names the root comment of the thread. A new comment
// starts a discussion on a block, and quotes the selected text, if any.
// The panel shows the text. A comment from a Notion comment box also keeps the rich text, with its mentions, links, and formatting.
export type RichText = [string, unknown[]?][];
// The ids of a comment link, without dashes.
export type CommentRef = { discussionId: string; commentId: string };

export type ThreadRef = { discussionId: string; rootCommentId?: string };
export type Comment = { userId: string; spaceId: string; text: string; richText?: RichText } & (
  | ThreadRef
  | { blockId: string; quote?: string }
);

export interface Discussion {
  type?: string;
  parent_id?: string;
  nav_parent_id?: string;
  property_id?: string;
  resolved?: boolean;
  alive?: boolean;
  comments?: string[];
}

// Notion threads the comments of a discussion on the page itself: a root comment starts a thread, and a reply points at
// its root. A discussion on a block, on a property, or of a suggestion has no threads.
export const isThreaded = (discussion: Discussion) =>
  discussion.type !== 'suggestion' &&
  !discussion.property_id &&
  Boolean(discussion.parent_id) &&
  discussion.parent_id === discussion.nav_parent_id;

export const rootIdOf = (comment: { id: string; reply_to_id?: string }) => comment.reply_to_id ?? comment.id;

// Notion deletes a comment with alive set to false, or keeps it with a deletion time, so that its replies stay in the thread.
export const isLiveComment = (comment: { alive?: boolean; deleted_at?: number }) => comment.alive !== false && !comment.deleted_at;

interface Operation {
  pointer: { table: string; id: string; spaceId: string };
  path: string[];
  command: string;
  args: unknown;
}

interface Ids {
  requestId: string;
  transactionId: string;
  discussionId: string;
  commentId: string;
  now: number;
}

const newIds = (): Ids => ({
  requestId: crypto.randomUUID(),
  transactionId: crypto.randomUUID(),
  discussionId: crypto.randomUUID(),
  commentId: crypto.randomUUID(),
  now: Date.now(),
});

const accountHeaders = (userId: string, spaceId: string) => ({
  'x-notion-space-id': spaceId,
  ...(userId === ANY_USER ? {} : { 'x-notion-active-user-header': userId }),
});

// The record API of the Notion web client. The values come back wrapped twice, with the role of the user around them.
export async function loadRecords(userId: string, spaceId: string, table: string, ids: string[]): Promise<Record<string, any>> {
  if (!ids.length) {
    return {};
  }
  const { recordMap } = await post(
    'syncRecordValuesMain',
    { requests: ids.map((id) => ({ pointer: { table, id, spaceId }, version: -1 })) },
    { headers: accountHeaders(userId, spaceId) },
  );
  if (!recordMap) {
    throw new NotionApiError('syncRecordValuesMain', 'unexpected response');
  }
  return Object.fromEntries(
    Object.entries(recordMap[table] ?? {}).map(([id, record]: [string, any]) => [id, record?.value?.value ?? record?.value]),
  );
}

// A new root comment in a resolved page discussion reopens the discussion, and resolves the threads that are still open,
// as the Notion web client does. Without the reopen, the comment stays under Resolved.
async function reopenOperations(userId: string, spaceId: string, discussionId: string): Promise<Operation[]> {
  const discussion: Discussion | undefined = (await loadRecords(userId, spaceId, 'discussion', [discussionId]))[discussionId];
  if (!discussion?.resolved || !isThreaded(discussion)) {
    return [];
  }
  const comments = await loadRecords(userId, spaceId, 'comment', discussion.comments ?? []);
  const resolve = (table: string, id: string, resolved: boolean): Operation => ({
    pointer: { table, id, spaceId },
    path: ['resolved'],
    command: 'set',
    args: resolved,
  });
  return [
    ...Object.values(comments)
      .filter((comment) => comment && !comment.reply_to_id && !comment.resolved)
      .map((comment) => resolve('comment', comment.id, true)),
    resolve('discussion', discussionId, false),
  ];
}

// The same operations as the Notion web client. Notion refuses a reply without the follow update in a thread
// that the user does not follow, and an unknown account has no seen record id.
// ponytail: a quoted comment has no highlight in the block text, because Notion writes the highlight as a CRDT operation.
export async function postComment(target: Comment, ids = newIds()) {
  const { userId, spaceId, text } = target;
  const { requestId, transactionId, commentId, now } = ids;
  const isReply = 'discussionId' in target;
  const discussionId = isReply ? target.discussionId : ids.discussionId;
  const rootCommentId = isReply ? target.rootCommentId : undefined;
  const discussion = { table: 'discussion', id: discussionId, spaceId };
  const comment = { table: 'comment', id: commentId, spaceId };
  const createdBy = { created_by_id: userId, created_by_table: 'notion_user' };
  const seenRecordId = userId === ANY_USER ? undefined : seenRecordIdOf(discussionId, userId);
  const seen = { table: 'user_seen_record', id: seenRecordId!, spaceId };
  const seenRecord = { user_id: userId, space_id: spaceId, parent_id: discussionId, parent_table: 'discussion' };
  const operations: Operation[] = [
    {
      pointer: comment,
      path: [],
      command: 'set',
      args: {
        id: commentId,
        parent_id: discussionId,
        parent_table: 'discussion',
        ...(rootCommentId && { reply_to_id: rootCommentId, reply_to_table: 'comment' }),
        alive: true,
        space_id: spaceId,
        created_time: now,
        last_edited_time: now,
        version: 1,
      },
    },
    { pointer: discussion, path: ['comments'], command: 'listAfter', args: { id: commentId } },
    { pointer: comment, path: ['text'], command: 'set', args: target.richText ?? [[text]] },
    ...(seenRecordId
      ? [
          { pointer: seen, path: [], command: 'update', args: { ...seenRecord, last_seen_at: now } },
          { pointer: seen, path: [], command: 'update', args: { ...seenRecord, subscription_state: 'subscribed' } },
        ]
      : []),
  ];
  if (isReply) {
    operations.push({ pointer: comment, path: [], command: 'update', args: { ...createdBy, last_edited_time: now } });
    if (!rootCommentId) {
      operations.push(...(await reopenOperations(userId, spaceId, discussionId)));
    }
  } else {
    operations.unshift({
      pointer: discussion,
      path: [],
      command: 'update',
      args: {
        type: 'default',
        parent_id: target.blockId,
        parent_table: 'block',
        resolved: false,
        ...(target.quote && { context: [[target.quote, [['m', discussionId]]]] }),
        space_id: spaceId,
      },
    });
    operations.push(
      { pointer: { table: 'block', id: target.blockId, spaceId }, path: ['discussions'], command: 'listAfter', args: { id: discussionId } },
      { pointer: comment, path: [], command: 'update', args: createdBy },
    );
  }
  await post('saveTransactionsFanout', { requestId, transactions: [{ id: transactionId, spaceId, operations }] }, {
    headers: accountHeaders(userId, spaceId),
  });
  return discussionId;
}

// Runs in the main world of the Notion tab, so the function can use no outside values.
function navigateInPlace(url: string, timeoutMs: number, replace: boolean) {
  const target = new URL(url);
  const isSamePage = location.pathname.endsWith(target.pathname.split('/').pop()!);
  const titleBefore = document.title;
  if (replace) {
    history.replaceState(null, '', url);
  } else {
    history.pushState(null, '', url);
  }
  dispatchEvent(new PopStateEvent('popstate', { state: null }));
  if (!isSamePage) {
    setTimeout(() => {
      if (location.href === url && document.title === titleBefore) {
        location.assign(url);
      }
    }, timeoutMs);
  }
}

export async function openPageInTab(tabId: number, path: string, replace = false) {
  const url = pageUrl(path);
  if (!replace) {
    await chrome.tabs.update(tabId, { active: true });
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: navigateInPlace,
      args: [url, IN_PLACE_TIMEOUT_MS, replace],
    });
  } catch {
    await chrome.tabs.update(tabId, { url });
  }
}

// Resolves with the tab that shows the page, so the panel can send the tab a message.
export async function openPage(path: string) {
  const tabs = await chrome.tabs.query({ url: `${NOTION_ORIGIN}/*`, currentWindow: true });
  const tab = tabs.find((candidate) => candidate.active) ?? tabs[0];
  if (!tab) {
    return (await chrome.tabs.create({ url: pageUrl(path) })).id;
  }
  await openPageInTab(tab.id!, path);
  return tab.id;
}
