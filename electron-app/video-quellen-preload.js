// The bar of the Video space (video-quellen.html): choose a source, hear which one is shown. Nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('videoQuellen', {
  waehlen: (quelle) => ipcRenderer.send('video-quelle', ['marketing', 'werkbank'].includes(quelle) ? quelle : 'laura'),
  beiStand: (fn) => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('video-quelle-stand', (_event, stand) => fn({
      quelle: stand && ['marketing', 'werkbank'].includes(stand.quelle) ? stand.quelle : 'laura',
      marketing: Boolean(stand && stand.marketing),
    }));
  },
});
