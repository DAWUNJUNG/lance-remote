import { createHash, verify } from 'node:crypto';
import { text } from './guard.js';

// The repository's first name, see shared/update_trust.h.
export const REPO = 'https://github.com/DAWUNJUNG/lance-version';
export const MANIFEST = `${REPO}/releases/latest/download/latest.json`;
const DOWNLOADS = `${REPO}/releases/download/`;

const semver = (v) => /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v ?? '')?.slice(1).map(Number) ?? null;
export function newer(a, b) {
  const [x, y] = [semver(a), semver(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** Manifest key of this app's own package. */
export function viewerKey({ platform, arch, appImage, rpm }) {
  if (platform === 'darwin') return `viewer-macos-${arch}`;
  if (platform === 'win32') return `viewer-windows-${arch}`;
  return `viewer-linux-${arch}-${appImage ? 'appimage' : rpm ? 'rpm' : 'deb'}`;
}

/** Manifest keys of the host package for this computer, best first. */
export function hostKeys({ platform, arch, rpm }) {
  const cpu = arch === 'x64' ? 'x86_64' : arch;
  if (platform === 'darwin') return [`macos-${cpu}-dmg`, `macos-${cpu}`];
  if (platform === 'win32') return [`windows-${arch}-setup`, 'windows-x64-setup'];
  return rpm ? [`linux-rpm-${cpu}`] : [`linux-deb-${cpu}`];
}

const lines = (v) => (typeof v === 'string' ? v.slice(0, 2000).split('\n').map((l) => text(l, 300)).filter(Boolean).slice(0, 12).join('\n') : '');

/** The package under the first matching key, or null if absent or not from our releases. */
export function pick(manifest, keys, lang) {
  for (const key of keys) {
    const p = Object.hasOwn(manifest?.platforms ?? {}, key) ? manifest.platforms[key] : null;
    const url = Array.isArray(p?.urls) && p.urls.find((u) => typeof u === 'string' && URL.parse(u)?.href === u && u.startsWith(DOWNLOADS));
    const file = url && decodeURIComponent(url.split('/').at(-1));
    if (url && semver(p.version) && /^[0-9a-f]{64}$/i.test(p.sha256) && /^[\w.+-]{1,150}$/.test(file)) {
      return { version: p.version, url, file, sha256: p.sha256.toLowerCase(), notes: lines(manifest.notesI18n?.[lang] || manifest.notes) };
    }
  }
  return null;
}

/** latest.json ends with `,"signature":"<base64>"}`; the signature covers every byte before that. */
export function openManifest(raw, publicKey) {
  const [, body, signature] = /^(.*),"signature":"([A-Za-z0-9+/]{86}==)"\}\n?$/s.exec(raw) ?? [];
  // 302a… is the fixed DER wrapping of a raw Ed25519 key.
  const key = { key: Buffer.from('302a300506032b6570032100' + Buffer.from(publicKey, 'base64').toString('hex'), 'hex'), format: 'der', type: 'spki' };
  if (!body || !verify(null, Buffer.from(body), key, Buffer.from(signature, 'base64'))) throw new Error('bad signature');
  return JSON.parse(body + '}');
}

export async function readManifest(fetcher, publicKey) {
  const res = await fetcher(MANIFEST, { signal: AbortSignal.timeout(15000), cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return openManifest(await res.text(), publicKey);
}

export async function download(pkg, fetcher) {
  const res = await fetcher(pkg.url, { signal: AbortSignal.timeout(20 * 60000), credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== pkg.sha256) throw new Error('checksum mismatch');
  return data;
}
