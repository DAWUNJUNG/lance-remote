import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { originOf } from './guard.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

/** url path -> {type, body(base64)} for every file of the bundled web/; null when unusable. */
export function loadBundle(dir) {
  try {
    const files = new Map();
    for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      const type = TYPES[path.extname(e.name)];
      if (!e.isFile() || !type) continue;
      const full = path.join(e.parentPath, e.name);
      files.set('/' + path.relative(dir, full).split(path.sep).join('/'), { type, body: readFileSync(full).toString('base64') });
    }
    return files.has('/index.html') && files.has('/app.js') ? files : null;
  } catch {
    return null;
  }
}

/**
 * Answer requests for the viewer's own files from the bundle. The page keeps the host's origin,
 * and only these exact paths are ever paused, so API calls, cookies, uploads and WebRTC take
 * their normal way to the host. (protocol.handle() would route every API call through Node and
 * lose the Origin header hosts insist on.) Any trouble lets the request go on to the host.
 */
export async function serveBundle(wc, host, bundle) {
  const origin = originOf(host);
  const pages = (p) => p === '/' || p.startsWith('/display/');
  const dbg = wc.debugger;
  dbg.attach('1.3');
  dbg.on('message', (_e, method, p) => {
    if (method !== 'Fetch.requestPaused') return;
    const url = URL.parse(p.request.url);
    const file = url?.origin === origin && p.request.method === 'GET' && !url.searchParams.has('token')
      && bundle.get(pages(url.pathname) ? '/index.html' : url.pathname);
    const { requestId } = p;
    const pass = () => dbg.sendCommand('Fetch.continueRequest', { requestId }).catch(() => {});
    if (!file) return void pass();
    dbg.sendCommand('Fetch.fulfillRequest', {
      requestId, responseCode: 200, body: file.body,
      responseHeaders: Object.entries({
        'content-type': file.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        ...(file.type.startsWith('text/html') && {
          'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        }),
      }).map(([name, value]) => ({ name, value })),
    }).catch(pass);
  });
  const paths = ['/', '/display/*', ...bundle.keys()];
  await dbg.sendCommand('Fetch.enable', {
    // In these patterns * is a wildcard and \\? a real question mark.
    patterns: paths.flatMap((p) => [p, `${p}\\?*`]).map((p) => ({ urlPattern: origin + p })),
  });
}
