import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE,
  WAIT_MS,
  EXPIRE_MS,
  mentionsOthers,
  threadState,
  threadRootOf,
  checkedEntry,
  newThreadOf,
  isDue,
  addWaiting,
  isExpired,
  applyOutcomes,
  waitingEntryOf,
  pathWithThread,
} from '../src/waiting.ts';
import type { WaitingEntry, ThreadComment } from '../src/waiting.ts';
import type { RichText } from '../src/notion-api.ts';

const ME = 'a1b00000-0000-4000-8000-000000000001';
const OTHER = 'a1b00000-0000-4000-8000-000000000002';
const THREAD = 'd1a00000-0000-4000-8000-000000000001';
const ROOT = 'c1000000-0000-4000-8000-000000000001';
const PAGE = 'a1000000-0000-4000-8000-000000000001';
const SENT = Date.UTC(2026, 10, 20, 9, 0);
const MINUTE = 60_000;

const entry = (changes: Partial<WaitingEntry> = {}): WaitingEntry => ({
  id: 'w1',
  userId: ME,
  spaceId: 's1',
  sentAt: SENT,
  title: 'Page',
  path: '/p/page',
  text: '@Someone have a look',
  discussionId: THREAD,
  ...changes,
});
const comment = (id: string, by: string, time: number): ThreadComment => ({ id, created_by_id: by, created_time: time });

test('a mention of another person or of a group waits for a reply, and a mention of the writer alone does not', () => {
  assert.equal(mentionsOthers([['Hi '], ['‣', [['u', OTHER]]]], ME), true);
  assert.equal(mentionsOthers([['‣', [['g', 'group-1', 's1']]]], ME), true);
  assert.equal(mentionsOthers([['‣', [['u', ME]]], [' note']], ME), false);
  assert.equal(mentionsOthers([['no mention']], ME), false);
  assert.equal(mentionsOthers(undefined, ME), false);
});

test('a thread waits while nobody else commented after the comment of the user', () => {
  const comments = [comment('c1', OTHER, SENT - 60 * MINUTE), comment('c2', ME, SENT)];
  assert.equal(threadState(entry(), { comments: ['c1', 'c2'] }, comments), STATE.WAITING);
});

test('a comment of another user after the comment of the user answers the thread', () => {
  const comments = [comment('c2', ME, SENT), comment('c3', OTHER, SENT + MINUTE)];
  assert.equal(threadState(entry(), { comments: ['c2', 'c3'] }, comments), STATE.ANSWERED);
});

test('a resolved thread and a missing thread leave the list', () => {
  const comments = [comment('c2', ME, SENT)];
  assert.equal(threadState(entry(), { resolved: true, comments: ['c2'] }, comments), STATE.RESOLVED);
  assert.equal(threadState(entry(), undefined, []), STATE.GONE);
  assert.equal(threadState(entry(), { alive: false }, comments), STATE.GONE);
});

test('a thread without a comment of the user from the send time was not sent', () => {
  const comments = [comment('c1', ME, SENT - 10 * MINUTE)];
  assert.equal(threadState(entry(), { comments: ['c1'] }, comments), STATE.NOT_SENT);
});

test('a deleted comment of another user does not answer the thread', () => {
  const comments = [comment('c2', ME, SENT), { ...comment('c3', OTHER, SENT + MINUTE), alive: false }];
  assert.equal(threadState(entry(), { comments: ['c2', 'c3'] }, comments), STATE.WAITING);
});

test('the new thread of the user is the thread on the block that the user started closest to the send', () => {
  const threads = { t1: { comments: ['c1'] }, t2: { comments: ['c2'] }, t3: { comments: ['c3'] } };
  const firsts = {
    c1: comment('c1', ME, SENT - 60 * MINUTE),
    c2: comment('c2', ME, SENT + 1000),
    c3: comment('c3', OTHER, SENT + 2000),
  };
  assert.equal(newThreadOf(entry({ discussionId: undefined, blockId: 'b1' }), threads, firsts), 't2');
  assert.equal(newThreadOf(entry({ discussionId: undefined, blockId: 'b1' }), { t3: threads.t3 }, firsts), undefined);
});

test('with two threads on the block, the new thread is the one that started closest to the send', () => {
  const threads = { t1: { comments: ['c1'] }, t2: { comments: ['c2'] } };
  const firsts = { c1: comment('c1', ME, SENT + 1000), c2: comment('c2', ME, SENT + 30 * MINUTE) };
  assert.equal(newThreadOf(entry({ discussionId: undefined, blockId: 'b1' }), threads, firsts), 't1');
  assert.equal(newThreadOf(entry({ discussionId: undefined, blockId: 'b1', sentAt: SENT + 30 * MINUTE }), threads, firsts), 't2');
});

test('an entry shows after 3 days, and only with a known thread', () => {
  assert.equal(isDue(entry(), SENT + WAIT_MS - 1), false);
  assert.equal(isDue(entry(), SENT + WAIT_MS), true);
  assert.equal(isDue(entry({ discussionId: undefined, blockId: 'b1' }), SENT + WAIT_MS), false);
});

test('a second send in the same thread replaces the first entry, and a send in another thread of the page does not', () => {
  const list = addWaiting([entry({ id: 'w1', rootCommentId: 'r1' })], entry({ id: 'w2', sentAt: SENT + MINUTE, rootCommentId: 'r1' }));
  assert.deepEqual(list.map(({ id }) => id), ['w2']);
  assert.equal(addWaiting([entry({ id: 'w1', rootCommentId: 'r1' })], entry({ id: 'w2', rootCommentId: 'r2' })).length, 2);
  assert.equal(addWaiting([entry({ id: 'w1' })], entry({ id: 'w2' })).length, 2);
});

test('the path of an entry opens its discussion, and the thread of its root when the root is known', () => {
  const compact = (id: string) => id.replaceAll('-', '');
  assert.equal(pathWithThread('/p/page', THREAD), `/p/page?d=${compact(THREAD)}`);
  assert.equal(pathWithThread('/p/page?d=abc', THREAD, ROOT), `/p/page?d=${compact(THREAD)}&c=${compact(ROOT)}`);
});

test('an entry expires after exactly 30 days, not at 30 days', () => {
  assert.equal(isExpired(entry(), SENT + EXPIRE_MS), false);
  assert.equal(isExpired(entry(), SENT + EXPIRE_MS + 1), true);
});

test('the outcomes of a check keep an entry that was added during the check', () => {
  const added = entry({ id: 'w2', discussionId: 'd1a00000-0000-4000-8000-000000000002' });
  assert.deepEqual(applyOutcomes([entry({ id: 'w1' }), added], new Map([['w1', entry({ id: 'w1' })]])).map(({ id }) => id), ['w1', 'w2']);
});

test('the outcomes of a check keep an entry that the user stopped during the check stopped', () => {
  assert.deepEqual(applyOutcomes([], new Map([['w1', entry({ id: 'w1' })]])), []);
});

test('a null outcome drops the entry, and an entry without an outcome stays', () => {
  const stays = entry({ id: 'w2', discussionId: 'd1a00000-0000-4000-8000-000000000002' });
  assert.deepEqual(applyOutcomes([entry({ id: 'w1' }), stays], new Map([['w1', null]])), [stays]);
});

test('an updated entry replaces the entry of the same id', () => {
  const updated = entry({ id: 'w1', path: '/p/page?d=abc' });
  assert.deepEqual(applyOutcomes([entry({ id: 'w1' })], new Map([['w1', updated]])), [updated]);
});

test('two entries that resolve to one thread collapse to the later one', () => {
  const first = entry({ id: 'w1', discussionId: undefined, blockId: 'b1' });
  const later = entry({ id: 'w2', sentAt: SENT + MINUTE, rootCommentId: ROOT });
  const resolved = { ...first, discussionId: THREAD, rootCommentId: ROOT };
  assert.deepEqual(applyOutcomes([first, later], new Map([['w1', resolved]])).map(({ id }) => id), ['w2']);
});

const writer = { userId: ME, spaceId: 's1', text: '@Someone have a look' };
const mention = [['‣', [['u', OTHER]]]] as RichText;
const page = { title: 'Page', path: '/p/page' };

test('a comment without a mention of another person creates no entry', () => {
  assert.equal(waitingEntryOf({ ...writer, richText: [['plain']], blockId: 'b1' }, page, SENT), undefined);
  assert.equal(waitingEntryOf({ ...writer, blockId: 'b1' }, page, SENT), undefined);
});

test('a new comment with a mention creates an entry for its block', () => {
  const { id, ...rest } = waitingEntryOf({ ...writer, richText: mention, blockId: 'b1' }, page, SENT)!;
  assert.equal(typeof id, 'string');
  assert.deepEqual(rest, { ...writer, sentAt: SENT, title: 'Page', path: '/p/page', blockId: 'b1' });
});

test('a reply with a mention creates an entry for its thread, with the thread in the path', () => {
  const { id, ...rest } = waitingEntryOf({ ...writer, richText: mention, discussionId: THREAD }, page, SENT)!;
  assert.deepEqual(rest, { ...writer, sentAt: SENT, title: 'Page', path: `/p/page?d=${THREAD.replaceAll('-', '')}`, discussionId: THREAD });
});

test('a known thread id replaces the block of a new comment', () => {
  const { id, ...rest } = waitingEntryOf({ ...writer, richText: mention, blockId: 'b1' }, page, SENT, THREAD)!;
  assert.deepEqual(rest, { ...writer, sentAt: SENT, title: 'Page', path: `/p/page?d=${THREAD.replaceAll('-', '')}`, discussionId: THREAD });
});

test('a reply from a thread box creates an entry for its thread, with the thread in the path', () => {
  const { id, ...rest } = waitingEntryOf({ ...writer, richText: mention, discussionId: THREAD, rootCommentId: ROOT }, page, SENT)!;
  const query = `?d=${THREAD.replaceAll('-', '')}&c=${ROOT.replaceAll('-', '')}`;
  assert.deepEqual(rest, { ...writer, sentAt: SENT, title: 'Page', path: `/p/page${query}`, discussionId: THREAD, rootCommentId: ROOT });
});

// One page discussion holds every thread of the page: a root comment, and the replies that point at it.
const pageDiscussion = (changes = {}) => ({ parent_id: PAGE, nav_parent_id: PAGE, comments: [] as string[], ...changes });
const reply = (id: string, by: string, time: number, root: string): ThreadComment => ({ ...comment(id, by, time), reply_to_id: root });

test('in a page discussion, a comment in another thread does not answer the thread of the user', () => {
  const comments = [comment('r1', OTHER, SENT - MINUTE), reply('c2', ME, SENT, 'r1'), comment('r2', OTHER, SENT + MINUTE)];
  assert.equal(threadState(entry(), pageDiscussion(), comments), STATE.WAITING);
  assert.equal(threadState(entry(), pageDiscussion(), [...comments, reply('c3', OTHER, SENT + 2 * MINUTE, 'r1')]), STATE.ANSWERED);
});

test('in a page discussion, the thread of a new root comment is the root and the replies to it', () => {
  const comments = [comment('r1', OTHER, SENT - MINUTE), comment('r2', ME, SENT), reply('c3', OTHER, SENT + MINUTE, 'r1')];
  assert.equal(threadRootOf(entry(), pageDiscussion(), comments), 'r2');
  assert.equal(threadState(entry(), pageDiscussion(), comments), STATE.WAITING);
  assert.equal(threadState(entry(), pageDiscussion(), [...comments, reply('c4', OTHER, SENT + 2 * MINUTE, 'r2')]), STATE.ANSWERED);
});

test('the root of a thread comes from the entry first, then from the comment that the user sent', () => {
  const comments = [comment('r1', OTHER, SENT - MINUTE), reply('c2', ME, SENT, 'r1')];
  assert.equal(threadRootOf(entry({ rootCommentId: 'r9' }), pageDiscussion(), comments), 'r9');
  assert.equal(threadRootOf(entry(), pageDiscussion(), comments), 'r1');
  assert.equal(threadRootOf(entry(), pageDiscussion(), [comment('r1', OTHER, SENT - MINUTE)]), undefined);
});

test('a discussion without threads is one thread, with the first comment as its root', () => {
  const comments = [comment('c1', OTHER, SENT - MINUTE), comment('c2', ME, SENT)];
  assert.equal(threadRootOf(entry(), { comments: ['c1', 'c2'] }, comments), 'c1');
});

test('a resolved root resolves its thread in a page discussion', () => {
  const comments = [{ ...comment('r1', OTHER, SENT - MINUTE), resolved: true }, reply('c2', ME, SENT, 'r1')];
  assert.equal(threadState(entry(), pageDiscussion(), comments), STATE.RESOLVED);
});

test('a comment with a deletion time does not answer the thread', () => {
  const comments = [comment('c2', ME, SENT), { ...comment('c3', OTHER, SENT + MINUTE), deleted_at: SENT + 2 * MINUTE }];
  assert.equal(threadState(entry(), { comments: ['c2', 'c3'] }, comments), STATE.WAITING);
});

test('without a known root, the thread of the user is the root comment from the send, not an earlier reply of the user', () => {
  const comments = [comment('r1', OTHER, SENT - 5 * MINUTE), reply('c2', ME, SENT - 30_000, 'r1'), comment('r2', ME, SENT)];
  assert.equal(threadRootOf(entry(), pageDiscussion(), comments), 'r2');
});

test('a check keeps a waiting entry with its discussion, its thread root, and the thread in the path', () => {
  const comments = [comment('r1', OTHER, SENT - MINUTE), reply('c2', ME, SENT, 'r1')];
  const query = `?d=${THREAD.replaceAll('-', '')}&c=r1`;
  assert.deepEqual(checkedEntry(entry({ discussionId: undefined, blockId: 'b1' }), THREAD, pageDiscussion(), comments), {
    ...entry({ discussionId: THREAD, blockId: 'b1' }),
    rootCommentId: 'r1',
    path: `/p/page${query}`,
  });
});

test('a check of a discussion without threads keeps the first comment as the root, and leaves it out of the path', () => {
  const comments = [comment('c1', OTHER, SENT - MINUTE), comment('c2', ME, SENT)];
  const checked = checkedEntry(entry(), THREAD, { comments: ['c1', 'c2'] }, comments)!;
  assert.equal(checked.rootCommentId, 'c1');
  assert.equal(checked.path, `/p/page?d=${THREAD.replaceAll('-', '')}`);
});

test('a check drops an answered entry and an entry without its discussion', () => {
  const comments = [comment('c2', ME, SENT), comment('c3', OTHER, SENT + MINUTE)];
  assert.equal(checkedEntry(entry(), THREAD, { comments: ['c2', 'c3'] }, comments), undefined);
  assert.equal(checkedEntry(entry(), THREAD, undefined, []), undefined);
});
