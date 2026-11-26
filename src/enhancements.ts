// The switches of the settings dialog. The stored settings hold only the switches that the user changed.

export const FAMILY = {
  INBOX: 'Inbox and comments',
  COPY: 'Copy and open',
  PAGE: 'Page tweaks',
} as const;

export const ENHANCEMENTS = [
  { id: 'send-later', family: FAMILY.INBOX, label: 'Send later button in the comment box', defaultOn: true },
  { id: 'toolbar-count', family: FAMILY.INBOX, label: 'Unread count on the toolbar icon', defaultOn: true },
  { id: 'snippets', family: FAMILY.INBOX, label: 'Snippets in the comment box', defaultOn: true },
  { id: 'waiting-for-reply', family: FAMILY.INBOX, label: 'Waiting for a reply', defaultOn: true },
  { id: 'copy-buttons', family: FAMILY.COPY, label: 'Copy buttons in the page header', defaultOn: true },
  { id: 'open-full-page', family: FAMILY.COPY, label: 'Open database pages as a full page', defaultOn: false },
  { id: 'full-width', family: FAMILY.PAGE, label: 'Full width', defaultOn: false },
  { id: 'small-text', family: FAMILY.PAGE, label: 'Small text', defaultOn: false },
  { id: 'list-guides', family: FAMILY.PAGE, label: 'Guide lines for list indents', defaultOn: true },
  { id: 'hide-page-comments', family: FAMILY.PAGE, label: 'Hide the page comment bar', defaultOn: false },
  { id: 'cell-tooltips', family: FAMILY.PAGE, label: 'Full table cell text on hover', defaultOn: true },
] as const;

export type EnhancementId = (typeof ENHANCEMENTS)[number]['id'];
export type Settings = Partial<Record<EnhancementId, boolean>>;

export const SETTINGS_KEY = 'enhancements';
export const SNIPPETS_KEY = 'snippets';

const defaultOf = (id: EnhancementId): boolean => ENHANCEMENTS.find((enhancement) => enhancement.id === id)!.defaultOn;

export const isOn = (settings: Settings, id: EnhancementId) => settings[id] ?? defaultOf(id);

export const switchesOn = (settings: Settings) => ENHANCEMENTS.filter(({ id }) => isOn(settings, id)).map(({ id }) => id);

export function withSwitch(settings: Settings, id: EnhancementId, on: boolean): Settings {
  const { [id]: _, ...others } = settings;
  return on === defaultOf(id) ? others : { ...others, [id]: on };
}

// The only Chrome calls of this module, so the tests run the rest without Chrome.
export const readSettings = async (): Promise<Settings> => {
  try {
    return (await chrome.storage.sync.get<{ [SETTINGS_KEY]?: Settings }>(SETTINGS_KEY))[SETTINGS_KEY] ?? {};
  } catch {
    return {};
  }
};

export const readSnippets = async () =>
  (await chrome.storage.sync.get<{ [SNIPPETS_KEY]?: string[] }>(SNIPPETS_KEY))[SNIPPETS_KEY] ?? [];

export const readSettingsAndSnippets = async () => {
  const [settings, snippets] = await Promise.all([readSettings(), readSnippets()]);
  return { settings, snippets };
};

// Each change starts from the stored settings, so a change from Chrome sync or from a second panel stays.
let switchWrites: Promise<unknown> = Promise.resolve();

// The writes run one after another, so a quick second toggle reads the result of the first.
export function writeSwitch(id: EnhancementId, on: boolean) {
  const write = switchWrites.then(async () => {
    await chrome.storage.sync.set({ [SETTINGS_KEY]: withSwitch(await readSettings(), id, on) });
  });
  switchWrites = write.catch(() => undefined);
  return write;
}

export const writeSnippets = (snippets: string[]) => chrome.storage.sync.set({ [SNIPPETS_KEY]: snippets });
