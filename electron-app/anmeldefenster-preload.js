/**
 * Preload of the sign-in window (anmeldefenster.js). Sandboxed: only `electron` can be required.
 *
 * The page gets exactly these calls and nothing of the app's other bridge (preload.js). The
 * password leaves the page through `anmelden` or `passwort` only, straight to the main process.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('anmeldung', {
    zustand: () => ipcRenderer.invoke('anmeldung:zustand'),
    anmelden: (mail, passwort) => ipcRenderer.invoke('anmeldung:anmelden', { mail, passwort }),
    organisation: (slug) => ipcRenderer.invoke('anmeldung:organisation', { slug }),
    andereOrganisation: () => ipcRenderer.invoke('anmeldung:andere'),
    erneut: () => ipcRenderer.invoke('anmeldung:erneut'),
    abmelden: () => ipcRenderer.invoke('anmeldung:abmelden'),
    passwort: (alt, neu) => ipcRenderer.invoke('anmeldung:passwort', { alt, neu }),
    schliessen: () => ipcRenderer.send('anmeldung:schliessen'),
    beiAenderung: (fn) => {
        ipcRenderer.on('anmeldung:geaendert', (_event, bild) => fn(bild));
    },
});
