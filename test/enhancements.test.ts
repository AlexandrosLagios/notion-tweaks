import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENHANCEMENTS, isOn, switchesOn, withSwitch } from '../src/enhancements.ts';

test('a switch that the user never changed takes its default', () => {
  assert.equal(isOn({}, 'send-later'), true);
  assert.equal(isOn({}, 'full-width'), false);
});

test('a changed switch overrides its default', () => {
  assert.equal(isOn({ 'send-later': false }, 'send-later'), false);
  assert.equal(isOn({ 'full-width': true }, 'full-width'), true);
});

test('the switches that start off are the ones that override a choice of the user or of Notion', () => {
  assert.deepEqual(
    ENHANCEMENTS.filter(({ defaultOn }) => !defaultOn).map(({ id }) => id),
    ['open-full-page', 'full-width', 'small-text', 'hide-page-comments'],
  );
});

test('each switch has its own id', () => {
  const ids = ENHANCEMENTS.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
});

test('the page lists each switch that is on', () => {
  const on = switchesOn({ 'list-guides': false, 'small-text': true });
  assert.equal(on.includes('small-text'), true);
  assert.equal(on.includes('list-guides'), false);
  assert.equal(on.includes('send-later'), true);
});

test('a switch back to its default leaves the stored settings, so a later default change reaches the user', () => {
  assert.deepEqual(withSwitch({ 'full-width': true }, 'full-width', false), {});
  assert.deepEqual(withSwitch({}, 'send-later', false), { 'send-later': false });
});
