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
