import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES, setLocale, t } from '../web/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const I18N_PACKS_DIR = path.resolve(__dirname, '../web');

test('all 8 external locale packs exist and contain valid non-empty string entries', async () => {
  const externalLocales = SUPPORTED_LOCALES.filter((lang) => lang !== 'en');
  assert.equal(externalLocales.length, 8);

  const files = fs.readdirSync(I18N_PACKS_DIR).filter((f) => f.startsWith('i18n-')).sort();
  assert.deepEqual(
    files,
    externalLocales.map((lang) => `i18n-${lang}.js`).sort(),
  );

  for (const lang of externalLocales) {
    const pack = (await import(`../web/i18n-${lang}.js`)).default;
    assert.ok(pack && typeof pack === 'object' && !Array.isArray(pack), `${lang} must be a JSON object`);

    const entries = Object.entries(pack);
    assert.ok(entries.length > 0, `${lang} must not be empty`);
    for (const [key, value] of entries) {
      assert.equal(typeof value, 'string', `${lang} key ${key} must map to a string`);
      assert.ok(value.trim().length > 0, `${lang} key ${key} must be non-empty`);
    }
    assert.ok(typeof pack['conn.connect'] === 'string' && pack['conn.connect'] !== 'conn.connect');
    assert.ok(typeof pack['stage.aria'] === 'string' && pack['stage.aria'] !== 'stage.aria');
  }
});

test('every pack translates exactly the English keys and keeps their placeholders', async () => {
  const source = fs.readFileSync(path.join(I18N_PACKS_DIR, 'i18n.js'), 'utf8');
  const english = [...source.matchAll(/^  "([^"]+)": "/gm)].map((m) => m[1]);
  const marks = (text) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
  await setLocale('en');
  for (const lang of SUPPORTED_LOCALES.filter((l) => l !== 'en')) {
    const pack = (await import(`../web/i18n-${lang}.js`)).default;
    assert.deepEqual(Object.keys(pack).sort(), [...english].sort(), lang);
    for (const key of english) assert.deepEqual(marks(pack[key]), marks(t(key)), `${lang} ${key}`);
  }
});

test('a locale pack is loaded from the viewer itself', async () => {
  assert.equal(await setLocale('ko'), true);
  assert.equal(t('conn.reconnect'), '다시 연결');
  await setLocale('en');
});
