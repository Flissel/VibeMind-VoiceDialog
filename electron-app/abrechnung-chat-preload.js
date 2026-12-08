// Bridge of the chat column in the tab "Abrechnung" (abrechnung-chat/index.html): the state and one sentence
// to the agent "abrechnung". No keys, no addresses: those stay in the main process (abrechnung-chat.js).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('abrechnungChat', {
  stand: () => ipcRenderer.invoke('abrechnung:chat-state'),
  senden: (text) => ipcRenderer.invoke('abrechnung:chat-send', String(text)),
});
