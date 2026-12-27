// Die Leiste ueber einem gezeichneten Konzept (konzept-leiste.html): zur Lesefassung, in den Graphen, zur Notiz
// zum Video, zum Video selbst, Titel und „Notiz/Video da ja/nein“ hoeren. Nichts sonst; sie bekommt nie eine Adresse und schickt keine.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('konzeptLeiste', {
  lesefassung: () => ipcRenderer.send('konzept-leiste', 'lesefassung'),
  imGraphen: () => ipcRenderer.send('konzept-leiste', 'graph'),
  notiz: () => ipcRenderer.send('konzept-leiste', 'notiz'),
  video: () => ipcRenderer.send('konzept-leiste', 'video'),
  beiStand: (fn) => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('konzept-leiste-stand', (_event, stand) => fn({
      titel: stand && typeof stand.titel === 'string' ? stand.titel.slice(0, 120) : 'Konzept',
      notiz: Boolean(stand && stand.notiz === true),
      video: Boolean(stand && stand.video === true),
      eingepasst: Boolean(stand && stand.eingepasst === true),
    }));
  },
});
