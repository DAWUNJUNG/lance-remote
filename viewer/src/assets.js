import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { originOf } from './guard.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

/** url path -> {type, body(base64)} for every file of the bundled web/. */
export function loadBundle(dir) {
  const files = new Map();
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const type = TYPES[path.extname(e.name)];
    if (!e.isFile() || !type) continue;
    const full = path.join(e.parentPath, e.name);
    files.set('/' + path.relative(dir, full).split(path.sep).join('/'), { type, body: readFileSync(full).toString('base64') });
  }
  return files;
}

const fileFor = (bundle, method, path) => (method === 'GET' ? bundle.get(path === '/' || path.startsWith('/display/') ? '/index.html' : path) : undefined);

/** A computer is only ever asked for its interface, never for a page, a script or a worker: those would get
 *  the bridge to this app. A download is `other`. What the bundle has is let through here and answered below. */
export const onlyInterface = (session, bundle, inside) => session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, async ({ url, method, resourceType }, done) => {
  const u = URL.parse(url);
  const wanted = !u || !/^(https?|wss?):$/.test(u.protocol) || (u.pathname.startsWith('/api/') ? /^(xhr|other)$/.test(resourceType) : fileFor(bundle, method, u.pathname));
  // Unencrypted only for a phone, and only while its name leads into Tailscale.
  done({ cancel: !wanted || (u?.protocol === 'http:' && !(await inside(u.hostname))) });
});

/** The name may lead elsewhere a moment after it was checked: an unencrypted answer counts only from where it really came. */
export const onlyInsideAnswers = (session, allInside) => session.webRequest.onHeadersReceived({ urls: ['http://*/*'] }, ({ url, ip }, done) => {
  // The viewer's own files come from the bundle and from no address.
  done({ cancel: URL.parse(url)?.pathname.startsWith('/api/') !== false && !(ip && allInside([{ address: ip, family: ip.includes(':') ? 'ipv6' : 'ipv4' }])) });
});

/**
 * Answer requests for the viewer's own files from the bundle. The page keeps the host's origin,
 * and only these exact paths are ever paused, so API calls, cookies, uploads and WebRTC take
 * their normal way to the host. (protocol.handle() would route every API call through Node and
 * lose the Origin header hosts insist on.)
 */
export async function serveBundle(wc, host, bundle) {
  const origin = originOf(host);
  const dbg = wc.debugger;
  dbg.attach('1.3');
  dbg.on('message', (_e, method, p) => {
    if (method !== 'Fetch.requestPaused') return;
    const url = URL.parse(p.request.url);
    const file = url?.origin === origin && fileFor(bundle(), p.request.method, url.pathname);
    const { requestId } = p;
    const refuse = () => dbg.sendCommand('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    if (!file) return void refuse();
    dbg.sendCommand('Fetch.fulfillRequest', {
      requestId, responseCode: 200, body: file.body,
      responseHeaders: Object.entries({
        'content-type': file.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        ...(file.type.startsWith('text/html') && {
          'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        }),
      }).map(([name, value]) => ({ name, value })),
    }).catch(refuse);
  });
  const paths = ['/', '/display/*', ...bundle().keys()];
  await dbg.sendCommand('Fetch.enable', {
    // In these patterns * is a wildcard and \\? a real question mark.
    patterns: paths.flatMap((p) => [p, `${p}\\?*`]).map((p) => ({ urlPattern: origin + p })),
  });
}
