import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rowsToSave,
  ACTION_NEEDED_GROUP,
  parseRules,
  resolveDatabaseId,
  groupNotifications,
  moveRow,
  moveTargets,
  databaseMoveTargets,
  setRule,
  regroup,
  keepRows,
  markArchived,
  samePlacement,
  withPlacement,
  unreadMessages,
  withUnreadIds,
  setSort,
  allRows,
} from '../src/grouping.ts';
import type { Group, RecordMap, Row } from '../src/grouping.ts';
import log from './fixtures/notification-log.json' with { type: 'json' };

const B1 = 'b1000000-0000-4000-8000-000000000001';
const B2 = 'b2000000-0000-4000-8000-000000000002';
const B4 = 'b4000000-0000-4000-8000-000000000004';
const B7 = 'b7000000-0000-4000-8000-000000000007';
const FIX_LOGIN_PAGE = 'a1000000-0000-4000-8000-000000000001';
const Q1_NOTES_PAGE = 'a4000000-0000-4000-8000-000000000004';
const TEAM_WIKI_PAGE = 'a6000000-0000-4000-8000-000000000006';

const TASKS_ONE = '11111111111141118111111111111111';
const TASKS_TWO = '22222222222242228222222222222222';
const ROADMAP = '44444444444444448444444444444444';

const RULES_TEXT = [
  `https://app.notion.com/p/acme/Tasks-${TASKS_ONE}?v=99999999999949998999999999999999 = Engineering`,
  '22222222-2222-4222-8222-222222222222 = Engineering',
  '',
  `https://app.notion.com/p/acme/Roadmap-${ROADMAP} = Planning`,
].join('\n');

const TASKS_DATABASE = { databaseId: TASKS_ONE, collectionId: '111111111111411181111111111111c1', databaseName: 'Tasks' };

const notification = (id: string) => (log.recordMap as RecordMap).notification[id].value.value;
const groupsFor = (rulesText: string, movedRows: Record<string, Row> = {}) => groupNotifications(log, parseRules(rulesText), movedRows);
const groupNames = (groups: Group[]) => groups.map((group) => group.name);
const fixLoginRow = () => groupsFor(RULES_TEXT)[0].items[0];
const planningRow = () => groupsFor(RULES_TEXT)[1].items[0];
const flagged = (row: Row) => ({ [row.pageKey]: row });
const movedTo = (row: Row, group: string) => ({ [row.pageKey]: { ...row, movedTo: group } });
const itemIds = (group: Group) => group.items.map((item) => item.id.slice(0, 2));

test('parseRules takes the database id from the URL path, not the view id in the query', () => {
  assert.equal(parseRules(RULES_TEXT)[0].databaseId, TASKS_ONE);
});

test('parseRules accepts a dashed id and keeps the line order', () => {
  assert.deepEqual(parseRules(RULES_TEXT), [
    { databaseId: TASKS_ONE, group: 'Engineering' },
    { databaseId: TASKS_TWO, group: 'Engineering' },
    { databaseId: ROADMAP, group: 'Planning' },
  ]);
});

test('parseRules keeps the first rule when a database repeats', () => {
  assert.deepEqual(parseRules(`${ROADMAP} = First\n${ROADMAP} = Second`), [
    { databaseId: ROADMAP, group: 'First' },
  ]);
});

test('parseRules skips a line without "=", without a database id, or without a group name', () => {
  assert.deepEqual(parseRules(`${ROADMAP} Planning\nRoadmap = Planning\n${ROADMAP} = \n${TASKS_TWO} = Kept`), [
    { databaseId: TASKS_TWO, group: 'Kept' },
  ]);
});

test('resolveDatabaseId finds the database of a page in a database', () => {
  assert.deepEqual(resolveDatabaseId(log.recordMap, notification('b1000000-0000-4000-8000-000000000001')), {
    databaseId: TASKS_ONE,
    collectionId: '111111111111411181111111111111c1',
    databaseName: 'Tasks',
  });
});

test('resolveDatabaseId walks up from a sub-page to its database', () => {
  const database = resolveDatabaseId(log.recordMap, notification('b4000000-0000-4000-8000-000000000004'))!;
  assert.equal(database.databaseId, ROADMAP);
});

test('resolveDatabaseId returns null for a page outside a database', () => {
  assert.equal(resolveDatabaseId(log.recordMap, notification('b5000000-0000-4000-8000-000000000005')), null);
});

test('resolveDatabaseId returns null when the page record is missing', () => {
  assert.equal(resolveDatabaseId(log.recordMap, notification('b6000000-0000-4000-8000-000000000006')), null);
});

test('resolveDatabaseId returns null when the parent chain loops', () => {
  assert.equal(resolveDatabaseId(log.recordMap, notification('b8000000-0000-4000-8000-000000000008')), null);
});

test('groupNotifications puts the rule groups first, the other databases next, and Other last', () => {
  assert.deepEqual(groupsFor(RULES_TEXT).map((group) => group.name), ['Engineering', 'Planning', 'Tasks', 'Other']);
});

test('groupNotifications merges databases that share a group name', () => {
  assert.deepEqual(itemIds(groupsFor(RULES_TEXT)[0]), ['b7', 'b2']);
});

test('groupNotifications groups a database without a rule under the database name', () => {
  assert.deepEqual(itemIds(groupsFor(RULES_TEXT)[2]), ['b3']);
});

test('groupNotifications without rules merges databases that share a name', () => {
  assert.deepEqual(itemIds(groupsFor('')[0]), ['b7', 'b3', 'b2']);
});

test('groupNotifications orders the database groups by their newest notification', () => {
  assert.deepEqual(groupsFor('').map((group) => group.name), ['Tasks', 'Roadmap', 'Other']);
});

test('groupNotifications keeps only pages outside a database in Other', () => {
  assert.deepEqual(itemIds(groupsFor(RULES_TEXT)[3]), ['b8', 'b6', 'b5']);
});

test('groupNotifications sorts each group from newest to oldest', () => {
  assert.deepEqual(itemIds(groupsFor('')[0]), ['b7', 'b3', 'b2']);
});

test('groupNotifications counts the unread notifications of each group', () => {
  assert.deepEqual(groupsFor(RULES_TEXT).map((group) => group.unread), [1, 1, 0, 1]);
});

test('groupNotifications matches a rule on the collection id', () => {
  const groups = groupsFor('33333333-3333-4333-8333-3333333333c3 = Docs');
  assert.deepEqual(itemIds(groups[0]), ['b3']);
});

test('groupNotifications leaves out a group without notifications', () => {
  const groups = groupsFor(`55555555555555558555555555555555 = Empty\n${ROADMAP} = Planning`);
  assert.deepEqual(groups.map((group) => group.name), ['Planning', 'Tasks', 'Other']);
});

test('groupNotifications describes each row for the panel', () => {
  assert.deepEqual(groupsFor(RULES_TEXT)[0].items[0], {
    id: B7,
    pageKey: 'a1000000-0000-4000-8000-000000000001',
    homeGroup: 'Engineering',
    ids: [B7, B1],
    unreadIds: [B1],
    unreadComments: { [B1]: 1 },
    path: '/p/a1000000000040008000000000000001?d=d1a00000000040008000000000000001',
    discussionId: 'd1a00000-0000-4000-8000-000000000001',
    title: 'Fix login',
    verbs: ['updated', 'mentioned you'],
    actors: ['Status Sync', 'Maria Doe'],
    preview: 'Please check',
    endTime: 7000,
    database: TASKS_DATABASE,
    place: 1,
  });
});

test('groupNotifications shows the newest comment and names the mentions in it', () => {
  assert.equal(groupsFor(RULES_TEXT)[1].items[0].preview, 'Looks good @Maria Doe see Plan sprint');
});

test('groupNotifications reads a comment from the comment table and skips a deleted comment', () => {
  const sprint = groupsFor(RULES_TEXT)[0].items.find((item) => item.id === B2)!;
  assert.equal(sprint.preview, 'From the comment table');
});

test('groupNotifications has no preview for a row without a comment', () => {
  assert.equal(groupsFor(RULES_TEXT)[2].items[0].preview, null);
});

test('groupNotifications links to the discussion of the newest child notification, at the block that holds it', () => {
  assert.equal(
    groupsFor(RULES_TEXT)[1].items[0].path,
    '/p/a4000000000040008000000000000004?d=d4b00000000040008000000000000042#a4b00000000040008000000000000042',
  );
});

test('groupNotifications links to the block that mentions you, even when an older notification is a comment', () => {
  const value = (fields: object) => ({ value: { value: fields } });
  const page = 'a9000000-0000-4000-8000-000000000009';
  const [group] = groupNotifications(
    {
      notificationIds: ['m1', 'm2'],
      recordMap: {
        notification: {
          m1: value({ id: 'm1', navigable_block_id: page, activity_id: 'c1', read: true, end_time: '2', type: 'user-mentioned' }),
          m2: value({ id: 'm2', navigable_block_id: page, activity_id: 'c2', read: true, end_time: '1', type: 'commented' }),
        },
        activity: {
          c1: value({ id: 'c1', type: 'user-mentioned', mentioned_block_id: 'a9b00000-0000-4000-8000-000000000009' }),
          c2: value({ id: 'c2', type: 'commented', discussion_id: 'd9000000-0000-4000-8000-000000000009' }),
        },
      },
    },
    [],
    {},
  );
  assert.equal(group.items[0].path, '/p/a9000000000040008000000000000009#a9b00000000040008000000000000009');
  assert.equal(group.items[0].discussionId, 'd9000000-0000-4000-8000-000000000009');
});

test('groupNotifications links to the newest comment of the activity, in its discussion', () => {
  const sprint = groupsFor(RULES_TEXT)[0].items.find((item) => item.id === B2)!;
  assert.equal(sprint.path, '/p/a2000000000040008000000000000002?d=d2a00000000040008000000000000002&c=c0200000000040008000000000000002');
  assert.equal(sprint.rootCommentId, undefined);
});

const THREAD_PAGE = 'a9000000-0000-4000-8000-000000000009';
const PAGE_DISCUSSION = 'd9000000-0000-4000-8000-000000000009';
const ROOT = 'c9000000-0000-4000-8000-000000000001';
const REPLY = 'c9000000-0000-4000-8000-000000000002';
const OLDER = 'c9000000-0000-4000-8000-000000000003';
const compact = (id: string) => id.replaceAll('-', '');

// One page discussion holds every thread of the page. A reply points at the root comment of its thread.
function pageThreadRow(edits: object[]) {
  const value = (fields: object) => ({ value: { value: fields } });
  const [group] = groupNotifications(
    {
      notificationIds: ['n1'],
      recordMap: {
        notification: { n1: value({ id: 'n1', navigable_block_id: THREAD_PAGE, activity_id: 'a1', read: false, end_time: '1', type: 'commented' }) },
        activity: { a1: value({ id: 'a1', type: 'commented', discussion_id: PAGE_DISCUSSION, edits }) },
        discussion: { [PAGE_DISCUSSION]: value({ id: PAGE_DISCUSSION, parent_id: THREAD_PAGE, nav_parent_id: THREAD_PAGE, parent_table: 'block' }) },
        comment: {
          [ROOT]: value({ id: ROOT, alive: true, text: [['Root']] }),
          [REPLY]: value({ id: REPLY, alive: true, reply_to_id: ROOT, reply_to_table: 'comment', text: [['Reply']] }),
          [OLDER]: value({ id: OLDER, alive: true, text: [['Older']] }),
        },
      },
    },
    [],
    {},
  );
  return group.items[0];
}
const created = (commentId: string, timestamp: number) => ({ type: 'comment-created', timestamp, comment_id: commentId });

test('groupNotifications links a thread reply to its comment, and keeps the root of its thread for Reply', () => {
  const row = pageThreadRow([created(ROOT, 1), created(REPLY, 2)]);
  assert.equal(row.path, `/p/${compact(THREAD_PAGE)}?d=${compact(PAGE_DISCUSSION)}&c=${compact(REPLY)}`);
  assert.equal(row.rootCommentId, ROOT);
});

test('groupNotifications keeps a new root comment of a page discussion as the root of its own thread', () => {
  assert.equal(pageThreadRow([created(ROOT, 1)]).rootCommentId, ROOT);
});

test('groupNotifications reads the thread of a reply from the comment data when the comment record is missing', () => {
  const missing = 'c9000000-0000-4000-8000-000000000009';
  const edit = { ...created(missing, 2), comment_data: { alive: true, reply_to_id: ROOT, text: [['Reply']] } };
  assert.equal(pageThreadRow([created(ROOT, 1), edit]).rootCommentId, ROOT);
  assert.equal(pageThreadRow([created(ROOT, 1), created(missing, 2)]).rootCommentId, undefined);
});

test('groupNotifications links to the newest comment that still exists, not to a deleted one', () => {
  const row = pageThreadRow([created(REPLY, 1), { type: 'comment-deleted', timestamp: 2, comment_id: OLDER }]);
  assert.equal(row.path, `/p/${compact(THREAD_PAGE)}?d=${compact(PAGE_DISCUSSION)}&c=${compact(REPLY)}`);
});

test('groupNotifications skips a comment that Notion deleted with a deletion time', () => {
  const row = pageThreadRow([created(OLDER, 1), { type: 'comment-deleted', timestamp: 2, comment_data: { alive: true, deleted_at: 2, text: [['Gone']] } }]);
  assert.equal(row.preview, 'Older');
});

test('groupNotifications links to the page when the row has no discussion', () => {
  assert.equal(groupsFor(RULES_TEXT)[2].items[0].path, '/p/a3000000000040008000000000000003');
});

test('groupNotifications keeps the discussion id of a row for a reply', () => {
  assert.equal(groupsFor(RULES_TEXT)[1].items[0].discussionId, 'd4b00000-0000-4000-8000-000000000042');
  assert.equal(groupsFor(RULES_TEXT)[2].items[0].discussionId, null);
});

test('groupNotifications names each person once across the children of a grouped notification', () => {
  assert.deepEqual(groupsFor(RULES_TEXT)[1].items[0].actors, ['Nikos Roe', 'Maria Doe']);
});

test('groupNotifications leaves the actors empty when the notification has no activity', () => {
  const sprint = groupsFor(RULES_TEXT)[0].items.find((item) => item.id.startsWith('b2'))!;
  assert.deepEqual(sprint.actors, []);
});

test('markArchived keeps the row in place, flags it, and recounts the group', () => {
  const [group] = markArchived(groupsFor(RULES_TEXT), new Set([B7, B1]));
  assert.deepEqual(itemIds(group), ['b7', 'b2']);
  assert.deepEqual(group.items.map((item) => item.archived), [true, false]);
  assert.equal(group.unread, 0);
  assert.equal(group.activeCount, 1);
});

test('markArchived restores a row when its ids leave the set', () => {
  const [group] = markArchived(markArchived(groupsFor(RULES_TEXT), new Set([B7, B1])), new Set());
  assert.deepEqual([group.items[0].archived, group.unread, group.activeCount], [false, 1, 2]);
});

test('markArchived keeps a group whose rows are all archived', () => {
  const groups = markArchived(groupsFor(RULES_TEXT), new Set([B4]));
  assert.deepEqual(groups.map((group) => group.name), ['Engineering', 'Planning', 'Tasks', 'Other']);
  assert.equal(groups[1].activeCount, 0);
});

test('groupNotifications puts a flagged page in Action needed, before every other group', () => {
  const groups = groupsFor(RULES_TEXT, flagged(fixLoginRow()));
  assert.deepEqual(groupNames(groups), [ACTION_NEEDED_GROUP, 'Engineering', 'Planning', 'Tasks', 'Other']);
  assert.deepEqual(itemIds(groups[0]), ['b7']);
  assert.deepEqual(itemIds(groups[1]), ['b2']);
});

test('groupNotifications keeps a flagged row that the response does not hold', () => {
  const stored = fixLoginRow();
  const [section] = groupNotifications({ notificationIds: [], recordMap: {} }, [], flagged(stored));
  assert.equal(section.name, ACTION_NEEDED_GROUP);
  assert.deepEqual(section.items, [{ ...stored, movedTo: ACTION_NEEDED_GROUP, place: 0 }]);
});

test('groupNotifications updates a flagged row and keeps the notifications that the response does not hold', () => {
  const older = 'older-notification';
  const stored = { ...fixLoginRow(), title: 'Old title', ids: [older], unreadIds: [older] };
  const [row] = groupsFor(RULES_TEXT, flagged(stored))[0].items;
  assert.equal(row.title, 'Fix login');
  assert.deepEqual(row.ids, [B7, B1, older]);
  assert.deepEqual(row.unreadIds, [B1, older]);
});

test('groupNotifications records Action needed on a flagged row saved without a group', () => {
  const [row] = groupsFor(RULES_TEXT, flagged(fixLoginRow()))[0].items;
  assert.equal(row.movedTo, ACTION_NEEDED_GROUP);
});

test('groupNotifications keeps the usual group of a flagged row', () => {
  const [row] = groupsFor(RULES_TEXT, flagged(fixLoginRow()))[0].items;
  assert.equal(row.homeGroup, 'Engineering');
});

test('moveRow moves a row to Action needed and recounts both groups', () => {
  const groups = moveRow(groupsFor(RULES_TEXT), FIX_LOGIN_PAGE, ACTION_NEEDED_GROUP, parseRules(RULES_TEXT));
  assert.deepEqual(groupNames(groups), [ACTION_NEEDED_GROUP, 'Engineering', 'Planning', 'Tasks', 'Other']);
  assert.deepEqual([groups[0].unread, groups[1].unread], [1, 0]);
});

test('moveRow drops a group that becomes empty', () => {
  const groups = moveRow(groupsFor(RULES_TEXT), Q1_NOTES_PAGE, ACTION_NEEDED_GROUP, parseRules(RULES_TEXT));
  assert.deepEqual(groupNames(groups), [ACTION_NEEDED_GROUP, 'Engineering', 'Tasks', 'Other']);
});

test('moveRow returns a row to its usual group in rule order and date order', () => {
  const rules = parseRules(RULES_TEXT);
  const original = groupsFor(RULES_TEXT);
  const moved = moveRow(original, FIX_LOGIN_PAGE, ACTION_NEEDED_GROUP, rules);
  const returned = moveRow(moved, FIX_LOGIN_PAGE, 'Engineering', rules);
  assert.deepEqual(groupNames(returned), groupNames(original));
  assert.deepEqual(itemIds(returned[0]), ['b7', 'b2']);
});

test('moveRow to the current group keeps one copy of the row', () => {
  const groups = moveRow(groupsFor(RULES_TEXT), FIX_LOGIN_PAGE, 'Engineering', parseRules(RULES_TEXT));
  assert.deepEqual(itemIds(groups[0]), ['b7', 'b2']);
});

test('groupNotifications puts a moved page in its custom group, after Action needed and before the rule groups', () => {
  const groups = groupsFor(RULES_TEXT, { ...flagged(fixLoginRow()), ...movedTo(planningRow(), 'Waiting') });
  assert.deepEqual(groupNames(groups), [ACTION_NEEDED_GROUP, 'Waiting', 'Engineering', 'Tasks', 'Other']);
  assert.deepEqual(itemIds(groups[1]), ['b4']);
});

test('groupNotifications sorts the custom groups by name', () => {
  const groups = groupsFor(RULES_TEXT, { ...movedTo(fixLoginRow(), 'Zeta'), ...movedTo(planningRow(), 'Alpha') });
  assert.deepEqual(groupNames(groups), ['Alpha', 'Zeta', 'Engineering', 'Tasks', 'Other']);
});

test('groupNotifications keeps a moved row that the response does not hold', () => {
  const [section] = groupNotifications({ notificationIds: [], recordMap: {} }, [], movedTo(fixLoginRow(), 'Waiting'));
  assert.equal(section.name, 'Waiting');
});

test('groupNotifications keeps a moved row in its custom group when Notion returns the row with a new comment', () => {
  const stored = { ...fixLoginRow(), title: 'Old title', movedTo: 'Waiting' };
  const [group] = groupsFor(RULES_TEXT, { [stored.pageKey]: stored });
  assert.equal(group.name, 'Waiting');
  assert.equal(group.items[0].title, 'Fix login');
  assert.equal(group.items[0].movedTo, 'Waiting');
});

test('moveRow moves a row to a new custom group and records the group on the row', () => {
  const groups = moveRow(groupsFor(RULES_TEXT), FIX_LOGIN_PAGE, 'Waiting', parseRules(RULES_TEXT));
  assert.deepEqual(groupNames(groups), ['Waiting', 'Engineering', 'Planning', 'Tasks', 'Other']);
  assert.equal(groups[0].items[0].movedTo, 'Waiting');
});

test('moveRow to the usual group clears the custom group from the row', () => {
  const rules = parseRules(RULES_TEXT);
  const groups = moveRow(moveRow(groupsFor(RULES_TEXT), FIX_LOGIN_PAGE, 'Waiting', rules), FIX_LOGIN_PAGE, 'Engineering', rules);
  assert.deepEqual(groupNames(groups), ['Engineering', 'Planning', 'Tasks', 'Other']);
  assert.equal('movedTo' in groups[0].items[0], false);
});

test('moveRow drops a custom group when the last row leaves', () => {
  const rules = parseRules(RULES_TEXT);
  const groups = moveRow(moveRow(groupsFor(RULES_TEXT), FIX_LOGIN_PAGE, 'Waiting', rules), FIX_LOGIN_PAGE, 'Review', rules);
  assert.deepEqual(groupNames(groups), ['Review', 'Engineering', 'Planning', 'Tasks', 'Other']);
});

test('moveRow keeps the place of a rule group that receives a moved row', () => {
  const rules = parseRules(RULES_TEXT);
  const groups = moveRow(groupsFor(RULES_TEXT), TEAM_WIKI_PAGE, 'Planning', rules);
  assert.deepEqual(groupNames(groups), ['Engineering', 'Planning', 'Tasks', 'Other']);
});

test('moveRow keeps the place of a database group that receives a moved row', () => {
  const groups = moveRow(groupsFor(''), TEAM_WIKI_PAGE, 'Roadmap', []);
  assert.deepEqual(groupNames(groups), ['Tasks', 'Roadmap', 'Other']);
});

test('moveTargets leaves out a database group that received a moved row', () => {
  const groups = moveRow(groupsFor(''), TEAM_WIKI_PAGE, 'Roadmap', []);
  const tasksRow = groups.find((group) => group.name === 'Tasks')!.items[0];
  assert.deepEqual(moveTargets(groups, tasksRow, 'Tasks'), []);
});

test('moveRow leaves the groups unchanged when a reload has removed the page', () => {
  const original = groupsFor(RULES_TEXT);
  assert.deepEqual(moveRow(original, 'removed-page', 'Waiting', parseRules(RULES_TEXT)), original);
});

test('moveTargets lists the custom groups without Action needed', () => {
  const groups = groupsFor(RULES_TEXT, { ...movedTo(fixLoginRow(), 'Waiting'), ...flagged(planningRow()) });
  const tasksRow = groups.find((group) => group.name === 'Tasks')!.items[0];
  assert.deepEqual(moveTargets(groups, tasksRow, 'Tasks'), ['Waiting']);
});

test('moveTargets offers the usual group for a row in a custom group, and leaves out the current group', () => {
  const groups = groupsFor(RULES_TEXT, { ...movedTo(fixLoginRow(), 'Waiting'), ...movedTo(planningRow(), 'Review') });
  const waitingRow = groups.find((group) => group.name === 'Waiting')!.items[0];
  assert.deepEqual(moveTargets(groups, waitingRow, 'Waiting'), ['Review', 'Engineering']);
});

test('withUnreadIds clears the unread notifications of one row and recounts only its group', () => {
  const groups = withUnreadIds(groupsFor(RULES_TEXT), B7, []);
  assert.deepEqual(groups[0].items[0].unreadIds, []);
  assert.deepEqual(groups.map((group) => group.unread), [0, 1, 0, 1]);
});

test('withUnreadIds restores the unread notifications of a row', () => {
  const groups = withUnreadIds(withUnreadIds(groupsFor(RULES_TEXT), B7, []), B7, [B1]);
  assert.deepEqual(groups.map((group) => group.unread), [1, 1, 0, 1]);
});

test('groupNotifications gives each notification without a page its own row in Other', () => {
  const entry = (id: string) => ({ value: { value: { id, read: true, end_time: '1', type: 'space-update' } } });
  const [other] = groupNotifications(
    { notificationIds: ['x1', 'x2'], recordMap: { notification: { x1: entry('x1'), x2: entry('x2') } } },
    [],
    {},
  );
  assert.equal(other.name, 'Other');
  assert.deepEqual(other.items.map((item) => [item.id, item.path]), [['x1', '/'], ['x2', '/']]);
});

test('groupNotifications joins the rich-text parts of a title', () => {
  assert.equal(groupsFor(RULES_TEXT)[1].items[0].title, 'Q1 notes');
});

test('groupNotifications shows Untitled when the page record is missing', () => {
  const missing = groupsFor(RULES_TEXT)[3].items.find((item) => item.id.startsWith('b6'))!;
  assert.equal(missing.title, 'Untitled');
});

test('groupNotifications gives a row outside a database no database', () => {
  const other = groupsFor('').find((group) => group.name === 'Other')!;
  assert.equal(other.items.find((item) => item.pageKey === TEAM_WIKI_PAGE)!.database, null);
});

test('setRule adds a rule for a database without one', () => {
  assert.equal(setRule('', TASKS_DATABASE, 'Engineering'), `${TASKS_ONE} = Engineering`);
});

test('setRule replaces the rule of the database in place and keeps the other rules', () => {
  assert.deepEqual(parseRules(setRule(RULES_TEXT, TASKS_DATABASE, 'Backend')), [
    { databaseId: TASKS_ONE, group: 'Backend' },
    { databaseId: TASKS_TWO, group: 'Engineering' },
    { databaseId: ROADMAP, group: 'Planning' },
  ]);
});

test('setRule replaces a rule that names the collection id', () => {
  assert.equal(setRule(`${TASKS_DATABASE.collectionId} = Old`, TASKS_DATABASE, 'New'), `${TASKS_ONE} = New`);
});

test('setRule removes the rule when the group is the database name', () => {
  const rules = parseRules(setRule(RULES_TEXT, TASKS_DATABASE, 'Tasks'));
  assert.deepEqual(rules.map((rule) => rule.databaseId), [TASKS_TWO, ROADMAP]);
});

test('parseRules keeps an equals sign in a group name that the panel wrote', () => {
  assert.deepEqual(parseRules(setRule('', TASKS_DATABASE, 'a = b')), [{ databaseId: TASKS_ONE, group: 'a = b' }]);
});

test('databaseMoveTargets offers the other groups and the database name', () => {
  assert.deepEqual(databaseMoveTargets(groupsFor(RULES_TEXT), fixLoginRow()), ['Planning', 'Tasks']);
});

test('databaseMoveTargets leaves out Action needed', () => {
  const groups = moveRow(groupsFor(RULES_TEXT), Q1_NOTES_PAGE, ACTION_NEEDED_GROUP, parseRules(RULES_TEXT));
  assert.deepEqual(databaseMoveTargets(groups, fixLoginRow()), ['Tasks']);
});

test('regroup applies a new rule to the shown rows and keeps a moved row where it is', () => {
  const rulesText = `${TASKS_ONE} = Roadmap`;
  const q1Notes = groupsFor('').flatMap((group) => group.items).find((item) => item.pageKey === Q1_NOTES_PAGE)!;
  const shown = moveRow(groupsFor(''), Q1_NOTES_PAGE, ACTION_NEEDED_GROUP, []);
  const placement = (groups: Group[]) => groups.map((group) => [group.name, group.items.map((item) => `${item.title}:${item.homeGroup}`)]);
  assert.deepEqual(
    placement(regroup(shown, parseRules(rulesText))),
    placement(groupsFor(rulesText, movedTo(q1Notes, ACTION_NEEDED_GROUP))),
  );
});

test('keepRows puts an archived row back in its group, and keeps the row that the new list holds', () => {
  const rules = parseRules(RULES_TEXT);
  const archived = { ...fixLoginRow(), archived: true };
  const withoutRow = groupsFor(RULES_TEXT).map((group) => ({ ...group, items: group.items.filter((item) => item.pageKey !== FIX_LOGIN_PAGE) }));
  const kept = keepRows(withoutRow, [archived], rules);
  assert.deepEqual(groupNames(kept), groupNames(groupsFor(RULES_TEXT)));
  assert.ok(kept[0].items.some((item) => item.pageKey === FIX_LOGIN_PAGE && item.archived));
  assert.deepEqual(keepRows(groupsFor(RULES_TEXT), [archived], rules), groupsFor(RULES_TEXT));
});

test('the sort setting orders the rows of a group, and newest first is the default', () => {
  const row = (id: string, endTime: number, actor: string, unread: boolean) =>
    ({ id, pageKey: id, homeGroup: 'G', ids: [id], unreadIds: unread ? [id] : [], actors: [actor], endTime }) as unknown as Row;
  const groups: Group[] = [
    { name: 'G', unread: 1, activeCount: 3, items: [row('b', 2, 'Zoe', false), row('a', 1, 'Maya', true), row('c', 3, 'Ann', false)] },
  ];
  const order = (sort?: 'newest' | 'oldest' | 'unread' | 'person') => {
    setSort(sort);
    return regroup(groups, [])[0].items.map((item) => item.id).join('');
  };
  try {
    assert.equal(order(), 'cba');
    assert.equal(order('oldest'), 'abc');
    assert.equal(order('unread'), 'acb');
    assert.equal(order('person'), 'cab');
  } finally {
    setSort('newest');
  }
});

test('by person orders the rows of a group, and the database groups stay newest first', () => {
  const row = (id: string, endTime: number, actor: string) =>
    ({ id, pageKey: id, homeGroup: id.toUpperCase(), ids: [id], unreadIds: [], actors: [actor], endTime }) as unknown as Row;
  const groups: Group[] = [
    { name: 'A', unread: 0, activeCount: 1, items: [row('a', 1, 'Ann')] },
    { name: 'Z', unread: 0, activeCount: 1, items: [row('z', 2, 'Zoe')] },
  ];
  try {
    setSort('person');
    assert.deepEqual(regroup(groups, []).map((group) => group.name), ['Z', 'A']);
  } finally {
    setSort('newest');
  }
});

test('allRows lists the rows of every group in the chosen order, each with its group', () => {
  const at = (id: string, endTime: number, unread = false) =>
    ({ id, pageKey: id, homeGroup: id[0].toUpperCase(), ids: [id], endTime, unreadIds: unread ? [id] : [], actors: [] }) as unknown as Row;
  const groups: Group[] = [
    { name: 'A', unread: 0, activeCount: 2, items: [at('a1', 3), at('a2', 1, true)] },
    { name: 'B', unread: 1, activeCount: 1, items: [at('b1', 2, true)] },
  ];
  const ids = (list: Group[]) => allRows(list).map(({ item }) => item.id);
  try {
    assert.deepEqual(allRows(regroup(groups, [])).map(({ item, groupName }) => `${item.id}:${groupName}`), ['a1:A', 'b1:B', 'a2:A']);
    setSort('oldest');
    assert.deepEqual(ids(regroup(groups, [])), ['a2', 'b1', 'a1']);
    // Under "Unread first", a row that opens turns read, and stays in its place until the list is grouped again.
    setSort('unread');
    const unreadFirst = regroup(groups, []);
    assert.deepEqual(ids(unreadFirst), ['b1', 'a2', 'a1']);
    const afterOpen = withUnreadIds(unreadFirst, 'b1', []);
    assert.deepEqual(ids(afterOpen), ['b1', 'a2', 'a1']);
    assert.deepEqual(ids(regroup(afterOpen, [])), ['a2', 'a1', 'b1']);
  } finally {
    setSort(undefined);
  }
});

test('a reaction on the page does not hide the newest comment, which the row opens', () => {
  const wrap = (records: Record<string, any>) =>
    Object.fromEntries(Object.entries(records).map(([id, value]) => [id, { value: { value: { id, ...value } } }]));
  const page = 'p1';
  const reacted = { type: 'reacted', activity_id: 'a1', navigable_block_id: page, end_time: 20, read: true };
  const grouped = { type: 'grouped-commented', child_notification_ids: ['n3'], navigable_block_id: page, end_time: 10, read: true };
  const commented = { type: 'commented', activity_id: 'a2', navigable_block_id: page, end_time: 10, read: true };
  const reactionLog = {
    notificationIds: ['n1', 'n2'],
    recordMap: {
      notification: wrap({ n1: reacted, n2: grouped, n3: commented }),
      activity: wrap({
        a1: { discussion_id: 'd1', edits: [{ type: 'reaction-created', discussion_id: 'd1', reaction_id: 'r1' }] },
        a2: { discussion_id: 'd1', edits: [{ type: 'comment-created', comment_id: 'c1', timestamp: 10, comment_data: { parent_id: 'd1', text: [['Looks good']] } }] },
      }),
      discussion: wrap({ d1: { parent_id: page } }),
      block: wrap({ [page]: { properties: { title: [['Page']] } } }),
      reaction: wrap({ r1: { icon: '👀' } }),
    },
  };
  const [row] = groupNotifications(reactionLog as any, [], {}).flatMap((group) => group.items);
  assert.deepEqual(row.verbs, ['reacted 👀', 'commented']);
  assert.equal(row.discussionId, 'd1');
  assert.equal(row.path, '/p/p1?d=d1&c=c1');
});

test('a connector request, a retired agent model, and a database page get a title instead of Untitled', () => {
  const wrap = (records: Record<string, any>) =>
    Object.fromEntries(Object.entries(records).map(([id, value]) => [id, { value: { value: { id, ...value } } }]));
  const edited = (edit: object) => ({ edits: [{ timestamp: 1, ...edit }] });
  const titled = {
    notificationIds: ['n1', 'n2', 'n3'],
    recordMap: {
      notification: wrap({
        n1: { type: 'access-requested', activity_id: 'a1', end_time: '3' },
        n2: { type: 'model-migration-notification', activity_id: 'a2', end_time: '2' },
        n3: { type: 'meeting-note-filing-destination-changed', activity_id: 'a3', end_time: '1', navigable_block_id: 'b1' },
      }),
      activity: wrap({
        a1: edited({ connector_type: 'google_drive' }),
        a2: edited({ subject: { workflow_name: 'Support agent' } }),
        a3: edited({}),
      }),
      block: wrap({ b1: { type: 'collection_view_page', collection_id: 'c1' } }),
      collection: wrap({ c1: { name: [['Meeting notes']] } }),
    },
  };
  const rows = groupNotifications(titled as any, [], {}).flatMap((group) => group.items);
  assert.deepEqual(
    rows.map((row) => [row.title, row.verbs[0]]).sort(),
    [['Google Drive connector', 'asked to connect'], ['Meeting notes', 'changed where meeting notes go'], ['Support agent', 'model retired']],
  );
});

test('a preview that mentions the reader names the mention, so the panel can mark it', () => {
  const wrap = (records: Record<string, any>) =>
    Object.fromEntries(Object.entries(records).map(([id, value]) => [id, { value: { value: { id, ...value } } }]));
  const text = [['Can you check, '], ['‣', [['u', 'me']]], ['?']];
  const mentioned = {
    notificationIds: ['n1'],
    recordMap: {
      notification: wrap({ n1: { type: 'user-mentioned', user_id: 'me', activity_id: 'a1', end_time: '1', navigable_block_id: 'p1' } }),
      activity: wrap({ a1: { discussion_id: 'd1', edits: [{ type: 'comment-created', comment_id: 'c1', timestamp: 1, comment_data: { parent_id: 'd1', text } }] } }),
      discussion: wrap({ d1: { parent_id: 'p1' } }),
      notion_user: wrap({ me: { name: 'Chris' } }),
      block: wrap({ p1: { properties: { title: [['Page']] } } }),
    },
  };
  const [row] = groupNotifications(mentioned as any, [], {}).flatMap((group) => group.items);
  assert.equal(row.preview, 'Can you check, @Chris?');
  assert.equal(row.mention, '@Chris');
});

test('a save keeps a row that another window flagged, and drops a row that this panel unflagged or archived', () => {
  const rowOf = (pageKey: string, extra: Partial<Row> = {}) => ({ id: pageKey, pageKey, ids: [pageKey], unreadIds: [], ...extra }) as Row;
  const saved = {
    elsewhere: rowOf('elsewhere', { movedTo: 'Action needed', spaceId: 's1' }),
    unflagged: rowOf('unflagged', { movedTo: 'Action needed', spaceId: 's1' }),
    archived: rowOf('archived', { movedTo: 'Action needed', spaceId: 's1' }),
  };
  const shown = [rowOf('unflagged'), rowOf('archived', { movedTo: 'Action needed', archived: true }), rowOf('new', { movedTo: 'Action needed' })];
  assert.deepEqual(Object.keys(rowsToSave(saved, shown, 's1')).sort(), ['elsewhere', 'new']);
});

test('a row counts its unread messages: each new comment of a thread, without the read and the deleted ones, and one for a mention', () => {
  const wrap = (records: Record<string, any>) =>
    Object.fromEntries(Object.entries(records).map(([id, value]) => [id, { value: { value: { id, ...value } } }]));
  const on = { navigable_block_id: 'p1', end_time: 1 };
  const commented = (...ids: string[]) => ({ edits: ids.map((id) => ({ type: 'comment-created', comment_id: id, timestamp: 1 })) });
  const log = {
    notificationIds: ['thread', 'mention', 'seen'],
    recordMap: {
      notification: wrap({
        thread: { ...on, type: 'grouped-commented', read: false, child_notification_ids: ['old', 'two', 'one'] },
        old: { activity_id: 'a-old', read: true },
        two: { activity_id: 'a-two', read: false },
        one: { activity_id: 'a-one', read: false },
        mention: { ...on, type: 'user-mentioned', activity_id: 'a-mention', read: false },
        seen: { ...on, type: 'grouped-commented', read: true, child_notification_ids: ['one'] },
      }),
      activity: wrap({
        'a-old': commented('c1'),
        'a-two': commented('c2', 'c3'),
        'a-one': commented('c4', 'c5'),
        'a-mention': { edits: [{ type: 'mention-created', timestamp: 1 }] },
      }),
      comment: wrap({ c5: { alive: false } }),
    },
  };
  const groups = groupNotifications(log as any, [], {});
  const count = (shown: Group[]) => unreadMessages(shown[0].items[0]);
  assert.equal(count(groups), 4);
  assert.equal(count(withUnreadIds(groups, groups[0].items[0].id, [])), 0);
  assert.equal(count(withUnreadIds(groups, groups[0].items[0].id, ['seen'])), 1);
});

test('two windows agree on the saved rows when the same rows are in the same groups, whatever place each window gives them', () => {
  const saved = (rows: object) => rows as Record<string, Row>;
  const here = saved({ p1: { movedTo: 'Later', place: 6 }, p2: {} });
  assert.equal(samePlacement(here, saved({ p2: { movedTo: ACTION_NEEDED_GROUP }, p1: { place: 2, movedTo: 'Later' } })), true);
  assert.equal(samePlacement(here, saved({ p1: { movedTo: 'Other' }, p2: {} })), false);
  assert.equal(samePlacement(here, saved({ p1: { movedTo: 'Later' } })), false);
  assert.equal(samePlacement(here, saved({ p1: { movedTo: 'Later' }, p3: {} })), false);
});

test('a flag or an unflag in another window moves the shown row, and an archived row keeps its place for Undo', () => {
  const row = (pageKey: string, more: object = {}) => ({ id: pageKey, pageKey, homeGroup: 'Other', ids: [pageKey], unreadIds: [], endTime: 1, ...more }) as unknown as Row;
  const shown = [row('p1'), row('p2', { movedTo: ACTION_NEEDED_GROUP }), row('p3', { movedTo: 'Later', archived: true })];
  const groups = [{ name: 'Other', unread: 0, activeCount: 2, items: shown }];
  const placed = withPlacement(groups, { p1: row('p1', { movedTo: ACTION_NEEDED_GROUP }) }, []);
  const groupOf = (page: string) => placed.find(({ items }) => items.some(({ pageKey }) => pageKey === page))?.name;
  assert.deepEqual(['p1', 'p2', 'p3'].map(groupOf), [ACTION_NEEDED_GROUP, 'Other', 'Later']);
});
