import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('nedHud', {
  snapshot: () => ipcRenderer.invoke('ned-hud', 'snapshot'),
  close: () => ipcRenderer.invoke('ned-hud', 'close'),
  onUpdate: (listener: (snapshot: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => listener(data);
    ipcRenderer.on('ned-hud-update', handler);
    return () => ipcRenderer.removeListener('ned-hud-update', handler);
  },
});
