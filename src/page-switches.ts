import type * as Enhancements from './enhancements.ts';

// Runs at document_start in each Notion tab. The ids of the switches that are on go into one attribute on <html>,
// so the stylesheet below and the other content scripts read the switches from the page.

const STYLE = `
  html:not([data-enhanced-notion-on~="send-later"]) .enhanced-notion-send-later { display: none !important; }
`;

const style = document.createElement('style');
style.textContent = STYLE;
document.documentElement.append(style);

async function showSwitches() {
  const { SETTINGS_KEY, readSettings, switchesOn }: typeof Enhancements = await import(
    chrome.runtime.getURL('src/enhancements.js')
  );
  const show = async () => {
    document.documentElement.dataset.enhancedNotionOn = switchesOn(await readSettings().catch(() => ({}))).join(' ');
  };
  await show();
  chrome.storage.sync.onChanged.addListener((changes) => {
    if (SETTINGS_KEY in changes) {
      show().catch(console.error);
    }
  });
}

showSwitches().catch(console.error);
