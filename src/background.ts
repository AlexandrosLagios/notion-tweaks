import * as NotionTweaksApi from './notion-api.ts';
import * as NotionTweaksEnhancements from './enhancements.ts';
import * as NotionTweaksSchedule from './schedule.ts';
import * as NotionTweaksWaiting from './waiting.ts';
import type { ScheduledComment } from './schedule.ts';
import type { WaitingEntry } from './waiting.ts';

const UNREAD_ALARM = 'unread-count';
const BADGE_COLOR = '#2383e2';
const DECISION_BADGE_COLOR = '#d9730d';
const UNKNOWN_ACCOUNT_HINT = 'Open Notion in a Chrome tab, cancel this comment, and schedule the comment again.';
const { SCHEDULE_KEY, STATUS, readSchedule, saveSchedule } = NotionTweaksSchedule;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
chrome.alarms.get(UNREAD_ALARM).then(async (alarm) => {
  if (!alarm) {
    await chrome.alarms.create(UNREAD_ALARM, { periodInMinutes: 1 });
  }
});
chrome.alarms.get(NotionTweaksWaiting.WAITING_ALARM).then(async (alarm) => {
  if (!alarm) {
    await chrome.alarms.create(NotionTweaksWaiting.WAITING_ALARM, { periodInMinutes: 60 });
  }
});

// ponytail: the color shows only next to an unread count; add a badge text if an overdue reply goes unseen.
const showDecisionBadge = (list: ScheduledComment[]) =>
  chrome.action.setBadgeBackgroundColor({
    color: NotionTweaksSchedule.needsDecision(list) ? DECISION_BADGE_COLOR : BADGE_COLOR,
  });

let listWrites: Promise<unknown> = Promise.resolve();

// One list write at a time, so an alarm, a "Send now" click, and a new entry cannot overwrite each other or post twice.
// ponytail: Cancel in the panel still writes the list itself; route it through the worker if a cancel ever gets lost.
function serialize<T>(task: () => Promise<T>) {
  const result = listWrites.then(task);
  listWrites = result.catch(console.error);
  return result;
}

const isSwitchOn = async (id: Parameters<typeof NotionTweaksEnhancements.isOn>[1]) =>
  NotionTweaksEnhancements.isOn(await NotionTweaksEnhancements.readSettings().catch(() => ({})), id);

const track = (entry: WaitingEntry) =>
  serialize(async () => {
    if (await isSwitchOn('waiting-for-reply')) {
      await NotionTweaksWaiting.saveWaiting(NotionTweaksWaiting.addWaiting(await NotionTweaksWaiting.readWaiting(), entry));
    }
  });

const stopWaiting = (id: string) =>
  serialize(async () =>
    NotionTweaksWaiting.saveWaiting((await NotionTweaksWaiting.readWaiting()).filter((entry) => entry.id !== id)),
  );

async function checkEntry(entry: WaitingEntry): Promise<WaitingEntry | undefined> {
  const { userId, spaceId } = entry;
  let { discussionId, path } = entry;
  if (!discussionId) {
    const blocks = await NotionTweaksApi.loadRecords(userId, spaceId, 'block', [entry.blockId!]);
    const threads = await NotionTweaksApi.loadRecords(userId, spaceId, 'discussion', blocks[entry.blockId!]?.discussions ?? []);
    const firstIds = Object.values(threads).flatMap((thread) => thread?.comments?.slice(0, 1) ?? []);
    const firstComments = await NotionTweaksApi.loadRecords(userId, spaceId, 'comment', firstIds);
    discussionId = NotionTweaksWaiting.newThreadOf(entry, threads, firstComments);
    if (!discussionId) {
      return undefined;
    }
    path = NotionTweaksWaiting.pathWithThread(path, discussionId);
  }
  const thread = (await NotionTweaksApi.loadRecords(userId, spaceId, 'discussion', [discussionId]))[discussionId];
  const comments = Object.values(await NotionTweaksApi.loadRecords(userId, spaceId, 'comment', thread?.comments ?? []));
  const state = NotionTweaksWaiting.threadState(entry, thread, comments, Date.now());
  return state === NotionTweaksWaiting.STATE.WAITING ? { ...entry, discussionId, path } : undefined;
}

// The requests run outside the write queue, so a scheduled comment does not wait for the check. The save keeps the
// entries that arrived during the check, and drops the entries that the user stopped during the check.
async function checkWaiting() {
  if (!(await isSwitchOn('waiting-for-reply'))) {
    return;
  }
  const checked = await NotionTweaksWaiting.readWaiting();
  const kept: WaitingEntry[] = [];
  for (const entry of checked) {
    try {
      const result = await checkEntry(entry);
      if (result) {
        kept.push(result);
      }
    } catch (error) {
      if (error instanceof NotionTweaksApi.SignedOutError) {
        return;
      }
      kept.push(entry);
    }
  }
  await serialize(async () => {
    const current = await NotionTweaksWaiting.readWaiting();
    const currentIds = new Set(current.map(({ id }) => id));
    const checkedIds = new Set(checked.map(({ id }) => id));
    const merged = [...kept.filter(({ id }) => currentIds.has(id)), ...current.filter(({ id }) => !checkedIds.has(id))];
    await NotionTweaksWaiting.saveWaiting(merged.reduce(NotionTweaksWaiting.addWaiting, [] as WaitingEntry[]));
  });
}

const enqueueSend = (id: string, onlyIfOnTime: boolean) => serialize(() => send(id, onlyIfOnTime)).catch(console.error);

async function schedule(entry: ScheduledComment) {
  const error = NotionTweaksSchedule.sendAtError(entry.sendAt, Date.now());
  if (!error) {
    await saveSchedule(NotionTweaksSchedule.addEntry(await readSchedule(), entry));
    await chrome.alarms.create(NotionTweaksSchedule.alarmName(entry.id), { when: entry.sendAt });
  }
  return { error };
}

async function reschedule({ id, sendAt }: { id: string; sendAt: number }) {
  const error = NotionTweaksSchedule.sendAtError(sendAt, Date.now());
  if (error) {
    return { error };
  }
  const list = await readSchedule();
  if (!list.some((entry) => entry.id === id)) {
    return { error: 'This comment is no longer scheduled.' };
  }
  await saveSchedule(NotionTweaksSchedule.withSendAt(list, id, sendAt));
  await chrome.alarms.create(NotionTweaksSchedule.alarmName(id), { when: sendAt });
  return { error: undefined };
}

async function send(id: string, onlyIfOnTime: boolean) {
  const list = await readSchedule();
  const entry = list.find((candidate) => candidate.id === id);
  if (!entry || (onlyIfOnTime && entry.status !== STATUS.PENDING)) {
    return;
  }
  if (onlyIfOnTime && NotionTweaksSchedule.isOverdue(entry, Date.now())) {
    await saveSchedule(NotionTweaksSchedule.withStatus(list, id, STATUS.OVERDUE));
    return;
  }
  await saveSchedule(NotionTweaksSchedule.removeEntry(list, id));
  let discussionId: string;
  try {
    discussionId = await NotionTweaksApi.postComment(entry);
  } catch (error) {
    // Without a Notion tab, the panel knows no account, so a reply cannot follow its thread.
    const hint = entry.userId === NotionTweaksApi.ANY_USER ? ` ${UNKNOWN_ACCOUNT_HINT}` : '';
    const failed = { ...entry, status: STATUS.FAILED, error: (error as Error).message + hint };
    await saveSchedule(NotionTweaksSchedule.addEntry(await readSchedule(), failed));
    return;
  }
  if (NotionTweaksWaiting.mentionsOthers(entry.richText, entry.userId)) {
    const { userId, spaceId, title, text } = entry;
    const path = NotionTweaksWaiting.pathWithThread(entry.path, discussionId);
    track({ id: crypto.randomUUID(), userId, spaceId, sentAt: Date.now(), title, path, text, discussionId }).catch(console.error);
  }
}

// An extension update clears the alarms, and a closed Chrome misses them, so each worker start checks the list.
async function resumeSchedule() {
  const stored = await readSchedule();
  const list = NotionTweaksSchedule.markOverdue(stored, Date.now());
  if (list.some((entry, index) => entry !== stored[index])) {
    await saveSchedule(list);
  }
  await Promise.all(
    list
      .filter((entry) => entry.status === STATUS.PENDING)
      .map(async ({ id, sendAt }) => {
        const name = NotionTweaksSchedule.alarmName(id);
        if (!(await chrome.alarms.get(name))) {
          await chrome.alarms.create(name, { when: sendAt });
        }
      }),
  );
  await showDecisionBadge(list);
}

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  const commentId = NotionTweaksSchedule.idOfAlarm(name);
  if (commentId) {
    enqueueSend(commentId, true);
    return;
  }
  if (name === NotionTweaksWaiting.WAITING_ALARM) {
    checkWaiting().catch(console.error);
    return;
  }
  if (name !== UNREAD_ALARM) {
    return;
  }
  const { spaceId } = await chrome.storage.local.get<{ spaceId?: string }>('spaceId');
  if (spaceId) {
    await NotionTweaksApi.updateUnreadCount(spaceId).catch(console.error);
  }
});

// The panel and the comment box button add entries here, so the worker is the only writer of a new entry.
chrome.runtime.onMessage.addListener((message: { sendNow?: string; schedule?: ScheduledComment; reschedule?: { id: string; sendAt: number }; openPage?: string; track?: WaitingEntry; stopWaiting?: string }, sender, sendResponse) => {
  if (message.openPage && sender.tab?.id !== undefined) {
    NotionTweaksApi.openPageInTab(sender.tab.id, message.openPage, true).catch(console.error);
  }
  if (message.sendNow) {
    enqueueSend(message.sendNow, false);
  }
  if (message.track) {
    track(message.track).catch(console.error);
  }
  if (message.stopWaiting) {
    stopWaiting(message.stopWaiting).catch(console.error);
  }
  if (message.schedule) {
    const entry = message.schedule;
    serialize(() => schedule(entry)).then(sendResponse, (error: Error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message.reschedule) {
    const change = message.reschedule;
    serialize(() => reschedule(change)).then(sendResponse, (error: Error) => sendResponse({ error: error.message }));
    return true;
  }
  return undefined;
});

chrome.storage.local.onChanged.addListener(({ [SCHEDULE_KEY]: change }) => {
  if (change) {
    showDecisionBadge((change.newValue as ScheduledComment[] | undefined) ?? []).catch(console.error);
  }
});

// A switch change shows or clears the toolbar count at once, instead of at the next poll.
chrome.storage.sync.onChanged.addListener(async ({ [NotionTweaksEnhancements.SETTINGS_KEY]: change }) => {
  const { spaceId } = await chrome.storage.local.get<{ spaceId?: string }>('spaceId');
  if (change && spaceId) {
    await NotionTweaksApi.updateUnreadCount(spaceId).catch(console.error);
  }
});

resumeSchedule().catch(console.error);
