/**
 * Gemeinsames der Ende-zu-Ende-Beweise fuer Blaetter aus Sales in Rowboat (kalender-beweis.js, freigaben-beweis.js,
 * meetings-beweis.js).
 *
 * Der echte Rowboat-Renderer laeuft ueber den Direkt-Stapel gegen den Wegwerf-Kern des Laufs (rowboat-direkt-e2e-lauf.js).
 * Echt sind RowboatManager, die Ansichten, ExternalSpaceManager, die Direkt-Fassade und beiAenderung (Markenwechsel);
 * verdrahtet wie in main.js, das hier nie laeuft. Sales ist eine Attrappe auf 127.0.0.1. Kein Modell-Aufruf, nichts geht
 * ins Netz, und ein Link nach aussen landet bei einer Attrappe von shell.
 *
 * beweis(plan) mit { datei, name, teile, pruefungen, bilder, lauf }:
 *   datei       der Beweis selbst (__filename); er wird mit Node gestartet und startet sich je Teil einmal in Electron
 *   name        Anfang jeder Pruefzeile; pruefungen: so viele muessen kommen, endet ein Teil zu frueh, ist das kein Erfolg
 *   bilder      Dateinamen der Aufnahmen; alte im Zielordner loescht der Start
 *   lauf(k)     die Pruefungen im Electron, mit den Hilfen aus imElectron
 * Eingaben (Umgebung, vom Lauf gesetzt): ROWBOAT_E2E_URL, ROWBOAT_E2E_TOKEN_DATEI, VIBEMIND_ROWBOAT_RENDERER_DIST,
 *   BLATT_BEWEIS_PRELOAD   Preload der Einbettung (apps/preload/dist/preload.js des Forks)
 *   BLATT_BEWEIS_BILDER    Ordner fuer die Aufnahmen
 *
 * Jeder Teil hat ein eigenes frisches Profil in einem Temp-Ordner. Das Fenster liegt neben allen Bildschirmen und nimmt
 * keinen Fokus; seine Bilder kommen aus PrintWindow (nur dieses eine Fenster), also so, wie Windows es zusammensetzt.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const APP = path.join(__dirname, '..');
const LAUFPRUEFUNG = require(path.join(APP, 'rowboat-direkt-laufpruefung'));

const ZEITLIMIT_MS = 180_000;
const TEIL_ARG = '--blatt-beweis-teil=';

/** Adresse des Wegwerf-Kerns. Nur 127.0.0.1: die Probe gibt ihm das Token und schreibt in seine Einstellungen. */
function kernAdresse() {
  let url = null;
  try { url = new URL(process.env.ROWBOAT_E2E_URL); } catch { /* fehlt oder ist keine Adresse */ }
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('ROWBOAT_E2E_URL zeigt nicht auf einen Kern auf 127.0.0.1');
  return url.href;
}

/** Mit Node: die Teile nacheinander in Electron starten. In Electron: diesen Teil pruefen. */
function beweis(plan) {
  if (process.versions.electron) { imElectron(plan); return; }
  starten(plan).then((code) => process.exit(code), (err) => { process.stdout.write(`FEHLER: ${err.message}\n`); process.exit(1); });
}

// ---------- Node: ein Electron-Lauf je Teil, danach aufraeumen ----------

/** Knappe Umgebung: nur was Windows und Electron brauchen, nichts Eigenes des Aufrufers (keine Schluessel, keine Schalter). */
function knappeUmgebung(extra) {
  const env = {};
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'USERPROFILE',
    'HOME', 'APPDATA', 'LOCALAPPDATA', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG', 'DISPLAY', 'NODE_PATH',
    'ROWBOAT_E2E_URL', 'ROWBOAT_E2E_TOKEN_DATEI', 'VIBEMIND_ROWBOAT_RENDERER_DIST', 'BLATT_BEWEIS_PRELOAD', 'BLATT_BEWEIS_BILDER']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return { ...env, ...extra };
}

async function starten({ datei, name, teile, pruefungen, bilder }) {
  const os = require('node:os');
  const { spawn, execFileSync } = require('node:child_process');
  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: APP, env: process.env });
  if (!wahl.ok) {
    LAUFPRUEFUNG.schreibeAbbruch(wahl.meldung);
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }
  kernAdresse();
  // Alte Aufnahmen weg: es zaehlen nur die dieses Laufs
  for (const bild of bilder) fs.rmSync(path.join(process.env.BLATT_BEWEIS_BILDER, bild), { force: true });
  const beginn = Date.now();
  const pruefzeile = new RegExp(`^${name} \\S+ (ok|FEHLER):`);
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-blatt-beweis-'));
  let code = 0;
  let zeilen = 0;
  let gut = 0;
  try {
    for (const teil of teile) {
      const env = knappeUmgebung({ BLATT_BEWEIS_BASIS: basis, BLATT_BEWEIS_BIS: String(beginn + ZEITLIMIT_MS) });
      const kind = spawn(wahl.programm, [datei, `${TEIL_ARG}${teil}`], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const nebenbei = [];
      let rest = '';
      kind.stdout.on('data', (stueck) => {
        const alle = (rest + stueck).split(/\r?\n/);
        rest = alle.pop();
        for (const z of alle) {
          const pruefung = pruefzeile.exec(z);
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
  process.stdout.write(`${name}-ERGEBNIS: ${gut}/${pruefungen} ok in ${((Date.now() - beginn) / 1000).toFixed(1)} s (Electron ${wahl.version})\n`);
  return code || (gut === pruefungen && zeilen === pruefungen ? 0 : 1);
}

// ---------- Electron ----------

function imElectron({ name: NAME, teile: TEILE, lauf }) {
  // Als Erstes: sonst zeigte Electron bei einem Fehler im Hauptprozess ein Fenster und wartete.
  let beiFehler = (text) => { process.stdout.write(`${text}\n`); process.exit(1); };
  for (const art of ['uncaughtException', 'unhandledRejection']) process.on(art, (err) => beiFehler(`FEHLER: ${err && err.stack}`));
  const electron = require('electron');
  const { app, BrowserView, BrowserWindow, nativeImage, protocol, screen, session } = electron;
  const TEIL = (process.argv.find((a) => a.startsWith(TEIL_ARG)) || '').slice(TEIL_ARG.length);
  const BASIS = process.env.BLATT_BEWEIS_BASIS;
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
  const { beiAenderung, erlaubnis } = require(path.join(APP, 'anmeldung-start'));

  protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);

  const DIST = process.env[RENDERER_DIST_ENV];
  const BILDER = process.env.BLATT_BEWEIS_BILDER;
  fs.mkdirSync(BILDER, { recursive: true });
  const SALES_PARTITION = 'persist:space-sales';
  const ANMELDUNG = 'erfundene-anmeldung'; // kein echter Zugang
  const RAND = [11, 126, 93]; // Farbe des Rands jeder Blatt-Attrappe: daran ist sie im Fensterbild zu erkennen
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
  setTimeout(() => ende(2, `FEHLER: Zeitlimit ${ZEITLIMIT_MS / 1000} s`), Math.max(1, Number(process.env.BLATT_BEWEIS_BIS) - Date.now()));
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
  /**
   * Eine Pruefung: fn liefert { ok, text }. Ein Fehler darin, auch eine Antwort, die nie kommt, ist eine gescheiterte
   * Pruefung; die naechste laeuft trotzdem.
   */
  async function pruefe(nummer, fn) {
    let ergebnis;
    try {
      ergebnis = await Promise.race([fn(), warte(60_000).then(() => { throw new Error('nach 60 s nicht fertig'); })]);
    } catch (err) { ergebnis = { ok: false, text: String(err && err.message) }; }
    if (!ergebnis.ok) gescheitert += 1;
    zeile(`${NAME} ${nummer} ${ergebnis.ok ? 'ok' : 'FEHLER'}: ${ergebnis.text}`);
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

  const reiterSeite = (titel, nr) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${titel}</title></head>`
    + `<body data-nr="${nr}"><h1>${titel}</h1><a href="/">Start</a></body></html>`;

  /**
   * Attrappe: schreibt jede Anfrage mit und beantwortet die Seiten des Reiters. Alles andere beantwortet
   * `seiten({ url, req, eintrag, marke, html, antworten })`; false heisst, die Seite gibt es dort nicht.
   */
  async function salesAttrappe(s, seiten) {
    Object.assign(s, { anfragen: [], gehalten: [], sitzungen: 0, port: 0 });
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
      if (seiten({ url, req, eintrag, marke, html, antworten }) !== false) return undefined;
      if (url.pathname === '/login') return html(200, reiterSeite('Anmelden', eintrag.nr));
      if (url.pathname === '/kontakte/1') return html(200, reiterSeite('Kontakt Eins', eintrag.nr));
      if (url.pathname === '/kontakte') return html(200, reiterSeite('Kontakte', eintrag.nr));
      if (url.pathname.endsWith('/liste.csv')) {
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
   * Zeigt das Bild ueberhaupt das Probefenster? Ein leeres oder schwarzes zeigt auch kein Blatt, sagt aber nichts:
   * links oben muss die Kopfzeile der Probe sein.
   */
  function lesbar(bild) {
    const { width, height } = bild.getSize();
    const roh = bild.toBitmap(); // BGRA
    if (bild.isEmpty() || !width || !height || roh.length !== width * height * 4) return false;
    const kopf = (Math.floor(height / 200) * width + Math.floor(width / 200)) * 4;
    return KOPFZEILE.every((wert, i) => roh[kopf + 2 - i] === wert);
  }

  /** Kasten um alle Bildpunkte mit der Randfarbe des Blatts, in Bildpunkten des Fensters (ohne Skalierung); null = keiner. Wirft bei einem unlesbaren Bild. */
  function blattImBild(bild, breite) {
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
        const kasten = blattImBild(bild, p.fenster.getContentBounds().width); // wirft bei einem unlesbaren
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

  /** `env`: was in der Umgebung der App stuende (ohne die Adresse); `flaeche`: Test-Kennung des Bereichs in Rowboat, auf dem das Blatt liegt. */
  async function aufbauen(sales, { env: eigene, flaeche }) {
    const fernDatei = path.join(BASIS, `rowboat-fern-${TEIL}.json`);
    fs.writeFileSync(fernDatei, JSON.stringify({ url: kernAdresse(), token: fs.readFileSync(process.env.ROWBOAT_E2E_TOKEN_DATEI, 'utf8').trim() }),
      { encoding: 'utf8', mode: 0o600 });
    aufraeumen.push(() => fs.rmSync(fernDatei, { force: true }));
    process.env[FERN_DATEI_ENV] = fernDatei; // die Fassade liest nur diese Umgebung; der Prozess hat eine knappe eigene

    const env = { SALES_ANMELDUNG: 'an', SALES_UI_URL: `${sales.url}/`, SALES_UI_PATHS: '/kalender,/kontakte,/freigaben,/termine', ...eigene };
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
    p.shell = shell;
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
    p.nachVorn = (id, pfad, { kalender = false } = {}) => {
      if (!p.externe.has(id)) return false;
      const da = kalender ? p.externe.goTo(id, pfad, { kalender: true }) : p.externe.goTo(id, pfad, { query: true });
      if (!da || id !== 'sales') return false;
      p.zeigeSales();
      return true;
    };
    // Zwischen die Ereignisse eines Blatts und ihre Meldungen gehaengt, nur zum Mitschreiben
    p.Mitschreiber = class extends BrowserView {
      constructor(o) {
        super(o);
        this.webContents.on('will-navigate', (_e, url) => { p.spruenge.push(url); });
        this.webContents.on('did-navigate', (_e, url, code) => { p.ereignisse.push({ art: `did-navigate ${new URL(url).pathname} ${code}`, t: Date.now() }); });
      }
    };
    p.blattLog = { warn: (m) => p.protokoll.push(String(m)) };
    /** Haelt jeden Zustand fest, den die Ansicht meldet; sie ist ab jetzt p.ansicht. */
    p.mitschreiben = (ansicht) => {
      const oeffnen = ansicht.oeffnen.bind(ansicht);
      ansicht.oeffnen = (o) => oeffnen({ ...o, melden: (stand) => { p.staende.push(stand); p.ereignisse.push({ art: stand, t: Date.now() }); o.melden(stand); } });
      p.ansicht = ansicht;
      return ansicht;
    };
    /** Baut RowboatManager wie main.js; `blaetter`: { kalender, freigaben, meetings } nach Bedarf. */
    p.managerBauen = (blaetter) => {
      p.rowboat = new RowboatManager(fenster, {
        BrowserView, shell, dialog: { showMessageBox: async () => ({ response: 1 }) },
        client: stapel.client,
        spaceLink: { finden: (url) => p.externe.reiterFuerLink(url), oeffnen: (id, pfad) => p.nachVorn(id, pfad) },
        ...blaetter,
        direkt: { wissensHtml: stapel.wissensHtml, neuVerbinden: () => stapel.neuVerbinden() },
      });
    };

    // Erst das Blatt, dann das Fenster: Electron 33 stuerzt ab, wenn das Programm endet, waehrend es gerade entlaedt.
    aufraeumen.push(async () => { p.rowboat.destroy(); await warteBis('Blatt entladen', () => p.session.listenerCount('will-download') === 1, 6000); await warte(100); });

    p.rb = () => p.rowboat.rowboatView.webContents;
    p.reiter = () => p.externe.views.get('sales').view.webContents;
    /** Die zweite Ansicht am Fenster, wenn dort neben Rowboat eine liegt. */
    p.zweite = () => fenster.getBrowserViews().find((v) => v !== p.rowboat.rowboatView) || null;
    /** Der Satz auf der Flaeche: null = keiner, undefined = die Flaeche gibt es gerade nicht. */
    p.satz = (wahl = `[data-testid="${flaeche}"]`) => js(p.rb(), `(() => { const f = document.querySelector('${wahl}'); const s = f && f.querySelector('[role="status"]');
      return f ? { text: s ? s.textContent.trim() : null } : null; })()`).then((r) => (r ? r.text : undefined));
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

  // ---------- Messungen am Sales-Reiter ----------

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

  /** `window.featureFlags[schalter]` im Preload der Einbettung mit diesen Startargumenten. */
  async function einbettung(argumente, schalter) {
    const w = new BrowserWindow({ show: false, webPreferences: { preload: process.env.BLATT_BEWEIS_PRELOAD, additionalArguments: argumente, sandbox: true, contextIsolation: true, partition: 'einbettung-probe' } });
    try {
      await w.loadURL('about:blank');
      return await js(w.webContents, `window.featureFlags ? window.featureFlags.${schalter} : "keine featureFlags"`);
    } finally { w.destroy(); }
  }

  app.whenReady().then(async () => {
    const beginn = Date.now();
    await lauf({
      TEIL, BASIS, BILDER, DIST, ANMELDUNG, RAND, RECHTE, electron, still,
      warte, js, gleich, warteBis, pruefe, fragen, klick, NAV, taste,
      reiterSeite, salesAttrappe, zweiterDienst, kastenImBild, keiner, blattImBild, aufbauen,
      rechteFragen, herunterladen, reiterMessen, reiterVorbereiten, unterschiede, messungOk, einbettung,
    });
    zeile(`TEIL ${TEIL}: ${gescheitert ? `${gescheitert} gescheitert` : 'alles ok'} in ${((Date.now() - beginn) / 1000).toFixed(1)} s, Skalierung ${screen.getPrimaryDisplay().scaleFactor}`);
    // Gescheiterte Pruefungen zaehlt der Aufrufer; so laeuft der zweite Teil auch dann.
    await ende(0);
  }).catch((err) => ende(1, `FEHLER: ${err && err.stack}`));
}

module.exports = { beweis };
