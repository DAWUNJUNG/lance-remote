import { t } from './i18n.js';
import { KEYMAP_MODES, comboIds, resolveCombo } from './input-keymap.js';
import { SWITCH_END_MS } from './input.js';
import { nativeShell } from './native-bridge.js';
import { el, segmentedField } from './panel-stream.js';

const SYMBOLS = {
  macos: { ControlLeft: '⌃', AltLeft: '⌥', ShiftLeft: '⇧', MetaLeft: '⌘' },
  windows: { ControlLeft: 'Ctrl', AltLeft: 'Alt', ShiftLeft: 'Shift', MetaLeft: 'Win' },
  linux: { ControlLeft: 'Ctrl', AltLeft: 'Alt', ShiftLeft: 'Shift', MetaLeft: 'Super' },
};
const KEY_NAMES = {
  Escape: 'Esc', PrintScreen: 'PrtSc', ArrowUp: '↑', Lang1: '', Lang2: '', HangulMode: '', Space: 'Space', Enter: 'Enter',
};

/** What to press on the host's own keyboard, e.g. "Win+Shift+S" or "⌘⇧4"; empty when it adds nothing. */
export function comboHint(id, hostOS) {
  const codes = resolveCombo(id, hostOS);
  // A phone has no keyboard whose keys could be named.
  if (!codes || hostOS === 'android') return '';
  if (codes === 'sas') return 'Ctrl+Alt+Del';
  return codes
    .map((code) => SYMBOLS[hostOS][code] ?? KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace('Delete', 'Del'))
    .filter(Boolean)
    .join(hostOS === 'macos' ? '' : '+');
}

const labelKey = (id, hostOS) => 'combo.' + (id === 'task-manager' && hostOS === 'macos' ? 'force-quit' : id);

export const keyCombos = (hostOS) => comboIds(hostOS).map((id) => ({ id, label: t(labelKey(id, hostOS)), hint: comboHint(id, hostOS) }));

export function renderKeysPanel({ content, hostOS, keySettings, input, closePanel }) {
  const grid = el('div', null, 'keyGrid');
  let closing = 0;
  for (const { id, label, hint } of keyCombos(hostOS)) {
    const button = el('button', null, 'keyCombo');
    button.type = 'button';
    button.dataset.combo = id;
    button.append(el('span', label));
    if (hint && hint !== label) button.append(el('kbd', hint));
    button.onclick = (event) => {
      // Each further tap goes on by one window. With a real keyboard the next key belongs to the remote.
      const again = id === 'app-switch' && event.detail > 0 && document.body.classList.contains('touch-mode');
      clearTimeout(closing);
      if (!again) closePanel();
      input.combo(id);
      if (again) closing = setTimeout(() => button.isConnected && closePanel(), SWITCH_END_MS);
    };
    grid.append(button);
  }
  content.append(grid, el('div', null, 'panelDivider'));

  const { keymap, capsHangul, typedText } = keySettings.get();
  const about = el('p', t('keys.modeDesc.' + keymap), 'sub');
  const mode = segmentedField(
    content, t('keys.mode'), KEYMAP_MODES.map((id) => [id, t('keys.mode.' + id)]), keymap,
    (value) => {
      keySettings.save({ keymap: value });
      about.textContent = t('keys.modeDesc.' + value);
    },
  );
  mode.classList.add('stacked');
  content.append(about);
  segmentedField(content, t('keys.capsHangul'), [['off', t('panel.off')], ['on', t('panel.on')]],
    capsHangul ? 'on' : 'off', (value) => keySettings.save({ capsHangul: value === 'on' }));
  if (document.body.classList.contains('touch-mode')) {
    segmentedField(content, t('keys.typedText'), [['off', t('panel.off')], ['on', t('panel.on')]],
      typedText ? 'on' : 'off', (value) => keySettings.save({ typedText: value === 'on' }));
  }
  if (!nativeShell() && !document.body.classList.contains('touch-mode')) content.append(el('p', t('stage.leave'), 'sub'));
}
