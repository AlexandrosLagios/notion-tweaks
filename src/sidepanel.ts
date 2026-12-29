import * as NotionTweaksApi from './notion-api.ts';
import * as NotionTweaksGrouping from './grouping.ts';
import * as NotionTweaksPanel from './panel.ts';
import * as NotionTweaksSchedule from './schedule.ts';
import * as NotionTweaksSettings from './settings-view.ts';
import * as NotionTweaksWaiting from './waiting.ts';
import * as NotionTweaksEnhancements from './enhancements.ts';
import * as NotionTweaksKeys from './keys.ts';
import type { CommentRef, InboxType, Space, ThreadRef } from './notion-api.ts';
import type { Group, Row, Rule, Sort } from './grouping.ts';
import type { Handlers, View } from './panel.ts';
import type { ScheduledComment } from './schedule.ts';
import type { WaitingEntry } from './waiting.ts';
import type { Settings } from './enhancements.ts';

interface SpacesOfUser {
  userId: string | undefined;
  list: Space[];
}

interface LastList {
  userId: string;
  spaceId: string;
  inboxType: InboxType;
  size: number;
  groups: Group[];
  canLoadMore: boolean;
}

const PAGE_SIZE = 100;
const FOCUS_RETRY_MS = 500;
const FOCUS_GIVE_UP_MS = 5000;
const RELOAD_GIVE_UP_MS = 15000;
const LOADING: View = { status: 'loading' };
const archivedIds = new Set<string>();
const pendingWrites = new Map<string, Promise<unknown>>();

let userId: string;
let spaceId: string;
// The workspaces of one account, kept together with the account that they belong to.
let spaces: SpacesOfUser = { userId: undefined, list: [] };
// The account whose workspaces are loaded or loading in this Chrome session.
let spacesFetchedFor: string | undefined;
let latestLoadId = 0;
let size = PAGE_SIZE;
let view: View = LOADING;
let inboxType: InboxType = NotionTweaksApi.INBOX_TYPE.ALL;
let unreadCount: number | undefined;
// The last count that the panel saw. A higher count means new notifications.
let countBaseline: number | undefined;
let currentId: string | undefined;
let rules: Rule[] = [];
let movedRows: Record<string, Row> = {};
let listIsStale = false;
let scheduled: ScheduledComment[] = [];
let waiting: WaitingEntry[] = [];
let settings: Settings = {};
let tipDismissed = true;
let choices = NotionTweaksSettings.CHOICES;

const spacesOfUser = () => (spaces.userId === userId ? spaces.list : []);

const dueWaiting = () =>
  NotionTweaksEnhancements.isOn(settings, 'waiting-for-reply')
    ? waiting.filter((entry) => NotionTweaksWaiting.isDue(entry, Date.now()))
    : [];

const render = () =>
  NotionTweaksPanel.render(
    {
      ...view,
      inboxType,
      unreadCount,
      currentId,
      spaces: spacesOfUser(),
      spaceId,
      scheduled,
      waiting: dueWaiting(),
      showTip: !tipDismissed,
      flat: choices.layout === 'flat',
      messageFirst: choices.rowStyle === 'message',
      keepArchived: choices.archivedRows === 'stay',
    },
    handlers,
  );

// A row saved before the workspace picker existed has no spaceId, and belongs to the workspace that loads first.
const isInSpace = (row: Row) => !row.spaceId || row.spaceId === spaceId;

// A write waits only for earlier writes of the same notifications, so an undo cannot overtake its archive.
function enqueueWrite(notificationIds: string[], write: () => Promise<unknown>) {
  const earlierWrites = notificationIds.map((id) => pendingWrites.get(id));
  const result = Promise.allSettled(earlierWrites).then(write);
  notificationIds.forEach((id) => pendingWrites.set(id, result));
  return result;
}

function refreshUnreadCount(forSpaceId: string) {
  NotionTweaksApi.updateUnreadCount(forSpaceId).catch(console.error);
}

function refreshIfStale() {
  if (listIsStale && view.status === 'ready' && !view.refreshing && !NotionTweaksPanel.isBusy()) {
    listIsStale = false;
    refresh();
  }
}

function showUnreadCount(count: number | undefined) {
  if (count !== undefined && countBaseline !== undefined && count > countBaseline) {
    listIsStale = true;
  }
  countBaseline = count;
  unreadCount = count;
  NotionTweaksPanel.showUnreadCount(count);
  refreshIfStale();
}

// Every window has its own panel. A flag in one panel reaches the others through storage, so a save here keeps it.
function saveRows() {
  if (view.status !== 'ready') {
    return;
  }
  movedRows = NotionTweaksGrouping.rowsToSave(movedRows, view.groups.flatMap((group) => group.items), spaceId);
  chrome.storage.local.set({ flaggedRows: movedRows }).catch(console.error);
  const groups = view.groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !item.archived) }))
    .filter((group) => group.items.length);
  chrome.storage.session
    .set({ lastList: { userId, spaceId, inboxType, size, groups, canLoadMore: view.canLoadMore } })
    .catch(console.error);
}

async function saveChosenSpace(id: string | undefined) {
  const { spaceIds = {} } = await chrome.storage.local.get<{ spaceIds?: Record<string, string> }>('spaceIds');
  const { [userId]: _, ...otherUsers } = spaceIds;
  await chrome.storage.local.set({ spaceIds: id ? { ...otherUsers, [userId]: id } : otherUsers });
}

function keepSpaces(forUserId: string, list: Space[]) {
  spaces = { userId: forUserId, list };
  chrome.storage.session.set({ spaces }).catch(console.error);
}

async function chosenSpaceId() {
  userId = await NotionTweaksApi.activeUserId();
  const { spaceIds = {} } = await chrome.storage.local.get<{ spaceIds?: Record<string, string> }>('spaceIds');
  if (spaceIds[userId]) {
    return spaceIds[userId];
  }
  spacesFetchedFor = userId;
  keepSpaces(userId, await NotionTweaksApi.listSpaces(userId));
  await saveChosenSpace(spaces.list[0].id);
  return spaces.list[0].id;
}

// getSpaces takes about 4 seconds, so the list of workspaces loads after the inbox, once per account and Chrome session.
function refreshSpaces() {
  if (spacesFetchedFor === userId) {
    return;
  }
  const requestedUserId = userId;
  spacesFetchedFor = requestedUserId;
  NotionTweaksApi.listSpaces(requestedUserId)
    .then((list) => {
      keepSpaces(requestedUserId, list);
      if (requestedUserId === userId) {
        NotionTweaksPanel.showSpaces(list, spaceId, handlers.onSpace);
      }
    })
    .catch((error) => {
      spacesFetchedFor = undefined;
      console.error(error);
    });
}

// A load keeps the rows that the panel archived, so "Undo" stays, unless the load comes from "Reload".
async function load(keepUndo: boolean) {
  const loadId = ++latestLoadId;
  try {
    const currentSpaceId = await chosenSpaceId();
    refreshUnreadCount(currentSpaceId);
    const response = await NotionTweaksApi.loadNotifications(currentSpaceId, size, inboxType);
    if (loadId !== latestLoadId) {
      return;
    }
    const isSameSpace = spaceId === currentSpaceId;
    spaceId = currentSpaceId;
    listIsStale = false;
    // Read after the answer, so a row archived while the list loads keeps its Undo.
    const archivedRows = keepUndo && isSameSpace && view.status === 'ready' ? view.groups.flatMap((group) => group.items).filter((item) => item.archived) : [];
    const movedRowsOfSpace = Object.fromEntries(Object.entries(movedRows).filter(([, row]) => isInSpace(row)));
    view = {
      status: 'ready',
      groups: NotionTweaksGrouping.markArchived(
        NotionTweaksGrouping.keepRows(
          NotionTweaksGrouping.groupNotifications(response, rules, movedRowsOfSpace),
          archivedRows,
          rules,
        ),
        archivedIds,
      ),
      canLoadMore: response.notificationIds.length >= size,
      groupErrors: new Map(),
    };
    saveRows();
    chrome.storage.local.set({ spaceId }).catch(console.error);
    render();
    refreshSpaces();
  } catch (error) {
    chrome.storage.session.remove('lastList').catch(console.error);
    // A network error keeps the chosen workspace. Another error can mean another account or a removed workspace.
    if (!(error instanceof TypeError)) {
      await saveChosenSpace(undefined);
      await chrome.storage.local.remove('spaceId');
    }
    if (loadId === latestLoadId) {
      view = { status: 'error', message: (error as Error).message };
      render();
    }
  }
}

function refresh(keepUndo = true) {
  view = view.status === 'ready' ? { ...view, refreshing: true } : LOADING;
  render();
  load(keepUndo);
}

function reloadFromStart() {
  size = PAGE_SIZE;
  view = LOADING;
  render();
  load(false);
}

function showRowChange(changeGroups: (groups: Group[]) => Group[], groupName: string, error?: string) {
  if (view.status === 'ready') {
    view = {
      ...view,
      groups: changeGroups(view.groups),
      groupErrors: new Map(view.groupErrors).set(groupName, error),
    };
    render();
    saveRows();
  }
}

const rowsText = (items: Row[]) => (items.length === 1 ? `“${items[0].title}”` : `${items.length} rows`);

async function changeArchivedState(items: Row[], groupName: string, archive: boolean, write: () => Promise<unknown>) {
  const notificationIds = items.flatMap((item) => item.ids);
  const apply = (archived: boolean) =>
    notificationIds.forEach((id) => (archived ? archivedIds.add(id) : archivedIds.delete(id)));
  const showArchivedState = (error?: string) =>
    showRowChange((groups) => NotionTweaksGrouping.markArchived(groups, archivedIds), groupName, error);
  apply(archive);
  showArchivedState();
  try {
    await enqueueWrite(notificationIds, write);
    refreshUnreadCount(spaceId);
  } catch (error) {
    apply(!archive);
    const change = archive ? 'archive' : 'restore';
    showArchivedState(`Could not ${change} ${rowsText(items)}. ${(error as Error).message}`);
  }
}

// A new tab loads its content script after the panel sends the message, so the send repeats until the script answers.
// When the extension reloads or updates, the scripts in the open tabs stop answering, and only a reload of the tab
// brings them back.
async function sendToTab(tabId: number, isLatest: () => boolean, message: { showComment?: CommentRef; focusReply?: ThreadRef }) {
  let deadline = Date.now() + FOCUS_GIVE_UP_MS;
  let loadedWithoutAnswer = 0;
  let hasReloaded = false;
  while (isLatest() && Date.now() < deadline) {
    try {
      await chrome.tabs.sendMessage(tabId, message);
      return;
    } catch {
      const { status, url } = await chrome.tabs.get(tabId);
      loadedWithoutAnswer += status === 'complete' ? 1 : 0;
      if (loadedWithoutAnswer > 1 && !hasReloaded && isLatest()) {
        // Chrome hides the address of another site from the extension. A tab that left Notion keeps its page.
        if (!url?.startsWith(`${NotionTweaksApi.NOTION_ORIGIN}/`)) {
          return;
        }
        hasReloaded = true;
        deadline = Date.now() + RELOAD_GIVE_UP_MS;
        await chrome.tabs.reload(tabId);
      }
      await new Promise((resolve) => setTimeout(resolve, FOCUS_RETRY_MS));
    }
  }
}

let latestOpen = 0;

// Notion opens the page, but can leave the comment out of view, or closed behind "more". A row that opens while an
// earlier one still waits for the tab replaces it, so the tab shows the comment of the last row.
async function openRow(item: Row, groupName: string, focusReply?: ThreadRef) {
  const open = ++latestOpen;
  currentId = item.id;
  if (item.unreadIds.length) {
    handlers.onRead(item, groupName);
  } else {
    render();
  }
  const tabId = await NotionTweaksApi.openPage(item.path);
  const query = new URL(item.path, location.origin).searchParams;
  const [discussionId, commentId] = [query.get('d'), query.get('c')];
  const showComment = commentId && discussionId ? { commentId, discussionId } : undefined;
  if (tabId !== undefined && (showComment || focusReply)) {
    await sendToTab(tabId, () => open === latestOpen, { showComment, focusReply });
  }
}

const handlers: Handlers = {
  onDismissTip() {
    tipDismissed = true;
    chrome.storage.local.set({ tipDismissed }).catch(console.error);
    render();
  },
  onStopWaiting(id) {
    chrome.runtime.sendMessage({ stopWaiting: id }).catch(console.error);
  },
  onSettings() {
    NotionTweaksSettings.openSettings().catch(console.error);
  },
  onReload() {
    spacesFetchedFor = undefined;
    refresh(false);
  },
  onLoadMore() {
    size += PAGE_SIZE;
    refresh();
  },
  onFilter(nextType) {
    inboxType = nextType;
    chrome.storage.local.set({ inboxType });
    reloadFromStart();
  },
  async onSpace(nextSpaceId) {
    await saveChosenSpace(nextSpaceId);
    countBaseline = undefined;
    reloadFromStart();
  },
  onArchive(items, groupName) {
    changeArchivedState(items, groupName, true, () =>
      NotionTweaksApi.archiveNotifications(
        spaceId,
        items.flatMap((item) => item.ids),
      ),
    );
  },
  onUnarchive(items, groupName) {
    countBaseline = undefined;
    changeArchivedState(items, groupName, false, () =>
      NotionTweaksApi.restoreNotifications(
        spaceId,
        items.flatMap((item) => item.ids),
        items.flatMap((item) => item.unreadIds),
      ),
    );
  },
  onMove(item, target) {
    showRowChange((groups) => NotionTweaksGrouping.moveRow(groups, item.pageKey, target, rules), target);
  },
  async onMoveDatabase(item, target) {
    // Chrome sync can bring rules from another browser, so the change starts from the stored rules.
    const { rulesText = '' } = await chrome.storage.sync.get<{ rulesText?: string }>('rulesText');
    const nextRulesText = NotionTweaksGrouping.setRule(rulesText, item.database!, target);
    rules = NotionTweaksGrouping.parseRules(nextRulesText);
    chrome.storage.sync.set({ rulesText: nextRulesText }).catch(console.error);
    showRowChange((groups) => NotionTweaksGrouping.regroup(groups, rules), target);
  },
  async onRead(item, groupName) {
    const { id, unreadIds } = item;
    if (!unreadIds.length) {
      return;
    }
    const showUnreadIds = (ids: string[], error?: string) =>
      showRowChange((groups) => NotionTweaksGrouping.withUnreadIds(groups, id, ids), groupName, error);
    showUnreadIds([]);
    try {
      await enqueueWrite(unreadIds, () => NotionTweaksApi.markNotificationsRead(spaceId, unreadIds));
      refreshUnreadCount(spaceId);
    } catch (error) {
      showUnreadIds(unreadIds, `Could not mark ${rowsText([item])} as read. ${(error as Error).message}`);
    }
  },
  // The newest notification of the row turns unread, so the unread count goes up by one.
  async onUnread(item, groupName) {
    const { id, unreadIds } = item;
    const showUnreadIds = (ids: string[], error?: string) =>
      showRowChange((groups) => NotionTweaksGrouping.withUnreadIds(groups, id, ids), groupName, error);
    countBaseline = undefined;
    showUnreadIds([id]);
    try {
      await enqueueWrite([id], () => NotionTweaksApi.markNotificationsUnread(spaceId, [id]));
      refreshUnreadCount(spaceId);
    } catch (error) {
      showUnreadIds(unreadIds, `Could not mark ${rowsText([item])} as unread. ${(error as Error).message}`);
    }
  },
  onOpen(item, groupName) {
    openRow(item, groupName).catch(console.error);
  },
  // The tab opens the thread, and then puts the caret in the Notion comment box of the thread.
  async onReply(item, groupName) {
    try {
      const { discussionId, rootCommentId } = item;
      await openRow(item, groupName, discussionId ? { discussionId, rootCommentId } : undefined);
    } catch (error) {
      console.error(error);
    }
  },
  onEditComment(entry) {
    NotionTweaksPanel.askSendAt(entry, async (sendAt) => {
      const { error } = await chrome.runtime.sendMessage<unknown, { error?: string }>({
        reschedule: { id: entry.id, sendAt },
      });
      return error;
    });
  },
  // The worker is the only sender, so a comment never posts from two places.
  onSendNow(id) {
    chrome.runtime.sendMessage({ sendNow: id }).catch(console.error);
  },
  async onCancelComment(id) {
    await chrome.alarms.clear(NotionTweaksSchedule.alarmName(id));
    await NotionTweaksSchedule.saveSchedule(NotionTweaksSchedule.removeEntry(await NotionTweaksSchedule.readSchedule(), id));
  },
};

chrome.storage.session.onChanged.addListener(({ unreadCount: change }) => {
  if (change) {
    showUnreadCount(change.newValue as number | undefined);
  }
});
chrome.storage.local.onChanged.addListener((changes) => {
  const { [NotionTweaksSchedule.SCHEDULE_KEY]: scheduleChange, [NotionTweaksWaiting.WAITING_KEY]: waitingChange, flaggedRows: flaggedChange } = changes;
  const changedChoices = Object.entries(changes).filter(([name]) => name in NotionTweaksSettings.CHOICES);
  if (scheduleChange) {
    scheduled = (scheduleChange.newValue as ScheduledComment[] | undefined) ?? [];
  }
  if (waitingChange) {
    waiting = (waitingChange.newValue as WaitingEntry[] | undefined) ?? [];
  }
  choices = { ...choices, ...Object.fromEntries(changedChoices.map(([name, { newValue }]) => [name, newValue])) };
  if (changes.sort) {
    NotionTweaksGrouping.setSort(choices.sort as Sort);
    showRowChange((groups) => NotionTweaksGrouping.regroup(groups, rules), '');
  }
  const savedRows = (flaggedChange?.newValue ?? {}) as Record<string, Row>;
  if (flaggedChange && !NotionTweaksGrouping.samePlacement(savedRows, movedRows)) {
    // Another window flagged or moved a row. The list loads again once the pointer leaves the panel.
    movedRows = savedRows;
    if (view.status === 'ready') {
      view = { ...view, groups: NotionTweaksGrouping.withPlacement(view.groups, savedRows, rules) };
    }
    listIsStale = true;
    refreshIfStale();
  }
  if (scheduleChange || waitingChange || changedChoices.length) {
    render();
  }
});
chrome.storage.sync.onChanged.addListener(({ [NotionTweaksEnhancements.SETTINGS_KEY]: change }) => {
  if (change) {
    settings = (change.newValue as Settings | undefined) ?? {};
    render();
  }
});
NotionTweaksKeys.startKeys(document.getElementById('root')!, document.getElementById('keys') as HTMLDialogElement, () => choices.afterArchive === 'open');
document.documentElement.addEventListener('pointerleave', refreshIfStale);
document.addEventListener('focusout', () => setTimeout(refreshIfStale));

Promise.all([
  chrome.storage.local.get<{ inboxType?: InboxType; flaggedRows?: Record<string, Row>; tipDismissed?: boolean }>(['inboxType', 'flaggedRows', 'tipDismissed']),
  chrome.storage.sync.get<{ rulesText?: string }>('rulesText'),
  NotionTweaksSchedule.readSchedule(),
  NotionTweaksWaiting.readWaiting(),
  NotionTweaksEnhancements.readSettings(),
  chrome.storage.session.get<{ lastList?: LastList; spaces?: SpacesOfUser; unreadCount?: number }>([
    'lastList',
    'spaces',
    'unreadCount',
  ]),
  NotionTweaksSettings.readChoices(),
  NotionTweaksPanel.readCollapsed(),
]).then(([stored, synced, storedSchedule, storedWaiting, storedSettings, session, storedChoices]) => {
  choices = storedChoices;
  NotionTweaksGrouping.setSort(choices.sort as Sort);
  scheduled = storedSchedule;
  waiting = storedWaiting;
  settings = storedSettings;
  inboxType = stored.inboxType ?? inboxType;
  tipDismissed = stored.tipDismissed ?? false;
  movedRows = stored.flaggedRows ?? movedRows;
  rules = NotionTweaksGrouping.parseRules(synced.rulesText ?? '');
  unreadCount = session.unreadCount;
  countBaseline = unreadCount;
  spaces = session.spaces ?? spaces;
  spacesFetchedFor = spaces.userId;
  const cached = session.lastList;
  if (cached?.inboxType === inboxType) {
    ({ userId, spaceId, size } = cached);
    view = { status: 'ready', groups: cached.groups, canLoadMore: cached.canLoadMore, groupErrors: new Map() };
  }
  refresh();
});
