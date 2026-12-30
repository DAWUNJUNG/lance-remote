import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LICENSES } from '../web/licenses.js';

test('the page shows the notices of THIRD_PARTY_LICENSES.md word for word', () => {
  const source = readFileSync(new URL('../THIRD_PARTY_LICENSES.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const notices = [...source.matchAll(/```text\n([^]*?)\n```/g)].map((m) => m[1]);
  assert.ok(notices.length);
  for (const notice of notices) assert.ok(LICENSES.includes(notice), notice.slice(0, 80));
  for (const [, url] of source.matchAll(/^\| \*\*.*\| (https:\S+) \|$/gm)) assert.ok(LICENSES.includes(url), url);
});
