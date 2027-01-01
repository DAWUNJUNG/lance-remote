import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGE_NAMES, SUPPORTED_LOCALES, localizeDisplayName, localizeError, normalizeLanguage, setLocale, t } from '../web/i18n.js';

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

test('names a host makes up for its monitors are said in the language of the person, those of the maker stay', () => {
  for (const [name, said] of [
    ['Virtual Display', 'Virtual monitor'], ['TailRemote virtual desktop (:99)', 'Virtual monitor'], ['Lance Remote Display', 'Virtual monitor'], ['Display', 'Monitor'], ['VIRTUAL-1', 'Virtual monitor'],
    ['Built-in Retina Display', 'Built-in monitor'], ['Shared display 2', 'Monitor 2'], ['DISPLAY1', 'Monitor 1'],
    ['DELL U2723QE', 'DELL U2723QE'], ['Studio Display', 'Studio Display'], ['HDMI-A-1', 'HDMI-A-1'], ['', ''], [undefined, undefined],
  ]) assert.equal(localizeDisplayName(name), said, name);
});

test('Korean is Korean: only names and keys are in Latin letters, and none leans on a particle that depends on the name', async () => {
  const pack = (await import('../web/i18n-ko.js')).default;
  const names = /https?:\/\/\S+|\{\w+\}|Lance Remote( Viewer)?|Tailscale|GitHub|Android|Play|PIN|SIM|macOS|Mac|Retina|Spotlight|Mission Control|LAN|VPN|QR|AI|root|Ctrl|Alt|Shift|Del|Esc|Caps Lock|\bms\b/g;
  for (const [key, value] of Object.entries(pack)) {
    assert.doesNotMatch(value.replace(names, ''), /[A-Za-z]{2}/, `${key}: ${value}`);
    assert.doesNotMatch(value, /\{(?!shortcut)\w+\}(?:은|는|이|가|을|를|과|와|으로|로)(?![가-힣])/, `${key}: ${value}`);
    assert.doesNotMatch(value, /습니다|십시오|하세요\.|활성화|액세스|인터페이스|데스크톱|디스플레이|호스트/, `${key}: ${value}`);
  }
});

test('Japanese and Chinese: only names and keys are in Latin letters, and the terms are the same throughout', async () => {
  const names = /https?:\/\/\S+|\{\w+\}|Lance Remote( Viewer)?|Tailscale|GitHub|Android|Play|PIN|SIM|macOS|Mac|Retina|Spotlight|Mission Control|LAN|VPN|QR|AI|P2P|root|Ctrl|Alt|Shift|Del|Esc|Caps Lock|\b(?:ms|fps)\b/g;
  const never = {
    ja: /ウインドウ|コンピュータ|モニタ|ホスト|アクティブ化|[가-힣]/,
    'zh-Hans': /计算机|监视器|主机|窗体|激活|对方电脑|「|[ぁ-んァ-ヶ가-힣]|[電腦顯連線檔視應設]/,
    'zh-Hant': /计|监视|主機|檔案夾|對方電腦|软件|“|[ぁ-んァ-ヶ가-힣]|[电脑显连线档视应设]/,
  };
  for (const [lang, wrong] of Object.entries(never)) {
    const pack = (await import(`../web/i18n-${lang}.js`)).default;
    for (const [key, value] of Object.entries(pack)) {
      assert.doesNotMatch(value.replace(names, ''), /[A-Za-z]{2}/, `${lang} ${key}: ${value}`);
      assert.doesNotMatch(value, wrong, `${lang} ${key}: ${value}`);
    }
    assert.notEqual(pack['keys.special'], pack['keys.mode'], lang);
  }
});

test('the tags of systems and apps lead to a language of the page, others to English', () => {
  for (const [tag, lang] of [
    ['en-GB', 'en'], ['ko-KR', 'ko'], ['ko', 'ko'], ['ja-JP', 'ja'], ['zh', 'zh-Hans'], ['zh-CN', 'zh-Hans'], ['zh-Hans-CN', 'zh-Hans'], ['zh-Hans-HK', 'zh-Hans'], ['zh-Hans-TW', 'zh-Hans'],
    ['zh-TW', 'zh-Hant'], ['zh_TW', 'zh-Hant'], ['zh-HK', 'zh-Hant'], ['zh-Hant-TW', 'zh-Hant'], ['sv-SE', 'en'], ['', 'en'], [undefined, 'en'],
  ]) assert.equal(normalizeLanguage(tag), lang, tag);
  for (const lang of ['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant']) assert.ok(LANGUAGE_NAMES[lang], lang);
});

// The files whose errors reach a person using the page: connecting, monitors, resolution, files, clipboard.
const HOST_ANSWERS = [
  'macos/Sources/TailRemote/HostControllerRoutes.swift', 'macos/Sources/TailRemote/ServerDirectAuth.swift',
  'macos/Sources/TailRemote/Server.swift',
  'macos/Sources/TailRemote/Platform/PlatformDisplays.swift', 'macos/Sources/TailRemote/Platform/PlatformTransfer.swift',
  'windows/host/HostSessionRoutes.cpp', 'windows/host/DisplayModes.cpp', 'windows/host/VirtualDisplay.cpp',
  'windows/host/VirtualDisplayPackage.cpp', 'windows/host/transfer/Transfer.cpp', 'windows/host/transfer/TransferClipboard.cpp',
  'linux/src/host/tr_host_offer.c', 'linux/src/host/tr_host_sessions.c', 'linux/src/host/tr_host_transfer.c',
  'linux/src/transfer/tr_transfer.c', 'linux/src/transfer/tr_transfer_clipboard.c',
];
// A request the page itself got wrong, or a fault inside the host: "couldn't do that, try again" is all there is to say.
const NOTHING_TO_ADD = [
  /^(?:Invalid|Missing|Expected|Supply|Unsupported) /, /^Out of memory$/, /^(?:Web resource )?not found\.?$/i, /^Method not supported\.$/, /^Unknown endpoint\.$/, /^(?:TailRTC|SDP offer|Audio|Media startup)\b.* failed$/,
  /^Failed to initialize session$/, /^Video codec changed$/, /^Could not determine process identity\.$/, /MAC address/,
  /^No active IPv4 interface/, /^Direct port must be/, /^LanceRemote\.exe not found next to panel\.$/,
];

test('an error of a host that a person can meet has its own sentence', async () => {
  await setLocale('ko');
  const general = t('err.request');
  const unsaid = [];
  for (const file of HOST_ANSWERS) {
    const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
    const end = file.endsWith('.swift') ? '\\n' : ';';
    const calls = [...source.matchAll(new RegExp(
      `(?:tailhttp_send_error\\(|snprintf\\(err|replyError\\(|\\bfail\\(|\\berr(?:or)? = |set\\("error", |PlatformError\\(|return \\.error\\()[^${end}]*`, 'g'))];
    const texts = calls.flatMap(([call]) => [...call.matchAll(/"([A-Z](?:[^"\\]|\\.)* (?:[^"\\]|\\.)*)"/g)].map((m) => m[1]));
    assert.ok(texts.length, `${file}: no errors found, has its way to answer changed?`);
    for (const text of texts) {
      if (localizeError(text, undefined, 500) === general && !NOTHING_TO_ADD.some((known) => known.test(text))) unsaid.push(`${file}: ${text}`);
    }
  }
  await setLocale('en');
  assert.deepEqual(unsaid, [], 'add these to HOST_SENTENCES in web/i18n.js, or to NOTHING_TO_ADD');
});
