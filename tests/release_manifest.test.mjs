import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REQUIRED, buildRelease, checkRelease, manifestKeys, rawPublicKey, signManifest, trustedPublicKey } from '../scripts/generate-latest-json.mjs';

const V = '2.5.101';
const files = {
  [`LanceRemote-${V}-arm64.zip`]: ['macos-arm64'],
  [`LanceRemote-${V}-arm64.dmg`]: ['macos-arm64-dmg'],
  [`LanceRemote-${V}-x86_64.zip`]: ['macos-x86_64'],
  [`LanceRemote-${V}-x86_64.dmg`]: ['macos-x86_64-dmg'],
  [`LanceRemote-${V}-windows-x64.zip`]: ['windows-x64'],
  [`LanceRemote-${V}-windows-x64-setup.exe`]: ['windows-x64-setup'],
  [`LanceRemote-${V}-windows-arm64.zip`]: ['windows-arm64'],
  [`LanceRemote-${V}-windows-arm64-setup.exe`]: ['windows-arm64-setup'],
  [`lance-remote-host_${V}_amd64.deb`]: ['linux-deb-amd64', 'linux-deb-x86_64'],
  [`lance-remote-host_${V}_arm64.deb`]: ['linux-deb-arm64'],
  [`lance-remote-host_${V}_amd64_compat.deb`]: ['linux-deb-amd64-compat', 'linux-deb-x86_64-compat'],
  [`lance-remote-host_${V}_arm64_compat.deb`]: ['linux-deb-arm64-compat'],
  [`lance-remote-host-${V}-1.x86_64.rpm`]: ['linux-rpm-x86_64'],
  [`lance-remote-host-${V}-1.aarch64.rpm`]: ['linux-rpm-aarch64', 'linux-rpm-arm64'],
  [`lance-remote-host-${V}-1-x86_64.pkg.tar.zst`]: ['linux-arch-x86_64'],
  [`LanceRemote-Viewer-${V}-mac-arm64.dmg`]: ['viewer-macos-arm64'],
  [`LanceRemote-Viewer-${V}-mac-x64.dmg`]: ['viewer-macos-x64'],
  [`LanceRemote-Viewer-${V}-win-x64.exe`]: ['viewer-windows-x64'],
  [`LanceRemote-Viewer-${V}-win-arm64.exe`]: ['viewer-windows-arm64'],
  [`LanceRemote-Viewer-${V}-linux-x86_64.AppImage`]: ['viewer-linux-x64-appimage'],
  [`LanceRemote-Viewer-${V}-linux-amd64.deb`]: ['viewer-linux-x64-deb'],
  [`LanceRemote-Viewer-${V}-linux-x86_64.rpm`]: ['viewer-linux-x64-rpm'],
  [`LanceRemote-Viewer-${V}-linux-arm64.AppImage`]: ['viewer-linux-arm64-appimage'],
  [`LanceRemote-Viewer-${V}-linux-arm64.deb`]: ['viewer-linux-arm64-deb'],
  [`LanceRemote-Viewer-${V}-linux-aarch64.rpm`]: ['viewer-linux-arm64-rpm'],
  [`LanceRemote-Android-${V}.apk`]: ['android-view'],
  [`LanceRemote-Android-PhoneControl-${V}.apk`]: ['android'],
  [`LanceRemote-${V}-arm64.tar.xz`]: [],
  [`LanceRemote-9.9.9-arm64.zip`]: [],
};

test('release files map to the manifest keys the updaters ask for', () => {
  for (const [file, keys] of Object.entries(files)) assert.deepEqual(manifestKeys(file, V), keys, file);
});

test('a complete release is written, an incomplete one is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tr-manifest-'));
  for (const file of Object.keys(files)) writeFileSync(join(dir, file), file);
  const { manifest, checksums } = buildRelease({ version: V, dir, notes: 'n' });
  for (const key of REQUIRED) assert.ok(manifest.platforms[key], key);
  assert.equal(manifest.platforms.android.urls[0],
    `https://github.com/DAWUNJUNG/lance-version/releases/download/v${V}/LanceRemote-Android-PhoneControl-${V}.apk`);
  assert.equal(checksums.trim().split('\n').length, Object.keys(files).length);
  assert.throws(() => buildRelease({ version: '2.5.102', dir, notes: 'n' }), /Missing release files/);
});

test('a finished release is checked like an updater does', () => {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const dir = mkdtempSync(join(tmpdir(), 'tr-check-'));
  for (const file of Object.keys(files)) writeFileSync(join(dir, file), file);
  const { manifest, checksums } = buildRelease({ version: V, dir, notes: 'n' });
  const write = (m, key = pem) => writeFileSync(join(dir, 'latest.json'), signManifest(m, key));
  writeFileSync(join(dir, 'SHA256SUMS'), checksums);
  const check = () => checkRelease(dir, V, rawPublicKey(pem));

  write(manifest);
  assert.equal(check(), Object.keys(manifest.platforms).length);
  assert.throws(() => checkRelease(dir, V), /bad signature/); // the real key did not sign this
  const { android, ...others } = manifest.platforms;
  write({ ...manifest, platforms: others });
  assert.throws(check, /Missing in latest\.json: android/);
  write({ ...manifest, platforms: { ...others, android: { ...android, urls: ['https://example.com/a.apk'] } } });
  assert.throws(check, /android|ENOENT/);
  write(manifest);
  writeFileSync(join(dir, `LanceRemote-Android-${V}.apk`), 'truncated');
  assert.throws(check, /android-view: wrong/);
});

test('the signature covers everything before the signature field', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const text = signManifest({ version: V, notes: '한글', platforms: {} }, pem);
  const [, body, signature] = /^(.*),"signature":"([A-Za-z0-9+/=]{88})"\}\n$/s.exec(text);
  assert.ok(verify(null, Buffer.from(body), publicKey, Buffer.from(signature, 'base64')));
  assert.equal(JSON.parse(text).version, V);
  assert.equal(rawPublicKey(pem).length, 44);
});

// Four languages, one trust anchor: a key or address changed in only one of them strands that host.
test('every updater uses the update key and addresses of shared/update_trust.h', () => {
  const swift = readFileSync(new URL('../macos/Sources/TailRemote/UpdaterTypes.swift', import.meta.url), 'utf8');
  const header = readFileSync(new URL('../shared/update_trust.h', import.meta.url), 'utf8');
  assert.ok(swift.includes(`"${trustedPublicKey()}"`));
  const repo = /TR_UPDATE_REPO_URL "([^"]+)"/.exec(header)[1];
  assert.ok(swift.includes(`"${repo}"`));
  assert.match(header, /"\/releases\/latest\/download\/latest\.json"/);
  assert.match(swift, /repoURL \+ "\/releases\/latest\/download\/latest\.json"/);
  assert.match(swift, /repoURL \+ "\/releases\/download\/"/);
  const viewer = readFileSync(new URL('../viewer/src/update.js', import.meta.url), 'utf8');
  const android = readFileSync(new URL('../android/app/build.gradle.kts', import.meta.url), 'utf8');
  const { updateKey } = JSON.parse(readFileSync(new URL('../viewer/package.json', import.meta.url), 'utf8'));
  assert.ok(updateKey === trustedPublicKey() && viewer.includes(`'${repo}'`), 'viewer');
  // Before buildTypes: a debug build may trust another key, for rehearsals.
  const always = android.slice(0, android.indexOf('buildTypes'));
  assert.ok(always.includes(`"UPDATE_KEY", "\\"${trustedPublicKey()}\\""`) && always.includes(`"RELEASES", "\\"${repo}/releases\\""`), 'android');
});

test('a release goes out only with every product, checked before and after the upload', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(yml, /needs: \[meta, linux, macos, windows, viewer, android\]/);
  assert.doesNotMatch(yml, /allow-missing|continue-on-error|if: always/);
  const order = ['generate-latest-json.mjs --version', '--check --version "$VERSION" --artifacts-dir release',
    'gh release create "v$VERSION" release/* --draft', 'gh release download "v$VERSION"',
    '--check --version "$VERSION" --artifacts-dir uploaded', '--draft=false --latest'].map((step) => yml.indexOf(step));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), String(order));
});
