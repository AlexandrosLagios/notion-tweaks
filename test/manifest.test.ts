import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import manifest from '../manifest.json' with { type: 'json' };

test('the manifest runs the page switches first at document_start, then the comment box scripts, on Notion only', () => {
  assert.deepEqual(
    manifest.content_scripts.map(({ matches, js, world, run_at }) => ({ matches, js, world, run_at })),
    [
      { matches: ['https://app.notion.com/*'], js: ['src/page-switches.js'], world: undefined, run_at: 'document_start' },
      { matches: ['https://app.notion.com/*'], js: ['src/content-main.js'], world: 'MAIN', run_at: undefined },
      { matches: ['https://app.notion.com/*'], js: ['src/content.js'], world: undefined, run_at: undefined },
    ],
  );
  manifest.content_scripts.forEach(({ js: [script] }) =>
    assert.equal(existsSync(path.join(import.meta.dirname, '..', script.replace(/\.js$/, '.ts'))), true, script),
  );
});

test('the manifest asks for the same permissions as before, because a new permission can disable the extension at the update', () => {
  assert.deepEqual(manifest.permissions, ['storage', 'scripting', 'sidePanel', 'alarms']);
  assert.deepEqual(manifest.host_permissions, ['https://app.notion.com/*']);
});

test('each module that a Notion page loads at run time is web accessible', () => {
  const resources = manifest.web_accessible_resources.flatMap(({ resources }) => resources);
  ['src/picker.js', 'src/schedule.js', 'src/enhancements.js', 'src/page-tools.js', 'src/waiting.js'].forEach((file) =>
    assert.equal(resources.includes(file), true, file),
  );
});

test('the manifest points the side panel at a page that exists', () => {
  assert.equal(existsSync(path.join(import.meta.dirname, '..', manifest.side_panel.default_path)), true);
});

test('the manifest asks for no cookies permission, because the Chrome Web Store reviews that permission as sensitive', () => {
  assert.equal(manifest.permissions.includes('cookies'), false);
});

test('the manifest points at icons that exist', () => {
  const icons = Object.values(manifest.icons);
  assert.equal(icons.length, 4);
  icons.forEach((icon) => assert.equal(existsSync(path.join(import.meta.dirname, '..', icon)), true, icon));
});

test('the manifest name is Enhanced Notion, which does not start with the Notion trademark', () => {
  assert.equal(manifest.name, 'Enhanced Notion');
});

test('the manifest description fits the 132 characters of the Chrome Web Store summary', () => {
  assert.equal(manifest.description.length <= 132, true, `${manifest.description.length} characters`);
});

test('the manifest asks only for permissions without an install warning, so an update keeps the extension turned on', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'scripting', 'sidePanel', 'storage']);
});

test('the manifest exposes to Notion only the modules that the content scripts load', () => {
  assert.deepEqual(manifest.web_accessible_resources, [
    { resources: ['src/picker.js', 'src/schedule.js', 'src/enhancements.js', 'src/page-tools.js', 'src/waiting.js'], matches: ['https://app.notion.com/*'] },
  ]);
});
