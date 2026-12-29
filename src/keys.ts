export type KeyAction = 'next' | 'previous' | 'openNext' | 'openPrevious' | 'archive' | 'undo' | 'flag' | 'move' | 'reply' | 'unread' | 'filter' | 'help' | 'open';

// The help dialog lists the shortcuts in this order.
export const SHORTCUTS: { keys: string[]; action: KeyAction; label: string }[] = [
  { keys: ['j', 'ArrowDown'], action: 'next', label: 'Next row' },
  { keys: ['k', 'ArrowUp'], action: 'previous', label: 'Previous row' },
  { keys: ['n'], action: 'openNext', label: 'Open the next row' },
  { keys: ['p'], action: 'openPrevious', label: 'Open the previous row' },
  { keys: ['Enter', 'o'], action: 'open', label: 'Open the page' },
  { keys: ['e'], action: 'archive', label: 'Archive' },
  { keys: ['z'], action: 'undo', label: 'Undo the last archive' },
  { keys: ['f'], action: 'flag', label: 'Action needed, on or off' },
  { keys: ['v'], action: 'move', label: 'Move to a group' },
  { keys: ['r'], action: 'reply', label: 'Reply' },
  { keys: ['u'], action: 'unread', label: 'Mark as unread or read' },
  { keys: ['U'], action: 'filter', label: 'Show unread or all' },
  { keys: ['?'], action: 'help', label: 'This list' },
];

const ACTIONS = new Map(SHORTCUTS.flatMap(({ keys, action }) => keys.map((key) => [key, action] as const)));

// A Greek or other non-Latin layout types another letter, so such a letter falls back to its place on the keyboard.
// A Latin layout such as AZERTY keeps its own letters. Shift alone picks the case, so Caps Lock does not turn u into Shift+U.
export function keyOf({ key, code, shiftKey }: { key: string; code: string; shiftKey: boolean }) {
  const letter = /^Key[A-Z]$/.test(code) && /^[^\x00-\x7f]$/u.test(key) ? code.slice(3) : key;
  if (/^[a-z]$/i.test(letter)) {
    return shiftKey ? letter.toUpperCase() : letter.toLowerCase();
  }
  if (ACTIONS.has(key)) {
    return key;
  }
  return code === 'Slash' && shiftKey ? '?' : key;
}

export const actionFor = (key: string) => ACTIONS.get(key);

// A held key moves through the rows. Every other action runs once, so a held e does not archive row after row.
export const repeats = (action: KeyAction) => action === 'next' || action === 'previous';

// The first step selects the first row, and a step past either end stays on the last or the first row.
export function step(index: number, count: number, by: number) {
  if (index < 0) {
    return count ? 0 : -1;
  }
  return Math.min(count - 1, Math.max(0, index + by));
}

// The row that takes the selection after an archive: the next one that is not archived itself and waiting to fold, or after the last
// row, the one before.
export function idAfter(rows: { id: string; archived: boolean }[], id: string) {
  const index = rows.findIndex((row) => row.id === id);
  const open = (row: { archived: boolean }) => !row.archived;
  return index === -1 ? undefined : (rows.slice(index + 1).find(open) ?? rows.slice(0, index).findLast(open))?.id;
}

const KEY_NAMES: Record<string, string> = { ArrowDown: '↓', ArrowUp: '↑', U: 'Shift+U' };

const TYPING = 'input, textarea, select, [contenteditable]';
let selectedId: string | undefined;
let lastArchivedId: string | undefined;
let isPaused = false;

// A folded archived row has no height, and the keys skip it.
const inboxRows = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('details[open] > ul > li[data-id], ul.flat > li[data-id]')].filter((row) => row.offsetHeight > 0);
const rowById = (root: HTMLElement, id: string | undefined) =>
  inboxRows(root).find((row) => row.dataset.id === id);

// A render replaces every row, so the panel calls this after each render to mark the selected row again.
export function showSelection(root: HTMLElement) {
  rowById(root, selectedId)?.classList.add('selected');
}

// The id is kept, because an archive or a flag renders the list again while the key is handled.
function select(root: HTMLElement, row: HTMLElement | undefined, scroll = true) {
  root.querySelector('li.selected')?.classList.remove('selected');
  selectedId = row?.dataset.id;
  showSelection(root);
  if (scroll) {
    rowById(root, selectedId)?.scrollIntoView({ block: 'nearest' });
  }
}

const press = (row: HTMLElement | undefined, selector: string) => row?.querySelector<HTMLElement>(selector)?.click();

function run(action: KeyAction, root: HTMLElement, help: HTMLDialogElement) {
  const row = rowById(root, selectedId);
  // The moves skip the archived rows, but start from the selected row, also when it is archived itself.
  const rows = inboxRows(root).filter((candidate) => candidate === row || !candidate.classList.contains('archived'));
  switch (action) {
    case 'next':
    case 'previous':
    case 'openNext':
    case 'openPrevious': {
      const forward = action === 'next' || action === 'openNext';
      const target = rows[step(row ? rows.indexOf(row) : -1, rows.length, forward ? 1 : -1)];
      select(root, target);
      if (action === 'openNext' || action === 'openPrevious') {
        press(target, '.row > a');
      }
      return;
    }
    case 'open':
      press(row, '.row > a');
      return;
    case 'archive':
      if (row && !row.classList.contains('archived')) {
        press(row, '[data-action="archive"]');
      }
      return;
    case 'undo':
      // Only an archived row has Undo first. After an Undo by click, the first button of the row is Archive again.
      press(root.querySelector<HTMLElement>(`li.archived[data-id="${lastArchivedId}"]`) ?? undefined, '.row-actions > button');
      lastArchivedId = undefined;
      return;
    case 'flag':
      press(row, '[data-action="flag"], [data-action="unflag"]');
      return;
    case 'move': {
      const menu = row?.querySelector<HTMLSelectElement>('.icon-select select');
      menu?.focus();
      menu?.showPicker();
      return;
    }
    case 'reply':
      press(row, '[data-action="reply"]');
      return;
    case 'unread':
      press(row, '.read-dot');
      return;
    case 'filter': {
      const filter = root.querySelector<HTMLSelectElement>('header select[aria-label="Status"]');
      if (filter) {
        filter.selectedIndex = 1 - filter.selectedIndex;
        filter.dispatchEvent(new Event('change'));
      }
      return;
    }
    case 'help':
      help.showModal();
  }
}

function fillHelp(help: HTMLDialogElement) {
  help.querySelector('.shortcuts')!.replaceChildren(
    ...SHORTCUTS.flatMap(({ keys, label }) => {
      const term = document.createElement('dt');
      term.append(
        ...keys.map((key) => Object.assign(document.createElement('kbd'), { textContent: KEY_NAMES[key] ?? key })),
      );
      return [term, Object.assign(document.createElement('dd'), { textContent: label })];
    }),
  );
}

// A letter on a Move menu that has the focus but is closed would pick a group and move the row.
const isClosedMenu = (target: HTMLElement, key: string) => target.matches('.icon-select select:not(:open)') && /^[a-z]$/i.test(key);

export function startKeys(root: HTMLElement, help: HTMLDialogElement, opensAfterArchive: () => boolean) {
  fillHelp(help);
  document.addEventListener('pointerdown', () => (isPaused = false), true);
  addEventListener('focus', () => (isPaused = false));
  document.addEventListener('keydown', (event) => {
    const key = keyOf(event);
    const action = actionFor(key);
    const target = event.target as HTMLElement;
    if (isPaused) {
      return;
    }
    if (isClosedMenu(target, key)) {
      event.preventDefault();
      target.blur();
    }
    // Escape closes a Move menu but keeps it in focus, where the letter keys would pick a group.
    if (event.key === 'Escape' && target instanceof HTMLSelectElement) {
      target.blur();
      return;
    }
    if (
      !action ||
      (event.repeat && !repeats(action)) ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.isComposing ||
      (document.activeElement === target && target.closest(TYPING)) ||
      document.querySelector('dialog[open]')
    ) {
      return;
    }
    // Enter on a focused button, group header, or link keeps its own meaning. On a row title, that opens the row.
    if (event.key === 'Enter' && target.closest('button, summary, a')) {
      return;
    }
    event.preventDefault();
    run(action, root, help);
  });
  // The row in focus or under the pointer takes the keys, without a scroll that would move the rows under the pointer.
  const take = (row: HTMLElement | null) => {
    if (row && row.dataset.id !== selectedId) {
      select(root, row, false);
    }
  };
  // Tab to a row title selects its row, so the keys act on the row in focus.
  root.addEventListener('focusin', (event) => take((event.target as HTMLElement).closest<HTMLElement>('li[data-id]')));
  // A scroll moves the rows under a still pointer, and the pointer did not move then. A row that is archived under the
  // pointer does not take the selection back from the next row, until the pointer leaves the row and returns. A row that
  // folds away never takes it, because the selection would fold with the row.
  let pointedId: string | undefined;
  root.addEventListener('pointermove', (event) => {
    if (event.movementX || event.movementY) {
      const row = (event.target as HTMLElement).closest<HTMLElement>('li[data-id]');
      const entered = row?.dataset.id !== pointedId;
      isPaused &&= !entered;
      pointedId = row?.dataset.id;
      if (row && (!row.classList.contains('archived') || (entered && row.classList.contains('stays')))) {
        take(row);
      }
    }
  });
  root.addEventListener('pointerleave', () => (pointedId = undefined));
  root.addEventListener('click', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('li[data-id]');
    if (!row) {
      return;
    }
    // After Reply, the next letters are meant for the comment box, also when Chrome leaves the keyboard in the panel.
    // The panel takes the keys again when it gets the focus, a click, or the pointer on another row.
    isPaused = Boolean((event.target as HTMLElement).closest('[data-action="reply"]'));
    if (!(event.target as HTMLElement).closest('[data-action="archive"]')) {
      select(root, row);
      return;
    }
    // With "Open the next row" in Settings, an archive by key or by click opens the next row, as in Superhuman. The
    // archive rendered the list again before this click reached the root, so the clicked row is no longer in the list,
    // and its id finds its place. Stay, the default, keeps the read state of the next row and the tab in front.
    lastArchivedId = row.dataset.id;
    const rows = inboxRows(root).map(({ dataset, classList }) => ({ id: dataset.id!, archived: classList.contains('archived') }));
    const next = rowById(root, idAfter(rows, lastArchivedId!));
    if (next) {
      select(root, next);
      if (opensAfterArchive()) {
        press(next, '.row > a');
      }
    }
  });
}
