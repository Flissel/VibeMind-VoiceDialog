// Bridge of the local page "Auftraege": reading the sections and one project, the chat with the
// project manager (state and one message), and the work list of the Auftragsbuch (board, projects
// and sub-orders by hand). No keys, no addresses: those stay in the main process.
const { contextBridge, ipcRenderer } = require('electron');

const flach = (daten, felder) => {
  const aus = {};
  for (const feld of felder) aus[feld] = daten && typeof daten[feld] === 'string' ? daten[feld] : '';
  return aus;
};

contextBridge.exposeInMainWorld('auftraege', {
  lesen: (teil) => ipcRenderer.invoke('orders:read', teil === 'pm' ? 'pm' : undefined),
  pmProjekt: (slug) => ipcRenderer.invoke('orders:pm-project', String(slug)),
  pmChatStand: () => ipcRenderer.invoke('orders:pm-chat-state'),
  pmChatSenden: (text) => ipcRenderer.invoke('orders:pm-chat-send', String(text)),
  tafelLesen: (tage) => ipcRenderer.invoke('orders:board-read', Number.isInteger(tage) ? tage : 30),
  projektAnlegen: (daten) => ipcRenderer.invoke('orders:project-create', flach(daten, ['titel', 'ziel', 'frist', 'kontakt'])),
  aufgabeAnlegen: (daten) => ipcRenderer.invoke('orders:task-create', flach(daten, ['eltern', 'titel', 'bereich', 'frist'])),
  standSetzen: (daten) => ipcRenderer.invoke('orders:task-state', flach(daten, ['id', 'von', 'nach'])),
});
