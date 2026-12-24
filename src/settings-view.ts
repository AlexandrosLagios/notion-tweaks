import * as NotionTweaksEnhancements from './enhancements.ts';
import { el } from './picker.ts';
import type { EnhancementId } from './enhancements.ts';

const { ENHANCEMENTS } = NotionTweaksEnhancements;
const dialog = document.getElementById('settings') as HTMLDialogElement;
const switchList = dialog.querySelector('.switches')!;
const snippetList = dialog.querySelector('.snippets')!;
const snippetError = dialog.querySelector<HTMLElement>('.snippet-error')!;

function switchField(id: EnhancementId, label: string, on: boolean) {
  const input = el('input', { type: 'checkbox', checked: on });
  input.addEventListener('change', () => NotionTweaksEnhancements.writeSwitch(id, input.checked).catch(console.error));
  return el('label', {}, input, label);
}

// Chrome sync keeps at most 8,192 bytes in one value, and refuses a larger list with an error that the dialog shows.
async function saveSnippets() {
  const snippets = [...snippetList.querySelectorAll('textarea')].map((area) => area.value.trim()).filter(Boolean);
  try {
    await NotionTweaksEnhancements.writeSnippets(snippets);
    snippetError.hidden = true;
  } catch (error) {
    snippetError.textContent = `The snippets are not saved: ${(error as Error).message}`;
    snippetError.hidden = false;
  }
}

function snippetField(text: string) {
  const area = el('textarea', { rows: 2, value: text, ariaLabel: 'Snippet' });
  area.addEventListener('change', saveSnippets);
  const remove = el('button', { type: 'button', textContent: 'Remove' });
  const field = el('div', { className: 'snippet' }, area, remove);
  remove.addEventListener('click', () => {
    field.remove();
    saveSnippets();
  });
  return field;
}

// The choices of the dialog, with the name of each in chrome.storage.local and its default. Each has a select in the
// dialog, and the panel listens to the stored value.
export const CHOICES = {
  theme: 'system',
  layout: 'groups',
  rowStyle: 'title',
  afterArchive: 'stay',
  archivedRows: 'fold',
  sort: 'newest',
};
export type Choices = typeof CHOICES;

export const readChoices = () => chrome.storage.local.get<Choices>(CHOICES);

// An empty color scheme falls back to the stylesheet, which follows the system.
const applyTheme = (theme: string) => {
  document.documentElement.style.colorScheme = theme === 'system' ? '' : theme;
};

const choiceSelects = [...dialog.querySelectorAll<HTMLSelectElement>('select[data-choice]')];
choiceSelects.forEach((select) => {
  const name = select.dataset.choice as keyof Choices;
  select.addEventListener('change', () => {
    if (name === 'theme') {
      applyTheme(select.value);
    }
    chrome.storage.local.set({ [name]: select.value }).catch(console.error);
  });
});

readChoices().then((choices) => {
  applyTheme(choices.theme);
  choiceSelects.forEach((select) => (select.value = choices[select.dataset.choice as keyof Choices]));
});

dialog.querySelector('.show-keys')!.addEventListener('click', () => {
  dialog.close();
  (document.getElementById('keys') as HTMLDialogElement).showModal();
});

dialog.addEventListener('close', saveSnippets);

dialog.querySelector('.add-snippet')!.addEventListener('click', () => {
  const field = snippetField('');
  snippetList.append(field);
  field.querySelector('textarea')!.focus();
});

export async function openSettings() {
  const { settings, snippets } = await NotionTweaksEnhancements.readSettingsAndSnippets();
  const families = [...new Set(ENHANCEMENTS.map(({ family }) => family))];
  switchList.replaceChildren(
    ...families.map((family) =>
      el(
        'fieldset',
        {},
        el('legend', { textContent: family }),
        ...ENHANCEMENTS.filter((enhancement) => enhancement.family === family).map(({ id, label }) =>
          switchField(id, label, NotionTweaksEnhancements.isOn(settings, id)),
        ),
      ),
    ),
  );
  snippetList.replaceChildren(...snippets.map(snippetField));
  snippetError.hidden = true;
  dialog.showModal();
}

export const isOpen = () => dialog.open;
