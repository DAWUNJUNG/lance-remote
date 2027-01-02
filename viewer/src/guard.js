// Everything a remote computer or a page says is untrusted: parse it here, once.
export const PORT = 7443;
/** A phone that is controlled has no certificate: http, inside Tailscale's own encryption. Its host is `name.ts.net:7444`. */
const PHONE = /\.ts\.net:7444$/;
export const isPhone = (host) => PHONE.test(host);
/** What the link of a phone signs in with. */
export const codeIn = (link) => (typeof link === 'string' && /\/T\/([0-9a-f]{32})(?![0-9a-z])/.exec(link)?.[1]) || '';
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PLATFORMS = new Set(['macos', 'windows', 'linux', 'android']);
const PHASES = new Set(['connecting', 'connected', 'auth', 'locked', 'failed']);

const plain = (v, max) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max) : '';
/** Macs report Korean names as separate letters (NFD), which Windows draws apart. */
export const text = (v, max = 120) => plain(v, max * 4).normalize('NFC').slice(0, max);
const px = (v) => (Number.isFinite(v) && v > 0 && v < 1e5 ? Math.round(v) : 0);

/** A full DNS name (and a phone's port), or null. Accepts what people paste: a bare name, a URL, a trailing dot. */
export function parseHost(input, suffix = '') {
  const phone = text(input, 300).toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  if (PHONE.test(phone)) return parseHost(phone.slice(0, -5)) && phone;
  let s = text(input, 300).toLowerCase().replace(/^https:\/\//, '').replace(/[/?#].*$/, '');
  s = s.replace(new RegExp(`:${PORT}$`), '').replace(/\.$/, '');
  if (s && !s.includes('.') && suffix) s += '.' + suffix.toLowerCase().replace(/^\.|\.$/g, '');
  const labels = s.split('.');
  // An all-numeric last label is an IP address: no certificate can match it.
  if (s.length > 253 || labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels.at(-1))) return null;
  return s;
}

export const isHost = (v) => typeof v === 'string' && parseHost(v) === v;
export const isDisplay = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && v === plain(v, 200);
export const originOf = (host) => (isPhone(host) ? `http://${host}` : `https://${host}:${PORT}`);
export const displayUrl = (host, display) => `${originOf(host)}/display/${encodeURIComponent(display)}`;

/** May a tile showing `host` go to `url` by itself? Only to viewer pages of the same host. */
export function mayNavigate(host, url) {
  const u = URL.parse(url);
  return Boolean(u && u.origin === originOf(host) && !u.username && (u.pathname === '/' || u.pathname.startsWith('/display/')));
}

export const isWebLink = (url) => ['https:', 'http:'].includes(URL.parse(url)?.protocol);

function parseDisplays(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 16).filter((d) => isDisplay(d?.id)).map((d) => ({
    id: d.id, name: text(d.name), width: px(d.width), height: px(d.height), primary: d.primary === true,
    place: Array.isArray(d.place) && d.place.length === 4 && d.place.every((n) => Number.isInteger(n) && Math.abs(n) <= 1e5) && d.place[2] > 0 && d.place[3] > 0 ? d.place : null,
  }));
}

/** GET /api/status, reduced to what the app shows. Null when it is not a Lance Remote host. */
export function parseStatus(s) {
  if (!s || typeof s !== 'object') return null;
  if (s.authRequired === true) return { name: '', platform: '', displays: [], auth: true, ask: s.code === 'device', sameDevice: false };
  if (!PLATFORMS.has(s.platform)) return null;
  return {
    name: text(s.name), platform: s.platform, displays: parseDisplays(s.displays),
    auth: false, locked: s.sessionLocked === true, sameDevice: s.sameDevice === true,
  };
}

/** The page's trNative.state() report. */
export function parseViewerState(s) {
  if (!s || typeof s !== 'object' || !PHASES.has(s.phase)) return null;
  return {
    phase: s.phase, hostName: text(s.hostName),
    session: typeof s.session === 'string' && /^[\w-]{1,80}$/.test(s.session) ? s.session : '',
    displayId: isDisplay(s.displayId) ? s.displayId : '', displays: parseDisplays(s.displays), watching: s.watching === true,
  };
}

/** Is this IPC message from the top frame of a page we loaded from `origin`? */
export function fromOwnPage(event, origin) {
  const f = event.senderFrame;
  return Boolean(f && f === event.sender.mainFrame && URL.parse(f.url)?.origin === origin);
}
