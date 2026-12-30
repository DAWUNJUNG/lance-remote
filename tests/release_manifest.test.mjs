import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REQUIRED, buildRelease, manifestKeys, rawPublicKey, signManifest, trustedPublicKey } from '../scripts/generate-latest-json.mjs';

const V = '2.5.101';
const files = {
  [`TailRemote-${V}-arm64.zip`]: ['macos-arm64'],
  [`TailRemote-${V}-arm64.dmg`]: ['macos-arm64-dmg'],
  [`TailRemote-${V}-x86_64.zip`]: ['macos-x86_64'],
  [`TailRemote-${V}-x86_64.dmg`]: ['macos-x86_64-dmg'],
  [`TailRemote-${V}-windows-x64.zip`]: ['windows-x64'],
  [`TailRemote-${V}-windows-x64-setup.exe`]: ['windows-x64-setup'],
  [`TailRemote-${V}-windows-arm64.zip`]: ['windows-arm64'],
  [`TailRemote-${V}-windows-arm64-setup.exe`]: ['windows-arm64-setup'],
  [`tailremote-host_${V}_amd64.deb`]: ['linux-deb-amd64', 'linux-deb-x86_64'],
  [`tailremote-host_${V}_arm64.deb`]: ['linux-deb-arm64'],
  [`tailremote-host_${V}_amd64_compat.deb`]: ['linux-deb-amd64-compat', 'linux-deb-x86_64-compat'],
  [`tailremote-host_${V}_arm64_compat.deb`]: ['linux-deb-arm64-compat'],
  [`tailremote-host-${V}-1.x86_64.rpm`]: ['linux-rpm-x86_64'],
  [`tailremote-host-${V}-1.aarch64.rpm`]: ['linux-rpm-aarch64', 'linux-rpm-arm64'],
  [`tailremote-host-${V}-1-x86_64.pkg.tar.zst`]: ['linux-arch-x86_64'],
  [`TailRemote-Viewer-${V}-mac-arm64.dmg`]: ['viewer-macos-arm64'],
  [`TailRemote-Viewer-${V}-win-x64.exe`]: ['viewer-windows-x64'],
  [`TailRemote-Viewer-${V}-linux-x86_64.AppImage`]: ['viewer-linux-x64-appimage'],
  [`TailRemote-Viewer-${V}-linux-amd64.deb`]: ['viewer-linux-x64-deb'],
  [`TailRemote-Viewer-${V}-linux-aarch64.rpm`]: ['viewer-linux-arm64-rpm'],
  [`TailRemote-Android-${V}.apk`]: ['android'],
  [`TailRemote-${V}-arm64.tar.xz`]: [],
  [`TailRemote-9.9.9-arm64.zip`]: [],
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
    `https://github.com/DAWUNJUNG/tailremote/releases/download/v${V}/TailRemote-Android-${V}.apk`);
  assert.equal(checksums.trim().split('\n').length, Object.keys(files).length);
  assert.throws(() => buildRelease({ version: '2.5.102', dir, notes: 'n' }), /Missing release files/);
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

// Three languages, one trust anchor: a key or address changed in only one of them strands that host.
test('macOS uses the same update key and addresses as shared/update_trust.h', () => {
  const swift = readFileSync(new URL('../macos/Sources/TailRemote/UpdaterTypes.swift', import.meta.url), 'utf8');
  const header = readFileSync(new URL('../shared/update_trust.h', import.meta.url), 'utf8');
  assert.ok(swift.includes(`"${trustedPublicKey()}"`));
  const repo = /TR_UPDATE_REPO_URL "([^"]+)"/.exec(header)[1];
  assert.ok(swift.includes(`"${repo}"`));
  assert.match(header, /"\/releases\/latest\/download\/latest\.json"/);
  assert.match(swift, /repoURL \+ "\/releases\/latest\/download\/latest\.json"/);
  assert.match(swift, /repoURL \+ "\/releases\/download\/"/);
});
