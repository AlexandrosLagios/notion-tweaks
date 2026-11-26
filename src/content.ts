import type { Comment } from './notion-api.ts';
import type { ScheduledComment } from './schedule.ts';

// A content script cannot import a module statically, so the script loads the picker module at its first use.
type Picker = typeof import('./picker.ts');
type PageTools = typeof import('./page-tools.ts');
type Enhancements = typeof import('./enhancements.ts');
type Waiting = typeof import('./waiting.ts');

const READ_EVENT = 'enhanced-notion:read-target';
const BUTTON_CLASS = 'enhanced-notion-send-later';
const SVG = 'http://www.w3.org/2000/svg';
const PIXEL_WIDTH = /(^|;)\s*width:\s*[\d.]+px/;
// Notion handles these events for its own shortcuts and editor, so they stay inside the dialog.
const DIALOG_EVENTS = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'copy', 'cut'];
const DIALOG_STYLE = `
  dialog { color-scheme: light dark; box-sizing: border-box; width: 320px; padding: 14px; border: 1px solid #8884; border-radius: 8px;
    font: 14px/1.4 ui-sans-serif, -apple-system, sans-serif; color: CanvasText; background: Canvas; }
  dialog::backdrop { background: #0003; }
  .title { margin: 0 0 8px; opacity: 0.65; }
  .error { margin: 8px 0 0; color: #d44c47; }
  .error:empty { display: none; }
  .actions { display: flex; flex-direction: row-reverse; gap: 8px; margin-top: 12px; }
  .actions button { font: inherit; padding: 4px 12px; border: 1px solid #8886; border-radius: 4px; color: inherit; background: none; cursor: pointer; }
  .actions button[value=schedule] { color: white; background: #2383e2; border-color: #2383e2; }
`;

const FOCUS_TIMEOUT_MS = 5000;
const FOCUS_POLL_MS = 200;
const COPY_CLASS = 'enhanced-notion-copy';
const COPY_LABEL = 'Copy';
const COPY_LABEL_MS = 2000;
const SNIPPET_CLASS = 'enhanced-notion-snippets';
const SNIPPET_LABEL_LENGTH = 40;
const MENU_STYLE = `
  [popover] { box-sizing: border-box; min-width: 160px; max-width: 280px; margin: 0; padding: 4px; border: 1px solid #8884; border-radius: 6px;
    font: 14px/1.4 ui-sans-serif, -apple-system, sans-serif; color: CanvasText; background: Canvas; color-scheme: light dark; }
  button { display: block; width: 100%; padding: 4px 8px; border: 0; border-radius: 4px; font: inherit; text-align: left;
    color: inherit; background: none; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button:hover { background: #8883; }
  p { margin: 4px 8px; opacity: 0.65; }
`;

const isSwitchOn = (id: string) => (document.documentElement.dataset.enhancedNotionOn ?? '').split(' ').includes(id);

function readTarget(box: HTMLElement): Comment | null {
  box.dispatchEvent(new CustomEvent(READ_EVENT, { bubbles: true }));
  const answer = box.dataset.enhancedNotionTarget;
  delete box.dataset.enhancedNotionTarget;
  return answer ? JSON.parse(answer) : null;
}

let pickerModule: Promise<Picker> | undefined;
const loadPicker = () => (pickerModule ??= import(chrome.runtime.getURL('src/picker.js')));

let pageToolsModule: Promise<PageTools> | undefined;
const loadPageTools = () => (pageToolsModule ??= import(chrome.runtime.getURL('src/page-tools.js')));

let enhancementsModule: Promise<Enhancements> | undefined;
const loadEnhancements = () => (enhancementsModule ??= import(chrome.runtime.getURL('src/enhancements.js')));

let waitingModule: Promise<Waiting> | undefined;
const loadWaiting = () => (waitingModule ??= import(chrome.runtime.getURL('src/waiting.js')));

interface MenuItem {
  label: string;
  run(): void;
}

const MENU_MARGIN_PX = 8;
const MENU_GAP_PX = 4;
let menu: HTMLDivElement | undefined;

// One menu at a time, in a shadow root, so the styles of Notion and of the menu stay apart. The menu buttons keep
// the focus where it was, so a snippet goes in at the caret of the comment box.
function showMenu(anchor: HTMLElement, items: MenuItem[], note?: string) {
  if (!menu) {
    menu = Object.assign(document.createElement('div'), { popover: 'auto' });
    const host = document.createElement('div');
    host.attachShadow({ mode: 'open' }).append(Object.assign(document.createElement('style'), { textContent: MENU_STYLE }), menu);
    for (const type of DIALOG_EVENTS) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    document.body.append(host);
  }
  const shown = menu;
  shown.replaceChildren(
    ...items.map(({ label, run }) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label, title: label });
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        shown.hidePopover();
        run();
      });
      return button;
    }),
    ...(note ? [Object.assign(document.createElement('p'), { textContent: note })] : []),
  );
  const { left, top, bottom } = anchor.getBoundingClientRect();
  Object.assign(shown.style, { position: 'fixed', inset: 'auto', left: `${left}px`, top: `${bottom + MENU_GAP_PX}px` });
  shown.showPopover();
  const { width, height } = shown.getBoundingClientRect();
  Object.assign(shown.style, {
    left: `${Math.min(Math.max(MENU_MARGIN_PX, left), innerWidth - width - MENU_MARGIN_PX)}px`,
    top: `${bottom + MENU_GAP_PX + height > innerHeight ? top - height - MENU_GAP_PX : bottom + MENU_GAP_PX}px`,
  });
}

function copyText(button: HTMLButtonElement, text: string) {
  navigator.clipboard.writeText(text).then(
    () => (button.textContent = 'Copied'),
    () => (button.textContent = 'Copy failed'),
  );
  setTimeout(() => (button.textContent = COPY_LABEL), COPY_LABEL_MS);
}

async function showCopyMenu(button: HTMLButtonElement) {
  const { pageIdOf, dashedId, markdownLink } = await loadPageTools();
  const id = pageIdOf(location.pathname);
  if (id) {
    showMenu(button, [
      { label: 'Markdown link', run: () => copyText(button, markdownLink(pageTitle(), id)) },
      { label: 'Page ID', run: () => copyText(button, dashedId(id)) },
    ]);
  }
}

function addCopyButton() {
  const more = document.querySelector('.notion-topbar-more-button');
  if (!more || document.querySelector(`.${COPY_CLASS}`)) {
    return;
  }
  const button = Object.assign(document.createElement('button'), {
    type: 'button',
    className: COPY_CLASS,
    textContent: COPY_LABEL,
    title: 'Copy a Markdown link or the page ID',
  });
  button.style.cssText =
    'height:28px;padding:0 8px;border:0;border-radius:6px;font:inherit;font-size:14px;color:inherit;background:none;opacity:0.8;cursor:pointer';
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    showCopyMenu(button).catch(console.error);
  });
  more.before(button);
}

let lastPeekId: string | undefined;

// Notion shows a peek with p=<id> in the URL, so the switch opens the same page in full instead. The redirect replaces
// the history entry, so Back returns to the database view instead of to the peek.
async function openPeekAsFullPage() {
  if (!isSwitchOn('open-full-page')) {
    return;
  }
  const id = (await loadPageTools()).peekPageId(location.search);
  if (id && id !== lastPeekId) {
    chrome.runtime.sendMessage({ openPage: `/p/${id}` }).catch(console.error);
  }
  lastPeekId = id;
}

// The dialog lives in a shadow root, so the styles of Notion and of the dialog stay apart.
function createDialog({ el, createPicker, PICKER_STYLE }: Picker) {
  let choose = (_sendAt: number) => {};
  const picker = createPicker((sendAt) => choose(sendAt));
  const error = el('p', { className: 'error' });
  const schedule = el('button', { value: 'schedule', textContent: 'Schedule' });
  const form = el(
    'form',
    { method: 'dialog' },
    el('p', { className: 'title', textContent: 'Send later' }),
    picker.element,
    error,
    el('div', { className: 'actions' }, schedule, el('button', { value: '', textContent: 'Cancel', formNoValidate: true })),
  );
  form.addEventListener('submit', (event) => {
    if (event.submitter === schedule) {
      event.preventDefault();
      choose(picker.chosen());
    }
  });
  const dialog = el('dialog', {}, form);
  const host = el('div');
  host.attachShadow({ mode: 'open' }).append(el('style', { textContent: DIALOG_STYLE + PICKER_STYLE }), dialog);
  for (const type of DIALOG_EVENTS) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }
  document.body.append(host);
  return { dialog, picker, error, schedule, onChoose: (handler: typeof choose) => (choose = handler) };
}

let dialogParts: ReturnType<typeof createDialog> | undefined;

// Resolves with the chosen time once submit accepts it, or with undefined when the user cancels.
async function askSendAt(problem: string | undefined, submit: (sendAt: number) => Promise<string | undefined>) {
  const parts = (dialogParts ??= createDialog(await loadPicker()));
  const { dialog, picker, error, schedule } = parts;
  picker.reset(Date.now());
  picker.element.hidden = schedule.hidden = Boolean(problem);
  error.textContent = problem ?? '';
  dialog.showModal();
  return new Promise<number | undefined>((resolve) => {
    let isSending = false;
    parts.onChoose(async (sendAt) => {
      if (isSending) {
        return;
      }
      isSending = true;
      const message = await submit(sendAt);
      isSending = false;
      error.textContent = message ?? '';
      if (!message) {
        resolve(sendAt);
        dialog.close();
      }
    });
    dialog.onclose = () => resolve(undefined);
  });
}

async function scheduleEntry(entry: ScheduledComment): Promise<string | undefined> {
  try {
    const { error } = await chrome.runtime.sendMessage<unknown, { error?: string }>({ schedule: entry });
    return error;
  } catch {
    return 'Reload this page, because the extension was updated.';
  }
}

// Notion keeps the draft in its editor, so a delete in the textbox clears the draft the way the user's own delete does.
function clearDraft(box: HTMLElement) {
  const textbox = box.querySelector<HTMLElement>('[role=textbox]');
  if (!textbox?.isConnected) {
    return false;
  }
  textbox.focus();
  getSelection()?.selectAllChildren(textbox);
  document.execCommand('delete');
  return !textbox.textContent?.trim();
}

const pageTitle = () => document.title.replace(/^\(\d+\) /, '').replace(/ \| Notion$/, '');

const pagePath = (comment: Comment) =>
  location.pathname + ('discussionId' in comment ? `?d=${comment.discussionId.replaceAll('-', '')}` : '');

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function sendLater(box: HTMLElement, clock: HTMLButtonElement) {
  const comment = readTarget(box);
  if (!comment) {
    return;
  }
  const problem = comment.text.trim() ? undefined : 'Write the comment first.';
  const sendAt = await askSendAt(problem, (sendAt) =>
    scheduleEntry({
      ...comment,
      id: crypto.randomUUID(),
      sendAt,
      title: pageTitle(),
      path: pagePath(comment),
      status: 'pending',
    }),
  );
  if (sendAt && !clearDraft(box)) {
    clock.title = clock.ariaLabel = `Scheduled for ${timeFormat.format(sendAt)}`;
  }
}

function clockIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  const attributes = { viewBox: '0 0 16 16', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' };
  Object.entries(attributes).forEach(([name, value]) => svg.setAttribute(name, value));
  const circle = document.createElementNS(SVG, 'circle');
  Object.entries({ cx: '8', cy: '8', r: '6.25' }).forEach(([name, value]) => circle.setAttribute(name, value));
  const hands = document.createElementNS(SVG, 'path');
  hands.setAttribute('d', 'M8 4.5V8l2.5 1.5');
  svg.append(circle, hands);
  return svg;
}

function clockButton(box: HTMLElement) {
  const clock = Object.assign(document.createElement('button'), { type: 'button', className: BUTTON_CLASS, title: 'Send later', ariaLabel: 'Send later' });
  clock.append(clockIcon());
  clock.style.cssText =
    'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:4px;color:inherit;background:none;opacity:0.6;cursor:pointer';
  // The textbox keeps the focus, so Notion keeps the send buttons on screen.
  clock.addEventListener('mousedown', (event) => event.preventDefault());
  clock.addEventListener('click', (event) => {
    event.stopPropagation();
    sendLater(box, clock).catch(console.error);
  });
  return clock;
}

// A failed insert puts the snippet on the clipboard, so the user pastes it.
function insertSnippet(box: HTMLElement, button: HTMLButtonElement, text: string) {
  const textbox = box.querySelector<HTMLElement>('[role=textbox]');
  textbox?.focus();
  if (!textbox || !document.execCommand('insertText', false, text)) {
    navigator.clipboard.writeText(text).catch(console.error);
    showMenu(button, [], 'Copied. Paste it with Cmd+V or Ctrl+V.');
  }
}

async function showSnippetMenu(box: HTMLElement, button: HTMLButtonElement) {
  const snippets = await (await loadEnhancements()).readSnippets();
  showMenu(
    button,
    snippets.map((text: string) => ({ label: text.split('\n')[0].slice(0, SNIPPET_LABEL_LENGTH), run: () => insertSnippet(box, button, text) })),
    snippets.length ? undefined : 'Add snippets in the settings of the panel.',
  );
}

function snippetIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  const attributes = { viewBox: '0 0 16 16', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' };
  Object.entries(attributes).forEach(([name, value]) => svg.setAttribute(name, value));
  const lines = document.createElementNS(SVG, 'path');
  lines.setAttribute('d', 'M3 4.5h10M3 8h10M3 11.5h6');
  svg.append(lines);
  return svg;
}

function snippetButton(box: HTMLElement) {
  const button = Object.assign(document.createElement('button'), { type: 'button', className: SNIPPET_CLASS, title: 'Insert a snippet', ariaLabel: 'Insert a snippet' });
  button.append(snippetIcon());
  button.style.cssText =
    'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:4px;color:inherit;background:none;opacity:0.6;cursor:pointer';
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    showSnippetMenu(box, button).catch(console.error);
  });
  return button;
}

// The last button of a comment box is "Send comment". A box without a readable target gets no clock button.
function addClockButtons() {
  for (const box of document.querySelectorAll<HTMLElement>('.notion-discussion-input')) {
    const buttons = box.querySelectorAll('[role=button]');
    const send = buttons[buttons.length - 1];
    if (send && !box.querySelector(`.${BUTTON_CLASS}`) && readTarget(box)) {
      send.before(snippetButton(box), clockButton(box));
    }
  }
}

// Notion sets the page width as an inline pixel width on an element without a stable class, so the script marks that element.
function markPageWidth() {
  for (const start of document.querySelectorAll('.notion-frame .notion-page-content, .notion-frame h1')) {
    for (let node = start.parentElement; node && !node.classList.contains('notion-frame'); node = node.parentElement) {
      if (PIXEL_WIDTH.test(node.getAttribute('style') ?? '')) {
        node.dataset.enhancedNotion = 'page-width';
        break;
      }
    }
  }
}

// The panel opens a page comment with d= in the URL, so the page comment bar stays visible for that comment.
const markDiscussionLink = () =>
  document.documentElement.toggleAttribute('data-enhanced-notion-discussion-link', new URLSearchParams(location.search).has('d'));

const compactId = (id: string) => id.replaceAll('-', '');

// The panel opens the thread first, so the script waits for the reply box of the thread to render.
function focusReply(discussionId: string) {
  const deadline = Date.now() + FOCUS_TIMEOUT_MS;
  const tryFocus = () => {
    const box = [...document.querySelectorAll<HTMLElement>('.notion-discussion-input')].find((candidate) => {
      const target = readTarget(candidate);
      return target && 'discussionId' in target && compactId(target.discussionId) === compactId(discussionId);
    });
    const textbox = box?.querySelector<HTMLElement>('[role=textbox]');
    textbox?.focus();
    if (document.activeElement !== textbox && Date.now() < deadline) {
      setTimeout(tryFocus, FOCUS_POLL_MS);
    }
  };
  tryFocus();
}

chrome.runtime.onMessage.addListener((message: { focusReply?: string }, _sender, sendResponse) => {
  if (message.focusReply) {
    focusReply(message.focusReply);
    sendResponse(true);
  }
});

// Notion clears the draft after a send, so the script reads the draft in the capture phase, before Notion handles the event.
function trackSend(box: HTMLElement) {
  if (!isSwitchOn('waiting-for-reply')) {
    return;
  }
  const comment = readTarget(box);
  if (!comment?.richText) {
    return;
  }
  loadWaiting()
    .then(({ mentionsOthers }) => {
      if (!mentionsOthers(comment.richText, comment.userId)) {
        return;
      }
      const { userId, spaceId, text } = comment;
      const thread = 'discussionId' in comment ? { discussionId: comment.discussionId } : { blockId: comment.blockId };
      const track = { id: crypto.randomUUID(), userId, spaceId, sentAt: Date.now(), title: pageTitle(), path: pagePath(comment), text, ...thread };
      return chrome.runtime.sendMessage({ track });
    })
    .catch(console.error);
}

document.addEventListener(
  'click',
  ({ target }) => {
    const box = (target as Element).closest?.<HTMLElement>('.notion-discussion-input');
    const buttons = box?.querySelectorAll('[role=button]');
    if (box && buttons?.length && buttons[buttons.length - 1].contains(target as Node)) {
      trackSend(box);
    }
  },
  true,
);

document.addEventListener(
  'keydown',
  (event) => {
    const box = (event.target as Element).closest?.<HTMLElement>('.notion-discussion-input');
    if (box && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      trackSend(box);
    }
  },
  true,
);

function scanPage() {
  addClockButtons();
  markPageWidth();
  markDiscussionLink();
  addCopyButton();
  openPeekAsFullPage().catch(console.error);
}

const TOOLTIP_ATTRIBUTE = 'data-enhanced-notion-title';

// The browser shows the title of an element as a tooltip, so a cut cell shows its full text on hover.
document.addEventListener('mouseover', ({ target }) => {
  if (!isSwitchOn('cell-tooltips') || !(target instanceof HTMLElement) || !target.closest('.notion-table-view-cell')) {
    return;
  }
  for (let node: HTMLElement | null = target; node && !node.classList.contains('notion-table-view-cell'); node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth) {
      if (!node.title || node.hasAttribute(TOOLTIP_ATTRIBUTE)) {
        node.title = node.textContent?.trim() ?? '';
        node.setAttribute(TOOLTIP_ATTRIBUTE, '');
      }
      return;
    }
  }
});

scanPage();
let scanQueued = false;
new MutationObserver(() => {
  if (!scanQueued) {
    scanQueued = true;
    requestAnimationFrame(() => {
      scanQueued = false;
      scanPage();
    });
  }
}).observe(document.body, { childList: true, subtree: true });
