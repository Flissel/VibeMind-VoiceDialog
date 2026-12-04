/**
 * Ende-zu-Ende-Beweis fuer den Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, Abschnitt 7 Punkt 7, Paket P7).
 *
 * Der echte Rowboat-Renderer (vite-Build des Forks) laeuft in Electron ueber VibeMinds Direkt-Bausteine gegen einen
 * echten, lokalen Wegwerf-Kern (rowboat-server). Kein main.js, kein Chat, kein Modell-Aufruf:
 *   - frisches userData im Temp-Ordner (vor allem anderen gesetzt), keine Single-Instance-Sperre
 *   - Rowboat-Stapel wie in main.js: baueRowboatStapel (rowboat-modus.js) mit der echten RowboatDirektClient-Fassade,
 *     registriereDirektProtokoll und den Datei-/Faehigkeiten-Kanaelen; shell ist eine Attrappe (nichts oeffnet sich)
 *   - Fern-Datei {url, token} im Temp-Profil, uebergeben ueber VIBEMIND_ROWBOAT_FERN_DATEI
 *   - versteckter BrowserWindow, Partition persist:<Testname>, echter rowboat-direkt-preload.js,
 *     ansichtAnmelden vor loadURL, additionalArguments mit dem Space-Haken ideas
 *
 * Eingaben (Umgebung oder --e2e-<name>=<wert>):
 *   ROWBOAT_E2E_URL           / --e2e-url=           Adresse des Testkerns (http://127.0.0.1:<port>)
 *   ROWBOAT_E2E_TOKEN_DATEI   / --e2e-token-datei=   Datei mit dem Owner-Token des Testkerns (<workdir>/server-key)
 *   VIBEMIND_ROWBOAT_RENDERER_DIST / --e2e-dist=     absoluter Pfad zum Renderer-Build (apps/renderer/dist)
 *   ROWBOAT_E2E_BILD          / --e2e-bild=          Ziel des Bildschirmfotos (Vorgabe: <tmp>/rowboat-direkt-e2e.png)
 * Das Token wird nie ausgegeben; jede Zeile wird vor der Ausgabe geschwaerzt.
 *
 * Prueft und druckt je eine Zeile (a bis k), dazu die Konsolenfehler und abgelehnten Kanaele:
 *   i  die ECHTE Netzsperre des Stapels (rowboat-direkt-netzsperre.js) hat fonts.googleapis.com gesperrt, und hinter
 *      ihr (onBeforeSendHeaders, nur beobachtend) kommt keine Netzanfrage mehr an
 *   j  ENOENT aus dem Kern (workspace:readFile auf eine fehlende Datei): die Seite sieht keinen absoluten Pfad des
 *      Test-Workdirs (Pfadschutz, rowboat-direkt-pfadschutz.js); Gegenprobe direkt am Kern, ob die rohe Meldung ihn hat
 *   k  eine winzige, hier erzeugte PDF im Workspace laedt ueber app://workspace in einem iframe (wie pdf-file-viewer.tsx)
 *      im eingebauten PDF-Betrachter (Rahmen bzw. Ansicht der Erweiterung PDF_ERWEITERUNG); die Netzsperre sperrt
 *      dabei nichts ausser Netz-Herkuenften, und keine Netzanfrage rutscht durch
 * Exit 0 nur, wenn alle Pruefungen gelingen; 1 sonst, 2 bei Zeitlimit (150 s), 3 bei falschem Electron. Schliesst alles.
 *
 * Start: `npm run test:rowboat-direkt-e2e` (Electron direkt) oder `node tests-electron/rowboat-direkt-e2e.js`
 * (startet Electron ueber $ELECTRON_BIN bzw. require('electron')). `ws` muss aufloesbar sein (node_modules oder
 * NODE_PATH). Den Testkern samt Aufraeumen startet tests-electron/rowboat-direkt-e2e-lauf.js.
 * Electron muss die Hauptversion aus electron-app/package.json haben (rowboat-direkt-laufpruefung.js): geprueft vor
 * dem Start (Version neben dem Programm) und im Electron selbst (process.versions.electron); sonst Exit 3, kein Lauf.
 */
const path = require('node:path');

const LAUFPRUEFUNG = require(path.join(__dirname, '..', 'rowboat-direkt-laufpruefung'));

if (!process.versions.electron) {
  // Mit Node gestartet: Electron waehlen und VOR dem Start die Hauptversion pruefen (electron-app/package.json).
  const { spawn } = require('node:child_process');
  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: path.join(__dirname, '..'), env: process.env });
  if (!wahl.ok) {
    LAUFPRUEFUNG.schreibeAbbruch(wahl.meldung);
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const kind = spawn(wahl.programm, [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env, windowsHide: true });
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
const { app, BrowserWindow, protocol, session, webContents } = require('electron');

// Zuerst: frisches Profil, das echte bleibt unberuehrt. Keine Single-Instance-Sperre.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-rowboat-e2e-'));
app.setPath('userData', userData);
for (const alt of fs.readdirSync(os.tmpdir())) {
  const voll = path.join(os.tmpdir(), alt);
  if (alt.startsWith('vm-rowboat-e2e-') && !alt.startsWith('vm-rowboat-e2e-kern-') && voll !== userData) {
    try { fs.rmSync(voll, { recursive: true, force: true }); } catch { /* belegt */ }
  }
}
app.disableHardwareAcceleration();

const APP = path.join(__dirname, '..');
const { APP_SCHEME_PRIVILEGES, attachEmbedIpc } = require(path.join(APP, 'rowboat-embed-view'));
const { RowboatDirektClient } = require(path.join(APP, 'rowboat-direkt-client'));
const { createRowboatDirektVerbindung } = require(path.join(APP, 'rowboat-direkt-verbindung'));
const { FERN_DATEI_ENV } = require(path.join(APP, 'rowboat-direkt-konfig'));
const { RENDERER_DIST_ENV } = require(path.join(APP, 'rowboat-direkt-protokoll'));
const { MODUS, baueRowboatStapel } = require(path.join(APP, 'rowboat-modus'));
const { PDF_ERWEITERUNG, herkunftFuerLog } = require(path.join(APP, 'rowboat-direkt-netzsperre'));

protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);

const ZEITLIMIT_MS = 150_000;
const RUHE_MS = 10_000;
const NOTIZ = 'knowledge/Testnotiz-Lesenacht.md';
const NOTIZ_TEXT = '# Testnotiz Lesenacht\n\nErfundene Notiz fuer den Ende-zu-Ende-Beweis: Lesenacht im Gemeindesaal, '
  + 'drei Kapitel, Kakao fuer alle.\n';
const ERWARTETER_TITEL = 'Ideen – VibeMind';
const PDF = 'knowledge/Testblatt-Lesenacht.pdf';
const still = { info() {}, warn() {}, error() {}, log() {}, debug() {} };

// ---------- Eingaben ----------

function eingabe(name, envName) {
  const praefix = `--e2e-${name}=`;
  const arg = process.argv.find((a) => typeof a === 'string' && a.startsWith(praefix));
  if (arg) return arg.slice(praefix.length);
  const wert = process.env[envName];
  return typeof wert === 'string' && wert.trim() ? wert.trim() : null;
}

const KERN_URL = eingabe('url', 'ROWBOAT_E2E_URL');
const TOKEN_DATEI = eingabe('token-datei', 'ROWBOAT_E2E_TOKEN_DATEI');
const DIST = eingabe('dist', RENDERER_DIST_ENV);
const BILD = eingabe('bild', 'ROWBOAT_E2E_BILD') || path.join(os.tmpdir(), 'rowboat-direkt-e2e.png');

let token = null;
function schwaerze(text) {
  let t = String(text);
  if (token) t = t.split(token).join('[token]');
  return t;
}
function zeile(text) {
  process.stdout.write(`${schwaerze(text)}\n`);
}

// ---------- Ende ----------

const aufraeumen = [];
let beendet = false;
let endCode = 1;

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
  setTimeout(() => app.exit(code), 5000);
  app.quit();
}

const zeitlimit = setTimeout(() => { ende(2, 'FEHLER: Zeitlimit 150 s'); }, ZEITLIMIT_MS);
zeitlimit.unref();
process.on('uncaughtException', (err) => { ende(1, `FEHLER: ${err && err.message}`); });
process.on('unhandledRejection', (err) => { ende(1, `FEHLER: ${err && err.message}`); });
app.on('window-all-closed', () => { /* beendet wird nur ueber ende() */ });
app.on('will-quit', (event) => {
  event.preventDefault();
  try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 2 }); } catch { /* Electron haelt evtl. noch Dateien */ }
  app.exit(endCode);
});

// ---------- Hilfen ----------

function ladeWs() {
  const orte = [APP, ...String(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
  return require(require.resolve('ws', { paths: orte }));
}

const warte = (ms) => new Promise((r) => { setTimeout(r, ms); });

function pruefe(buchstabe, ok, text) {
  zeile(`E2E ${buchstabe} ${ok ? 'ok' : 'FEHLER'}: ${text}`);
  return ok;
}

const ABGELEHNT_RE = /(kanal_nicht_freigegeben|embed_unsupported):\s*(?:(?:invoke|on|send)\s+)?([^\s'"]+)/g;

function abgelehnteKanaele(texte) {
  const aus = new Map();
  for (const t of texte) {
    for (const m of String(t).matchAll(ABGELEHNT_RE)) {
      const schluessel = `${m[1]} ${m[2]}`;
      aus.set(schluessel, (aus.get(schluessel) || 0) + 1);
    }
  }
  return aus;
}

function kuerze(text, max = 300) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)} …` : t;
}

/** Schreibweisen eines Ordners (\, /, JSON-verdoppelt), ohne Gross/klein. */
function pfadVarianten(ordner) {
  const o = String(ordner || '').replace(/[\\/]+$/, '');
  if (!o) return [];
  return [...new Set([o, o.replace(/\\/g, '/'), o.replace(/\//g, '\\'), o.replace(/\\/g, '\\\\')])].map((v) => v.toLowerCase());
}
function enthaeltPfad(text, ordner) {
  const t = String(text).toLowerCase();
  return pfadVarianten(ordner).some((v) => t.includes(v));
}
/** Nur fuer die Fehlerzeile: falls doch ein Pfad durchkommt, steht er nicht im Protokoll. */
function schwaerzePfad(text, ordner) {
  let t = String(text);
  for (const v of pfadVarianten(ordner)) t = t.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[WORKDIR]');
  return t;
}

/** Wartet, bis die Seite ein Ziel erfuellt (Ausdruck liefert truthy), hoechstens ms. */
async function warteAufSeite(wc, ausdruck, ms) {
  const bis = Date.now() + ms;
  while (Date.now() < bis) {
    try {
      if (await wc.executeJavaScript(ausdruck, true)) return true;
    } catch {
      // Seite laedt evtl. gerade neu
    }
    await warte(250);
  }
  return false;
}

// ---------- PDF (Pruefung k) ----------

const PDF_ERWEITERUNG_ADRESSE = `chrome-extension://${PDF_ERWEITERUNG}/`;
const NETZ_HERKUNFT_RE = /^(https?|wss?|ftp):\/\//;

/** Kleinste gueltige PDF (eine Seite, ein Satz, Helvetica), mit korrekter xref; nur ASCII. */
function winzigesPdf(text) {
  const inhalt = `BT /F1 12 Tf 20 50 Td (${text}) Tj ET`;
  const objekte = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${inhalt.length} >>\nstream\n${inhalt}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const stellen = [];
  objekte.forEach((o, i) => {
    stellen.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n`;
  for (const s of stellen) pdf += `${String(s).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** Herkuenfte aller Rahmen und Ansichten (nur Schema://Host, nie Pfade); true, wenn der PDF-Betrachter dabei ist. */
function pdfBetrachterSichtbar(wc) {
  const adressen = [];
  try {
    for (const f of wc.mainFrame.framesInSubtree) adressen.push(String(f.url || ''));
  } catch {
    // Rahmen gerade im Umbau
  }
  for (const w of webContents.getAllWebContents()) {
    try {
      adressen.push(String(w.getURL() || ''));
      for (const f of w.mainFrame.framesInSubtree) adressen.push(String(f.url || ''));
    } catch {
      // Ansicht schon zu
    }
  }
  const herkuenfte = [...new Set(adressen.filter(Boolean).map((a) => {
    try { const u = new URL(a); return u.host ? `${u.protocol}//${u.host}` : u.protocol; } catch { return 'unlesbar'; }
  }))];
  return { gefunden: adressen.some((a) => a.startsWith(PDF_ERWEITERUNG_ADRESSE)), herkuenfte };
}

async function pruefePdf(wc, stapel, durchgerutscht) {
  const sperreVorher = new Map((stapel.netzSperre ? stapel.netzSperre.gesperrt() : []).map((x) => [x.herkunft, x.anzahl]));
  const durchVorher = durchgerutscht.length;
  const daten = winzigesPdf('Testblatt Lesenacht').toString('base64');
  const adresse = `app://workspace/${PDF.split('/').map(encodeURIComponent).join('/')}`;

  const k = await wc.executeJavaScript(`(async () => {
    const aus = {};
    try {
      await window.ipc.invoke('workspace:writeFile', { path: ${JSON.stringify(PDF)}, data: ${JSON.stringify(daten)}, opts: { encoding: 'base64', mkdirp: true } });
      aus.schreiben = { ok: true };
    } catch (e) { aus.schreiben = { ok: false, meldung: String(e && e.message) }; return aus; }
    try {
      const r = await fetch(${JSON.stringify(adresse)});
      const b = await r.arrayBuffer();
      aus.abruf = { ok: true, status: r.status, typ: r.headers.get('content-type'), bytes: b.byteLength };
    } catch (e) { aus.abruf = { ok: false, meldung: String(e && e.message) }; }
    const f = document.createElement('iframe');
    f.id = 'vibemind-e2e-pdf';
    f.title = 'PDF preview';
    f.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:400px;border:0;z-index:2147483647;background:#fff';
    aus.geladen = await new Promise((resolve) => {
      const t = setTimeout(() => resolve('zeitlimit'), 15000);
      f.addEventListener('load', () => { clearTimeout(t); resolve('load'); }, { once: true });
      f.addEventListener('error', () => { clearTimeout(t); resolve('error'); }, { once: true });
      f.src = ${JSON.stringify(adresse)};
      document.body.appendChild(f);
    });
    return aus;
  })()`, true);

  let betrachter = { gefunden: false, herkuenfte: [] };
  if (k.schreiben && k.schreiben.ok) {
    const bis = Date.now() + 15_000;
    while (Date.now() < bis && !(betrachter = pdfBetrachterSichtbar(wc)).gefunden) await warte(250);
    await warte(1500); // Betrachter laedt seine eigenen Teile nach; erst dann die Sperre lesen
  }
  try {
    await wc.executeJavaScript(`(() => { const f = document.getElementById('vibemind-e2e-pdf'); if (f) f.remove(); return true; })()`, true);
  } catch {
    // Seite evtl. weg
  }

  const neuGesperrt = (stapel.netzSperre ? stapel.netzSperre.gesperrt() : [])
    .filter((x) => x.anzahl > (sperreVorher.get(x.herkunft) || 0))
    .map((x) => ({ herkunft: x.herkunft, anzahl: x.anzahl - (sperreVorher.get(x.herkunft) || 0) }));
  const noetigGesperrt = neuGesperrt.filter((x) => !NETZ_HERKUNFT_RE.test(x.herkunft));
  const neuDurch = [...new Set(durchgerutscht.slice(durchVorher))];
  const netzDurch = neuDurch.filter((h) => NETZ_HERKUNFT_RE.test(h));

  const abrufOk = Boolean(k.abruf && k.abruf.ok && k.abruf.status === 200 && /application\/pdf/i.test(k.abruf.typ || ''));
  const ok = Boolean(k.schreiben && k.schreiben.ok) && abrufOk && k.geladen === 'load' && betrachter.gefunden
    && noetigGesperrt.length === 0 && netzDurch.length === 0;
  const abrufText = !k.abruf ? 'nicht versucht'
    : k.abruf.ok ? `Status ${k.abruf.status}, ${k.abruf.typ || 'ohne content-type'}, ${k.abruf.bytes} Bytes`
      : `FEHLER ${kuerze(k.abruf.meldung, 120)}`;
  return [ok,
    `workspace:writeFile ${PDF} (base64): ${k.schreiben && k.schreiben.ok ? 'ok' : `FEHLER ${kuerze(k.schreiben && k.schreiben.meldung, 120)}`}; `
    + `fetch app://workspace: ${abrufText}; iframe: ${k.geladen || 'nicht geladen'}; `
    + `PDF-Betrachter (${PDF_ERWEITERUNG.slice(0, 8)}…): ${betrachter.gefunden ? 'geladen' : 'NICHT gefunden'} `
    + `(Herkuenfte: ${betrachter.herkuenfte.join(', ') || 'keine'}); `
    + `dabei gesperrt: ${neuGesperrt.length ? neuGesperrt.map((x) => `${x.herkunft} (${x.anzahl}x)`).join(', ') : 'nichts'}`
    + `${noetigGesperrt.length ? ' – davon NOETIG (kein Netz)' : ''}; `
    + `durchgerutscht: ${neuDurch.length ? neuDurch.join(', ') : 'nichts'}`];
}

// ---------- Beweis ----------

async function beweis() {
  if (!KERN_URL || !TOKEN_DATEI || !DIST) {
    zeile('FEHLER: es fehlen Eingaben (ROWBOAT_E2E_URL, ROWBOAT_E2E_TOKEN_DATEI, VIBEMIND_ROWBOAT_RENDERER_DIST)');
    return 1;
  }
  if (!path.isAbsolute(DIST)) {
    zeile('FEHLER: der Renderer-Build braucht einen absoluten Pfad');
    return 1;
  }
  token = fs.readFileSync(TOKEN_DATEI, 'utf8').trim();
  if (!token) {
    zeile('FEHLER: Token-Datei ist leer');
    return 1;
  }

  // Fern-Datei {url, token} nur im Temp-Profil; die Fassade liest sie ueber die echte Konfig (FERN_DATEI_ENV).
  const fernDatei = path.join(userData, 'rowboat-fern.json');
  fs.writeFileSync(fernDatei, JSON.stringify({ url: KERN_URL, token }), { encoding: 'utf8', mode: 0o600 });
  // Zuerst angemeldet = zuletzt ausgefuehrt: die Fern-Datei mit dem Token geht auch dann weg, wenn Electron das
  // Temp-Profil beim Beenden noch festhaelt.
  aufraeumen.push(() => fs.rmSync(fernDatei, { force: true }));
  process.env[FERN_DATEI_ENV] = fernDatei;
  process.env[RENDERER_DIST_ENV] = DIST;
  zeile(`Kern ${KERN_URL}; Renderer-Build ${DIST}; Electron ${process.versions.electron}`);

  // Partition nur fuer diesen Test (persist:, aber im frischen Temp-Profil)
  const partition = `persist:vibemind-e2e-test-${process.pid}`;
  const sitzung = session.fromPartition(partition);
  // Sperren tut die ECHTE Netzsperre (rowboat-direkt-netzsperre.js), die baueRowboatStapel als Vorfilter des
  // Rueckhalts auf onBeforeRequest legt. Hier wird nur beobachtet, nichts abgebrochen: onBeforeSendHeaders kommt
  // erst NACH onBeforeRequest – jede Netzanfrage, die hier noch ankommt, ist durch die Sperre gerutscht.
  const durchgerutscht = [];
  sitzung.webRequest.onBeforeSendHeaders((details, callback) => {
    const url = String(details.url);
    // Herkunft wie im Log der Sperre (Schema://Host bei Netz-Schemas, sonst nur das Schema; URL.origin waere „null“)
    if (!url.startsWith('app:')) durchgerutscht.push(herkunftFuerLog(url));
    callback({});
  });

  // Attrappe fuer shell: der Kern darf nichts im System oeffnen; jeder Versuch wird nur gezaehlt.
  const oeffnenVersuche = [];
  const shellAttrappe = {
    openExternal: async (url) => { oeffnenVersuche.push(String(url).slice(0, 80)); },
    openPath: async () => '',
    showItemInFolder: () => {},
  };

  // Die echte Fassade; einzige Zutat: `ws` aus node_modules/NODE_PATH (Electron-Hauptprozess wertet NODE_PATH nicht aus).
  class TestFassade extends RowboatDirektClient {
    constructor(opts) {
      super({ ...opts, erzeugeVerbindung: (o) => createRowboatDirektVerbindung({ ...o, WebSocket: ladeWs() }) });
    }
  }

  const stapel = baueRowboatStapel({ modus: MODUS.DIREKT }, {
    electron: { app, shell: shellAttrappe },
    session: sitzung,
    startSpace: 'ideas',
    RowboatDirektClient: TestFassade,
    logger: still,
  });
  aufraeumen.push(() => stapel.stop());
  const client = stapel.client;
  if (!client.connected) {
    const verbunden = await Promise.race([
      new Promise((resolve) => client.once('connected', () => resolve(true))),
      warte(20_000).then(() => false),
    ]);
    if (!verbunden) {
      zeile(`FEHLER: Fassade nicht verbunden – ${client.reason}`);
      return 1;
    }
  }

  // Mitschnitt jeder invoke-Antwort der Fassade (Kanal, ok/Fehlercode); Argumente werden nicht festgehalten.
  const aufrufe = [];
  const echtesInvoke = client.invoke.bind(client);
  client.invoke = (kanal, args, absender) => echtesInvoke(kanal, args, absender).then(
    (wert) => { aufrufe.push({ kanal, ok: true, t: Date.now() }); return wert; },
    (err) => {
      aufrufe.push({ kanal, ok: false, code: (err && err.code) || null, meldung: kuerze(err && err.message, 160), t: Date.now() });
      throw err;
    },
  );

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      preload: client.info.preloadPath,
      additionalArguments: [...client.info.zusatzArgumente],
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      plugins: true,
    },
  });
  aufraeumen.push(() => { if (!win.isDestroyed()) win.destroy(); });
  const wc = win.webContents;

  const konsole = [];
  const navigationen = [];
  let abgestuerzt = null;
  wc.on('console-message', (_e, level, message, line, sourceId) => {
    konsole.push({ level, message: String(message), quelle: `${path.basename(String(sourceId || ''))}:${line}`, t: Date.now() });
  });
  wc.on('render-process-gone', (_e, details) => { abgestuerzt = details && details.reason; });
  wc.on('preload-error', (_e, _pfad, err) => { konsole.push({ level: 3, message: `preload-error ${err && err.message}`, quelle: 'preload', t: Date.now() }); });
  wc.setWindowOpenHandler(({ url }) => { navigationen.push(`window.open ${String(url).slice(0, 80)}`); return { action: 'deny' }; });
  wc.on('will-navigate', (event, url) => {
    if (String(url).startsWith('app://')) return;
    event.preventDefault();
    navigationen.push(`navigate ${String(url).slice(0, 80)}`);
  });

  // Wie RowboatManager._load: Freigabeliste und Pfade VOR dem Laden, dann die Kanaele auf genau dieser Ansicht.
  const abmelden = client.ansichtAnmelden(wc);
  aufraeumen.push(() => abmelden());
  const ipcAb = attachEmbedIpc(wc, client, client.invokeChannels);
  aufraeumen.push(() => ipcAb());

  const ladeStart = Date.now();
  await win.loadURL('app://-/index.html');
  await warte(RUHE_MS);

  const ergebnisse = [];

  // a) Start ohne unbehandelte Fehler in den ersten 10 s
  const startKonsole = konsole.filter((k) => k.t <= ladeStart + RUHE_MS + 500);
  const fehlerStart = startKonsole.filter((k) => k.level >= 3);
  const unbehandelt = fehlerStart.filter((k) => /Uncaught/i.test(k.message));
  const wurzel = await wc.executeJavaScript(
    `(() => { const r = document.getElementById('root'); return r ? r.childElementCount : -1; })()`, true);
  const abgelehntStart = abgelehnteKanaele([
    ...startKonsole.map((k) => k.message),
    ...aufrufe.filter((x) => !x.ok && x.t <= ladeStart + RUHE_MS + 500).map((x) => x.meldung),
  ]);
  ergebnisse.push(pruefe('a', !abgestuerzt && unbehandelt.length === 0 && wurzel > 0,
    `Renderer gestartet (#root mit ${wurzel} Kindern${abgestuerzt ? `, ABGESTUERZT ${abgestuerzt}` : ''}); `
    + `${startKonsole.length} Konsolenmeldungen in 10 s, davon ${fehlerStart.length} Fehler, ${unbehandelt.length} unbehandelt; `
    + `${aufrufe.filter((x) => x.t <= ladeStart + RUHE_MS + 500).length} invoke-Aufrufe, `
    + `${aufrufe.filter((x) => !x.ok && x.t <= ladeStart + RUHE_MS + 500).length} abgelehnt/gescheitert`));
  for (const k of fehlerStart) zeile(`  Konsolenfehler [${k.quelle}]: ${kuerze(k.message)}`);
  for (const [name, anzahl] of abgelehntStart) zeile(`  abgelehnter Kanal beim Start: ${name} (${anzahl}x)`);
  const gescheitertStart = new Map();
  for (const x of aufrufe.filter((y) => !y.ok && y.t <= ladeStart + RUHE_MS + 500)) {
    const s = `${x.kanal} -> ${x.code || 'ohne code'}: ${x.meldung}`;
    gescheitertStart.set(s, (gescheitertStart.get(s) || 0) + 1);
  }
  for (const [s, n] of gescheitertStart) zeile(`  gescheiterter invoke beim Start: ${s} (${n}x)`);

  // b) Fenstertitel aus dem Haken
  const titel = await wc.executeJavaScript('document.title', true);
  ergebnisse.push(pruefe('b', titel === ERWARTETER_TITEL, `document.title = ${JSON.stringify(titel)} (erwartet ${JSON.stringify(ERWARTETER_TITEL)})`));

  // c) Produkt/Space im Onboarding bzw. in der leeren Chat-Ansicht
  const text1 = await wc.executeJavaScript('document.body ? document.body.innerText : ""', true);
  const onboardingSichtbar = /Welcome to /.test(text1) || /onboarding/i.test(text1);
  const begruessungOnb = (text1.match(/Welcome to [^\n]{0,40}/) || [null])[0];
  const c1 = text1.includes('VibeMind') || text1.includes('Ideen');
  let c2 = null;
  let text2 = '';
  let markiert = null;
  if (onboardingSichtbar) {
    // Onboarding abschliessen ueber den UI-neutralen Kanal (schreibt nur den Status im Test-Workdir), dann neu laden.
    markiert = await wc.executeJavaScript(`window.ipc.invoke('onboarding:markComplete', null).then((r) => JSON.stringify(r), (e) => 'FEHLER ' + e.message)`, true);
    wc.reload();
    await warteAufSeite(wc, `document.readyState === 'complete' && !!document.getElementById('root') && document.getElementById('root').childElementCount > 0`, 15_000);
    await warteAufSeite(wc, `document.body && /Ideen/.test(document.body.innerText)`, 8_000);
    text2 = await wc.executeJavaScript('document.body ? document.body.innerText : ""', true);
    c2 = /Ideen/.test(text2);
  } else {
    text2 = text1;
    c2 = /Ideen/.test(text1);
  }
  const leerChat = (text2.match(/What are we working on[^\n]{0,40}/) || [null])[0];
  const rowboatSichtbar = (text2.match(/[^\n]{0,30}Rowboat[^\n]{0,30}/g) || []).slice(0, 5);
  ergebnisse.push(pruefe('c', c1 && c2 !== false,
    `Onboarding sichtbar: ${onboardingSichtbar ? 'ja' : 'nein'}${begruessungOnb ? ` („${begruessungOnb}“)` : ''}, Produkt/Space im Text: ${c1 ? 'ja' : 'nein'}; `
    + `${markiert !== null ? `onboarding:markComplete -> ${markiert}, neu geladen; ` : ''}`
    + `leerer Chat: ${leerChat ? `„${leerChat}“` : 'Begruessung nicht gefunden'} (Space im Text: ${c2 ? 'ja' : 'nein'}); `
    + `sichtbares „Rowboat“: ${rowboatSichtbar.length ? rowboatSichtbar.map((s) => `„${kuerze(s, 70)}“`).join(', ') : 'keins'}`));

  // d) Notiz anlegen; workspace:didChange kommt in der Seite an
  const d = await wc.executeJavaScript(`(async () => {
    const pfad = ${JSON.stringify(NOTIZ)};
    const ereignisse = [];
    const ab = window.ipc.on('workspace:didChange', (ev) => { ereignisse.push(ev); });
    let schreiben;
    try {
      schreiben = { ok: true, wert: await window.ipc.invoke('workspace:writeFile', { path: pfad, data: ${JSON.stringify(NOTIZ_TEXT)}, opts: { mkdirp: true } }) };
    } catch (e) { schreiben = { ok: false, meldung: String(e && e.message) }; }
    const trifft = (ev) => ev && (ev.path === pfad || ev.to === pfad || (Array.isArray(ev.paths) && ev.paths.includes(pfad)));
    const bis = Date.now() + 10000;
    while (Date.now() < bis && !ereignisse.some(trifft)) await new Promise((r) => setTimeout(r, 100));
    ab();
    return { schreiben, ereignisse: ereignisse.slice(0, 10), getroffen: ereignisse.some(trifft) };
  })()`, true);
  ergebnisse.push(pruefe('d', d.schreiben.ok && d.getroffen,
    `workspace:writeFile ${NOTIZ}: ${d.schreiben.ok ? `ok (etag ${d.schreiben.wert && d.schreiben.wert.etag ? 'ja' : 'nein'})` : `FEHLER ${kuerze(d.schreiben.meldung, 160)}`}; `
    + `workspace:didChange in der Seite: ${d.getroffen ? 'ja' : 'nein'} (${d.ereignisse.length} Ereignisse: ${kuerze(JSON.stringify(d.ereignisse), 200)})`));

  // e) Zuruecklesen
  const e = await wc.executeJavaScript(`window.ipc.invoke('workspace:readFile', { path: ${JSON.stringify(NOTIZ)} })
    .then((r) => ({ ok: true, data: r.data, encoding: r.encoding }), (err) => ({ ok: false, meldung: String(err && err.message) }))`, true);
  ergebnisse.push(pruefe('e', e.ok && e.data === NOTIZ_TEXT,
    `workspace:readFile: ${e.ok ? `${e.data === NOTIZ_TEXT ? 'Inhalt gleich' : 'Inhalt VERSCHIEDEN'} (${e.data.length} Zeichen, ${e.encoding})` : `FEHLER ${kuerze(e.meldung, 160)}`}`));

  // f) Wissensansicht: Liste des Wissensordners (wie die Seitenleiste) und Suche
  const f = await wc.executeJavaScript(`(async () => {
    const aus = {};
    try {
      const liste = await window.ipc.invoke('workspace:readdir', { path: 'knowledge', opts: { recursive: true, includeStats: true } });
      aus.liste = { ok: true, anzahl: liste.length, gefunden: liste.some((x) => x.path === ${JSON.stringify(NOTIZ)}) };
    } catch (err) { aus.liste = { ok: false, meldung: String(err && err.message) }; }
    try {
      const s = await window.ipc.invoke('search:query', { query: 'Lesenacht', limit: 10, types: ['knowledge'] });
      aus.suche = { ok: true, anzahl: s.results.length, gefunden: s.results.some((x) => x.path === ${JSON.stringify(NOTIZ)} || /Testnotiz-Lesenacht/.test(x.path)) };
    } catch (err) { aus.suche = { ok: false, meldung: String(err && err.message) }; }
    return aus;
  })()`, true);
  const listeText = f.liste.ok ? `${f.liste.anzahl} Eintraege, Notiz ${f.liste.gefunden ? 'gefunden' : 'NICHT gefunden'}` : `FEHLER ${kuerze(f.liste.meldung, 120)}`;
  const sucheText = f.suche.ok ? `${f.suche.anzahl} Treffer, Notiz ${f.suche.gefunden ? 'gefunden' : 'nicht gefunden'}` : `FEHLER ${kuerze(f.suche.meldung, 120)}`;
  ergebnisse.push(pruefe('f', Boolean((f.liste.ok && f.liste.gefunden) || (f.suche.ok && f.suche.gefunden)),
    `workspace:readdir knowledge (rekursiv): ${listeText}; search:query „Lesenacht“: ${sucheText}`));

  // g) app://workspace ueber den Proxy, aus der Seite geholt
  const g = await wc.executeJavaScript(`fetch('app://workspace/' + ${JSON.stringify(NOTIZ)}.split('/').map(encodeURIComponent).join('/'))
    .then(async (r) => ({ ok: true, status: r.status, typ: r.headers.get('content-type'), text: await r.text() }),
          (err) => ({ ok: false, meldung: String(err && err.message) }))`, true);
  ergebnisse.push(pruefe('g', g.ok && g.status === 200 && g.text === NOTIZ_TEXT,
    `fetch app://workspace/${NOTIZ}: ${g.ok ? `Status ${g.status}, ${g.typ || 'ohne content-type'}, Inhalt ${g.text === NOTIZ_TEXT ? 'gleich' : 'VERSCHIEDEN'}` : `FEHLER ${kuerze(g.meldung, 160)}`}`));

  // h) Bildschirmfoto (ausserhalb des Repos)
  let hOk = false;
  let hText;
  try {
    const bild = await wc.capturePage();
    if (bild.isEmpty()) {
      hText = 'capturePage lieferte ein leeres Bild';
    } else {
      fs.mkdirSync(path.dirname(BILD), { recursive: true });
      const png = bild.toPNG();
      fs.writeFileSync(BILD, png);
      const groesse = bild.getSize();
      hOk = png.length > 0;
      hText = `${BILD} (${groesse.width}x${groesse.height}, ${Math.round(png.length / 1024)} KB)`;
    }
  } catch (err) {
    hText = `FEHLER ${err && err.message}`;
  }
  ergebnisse.push(pruefe('h', hOk, `Bildschirmfoto ${hText}`));

  // i) Netzsperre: die Google-Fonts-Anfrage des Renderers hat die echte Sperre abgebrochen, nichts ist durchgerutscht
  const gesperrt = stapel.netzSperre ? stapel.netzSperre.gesperrt() : [];
  const fonts = gesperrt.find((x) => x.herkunft === 'https://fonts.googleapis.com');
  ergebnisse.push(pruefe('i', Boolean(fonts) && durchgerutscht.length === 0,
    `Netzsperre: fonts.googleapis.com ${fonts ? `gesperrt (${fonts.anzahl}x)` : 'NICHT gesperrt'}; `
    + `alle gesperrten Herkuenfte: ${gesperrt.length ? gesperrt.map((x) => `${x.herkunft} (${x.anzahl}x)`).join(', ') : 'keine'}; `
    + `durchgerutscht: ${durchgerutscht.length ? [...new Set(durchgerutscht)].join(', ') : 'nichts'}`));

  // j) Pfadschutz: ENOENT aus dem Kern; die Seite sieht keinen absoluten Pfad des Test-Workdirs
  const workdir = path.dirname(path.resolve(TOKEN_DATEI));
  const FEHLT = 'knowledge/gibt-es-nicht-e2e.md';
  let rohMitPfad = null;
  try {
    // Gegenprobe am Kern selbst (Hauptprozess, Token bleibt hier): enthaelt die rohe Meldung das Workdir?
    const roh = await fetch(`${KERN_URL}/rpc/workspace:readFile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ path: FEHLT }),
    });
    const text = await roh.text();
    rohMitPfad = enthaeltPfad(text, workdir);
  } catch {
    rohMitPfad = null;
  }
  const j = await wc.executeJavaScript(`window.ipc.invoke('workspace:readFile', { path: ${JSON.stringify(FEHLT)} })
    .then(() => ({ ok: true }), (err) => ({ ok: false, meldung: String(err && err.message) }))`, true);
  const seiteMitPfad = !j.ok && (enthaeltPfad(j.meldung, workdir) || enthaeltPfad(j.meldung, os.tmpdir()) || enthaeltPfad(j.meldung, os.homedir()));
  ergebnisse.push(pruefe('j', !j.ok && !seiteMitPfad,
    `ENOENT ${FEHLT}: rohe Kern-Meldung mit Workdir-Pfad: ${rohMitPfad === null ? 'unbekannt' : rohMitPfad ? 'ja' : 'nein'}; `
    + `Seite: ${j.ok ? 'KEIN Fehler' : `„${kuerze(seiteMitPfad ? schwaerzePfad(j.meldung, workdir) : j.meldung, 220)}“`}; `
    + `absoluter Pfad sichtbar: ${seiteMitPfad ? 'JA' : 'nein'}`));

  // k) PDF aus dem Workspace im eingebauten PDF-Betrachter; die Netzsperre sperrt dabei nichts Noetiges
  ergebnisse.push(pruefe('k', ...await pruefePdf(wc, stapel, durchgerutscht)));

  // Zusammenfassung: alle Konsolenfehler und Ablehnungen des ganzen Laufs (nach dem Start)
  const spaeter = konsole.filter((k) => k.t > ladeStart + RUHE_MS + 500 && k.level >= 3);
  for (const k of spaeter) zeile(`  Konsolenfehler spaeter [${k.quelle}]: ${kuerze(k.message)}`);
  const alleAbgelehnt = abgelehnteKanaele([...konsole.map((k) => k.message), ...aufrufe.filter((x) => !x.ok).map((x) => x.meldung)]);
  zeile(`  abgelehnte Kanaele im ganzen Lauf: ${alleAbgelehnt.size ? [...alleAbgelehnt].map(([n, a]) => `${n} (${a}x)`).join(', ') : 'keine'}`);
  zeile(`  invoke-Aufrufe gesamt: ${aufrufe.length}, gescheitert: ${aufrufe.filter((x) => !x.ok).length}; `
    + `Kanaele: ${[...new Set(aufrufe.map((x) => x.kanal))].length}`);
  zeile(`  Oeffnen-Versuche (shell-Attrappe): ${oeffnenVersuche.length}; abgefangene Navigationen: ${navigationen.length ? navigationen.join(', ') : 'keine'}`);
  const gut = ergebnisse.filter(Boolean).length;
  zeile(`ERGEBNIS: ${gut}/${ergebnisse.length} ok (Electron ${process.versions.electron})`);
  return gut === ergebnisse.length ? 0 : 1;
}

app.whenReady()
  .then(beweis)
  .then((code) => ende(code))
  .catch((err) => ende(1, `FEHLER: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`));
