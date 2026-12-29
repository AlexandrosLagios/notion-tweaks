import { isLiveComment, isThreaded, rootIdOf } from './notion-api.ts';
import { threadQuery } from './page-tools.ts';

// ponytail: Notion records stay untyped; type a record when a change depends on its fields.
export type RecordMap = Record<string, any>;
type Decoration = [string, string];
type RichText = [string, Decoration[]?][];

export interface NotificationLog {
  notificationIds: string[];
  recordMap: RecordMap;
}

export interface Database {
  databaseId: string;
  collectionId: string;
  databaseName: string;
}

export interface Rule {
  databaseId: string;
  group: string;
}

export interface Row {
  id: string;
  pageKey: string;
  homeGroup: string;
  ids: string[];
  unreadIds: string[];
  // How many new comments each unread notification holds. Notion can put several in one notification.
  unreadComments?: Record<string, number>;
  path: string;
  discussionId: string | null;
  rootCommentId?: string;
  // "@Name" of the reader, when the preview mentions the reader.
  mention?: string;
  // The place of the row among all the rows, in the order of Sort rows, set when the list is grouped.
  place?: number;
  title: string;
  verbs: string[];
  actors: string[];
  preview: string | null;
  endTime: number;
  database?: Database | null;
  movedTo?: string;
  archived?: boolean;
  spaceId?: string;
}

export interface Group {
  name: string;
  unread: number;
  activeCount: number;
  items: Row[];
}

const OTHER_GROUP = 'Other';
export const ACTION_NEEDED_GROUP = 'Action needed';
const UNTITLED = 'Untitled';
const MAX_PARENT_DEPTH = 10;
const DATABASE_ID_AT_END = /([0-9a-f]{32})$/i;
const MENTION_TOKEN = '‣';

const PARENT_TABLE = {
  BLOCK: 'block',
  COLLECTION: 'collection',
};

const DECORATION = {
  USER: 'u',
  PAGE: 'p',
};

const TIER = {
  ACTION_NEEDED: 0,
  CUSTOM: 1,
  RULE: 2,
  DATABASE: 3,
  OTHER: 4,
};

const TYPE_VERBS: Record<string, string> = {
  'user-mentioned': 'mentioned you',
  'permission-group-mentioned': 'mentioned your group',
  commented: 'commented',
  'grouped-commented': 'commented',
  'block-property-edited': 'updated',
  'grouped-block-property-updated': 'updated',
  reacted: 'reacted',
  'access-requested': 'asked to connect',
  'user-invited': 'invited you',
  'meeting-note-filing-destination-changed': 'changed where meeting notes go',
  'model-migration-notification': 'model retired',
};

// "google_drive" shows as "Google Drive".
const words = (name: string) => name.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

// Some notifications have no page with a title: a connector request, and a retired agent model, point at the
// workspace, and a database page keeps its title on the database.
function titleOf(recordMap: RecordMap, notification: any, page: any) {
  const edit = editsOf(recordMap, notification)[0];
  if (edit?.connector_type) {
    return `${words(edit.connector_type)} connector`;
  }
  if (edit?.subject?.workflow_name) {
    return edit.subject.workflow_name;
  }
  return plainText(recordMap, page?.properties?.title) || plainText(recordMap, record(recordMap, 'collection', page?.collection_id)?.name);
}

const compactId = (id: string) => id.replaceAll('-', '').toLowerCase();

const record = (recordMap: RecordMap, table: string, id: string | undefined) =>
  id === undefined ? undefined : recordMap[table]?.[id]?.value?.value;

const byNewest = (a: any, b: any) => Number(b.end_time) - Number(a.end_time);

const byNewestRow = (a: Row, b: Row) => b.endTime - a.endTime;

const firstActor = (row: Row) => row.actors[0] ?? '';

// The orders that Settings offers for the rows of a group, and for the database groups by their first row.
const SORTS = {
  newest: byNewestRow,
  oldest: (a: Row, b: Row) => a.endTime - b.endTime,
  unread: (a: Row, b: Row) => Number(b.unreadIds.length > 0) - Number(a.unreadIds.length > 0) || byNewestRow(a, b),
  person: (a: Row, b: Row) => firstActor(a).localeCompare(firstActor(b)) || byNewestRow(a, b),
};
export type Sort = keyof typeof SORTS;

// One order for the whole panel, kept here so every grouping function uses it without a new parameter.
let rowOrder = SORTS.newest;
// A row keeps its place until the list is grouped again. Under "Unread first", a row that opens turns read, and it
// would else jump below the unread rows while the user works down the list.
const byPlace = (a: Row, b: Row) => (a.place ?? 0) - (b.place ?? 0);

// The rows of every group in one list, in the chosen order, each with the group that it belongs to.
export const allRows = (groups: Group[]) =>
  groups.flatMap((group) => group.items.map((item) => ({ item, groupName: group.name }))).sort((a, b) => byPlace(a.item, b.item));

// By person orders the rows only: the groups by person would change places with each new notification.
const groupOrder = () => (rowOrder === SORTS.person ? byNewestRow : rowOrder);

export const setSort = (sort: Sort | undefined) => {
  rowOrder = SORTS[sort ?? 'newest'] ?? SORTS.newest;
};

const isCustomGroup = ({ name, items }: Group) => name !== ACTION_NEEDED_GROUP && items.every((row) => row.movedTo);

// A row that a flag saved before custom groups existed has no movedTo.
const savedGroupOf = (row: Row) => row.movedTo ?? ACTION_NEEDED_GROUP;

const decorationValue = (decorations: Decoration[] | undefined, name: string) => decorations?.find(([candidate]) => candidate === name)?.[1];

function mentionText(recordMap: RecordMap, decorations: Decoration[] | undefined): string {
  const userName = record(recordMap, 'notion_user', decorationValue(decorations, DECORATION.USER))?.name;
  if (userName) {
    return `@${userName}`;
  }
  const page = record(recordMap, 'block', decorationValue(decorations, DECORATION.PAGE));
  // An empty recordMap stops a title that mentions itself.
  return plainText({}, page?.properties?.title);
}

function plainText(recordMap: RecordMap, richText: RichText | undefined): string {
  return (richText ?? [])
    .map(([text, decorations]) => (text === MENTION_TOKEN ? mentionText(recordMap, decorations) : text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

// A line without "=", a database id, or a group name gives no rule.
export function parseRules(text: string) {
  const rules: Rule[] = [];
  text.split('\n').forEach((rawLine) => {
    // The panel writes `<id> = <group>`, so a group name can hold "=".
    const spacedSeparator = rawLine.indexOf(' = ');
    const separator = spacedSeparator === -1 ? rawLine.lastIndexOf('=') : spacedSeparator + 1;
    const path = rawLine.slice(0, separator).trim().split(/[?#]/)[0];
    const match = path.split('/').pop()!.replaceAll('-', '').match(DATABASE_ID_AT_END);
    const group = rawLine.slice(separator + 1).trim();
    const databaseId = match?.[1].toLowerCase();
    if (separator !== -1 && databaseId && group && !rules.some((rule) => rule.databaseId === databaseId)) {
      rules.push({ databaseId, group });
    }
  });
  return rules;
}

export function resolveDatabaseId(recordMap: RecordMap, notification: any): Database | null {
  let block = record(recordMap, 'block', notification.navigable_block_id);
  for (let depth = 0; block && depth <= MAX_PARENT_DEPTH; depth++) {
    if (block.parent_table === PARENT_TABLE.COLLECTION) {
      const collection = record(recordMap, 'collection', block.parent_id);
      if (!collection) {
        return null;
      }
      return {
        databaseId: compactId(collection.parent_id),
        collectionId: compactId(collection.id),
        databaseName: plainText(recordMap, collection.name),
      };
    }
    if (block.parent_table !== PARENT_TABLE.BLOCK) {
      return null;
    }
    block = record(recordMap, 'block', block.parent_id);
  }
  return null;
}

const childrenOf = (recordMap: RecordMap, notification: any): any[] =>
  (notification.child_notification_ids ?? []).map((id: string) => record(recordMap, 'notification', id)).filter(Boolean);

const ownEditsOf = (recordMap: RecordMap, entry: any): any[] => record(recordMap, 'activity', entry.activity_id)?.edits ?? [];

const editsOf = (recordMap: RecordMap, notification: any): any[] =>
  [notification, ...childrenOf(recordMap, notification)].flatMap((entry) => ownEditsOf(recordMap, entry));

// A custom emoji keeps a link in its icon, which the row cannot show as text.
const isEmoji = (icon: unknown) => typeof icon === 'string' && !icon.includes('/');

// A reaction names its emoji: "reacted 👀".
function verbOf(recordMap: RecordMap, notification: any) {
  const verb = TYPE_VERBS[notification.type] ?? notification.type;
  const icons = editsOf(recordMap, notification)
    .map((edit) => record(recordMap, 'reaction', edit.reaction_id)?.icon)
    .filter(isEmoji);
  return icons.length ? `${verb} ${[...new Set(icons)].join(' ')}` : verb;
}

// Notion groups the comments of a thread in one notification, with a child for each one that keeps its own read state.
// A notification without comments, such as a mention, counts as one message.
function unreadCommentsOf(recordMap: RecordMap, notification: any) {
  const unreadChildren = childrenOf(recordMap, notification).filter((child) => !child.read);
  return (unreadChildren.length ? unreadChildren : [notification])
    .map((entry) => {
      const comments = ownEditsOf(recordMap, entry).filter(
        (edit) => edit.type === 'comment-created' && isLiveComment(record(recordMap, 'comment', edit.comment_id) ?? edit.comment_data ?? {}),
      );
      return Math.max(1, comments.length);
    })
    .reduce((sum, count) => sum + count, 0);
}

// A notification that the user marked unread again has no stored count, and counts as one.
export const unreadMessages = ({ unreadIds, unreadComments }: Row) =>
  unreadIds.reduce((sum, id) => sum + (unreadComments?.[id] ?? 1), 0);

function actorsOf(recordMap: RecordMap, notification: any): string[] {
  return editsOf(recordMap, notification)
    .flatMap((edit) => edit.authors ?? [])
    .map((author) => record(recordMap, author.table, author.id)?.name)
    .filter(Boolean);
}

function previewOf(recordMap: RecordMap, notification: any) {
  const [newest] = editsOf(recordMap, notification)
    .map((edit) => ({
      timestamp: edit.timestamp,
      comment: record(recordMap, 'comment', edit.comment_id) ?? edit.comment_data,
    }))
    .filter(({ comment }) => comment?.text && isLiveComment(comment))
    .sort((a, b) => b.timestamp - a.timestamp);
  return newest && plainText(recordMap, newest.comment.text);
}

const newestEntriesOf = (recordMap: RecordMap, notification: any) => [notification, ...childrenOf(recordMap, notification).sort(byNewest)];

const discussionOf = (recordMap: RecordMap, entry: any) => entry.discussion_id ?? record(recordMap, 'activity', entry.activity_id)?.discussion_id;

function discussionIdOf(recordMap: RecordMap, notification: any): string | undefined {
  return newestEntriesOf(recordMap, notification)
    .map((entry) => discussionOf(recordMap, entry))
    .find(Boolean);
}

const newestCommentEditOf = (activity: any): any =>
  (activity?.edits ?? [])
    .filter((edit: any) => edit.comment_id && edit.type !== 'comment-deleted')
    .sort((a: any, b: any) => b.timestamp - a.timestamp)[0];

// The newest place that a notification points at: a comment discussion with its newest comment, and the block that
// holds the comment or the mention.
function targetOf(recordMap: RecordMap, notification: any) {
  return newestEntriesOf(recordMap, notification)
    .map((entry) => {
      const activity = record(recordMap, 'activity', entry.activity_id);
      const discussionId = discussionOf(recordMap, entry);
      const blockId: string | undefined = activity?.mentioned_block_id ?? record(recordMap, 'discussion', discussionId)?.parent_id;
      const edit = newestCommentEditOf(activity);
      const comment = record(recordMap, 'comment', edit?.comment_id) ?? edit?.comment_data;
      return discussionId || blockId ? { discussionId, blockId, commentId: edit?.comment_id, comment } : undefined;
    })
    .find(Boolean);
}

type Target = ReturnType<typeof targetOf> | null;

// In a page discussion, Reply goes into the thread of the comment: the root that the comment answers, or the comment
// itself. Without the comment, the thread is unknown.
function rootCommentIdOf(recordMap: RecordMap, target: Target): string | undefined {
  const discussion = record(recordMap, 'discussion', target?.discussionId);
  if (!target?.comment || !discussion || !isThreaded(discussion)) {
    return undefined;
  }
  return rootIdOf({ ...target.comment, id: target.commentId });
}

function pathOf(pageId: string | undefined, target: Target) {
  if (!pageId) {
    return '/';
  }
  const query = target?.discussionId ? threadQuery(target.discussionId, target.commentId) : '';
  const hash = target?.blockId && target.blockId !== pageId ? `#${compactId(target.blockId)}` : '';
  return `/p/${compactId(pageId)}${query}${hash}`;
}

function toRow(recordMap: RecordMap, notifications: any[], homeGroup: string, database: Database | null): Row {
  const [newest] = notifications;
  const unread = notifications.filter((notification) => !notification.read);
  const newestValue = <T>(read: (notification: any) => T) => notifications.map(read).find(Boolean) ?? null;
  const discussionId = newestValue((notification) => discussionIdOf(recordMap, notification));
  const blockId = newest.navigable_block_id;
  const page = record(recordMap, 'block', blockId);
  // A reaction points at the discussion without a comment, so the newest place with a comment comes first.
  const targets = notifications.map((notification) => targetOf(recordMap, notification));
  const target = targets.find((place) => place?.commentId) ?? targets.find(Boolean) ?? null;
  const rootCommentId = rootCommentIdOf(recordMap, target);
  const preview = newestValue((notification) => previewOf(recordMap, notification));
  const readerName = record(recordMap, 'notion_user', newest.user_id)?.name;
  const mention = readerName && `@${readerName}`;
  return {
    id: newest.id,
    pageKey: blockId ?? newest.id,
    homeGroup,
    ids: notifications.map((notification) => notification.id),
    unreadIds: unread.map((notification) => notification.id),
    unreadComments: Object.fromEntries(unread.map((notification) => [notification.id, unreadCommentsOf(recordMap, notification)])),
    path: pathOf(blockId, target),
    discussionId,
    ...(rootCommentId && { rootCommentId }),
    title: titleOf(recordMap, newest, page) || UNTITLED,
    verbs: [...new Set(notifications.map((notification) => verbOf(recordMap, notification)))],
    actors: [...new Set(notifications.flatMap((notification) => actorsOf(recordMap, notification)))],
    preview,
    ...(mention && preview?.includes(mention) && { mention }),
    endTime: Number(newest.end_time),
    database,
  };
}

export const databaseGroupName = (database: Database) => database.databaseName || UNTITLED;

const isRuleFor = (database: Database, rule: Rule | undefined) =>
  !!rule && [database.databaseId, database.collectionId].includes(rule.databaseId);

const uniqueWithout = (names: string[], excluded: string) => [...new Set(names)].filter((name) => name !== excluded);

function groupNameOf(database: Database | null | undefined, rules: Rule[]) {
  if (!database) {
    return OTHER_GROUP;
  }
  return rules.find((rule) => isRuleFor(database, rule))?.group ?? databaseGroupName(database);
}

export function setRule(rulesText: string, database: Database, group: string) {
  const isRuleOf = (line: string) => isRuleFor(database, parseRules(line)[0]);
  const lines = rulesText.split('\n').filter((line) => line.trim());
  const position = lines.findIndex(isRuleOf);
  const kept = lines.filter((line) => !isRuleOf(line));
  if (group !== databaseGroupName(database)) {
    kept.splice(position === -1 ? kept.length : position, 0, `${database.databaseId} = ${group}`);
  }
  return kept.join('\n');
}

function summarize(name: string, items: Row[]): Group {
  const active = items.filter((item) => !item.archived);
  return {
    name,
    unread: active.flatMap((item) => item.unreadIds).length,
    activeCount: active.length,
    items,
  };
}

const mapItems = (groups: Group[], change: (item: Row) => Row) => groups.map((group) => summarize(group.name, group.items.map(change)));

function sortGroups(groups: Group[], rules: Rule[]) {
  const ruleGroups = [...new Set(rules.map((rule) => rule.group))];
  const tierOf = (group: Group) => {
    if (group.name === ACTION_NEEDED_GROUP) {
      return TIER.ACTION_NEEDED;
    }
    if (group.name === OTHER_GROUP) {
      return TIER.OTHER;
    }
    if (ruleGroups.includes(group.name)) {
      return TIER.RULE;
    }
    return isCustomGroup(group) ? TIER.CUSTOM : TIER.DATABASE;
  };
  return [...groups].sort(
    (a, b) =>
      tierOf(a) - tierOf(b) ||
      ruleGroups.indexOf(a.name) - ruleGroups.indexOf(b.name) ||
      (tierOf(a) === TIER.CUSTOM ? a.name.localeCompare(b.name) : groupOrder()(a.items[0], b.items[0])),
  );
}

function mergeSavedRow(saved: Row, fresh: Row): Row {
  const olderIds = saved.ids.filter((id) => !fresh.ids.includes(id));
  return {
    ...fresh,
    movedTo: savedGroupOf(saved),
    ids: [...fresh.ids, ...olderIds],
    unreadIds: [...fresh.unreadIds, ...saved.unreadIds.filter((id) => olderIds.includes(id))],
    unreadComments: { ...saved.unreadComments, ...fresh.unreadComments },
  };
}

// The rows to save as flagged or moved. A saved row that this panel does not show stays: another workspace's row, or a
// row that the panel of another window flagged since this panel loaded. A shown row is saved as the panel shows it, so
// an unflag or an archive here removes it.
export function rowsToSave(saved: Record<string, Row>, shown: Row[], spaceId: string | undefined) {
  const shownPages = new Set(shown.map((row) => row.pageKey));
  const kept = Object.values(saved).filter((row) => !shownPages.has(row.pageKey));
  const moved = shown.filter((row) => row.movedTo && !row.archived).map((row) => ({ ...row, spaceId }));
  return Object.fromEntries([...kept, ...moved].map((row) => [row.pageKey, row]));
}

// Another window changes only which rows are flagged or moved, and where to. The rest of a saved row, such as its place,
// differs between two windows that show different lists.
export function samePlacement(a: Record<string, Row>, b: Record<string, Row>) {
  const pages = Object.keys(a);
  return pages.length === Object.keys(b).length && pages.every((page) => b[page] && savedGroupOf(a[page]) === savedGroupOf(b[page]));
}

// Puts the shown rows where another window placed them, so the next save here does not write the earlier place back. An
// archived row is not among the saved rows, and keeps its place for Undo.
export function withPlacement(groups: Group[], saved: Record<string, Row>, rules: Rule[]) {
  const rows = groups
    .flatMap((group) => group.items)
    .map(({ movedTo, ...row }) => {
      const place = row.archived ? movedTo : saved[row.pageKey] && savedGroupOf(saved[row.pageKey]);
      return place ? { ...row, movedTo: place } : row;
    });
  return groupRows(rows, rules);
}

export function groupNotifications(
  { notificationIds, recordMap }: NotificationLog,
  rules: Rule[],
  movedRows: Record<string, Row>,
) {
  const newestFirst = notificationIds
    .map((id) => record(recordMap, 'notification', id))
    .filter(Boolean)
    .sort(byNewest);
  const pages = Map.groupBy(newestFirst, (notification) => notification.navigable_block_id ?? notification.id);
  const placedRows = [...pages.values()].map((notifications) => {
    const database = resolveDatabaseId(recordMap, notifications[0]);
    const row = toRow(recordMap, notifications, groupNameOf(database, rules), database);
    const saved = movedRows[row.pageKey];
    return saved ? mergeSavedRow(saved, row) : row;
  });
  const loadedPages = new Set(placedRows.map((row) => row.pageKey));
  const savedOnlyRows = Object.values(movedRows)
    .filter((row) => !loadedPages.has(row.pageKey))
    .map((row) => ({ ...row, movedTo: savedGroupOf(row) }));
  return groupRows([...placedRows, ...savedOnlyRows], rules);
}

function groupRows(rows: Row[], rules: Rule[]) {
  const placed = [...rows].sort(rowOrder).map((row, place) => ({ ...row, place }));
  const rowsByGroup = Map.groupBy(placed, (row) => row.movedTo ?? row.homeGroup);
  return sortGroups([...rowsByGroup].map(([name, items]) => summarize(name, items)), rules);
}

// Applies changed rules to the shown rows. A row outside a database, or saved before rows held their database, stays in its group.
export function regroup(groups: Group[], rules: Rule[]) {
  const rows = groups
    .flatMap((group) => group.items)
    .map((row) => (row.database ? { ...row, homeGroup: groupNameOf(row.database, rules) } : row));
  return groupRows(rows, rules);
}

// Adds the rows that a new list no longer holds, such as the rows that the panel archived, to their groups.
export function keepRows(groups: Group[], rows: Row[], rules: Rule[]) {
  const shown = groups.flatMap((group) => group.items);
  const shownPages = new Set(shown.map((row) => row.pageKey));
  return groupRows([...shown, ...rows.filter((row) => !shownPages.has(row.pageKey))], rules);
}

export function moveRow(groups: Group[], pageKey: string, targetName: string, rules: Rule[]) {
  const found = groups.flatMap((group) => group.items).find((item) => item.pageKey === pageKey);
  if (!found) {
    return groups;
  }
  const { movedTo, ...row } = found;
  const moved = targetName === row.homeGroup ? row : { ...row, movedTo: targetName };
  const without = groups.map((group) => summarize(group.name, group.items.filter((item) => item !== found)));
  const targetItems = without.find((group) => group.name === targetName)?.items ?? [];
  const others = without.filter((group) => group.items.length > 0 && group.name !== targetName);
  return sortGroups([...others, summarize(targetName, [...targetItems, moved].sort(byPlace))], rules);
}

export function moveTargets(groups: Group[], item: Row, currentGroup: string) {
  const customGroups = groups.filter(isCustomGroup).map(({ name }) => name);
  return uniqueWithout([...customGroups, item.homeGroup], currentGroup);
}

export function databaseMoveTargets(groups: Group[], item: Row) {
  const names = groups.map(({ name }) => name).filter((name) => name !== ACTION_NEEDED_GROUP && name !== OTHER_GROUP);
  return uniqueWithout([...names, databaseGroupName(item.database!)], item.homeGroup);
}

export function markArchived(groups: Group[], archivedIds: Set<string>) {
  return mapItems(groups, (item) => ({ ...item, archived: item.ids.every((id) => archivedIds.has(id)) }));
}

export function withUnreadIds(groups: Group[], rowId: string, unreadIds: string[]) {
  return mapItems(groups, (item) => (item.id === rowId ? { ...item, unreadIds } : item));
}
