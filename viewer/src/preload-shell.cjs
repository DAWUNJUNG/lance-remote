const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('app', {
  onState: (fn) => ipcRenderer.on('shell:state', (_e, s) => fn(s)),
  do: (name, ...args) => ipcRenderer.send('shell:do', name, ...args),
});
