import * as NotionTweaksApi from './notion-api.ts';
import * as NotionTweaksGrouping from './grouping.ts';
import * as NotionTweaksSchedule from './schedule.ts';
import * as NotionTweaksPicker from './picker.ts';
import * as NotionTweaksSettings from './settings-view.ts';
import type { InboxType, Space } from './notion-api.ts';
import type { Group, Row } from './grouping.ts';
import type { ScheduledComment } from './schedule.ts';
import type { WaitingEntry } from './waiting.ts';

export interface ReadyView {
  status: 'ready';
  groups: Group[];
  canLoadMore: boolean;
  groupErrors: Map<string, string | undefined>;
  refreshing?: boolean;
}

export type View = { status: 'loading' } | { status: 'error'; message: string } | ReadyView;

type PanelView = View & {
  inboxType: InboxType;
  unreadCount?: number;
  currentId?: string;
  spaces: Space[];
  spaceId?: string;
  scheduled: ScheduledComment[];
  waiting: WaitingEntry[];
};

export interface Handlers {
  onSettings(): void;
  onReload(): void;
  onLoadMore(): void;
  onFilter(inboxType: InboxType): void;
  onSpace(spaceId: string): void;
  onArchive(items: Row[], groupName: string): void;
  onUnarchive(items: Row[], groupName: string): void;
  onMove(item: Row, target: string): void;
  onMoveDatabase(item: Row, target: string): void;
  onRead(item: Row, groupName: string): void;
  onOpen(item: Row, groupName: string): void;
  onReply(item: Row, groupName: string): void;
  onSendNow(id: string): void;
  onCancelComment(id: string): void;
  onEditComment(entry: ScheduledComment): void;
  onStopWaiting(id: string): void;
}

type MoveOption = HTMLOptionElement & { isNewGroup?: boolean; onDatabase?: boolean };

const CONFIRM_MS = 3000;
const MIDDLE_BUTTON = 1;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SAVE_VALUE = 'save';
const FILTER_OPTIONS: { value: InboxType; label: string }[] = [
  { value: NotionTweaksApi.INBOX_TYPE.ALL, label: 'All' },
  { value: NotionTweaksApi.INBOX_TYPE.UNREAD, label: 'Unread' },
];
const collapsedGroups = new Set<string>();
let isScheduledCollapsed = false;
const root = document.getElementById('root')!;
const newGroupDialog = document.getElementById('new-group') as HTMLDialogElement;

const { el } = NotionTweaksPicker;

function age(endTime: number) {
  const elapsed = Date.now() - endTime;
  if (elapsed < HOUR_MS) {
    return `${Math.max(1, Math.round(elapsed / MINUTE_MS))}m`;
  }
  if (elapsed < DAY_MS) {
    return `${Math.round(elapsed / HOUR_MS)}h`;
  }
  if (elapsed < 7 * DAY_MS) {
    return `${Math.round(elapsed / DAY_MS)}d`;
  }
  return new Date(endTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function actorText(actors: string[]) {
  if (actors.length <= 2) {
    return actors.join(', ');
  }
  return `${actors.slice(0, 2).join(', ')} +${actors.length - 2}`;
}

function sentence(item: Row) {
  return [actorText(item.actors), item.verbs.join(', ')].filter(Boolean).join(' ');
}

// After the first click of a double click, the row under the pointer can change, so the second click does nothing.
const isRepeatClick = (event: MouseEvent) => event.detail > 1;

function rowAction(item: Row, groupName: string, { onArchive, onUnarchive }: Handlers) {
  const button = el('button', { textContent: item.archived ? 'Undo' : 'Archive' });
  button.addEventListener('click', (event) => {
    if (isRepeatClick(event)) {
      return;
    }
    if (item.archived) {
      onUnarchive([item], groupName);
    } else {
      onArchive([item], groupName);
    }
  });
  return button;
}

function flagAction(item: Row, groupName: string, { onMove }: Handlers) {
  const isFlagged = groupName === NotionTweaksGrouping.ACTION_NEEDED_GROUP;
  const button = el('button', { textContent: isFlagged ? 'No action' : 'Action' });
  button.addEventListener('click', (event) => {
    if (!isRepeatClick(event)) {
      onMove(item, isFlagged ? item.homeGroup : NotionTweaksGrouping.ACTION_NEEDED_GROUP);
    }
  });
  return button;
}

function askGroupName() {
  const input = newGroupDialog.querySelector('input')!;
  input.value = '';
  newGroupDialog.returnValue = '';
  newGroupDialog.showModal();
  return new Promise<string>((resolve) => {
    newGroupDialog.addEventListener('close', () => resolve(newGroupDialog.returnValue && input.value.trim()), {
      once: true,
    });
  });
}

const editDialog = document.getElementById('edit-time') as HTMLDialogElement;
const editError = editDialog.querySelector<HTMLElement>('.error')!;
let submitEdit = (_sendAt: number) => {};
const editPicker = NotionTweaksPicker.createPicker((sendAt) => submitEdit(sendAt));
editDialog.querySelector('.picker-slot')!.replaceWith(editPicker.element);
document.head.append(el('style', { textContent: NotionTweaksPicker.PICKER_STYLE }));

editDialog.querySelector('form')!.addEventListener('submit', (event) => {
  if (event.submitter?.getAttribute('value') === SAVE_VALUE) {
    event.preventDefault();
    submitEdit(editPicker.chosen());
  }
});

// The dialog closes after the worker accepts the time, and shows the reason when the worker refuses it.
export function askSendAt(title: string, save: (sendAt: number) => Promise<string | undefined>) {
  editDialog.querySelector('.dialog-title')!.textContent = title;
  editPicker.reset(Date.now());
  editError.hidden = true;
  submitEdit = async (sendAt) => {
    const error = await save(sendAt);
    editError.textContent = error ?? '';
    editError.hidden = !error;
    if (!error) {
      editDialog.close();
    }
  };
  editDialog.showModal();
}

function replyAction(item: Row, groupName: string, { onReply }: Handlers) {
  const button = el('button', { textContent: 'Reply', title: 'Open the thread, and write in the Notion comment box' });
  button.addEventListener('click', (event) => {
    if (!isRepeatClick(event)) {
      onReply(item, groupName);
    }
  });
  return button;
}

const moveOptions = (targets: string[], onDatabase: boolean) => [
  ...targets.map((name) => el('option', { value: name, textContent: name, onDatabase })),
  el('option', { textContent: 'New group…', isNewGroup: true, onDatabase }),
];

// ponytail: one select per row; fill the options on focus if a long list renders slowly.
function moveAction(item: Row, groupName: string, groups: Group[], { onMove, onMoveDatabase }: Handlers) {
  const pageOptions = moveOptions(NotionTweaksGrouping.moveTargets(groups, item, groupName), false);
  const select = el(
    'select',
    { ariaLabel: 'Move to a group' },
    el('option', { value: '', textContent: 'Move', hidden: true }),
    ...(item.database
      ? [
          el('optgroup', { label: 'This page' }, ...pageOptions),
          el(
            'optgroup',
            { label: `All of ${NotionTweaksGrouping.databaseGroupName(item.database)}` },
            ...moveOptions(NotionTweaksGrouping.databaseMoveTargets(groups, item), true),
          ),
        ]
      : pageOptions),
  );
  select.addEventListener('change', async () => {
    const option = select.selectedOptions[0] as MoveOption;
    const target = option.isNewGroup ? await askGroupName() : option.value;
    select.value = '';
    if (target) {
      (option.onDatabase ? onMoveDatabase : onMove)(item, target);
    }
  });
  return select;
}

function rowLink(item: Row, groupName: string, { onOpen, onRead }: Handlers) {
  const link = el('a', {
    href: NotionTweaksApi.pageUrl(item.path),
    target: '_blank',
    textContent: item.title,
  });
  link.addEventListener('click', (event) => {
    if (isRepeatClick(event)) {
      event.preventDefault();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      onRead(item, groupName);
      return;
    }
    event.preventDefault();
    onOpen(item, groupName);
  });
  link.addEventListener('auxclick', (event) => {
    if (event.button === MIDDLE_BUTTON) {
      onRead(item, groupName);
    }
  });
  return link;
}

function groupAction(group: Group, { onArchive, onUnarchive }: Handlers) {
  const button = el('button', { textContent: group.activeCount ? 'Archive' : 'Undo' });
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isRepeatClick(event)) {
      return;
    }
    if (!group.activeCount) {
      onUnarchive(group.items, group.name);
      return;
    }
    if (confirmTimer) {
      clearTimeout(confirmTimer);
      onArchive(
        group.items.filter((item) => !item.archived),
        group.name,
      );
      return;
    }
    button.textContent = `Archive ${group.activeCount}?`;
    confirmTimer = setTimeout(() => {
      confirmTimer = undefined;
      button.textContent = 'Archive';
    }, CONFIRM_MS);
  });
  return button;
}

function rowClass(item: Row, currentId: string | undefined) {
  const state = item.archived ? 'archived' : item.unreadIds.length ? 'unread' : '';
  return `${state} ${item.id === currentId ? 'current' : ''}`.trim();
}

function row(item: Row, groupName: string, view: PanelView & ReadyView, handlers: Handlers) {
  const preview = item.preview ? [el('p', { className: 'preview', textContent: item.preview })] : [];
  const canReply = Boolean(item.discussionId && !item.archived);
  return el(
    'li',
    { className: `${rowClass(item, view.currentId)} ${canReply ? 'can-reply' : ''}`.trim() },
    el(
      'div',
      { className: 'row' },
      rowLink(item, groupName, handlers),
      el('span', { className: 'age', textContent: age(item.endTime) }),
      el(
        'div',
        { className: 'row-actions' },
        rowAction(item, groupName, handlers),
        ...(item.archived
          ? []
          : [flagAction(item, groupName, handlers), moveAction(item, groupName, view.groups, handlers)]),
        ...(canReply ? [replyAction(item, groupName, handlers)] : []),
      ),
    ),
    el('small', { textContent: sentence(item) }),
    ...preview,
  );
}

function groupSection(group: Group, view: PanelView & ReadyView, handlers: Handlers) {
  const details = el(
    'details',
    {
      open: !collapsedGroups.has(group.name),
      className: group.name === NotionTweaksGrouping.ACTION_NEEDED_GROUP ? 'action-needed' : '',
    },
    el(
      'summary',
      {},
      el('span', { textContent: group.name }),
      el('span', {
        className: 'count',
        textContent: group.activeCount ? `${group.unread} unread, ${group.activeCount}` : 'Archived',
      }),
      groupAction(group, handlers),
    ),
  );
  details.addEventListener('toggle', () => {
    if (details.open) {
      collapsedGroups.delete(group.name);
    } else {
      collapsedGroups.add(group.name);
    }
  });
  const error = view.groupErrors.get(group.name);
  if (error) {
    details.append(el('p', { className: 'error', textContent: error }));
  }
  details.append(el('ul', {}, ...group.items.map((item) => row(item, group.name, view, handlers))));
  return details;
}

const sendTime = (sendAt: number) =>
  new Date(sendAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function scheduledStatus({ status, sendAt, error }: ScheduledComment) {
  if (status === NotionTweaksSchedule.STATUS.OVERDUE) {
    return `Not sent at ${sendTime(sendAt)}, because Chrome was closed`;
  }
  return status === NotionTweaksSchedule.STATUS.FAILED ? `Not sent: ${error}` : `Sends ${sendTime(sendAt)}`;
}

function scheduledRow(entry: ScheduledComment, { onSendNow, onCancelComment, onEditComment }: Handlers) {
  const link = el('a', { href: NotionTweaksApi.pageUrl(entry.path), target: '_blank', textContent: entry.title });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    NotionTweaksApi.openPage(entry.path).catch(console.error);
  });
  const cancel = el('button', { textContent: 'Cancel' });
  cancel.addEventListener('click', () => onCancelComment(entry.id));
  const sendNow = el('button', { textContent: 'Send now' });
  sendNow.addEventListener('click', () => onSendNow(entry.id));
  const edit = el('button', { textContent: 'Edit', title: 'Change the send time' });
  edit.addEventListener('click', () => onEditComment(entry));
  const actions = entry.status === NotionTweaksSchedule.STATUS.PENDING ? [edit, cancel] : [sendNow, edit, cancel];
  return el(
    'li',
    { className: entry.status },
    el('div', { className: 'row' }, link, el('div', { className: 'row-actions' }, ...actions)),
    el('small', { textContent: scheduledStatus(entry) }),
    el('p', { className: 'preview', textContent: entry.text }),
  );
}

function scheduledSection(scheduled: ScheduledComment[], handlers: Handlers) {
  if (!scheduled.length) {
    return [];
  }
  const details = el(
    'details',
    { open: !isScheduledCollapsed, className: 'scheduled' },
    el('summary', {}, el('span', { textContent: 'Scheduled' }), el('span', { className: 'count', textContent: String(scheduled.length) })),
    el('ul', {}, ...scheduled.map((entry) => scheduledRow(entry, handlers))),
  );
  details.addEventListener('toggle', () => {
    isScheduledCollapsed = !details.open;
  });
  return [details];
}

let isWaitingCollapsed = false;

function waitingRow(entry: WaitingEntry, { onStopWaiting }: Handlers) {
  const link = el('a', { href: NotionTweaksApi.pageUrl(entry.path), target: '_blank', textContent: entry.title });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    NotionTweaksApi.openPage(entry.path).catch(console.error);
  });
  const stop = el('button', { textContent: 'Stop', title: 'Stop waiting for a reply in this thread' });
  stop.addEventListener('click', () => onStopWaiting(entry.id));
  return el(
    'li',
    {},
    el('div', { className: 'row' }, link, el('div', { className: 'row-actions' }, stop)),
    el('small', { textContent: `Sent ${Math.floor((Date.now() - entry.sentAt) / DAY_MS)} days ago, no reply yet` }),
    el('p', { className: 'preview', textContent: entry.text }),
  );
}

function waitingSection(waiting: WaitingEntry[], handlers: Handlers) {
  if (!waiting.length) {
    return [];
  }
  const details = el(
    'details',
    { open: !isWaitingCollapsed, className: 'waiting' },
    el('summary', {}, el('span', { textContent: 'Waiting for a reply' }), el('span', { className: 'count', textContent: String(waiting.length) })),
    el('ul', {}, ...waiting.map((entry) => waitingRow(entry, handlers))),
  );
  details.addEventListener('toggle', () => {
    isWaitingCollapsed = !details.open;
  });
  return [details];
}

function body(view: PanelView, handlers: Handlers) {
  if (view.status === 'loading') {
    return [el('p', { textContent: 'Loading…' })];
  }
  if (view.status === 'error') {
    return [el('p', { className: 'error', textContent: view.message })];
  }
  const sections: HTMLElement[] = view.groups.map((group) => groupSection(group, view, handlers));
  if (view.canLoadMore) {
    const loadMore = el('button', { textContent: 'Load more' });
    loadMore.addEventListener('click', handlers.onLoadMore);
    sections.push(loadMore);
  }
  return sections.length ? sections : [el('p', { textContent: 'No notifications.' })];
}

function choiceSelect<T extends string>(
  props: Partial<HTMLSelectElement>,
  options: { value: T; label: string }[],
  value: T,
  onChange: (value: T) => void,
) {
  const select = el(
    'select',
    props,
    ...options.map(({ value: optionValue, label }) => el('option', { value: optionValue, textContent: label })),
  );
  select.value = value;
  select.addEventListener('change', () => onChange(select.value as T));
  return select;
}

const spaceSelect = (spaces: Space[], spaceId: string | undefined, onSpace: (spaceId: string) => void) =>
  spaces.length < 2
    ? []
    : [
        choiceSelect(
          { ariaLabel: 'Workspace', className: 'space' },
          spaces.map(({ id, name }) => ({ value: id, label: name })),
          spaceId ?? '',
          onSpace,
        ),
      ];

export function render(view: PanelView, handlers: Handlers) {
  const reload = el('button', { textContent: 'Reload' });
  reload.addEventListener('click', handlers.onReload);
  const settings = el('button', { textContent: '⚙︎', title: 'Settings', ariaLabel: 'Settings' });
  settings.addEventListener('click', handlers.onSettings);
  const scrollTop = root.querySelector('.panel')?.scrollTop ?? 0;
  const panel = el(
    'div',
    { className: 'panel' },
    el(
      'header',
      {},
      el(
        'strong',
        {},
        view.status === 'ready' && view.refreshing ? 'Updating…' : 'Inbox',
        el('span', {
          className: 'badge',
          title: 'Unread notifications',
          textContent: String(view.unreadCount ?? ''),
          hidden: !view.unreadCount,
        }),
      ),
      ...spaceSelect(view.spaces, view.spaceId, handlers.onSpace),
      choiceSelect({ ariaLabel: 'Status' }, FILTER_OPTIONS, view.inboxType, handlers.onFilter),
      reload,
      settings,
    ),
    ...scheduledSection(view.scheduled, handlers),
    ...waitingSection(view.waiting, handlers),
    ...body(view, handlers),
  );
  root.replaceChildren(panel);
  panel.scrollTop = scrollTop;
}

// Updates only the badge: a full render during a click would replace the button under the pointer and lose the click.
export function showUnreadCount(count: number | undefined) {
  const badge = root.querySelector<HTMLElement>('.badge');
  if (badge) {
    badge.textContent = String(count ?? '');
    badge.hidden = !count;
  }
}

// Swaps only the workspace menu, so the rows under the pointer stay in place.
export function showSpaces(spaces: Space[], spaceId: string | undefined, onSpace: (spaceId: string) => void) {
  root.querySelector('header .space')?.remove();
  root.querySelector('header strong')?.after(...spaceSelect(spaces, spaceId, onSpace));
}

// A full render replaces the element under the pointer or in focus.
export const isBusy = () =>
  root.matches(':hover') ||
  newGroupDialog.open ||
  NotionTweaksSettings.isOpen() ||
  editDialog.open ||
  (document.hasFocus() && document.activeElement instanceof HTMLSelectElement);
