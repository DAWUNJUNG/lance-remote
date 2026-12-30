import assert from 'node:assert/strict';
import test from 'node:test';
import { canWriteClipboard, readClipboardPayload, writeClipboardText } from '../web/clipboard-data.js';

test('an app shell clipboard is used for writing, and for reading when the page may not', async (t) => {
  let held = 'from the shell';
  globalThis.trNative = { clipboardRead: async () => held, clipboardWrite: async (text) => { held = text; } };
  t.after(() => delete globalThis.trNative);
  const refused = { readText: async () => { throw new DOMException('no focus', 'NotAllowedError'); } };
  assert.deepEqual(await readClipboardPayload(refused), { kind: 'text', text: 'from the shell' });
  assert.equal(canWriteClipboard(), true);
  await writeClipboardText('to the shell');
  assert.equal(held, 'to the shell');
  globalThis.trNative.clipboardRead = async () => { throw new Error('denied'); };
  assert.notEqual((await readClipboardPayload(refused))?.kind, 'text');
});
