// Runs before the remote viewer page, in its own world. Only this small bridge is visible to
// the page; main.js checks the sender and every argument again.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trNative', {
  kind: 'desktop',
  clientPlatform: { darwin: 'macos', win32: 'windows' }[process.platform] ?? 'linux',
  settings: ipcRenderer.sendSync('tile:settings'),
  clipboardRead: () => ipcRenderer.invoke('tile:clipboard-read'),
  clipboardWrite: (text) => ipcRenderer.invoke('tile:clipboard-write', String(text)),
  settingsChanged: (s) => ipcRenderer.send('tile:settings-changed', s?.keymap, s?.capsHangul),
  state: (s) => ipcRenderer.send('tile:state', JSON.stringify(s)),
});

// While a text field of the page itself has the focus (access code, password) or its settings are open,
// typing belongs there and system shortcuts stay with this computer.
const editing = () => {
  if (document.querySelector('dialog[open]')) return true;
  const el = document.activeElement;
  if (el?.closest('[data-keys-here]')) return true; // the keyboard was sent to the page's toolbar
  return Boolean(el && el.matches('input:not([type=checkbox],[type=radio],[type=range],[type=button]), textarea, select') && el.offsetParent);
};
let last = false;
const report = () => setTimeout(() => {
  const now = editing();
  if (now !== last) ipcRenderer.send('tile:editing', (last = now));
});
addEventListener('focusin', report, true);
addEventListener('focusout', report, true);

// Only on Linux: whether Alt is down, as the mouse tells it (see sawAlt() in main.js).
let alt, told = 0;
if (process.platform === 'linux') addEventListener('mousemove', (e) => {
  if (!e.isTrusted || (e.altKey === alt && Date.now() - told < 100)) return;
  told = Date.now();
  ipcRenderer.send('mouse-alt', (alt = e.altKey));
}, true);
