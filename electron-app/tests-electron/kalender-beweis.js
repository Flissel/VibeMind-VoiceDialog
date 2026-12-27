/**
 * Ende-zu-Ende-Beweis fuer das Kalenderblatt aus Sales in Rowboats Bereich „Kalender“ (kalender-ansicht.js).
 *
 * Der echte Rowboat-Renderer laeuft ueber den Direkt-Stapel gegen den Wegwerf-Kern des Laufs. Echt sind RowboatManager,
 * KalenderAnsicht, ExternalSpaceManager, die Direkt-Fassade und beiAenderung (Markenwechsel); verdrahtet wie in main.js,
 * das hier nie laeuft. Sales ist eine Attrappe auf 127.0.0.1. Kein Modell-Aufruf, nichts geht ins Netz.
 *
 * Starten ueber den Lauf: node tests-electron/rowboat-direkt-e2e-lauf.js --beweis=kalender --server=… --dist=…
 * Eingaben (Umgebung, vom Lauf gesetzt): ROWBOAT_E2E_URL, ROWBOAT_E2E_TOKEN_DATEI, VIBEMIND_ROWBOAT_RENDERER_DIST,
 *   KALENDER_BEWEIS_PRELOAD   Preload der Einbettung (apps/preload/dist/preload.js des Forks)
 *   KALENDER_BEWEIS_BILDER    Ordner fuer die zwei Aufnahmen
 *
 * Mit Node gestartet, laeuft Electron zweimal nacheinander, je mit eigenem frischem Profil in einem Temp-Ordner:
 *   vergleich  erst ganz ohne Kalender (Schalter aus, der Sales-Reiter wie immer), danach mit Kalender im selben Prozess
 *   kalender   alle anderen Pruefungen; der Kalender ist dort die erste Sales-Seite
 * Das Fenster liegt neben allen Bildschirmen und nimmt keinen Fokus; seine Bilder kommen aus PrintWindow (nur dieses
 * eine Fenster), also so, wie Windows es zusammensetzt. Jede Pruefung druckt eine Zeile; Exit 0 nur, wenn alle gelingen.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const APP = path.join(__dirname, '..');
const LAUFPRUEFUNG = require(path.join(APP, 'rowboat-direkt-laufpruefung'));

const ZEITLIMIT_MS = 180_000;
const TEIL_ARG = '--kalender-beweis-teil=';
const TEILE = ['vergleich', 'kalender'];
const PRUEFUNGEN = 15; // so viele Zeilen muessen kommen; endet ein Teil zu frueh, ist das kein Erfolg
const BILD_KALENDER = 'kalender-in-der-flaeche.png';
const BILD_FEHLER = 'fehlertext.png';

/** Adresse des Wegwerf-Kerns. Nur 127.0.0.1: die Probe gibt ihm das Token und schreibt in seine Einstellungen. */
function kernAdresse() {
  let url = null;
  try { url = new URL(process.env.ROWBOAT_E2E_URL); } catch { /* fehlt oder ist keine Adresse */ }
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('ROWBOAT_E2E_URL zeigt nicht auf einen Kern auf 127.0.0.1');
  return url.href;
}

if (!process.versions.electron) {
  starten().then((code) => process.exit(code), (err) => { process.stdout.write(`FEHLER: ${err.message}\n`); process.exit(1); });
} else {
  imElectron();
}

// ---------- Node: zwei Electron-Laeufe, danach aufraeumen ----------

/** Knappe Umgebung: nur was Windows und Electron brauchen, nichts Eigenes des Aufrufers (keine Schluessel, keine Schalter). */
function knappeUmgebung(extra) {
  const env = {};
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'USERPROFILE',
    'HOME', 'APPDATA', 'LOCALAPPDATA', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG', 'DISPLAY', 'NODE_PATH',
    'ROWBOAT_E2E_URL', 'ROWBOAT_E2E_TOKEN_DATEI', 'VIBEMIND_ROWBOAT_RENDERER_DIST', 'KALENDER_BEWEIS_PRELOAD', 'KALENDER_BEWEIS_BILDER']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return { ...env, ...extra };
}

async function starten() {
  const os = require('node:os');
  const { spawn, execFileSync } = require('node:child_process');
  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: APP, env: process.env });
  if (!wahl.ok) {
    LAUFPRUEFUNG.schreibeAbbruch(wahl.meldung);
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }
  kernAdresse();
  // Alte Aufnahmen weg: Pruefung 12 darf nur die dieses Laufs sehen
  for (const name of [BILD_KALENDER, BILD_FEHLER]) fs.rmSync(path.join(process.env.KALENDER_BEWEIS_BILDER, name), { force: true });
  const beginn = Date.now();
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-kalender-beweis-'));
  let code = 0;
  let zeilen = 0;
  let gut = 0;
  try {
    for (const teil of TEILE) {
      const env = knappeUmgebung({ KALENDER_BEWEIS_BASIS: basis, KALENDER_BEWEIS_BIS: String(beginn + ZEITLIMIT_MS) });
      const kind = spawn(wahl.programm, [__filename, `${TEIL_ARG}${teil}`], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const nebenbei = [];
      let rest = '';
      kind.stdout.on('data', (stueck) => {
        const alle = (rest + stueck).split(/\r?\n/);
        rest = alle.pop();
        for (const z of alle) {
          const pruefung = /^KALENDER \S+ (ok|FEHLER):/.exec(z);
          if (pruefung) { zeilen += 1; if (pruefung[1] === 'ok') gut += 1; }
          if (pruefung || /^(TEIL|FEHLER|ABBRUCH| {2})/.test(z)) process.stdout.write(`${z}\n`);
          else if (z.trim()) nebenbei.push(z);
        }
      });
      kind.stderr.on('data', (stueck) => { for (const z of String(stueck).split(/\r?\n/)) if (z.trim()) nebenbei.push(`[err] ${z}`); });
      // Notbremse, falls Electron sein eigenes Zeitlimit nicht mehr bedient; nur der eigene Prozessbaum, per PID.
      const bremse = setTimeout(() => {
        process.stdout.write('FEHLER: Electron antwortet nicht, wird beendet\n');
        try { execFileSync('taskkill', ['/PID', String(kind.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { kind.kill(); }
      }, beginn + ZEITLIMIT_MS + 10_000 - Date.now());
      // close: erst dann ist auch die Ausgabe ganz da. Haelt ein Kindeskind sie offen, reichen 5 s nach dem Ende.
      const ende = await new Promise((fertig) => {
        kind.on('error', (err) => { process.stdout.write(`FEHLER: Electron nicht gestartet: ${err.message}\n`); fertig(1); });
        kind.on('exit', (c) => { setTimeout(() => fertig(c === null ? 1 : c), 5000).unref(); });
        kind.on('close', (c) => fertig(c === null ? 1 : c));
      });
      clearTimeout(bremse);
      if (ende !== 0) {
        code = ende;
        process.stdout.write(`FEHLER: Teil ${teil} endet mit ${ende}\n`);
        for (const z of nebenbei.slice(-60)) process.stdout.write(`    ${z.slice(0, 300)}\n`);
        break;
      }
    }
  } finally {
    let weg = false;
    for (let i = 0; i < 20 && !weg; i += 1) {
      try { fs.rmSync(basis, { recursive: true, force: true }); } catch { /* Electron haelt evtl. noch Dateien */ }
      weg = !fs.existsSync(basis);
      if (!weg) await new Promise((r) => { setTimeout(r, 250); });
    }
    process.stdout.write(`PROFILE geloescht: ${weg ? 'ja' : 'NEIN'}\n`);
    if (!weg) code = code || 1;
  }
  process.stdout.write(`KALENDER-ERGEBNIS: ${gut}/${PRUEFUNGEN} ok in ${((Date.now() - beginn) / 1000).toFixed(1)} s (Electron ${wahl.version})\n`);
  return code || (gut === PRUEFUNGEN && zeilen === PRUEFUNGEN ? 0 : 1);
}

// ---------- Electron ----------

function imElectron() {
  // Als Erstes: sonst zeigte Electron bei einem Fehler im Hauptprozess ein Fenster und wartete.
  let beiFehler = (text) => { process.stdout.write(`${text}\n`); process.exit(1); };
  for (const art of ['uncaughtException', 'unhandledRejection']) process.on(art, (err) => beiFehler(`FEHLER: ${err && err.stack}`));
  const electron = require('electron');
  const { app, BrowserView, BrowserWindow, nativeImage, protocol, screen, session } = electron;
  const TEIL = (process.argv.find((a) => a.startsWith(TEIL_ARG)) || '').slice(TEIL_ARG.length);
  const BASIS = process.env.KALENDER_BEWEIS_BASIS;
  if (!TEILE.includes(TEIL) || !BASIS || !path.isAbsolute(BASIS)) {
    LAUFPRUEFUNG.schreibeAbbruch('ohne eigenes Profil laeuft hier nichts');
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
  // Zuerst: eigenes, frisches Profil. Keine Single-Instance-Sperre.
  app.setPath('userData', path.join(BASIS, `profil-${TEIL}`));
  {
    const pruefung = LAUFPRUEFUNG.pruefeElectronImKind({ appOrdner: APP, versions: process.versions });
    if (!pruefung.ok) {
      LAUFPRUEFUNG.schreibeAbbruch(pruefung.meldung);
      process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
    }
  }
  app.disableHardwareAcceleration();
  // Das Fenster liegt neben den Bildschirmen; sonst hielte Chromium es fuer verdeckt und zeichnete nicht mehr.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

  const http = require('node:http');
  const { spawn } = require('node:child_process');
  const { APP_SCHEME_PRIVILEGES } = require(path.join(APP, 'rowboat-embed-view'));
  const { RowboatDirektClient } = require(path.join(APP, 'rowboat-direkt-client'));
  const { createRowboatDirektVerbindung } = require(path.join(APP, 'rowboat-direkt-verbindung'));
  const { FERN_DATEI_ENV } = require(path.join(APP, 'rowboat-direkt-konfig'));
  const { RENDERER_DIST_ENV } = require(path.join(APP, 'rowboat-direkt-protokoll'));
  const { MODUS, ROWBOAT_PARTITION, baueRowboatStapel } = require(path.join(APP, 'rowboat-modus'));
  const RowboatManager = require(path.join(APP, 'rowboat-manager'));
  const { ExternalSpaceManager } = require(path.join(APP, 'external-spaces'));
  const { KALENDER_ARG, KalenderAnsicht, kalenderAn } = require(path.join(APP, 'kalender-ansicht'));
  const { beiAenderung, erlaubnis } = require(path.join(APP, 'anmeldung-start'));

  protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);

  const DIST = process.env[RENDERER_DIST_ENV];
  const BILDER = process.env.KALENDER_BEWEIS_BILDER;
  fs.mkdirSync(BILDER, { recursive: true });
  const SALES_PARTITION = 'persist:space-sales';
  const ANMELDUNG = 'erfundene-anmeldung'; // kein echter Zugang
  const RAND = [11, 126, 93]; // Farbe des Rands der Kalender-Attrappe: daran ist sie im Fensterbild zu erkennen
  const KOPFZEILE = [11, 13, 28]; // Farbe der Kopfzeile des Probefensters
  const still = { info() {}, warn() {}, error() {}, log() {}, debug() {} };

  // ---------- Ende ----------

  const aufraeumen = [];
  let beendet = false;
  async function ende(code, grund) {
    if (beendet) return;
    beendet = true;
    if (grund) zeile(grund);
    setTimeout(() => app.exit(code || 1), 8000);
    for (const schritt of aufraeumen.reverse()) {
      try { await schritt(); } catch { /* weiter aufraeumen */ }
    }
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
    app.exit(code);
  }
  function zeile(text) { process.stdout.write(`${text}\n`); }
  setTimeout(() => ende(2, `FEHLER: Zeitlimit ${ZEITLIMIT_MS / 1000} s`), Math.max(1, Number(process.env.KALENDER_BEWEIS_BIS) - Date.now()));
  beiFehler = (text) => { ende(1, text); };
  app.on('window-all-closed', () => { /* beendet wird nur ueber ende() */ });

  // ---------- Hilfen ----------

  const warte = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const js = (wc, code) => wc.executeJavaScript(code, true);
  const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /** Fragt fn, bis etwas Wahres kommt; danach ein Fehler mit dem Namen dessen, was ausblieb. */
  async function warteBis(was, fn, ms = 10_000) {
    const bis = Date.now() + ms;
    for (;;) {
      let wert = null;
      try { wert = await fn(); } catch { /* Seite laedt evtl. gerade neu */ }
      if (wert) return wert;
      if (Date.now() > bis) throw new Error(`blieb aus: ${was}`);
      await warte(40);
    }
  }

  let gescheitert = 0;
  /** Eine Pruefung: fn liefert { ok, text }. Ein Fehler darin ist eine gescheiterte Pruefung, die naechste laeuft trotzdem. */
  async function pruefe(nummer, fn) {
    let ergebnis;
    try { ergebnis = await fn(); } catch (err) { ergebnis = { ok: false, text: String(err && err.message) }; }
    if (!ergebnis.ok) gescheitert += 1;
    zeile(`KALENDER ${nummer} ${ergebnis.ok ? 'ok' : 'FEHLER'}: ${ergebnis.text}`);
  }
  /** Sammelt Teilfragen einer Pruefung; im Text stehen nur die, die nicht stimmen. */
  function fragen() {
    const falsch = [];
    return {
      ist(was, wahr) { if (!wahr) falsch.push(was); return wahr; },
      ergebnis: (text) => ({ ok: falsch.length === 0, text: falsch.length ? `${text}; FALSCH: ${falsch.join(' | ')}` : text }),
    };
  }

  // ---------- Attrappe von Sales ----------

  const KALENDER_JS = `(() => {
    const probe = window.probe = { schrift: null, daten: null, klicks: 0 };
    document.addEventListener('click', () => { probe.klicks += 1; });
    document.fonts.load('16px Probeschrift').then((f) => { probe.schrift = f.length; }, () => { probe.schrift = 0; });
    fetch('/kalender/termine.json').then((r) => r.json()).then((d) => {
      for (const t of d.termine) {
        const a = document.createElement('a');
        a.href = t.kontakt;
        a.className = 'termin';
        a.textContent = t.zeit + ' ' + t.titel;
        document.getElementById('tag-' + t.tag).append(a);
      }
      probe.daten = d.termine.length;
    }, () => { probe.daten = 0; });
  })();`;
  const KALENDER_CSS = `@font-face { font-family: Probeschrift; src: url(/marketing/schrift/probe.woff2) format('woff2'); }
    * { box-sizing: border-box } html, body { margin: 0; height: 100% }
    body { font: 14px Probeschrift, sans-serif; color: #1d2430; border: 3px solid rgb(${RAND}); display: flex; flex-direction: column; overflow: hidden }
    h1 { font-size: 18px; margin: 14px 18px } nav { margin: 0 18px 10px } nav a { color: #3a7bd5; margin-right: 10px } .woche { flex: 1; display: grid; grid-template-columns: repeat(5, 1fr); border-top: 1px solid #dfe3ea }
    .tag { border-right: 1px solid #dfe3ea; padding: 8px } .tag b { display: block; margin-bottom: 8px; color: #5b6474 }
    .termin { display: block; background: #e4f0ff; border-left: 3px solid #3a7bd5; border-radius: 4px; padding: 6px 8px; margin-bottom: 6px; color: inherit; text-decoration: none }`;
  const TERMINE = { termine: [
    { tag: 0, zeit: '09:00', titel: 'Erstgespräch Kontakt Eins', kontakt: '/kontakte/1' },
    { tag: 2, zeit: '14:30', titel: 'Vorführung', kontakt: '/kontakte/1' },
    { tag: 3, zeit: '11:00', titel: 'Rückruf', kontakt: '/kontakte/1' },
  ] };
  // Die Links des Kalenderblatts, gebaut wie dort: encodeURIComponent um die Kennung (hier erfunden)
  const GELISTET = [
    `/termine/${encodeURIComponent('0b7f3c52-6d1e-4a8b-9c40-2f5e8d7a6b19@example.test')}`,
    `/termine/${encodeURIComponent('serie#2026-12-28T09:00:00+01:00@example.test')}`,
    '/freigaben',
  ];
  const NICHT_GELISTET = '/einstellungen';
  const LINKS = [...GELISTET.map((href) => ({ href })), { href: NICHT_GELISTET }, { href: NICHT_GELISTET, ziel: '_blank' }];
  // Schalterstellung -> [Code, Grund] der Ablehnung; andere-marke mit 403 heisst ohne die Kopfzeile „kein Zugang“
  const ABLEHNUNGEN = {
    'andere-marke': [403, 'andere-marke'], 'kein-zugang': [403, 'kein-zugang'],
    'nicht-angemeldet': [401, 'nicht-angemeldet'], 'nicht-pruefbar': [503, 'nicht-pruefbar'],
  };

  /** Attrappe: schreibt jede Anfrage mit. `modus` schaltet /kalender um, `gehalten` sammelt offene Antworten. */
  async function salesAttrappe() {
    const schriften = fs.readdirSync(path.join(DIST, 'assets')).filter((n) => /\.woff2$/.test(n)).sort();
    const schrift = fs.readFileSync(path.join(DIST, 'assets', schriften.find((n) => /^Assistant-Regular/.test(n)) || schriften[0]));
    const s = { modus: 'gut', anfragen: [], gehalten: [], sitzungen: 0, port: 0 };
    const seite = (marke, klasse) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Kalender ${marke}</title>`
      + `<link rel="stylesheet" href="/static/kalender/kalender.css"></head><body class="${klasse}"><h1>Woche 1 · ${marke}</h1><nav>${LINKS.map(({ href, ziel }, i) => `<a id="link-${i}" href="${href}"${ziel ? ` target="${ziel}"` : ''}>Link ${i + 1}</a>`).join(' ')}</nav><div class="woche">`
      + `${['Mo', 'Di', 'Mi', 'Do', 'Fr'].map((t, i) => `<div class="tag" id="tag-${i}"><b>${t}</b></div>`).join('')}</div>`
      + '<script src="/static/kalender/kalender.js"></script></body></html>';
    const reiterSeite = (titel, nr) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${titel}</title></head>`
      + `<body data-nr="${nr}"><h1>${titel}</h1><a href="/">Start</a></body></html>`;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const marke = String(req.headers['x-vibemind-organisation'] || 'ohne');
      const eintrag = { nr: s.anfragen.length, weg: req.url, pfad: url.pathname, methode: req.method, koepfe: { ...req.headers }, marke, t: Date.now() };
      s.anfragen.push(eintrag);
      const antworten = (code, typ, inhalt, koepfe = {}) => {
        if (res.destroyed) return;
        res.writeHead(code, { 'content-type': typ, 'cache-control': 'no-store', ...koepfe });
        res.end(inhalt);
      };
      const html = (code, inhalt, koepfe) => antworten(code, 'text/html; charset=utf-8', inhalt, koepfe);
      if (url.pathname === '/kalender') {
        const klasse = url.searchParams.get('rahmen') === 'ohne' ? 'ohne-rahmen' : '';
        const ablehnung = ABLEHNUNGEN[s.modus];
        if (ablehnung) return html(ablehnung[0], '<!doctype html><title>Hinweis</title><p>Hinweis von Sales</p>', { 'X-VibeMind-Hinweis': '1', 'X-VibeMind-Grund': ablehnung[1] });
        if (s.modus === 'umleitung') return html(303, '', { location: '/login' });
        if (s.modus === 'alt') return html(200, seite(marke, 'volle-seite'));
        if (s.modus === 'halten') return s.gehalten.push(() => html(200, seite(marke, klasse)));
        return html(200, seite(marke, klasse));
      }
      if (url.pathname === '/kalender/termine.json') return antworten(200, 'application/json', JSON.stringify(TERMINE));
      if (url.pathname === '/static/kalender/kalender.js') return antworten(200, 'text/javascript', KALENDER_JS);
      if (url.pathname === '/static/kalender/kalender.css') return antworten(200, 'text/css', KALENDER_CSS);
      if (url.pathname === '/marketing/schrift/probe.woff2') return antworten(200, 'font/woff2', schrift);
      if (url.pathname === '/login') return html(200, reiterSeite('Anmelden', eintrag.nr));
      if (url.pathname === '/kontakte/1') return html(200, reiterSeite('Kontakt Eins', eintrag.nr));
      if (GELISTET.includes(req.url)) return html(200, reiterSeite(`Seite ${GELISTET.indexOf(req.url) + 1}`, eintrag.nr));
      if (url.pathname === '/kontakte') return html(200, reiterSeite('Kontakte', eintrag.nr));
      if (url.pathname === '/kontakte/liste.csv' || url.pathname === '/kalender/liste.csv') {
        return antworten(200, 'text/csv', 'name\nKontakt Eins\n', { 'content-disposition': 'attachment; filename="liste.csv"' });
      }
      if (url.pathname === '/') {
        // Eine neue Sitzung bekommt eine neue Nummer: ein geleertes Cookie faellt so auf.
        // Die Pruefung vor dem Laden kommt aus dem Hauptprozess und behaelt keine Cookies, sie zaehlt nicht.
        const hat = !/Chrome/.test(req.headers['user-agent'] || '') || /(?:^|; )sitzung=/.test(req.headers.cookie || '');
        return html(200, reiterSeite('Sales', eintrag.nr), hat ? {} : { 'set-cookie': `sitzung=s${s.sitzungen += 1}; Path=/; HttpOnly; SameSite=Lax` });
      }
      return html(404, reiterSeite('Nicht gefunden', eintrag.nr));
    });
    const lauschen = (port) => new Promise((ok, nein) => { server.once('error', nein); server.listen(port, '127.0.0.1', ok); });
    await lauschen(0);
    s.port = server.address().port;
    s.url = `http://127.0.0.1:${s.port}`;
    s.aus = () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
    s.an = () => lauschen(s.port);
    s.freigeben = () => { for (const antwort of s.gehalten.splice(0)) antwort(); };
    aufraeumen.push(() => { server.closeAllConnections(); server.close(); });
    return s;
  }

  /** Ein zweiter lokaler Dienst, der nur zaehlt, ob jemand kommt (auch als WebSocket). */
  async function zweiterDienst() {
    const d = { anfragen: [] };
    const server = http.createServer((req, res) => { d.anfragen.push(req.url); res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('ok'); });
    server.on('upgrade', (req, socket) => { d.anfragen.push(req.url); socket.destroy(); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    d.port = server.address().port;
    aufraeumen.push(() => { server.closeAllConnections(); server.close(); });
    return d;
  }

  // ---------- Fensterbild ----------

  /** Bilder des eigenen Fensters aus PrintWindow, ein Hilfsprozess fuer alle. bild(datei) -> nativeImage. */
  function fensterbilder(fenster) {
    const skript = path.join(BASIS, 'fensterbild.ps1');
    fs.writeFileSync(skript, `Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class Fensterbild {
  public struct R { public int L, T, Re, U; }
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  public static void Auf(long nr, string datei) {
    SetProcessDPIAware();
    var h = new IntPtr(nr); R r;
    if (!GetClientRect(h, out r)) throw new Exception("kein Fenster");
    using (var b = new Bitmap(r.Re, r.U, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(b)) {
        var dc = g.GetHdc();
        var ok = PrintWindow(h, dc, 3);
        g.ReleaseHdc(dc);
        if (!ok) throw new Exception("PrintWindow");
      }
      b.Save(datei, ImageFormat.Png);
    }
  }
}
'@
[Console]::Out.WriteLine('bereit')
while ($null -ne ($z = [Console]::In.ReadLine())) {
  $h, $p = $z.Split('|', 2)
  try { [Fensterbild]::Auf([long]$h, $p); [Console]::Out.WriteLine('ok') } catch { [Console]::Out.WriteLine('FEHLER ' + $_.Exception.Message) }
}
`);
    const helfer = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', skript], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    aufraeumen.push(() => { helfer.stdin.end(); helfer.kill(); });
    let letzterFehler = '';
    helfer.stderr.on('data', (d) => { letzterFehler = String(d).slice(0, 200); });
    const warten = [];
    const da = [];
    let rest = '';
    helfer.stdout.on('data', (d) => {
      const alle = (rest + d).split(/\r?\n/);
      rest = alle.pop();
      for (const z of alle) { const w = warten.shift(); if (w) w(z); else da.push(z); }
    });
    const antwort = () => (da.length ? Promise.resolve(da.shift()) : new Promise((ok) => { warten.push(ok); }));
    const bereit = antwort();
    const griff = fenster.getNativeWindowHandle();
    const nummer = griff.length === 8 ? griff.readBigInt64LE() : BigInt(griff.readInt32LE());
    let n = 0;
    let vorher = bereit;
    return (ziel = path.join(BASIS, `bild-${n += 1}.png`)) => {
      vorher = vorher.then(async () => {
        helfer.stdin.write(`${nummer}|${ziel}\n`);
        const z = await Promise.race([antwort(), warte(8000).then(() => `keine Antwort ${letzterFehler}`)]);
        if (z !== 'ok') throw new Error(`Fensterbild: ${z}`);
        return nativeImage.createFromPath(ziel);
      });
      return vorher;
    };
  }

  /**
   * Zeigt das Bild ueberhaupt das Probefenster? Ein leeres oder schwarzes zeigt auch keinen Kalender, sagt aber nichts:
   * links oben muss die Kopfzeile der Probe sein.
   */
  function lesbar(bild) {
    const { width, height } = bild.getSize();
    const roh = bild.toBitmap(); // BGRA
    if (bild.isEmpty() || !width || !height || roh.length !== width * height * 4) return false;
    const kopf = (Math.floor(height / 200) * width + Math.floor(width / 200)) * 4;
    return KOPFZEILE.every((wert, i) => roh[kopf + 2 - i] === wert);
  }

  /** Kasten um alle Bildpunkte mit der Randfarbe des Kalenders, in Bildpunkten des Fensters (ohne Skalierung); null = keiner. Wirft bei einem unlesbaren Bild. */
  function kalenderImBild(bild, breite) {
    const { width, height } = bild.getSize();
    const roh = bild.toBitmap(); // BGRA
    if (!lesbar(bild)) throw new Error(`Fensterbild nicht lesbar (${width}x${height})`);
    let [l, o, r, u] = [Infinity, Infinity, -1, -1];
    for (let i = 0; i < roh.length; i += 4) {
      if (roh[i] !== RAND[2] || roh[i + 1] !== RAND[1] || roh[i + 2] !== RAND[0]) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      l = Math.min(l, x); r = Math.max(r, x); o = Math.min(o, y); u = Math.max(u, y);
    }
    if (r < 0) return null;
    const s = width / breite;
    return { x: l / s, y: o / s, width: (r + 1 - l) / s, height: (u + 1 - o) / s };
  }

  /**
   * Fragt das Fensterbild, bis passt(Kasten) gilt, hoechstens 2 s: Windows zeigt eine Aenderung ein paar Bilder spaeter.
   * Gibt den letzten Kasten zurueck, auch wenn er nicht passt. Ein unlesbares Bild (gleich nach einer neuen Fenstergroesse
   * ist es kurz noch nicht gezeichnet) passt nie; ist auch das letzte unlesbar, ist das ein Fehler.
   */
  async function kastenImBild(p, passt, ziel) {
    const bis = Date.now() + 2000;
    for (;;) {
      const bild = await p.bild(ziel);
      const vorbei = Date.now() > bis;
      if (lesbar(bild) || vorbei) {
        const kasten = kalenderImBild(bild, p.fenster.getContentBounds().width); // wirft bei einem unlesbaren
        if (passt(kasten) || vorbei) return kasten;
      }
      await warte(60);
    }
  }
  const keiner = (kasten) => kasten === null;

  // ---------- App im Kleinen: Verdrahtung wie in main.js ----------

  function ladeWs() {
    const orte = [APP, ...String(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
    return require(require.resolve('ws', { paths: orte }));
  }

  async function aufbauen(sales) {
    const fernDatei = path.join(BASIS, `rowboat-fern-${TEIL}.json`);
    fs.writeFileSync(fernDatei, JSON.stringify({ url: kernAdresse(), token: fs.readFileSync(process.env.ROWBOAT_E2E_TOKEN_DATEI, 'utf8').trim() }),
      { encoding: 'utf8', mode: 0o600 });
    aufraeumen.push(() => fs.rmSync(fernDatei, { force: true }));
    process.env[FERN_DATEI_ENV] = fernDatei; // die Fassade liest nur diese Umgebung; der Prozess hat eine knappe eigene

    const env = { SALES_ANMELDUNG: 'an', ROWBOAT_KALENDER: 'an', SALES_UI_URL: `${sales.url}/`, SALES_UI_PATHS: '/kalender,/kontakte,/freigaben,/termine' };
    const p = { env, sales, ereignisse: [], staende: [], angehaengt: [], geoeffnet: [], protokoll: [], spruenge: [] };

    // Neben allen Bildschirmen, ohne Fokus und ohne Eintrag in der Taskleiste
    const links = Math.min(...screen.getAllDisplays().map((d) => d.bounds.x));
    const oben = Math.min(...screen.getAllDisplays().map((d) => d.bounds.y));
    const fenster = new BrowserWindow({
      show: false, x: links - 1700, y: oben, width: 1400, height: 900, frame: false, skipTaskbar: true, backgroundColor: '#050510',
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    p.fenster = fenster;
    await fenster.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>Probe</title><body style="margin:0;background:rgb(${KOPFZEILE});color:#c4c8dc;font:13px sans-serif">`
      + '<div style="height:32px;line-height:32px;padding:0 14px">VibeMind (Probe)</div><div style="height:42px;line-height:42px;padding:0 14px;border-bottom:1px solid #2a2f4a">Rowboat &nbsp; Sales</div>')}`);
    fenster.showInactive();
    p.bild = fensterbilder(fenster);
    // Nur mitgeschrieben: welche Ansicht wann ans Fenster kommt und welche Seite sie da zeigt
    const anhaengen = fenster.addBrowserView.bind(fenster);
    fenster.addBrowserView = (view) => {
      const bekannt = view === p.rowboat.rowboatView || (p.externe.views.get('sales') || {}).view === view;
      if (!bekannt) p.angehaengt.push({ titel: view.webContents.getTitle(), t: Date.now() });
      anhaengen(view);
    };

    const shell = { openExternal: async (url) => { p.geoeffnet.push(String(url)); }, openPath: async () => '', showItemInFolder() {} };
    class Fassade extends RowboatDirektClient {
      constructor(o) { super({ ...o, erzeugeVerbindung: (v) => createRowboatDirektVerbindung({ ...v, WebSocket: ladeWs() }) }); }
    }
    const stapel = baueRowboatStapel({ modus: MODUS.DIREKT }, {
      session: session.fromPartition(ROWBOAT_PARTITION), logger: still, electron: { app, shell }, RowboatDirektClient: Fassade,
      organisation: () => p.sitzung.bild.organisation.slug,
    });
    p.stapel = stapel;
    aufraeumen.push(() => stapel.stop());
    await warteBis('Verbindung zum Wegwerf-Kern', () => stapel.client.connected, 20_000);
    await stapel.client.invoke('onboarding:markComplete', null);

    // Die Anmeldung als Attrappe; der Markenwechsel laeuft durch das echte beiAenderung
    const bereiche = ['sales', 'roarboot'];
    p.sitzung = {
      bild: { stufe: 'angemeldet', bereiche, organisation: { slug: 'markea', name: 'Marke A' } },
      zustand() { return this.bild; },
      beobachten(rueckruf) { this.rueckruf = rueckruf; return () => {}; },
      wechseln(slug) { this.bild = { ...this.bild, organisation: { slug, name: slug } }; this.rueckruf(this.bild); },
    };
    const grenze = erlaubnis();
    grenze.setzen(bereiche);
    const marke = () => p.sitzung.bild.organisation.slug;
    p.externe = new ExternalSpaceManager(fenster, { BrowserView, shell, env, logger: still, overlayDeps: { logger: still }, erlaubt: () => grenze.liste(), bearer: () => ANMELDUNG, marke });
    beiAenderung({ sitzung: p.sitzung, app: { relaunch() {}, exit() {}, quit() {} }, erlaubnis: grenze, hauptfenster: () => fenster, externe: () => p.externe, rowboat: () => p.rowboat, env, alle: () => bereiche });

    p.zeigeSales = () => { if (p.rowboat.getIsVisible()) p.rowboat.hide(); return p.externe.show('sales'); };
    p.zeigeRowboat = () => { p.externe.hideAll(); p.rowboat.show(); };
    /** bringExternalSpaceToFront aus main.js; den Space wechselt hier zeigeSales. */
    const nachVorn = (id, pfad, { kalender = false } = {}) => {
      if (!p.externe.has(id)) return false;
      const da = kalender ? p.externe.goTo(id, pfad, { kalender: true }) : p.externe.goTo(id, pfad, { query: true });
      if (!da || id !== 'sales') return false;
      p.zeigeSales();
      return true;
    };
    p.rowboatBauen = () => {
      const an = kalenderAn(env, { anmeldung: true });
      // Zwischen die Ereignisse der Ansicht und ihre Meldungen gehaengt, nur zum Mitschreiben
      class Mitschreiber extends BrowserView {
        constructor(o) {
          super(o);
          this.webContents.on('will-navigate', (_e, url) => { p.spruenge.push(url); });
          this.webContents.on('did-navigate', (_e, url, code) => { p.ereignisse.push({ art: `did-navigate ${new URL(url).pathname} ${code}`, t: Date.now() }); });
        }
      }
      const ansicht = an ? new KalenderAnsicht({ BrowserView: Mitschreiber, logger: { warn: (m) => p.protokoll.push(String(m)) } }) : null;
      if (ansicht) {
        const oeffnen = ansicht.oeffnen.bind(ansicht);
        ansicht.oeffnen = (o) => oeffnen({ ...o, melden: (stand) => { p.staende.push(stand); p.ereignisse.push({ art: stand, t: Date.now() }); o.melden(stand); } });
      }
      p.ansicht = ansicht;
      p.rowboat = new RowboatManager(fenster, {
        BrowserView, shell, dialog: { showMessageBox: async () => ({ response: 1 }) },
        client: stapel.client,
        spaceLink: { finden: (url) => p.externe.reiterFuerLink(url), oeffnen: (id, pfad) => nachVorn(id, pfad) },
        ...(an ? { kalender: {
          ansicht, zugang: () => p.externe.zweiteAnsicht('sales'), reiter: async () => nachVorn('sales', '/kalender') || p.zeigeSales(),
          link: { finden: (url) => p.externe.reiterFuerKalender(url), oeffnen: (id, pfad) => nachVorn(id, pfad, { kalender: true }) },
        } } : {}),
        direkt: { wissensHtml: stapel.wissensHtml, neuVerbinden: () => stapel.neuVerbinden() },
      });
    };

    // Erst der Kalender, dann das Fenster: Electron 33 stuerzt ab, wenn das Programm endet, waehrend er gerade entlaedt.
    aufraeumen.push(async () => { p.rowboat.destroy(); await warteBis('Kalender entladen', () => p.session.listenerCount('will-download') === 1, 6000); await warte(100); });

    p.rb = () => p.rowboat.rowboatView.webContents;
    p.reiter = () => p.externe.views.get('sales').view.webContents;
    /** Die zweite Ansicht am Fenster, wenn dort neben Rowboat eine liegt. */
    p.zweite = () => fenster.getBrowserViews().find((v) => v !== p.rowboat.rowboatView) || null;
    p.satz = () => js(p.rb(), `(() => { const f = document.querySelector('[data-testid="kalender-flaeche"]'); const s = f && f.querySelector('[role="status"]');
      return f ? { text: s ? s.textContent.trim() : null } : null; })()`).then((r) => (r ? r.text : undefined));
    p.kalenderDa = (was = 'Kalender liegt in der Flaeche') => warteBis(was, async () => p.zweite() && p.ansicht.bereit() && (await p.satz()) === null
      && (await js(p.zweite().webContents, 'Boolean(window.probe && window.probe.schrift !== null && window.probe.daten !== null)')) && p.zweite().webContents);
    p.kalenderWeg = (was) => warteBis(was, () => !p.zweite());
    p.rowboatBereit = () => warteBis('Rowboats Oberflaeche', () => js(p.rb(), 'Boolean(document.querySelector(\'[data-tour-id="nav-home"]\'))'), 30_000);
    p.session = session.fromPartition(SALES_PARTITION);
    // Zuerst angemeldet: jeder Download bekommt einen Platz, nie einen Dialog. Ob er ankommt, entscheidet sich danach.
    p.downloads = [];
    p.session.on('will-download', (_event, item, wc) => {
      const d = { wc: wc ? wc.id : null, name: item.getFilename(), stand: 'offen', datei: path.join(BASIS, `download-${TEIL}-${p.downloads.length}`) };
      item.setSavePath(d.datei);
      item.once('done', (_e, stand) => { d.stand = stand; });
      p.downloads.push(d);
    });
    return p;
  }

  /** Echter Mausklick (Eingabe-Ereignisse) auf die Mitte des Elements, das der Ausdruck liefert. */
  async function klick(wc, ausdruck, was) {
    const ziel = await warteBis(was, () => js(wc, `(() => { const el = ${ausdruck}; if (!el) return null; const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2; const oben = document.elementFromPoint(x, y);
      return oben && (el === oben || el.contains(oben)) ? { x, y } : null; })()`));
    const zoom = wc.getZoomFactor();
    const ort = { x: Math.round(ziel.x * zoom), y: Math.round(ziel.y * zoom) };
    wc.sendInputEvent({ type: 'mouseMove', ...ort });
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...ort, button: 'left', clickCount: 1 });
    return ort;
  }
  const NAV = (id) => `document.querySelector('[data-tour-id="nav-${id}"]')`;
  const taste = (wc, key, extra = '') => js(wc, `(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true${extra} })), true`);

  // ---------- Messungen am Sales-Reiter (Pruefung 9) ----------

  const RECHTE = ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read', 'midi', 'persistent-storage'];
  const rechteFragen = (wc) => js(wc, `(async () => { const aus = {};
    for (const name of ${JSON.stringify(RECHTE)}) aus[name] = await navigator.permissions.query({ name }).then((r) => r.state, (e) => e.name);
    aus.anfrage = await Notification.requestPermission();
    return aus; })()`);

  async function herunterladen(p, wc, href) {
    const vorher = p.downloads.length;
    await js(wc, `(() => { const a = document.createElement('a'); a.href = ${href}; a.download = 'liste.csv'; document.body.append(a); a.click(); a.remove(); return true; })()`);
    try { await warteBis('Download', () => p.downloads.length > vorher && p.downloads[vorher].stand !== 'offen', 1500); } catch { /* keiner */ }
    const d = p.downloads[vorher];
    // eigen: der Eintrag gehoert zu dieser Ansicht. `offen` und `keiner` heissen nur, dass die Zeit um war.
    return d ? { stand: d.stand, eigen: d.wc === wc.id, inhalt: fs.existsSync(d.datei) ? fs.readFileSync(d.datei, 'utf8') : null } : { stand: 'keiner', eigen: false, inhalt: null };
  }

  /** Alles, was am Reiter gleich bleiben muss; der Port der Attrappe faellt heraus, er ist je Lauf anders. */
  async function reiterMessen(p) {
    const { sales } = p;
    p.zeigeSales();
    const ab = sales.anfragen.length;
    p.externe.home('sales');
    const anfrage = await warteBis('Startseite im Sales-Reiter', () => sales.anfragen.find((a) => a.nr >= ab && a.pfad === '/' && /Chrome/.test(a.koepfe['user-agent'] || '')));
    await warteBis('Startseite fertig', () => js(p.reiter(), `document.readyState === 'complete' && document.body.dataset.nr === '${anfrage.nr}'`));
    const wc = p.reiter();
    const speicher = await js(wc, 'JSON.stringify(Object.entries(localStorage).sort())');
    const cookies = (await p.session.cookies.get({})).map(({ name, value, path: weg, httpOnly, sameSite, session: fluechtig }) => ({ name, value, weg, httpOnly, sameSite, fluechtig }));
    const messung = {
      cookies, speicher, koepfe: anfrage.koepfe, rechte: await rechteFragen(wc), download: await herunterladen(p, wc, '\'/kontakte/liste.csv\''),
      downloadKoepfe: sales.anfragen.findLast((a) => a.pfad === '/kontakte/liste.csv').koepfe,
      proxy: await p.session.resolveProxy('http://example.test/'), hoererDownload: p.session.listenerCount('will-download'),
    };
    return JSON.parse(JSON.stringify(messung).split(String(sales.port)).join('PORT'));
  }
  const unterschiede = (a, b) => Object.keys({ ...a, ...b }).filter((k) => !gleich(a[k], b[k]));
  /** Erster Besuch: Cookie und ein eigener Merker im localStorage sind danach da. */
  async function reiterVorbereiten(p) {
    await reiterMessen(p);
    await js(p.reiter(), "localStorage.setItem('merker', 'aus der Probe'), true");
  }
  const messungOk = (m) => m.cookies.length === 1 && m.cookies[0].value === 's1' && m.speicher.includes('merker')
    && m.koepfe.authorization === `Bearer ${ANMELDUNG}` && m.koepfe['x-vibemind-organisation'] === 'markea' && /sitzung=s1/.test(m.koepfe.cookie || '')
    && m.rechte.geolocation === 'granted' && m.rechte.anfrage === 'granted' && m.download.stand === 'completed' && /Kontakt Eins/.test(m.download.inhalt || '')
    && m.proxy === 'DIRECT' && m.hoererDownload === 1;

  // ---------- Lauf „vergleich“ ----------

  const VERGLEICH = path.join(BASIS, 'vergleich.json');

  async function laufVergleich(p) {
    delete p.env.ROWBOAT_KALENDER;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    await pruefe('11a', async () => {
      const f = fragen();
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindKalender');
      const eintrag = await js(p.rb(), `Boolean(${NAV('kalender')}) || [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Kalender')`);
      p.stapel.client.emit('push', 'app:openUrl', { url: 'rowboat://open?type=kalender' });
      await warte(500);
      f.ist('Schalter in Rowboat aus', schalter === false);
      f.ist('kein Eintrag „Kalender“', eintrag === false);
      f.ist('der Link rowboat://open?type=kalender fuehrt nirgends hin', (await p.satz()) === undefined && !p.zweite());
      f.ist('nichts bei Sales angefragt', p.sales.anfragen.length === 0);
      return f.ergebnis(`ohne ROWBOAT_KALENDER: vibemindKalender ${schalter}, Eintrag ${eintrag ? 'da' : 'nicht da'}, Link ohne Wirkung`);
    });
    let ohne;
    await pruefe('9a', async () => {
      const f = fragen();
      await reiterVorbereiten(p);
      ohne = await reiterMessen(p);
      const nochmal = await reiterMessen(p);
      fs.writeFileSync(VERGLEICH, JSON.stringify(ohne));
      f.ist('Messung vollstaendig', messungOk(ohne));
      f.ist(`zweimal dasselbe (anders: ${unterschiede(ohne, nochmal)})`, gleich(ohne, nochmal));
      return f.ergebnis(`Sales-Reiter ganz ohne Kalender gemessen: Cookie ${ohne.cookies.map((c) => c.value)}, ${Object.keys(ohne.koepfe).length} Kopfzeilen, `
        + `Rechte ${[...new Set(Object.values(ohne.rechte))]}, Download ${ohne.download.stand}`);
    });
    await pruefe('9b', async () => {
      const f = fragen();
      p.rowboat.destroy();
      p.env.ROWBOAT_KALENDER = 'an';
      p.rowboatBauen();
      p.zeigeRowboat();
      await p.rowboatBereit();
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      const kalender = await p.kalenderDa();
      f.ist('Kalender liegt da, waehrend es den Reiter gibt', p.session.listenerCount('will-download') === 2);
      await klick(p.rb(), NAV('home'), 'Eintrag Todo');
      await warteBis('Kalender geschlossen', () => kalender.isDestroyed());
      const danach = await reiterMessen(p);
      f.ist(`vor und nach dem Kalender gleich (anders: ${unterschiede(ohne, danach)})`, gleich(ohne, danach));
      return f.ergebnis('derselbe Reiter, danach Kalender geoeffnet und geschlossen: Cookies, localStorage, Kopfzeilen, Rechte, Download, Proxy, Hoerer wie davor');
    });
  }

  // ---------- Lauf „kalender“ ----------

  async function laufKalender(p) {
    const { sales } = p;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    const kopfFalsch = (a, marke) => a.koepfe.authorization !== `Bearer ${ANMELDUNG}` || a.marke !== marke;

    await pruefe('1', async () => {
      const f = fragen();
      f.ist('vorher keine Anfrage an Sales', sales.anfragen.length === 0);
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      await p.kalenderDa();
      const erste = sales.anfragen[0];
      f.ist(`erste Anfrage ist das Kalenderblatt (${erste.weg})`, erste.weg === '/kalender?rahmen=ohne');
      f.ist('sie traegt Anmeldung und Marke', !kopfFalsch(erste, 'markea'));
      f.ist('alle weiteren auch', !sales.anfragen.some((a) => kopfFalsch(a, 'markea')));
      f.ist('nur eine Ansicht des Kalenders angehaengt', p.angehaengt.length === 1);
      return f.ergebnis(`Klick auf „Kalender“: erste Sales-Seite ${erste.weg} mit Anmeldung und Marke, ${sales.anfragen.length} Anfragen (${[...new Set(sales.anfragen.map((a) => a.pfad))].join(', ')})`);
    });

    await pruefe('2', async () => {
      const f = fragen();
      const wc = p.rb();
      const groesse = p.fenster.getSize();
      let grund = null;
      const faelle = [];
      const kanten = (r) => [r.x, r.y, r.x + r.width, r.y + r.height];
      /** Soll aus der Seite (unabhaengig von Rowboats Meldung), Ist aus der Ansicht, dem Fensterbild und der Kalenderseite. */
      const messen = async (name) => {
        await p.kalenderDa(`Kalender bei ${name}`);
        const soll = async () => {
          const m = await js(wc, `(() => { const k = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, o: r.top, r: r.right, u: r.bottom, w: r.width, h: r.height } : null; };
            return { f: k('[data-testid="kalender-flaeche"]'), chat: k('[data-chat-sidebar-root]'), dock: k('[data-assistant-dock]') }; })()`);
          const z = wc.getZoomFactor();
          const rechts = m.chat && m.chat.w > 0 ? Math.min(m.f.r, m.chat.l) : m.f.r;
          const unten = m.dock && m.dock.h > 0 ? Math.min(m.f.u, m.dock.o) : m.f.u;
          const versatz = p.rowboat.rowboatView.getBounds();
          return [versatz.x + m.f.l * z, versatz.y + m.f.o * z, versatz.x + rechts * z, versatz.y + unten * z];
        };
        const daneben = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
        let ist; let ziel; let ruhig = 0;
        const bis = Date.now() + 4000;
        while (Date.now() < bis && ruhig < 6) { // Uebergaenge der Seite abwarten: sechsmal nacheinander unveraendert
          const vorher = [ist, ziel];
          ziel = await soll();
          ist = kanten(p.zweite().getBounds());
          ruhig = gleich(vorher, [ist, ziel]) && daneben(ist, ziel) <= 1 ? ruhig + 1 : 0;
          await warte(50);
        }
        const kasten = await kastenImBild(p, (k) => k && daneben(kanten(k), ziel) <= 1);
        const innen = await js(p.zweite().webContents, '[innerWidth, innerHeight]');
        const b = p.zweite().getBounds();
        f.ist(`${name}: Ansicht ${ist} statt ${ziel.map((x) => x.toFixed(1))}`, daneben(ist, ziel) <= 1);
        f.ist(`${name}: im Fensterbild ${kasten ? kanten(kasten) : 'nicht zu sehen'}`, kasten && daneben(kanten(kasten), ziel) <= 1);
        f.ist(`${name}: Seite ist ${innen} gross`, Math.abs(innen[0] - b.width) <= 1 && Math.abs(innen[1] - b.height) <= 1);
        if (!grund) grund = ist;
        else f.ist(`${name} aendert die Lage`, daneben(ist, grund) > 5);
        faelle.push(`${name} ${b.width}x${b.height}+${b.x}+${b.y}`);
        return ist;
      };
      await messen('Anfang');
      wc.setZoomFactor(1.25);
      await messen('Zoom 1,25');
      wc.setZoomFactor(1);
      p.fenster.setSize(1180, 760);
      await messen('Fenster 1180x760');
      p.fenster.setSize(...groesse);
      await klick(wc, 'document.querySelector(\'button[aria-label="Collapse sidebar"]\')', 'Knopf zum Einklappen');
      await warteBis('Seitenleiste eingeklappt', () => js(wc, 'Boolean(document.querySelector(\'button[aria-label="Expand sidebar"]\'))'));
      await messen('Seitenleiste eingeklappt');
      await klick(wc, 'document.querySelector(\'button[aria-label="Expand sidebar"]\')', 'Knopf zum Ausklappen');
      await klick(wc, 'document.querySelector(\'button[aria-label="Open chat sidebar"]\')', 'Knopf fuer den Chat');
      await warteBis('Chat offen', () => js(wc, '!document.querySelector(\'button[aria-label="Open chat sidebar"]\') && Boolean(document.querySelector(\'button[aria-label="Chat history"]\'))'));
      await messen('Chat offen');
      await taste(wc, 'l', ', ctrlKey: true');
      await warteBis('Chat zu', () => js(wc, 'Boolean(document.querySelector(\'button[aria-label="Open chat sidebar"]\'))'));
      await warteBis('Lage wieder wie am Anfang', () => gleich(kanten(p.zweite().getBounds()), grund), 4000);
      return f.ergebnis(`auf 1 Bildpunkt, in der Ansicht und im Fensterbild: ${faelle.join(', ')}`);
    });

    await pruefe('3', async () => {
      const f = fragen();
      const wc = p.rb();
      const kalender = (await p.kalenderDa()).id;
      const auf = (slot) => `[...document.querySelectorAll('[data-slot="${slot}"][data-state="open"]')].some((e) => e.getBoundingClientRect().width > 0)`;
      /** Ueberdeckung oeffnen, Kalender ab (aber nicht geschlossen), schliessen, derselbe Kalender wieder da. */
      const drueber = async (name, slot, oeffnen) => {
        await oeffnen();
        await warteBis(`${name} offen`, () => js(wc, auf(slot)));
        await p.kalenderWeg(`${name}: Kalender abgenommen`);
        f.ist(`${name}: Kalender noch im Bild`, keiner(await kastenImBild(p, keiner)));
        f.ist(`${name}: Kalender bleibt offen`, p.ansicht.offen() && p.ansicht.bereit());
        await taste(wc, 'Escape');
        await warteBis(`${name} zu`, async () => !(await js(wc, auf(slot))));
        f.ist(`${name}: danach dieselbe Ansicht`, (await p.kalenderDa(`${name}: Kalender wieder da`)).id === kalender);
      };
      await drueber('Befehlsleiste', 'dialog-content', () => klick(wc, 'document.querySelector(\'button[aria-label="Search"]\')', 'Knopf Search'));
      await drueber('Dialog', 'dialog-content', async () => {
        await klick(wc, 'document.querySelector(\'button[aria-label$="account and settings"]\')', 'Kontoknopf');
        await klick(wc, "[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.trim().startsWith('Settings'))", 'Eintrag Settings');
      });
      await klick(wc, 'document.querySelector(\'button[aria-label="Collapse sidebar"]\')', 'Knopf zum Einklappen');
      await drueber('Menue', 'dropdown-menu-content', () => klick(wc, 'document.querySelector(\'button[aria-label$="account and settings"]\')', 'Kontoknopf im Dock'));
      await klick(wc, 'document.querySelector(\'button[aria-label="Expand sidebar"]\')', 'Knopf zum Ausklappen');
      await warteBis('Seitenleiste wieder da', () => js(wc, `Boolean(${NAV('home')})`));
      await warte(400); // Uebergang der Seitenleiste
      // Ein echter Klick trifft die oberste Ansicht: kein Eintrag der Seitenleiste darf unter dem Kalender liegen.
      const b = p.zweite().getBounds();
      const o = p.rowboat.rowboatView.getBounds();
      const mitten = await js(wc, "[...document.querySelectorAll('[data-tour-id^=nav-]')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top + r.height / 2]; })");
      f.ist('Seitenleiste liegt frei', mitten.length > 4 && mitten.every(([l, r]) => l >= 0 && r + o.x <= b.x));
      await klick(wc, NAV('home'), 'Eintrag Todo');
      await p.kalenderWeg('Kalender weg nach Klick auf Todo');
      await warteBis('Kalender geschlossen', () => !p.ansicht.offen());
      await klick(wc, NAV('kalender'), 'Eintrag Kalender');
      await p.kalenderDa('Kalender nach erneutem Klick');
      return f.ergebnis(`Befehlsleiste, Einstellungen und Konto-Menue nehmen ihn ab, danach liegt dieselbe Ansicht wieder da; Seitenleiste (${mitten.length} Eintraege) frei und klickbar`);
    });

    const zweit = await zweiterDienst();
    await pruefe('4', async () => {
      const f = fragen();
      // Dieselben Versuche in beiden Ansichten; im Reiter kommen sie an, sonst bewiese das Ausbleiben im Kalender nichts.
      const versuche = (wc) => js(wc, `(async () => {
        const f = (u, o) => fetch(u, o).then(() => 'da', () => 'abgelehnt');
        const aus = { eigen: await f('/kontakte'), fremd: await f('http://127.0.0.1:${zweit.port}/fremd', { mode: 'no-cors' }) };
        aus.beacon = navigator.sendBeacon('/kontakte', 'x');
        aus.ws = await new Promise((r) => { const w = new WebSocket('ws://127.0.0.1:${zweit.port}/ws'); w.onclose = w.onerror = () => r('zu'); });
        const rahmen = document.createElement('iframe'); rahmen.src = '/kontakte'; document.body.append(rahmen);
        const bild = new Image(); bild.src = 'http://127.0.0.1:${zweit.port}/bild'; document.body.append(bild);
        await new Promise((r) => setTimeout(r, 400)); rahmen.remove(); bild.remove();
        return aus; })()`);
      const wc = await p.kalenderDa();
      const probe = await js(wc, 'window.probe');
      f.ist(`Schrift, Skript und Daten geladen (${JSON.stringify(probe)})`, probe.schrift === 1 && probe.daten === TERMINE.termine.length);
      f.ist('die Seite benutzt die Schrift', await js(wc, "document.fonts.check('16px Probeschrift')"));
      let ab = sales.anfragen.length;
      const kalender = await versuche(wc);
      const amKalender = [sales.anfragen.length - ab, zweit.anfragen.length];
      f.ist(`aus dem Kalender kam etwas an: Sales ${amKalender[0]}, zweiter Dienst ${amKalender[1]}`, amKalender[0] === 0 && amKalender[1] === 0);
      f.ist('fetch im Kalender abgelehnt', kalender.eigen === 'abgelehnt' && kalender.fremd === 'abgelehnt');
      p.zeigeSales();
      await warteBis('Sales-Reiter', () => js(p.reiter(), "document.title === 'Sales' && document.readyState === 'complete'"));
      ab = sales.anfragen.length;
      await versuche(p.reiter());
      const amReiter = [sales.anfragen.slice(ab).filter((a) => a.pfad === '/kontakte').length, [...new Set(zweit.anfragen)].sort()];
      f.ist(`Gegenprobe im Reiter: ${JSON.stringify(amReiter)}`, amReiter[0] === 3 && gleich(amReiter[1], ['/bild', '/fremd', '/ws']));
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach dem Reiter');
      return f.ergebnis('Schrift, Skript und Daten geladen; fetch, sendBeacon und Unterrahmen auf /kontakte sowie fetch, WebSocket und Bild an einen zweiten Port kamen aus dem Kalender nicht an, dieselben aus dem Reiter alle');
    });

    await pruefe('5', async () => {
      const f = fragen();
      const wc = await p.kalenderDa();
      await klick(wc, "document.querySelector('.termin')", 'Kontakt im Kalender');
      await warteBis('Reiter auf /kontakte/1', () => js(p.reiter(), "location.pathname === '/kontakte/1' && document.title === 'Kontakt Eins'"));
      await warteBis('Kalender geschlossen', () => wc.isDestroyed());
      const amFenster = p.fenster.getBrowserViews();
      f.ist('nur der Sales-Reiter am Fenster', amFenster.length === 1 && amFenster[0].webContents === p.reiter());
      f.ist('Kalender zu', !p.ansicht.offen());
      f.ist('nichts ging in den Browser', p.geoeffnet.length === 0);
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach der Rueckkehr');
      await klick(p.rb(), "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'In Sales öffnen')", 'Knopf In Sales oeffnen');
      await warteBis('Reiter auf /kalender', () => js(p.reiter(), "location.pathname === '/kalender'"));
      f.ist('dort die volle Seite', await js(p.reiter(), "location.search === '' && !document.body.classList.contains('ohne-rahmen')"));
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach „In Sales öffnen“');
      // Gelistete Seiten: der Reiter oeffnet genau diese Adresse, auch mit kodierten Zeichen
      for (const [i, href] of GELISTET.entries()) {
        const da = await p.kalenderDa(`Kalender vor ${href}`);
        const ab = sales.anfragen.length;
        p.spruenge.length = 0;
        await klick(da, `document.getElementById('link-${i}')`, `Link ${href}`);
        await warteBis(`Reiter auf ${href}`, () => js(p.reiter(), `location.href === '${sales.url}${href}' && document.title === 'Seite ${i + 1}'`));
        await warteBis('Kalender geschlossen', () => da.isDestroyed());
        f.ist(`${href}: Chromium meldet ${p.spruenge}`, gleich(p.spruenge, [`${sales.url}${href}`]));
        f.ist(`${href}: genau einmal und mit Anmeldung geholt`, gleich(sales.anfragen.slice(ab).filter((a) => a.weg === href).map((a) => kopfFalsch(a, 'markea')), [false]));
        const jetzt = p.fenster.getBrowserViews();
        f.ist(`${href}: nur der Sales-Reiter am Fenster`, jetzt.length === 1 && jetzt[0].webContents === p.reiter());
        p.zeigeRowboat();
      }
      // Eine Seite, die nicht gelistet ist, im selben und in einem neuen Fenster: der Klick kommt an, und nichts geht auf
      const liegt = await p.kalenderDa('Kalender vor der nicht gelisteten Seite');
      const [vorher, reiterVorher, fensterVorher] = [sales.anfragen.length, p.reiter().getURL(), BrowserWindow.getAllWindows().length];
      for (const [i, { href, ziel }] of LINKS.entries()) {
        if (href !== NICHT_GELISTET) continue;
        const name = `${href}${ziel ? ` in ${ziel}` : ''}`;
        const klicks = await js(liegt, 'window.probe.klicks');
        await klick(liegt, `document.getElementById('link-${i}')`, `Link ${name}`);
        await warteBis(`${name}: Klick angekommen`, async () => (await js(liegt, 'window.probe.klicks')) === klicks + 1);
        await warte(600);
        f.ist(`${name}: Kalender bleibt liegen`, !liegt.isDestroyed() && p.zweite() && p.zweite().webContents === liegt && p.rowboat.getIsVisible());
        f.ist(`${name}: Reiter unberuehrt`, p.reiter().getURL() === reiterVorher && p.fenster.getBrowserViews().length === 2);
        f.ist(`${name}: kein neues Fenster`, BrowserWindow.getAllWindows().length === fensterVorher);
      }
      f.ist('nicht gelistet: nichts angefragt', sales.anfragen.length === vorher);
      f.ist(`nichts ging in den Browser (${p.geoeffnet.length})`, p.geoeffnet.length === 0);
      return f.ergebnis(`Klick auf den Kontakt: Reiter auf /kontakte/1, Kalender zu; zurueck in Rowboat wieder da; „In Sales öffnen“ zeigt /kalender im Reiter; Klicks auf ${GELISTET.join(', ')} oeffnen im Reiter genau diese Seite; ${NICHT_GELISTET} oeffnet nichts, auch nicht als neues Fenster`);
    });

    // Alle Saetze, wie sie in Rowboat stehen sollen
    const SAETZE = [
      ['andere-marke', 'Für diese Marke gibt es keinen Sales-Kalender'],
      ['kein-zugang', 'Kein Zugang zu Sales'],
      ['nicht-angemeldet', 'Bitte in Sales anmelden'],
      ['nicht-pruefbar', 'Sales ist nicht erreichbar'],
      ['umleitung', 'Bitte in Sales anmelden'],
      ['alt', 'Dieses Sales kann den Kalender hier noch nicht zeigen'],
      ['aus', 'Sales ist nicht erreichbar'],
    ];
    const neuOeffnen = () => { p.rowboat.hide(); p.rowboat.show(); };
    await pruefe('6', async () => {
      const f = fragen();
      const belege = [];
      for (const [modus, satz] of SAETZE) {
        sales.modus = modus;
        const [ab, angehaengt, staende, ereignisse] = [sales.anfragen.length, p.angehaengt.length, p.staende.length, p.ereignisse.length];
        if (modus === 'aus') await sales.aus();
        neuOeffnen();
        await warteBis(`${modus}: „${satz}“`, async () => p.staende.length >= staende + 2 && (await p.satz()) === satz);
        await warte(400); // danach darf nichts mehr kommen, und das Fensterbild ist gezeichnet
        const kasten = await kastenImBild(p, keiner, modus === 'alt' ? path.join(BILDER, BILD_FEHLER) : undefined);
        f.ist(`${modus}: Satz bleibt`, (await p.satz()) === satz);
        f.ist(`${modus}: genau ein Zustand nach laedt (${p.staende.slice(staende)})`, p.staende.length === staende + 2 && p.staende[staende] === 'laedt');
        f.ist(`${modus}: keine zweite Ansicht`, p.fenster.getBrowserViews().length === 1 && p.angehaengt.length === angehaengt && kasten === null);
        f.ist(`${modus}: nur das Kalenderblatt angefragt`, sales.anfragen.slice(ab).every((a) => a.pfad === '/kalender' || (modus === 'alt' && /^\/(static\/kalender|kalender|marketing\/schrift)\//.test(a.pfad))));
        if (modus === 'andere-marke') belege.push(...p.ereignisse.slice(ereignisse).map((e) => e.art));
        if (modus === 'aus') await sales.an();
        // dazwischen einmal gut: so ist jeder Satz neu und nicht der von vorhin
        sales.modus = 'gut';
        if (modus === 'aus' || modus === 'alt') await klick(p.rb(), "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Erneut versuchen')", 'Knopf Erneut versuchen');
        else neuOeffnen();
        await p.kalenderDa(`${modus}: danach wieder gut`);
      }
      // Reihenfolge: der Grund steht nur in den Kopfzeilen (onResponseStarted). Kaeme did-navigate mit seinem 403 zuerst,
      // stuende hier „Kein Zugang“.
      const marke = belege.indexOf('andere-marke');
      const navigiert = belege.indexOf('did-navigate /kalender 403');
      f.ist(`onResponseStarted vor did-navigate (${belege})`, marke > 0 && navigiert > marke);
      f.ist('/login nie aus dem Kalender angefragt', !sales.anfragen.some((a) => a.pfad === '/login'));
      // langsam: Satz „wird geladen“, nichts am Schirm, dann der Kalender
      sales.modus = 'halten';
      const angehaengt = p.angehaengt.length;
      neuOeffnen();
      await warteBis('langsam: Anfrage da', () => sales.gehalten.length === 1);
      await warte(600);
      f.ist('langsam: Satz', (await p.satz()) === 'Kalender wird geladen …');
      f.ist('langsam: noch keine zweite Ansicht', !p.zweite() && p.angehaengt.length === angehaengt);
      sales.freigeben();
      await p.kalenderDa('langsam: danach der Kalender');
      sales.modus = 'gut';
      f.ist(`Protokoll ohne Adresse (${p.protokoll.length} Zeilen)`, p.protokoll.length === SAETZE.length && !p.protokoll.some((z) => /127\.0\.0\.1|https?:|\/kalender/.test(z)));
      return f.ergebnis(`richtiger Satz und keine zweite Ansicht bei ${SAETZE.map(([m]) => m).join(', ')} und langsam; Reihenfolge bei 403: ${belege.join(' -> ')}; /login nie angefragt; „Erneut versuchen“ holt ihn zurueck`);
    });

    await pruefe('7', async () => {
      const f = fragen();
      const wechsel = async (von, zu, wann) => {
        sales.modus = 'halten';
        const angehaengt = p.angehaengt.length;
        neuOeffnen();
        await warteBis('Anfrage der alten Marke', () => sales.gehalten.length === 1);
        f.ist(`${von}: noch die alte Marke`, sales.anfragen.at(-1).marke === von);
        sales.modus = 'gut';
        const ab = sales.anfragen.length;
        if (wann === 'vorher') sales.freigeben(); // die alte Seite kommt genau im Moment des Wechsels an
        p.sitzung.wechseln(zu);
        await p.kalenderDa(`Kalender von ${zu}`);
        sales.freigeben(); // oder erst, wenn die neue schon da ist
        await warte(500);
        const danach = sales.anfragen.slice(ab);
        f.ist(`${zu}: Anfragen mit anderer Marke: ${danach.filter((a) => a.marke !== zu).map((a) => `${a.pfad} ${a.marke}`)}`, danach.length > 4 && danach.every((a) => a.marke === zu));
        f.ist(`${zu}: ans Fenster kam ${p.angehaengt.slice(angehaengt).map((a) => a.titel)}`, p.angehaengt.length > angehaengt && p.angehaengt.slice(angehaengt).every((a) => a.titel === `Kalender ${zu}`));
        f.ist(`${zu}: zu sehen`, (await js(p.zweite().webContents, 'document.title')) === `Kalender ${zu}` && (await p.satz()) === null);
        f.ist(`${zu}: auch der Reiter lud neu`, danach.some((a) => a.pfad === '/' && a.marke === zu));
        return danach.length;
      };
      const n = [await wechsel('markea', 'markeb', 'nachher'), await wechsel('markeb', 'markea', 'vorher')];
      // Wechsel, waehrend er schon da liegt
      const alt = await p.kalenderDa();
      p.sitzung.wechseln('markeb');
      f.ist('im selben Moment abgenommen', !p.zweite());
      const neu = await warteBis('Kalender von markeb', async () => { const wc = await p.kalenderDa(); return wc !== alt && wc.getTitle() === 'Kalender markeb' && wc; });
      p.sitzung.wechseln('markea');
      await warteBis('Kalender von markea', async () => { const wc = await p.kalenderDa(); return wc !== neu && wc.getTitle() === 'Kalender markea'; });
      return f.ergebnis(`Wechsel waehrend einer gehaltenen Antwort (sie kam einmal danach, einmal im selben Moment): alle ${n.join(' und ')} Anfragen danach mit der neuen Marke, die alte Seite kam nie ans Fenster`);
    });

    await pruefe('8', async () => {
      const f = fragen();
      let alt = await p.kalenderDa();
      p.rb().reload();
      await p.kalenderWeg('Kalender weg beim Neuladen');
      await warteBis('alte Ansicht geschlossen', () => alt.isDestroyed());
      await p.rowboatBereit();
      await warte(500);
      const vonSelbst = Boolean(p.zweite());
      f.ist('ohne seinen Bereich kein Kalender', vonSelbst === ((await p.satz()) !== undefined));
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      alt = await p.kalenderDa('Kalender nach dem Neuladen');
      p.rowboat.hide();
      f.ist('Reiter verborgen: nichts am Fenster', p.fenster.getBrowserViews().length === 0);
      await warteBis('Ansicht geschlossen', () => alt.isDestroyed());
      p.rowboat.show();
      await p.kalenderDa('Kalender nach dem Reiterwechsel');
      await klick(p.rb(), NAV('home'), 'Eintrag Todo');
      await p.kalenderWeg('Kalender weg bei Todo');
      p.stapel.client.emit('push', 'app:openUrl', { url: 'rowboat://open?type=kalender' });
      await p.kalenderDa('Kalender nach rowboat://open?type=kalender');
      return f.ergebnis(`Neuladen (danach ${vonSelbst ? 'von selbst' : 'per Klick'} wieder da), Reiterwechsel und rowboat://open?type=kalender`);
    });

    await pruefe('9c', async () => {
      const f = fragen();
      const ohne = JSON.parse(fs.readFileSync(VERGLEICH, 'utf8'));
      await reiterVorbereiten(p);
      const vorher = await reiterMessen(p);
      p.zeigeRowboat();
      const kalender = await p.kalenderDa();
      p.zeigeSales();
      await warteBis('Kalender geschlossen', () => kalender.isDestroyed());
      const nachher = await reiterMessen(p);
      f.ist('Messung vollstaendig', messungOk(nachher));
      f.ist(`vor und nach dem Kalender gleich (anders: ${unterschiede(vorher, nachher)})`, gleich(vorher, nachher));
      f.ist(`wie im Lauf ohne Kalender (anders: ${unterschiede(ohne, nachher)})`, gleich(ohne, nachher));
      p.zeigeRowboat();
      return f.ergebnis('nach allem Bisherigen, vor und nach einem weiteren Kalender und gegen den Lauf ohne Kalender: dieselben Cookies, localStorage, Kopfzeilen, Rechte, Downloads');
    });

    await pruefe('10', async () => {
      const f = fragen();
      const wc = await p.kalenderDa();
      const reiter = p.reiter();
      const fenster = BrowserWindow.getAllWindows().length;
      const [rechte, daneben] = [await rechteFragen(wc), await rechteFragen(reiter)];
      f.ist(`Kalender: alle Rechte abgelehnt (${JSON.stringify(rechte)})`, Object.values(rechte).every((r) => r === 'denied'));
      f.ist(`Reiter: alle Rechte da (${JSON.stringify(daneben)})`, Object.values(daneben).every((r) => r === 'granted'));
      const blob = "URL.createObjectURL(new Blob(['name\\nKontakt Eins\\n'], { type: 'text/csv' }))";
      for (const [was, href] of [['blob', blob], ['Datei', "'/kalender/liste.csv'"]]) {
        const imKalender = await herunterladen(p, wc, href);
        const imReiter = await herunterladen(p, reiter, href);
        f.ist(`Kalender: Download ${was} (${JSON.stringify(imKalender)})`, imKalender.eigen && imKalender.stand === 'cancelled' && imKalender.inhalt === null);
        f.ist(`Reiter: Download ${was} (${JSON.stringify(imReiter)})`, imReiter.eigen && imReiter.stand === 'completed' && /Kontakt Eins/.test(imReiter.inhalt || ''));
      }
      p.geoeffnet.length = 0;
      f.ist('Kalender: window.open gibt nichts', await js(wc, "window.open('https://example.test/kalender') === null"));
      await warte(200);
      f.ist('Kalender: auch nicht im Browser', p.geoeffnet.length === 0);
      await js(reiter, "window.open('https://example.test/reiter'), true");
      await warteBis('Reiter: window.open geht seinen Weg', () => gleich(p.geoeffnet, ['https://example.test/reiter']));
      f.ist('kein neues Fenster', BrowserWindow.getAllWindows().length === fenster);
      f.ist('Kalender noch da', p.zweite() && p.zweite().webContents === wc);
      return f.ergebnis(`im offenen Kalender ${RECHTE.length} Rechte, Mitteilungen, Downloads (blob und Datei) und window.open abgelehnt, im Reiter daneben zur selben Zeit alles wie sonst`);
    });

    await pruefe('11b', async () => {
      const f = fragen();
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindKalender');
      const eintrag = await js(p.rb(), `${NAV('kalender')}?.textContent.trim()`);
      f.ist(`Direkt-Modus mit Startargument: Schalter ${schalter}, Eintrag ${eintrag}`, schalter === true && eintrag === 'Kalender');
      const einbettung = async (argumente) => {
        const w = new BrowserWindow({ show: false, webPreferences: { preload: process.env.KALENDER_BEWEIS_PRELOAD, additionalArguments: argumente, sandbox: true, contextIsolation: true, partition: 'einbettung-probe' } });
        try {
          await w.loadURL('about:blank');
          return await js(w.webContents, 'window.featureFlags ? window.featureFlags.vibemindKalender : "keine featureFlags"');
        } finally { w.destroy(); }
      };
      const [mit, ohne] = [await einbettung([KALENDER_ARG]), await einbettung([])];
      f.ist(`Einbettung mit Startargument: ${mit}`, mit === true);
      f.ist(`Einbettung ohne: ${ohne}`, ohne === false);
      return f.ergebnis('mit Startargument steht „Kalender“ in Rowboat; Preload der Einbettung: mit Startargument an, ohne aus');
    });

    await pruefe('12', async () => {
      const f = fragen();
      await p.kalenderDa();
      const ziel = path.join(BILDER, BILD_KALENDER);
      const breite = p.fenster.getContentBounds().width;
      f.ist('Kalender im Bild', (await kastenImBild(p, (k) => k !== null, ziel)) !== null);
      const fehler = path.join(BILDER, BILD_FEHLER);
      f.ist('Fehlertext ohne Kalender', fs.existsSync(fehler) && kalenderImBild(nativeImage.createFromPath(fehler), breite) === null);
      return f.ergebnis(`Aufnahmen des ganzen Fensters: ${[ziel, fehler].map((d) => path.basename(d)).join(', ')} in ${BILDER}`);
    });
  }

  app.whenReady().then(async () => {
    const beginn = Date.now();
    const sales = await salesAttrappe();
    const p = await aufbauen(sales);
    await (TEIL === 'vergleich' ? laufVergleich(p) : laufKalender(p));
    zeile(`TEIL ${TEIL}: ${gescheitert ? `${gescheitert} gescheitert` : 'alles ok'} in ${((Date.now() - beginn) / 1000).toFixed(1)} s, Skalierung ${screen.getPrimaryDisplay().scaleFactor}`);
    // Gescheiterte Pruefungen zaehlt der Aufrufer; so laeuft der zweite Teil auch dann.
    await ende(0);
  }).catch((err) => ende(1, `FEHLER: ${err && err.stack}`));
}
