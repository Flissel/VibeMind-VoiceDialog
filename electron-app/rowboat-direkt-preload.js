/**
 * Preload fuer Rowboats Renderer im Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, 3.1 und 12.2, P4).
 *
 * Laeuft mit sandbox und contextIsolation: nur `electron` ist ladbar (contextBridge, ipcRenderer, webUtils,
 * webFrame), keine lokalen Module, keine Umgebung. Spiegelt die Oberflaeche von Rowboats eigenem Preload
 * (apps/x/apps/preload/src/preload.ts im Fork):
 *   window.ipc           invoke / send / on (on liefert die Abmeldung). invoke landet bei den Handlern, die
 *                        attachEmbedIpc (rowboat-embed-view.js) je Kanal auf genau dieser Ansicht anmeldet;
 *                        dahinter steht die Direkt-Fassade (rowboat-direkt-client.js). Nur Kanaele aus der
 *                        Freigabeliste (P5a) kommen bis ipcRenderer: invoke = Manifest-invoke, on = Manifest-push
 *                        plus VibeMinds eigene Pushes, send = leer. Alles andere: Fehler `kanal_nicht_freigegeben`.
 *   window.featureFlags  { spaces:false, konzeptGast:false, vibemindKalender }; vibemindKalender nur mit genau dem
 *                        Startargument `--vibemind-kalender` (KALENDER_ARG in kalender-ansicht.js). Mit genau
 *                        `--vibemind-freigaben` (FREIGABEN_ARG in freigaben.js) kommt vibemindFreigaben:true dazu,
 *                        mit `--vibemind-meetings` (MEETINGS_ARG in meetings-blatt.js) vibemindMeetings:true
 *   window.electronUtils { getPathForFile, getZoomFactor }; getPathForFile meldet den Pfad vorher per sendSync auf
 *                        dem privaten Kanal `rowboat-direkt:pfad` (P6: nur gemeldete Pfade sind lokal lesbar)
 *   window.vibemind      nur wenn der Hauptprozess `--vibemind-haken=<base64url JSON>` mitgibt
 *                        (webPreferences.additionalArguments). Durch kommen nur produkt, space{id,name}, agentId
 *                        und begruessung als Text mit Laengengrenze; alles andere faellt weg, Kaputtes = kein Haken.
 * Zugangsdaten zum Kern (Adresse, Token) kennt nur der Hauptprozess; hier kommen sie nie an.
 */
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

const HAKEN_ARG = '--vibemind-haken=';
const HAKEN_MAX = 4096;
const KALENDER_ARG = '--vibemind-kalender'; // wie in kalender-ansicht.js, hier nicht ladbar
const FREIGABEN_ARG = '--vibemind-freigaben'; // wie in freigaben.js
const MEETINGS_ARG = '--vibemind-meetings'; // wie in meetings-blatt.js
const GRENZEN = { produkt: 40, agentId: 64, begruessung: 200, spaceId: 64, spaceName: 80 };
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;

function feld(wert, max) {
  if (typeof wert !== 'string') return undefined;
  const text = wert.trim();
  if (!text || text.length > max || STEUERZEICHEN.test(text)) return undefined;
  return text;
}

function liesHaken(argv) {
  try {
    if (!Array.isArray(argv)) return null;
    const arg = argv.find((a) => typeof a === 'string' && a.startsWith(HAKEN_ARG));
    if (!arg) return null;
    const roh = arg.slice(HAKEN_ARG.length);
    if (!roh || roh.length > HAKEN_MAX || !/^[A-Za-z0-9_-]+$/.test(roh)) return null;
    if (typeof atob !== 'function' || typeof TextDecoder !== 'function') return null;
    const b64 = roh.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (roh.length % 4)) % 4);
    const binaer = atob(b64);
    const bytes = new Uint8Array(binaer.length);
    for (let i = 0; i < binaer.length; i += 1) bytes[i] = binaer.charCodeAt(i);
    const daten = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!daten || typeof daten !== 'object' || Array.isArray(daten)) return null;
    const haken = {};
    const produkt = feld(daten.produkt, GRENZEN.produkt);
    if (produkt) haken.produkt = produkt;
    const space = daten.space;
    if (space && typeof space === 'object' && !Array.isArray(space)) {
      const id = feld(space.id, GRENZEN.spaceId);
      const name = feld(space.name, GRENZEN.spaceName);
      if (id && name) haken.space = Object.freeze({ id, name });
    }
    const agentId = feld(daten.agentId, GRENZEN.agentId);
    if (agentId) haken.agentId = agentId;
    const begruessung = feld(daten.begruessung, GRENZEN.begruessung);
    if (begruessung) haken.begruessung = begruessung;
    return Object.keys(haken).length > 0 ? Object.freeze(haken) : null;
  } catch {
    return null;
  }
}

// Freigabeliste (P5a): ohne sie fielen unbekannte Kanaele zu den globalen ipcMain-Handlern von VibeMind durch.
// Die Liste kommt einmal beim Laden per sendSync von genau dieser Ansicht (RowboatDirektClient.ansichtAnmelden
// meldet den Zuhoerer auf webContents.ipc an). Fehlt sie oder ist sie kaputt, ist nichts freigegeben.
const KANAL_LISTE = 'rowboat-direkt:kanaele';
const KANAL_ANZEIGE_MAX = 80;

function freigabeSet(roh, name) {
  const liste = roh && typeof roh === 'object' && !Array.isArray(roh) ? roh[name] : undefined;
  const set = new Set();
  if (!Array.isArray(liste)) return set;
  for (const k of liste) {
    if (typeof k === 'string' && k && k !== KANAL_LISTE) set.add(k);
  }
  return set;
}

function holeFreigaben() {
  let roh = null;
  try {
    roh = ipcRenderer.sendSync(KANAL_LISTE);
  } catch {
    roh = null;
  }
  return Object.freeze({
    invoke: freigabeSet(roh, 'invoke'),
    push: freigabeSet(roh, 'push'),
    send: freigabeSet(roh, 'send'),
  });
}

const freigaben = holeFreigaben();

function erlaubt(art, channel) {
  return typeof channel === 'string' && freigaben[art].has(channel);
}

function nichtFreigegeben(art, channel) {
  const name = typeof channel === 'string' ? channel.slice(0, KANAL_ANZEIGE_MAX) : `(${typeof channel})`;
  const err = new Error(`kanal_nicht_freigegeben: ${art} ${name} ist in VibeMind nicht freigegeben`);
  err.code = 'kanal_nicht_freigegeben';
  return err;
}

const ipc = {
  invoke(channel, args) {
    if (!erlaubt('invoke', channel)) return Promise.reject(nichtFreigegeben('invoke', channel));
    return ipcRenderer.invoke(channel, args);
  },
  send(channel, args) {
    if (!erlaubt('send', channel)) throw nichtFreigegeben('send', channel);
    ipcRenderer.send(channel, args);
  },
  on(channel, handler) {
    if (!erlaubt('push', channel)) throw nichtFreigegeben('on', channel);
    const listener = (_event, data) => {
      handler(data);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
};

contextBridge.exposeInMainWorld('ipc', ipc);
const argumente = typeof process !== 'undefined' && process ? process.argv : undefined;
const mitArgument = (arg) => Array.isArray(argumente) && argumente.includes(arg);
contextBridge.exposeInMainWorld('featureFlags', {
  spaces: false, konzeptGast: false, vibemindKalender: mitArgument(KALENDER_ARG),
  ...(mitArgument(FREIGABEN_ARG) ? { vibemindFreigaben: true } : {}),
  ...(mitArgument(MEETINGS_ARG) ? { vibemindMeetings: true } : {}),
});
// P6: Jeder Pfad, den die Seite ueber getPathForFile (Ziehen, Dateiauswahl) bekommt, geht vorher synchron an den
// Hauptprozess. Nur diese Pfade darf die Ansicht danach lokal lesen lassen (shell:readFileBase64, Anhang-Upload).
// Der Kanal steht in keiner Freigabe der Seite; window.ipc erreicht ihn nie.
const PFAD_KANAL = 'rowboat-direkt:pfad';

function pfadMelden(pfad) {
  if (typeof pfad !== 'string' || !pfad) return;
  try {
    ipcRenderer.sendSync(PFAD_KANAL, pfad);
  } catch {
    // ohne Meldung bleibt der Pfad einfach nicht freigegeben
  }
}

contextBridge.exposeInMainWorld('electronUtils', {
  getPathForFile: (file) => {
    const pfad = webUtils.getPathForFile(file);
    pfadMelden(pfad);
    return pfad;
  },
  getZoomFactor: () => webFrame.getZoomFactor(),
});

const haken = liesHaken(argumente);
if (haken) contextBridge.exposeInMainWorld('vibemind', haken);
