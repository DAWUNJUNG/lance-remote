const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('app', {
  onState: (fn) => ipcRenderer.on('shell:state', (_e, s) => fn(s)),
  do: (name, ...args) => ipcRenderer.send('shell:do', name, ...args),
});

// Only on Linux: whether Alt is down, as the mouse tells it (see sawAlt() in main.js).
let alt, told = 0;
if (process.platform === 'linux') addEventListener('mousemove', (e) => {
  if (!e.isTrusted || (e.altKey === alt && Date.now() - told < 100)) return;
  told = Date.now();
  ipcRenderer.send('mouse-alt', (alt = e.altKey));
}, true);
