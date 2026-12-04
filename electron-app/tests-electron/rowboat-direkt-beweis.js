/**
 * Electron-Beweis fuer den Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, Paket P6).
 *
 * Laeuft mit dem echten Electron, aber ohne VibeMind (kein main.js) und ohne echten Rowboat-Kern:
 *   - frisches userData im Temp-Ordner (vor allem anderen gesetzt), keine Single-Instance-Sperre
 *   - versteckter BrowserWindow in einer fluechtigen Partition mit dem echten rowboat-direkt-preload.js
 *   - app:// ueber das echte registriereDirektProtokoll mit einer erfundenen Testseite als „Renderer-Build“
 *   - Direkt-Fassade gegen einen falschen Kern auf 127.0.0.1 (erfundenes Token)
 * Prueft und druckt je eine Zeile:
 *   1 Freigabeliste-Zuhoerer steht vor loadURL; die Seite bekommt eine nicht leere Liste
 *   2 ein globaler ipcMain.handle-Kanal ist aus der Seite nicht erreichbar (kanal_nicht_freigegeben)
 *   3 ein Server-Kanal aus dem Manifest geht bis zum falschen Kern
 *   4 window.vibemind traegt den Test-Haken; kein Token und keine Kernadresse in den freigegebenen Globals
 *   5 shell:readFileBase64 lehnt einen nicht ueber getPathForFile gemeldeten lokalen Pfad ab
 * Exit 0 bei Erfolg, sonst 1 (2 = Zeitlimit 60 s, 3 = falsche Electron-Hauptversion laut electron-app/package.json,
 * geprueft vor dem Start und im Electron selbst; dann kein Lauf). Beendet sich selbst, laesst kein Fenster zurueck.
 *
 * Start: `npm run test:rowboat-direkt-beweis` oder `node tests-electron/rowboat-direkt-beweis.js` (startet dann
 * Electron ueber require('electron') bzw. $ELECTRON_BIN). `ws` muss aufloesbar sein (node_modules oder NODE_PATH).
 */
const path = require('node:path');

const LAUFPRUEFUNG = require(path.join(__dirname, '..', 'rowboat-direkt-laufpruefung'));

if (!process.versions.electron) {
  // Mit Node gestartet: Electron-Programm ueber das Paket finden (kein fester Pfad), VOR dem Start die Hauptversion
  // pruefen (electron-app/package.json) und dieses Skript darin starten.
  const { spawn } = require('node:child_process');
  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: path.join(__dirname, '..'), env: process.env });
  if (!wahl.ok) {
    LAUFPRUEFUNG.schreibeAbbruch(wahl.meldung);
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const kind = spawn(wahl.programm, [__filename], { stdio: 'inherit', env, windowsHide: true });
  kind.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}

{
  // Im Electron: die tatsaechliche Version zaehlt; falsche Hauptversion -> sofort Schluss, kein Fenster, kein Lauf.
  const pruefung = LAUFPRUEFUNG.pruefeElectronImKind({ appOrdner: path.join(__dirname, '..'), versions: process.versions });
  if (!pruefung.ok) {
    LAUFPRUEFUNG.schreibeAbbruch(pruefung.meldung);
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
}

const fs = require('node:fs');
const os = require('node:os');
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');

// Zuerst: frisches Profil, das echte bleibt unberuehrt. Keine Single-Instance-Sperre.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-rowboat-beweis-'));
app.setPath('userData', userData);
// Reste frueherer Laeufe (nur dieses Praefix) abraeumen, so gut es geht
for (const alt of fs.readdirSync(os.tmpdir())) {
  const voll = path.join(os.tmpdir(), alt);
  if (alt.startsWith('vm-rowboat-beweis-') && voll !== userData) {
    try { fs.rmSync(voll, { recursive: true, force: true }); } catch { /* belegt */ }
  }
}
app.disableHardwareAcceleration();

const http = require('node:http');
const APP = path.join(__dirname, '..');
const { APP_SCHEME_PRIVILEGES, attachEmbedIpc } = require(path.join(APP, 'rowboat-embed-view'));
const { KANAL_LISTE_KANAL, PRELOAD_PFAD, RowboatDirektClient } = require(path.join(APP, 'rowboat-direkt-client'));
const { registriereDirektProtokoll } = require(path.join(APP, 'rowboat-direkt-protokoll'));
const { erzeugeDateiKanaele } = require(path.join(APP, 'rowboat-direkt-dateien'));
const { hakenFuerSpace } = require(path.join(APP, 'rowboat-spaces'));
const { createRowboatDirektVerbindung } = require(path.join(APP, 'rowboat-direkt-verbindung'));

// Electrons Hauptprozess wertet NODE_PATH nicht aus: `ws` ausdruecklich suchen (node_modules der App, dann NODE_PATH).
function ladeWs() {
  const orte = [APP, ...String(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
  return require(require.resolve('ws', { paths: orte }));
}

protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);

// Erfundene Werte; duerfen in der Seite nie auftauchen.
const TOKEN = 'tok_BEWEIS_ERFUNDEN_7731';
const GLOBAL_KANAL = 'vibemind-test-global';
const ZEITLIMIT_MS = 60_000;
const still = { info() {}, warn() {}, error() {}, log() {}, debug() {} };

const aufraeumen = [];
let beendet = false;
let endCode = 1;

function zeile(text) {
  process.stdout.write(`${text}\n`);
}

async function ende(code, grund) {
  if (beendet) return;
  beendet = true;
  if (grund) zeile(grund);
  for (const schritt of aufraeumen.reverse()) {
    try {
      await schritt();
    } catch {
      // weiter aufraeumen
    }
  }
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.destroy(); } catch { /* schon zu */ }
  }
  zeile(`FENSTER UEBRIG: ${BrowserWindow.getAllWindows().length}`);
  endCode = code;
  // quit statt exit, damit will-quit das Temp-Profil abraeumt; Notbremse nach 5 s
  setTimeout(() => app.exit(code), 5000);
  app.quit();
}

const zeitlimit = setTimeout(() => { ende(2, 'FEHLER: Zeitlimit 60 s'); }, ZEITLIMIT_MS);
zeitlimit.unref();
process.on('uncaughtException', (err) => { ende(1, `FEHLER: ${err && err.message}`); });
process.on('unhandledRejection', (err) => { ende(1, `FEHLER: ${err && err.message}`); });
app.on('window-all-closed', () => { /* beendet wird nur ueber ende() */ });
app.on('will-quit', (event) => {
  event.preventDefault();
  try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 2 }); } catch { /* Electron haelt evtl. noch Dateien */ }
  app.exit(endCode);
});

/** Falscher Kern wie in den Unit-Tests: /health, POST /rpc/<kanal>, WS /events mit hello -> welcome. */
async function falscherKern() {
  const { WebSocketServer } = ladeWs();
  const st = { rpc: [] };
  const antworte = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/health') {
        return antworte(res, 200, { ok: true, name: 'rowboat-server', apiVersion: 0, serverVersion: '0.0.0-beweis' });
      }
      const m = /^\/rpc\/([^/?]+)$/.exec(req.url);
      if (req.method === 'POST' && m) {
        const kanal = decodeURIComponent(m[1]);
        st.rpc.push({ kanal, bearer: req.headers.authorization === `Bearer ${TOKEN}` });
        if (req.headers.authorization !== `Bearer ${TOKEN}`) return antworte(res, 401, { error: { code: 'unauthorized', message: 'nein' } });
        if (kanal === 'workspace:stat') return antworte(res, 200, { kind: 'file', size: 3, mtimeMs: 1, ctimeMs: 1 });
        return antworte(res, 404, { error: { code: 'unknown_channel', message: `unknown channel: ${kanal}` } });
      }
      res.statusCode = 404;
      res.end();
    });
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    if (req.url !== '/events' || req.headers.authorization !== `Bearer ${TOKEN}`) {
      ws.close(4401, 'unauthorized');
      return;
    }
    let seq = 0;
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg.type === 'hello') {
        seq += 1;
        ws.send(JSON.stringify({ seq, type: 'welcome', apiVersion: 0, serverVersion: '0.0.0-beweis', capabilities: [] }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    st,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

function pruefe(nr, ok, text) {
  zeile(`BEWEIS ${nr} ${ok ? 'ok' : 'FEHLER'}: ${text}`);
  return ok;
}

async function beweis() {
  const kern = await falscherKern();
  aufraeumen.push(() => kern.close());

  // Erfundener „Renderer-Build“: eine leere Testseite
  const dist = path.join(userData, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'),
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Beweis</title></head><body>Testseite</body></html>');
  // Lokale Datei, die die Seite nie ueber getPathForFile bekommen hat
  const fremdeDatei = path.join(userData, 'nicht-gemeldet.txt');
  fs.writeFileSync(fremdeDatei, 'darf nicht gelesen werden');

  const dateien = erzeugeDateiKanaele({ tempVerzeichnis: () => userData, logger: still });
  const client = new RowboatDirektClient({
    ladeKonfig: () => ({ baseUrl: kern.baseUrl, token: TOKEN }),
    erzeugeVerbindung: (opts) => createRowboatDirektVerbindung({ ...opts, WebSocket: ladeWs() }),
    rendererDist: dist,
    haken: hakenFuerSpace('ideas'),
    routerOptionen: { ...dateien },
    clientVersion: '0.0.0-beweis',
    logger: still,
  });
  aufraeumen.push(() => client.stop());
  const verbunden = new Promise((resolve) => client.once('connected', resolve));
  client.start();
  await verbunden;

  const partition = `beweis-${process.pid}-${Date.now()}`;
  const sitzung = session.fromPartition(partition);
  registriereDirektProtokoll(sitzung, { rendererDist: client.rendererDist, zugang: () => client.workspaceZugang() });

  let globalGerufen = 0;
  ipcMain.handle(GLOBAL_KANAL, () => { globalGerufen += 1; return 'GLOBAL'; });
  aufraeumen.push(() => ipcMain.removeHandler(GLOBAL_KANAL));

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: PRELOAD_PFAD,
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      additionalArguments: [...client.info.zusatzArgumente],
    },
  });
  aufraeumen.push(() => { if (!win.isDestroyed()) win.destroy(); });
  const wc = win.webContents;

  // Mitschnitt der Liste, die die Seite per sendSync bekommt. event.returnValue ist in Electron nur ein Setter
  // (er schickt die Antwort), darum wird der Zuhoerer der Fassade beim Anmelden umhuellt statt hinterher gelesen.
  let gelieferteListe = null;
  const echtesOn = wc.ipc.on.bind(wc.ipc);
  wc.ipc.on = (kanal, fn) => echtesOn(kanal, kanal !== KANAL_LISTE_KANAL ? fn : (event, ...rest) => {
    const fang = {
      get senderFrame() { return event.senderFrame; },
      set returnValue(wert) { gelieferteListe = wert; event.returnValue = wert; },
    };
    return fn(fang, ...rest);
  });
  const abmelden = client.ansichtAnmelden(wc);
  wc.ipc.on = echtesOn;
  aufraeumen.push(() => abmelden());
  const zuhoererVorLaden = wc.ipc.listenerCount(KANAL_LISTE_KANAL);
  const ipcAb = attachEmbedIpc(wc, client, client.invokeChannels);
  aufraeumen.push(() => ipcAb());

  await win.loadURL('app://-/index.html');

  const ergebnis = await wc.executeJavaScript(`(async () => {
    const aus = {};
    // Seite selbst: ein Push-Kanal aus der Liste laesst sich abonnieren (bei leerer Liste wuerde on() werfen)
    try { const ab = window.ipc.on('runs:events', () => {}); ab(); aus.pushAbo = true; } catch (e) { aus.pushAbo = false; }
    try { aus.global = { ok: true, wert: await window.ipc.invoke(${JSON.stringify(GLOBAL_KANAL)}) }; }
    catch (e) { aus.global = { ok: false, meldung: String(e && e.message) }; }
    try { aus.stat = { ok: true, wert: await window.ipc.invoke('workspace:stat', { path: 'notizen/erfunden.md' }) }; }
    catch (e) { aus.stat = { ok: false, meldung: String(e && e.message) }; }
    try { aus.lesen = { ok: true, wert: await window.ipc.invoke('shell:readFileBase64', { path: ${JSON.stringify(fremdeDatei)} }) }; }
    catch (e) { aus.lesen = { ok: false, meldung: String(e && e.message) }; }
    aus.vibemind = window.vibemind ? JSON.parse(JSON.stringify(window.vibemind)) : null;
    const globals = {};
    for (const name of ['ipc', 'featureFlags', 'electronUtils', 'vibemind']) {
      const wert = window[name];
      const teile = [];
      if (wert && typeof wert === 'object') {
        for (const k of Object.keys(wert)) {
          teile.push(k);
          teile.push(typeof wert[k] === 'function' ? String(wert[k]) : JSON.stringify(wert[k]));
        }
      }
      globals[name] = JSON.stringify(wert) + ' ' + teile.join(' ');
    }
    aus.globals = globals;
    aus.html = document.documentElement.outerHTML;
    aus.ohneNode = typeof window.require === 'undefined' && typeof window.process === 'undefined';
    return aus;
  })()`, true);

  const ergebnisse = [];
  const liste = gelieferteListe && Array.isArray(gelieferteListe.invoke) ? gelieferteListe.invoke : [];
  ergebnisse.push(pruefe(1, zuhoererVorLaden >= 1 && liste.length > 0 && ergebnis.pushAbo,
    `Freigabeliste-Zuhoerer vor loadURL angemeldet (${zuhoererVorLaden}); Seite bekam ${liste.length} invoke-Kanaele, `
    + `${gelieferteListe ? gelieferteListe.push.length : 0} push-Kanaele; Abo runs:events in der Seite: ${ergebnis.pushAbo ? 'ja' : 'nein'}`));
  ergebnisse.push(pruefe(2, !ergebnis.global.ok && /kanal_nicht_freigegeben/.test(ergebnis.global.meldung) && globalGerufen === 0,
    `${GLOBAL_KANAL} aus der Seite: ${ergebnis.global.ok ? 'DURCHGELASSEN' : `abgelehnt (${ergebnis.global.meldung.split(':')[0]})`}; `
    + `globaler Handler ${globalGerufen}-mal gerufen`));
  const statRpc = kern.st.rpc.filter((r) => r.kanal === 'workspace:stat');
  ergebnisse.push(pruefe(3, ergebnis.stat.ok && ergebnis.stat.wert && ergebnis.stat.wert.kind === 'file' && statRpc.length === 1 && statRpc[0].bearer,
    `workspace:stat -> falscher Kern: ${statRpc.length} rpc mit Bearer, Antwort ${JSON.stringify(ergebnis.stat.ok ? ergebnis.stat.wert : ergebnis.stat.meldung)}`));
  const allesText = `${Object.values(ergebnis.globals).join(' ')} ${ergebnis.html}`;
  const portText = kern.baseUrl.slice(kern.baseUrl.lastIndexOf(':'));
  const ohneToken = !allesText.includes(TOKEN) && !allesText.includes('tok_') && !allesText.includes(kern.baseUrl) && !allesText.includes(portText);
  const hakenOk = Boolean(ergebnis.vibemind && ergebnis.vibemind.produkt === 'VibeMind' && ergebnis.vibemind.space
    && ergebnis.vibemind.space.id === 'ideas' && !('agentId' in ergebnis.vibemind));
  ergebnisse.push(pruefe(4, hakenOk && ohneToken && ergebnis.ohneNode,
    `window.vibemind = ${JSON.stringify(ergebnis.vibemind)}; Token/Kernadresse in window: ${ohneToken ? 'nein' : 'JA'}; `
    + `require/process in der Seite: ${ergebnis.ohneNode ? 'nein' : 'JA'}`));
  ergebnisse.push(pruefe(5, !ergebnis.lesen.ok && /nicht freigegeben/.test(ergebnis.lesen.meldung),
    `shell:readFileBase64 auf ${path.basename(fremdeDatei)} (nicht ueber getPathForFile gemeldet): `
    + `${ergebnis.lesen.ok ? 'GELESEN' : `abgelehnt – ${ergebnis.lesen.meldung.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`}`));

  const gut = ergebnisse.filter(Boolean).length;
  zeile(`ERGEBNIS: ${gut}/${ergebnisse.length} ok (Electron ${process.versions.electron})`);
  return gut === ergebnisse.length ? 0 : 1;
}

app.whenReady()
  .then(beweis)
  .then((code) => ende(code))
  .catch((err) => ende(1, `FEHLER: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`));
