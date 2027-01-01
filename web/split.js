// Several displays of one host side by side in a plain browser: /?split=N&d=<id>,<id>…
// Every pane is this same viewer in an iframe on the host's own origin.
import { ANSWER_MS, api } from './api.js';
import { initLanguage, onLanguageChange, t } from './i18n.js';

export const MAX_PANES = 4;
const params = () => new URLSearchParams(location.search);

export const isPane = () => window.top !== window;
export const isSplitPage = () => !isPane() && location.pathname === '/' && params().has('split');

export function splitUrl(count, displayIds = []) {
  return '/?split=' + count + (displayIds.length ? '&d=' + displayIds.map(encodeURIComponent).join(',') : '');
}

/** The displays to show: the asked-for ones that still exist, then the remaining ones in host order. */
export function chooseDisplays(displays, asked, count) {
  const ids = displays.map((d) => d.id);
  const wanted = asked.filter((id) => ids.includes(id));
  return [...new Set([...wanted, ...ids])].slice(0, count);
}

export async function startSplit() {
  await initLanguage();
  let host;
  // A computer that does not answer yet: all its panes open once it does.
  while (!host) {
    try {
      host = await api('/api/status', 'GET', undefined, { signal: AbortSignal.timeout(ANSWER_MS) });
    } catch (error) {
      if (error.status) break;
      const wait = Object.assign(document.createElement('main'), { id: 'split', className: 'refused' });
      const card = Object.assign(document.createElement('div'), { className: 'connectionCard', textContent: t('conn.troubleNetwork') });
      card.setAttribute('role', 'status');
      wait.append(card);
      document.body.replaceChildren(wait);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  const count = Math.min(MAX_PANES, Number(params().get('split')) || 0, host?.displays?.length || 0);
  // Signing in, unlocking or a missing display are the single viewer's job.
  if (count < 2 || host?.sessionLocked) return location.replace('/');

  document.title = host.name + ' · Lance Remote';
  const root = document.createElement('main');
  root.id = 'split';
  root.dataset.count = count;
  const shown = chooseDisplays(host.displays, (params().get('d') || '').split(',').filter(Boolean), count);
  const panes = [];
  let focused = 0;
  function focusPane(index) {
    focused = index;
    panes.forEach((frame, i) => {
      frame.classList.toggle('focused', i === index);
      frame.contentWindow?.trViewer?.setActive(i === index);
      frame.contentWindow?.trViewer?.setMuted(i !== index);
    });
  }
  const labels = () => panes.forEach((frame, i) => {
    frame.title = host.displays.find((d) => d.id === shown[i])?.name || t('stage.aria');
    if (frame.contentDocument?.body) frame.contentDocument.body.dataset.name = frame.title;
  });
  shown.forEach((id, index) => {
    const frame = document.createElement('iframe');
    frame.allow = 'autoplay; fullscreen; clipboard-read; clipboard-write; keyboard-lock';
    frame.src = '/display/' + encodeURIComponent(id);
    frame.addEventListener('load', () => {
      // A host that refuses framing leaves an error page whose document is out of reach.
      if (!frame.contentDocument || !frame.contentWindow.trViewer) return showRefused();
      const win = frame.contentWindow;
      win.addEventListener('focus', () => focusPane(index));
      // The viewer cancels mousedown, so the browser would not move focus into the pane itself.
      win.addEventListener('pointerdown', () => win.focus(), true);
      win.addEventListener('trviewerstate', ({ detail }) => {
        if (!detail.displayId || detail.displayId === shown[index]) return;
        shown[index] = detail.displayId;
        labels();
        history.replaceState(null, '', splitUrl(count, shown));
      });
      labels();
      focusPane(focused);
      if (index === focused) {
        win.focus();
        win.document.getElementById('stage').focus({ preventScroll: true });
      }
    });
    panes.push(frame);
    root.append(frame);
  });
  function showRefused() {
    const card = document.createElement('div');
    card.className = 'connectionCard';
    const text = document.createElement('p');
    const back = Object.assign(document.createElement('a'), { href: '/', className: 'splitBack' });
    const translate = () => {
      text.textContent = t('split.refused');
      back.textContent = t('split.single');
    };
    translate();
    onLanguageChange(translate);
    text.setAttribute('role', 'alert');
    card.append(text, back);
    root.classList.add('refused');
    root.replaceChildren(card);
  }
  labels();
  onLanguageChange(labels);
  document.body.replaceChildren(root);
  // Where a keyboard covers the page instead of shrinking it (iPhone), the panes share what is left.
  const seen = window.visualViewport;
  const fit = () => {
    Object.assign(root.style, { top: seen.offsetTop + 'px', bottom: 'auto', height: seen.height + 'px' });
    // A phone keyboard leaves no room for rows of panes: the one being typed in gets all of it.
    root.classList.toggle('low', document.body.scrollWidth > seen.height && seen.height < 260);
  };
  for (const event of ['resize', 'scroll']) seen?.addEventListener(event, fit);
}
