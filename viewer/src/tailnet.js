import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BlockList } from 'node:net';
import { isPhone, parseHost, parseStatus, originOf, text } from './guard.js';

const MOBILE = new Set(['ios', 'tvos']);
const RANGES = new BlockList();
RANGES.addSubnet('100.64.0.0', 10);
RANGES.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');
/** Whether a name leads to devices of Tailscale and nowhere else, from session.resolveHost(). */
export const allInside = (endpoints) => endpoints.length > 0 && endpoints.every(({ address, family }) => RANGES.check(address, family));

function candidates() {
  const saved = process.env.TAILREMOTE_VIEWER_TAILSCALE; // tests: a saved answer, never a program
  if (saved?.endsWith('.json')) return [saved];
  if (process.platform === 'darwin') {
    return ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'];
  }
  if (process.platform === 'win32') {
    return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files']
      .filter(Boolean).map((d) => path.join(d, 'Tailscale', 'tailscale.exe'));
  }
  return ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/usr/sbin/tailscale', '/snap/bin/tailscale', '/run/current-system/sw/bin/tailscale'];
}

/** `tailscale status --json` -> {state, suffix, self, peers}. state: ok | login | stopped | error */
export function parseTailscale(json) {
  let s;
  try { s = JSON.parse(json); } catch { return { state: 'error', suffix: '', self: null, peers: [] }; }
  const backend = s?.BackendState;
  const state = backend === 'Running' ? 'ok'
    : backend === 'NeedsLogin' || backend === 'NeedsMachineAuth' ? 'login'
      : backend === 'Stopped' || backend === 'Starting' || backend === 'NoState' ? 'stopped' : 'error';
  const peer = (p) => {
    const os = text(p?.OS, 20).toLowerCase();
    const name = parseHost(p?.DNSName);
    const host = name && os === 'android' ? parseHost(`${name}:7444`) : name;
    return host && { host, name: text(p.HostName) || host.split('.')[0], os: os === 'darwin' ? 'macos' : os, online: p.Online === true };
  };
  return {
    state, suffix: text(s?.MagicDNSSuffix, 200), self: s?.Self ? peer(s.Self) : null,
    peers: Object.values(s?.Peer ?? {}).map(peer).filter((p) => p && !MOBILE.has(p.os)),
  };
}

export async function readTailscale() {
  const bin = candidates().find(existsSync);
  if (!bin) return { state: 'missing', suffix: '', self: null, peers: [] };
  if (bin.endsWith('.json')) return parseTailscale(readFileSync(bin, 'utf8'));
  return new Promise((resolve) => {
    // TAILSCALE_BE_CLI: the Mac app's own binary acts as the command line tool with it.
    execFile(bin, ['status', '--json'], {
      timeout: 8000, maxBuffer: 64 << 20, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: '1' },
    }, (err, out) => {
      // The CLI exits non-zero when logged out, but still prints the JSON.
      if (out?.trim().startsWith('{')) resolve(parseTailscale(out));
      else resolve({ state: err?.code === 'ENOENT' ? 'missing' : 'error', suffix: '', self: null, peers: [] });
    });
  });
}

/** Ask one computer whether it runs a Lance Version host. Certificates are always checked. A phone is asked who it is. */
export async function probe(host, fetcher, timeout = 6000) {
  try {
    const res = await fetcher(`${originOf(host)}/api/${isPhone(host) ? 'device' : 'status'}`, {
      signal: AbortSignal.timeout(timeout), cache: 'no-store', credentials: 'omit', redirect: 'error',
    });
    const body = await res.text();
    if (body.length > 2 << 20) return null;
    return parseStatus(JSON.parse(body));
  } catch {
    return null;
  }
}
