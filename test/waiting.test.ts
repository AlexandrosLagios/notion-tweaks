import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE,
  WAIT_MS,
  EXPIRE_MS,
  mentionsOthers,
  threadState,
  newThreadOf,
  isDue,
  addWaiting,
  isExpired,
  mergeChecked,
  pathWithThread,
} from '../src/waiting.ts';
import type { WaitingEntry, ThreadComment } from '../src/waiting.ts';

const ME = 'a1b00000-0000-4000-8000-000000000001';
const OTHER = 'a1b00000-0000-4000-8000-000000000002';
const THREAD = 'd1a00000-0000-4000-8000-000000000001';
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
  assert.equal(threadState(entry(), { comments: ['c1', 'c2'] }, comments, SENT + WAIT_MS), STATE.WAITING);
});

test('a comment of another user after the comment of the user answers the thread', () => {
  const comments = [comment('c2', ME, SENT), comment('c3', OTHER, SENT + MINUTE)];
  assert.equal(threadState(entry(), { comments: ['c2', 'c3'] }, comments, SENT + WAIT_MS), STATE.ANSWERED);
});

test('a resolved thread, a missing thread, and an old entry leave the list', () => {
  const comments = [comment('c2', ME, SENT)];
  assert.equal(threadState(entry(), { resolved: true, comments: ['c2'] }, comments, SENT), STATE.RESOLVED);
  assert.equal(threadState(entry(), undefined, [], SENT), STATE.GONE);
  assert.equal(threadState(entry(), { alive: false }, comments, SENT), STATE.GONE);
  assert.equal(threadState(entry(), { comments: ['c2'] }, comments, SENT + EXPIRE_MS + 1), STATE.EXPIRED);
});

test('a thread without a comment of the user from the send time was not sent', () => {
  const comments = [comment('c1', ME, SENT - 10 * MINUTE)];
  assert.equal(threadState(entry(), { comments: ['c1'] }, comments, SENT + MINUTE), STATE.NOT_SENT);
});

test('a deleted comment of another user does not answer the thread', () => {
  const comments = [comment('c2', ME, SENT), { ...comment('c3', OTHER, SENT + MINUTE), alive: false }];
  assert.equal(threadState(entry(), { comments: ['c2', 'c3'] }, comments, SENT + WAIT_MS), STATE.WAITING);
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

test('a second send in the same thread replaces the first entry', () => {
  const list = addWaiting([entry({ id: 'w1' })], entry({ id: 'w2', sentAt: SENT + MINUTE }));
  assert.deepEqual(list.map(({ id }) => id), ['w2']);
  assert.equal(addWaiting([entry({ id: 'w1', discussionId: undefined, blockId: 'b1' })], entry({ id: 'w2' })).length, 2);
});

test('the path of an entry opens its thread', () => {
  assert.equal(pathWithThread('/p/page', THREAD), `/p/page?d=${THREAD.replaceAll('-', '')}`);
  assert.equal(pathWithThread('/p/page?d=abc', THREAD), '/p/page?d=abc');
});

test('an entry expires after exactly 30 days, not at 30 days', () => {
  assert.equal(isExpired(entry(), SENT + EXPIRE_MS), false);
  assert.equal(isExpired(entry(), SENT + EXPIRE_MS + 1), true);
});

test('the merge of a check keeps an entry that was added during the check', () => {
  const checked = [entry({ id: 'w1' })];
  const added = entry({ id: 'w2', discussionId: 'd1a00000-0000-4000-8000-000000000002' });
  assert.deepEqual(mergeChecked(checked, checked, [...checked, added]).map(({ id }) => id), ['w1', 'w2']);
});

test('the merge of a check drops an entry that the user stopped during the check', () => {
  const checked = [entry({ id: 'w1' })];
  assert.deepEqual(mergeChecked(checked, checked, []), []);
});

test('the merge of a check drops an entry that the check removed, and keeps the changes of the check', () => {
  const checked = [entry({ id: 'w1' }), entry({ id: 'w2', discussionId: 'd1a00000-0000-4000-8000-000000000002' })];
  const updated = { ...checked[0], path: '/p/page?d=abc' };
  assert.deepEqual(mergeChecked(checked, [updated], checked), [updated]);
});

test('the merge of a check collapses two entries of the same thread to the later one', () => {
  const checked = [entry({ id: 'w1' })];
  const later = entry({ id: 'w2', sentAt: SENT + MINUTE });
  assert.deepEqual(mergeChecked(checked, checked, [...checked, later]).map(({ id }) => id), ['w2']);
});
