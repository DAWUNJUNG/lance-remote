import { LANGUAGES, translator } from '../strings.js';
import { LICENSES } from './licenses.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const popout = location.search === '?popout';
let s; // last state from main.js
let t = translator('en');

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  computers: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  monitor: svg('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M9 20h6"/>'),
  laptop: svg('<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 19h19"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'), x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  gear: svg('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>'),
  full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), unfull: svg('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  sound: svg('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11"/>'), mute: svg('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 10l5 5M21 10l-5 5"/>'),
  out: svg('<path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4"/>'), back: svg('<path d="M10 20H4v-6M4 20l8-8M6 10V6a2 2 0 012-2h10a2 2 0 012 2v10a2 2 0 01-2 2h-4"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'), phone: svg('<rect x="7" y="3" width="10" height="18" rx="2.2"/><path d="M11 18h2"/>'),
  more: svg('<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.6"/>'), keys: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>'),
  link: svg('<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.3 11l7.4-4M8.3 13l7.4 4"/>'),
};
const LAYOUTS = {
  1: '', '2h': '<path d="M12 5v14"/>', '2v': '<path d="M3 12h18"/>', 3: '<path d="M14 5v14M14 12h7"/>', 4: '<path d="M12 5v14M3 12h18"/>',
  6: '<path d="M9 5v14M15 5v14M3 12h18"/>', 9: '<path d="M9 5v14M15 5v14M3 9.7h18M3 14.3h18"/>',
};
const frame = (d) => svg(`<rect x="3" y="5" width="18" height="14" rx="2"/>${d}`);
const icon = (cmd, pic, label, extra = '') => `<button class="icon" data-do='${esc(JSON.stringify(cmd))}' title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${pic}</button>`;
const btn = (cmd, label, cls) => `<button class="${cls}" data-do='${esc(JSON.stringify(cmd))}'>${esc(label)}</button>`;

/** Redraw only when the markup really changed: keeps focus, scroll position and typing. */
function put(el, html) {
  if (el.shown === html) return false;
  const name = (n) => n.dataset.do ?? n.dataset.set ?? ('add' in n.dataset ? 'add' : null);
  const at = el.contains(document.activeElement) ? name(document.activeElement) : null;
  const open = [...el.querySelectorAll('details')].map((d) => d.open);
  el.shown = html;
  el.innerHTML = html;
  el.querySelectorAll('details').forEach((d, i) => { d.open = Boolean(open[i]); });
  if (at) [...el.querySelectorAll('[data-do],[data-set],[data-add]')].find((n) => name(n) === at)?.focus();
  return true;
}

function keysChip() {
  if (s.popout ? s.tile.watching : s.slots.find((p) => p.active)?.watching) return ''; // nothing is sent
  const { capture, able, refused } = s.keys;
  const label = s.here ? t('keysHere') : capture && able ? t('keysRemote') : t('keysPartly');
  return `<button class="keys ${capture && able && !s.here ? 'on' : ''}" data-do='${s.mac && capture && refused ? '["keyHelp"]' : '["capture"]'}' aria-pressed="${capture}" aria-label="${esc(label)}" title="${esc(`${label}\n${s.wayland ? t('waylandHelp') : t(s.mac && capture && refused ? 'keysWhy' : 'keysHint')}`)}">${I.keys}<span>${esc(label)}</span></button>`;
}

function top() {
  const tiled = Boolean(s.layout) || s.slots.length > 0;
  return `<button class="tab home ${s.page === 'home' ? 'on' : ''}" data-do='["go","home"]' title="${esc(t('home'))}" aria-label="${esc(t('home'))}">${I.computers}<span class="cut">${esc(t('home'))}</span></button>
  <div class="tabs" role="tablist">${s.tabs.map((x) => `<div class="tab ${x.id === s.page ? 'on' : ''}" role="tab" tabindex="0" aria-selected="${x.id === s.page}" data-do='["go","${x.id}"]' style="-webkit-app-region:no-drag" title="${esc(x.name)}"><span class="cut">${esc(x.name)}</span>${x.n > 1 ? `<span class="dim">${x.n}</span>` : ''}<button class="x" data-do='["closeTab","${x.id}"]' aria-label="${esc(t('close'))}">${I.x}</button></div>`).join('')}</div>
  ${s.tabs.length ? icon(['newTab'], I.plus, t('newTab')) : ''}
  <div class="grow"></div>
  ${s.update.phase === 'ready' && !s.settings.autoUpdate ? `<button class="soft new" data-do='["askUpdate"]' aria-haspopup="menu" title="${esc(t('upReady', { v: s.update.version }))}">${esc(t('upShort'))}</button>` : ''}
  ${tiled ? `<button class="chip" data-do='["layouts"]' aria-haspopup="menu" title="${esc(t('layouts'))}" aria-label="${esc(t('layouts'))}">${frame(LAYOUTS[s.layout] ?? '')}<span>${esc(t('layouts'))}</span></button>` + keysChip() + icon(['full'], s.full ? I.unfull : I.full, t('fullscreen')) : ''}
  ${icon(['go', 'settings'], I.gear, t('settings'), s.page === 'settings' ? 'aria-pressed="true"' : '')}`;
}

const size = (d) => (d.width ? `${d.width}×${d.height}` : '');
const screensOf = (c) => (c.displays.length ? c.displays : [{ id: 'main', name: '' }]);
const screenName = (d, i) => d.name || t('monitorN', { n: i + 1 });

function card(c) {
  const main = c.displays.find((d) => d.primary) ?? screensOf(c)[0];
  const status = c.ask ? t('needAllow') : c.auth ? t('needCode') : c.locked ? t('locked') : t('ready');
  return `<section class="card"><button class="open" title="${esc(c.name)}" data-do='${esc(JSON.stringify(['open', c.host, main.id]))}'>
    <span class="art">${c.os === 'macos' ? I.laptop : c.os === 'android' ? I.phone : I.monitor}</span>
    <span class="grow"><b class="cut">${esc(c.name)}</b><span class="row dim"><i class="dot ${c.auth || c.locked ? 'auth' : 'ok'}"></i><span class="cut">${esc([{ macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android' }[c.os], status].filter(Boolean).join(' · '))}</span></span></span></button>
    ${c.displays.length > 1 ? `<div class="screens">${c.displays.map((d, i) => `<div class="row"><button class="screen" title="${esc(screenName(d, i))}" data-do='${esc(JSON.stringify(['open', c.host, d.id]))}'>${I.monitor}<span class="grow cut">${esc(screenName(d, i))}</span><span>${size(d)}</span></button>${s.tabs.length ? icon(['beside', c.host, d.id], I.plus, `${t('beside')}: ${screenName(d, i)}`) : ''}</div>`).join('')}</div>` : ''}
    ${c.displays.length > 1 || s.tabs.length || c.manual ? `<div class="actions">${c.displays.length > 1 ? btn(['openMonitors', c.host], t('openMonitors', { n: c.displays.length }), 'soft') : ''}${s.tabs.length ? btn(['beside', c.host, main.id], t('beside'), 'soft') : ''}${c.manual ? btn(['forget', c.host], t('remove'), 'quiet') : ''}</div>` : ''}</section>`;
}

function blank(pic, title, sub, buttons = '') {
  return `<div class="blank"><div class="art">${pic}</div><h2>${esc(title)}</h2><p class="dim">${esc(sub)}</p>${buttons && `<div class="row">${buttons}</div>`}</div>`;
}

function home() {
  const { state, computers } = s.net;
  const up = computers.filter((c) => c.up);
  const away = computers.filter((c) => !c.up);
  const trouble = { missing: ['tsMissing', 'tsGet'], login: ['tsLogin', 'tsOpen'], stopped: ['tsStopped', 'tsOpen'], error: ['tsError', 'tsOpen'] }[state];
  const many = up.reduce((n, c) => n + screensOf(c).length, 0) > 1;
  let body;
  if (up.length) body = `<div class="cards">${up.map(card).join('')}</div>`;
  else if (trouble) body = blank(I.link, t(trouble[0]), t(trouble[0] + 'Sub'), btn(['tailscale'], t(trouble[1]), 'primary') + btn(['refresh'], t('refresh'), 'quiet'));
  else if (state === 'searching' || away.some((c) => c.up === null && c.os !== 'ios')) body = blank(I.computers, t('searching'), '');
  else body = blank(I.computers, t('noneTitle'), t('none'), btn(['refresh'], t('refresh'), 'soft') + `<button class="quiet" data-add>${esc(t('add'))}</button>`);
  return `<div><div class="head"><div class="grow"><h1>${esc(t('home'))}</h1><p class="dim">${esc(up.length ? t('homeSub') : '')}</p></div>
    ${up.length ? `<button class="quiet" data-add>${esc(t('add'))}</button>${btn(['refresh'], t('refresh'), 'quiet')}` : ''}${many ? btn(['openAll'], t('openAll'), 'primary') : ''}</div>${updateBanner()}${body}
    ${away.length && state !== 'searching' ? `<div class="away"><h2>${esc(t('others'))}</h2><ul>${away.map((c) => `<li><span class="art">${/^(ios|android)$/.test(c.os) ? I.phone : c.os === 'macos' ? I.laptop : I.monitor}</span><span>${esc(c.name)}</span><span class="grow dim">${esc(c.os === 'ios' ? t('noHostIos') : c.os === 'tvos' ? t('noHostTv') : c.up === null ? t('searching') : !c.online ? t('offline') : t(c.os === 'android' ? 'noHostPhone' : 'noHost') + (c.manual ? ` ${t('checkName')}` : ''))}</span>${c.manual ? btn(['forget', c.host], t('remove'), 'quiet') : ''}</li>`).join('')}</ul></div>` : ''}</div>`;
}

function updateBanner() {
  const { phase, version, notes } = s.update;
  const act = { found: ['upFound', 'getUpdate', 'upGet'], ready: [s.settings.autoUpdate ? 'upReadyAuto' : 'upReady', 'applyUpdate', 'upRestart'] }[phase];
  return act ? `<div class="set"><div><div class="grow">${esc(t(act[0], { v: version }))}${notes ? `<p class="notes">${esc(notes)}</p>` : ''}</div>${btn([act[1]], t(act[2]), 'soft')}</div></div>` : '';
}

const select = (key, label, options) => `<select data-set="${key}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${v}" ${s.settings[key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const toggle = (key, label, help, on = s.settings[key]) => `<div><label class="grow" for="t-${key}">${esc(label)}${help ? `<p>${esc(help)}</p>` : ''}</label><input type="checkbox" role="switch" id="t-${key}" data-set="${key}" ${on ? 'checked' : ''}></div>`;

function settings() {
  const C = s.mac ? '⌃⌥⇧ ' : 'Ctrl+Alt+Shift+';
  const { phase, version } = s.update;
  const up = { checking: 'checking', latest: 'upToDate', error: 'upError', found: 'upFound', loading: 'upLoading', ready: s.settings.autoUpdate ? 'upReadyAuto' : 'upReady', opened: s.mac ? 'upMac' : 'upOpened', failed: 'dlFailed' }[phase];
  const upButton = phase === 'found' || phase === 'failed' ? btn(['getUpdate'], t('upGet'), 'soft') : phase === 'ready' ? btn(['applyUpdate'], t('upRestart'), 'primary') : phase === 'checking' || phase === 'loading' ? '' : btn(['checkUpdate'], t('check'), 'soft');
  return `<div style="max-width:680px"><div class="head"><h1>${esc(t('settings'))}</h1></div>
  <h2>${esc(t('sGeneral'))}</h2><div class="set">
    <div><span class="grow">${esc(t('sLang'))}</span>${select('lang', t('sLang'), [['auto', t('auto')], ...Object.entries(LANGUAGES)])}</div>
    <div><span class="grow">${esc(t('sTheme'))}</span>${select('theme', t('sTheme'), [['system', t('auto')], ['light', t('light')], ['dark', t('dark')]])}</div>
    ${toggle('login', t('sLogin'), '', s.login)}
  </div>
  <h2>${esc(t('sUpdate'))}</h2><div class="set"><div><div class="grow">${esc(t('version', { v: s.version }))}${up ? `<p>${esc(t(up, { v: version }))}</p>` : ''}</div>${upButton}</div>${toggle('autoUpdate', t('sAuto'), t('sAutoHelp'))}</div>
  <h2>${esc(t('sHost'))}</h2><div class="set"><div><p class="grow">${esc(t({ running: 'hostRunning', installed: 'hostInstalled', none: 'hostNone' }[s.hostHere]))}</p>${s.hostHere === 'none' ? btn(['hostInstall'], t('hostGet'), 'soft') : btn(['hostOpen'], t('hostOpen'), 'soft')}</div></div>
  <h2>${esc(t('sKeyboard'))}</h2><div class="set">
    <div><div class="grow">${esc(t('sKeymap'))}<p>${esc(t('sSmartHelp'))}</p></div>${select('keymap', t('sKeymap'), [['smart', t('kSmart')], ['swap', t('kSwap')], ['raw', t('kRaw')]])}</div>
    ${toggle('capsHangul', t('sCaps'))}
    ${toggle('capture', t('sCapture'), s.wayland ? t('waylandHelp') : t('sCaptureHelp'))}
    ${s.mac && s.keys.refused ? `<div><p class="grow">${esc(t(s.accessLost ? 'axLost' : 'axTitle'))}<br>${esc(t(s.accessLost ? 'axAgain' : 'axHelp', { app: s.name }))}</p>${btn(['permission'], t('axOpen'), 'soft')}</div>` : ''}
  </div>
  <h2>${esc(t('sChords'))}</h2><div class="set">${[['chordFocus', '← → ↑ ↓'], ['chordNumber', '1–9'], ['chordMax', 'Enter'], ['chordTab', 'Tab'], ['chordFull', 'F'], ['chordEsc', 'F12'], ['chordBar', 'M']].map(([k, v]) => `<div><span class="grow">${esc(t(k))}</span><kbd>${C}${v}</kbd></div>`).join('')}</div>
  <h2>${esc(t('sAbout'))}</h2><div class="set"><div><span class="grow">${esc(t('source'))}</span>${btn(['source'], t('openLink'), 'soft')}</div>
    <details><summary>${esc(t('licenses'))}</summary><pre tabindex="0">${esc(LICENSES)}</pre>${btn(['chromium'], t('chromium'), 'soft')}</details></div></div>`;
}

function picker(id) {
  const up = s.net.computers.filter((c) => c.up);
  return `<div class="fill"><div><h2>${esc(up.length ? t('emptyTitle') : t('emptyNone'))}</h2>${up.flatMap((c) => screensOf(c).map((d, i) => `<button class="screen" data-do='${esc(JSON.stringify(['fill', id, c.host, d.id]))}'>${I.monitor}<span class="grow cut">${esc(c.name)}${c.displays.length > 1 ? ` <span class="dim">· ${esc(screenName(d, i))}</span>` : ''}</span></button>`)).join('')}
  ${s.several ? `<p style="text-align:center">${btn(['closePlace', id], t('emptyClose'), 'quiet')}</p>` : ''}</div></div>`;
}

const title = (p) => `<i class="dot ${p.phase}" title="${esc(t(p.phase))}"></i><span class="grow who"><span class="cut">${esc(p.name)}</span>${p.displayName ? ` <span class="cut dim">· ${esc(p.displayName)}</span>` : ''}</span>`;
const tileButtons = (id, p) => (p.watching ? `<button class="chip on eye" data-do='["watch","${id}"]' title="${esc(t('watchOff'))}" aria-label="${esc(t('watchOff'))}">${I.eye}<span>${esc(t('watching'))}</span></button>` : '') + icon(['mute', id], p.muted ? I.mute : I.sound, p.muted ? t('soundOn') : t('sound'), `aria-pressed="${p.muted}"`)
  + (s.several && !popout ? icon(['maximize', id], p.max ? I.unfull : I.full, p.max ? t('restore') : t('maximize')) : '')
  + icon(['popout', id], p.out ? I.back : I.out, p.out ? t('back') : t('popout')) + icon(['menu', id], I.more, t('more'), 'aria-haspopup="menu"');

const silent = (id) => `<div class="fill"><div style="text-align:center"><h2>${esc(t('silent'))}</h2>${btn(['reload', id], t('reload'), 'soft')}</div></div>`;

function stage() {
  const box = (r) => `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
  return s.slots.map((p) => `<section class="place ${p.active ? 'active' : ''}" data-place="${p.id}" style="${box(p)}">${p.empty ? picker(p.id) : `<div class="bar" data-drag="${p.id}" title="${esc([[p.name, p.displayName].filter(Boolean).join(' · '), s.several && t('dragHint')].filter(Boolean).join('\n'))}">${title(p)}${tileButtons(p.id, p)}${icon(['closePlace', p.id], I.x, t('closeTile'))}</div>${p.out ? `<div class="fill"><div style="text-align:center"><h2>${esc(t('outTitle'))}</h2>${btn(['popout', p.id], t('back'), 'soft')}</div></div>` : p.silent ? silent(p.id) : ''}`}</section>`).join('')
    + s.dividers.map((d, i) => `<div class="div ${d.dir}" data-div="${i}" style="${box(d)}"></div>`).join('');
}

const showTab = () => $('top').querySelector('.tabs .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
let barAsked = 0;
/** The keyboard was sent up here: to the tab in use, or the first button of an own window. */
function takeKeys() {
  if (s.bar && s.bar !== barAsked) ($('top').querySelector('.tab.on, .keys, .chip') ?? $('top').querySelector('button'))?.focus();
  barAsked = s.bar;
}

function draw(state) {
  s = state;
  t = translator(s.lang);
  document.documentElement.lang = s.lang;
  const slim = s.top === 2;
  $('top').style.setProperty('--menu-bar', `${s.full && s.mac && !slim ? s.top - (popout ? 34 : 46) : 0}px`);
  document.body.className = [popout && 'popout', s.mac ? 'mac' : s.platform === 'win32' ? 'win' : '', s.full && 'full', slim && 'slim', s.bare && 'bare', s.bar && 'keyed', s.here && 'here', s.slots?.length && 'tiled'].filter(Boolean).join(' ');
  if (popout) {
    document.title = s.tile.name;
    put($('stage'), s.tile.silent ? `<section class="place" style="inset:${s.top}px 0 0">${silent(s.popout)}</section>` : '');
    put($('top'), `${title(s.tile)}${keysChip()}${tileButtons(s.popout, s.tile)}${icon(['full'], s.full ? I.unfull : I.full, t('fullscreen'))}`);
    return takeKeys();
  }
  document.title = t('app');
  if (put($('top'), top())) showTab();
  takeKeys();
  const pages = { home, settings };
  $('page').hidden = !pages[s.page];
  if (pages[s.page]) put($('page'), pages[s.page]());
  if (helpKeys && s.page === 'settings') {
    helpKeys = false;
    const why = $('page').querySelector(`[data-do='["permission"]']`);
    why?.scrollIntoView({ block: 'center' });
    why?.focus();
  }
  if (s.badHost && s.badHost !== badHost) { $('addInput').value = s.badHost; $('addBad').hidden = false; $('add').showModal(); $('addInput').select(); }
  badHost = s.badHost;
  if (!dragging) put($('stage'), stage());
  $('notice').hidden = !s.notice;
  if (s.notice) { $('notice').style.top = `${s.top}px`; put($('notice'), `<span class="grow cut" title="${esc(t(s.accessLost ? 'axLost' : 'axTitle'))}">${esc(t(s.accessLost ? 'axLost' : 'axTitle'))}</span>${btn(['permission'], t('axOpen'), 'soft')}<button class="quiet" data-hide>${esc(t('later'))}</button>`); }
  $('toast').hidden = !s.toast;
  put($('toast'), esc(s.toast ?? '') + (s.undo ? `<button class="undo" data-do='["undo"]'>${esc(t('undo'))}</button>` : ''));
  if (s.toast && s.slots.length) { const r = $('toast').getBoundingClientRect(); app.do('toastAt', r.x, r.y, r.width, r.height); }
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
}

let helpKeys = false; // the settings open at the reason why some keys stay here
let badHost = '';
let closes = false; // the last click closed something: the second half of a double click means nothing then
addEventListener('click', (e) => {
  if (e.detail > 1 && closes) return;
  // A press up here takes the keyboard from the screen in use: it goes back before anything else is done.
  if (e.detail && (popout || s?.slots.length) && !$('add').open) app.do('toScreen');
  const el = e.target.closest('[data-do],[data-add],[data-hide]');
  closes = /^\["close/.test(el?.dataset.do);
  if (!el || el.disabled) return;
  if ('add' in el.dataset) { $('addInput').value = ''; $('addBad').hidden = true; return $('add').showModal(); }
  if ('hide' in el.dataset) return app.do('set', 'hideAccess', true);
  const at = el.getBoundingClientRect();
  if (el.dataset.do === '["keyHelp"]') helpKeys = true;
  app.do(...JSON.parse(el.dataset.do), ...(el.ariaHasPopup ? [at.left, at.bottom] : []));
});
addEventListener('keydown', (e) => {
  if (e.target.matches('[role=tab]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape' && !$('add').open && (popout || s?.slots.length)) app.do('toScreen');
});
addEventListener('resize', showTab);
addEventListener('wheel', (e) => { const x = !e.deltaX && e.target.closest('.tabs'); if (x) x.scrollLeft += e.deltaY; });
addEventListener('change', (e) => {
  const key = e.target.dataset.set;
  if (!key) return;
  const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (key === 'login') app.do('login', value); else app.do('set', key, value);
});
addEventListener('auxclick', (e) => { const x = e.button === 1 && e.target.closest('.tabs .tab'); if (x) app.do('closeTab', JSON.parse(x.dataset.do)[1]); });
$('add').addEventListener('close', () => { if ($('add').returnValue === 'ok' && $('addInput').value.trim()) app.do('add', $('addInput').value); $('add').returnValue = ''; });
// In full screen the top bar comes down when the pointer touches the upper edge.
let hovering = false;
const hover = (on) => { if (on !== hovering) app.do('hover', (hovering = on)); };
addEventListener('mousemove', (e) => { if (s?.full) hover(e.clientY < (hovering ? s.top : 3)); });
document.documentElement.addEventListener('mouseleave', () => s?.full && hover(false));

// Dragging: a divider resizes, a tile's title bar takes it to a side of another
// place or of the whole window, or swaps the two in the middle. The pointer is captured, so the
// moves keep coming here while it is over a remote screen.
let dragging = null;
const aim = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'aim', hidden: true }));
$('stage').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const div = e.target.closest('[data-div]');
  const bar = !e.target.closest('button') && e.target.closest('[data-drag]');
  const place = e.target.closest('[data-place]');
  if (place && !div && !e.target.closest('button')) app.do('focus', place.dataset.place);
  if (!div && !(bar && s.slots.length > 1)) return;
  $('stage').setPointerCapture(e.pointerId);
  dragging = div ? { div: s.dividers[div.dataset.div], el: div } : { from: bar.dataset.drag, x: e.clientX, y: e.clientY };
  div?.classList.add('drag');
});
$('stage').addEventListener('pointermove', (e) => {
  const d = dragging;
  if (!d) return;
  if (d.div) {
    const at = d.div.dir === 'row' ? e.clientX : e.clientY;
    app.do('ratio', d.div.path, Math.min(1, Math.max(0, (at - d.div.from) / d.div.room)));
    return;
  }
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
  d.moved = true;
  const to = s.slots.find((p) => e.clientX >= p.x && e.clientX < p.x + p.w && e.clientY >= p.y && e.clientY < p.y + p.h);
  const near = (p) => [['left', (e.clientX - p.x) / p.w], ['up', (e.clientY - p.y) / p.h], ['right', 1 - (e.clientX - p.x) / p.w], ['down', 1 - (e.clientY - p.y) / p.h]].sort((a, b) => a[1] - b[1])[0];
  const all = { x: Math.min(...s.slots.map((p) => p.x)), y: Math.min(...s.slots.map((p) => p.y)) };
  all.w = Math.max(...s.slots.map((p) => p.x + p.w)) - all.x;
  all.h = Math.max(...s.slots.map((p) => p.y + p.h)) - all.y;
  const [edge, far] = near(all);
  const [side, off] = to ? near(to) : [];
  const whole = far * (edge === 'left' || edge === 'right' ? all.w : all.h) < 14;
  d.side = whole ? edge : off < 0.28 ? side : null;
  d.to = whole ? null : to?.id;
  // The pictures lie above this page, so a line beside them shows where it will go.
  const goal = whole ? all : to;
  aim.hidden = !d.side || d.to === d.from;
  if (!aim.hidden) {
    const row = d.side === 'left' || d.side === 'right';
    const at = { left: goal.x, up: goal.y, right: goal.x + goal.w, down: goal.y + goal.h }[d.side];
    aim.style.cssText = row ? `left:${at - 3}px;top:${goal.y}px;width:6px;height:${goal.h}px` : `left:${goal.x}px;top:${at - 3}px;width:${goal.w}px;height:6px`;
  }
  for (const el of $('stage').querySelectorAll('[data-place]')) {
    el.classList.toggle('lift', el.dataset.place === d.from);
    el.classList.toggle('drop', el.dataset.place === d.to && d.to !== d.from && !d.side);
  }
});
const drop = (e) => {
  const d = dragging;
  if (!d) return;
  dragging = null;
  aim.hidden = true;
  $('stage').shown = null;
  app.do('toScreen'); // a drag may end without a click
  if (e.type === 'pointerup' && d.moved && d.side && d.to !== undefined && d.to !== d.from) app.do('put', d.from, d.to, d.side);
  else if (e.type === 'pointerup' && d.moved && d.to && d.to !== d.from) app.do('swap', d.from, d.to);
  else draw(s);
};
$('stage').addEventListener('pointerup', drop);
$('stage').addEventListener('pointercancel', drop);
$('stage').addEventListener('dblclick', (e) => { const bar = !e.target.closest('button') && e.target.closest('[data-drag]'); if (bar && s.several && !closes) app.do('maximize', bar.dataset.drag); });

app.onState(draw);
app.do('ready');
