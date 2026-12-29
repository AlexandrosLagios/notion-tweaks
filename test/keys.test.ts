import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHORTCUTS, actionFor, idAfter, keyOf, step } from '../src/keys.ts';

test('no key runs two actions', () => {
  const keys = SHORTCUTS.flatMap((shortcut) => shortcut.keys);
  assert.equal(new Set(keys).size, keys.length);
});

test('the first step selects the first row, and a step stops at either end', () => {
  assert.equal(step(-1, 3, 1), 0);
  assert.equal(step(-1, 3, -1), 0);
  assert.equal(step(-1, 0, 1), -1);
  assert.equal(step(0, 3, 1), 1);
  assert.equal(step(2, 3, 1), 2);
  assert.equal(step(0, 3, -1), 0);
});

test('the shortcuts work on a Greek keyboard, by the place of the key', () => {
  assert.equal(keyOf({ key: 'ξ', code: 'KeyJ', shiftKey: false }), 'j');
  assert.equal(keyOf({ key: 'ε', code: 'KeyE', shiftKey: false }), 'e');
  assert.equal(keyOf({ key: 'Θ', code: 'KeyU', shiftKey: true }), 'U');
  assert.equal(keyOf({ key: '?', code: 'Slash', shiftKey: true }), '?');
  assert.equal(keyOf({ key: 'ArrowDown', code: 'ArrowDown', shiftKey: false }), 'ArrowDown');
  assert.equal(keyOf({ key: 'ψ', code: 'KeyC', shiftKey: false }), 'c');
  assert.equal(actionFor('c'), undefined);
});

test('an archive opens the row after the archived one, skips a row that is archived too, and after the last row opens the one before', () => {
  const rows = [
    { id: 'a', archived: false },
    { id: 'b', archived: true },
    { id: 'c', archived: true },
    { id: 'd', archived: false },
  ];
  assert.equal(idAfter(rows, 'b'), 'd');
  assert.equal(idAfter(rows, 'a'), 'd');
  assert.equal(idAfter(rows, 'd'), 'a');
  assert.equal(idAfter([{ id: 'a', archived: false }], 'a'), undefined);
  assert.equal(idAfter(rows, 'gone'), undefined);
});

test('a Latin layout keeps its own letters, and Caps Lock does not change the action', () => {
  assert.equal(keyOf({ key: 'w', code: 'KeyZ', shiftKey: false }), 'w');
  assert.equal(keyOf({ key: 'z', code: 'KeyW', shiftKey: false }), 'z');
  assert.equal(keyOf({ key: '.', code: 'KeyE', shiftKey: false }), '.');
  assert.equal(keyOf({ key: 'Dead', code: 'KeyE', shiftKey: false }), 'Dead');
  assert.equal(keyOf({ key: 'U', code: 'KeyU', shiftKey: false }), 'u');
  assert.equal(keyOf({ key: 'u', code: 'KeyU', shiftKey: true }), 'U');
  assert.equal(keyOf({ key: 'Ε', code: 'KeyE', shiftKey: false }), 'e');
});
