#!/usr/bin/env node
// Writes the signed update manifest (latest.json) and SHA256SUMS for one release.
//
//   UPDATE_SIGNING_KEY="$(cat key.pem)" node scripts/generate-latest-json.mjs \
//     --version 2.5.101 --artifacts-dir release-artifacts
//
// The file ends with exactly `,"signature":"<base64>"}` and a newline. The Ed25519 signature
// covers every byte before that suffix, so a host can check it before parsing any JSON.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = 'DAWUNJUNG/tailremote';
const root = fileURLToPath(new URL('..', import.meta.url));

/** The public key compiled into the hosts. */
export function trustedPublicKey() {
  return /TR_UPDATE_PUBLIC_KEY_B64 "([^"]+)"/.exec(readFileSync(join(root, 'shared/update_trust.h'), 'utf8'))[1];
}

const viewerOs = { mac: 'macos', win: 'windows', linux: 'linux' };
const cpu = { x64: 'x64', amd64: 'x64', x86_64: 'x64', arm64: 'arm64', aarch64: 'arm64' };

/** Manifest keys served by one release file; empty for a file no updater asks for. */
export function manifestKeys(file, version) {
  const v = version.replaceAll('.', '\\.');
  const m = (re) => new RegExp(`^${re}$`).exec(file);
  let r;
  if ((r = m(`TailRemote-${v}-(arm64|x86_64)\\.(zip|dmg)`))) return [`macos-${r[1]}${r[2] === 'dmg' ? '-dmg' : ''}`];
  if ((r = m(`TailRemote-${v}-windows-(x64|arm64)(-setup)?\\.(?:zip|exe)`))) return [`windows-${r[1]}${r[2] ?? ''}`];
  // The desktop viewer names every CPU the same way, so each Linux package also gets that spelling.
  if ((r = m(`tailremote-host_${v}_(amd64|arm64)(_compat)?\\.deb`))) {
    const suffix = r[2] ? '-compat' : '';
    return [`linux-deb-${r[1]}${suffix}`, ...(r[1] === 'amd64' ? [`linux-deb-x86_64${suffix}`] : [])];
  }
  if ((r = m(`tailremote-host-${v}-1\\.(x86_64|aarch64)\\.rpm`))) {
    return [`linux-rpm-${r[1]}`, ...(r[1] === 'aarch64' ? ['linux-rpm-arm64'] : [])];
  }
  if (m(`tailremote-host-${v}-1-x86_64\\.pkg\\.tar\\.zst`)) return ['linux-arch-x86_64'];
  if ((r = m(`TailRemote-Viewer-${v}-(mac|win|linux)-(x64|amd64|x86_64|arm64|aarch64)\\.(dmg|exe|deb|rpm|AppImage)`))) {
    return [`viewer-${viewerOs[r[1]]}-${cpu[r[2]]}${r[1] === 'linux' ? `-${r[3].toLowerCase()}` : ''}`];
  }
  if (m(`TailRemote-(?:Android-)?${v}(?:-android)?\\.apk`)) return ['android'];
  return [];
}

export const REQUIRED = [
  'macos-arm64', 'macos-arm64-dmg', 'macos-x86_64', 'macos-x86_64-dmg',
  'windows-x64', 'windows-x64-setup', 'windows-arm64', 'windows-arm64-setup',
  'linux-deb-amd64', 'linux-deb-arm64', 'linux-deb-amd64-compat', 'linux-deb-arm64-compat',
  'linux-rpm-x86_64', 'linux-rpm-aarch64',
];

export function signManifest(manifest, privateKeyPem) {
  const body = JSON.stringify(manifest).slice(0, -1);
  return `${body},"signature":"${sign(null, Buffer.from(body), privateKeyPem).toString('base64')}"}\n`;
}

export function rawPublicKey(privateKeyPem) {
  const spki = createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'der' });
  return spki.subarray(-32).toString('base64');
}

export function buildRelease({ version, dir, notes, notesI18n, tag = `v${version}`, allowMissing = false }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a release version: ${version}`);
  const platforms = {};
  const sums = [];
  for (const file of readdirSync(dir).filter((f) => !/^(latest\.json|SHA256SUMS)$/.test(f)).sort()) {
    const sha256 = createHash('sha256').update(readFileSync(join(dir, file))).digest('hex');
    sums.push(`${sha256}  ${file}\n`);
    for (const key of manifestKeys(file, version)) {
      if (platforms[key]) throw new Error(`Two files for ${key}`);
      platforms[key] = { version, urls: [`https://github.com/${REPO}/releases/download/${tag}/${file}`], sha256 };
    }
  }
  const missing = REQUIRED.filter((key) => !platforms[key]);
  if (missing.length && !allowMissing) throw new Error(`Missing release files for: ${missing.join(', ')}`);
  return {
    manifest: { version, pubDate: new Date().toISOString().slice(0, 10), notes, ...(notesI18n && { notesI18n }), platforms },
    checksums: sums.join(''),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values: a } = parseArgs({ options: {
    version: { type: 'string' }, 'artifacts-dir': { type: 'string', default: 'release-artifacts' },
    'notes-file': { type: 'string' }, 'notes-i18n-file': { type: 'string' }, 'allow-missing': { type: 'boolean' },
  } });
  const version = (a.version ?? '').replace(/^v/, '');
  const dir = a['artifacts-dir'];
  const key = process.env.UPDATE_SIGNING_KEY;
  if (!key) throw new Error('UPDATE_SIGNING_KEY is not set');
  if (rawPublicKey(key) !== trustedPublicKey()) throw new Error('UPDATE_SIGNING_KEY does not match the key compiled into the hosts');
  const read = (f) => (f && existsSync(f) ? readFileSync(f, 'utf8').trim() : '');
  const { manifest, checksums } = buildRelease({
    version, dir, allowMissing: a['allow-missing'],
    notes: read(a['notes-file']) || `TailRemote ${version}`,
    notesI18n: read(a['notes-i18n-file']) ? JSON.parse(read(a['notes-i18n-file'])) : undefined,
  });
  const signed = signManifest(manifest, key);
  writeFileSync(join(dir, 'latest.json'), signed);
  writeFileSync(join(dir, 'SHA256SUMS'), checksums + `${createHash('sha256').update(signed).digest('hex')}  latest.json\n`);
  console.log(`latest.json for ${version}: ${Object.keys(manifest.platforms).join(', ')}`);
}
