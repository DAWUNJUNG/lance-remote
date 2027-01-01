// What only a phone that is controlled needs: a pad for its lock screen, which is black in every picture, and the
// way to the smooth picture. The phone says how it is in text messages "phone:{…}", which other hosts never send.
import { onLanguageChange, t } from './i18n.js';
import { isWatching } from './input-sender.js';
import { el } from './panel-stream.js';

export const isPhoneHost = (host) => host?.platform === 'android';

const BLACK_MS = 2000;

export function installPhoneHost({ parent, video, typing, send, showToast }) {
  const card = el('section', null, 'phoneCard');
  card.hidden = true;
  card.id = 'phoneCard';
  card.setAttribute('role', 'group');
  parent.append(card);
  let state = {};
  let shown = '';
  let dots = 0;
  let refused = null;
  let asked = '';
  let blackSaid = false;
  let darkBefore = false;
  const say = (words) => (isWatching() ? showToast(t('watch.on'), 5000) : send('phone:' + words));

  function button(text, css, action) {
    const b = el('button', text, css);
    b.type = 'button';
    b.onclick = action;
    return b;
  }

  function pad() {
    const grid = el('div', null, 'phonePad');
    grid.onmousedown = (event) => event.preventDefault(); // a click takes no focus, or Enter would press that key again
    const key = (name, text, label) => {
      const b = button(text, null, () => say('key ' + name));
      if (label) b.setAttribute('aria-label', label);
      return b;
    };
    for (const digit of '123456789') grid.append(key(digit, digit));
    grid.append(key('delete', '⌫', t('phone.delete')), key('0', '0'), key('enter', '↵', t('phone.enter')));
    return grid;
  }

  function passwordForm() {
    const form = el('form', null, 'phonePassword');
    const field = el('input');
    field.type = 'password';
    field.autocomplete = 'one-time-code'; // a browser ignores "off" and offers to save a password
    field.maxLength = 64;
    field.setAttribute('aria-label', t('phone.password'));
    form.append(field, button(t('unlock.submit'), 'primary'));
    form.lastChild.type = 'submit';
    form.onsubmit = (event) => {
      event.preventDefault();
      if (field.value) say('password ' + field.value);
      field.value = '';
    };
    // What is typed here is no shortcut and nothing for the remote side yet.
    for (const type of ['keydown', 'keyup', 'keypress', 'paste']) form.addEventListener(type, (event) => event.stopPropagation());
    return form;
  }

  /** Which of the cards fits, as a name; drawn again only when that changes. */
  function kind() {
    if (state.lit === undefined) return '';
    if (!state.lit) return 'off';
    if (state.locked) return state.lock || 'swipe';
    return state.sharing ? '' : 'share';
  }

  function draw() {
    const now = kind();
    // A PIN belongs on the pad. The field that shows what is typed would keep it in sight.
    const shut = Boolean(state.locked) || state.lit === false;
    if (shut && !typing.inert) typing.blur();
    typing.inert = shut;
    if (now !== shown) {
      dots = 0;
      refused = null;
      asked = state.note;
      shown = now;
      card.replaceChildren();
      card.hidden = !now;
      card.dataset.kind = now;
      const title = { off: 'phone.off', share: 'phone.slow', swipe: 'phone.locked', pin: 'phone.pin', password: 'phone.password', pattern: 'phone.locked', sim: 'phone.locked' }[now];
      if (title) card.append(el('p', t(title), 'phoneTitle'));
      if (now === 'off') card.append(button(t('combo.wake'), 'primary', () => say('wake')));
      else if (now === 'swipe') card.append(button(t('unlock.submit'), 'primary', () => say('unlock')));
      else if (now === 'share') {
        const close = button('✕', 'phoneClose', () => { card.hidden = true; });
        close.setAttribute('aria-label', t('toast.dismiss'));
        card.append(close, button(t('phone.share'), 'primary', () => say('share')));
      }
      else if (now === 'pattern' || now === 'sim') card.append(el('p', t('phone.' + now), 'phoneHint'));
      else if (now === 'pin' || now === 'password') {
        const note = el('p', null, 'phoneNote');
        note.setAttribute('role', 'status');
        card.append(note, now === 'pin' ? pad() : passwordForm(), el('p', t('phone.padHint'), 'phoneHint'));
      }
    }
    const note = card.querySelector('.phoneNote');
    if (note) note.textContent = dots ? '•'.repeat(Math.min(dots, 16)) : refused === state.note ? t('phone.wrong') : state.note || '';
  }

  // Whatever has the focus, a keyboard types on the pad.
  window.addEventListener('keydown', (event) => {
    if (shown !== 'pin' || event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('input, dialog')) return;
    const key = /^\d$/.test(event.key) ? event.key : { Backspace: 'delete', Enter: 'enter' }[event.key];
    if (!key || (key === 'enter' && card.contains(event.target))) return; // Tab led to one of its buttons
    event.preventDefault();
    event.stopImmediatePropagation();
    say('key ' + key);
  }, true);

  // Android keeps some screens out of every picture, and a black one looks like a fault.
  const tiny = document.createElement('canvas');
  tiny.width = tiny.height = 16;
  const brush = tiny.getContext('2d', { willReadFrequently: true });
  setInterval(() => {
    const before = darkBefore;
    darkBefore = false;
    if (blackSaid || document.hidden || state.locked || !state.lit || video.readyState < 2) return;
    brush.drawImage(video, 0, 0, 16, 16);
    // The top row is the status bar, which stays visible.
    const pixels = brush.getImageData(0, 2, 16, 14).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 24) dark++;
    if (dark < pixels.length / 4) return;
    darkBefore = true;
    if (!before) return; // just going dark, perhaps
    blackSaid = true;
    showToast(t('phone.black'), 8000);
  }, BLACK_MS);

  onLanguageChange(() => { shown = null; draw(); });

  return {
    /** A text from the host, or null when the session is over. True when it was one of these. */
    hear(text) {
      if (text === null) {
        state = {};
        draw();
        return false;
      }
      if (typeof text !== 'string' || !text.startsWith('phone:')) return false;
      let news;
      try { news = JSON.parse(text.slice(6)); } catch { return true; }
      if ('korean' in news) showToast(news.korean ? '한글' : 'English', 1500);
      else if (news.byHand) showToast(t('phone.byHand'), 8000);
      else if ('pressed' in news) {
        refused = null;
        if (!news.pressed) showToast(t('phone.notPressed'), 4000);
        else if (news.pressed === true || news.pressed === 'enter') {
          dots = 0;
          // Android may take its words about a wrong code back at once, and then asks as if nothing had been.
          const pad = card.firstChild;
          setTimeout(() => { if (pad && pad === card.firstChild && state.note === asked && !dots) { refused = asked; draw(); } }, 1500);
        } else if (news.pressed === 'digit') dots++;
        else if (news.pressed === 'delete') dots = Math.max(0, dots - 1);
        draw();
      } else {
        state = news;
        // It has judged what was entered, also where no key is needed to send it.
        if (state.note !== asked) dots = 0;
        draw();
      }
      return true;
    },
  };
}
