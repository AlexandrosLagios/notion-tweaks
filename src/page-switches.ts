import type * as Enhancements from './enhancements.ts';

// Runs at document_start in each Notion tab, and again in the open Notion tabs after an update. The ids of the switches
// that are on go into one attribute on <html>, so the stylesheet below and the other content scripts read the switches from the page.
// A second run can share the global scope of the first, so a block holds the names of this script.
{
  const STYLE = `
  html:not([data-enhanced-notion-on~="send-later"]) .enhanced-notion-send-later { display: none !important; }
  html[data-enhanced-notion-on~="small-text"] .notion-page-content { font-size: 14px !important; }
  html[data-enhanced-notion-on~="full-width"] [data-enhanced-notion="page-width"] { width: 100% !important; max-width: none !important; }
  html[data-enhanced-notion-on~="list-guides"] :is(.notion-bulleted_list-block, .notion-numbered_list-block, .notion-to_do-block) > div > div > div > div:last-child:has(> .notion-selectable) {
    position: relative;
    &::before {
      content: '';
      position: absolute;
      inset-inline-start: -12px;
      top: 1.6em;
      bottom: 4px;
      border-inline-start: 1px solid #8885;
      pointer-events: none;
    }
  }
  html:not([data-enhanced-notion-on~="copy-buttons"]) .enhanced-notion-copy { display: none !important; }
  html:not([data-enhanced-notion-on~="snippets"]) .enhanced-notion-snippets { display: none !important; }
`;

  document.querySelectorAll('style').forEach((previous) => {
    if (previous.textContent?.includes('data-enhanced-notion-on')) {
      previous.remove();
    }
  });
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.documentElement.append(style);

  const showSwitches = async () => {
    const { SETTINGS_KEY, readSettings, switchesOn }: typeof Enhancements = await import(
      chrome.runtime.getURL('src/enhancements.js')
    );
    const show = async () => {
      document.documentElement.dataset.enhancedNotionOn = switchesOn(await readSettings()).join(' ');
    };
    await show();
    chrome.storage.sync.onChanged.addListener((changes) => {
      if (SETTINGS_KEY in changes) {
        show().catch(console.error);
      }
    });
  };

  showSwitches().catch(console.error);
}
