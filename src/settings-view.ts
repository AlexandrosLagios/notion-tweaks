import * as NotionTweaksEnhancements from './enhancements.ts';
import { el } from './picker.ts';
import type { EnhancementId } from './enhancements.ts';

const { ENHANCEMENTS, SETTINGS_KEY } = NotionTweaksEnhancements;
const dialog = document.getElementById('settings') as HTMLDialogElement;
const switchList = dialog.querySelector('.switches')!;

// Each change starts from the stored settings, so a change from Chrome sync or from a second panel stays.
async function setSwitch(id: EnhancementId, on: boolean) {
  const settings = await NotionTweaksEnhancements.readSettings();
  await chrome.storage.sync.set({ [SETTINGS_KEY]: NotionTweaksEnhancements.withSwitch(settings, id, on) });
}

function switchField(id: EnhancementId, label: string, on: boolean) {
  const input = el('input', { type: 'checkbox', checked: on });
  input.addEventListener('change', () => setSwitch(id, input.checked).catch(console.error));
  return el('label', {}, input, label);
}

export async function openSettings() {
  const settings = await NotionTweaksEnhancements.readSettings();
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
  dialog.showModal();
}

export const isOpen = () => dialog.open;
