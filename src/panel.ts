import * as NotionTweaksApi from './notion-api.ts';
import * as NotionTweaksGrouping from './grouping.ts';
import * as NotionTweaksSchedule from './schedule.ts';
import * as NotionTweaksPicker from './picker.ts';
import * as NotionTweaksSettings from './settings-view.ts';
import * as NotionTweaksKeys from './keys.ts';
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
  showTip?: boolean;
  // One list of every row, without the group sections.
  flat?: boolean;
  // The comment leads the row, and the page title goes below it.
  messageFirst?: boolean;
  // An archived row stays, dimmed, until Reload, instead of folding away.
  keepArchived?: boolean;
};

export interface Handlers {
  onDismissTip(): void;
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
  onUnread(item: Row, groupName: string): void;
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
// The closed groups and sections, by name. The panel keeps them between visits.
const collapsedGroups = new Set<string>();
const COLLAPSED_KEY = 'collapsedSections';
const root = document.getElementById('root')!;
const newGroupDialog = document.getElementById('new-group') as HTMLDialogElement;

const { el } = NotionTweaksPicker;
// The row that the last flag or move sent to another group. The next render shows the row there.
let movedId: string | undefined;

// One stroke style for every icon: 16px, 1.5px round strokes, drawn from currentColor.
const ICONS = {
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  archive: '<rect x="2" y="3" width="12" height="3" rx="1"/><path d="M3 6v6.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 9h3"/>',
  flag: '<path d="M3.5 14V2.5M3.5 3h8l-1.75 3 1.75 3h-8"/>',
  unflag: '<path d="M3.5 14V2.5M3.5 3h8l-1.75 3 1.75 3h-8M2 2l12 12"/>',
  move: '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/><path d="M6.5 9h4M9 7l1.5 2L9 11"/>',
  reply: '<path d="M6 4 2.5 7.5 6 11"/><path d="M2.5 7.5H9a4.5 4.5 0 0 1 4.5 4.5v.5"/>',
  reload: '<path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2v3h-3"/>',
  // The Lucide gear on a 24 grid, scaled to 16, with a wider stroke that draws 1.5 after the scale.
  settings:
    '<g transform="scale(0.6667)" stroke-width="2.25"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></g>',
};

function icon(name: keyof typeof ICONS) {
  const span = el('span', { className: 'icon', ariaHidden: 'true' });
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

// A square button that shows an icon, and names its action for the tooltip and the screen reader.
// The tooltip also names the shortcut key, so the keys can be learned with the mouse.
function iconButton(name: keyof typeof ICONS, label: string, key?: string) {
  const button = el('button', { className: 'icon-button', ariaLabel: label }, icon(name));
  // The shortcut keys find the button by its action.
  button.dataset.action = name;
  button.dataset.tip = key ? `${label} (${key})` : label;
  return button;
}

const ARCHIVED_ROW_MS = 2000;
const UNDO_BAR_MS = 10000;
const SAME_ARCHIVE_MS = 100;
// The time when each row showed as archived, so a render does not restart the countdown of the row.
const archivedAt = new Map<string, number>();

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
  const button = item.archived ? el('button', { textContent: 'Undo' }) : iconButton('archive', 'Archive', 'e');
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
  const button = isFlagged ? iconButton('unflag', 'No action needed', 'f') : iconButton('flag', 'Action needed', 'f');
  button.addEventListener('click', (event) => {
    if (!isRepeatClick(event)) {
      movedId = item.id;
      onMove(item, isFlagged ? item.homeGroup : NotionTweaksGrouping.ACTION_NEEDED_GROUP);
    }
  });
  return button;
}

// A name that the Move menu already offers would join that group, so the dialog points to the menu instead.
function askGroupName(moving: string, taken: string[]) {
  newGroupDialog.querySelector('label')!.textContent = `New group for ${moving}`;
  const input = newGroupDialog.querySelector('input')!;
  input.value = '';
  input.setCustomValidity('');
  input.oninput = () => {
    const name = input.value.trim();
    if (name === NotionTweaksGrouping.ACTION_NEEDED_GROUP) {
      input.setCustomValidity('Use the flag button to mark a row for action.');
    } else {
      input.setCustomValidity(taken.includes(name) ? `“${name}” is in the Move menu. Select it there.` : '');
    }
  };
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
export function askSendAt(entry: ScheduledComment, save: (sendAt: number) => Promise<string | undefined>) {
  editDialog
    .querySelector('.dialog-title')!
    .replaceChildren(entry.title, el('small', { textContent: scheduledStatus(entry) }));
  editPicker.reset(Date.now(), entry.sendAt);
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

function readDot(item: Row, groupName: string, { onRead, onUnread }: Handlers) {
  const isUnread = item.unreadIds.length > 0;
  const label = isUnread ? 'Mark as read' : 'Mark as unread';
  const button = el('button', { className: 'read-dot', ariaLabel: label, tabIndex: -1 });
  button.dataset.tip = `${label} (u)`;
  button.addEventListener('click', (event) => {
    if (!isRepeatClick(event)) {
      (isUnread ? onRead : onUnread)(item, groupName);
    }
  });
  return button;
}

// The dot already says that one comment or update is new, so a number shows from two.
function unreadBadge(item: Row) {
  const count = NotionTweaksGrouping.unreadMessages(item);
  return count > 1 && !item.archived
    ? [el('span', { className: 'unread-messages', role: 'img', ariaLabel: `${count} unread comments and updates`, title: `${count} unread comments and updates`, textContent: String(count) })]
    : [];
}

function replyAction(item: Row, groupName: string, { onReply }: Handlers) {
  const button = iconButton('reply', 'Reply: open the thread, and write in the Notion comment box', 'r');
  button.addEventListener('click', (event) => {
    if (!isRepeatClick(event)) {
      onReply(item, groupName);
    }
  });
  return button;
}

// The menu shows the current group with a check, and marks the group that the rows return to.
const moveOptions = (targets: string[], onDatabase: boolean, current: string, usual: string) => [
  el('option', { textContent: `✓ ${current}`, disabled: true }),
  ...targets.map((name) =>
    el('option', { value: name, textContent: name === usual ? `${name} (usual group)` : name, onDatabase }),
  ),
  el('option', { textContent: 'New group…', isNewGroup: true, onDatabase }),
];

// ponytail: one select per row; fill the options on focus if a long list renders slowly.
function moveAction(item: Row, groupName: string, groups: Group[], { onMove, onMoveDatabase }: Handlers) {
  const pageTargets = NotionTweaksGrouping.moveTargets(groups, item, groupName);
  const databaseTargets = item.database ? NotionTweaksGrouping.databaseMoveTargets(groups, item) : [];
  const pageOptions = moveOptions(pageTargets, false, groupName, item.homeGroup);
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
            ...moveOptions(databaseTargets, true, item.homeGroup, NotionTweaksGrouping.databaseGroupName(item.database)),
          ),
        ]
      : pageOptions),
  );
  select.addEventListener('change', async () => {
    const option = select.selectedOptions[0] as MoveOption;
    const moving = option.onDatabase ? `all of ${NotionTweaksGrouping.databaseGroupName(item.database!)}` : `“${item.title}”`;
    const taken = option.onDatabase ? [...databaseTargets, item.homeGroup] : [...pageTargets, groupName];
    const target = option.isNewGroup ? await askGroupName(moving, taken) : option.value;
    select.value = '';
    if (target) {
      movedId = item.id;
      (option.onDatabase ? onMoveDatabase : onMove)(item, target);
    }
  });
  const wrapper = el('span', { className: 'icon-button icon-select' }, icon('move'), select);
  wrapper.dataset.tip = 'Move to a group (v)';
  return wrapper;
}

// A click opens the page at the notification and keeps the focus in the panel, so the keys go on working. Reply puts the caret in the comment box.
function rowLink(item: Row, groupName: string, { onOpen, onRead }: Handlers, ...content: (Node | string)[]) {
  const link = el('a', { href: NotionTweaksApi.pageUrl(item.path), target: '_blank' }, ...content);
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
  const button = el('button', { className: 'group-action', textContent: group.activeCount ? 'Archive' : 'Undo' });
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
    button.classList.add('confirm');
    confirmTimer = setTimeout(() => {
      confirmTimer = undefined;
      button.textContent = 'Archive';
      button.classList.remove('confirm');
    }, CONFIRM_MS);
  });
  return button;
}

// A row's actions take one Tab stop, and the left and right arrows move between them.
function toolbar(...controls: HTMLElement[]) {
  const bar = el('div', { className: 'row-actions', role: 'toolbar', ariaLabel: 'Row actions' }, ...controls);
  const focusable = [...bar.querySelectorAll<HTMLElement>('button, select')];
  focusable.forEach((control, index) => (control.tabIndex = index ? -1 : 0));
  bar.addEventListener('keydown', (event) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const index = focusable.indexOf(event.target as HTMLElement);
    if (!by || index === -1) {
      return;
    }
    event.preventDefault();
    const next = focusable[(index + by + focusable.length) % focusable.length];
    focusable.forEach((control) => (control.tabIndex = control === next ? 0 : -1));
    next.focus();
  });
  return bar;
}

function rowClass(item: Row, currentId: string | undefined) {
  const state = item.archived ? 'archived' : item.unreadIds.length ? 'unread' : '';
  return `${state} ${item.id === currentId ? 'current' : ''}`.trim();
}

// The reader's own name stands out in the comment.
function previewText(item: Row) {
  const parts = item.mention ? item.preview!.split(item.mention) : [item.preview!];
  return parts.flatMap((part, index) => (index ? [el('mark', { textContent: item.mention }), part] : [part]));
}

function row(item: Row, groupName: string, view: PanelView & ReadyView, handlers: Handlers) {
  const messageFirst = Boolean(view.messageFirst && item.preview);
  const preview = item.preview && !messageFirst ? [el('p', { className: 'preview' }, ...previewText(item))] : [];
  const where = view.flat && groupName !== NotionTweaksGrouping.ACTION_NEEDED_GROUP ? ` · ${groupName}` : '';
  const link = messageFirst
    ? rowLink(item, groupName, handlers, el('span', { className: 'who', textContent: `${actorText(item.actors) || item.title}: ` }), ...previewText(item))
    : rowLink(item, groupName, handlers, item.title);
  // The comment above already says who commented, so only the other verbs follow the title.
  const otherVerbs = item.verbs.filter((verb) => verb !== 'commented');
  const detail = messageFirst ? [item.title, otherVerbs.join(', ')].filter(Boolean).join(' · ') + where : `${sentence(item)}${where}`;
  const li = el(
    'li',
    { className: `${rowClass(item, view.currentId)} ${messageFirst ? 'message-first' : ''}`.trim() },
    ...(item.archived ? [] : [readDot(item, groupName, handlers)]),
    el(
      'div',
      { className: 'row' },
      link,
      ...unreadBadge(item),
      el('span', { className: 'age', textContent: age(item.endTime) }),
      toolbar(
        rowAction(item, groupName, handlers),
        ...(item.archived
          ? []
          : [
              flagAction(item, groupName, handlers),
              moveAction(item, groupName, view.groups, handlers),
            ]),
        ...(item.discussionId && !item.archived ? [replyAction(item, groupName, handlers)] : []),
      ),
    ),
    el('small', { textContent: detail }),
    ...preview,
  );
  li.dataset.id = item.id;
  // The row hides after a few seconds, and a render shows it again only for the rest of that time.
  if (item.archived) {
    const since = archivedAt.get(item.id) ?? Date.now();
    archivedAt.set(item.id, since);
    li.classList.toggle('stays', Boolean(view.keepArchived));
    li.style.animationDelay = `${since + ARCHIVED_ROW_MS - Date.now()}ms`;
  } else {
    archivedAt.delete(item.id);
  }
  return li;
}

// Action needed stays on top as its own group, so a flagged row does not get lost among the others.
function flatList(view: PanelView & ReadyView, handlers: Handlers) {
  const isFlagged = (group: Group) => group.name === NotionTweaksGrouping.ACTION_NEEDED_GROUP;
  const flagged = view.groups.filter(isFlagged).map((group) => groupSection(group, view, handlers));
  const rows = NotionTweaksGrouping.allRows(view.groups.filter((group) => !isFlagged(group)));
  const errors = [...view.groupErrors.entries()].filter(([name, error]) => error && name !== NotionTweaksGrouping.ACTION_NEEDED_GROUP);
  const active = rows.filter(({ item }) => !item.archived);
  // Below Action needed, a header marks where the other rows start.
  const heading = flagged.length && rows.length
    ? [
        el(
          'div',
          { className: 'list-heading' },
          el('span', { className: 'name', textContent: 'Inbox' }),
          el('span', {
            className: 'count',
            textContent: active.length ? `${active.filter(({ item }) => item.unreadIds.length).length} unread of ${active.length}` : 'Archived',
          }),
        ),
      ]
    : [];
  return [
    ...flagged,
    ...heading,
    ...errors.map(([, error]) => el('p', { className: 'error', textContent: error! })),
    ...(rows.length ? [el('ul', { className: 'flat' }, ...rows.map(({ item, groupName }) => row(item, groupName, view, handlers)))] : []),
  ];
}

// The last archived row keeps an Undo at the bottom of the panel after the row folds, for a while longer.
function undoBar(view: PanelView & ReadyView, handlers: Handlers) {
  if (view.keepArchived) {
    return [];
  }
  const archived = view.groups.flatMap((group) =>
    group.items.filter((item) => item.archived && archivedAt.has(item.id)).map((item) => ({ item, groupName: group.name })),
  );
  const [last, before] = archived.sort((a, b) => archivedAt.get(b.item.id)! - archivedAt.get(a.item.id)!);
  // Rows archived together are a group, and its header has the Undo for all of them.
  if (!last || (before && archivedAt.get(last.item.id)! - archivedAt.get(before.item.id)! < SAME_ARCHIVE_MS)) {
    return [];
  }
  const undo = el('button', { textContent: 'Undo' });
  undo.addEventListener('click', () => handlers.onUnarchive([last.item], last.groupName));
  const bar = el('div', { className: 'undo-bar', role: 'status' }, el('p', { textContent: `Archived “${last.item.title}”.` }), undo);
  bar.style.animationDelay = `${archivedAt.get(last.item.id)! + UNDO_BAR_MS - Date.now()}ms`;
  return [bar];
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
      el('span', { className: 'name', textContent: group.name }),
      el('span', {
        className: 'count',
        textContent: group.activeCount ? `${group.unread} unread of ${group.activeCount}` : 'Archived',
      }),
      groupAction(group, handlers),
    ),
  );
  keepCollapsed(details, group.name);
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

function pageLink(title: string, path: string) {
  const link = el('a', { href: NotionTweaksApi.pageUrl(path), target: '_blank', textContent: title });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    NotionTweaksApi.openPage(path).catch(console.error);
  });
  return link;
}

function keepCollapsed(details: HTMLDetailsElement, name: string) {
  details.addEventListener('toggle', () => {
    // An open section also fires this event when a render adds it.
    if (details.open !== collapsedGroups.has(name)) {
      return;
    }
    if (details.open) {
      collapsedGroups.delete(name);
    } else {
      collapsedGroups.add(name);
    }
    chrome.storage.local.set({ [COLLAPSED_KEY]: [...collapsedGroups] }).catch(console.error);
  });
}

export async function readCollapsed() {
  const { [COLLAPSED_KEY]: names = [] } = await chrome.storage.local.get<Record<string, string[]>>(COLLAPSED_KEY);
  names.forEach((name) => collapsedGroups.add(name));
}

function listSection(label: string, className: string, rows: HTMLElement[]) {
  if (!rows.length) {
    return [];
  }
  const key = `section:${className}`;
  const details = el(
    'details',
    { open: !collapsedGroups.has(key), className },
    el('summary', {}, el('span', { className: 'name', textContent: label }), el('span', { className: 'count', textContent: String(rows.length) })),
    el('ul', {}, ...rows),
  );
  keepCollapsed(details, key);
  return [details];
}

function scheduledRow(entry: ScheduledComment, { onSendNow, onCancelComment, onEditComment }: Handlers) {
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
    el('div', { className: 'row' }, pageLink(entry.title, entry.path), toolbar(...actions)),
    el('small', { textContent: scheduledStatus(entry) }),
    el('p', { className: 'preview', textContent: entry.text }),
  );
}

const scheduledSection = (scheduled: ScheduledComment[], handlers: Handlers) =>
  listSection('Scheduled', 'scheduled', scheduled.map((entry) => scheduledRow(entry, handlers)));

function waitingRow(entry: WaitingEntry, { onStopWaiting }: Handlers) {
  const stop = el('button', { textContent: 'Stop waiting', title: 'Stop waiting for a reply in this thread' });
  stop.addEventListener('click', () => onStopWaiting(entry.id));
  return el(
    'li',
    {},
    el('div', { className: 'row' }, pageLink(entry.title, entry.path), toolbar(stop)),
    el('small', { textContent: `Sent ${Math.floor((Date.now() - entry.sentAt) / DAY_MS)} days ago, no reply yet` }),
    el('p', { className: 'preview', textContent: entry.text }),
  );
}

const waitingSection = (waiting: WaitingEntry[], handlers: Handlers) =>
  listSection('Waiting for a reply', 'waiting', waiting.map((entry) => waitingRow(entry, handlers)));

function body(view: PanelView, handlers: Handlers) {
  if (view.status === 'loading') {
    return [el('p', { className: 'notice', textContent: 'Loading…' })];
  }
  if (view.status === 'error') {
    const retry = el('button', { textContent: 'Try again' });
    retry.addEventListener('click', handlers.onReload);
    return [el('div', { className: 'notice' }, el('p', { className: 'error', textContent: view.message }), retry)];
  }
  const sections: HTMLElement[] = view.flat ? flatList(view, handlers) : view.groups.map((group) => groupSection(group, view, handlers));
  if (view.showTip && sections.length) {
    const close = iconButton('close', 'Hide this tip');
    close.addEventListener('click', handlers.onDismissTip);
    const text = 'Point to a row to flag it for action, move it to a group, reply, or archive it. Select the dot at the start of a row, or press u, to mark it read or unread. Press ? for the keyboard shortcuts.';
    sections.unshift(el('div', { className: 'tip' }, el('p', { textContent: text }), close));
  }
  if (view.canLoadMore) {
    const loadMore = el('button', { className: 'load-more', textContent: 'Load more' });
    loadMore.addEventListener('click', handlers.onLoadMore);
    sections.push(loadMore);
  }
  if (sections.length) {
    return [...sections, ...undoBar(view, handlers)];
  }
  if (view.inboxType !== NotionTweaksApi.INBOX_TYPE.UNREAD) {
    return [el('p', { className: 'notice', textContent: 'No notifications.' })];
  }
  const showAll = el('button', { textContent: 'Show all' });
  showAll.addEventListener('click', () => handlers.onFilter(NotionTweaksApi.INBOX_TYPE.ALL));
  return [el('div', { className: 'notice' }, el('p', { textContent: 'No unread notifications.' }), showAll)];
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
  const reload = iconButton('reload', 'Reload');
  reload.addEventListener('click', handlers.onReload);
  const settings = iconButton('settings', 'Settings');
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
  NotionTweaksKeys.showSelection(root);
  panel.scrollTop = scrollTop;
  const moved = [...panel.querySelectorAll<HTMLElement>('li[data-id]')].find((li) => li.dataset.id === movedId);
  movedId = undefined;
  moved?.classList.add('moved');
  moved?.scrollIntoView({ block: 'nearest' });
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
