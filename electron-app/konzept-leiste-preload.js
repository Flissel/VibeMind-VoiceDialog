// Die Leiste ueber einem gezeichneten Konzept (konzept-leiste.html): zur Lesefassung, in den Graphen, Titel hoeren.
// Nichts sonst; sie bekommt nie eine Adresse.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('konzeptLeiste', {
  lesefassung: () => ipcRenderer.send('konzept-leiste', 'lesefassung'),
  imGraphen: () => ipcRenderer.send('konzept-leiste', 'graph'),
  beiStand: (fn) => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('konzept-leiste-stand', (_event, stand) => fn({
      titel: stand && typeof stand.titel === 'string' ? stand.titel.slice(0, 120) : 'Konzept',
    }));
  },
});
