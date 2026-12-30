import test from 'node:test';
import assert from 'node:assert/strict';
import { comboIds, resolveCombo, validShortcuts } from '../web/input-keymap.js';

test('shortcuts keep their order, modifiers go first', () => {
  assert.deepEqual(validShortcuts([{ label: ' Save ', codes: ['KeyS', 'ControlLeft'], extra: 1 }, { label: 'F5', codes: ['F5'] }]),
    [{ label: 'Save', codes: ['ControlLeft', 'KeyS'] }, { label: 'F5', codes: ['F5'] }]);
});

test('anything else is left out without harming the rest', () => {
  const good = { label: 'ok', codes: ['Enter'] };
  const bad = [null, 1, {}, { label: 'x' }, { label: '', codes: ['KeyA'] }, { label: 'x'.repeat(21), codes: ['KeyA'] }, { label: 'x', codes: [] },
    { label: 'x', codes: 'KeyA' }, { label: 'x', codes: ['KeyAA'] }, { label: 'x', codes: ['F25'] }, { label: 'x', codes: [7] },
    { label: 'x', codes: ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF'] }, { label: { toString: () => 'x' }, codes: ['KeyA'] }];
  assert.deepEqual(validShortcuts([...bad, good]), [good]);
  for (const list of [undefined, null, 'KeyA', { length: 1 }]) assert.deepEqual(validShortcuts(list), []);
  assert.equal(validShortcuts(Array(100).fill(good)).length, 24);
});

test('every key of the built-in combinations is allowed', () => {
  for (const os of ['macos', 'windows', 'linux']) {
    for (const id of comboIds(os)) {
      const codes = resolveCombo(id, os);
      if (Array.isArray(codes)) assert.equal(validShortcuts([{ label: id.slice(0, 20), codes }]).length, 1, `${os} ${id} ${codes}`);
    }
  }
});
