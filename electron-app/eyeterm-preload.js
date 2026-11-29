/**
 * eyeTerm Camera Preview Preload Script
 *
 * Exposes safe IPC methods to the eyeTerm BrowserView panel.
 * Kein Klick, keine Mausbewegung: nur Start/Stopp, Kalibrieren und der Referenzpunkt.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibemindEyeterm', {
  // Toggle camera preview panel visibility
  toggle: () => ipcRenderer.send('eyeterm:toggle'),

  // Panel state (visible, enabled)
  getStatus: () => ipcRenderer.invoke('eyeterm:get-status'),

  // EyeTerm in Python: Status (mit Bild-Adresse), Start, Stopp
  status: () => ipcRenderer.invoke('eyeterm:status'),
  start: () => ipcRenderer.invoke('eyeterm:start'),
  stop: () => ipcRenderer.invoke('eyeterm:stop'),

  // Kalibrieren und Referenzpunkt
  calibrate: () => ipcRenderer.invoke('eyeterm:calibrate'),
  calibrateCancel: () => ipcRenderer.invoke('eyeterm:calibrate-cancel'),
  togglePunkt: () => ipcRenderer.invoke('eyeterm:toggle-punkt'),
  toggleCursor: () => ipcRenderer.invoke('eyeterm:toggle-punkt'), // alter Name
});
