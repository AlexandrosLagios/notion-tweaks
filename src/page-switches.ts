import type * as Enhancements from './enhancements.ts';

// Runs at document_start in each Notion tab. The ids of the switches that are on go into one attribute on <html>,
// so the stylesheet below and the other content scripts read the switches from the page.

const STYLE = `
  html:not([data-enhanced-notion-on~="send-later"]) .enhanced-notion-send-later { display: none !important; }
  html[data-enhanced-notion-on~="small-text"] .notion-page-content { font-size: 14px !important; }
  html[data-enhanced-notion-on~="full-width"] [data-enhanced-notion="page-width"] { width: 100% !important; max-width: none !important; }
  html[data-enhanced-notion-on~="hide-page-comments"]:not([data-enhanced-notion-discussion-link]) .notion-page-view-discussion { display: none !important; }
  html[data-enhanced-notion-on~="list-guides"] :is(.notion-bulleted_list-block, .notion-numbered_list-block, .notion-to_do-block) > div > div > div > div:last-child:has(> .notion-selectable) {
    position: relative;
  }
  html[data-enhanced-notion-on~="list-guides"] :is(.notion-bulleted_list-block, .notion-numbered_list-block, .notion-to_do-block) > div > div > div > div:last-child:has(> .notion-selectable)::before {
    content: '';
    position: absolute;
    inset-inline-start: -12px;
    top: 1.6em;
    bottom: 4px;
    border-inline-start: 1px solid #8885;
    pointer-events: none;
  }
  html:not([data-enhanced-notion-on~="copy-buttons"]) .enhanced-notion-copy { display: none !important; }
  html:not([data-enhanced-notion-on~="snippets"]) .enhanced-notion-snippets { display: none !important; }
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
