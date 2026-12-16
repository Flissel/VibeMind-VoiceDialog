const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  MODUS, MODUS_ENV, ROWBOAT_ORIGIN, ROWBOAT_PARTITION,
  baueRowboatStapel, embedProzessGefunden, erzeugePdfDrucker, erzeugeWissensHtmlRegister, leseModus,
  leseRendererVersion, parseProzessListe, standardPruefungen, starteDirektPruefungen, waehleModus,
} = require('./rowboat-modus');
const { APP_PARTITION } = require('./rowboat-embed-view');
const RowboatManager = require('./rowboat-manager');
const { hakenFuerSpace } = require('./rowboat-spaces');

const stillerLogger = { info() {}, warn() {}, error() {}, log() {} };
const T = { timeout: 8000 };

// ---------- Schalter ----------

test('leseModus: nur „direkt“ (ohne Gross/klein, ohne Leerraum) schaltet um, alles andere ist embed', () => {
  assert.equal(MODUS_ENV, 'VIBEMIND_ROWBOAT_MODUS');
  assert.equal(leseModus({}), MODUS.EMBED);
  assert.equal(leseModus({ VIBEMIND_ROWBOAT_MODUS: 'embed' }), 'embed');
  assert.equal(leseModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }), 'direkt');
  assert.equal(leseModus({ VIBEMIND_ROWBOAT_MODUS: ' Direkt ' }), 'direkt');
  for (const anders of ['', 'direct', 'remote', '1', 'true', 'embed,direkt']) {
    assert.equal(leseModus({ VIBEMIND_ROWBOAT_MODUS: anders }), 'embed', anders);
  }
  assert.equal(leseModus(undefined), 'embed');
});

test('waehleModus: embed fragt keine Pruefung; Partition und Herkunft fest', () => {
  let gefragt = 0;
  const wahl = waehleModus({}, { fernDatei: () => { gefragt += 1; return 'x'; } });
  assert.equal(wahl.modus, 'embed');
  assert.equal(gefragt, 0);
  assert.equal(wahl.partition, 'persist:rowboat-embed');
  assert.equal(wahl.origin, 'app://-');
  assert.deepEqual(wahl.hinweise, []);
});

test('waehleModus: unbekannter Wert -> embed mit Hinweis (fuer das Log)', () => {
  const wahl = waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direct' });
  assert.equal(wahl.modus, 'embed');
  assert.equal(wahl.hinweise.length, 1);
  assert.match(wahl.hinweise[0], /unbekannt/i);
});

test('waehleModus: direkt bleibt direkt, auch wenn die Fassade nicht nutzbar ist (Rueckfall a: Hinweis, kein Embed)', () => {
  const gut = waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }, { fernDatei: () => null, rendererBuild: () => null });
  assert.deepEqual({ modus: gut.modus, nutzbar: gut.nutzbar, hinweise: gut.hinweise }, { modus: 'direkt', nutzbar: true, hinweise: [] });
  const schlecht = waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }, {
    fernDatei: () => 'Keine Fern-Datei',
    rendererBuild: () => 'Kein Renderer-Build',
  });
  assert.equal(schlecht.modus, 'direkt');
  assert.equal(schlecht.nutzbar, false);
  assert.deepEqual(schlecht.hinweise, ['Keine Fern-Datei', 'Kein Renderer-Build']);
  const wirft = waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }, { fernDatei: () => { throw new Error('kaputt'); } });
  assert.equal(wirft.modus, 'direkt');
  assert.equal(wirft.nutzbar, false);
});

test('standardPruefungen: nur Existenz von Fern-Datei und index.html, kein Lesen des Inhalts', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-modus-dist-'));
  try {
    const gelesen = [];
    const existsSync = (p) => { gelesen.push(p); return p === path.join(dist, 'index.html') || p === 'C:/erfunden/fern.json'; };
    const p = standardPruefungen({ env: { VIBEMIND_ROWBOAT_FERN_DATEI: 'C:/erfunden/fern.json', VIBEMIND_ROWBOAT_RENDERER_DIST: dist }, existsSync });
    assert.equal(p.fernDatei(), null);
    assert.equal(p.rendererBuild(), null);
    const ohne = standardPruefungen({ env: { VIBEMIND_ROWBOAT_FERN_DATEI: 'C:/erfunden/fehlt.json' }, existsSync: () => false });
    assert.match(ohne.fernDatei(), /Fern-Datei/);
    assert.match(ohne.rendererBuild(), /Renderer-Build/);
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

// ---------- Stapel ----------

function falscheTeile() {
  const log = [];
  class FalscherEmbedClient extends EventEmitter {
    constructor(opts) { super(); log.push(['embed:neu', Object.keys(opts).sort()]); this.art = 'embed'; }
    start() { log.push(['embed:start']); }
    stop() { log.push(['embed:stop']); }
  }
  class FalscherDirektClient extends EventEmitter {
    constructor(opts) {
      super();
      this.art = 'direkt';
      this.opts = opts;
      this.rendererDist = opts.rendererDist;
      this.haken = opts.haken;
      log.push(['direkt:neu']);
    }
    start() { log.push(['direkt:start']); }
    stop() { log.push(['direkt:stop']); }
    setzeHaken(h) { this.haken = h; log.push(['direkt:haken', h && h.space && h.space.id]); }
    workspaceZugang() { return { baseUrl: 'http://127.0.0.1:1', token: 't' }; }
  }
  const sitzung = { name: 'sitzung' };
  const app = { getPath: (n) => (n === 'temp' ? 'C:/erfunden/temp' : null), getVersion: () => '9.9.9' };
  const teile = {
    log,
    sitzung,
    deps: {
      session: sitzung,
      logger: stillerLogger,
      RowboatEmbedClient: FalscherEmbedClient,
      RowboatDirektClient: FalscherDirektClient,
      registerAppProtocol: (s, c) => log.push(['embed:protokoll', s === sitzung, c.art]),
      registriereDirektProtokoll: (s, opts) => { log.push(['direkt:protokoll', s === sitzung]); teile.protokollOpts = opts; },
      erzeugeDateiKanaele: (d) => {
        teile.dateiDeps = d;
        log.push(['direkt:dateien']);
        return { voice: { v: 1 }, kernVorstufe: { k: 1 }, aufraeumen: async () => {}, tempOrdner: () => null };
      },
      registriereFaehigkeiten: (v, d) => { teile.faehigkeitenDeps = d; return { stop() {} }; },
      electron: {
        app,
        dialog: { showOpenDialog() {}, showSaveDialog() {} },
        shell: { openPath() {}, openExternal() {} },
        BrowserWindow: function BrowserWindow() {},
        Notification: function Notification() {},
      },
      fenster: () => ({ id: 'fenster' }),
      fokus: () => log.push(['fokus']),
      istFokussiert: () => true,
      rendererDist: 'C:/erfunden/dist',
      rendererVersion: '1.2.3',
    },
  };
  return teile;
}

test('Stapel embed: Embed-Client, registerAppProtocol, start – nichts vom Direkt-Stapel', T, () => {
  const t = falscheTeile();
  const stapel = baueRowboatStapel(waehleModus({}), t.deps);
  assert.equal(stapel.modus, 'embed');
  assert.equal(stapel.client.art, 'embed');
  assert.deepEqual(t.log, [['embed:neu', ['logger']], ['embed:protokoll', true, 'embed'], ['embed:start']]);
  assert.equal(stapel.wissensHtml, null);
  assert.equal(stapel.wechsleSpace('ideas').neuLaden, false);
  stapel.stop();
  assert.deepEqual(t.log.at(-1), ['embed:stop']);
});

test('Stapel direkt: Fassade mit Datei-Kanaelen, Faehigkeiten, Protokoll, start – Embed-App wird nie angefasst', T, async () => {
  const t = falscheTeile();
  const stapel = baueRowboatStapel(waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }, { fernDatei: () => null, rendererBuild: () => null }), t.deps);
  assert.equal(stapel.modus, 'direkt');
  assert.equal(stapel.client.art, 'direkt');
  assert.ok(!t.log.some(([x]) => x.startsWith('embed:')), 'kein Embed-Teil');
  assert.deepEqual(t.log.map(([x]) => x), ['direkt:dateien', 'direkt:neu', 'direkt:protokoll', 'direkt:start']);
  // Datei-Kanaele mit echten Electron-Teilen
  assert.equal(t.dateiDeps.dialog, t.deps.electron.dialog);
  assert.equal(t.dateiDeps.shell, t.deps.electron.shell);
  assert.equal(t.dateiDeps.tempVerzeichnis(), 'C:/erfunden/temp');
  assert.deepEqual(t.dateiDeps.fenster(), { id: 'fenster' });
  assert.equal(typeof t.dateiDeps.druckePdf, 'function');
  // routerOptionen = Datei-Kanaele plus Renderer-Version
  const ro = stapel.client.opts.routerOptionen;
  assert.deepEqual(ro.voice, { v: 1 });
  assert.deepEqual(ro.kernVorstufe, { k: 1 });
  assert.equal(typeof ro.aufraeumen, 'function');
  assert.equal(ro.rendererVersion, '1.2.3');
  assert.equal(stapel.client.opts.clientVersion, '9.9.9');
  // Haken: VibeMind, Space rowboat, kein Agent
  assert.deepEqual(stapel.client.haken, hakenFuerSpace('rowboat'));
  assert.equal(stapel.space, 'rowboat');
  // Faehigkeiten: echte Teile plus sendePush der Fassade
  const sendePush = () => {};
  stapel.client.opts.faehigkeiten({ verbindung: 1 }, { sendePush });
  assert.equal(t.faehigkeitenDeps.sendePush, sendePush);
  assert.equal(t.faehigkeitenDeps.shell, t.deps.electron.shell);
  assert.equal(t.faehigkeitenDeps.Notification, t.deps.electron.Notification);
  assert.equal(t.faehigkeitenDeps.produkt, 'VibeMind');
  t.faehigkeitenDeps.fokus();
  assert.deepEqual(t.log.at(-1), ['fokus']);
  assert.equal(t.faehigkeitenDeps.istFokussiert(), true);
  assert.equal(t.faehigkeitenDeps.spaceName(), hakenFuerSpace('rowboat').space.name);
  // Protokoll: Build, Zugang nur ueber die Fassade, Wissens-HTML ins Register
  assert.equal(t.protokollOpts.rendererDist, 'C:/erfunden/dist');
  assert.deepEqual(t.protokollOpts.zugang(), { baseUrl: 'http://127.0.0.1:1', token: 't' });
  t.protokollOpts.beiWissensHtml('app://workspace/notizen/a.html?v=2');
  assert.equal(stapel.wissensHtml.enthaelt('app://workspace/notizen/a.html'), true);
});

test('Stapel direkt: deps.organisation (aktive Marke) kommt unveraendert beim Client an; ohne sie nichts; embed bleibt ohne', T, () => {
  const direkt = waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }, { fernDatei: () => null, rendererBuild: () => null });
  const organisation = () => 'markeb';

  const mit = falscheTeile();
  const stapel = baueRowboatStapel(direkt, { ...mit.deps, organisation });
  assert.equal(stapel.client.opts.organisation, organisation, 'dieselbe Funktion');

  const ohne = falscheTeile();
  assert.equal(baueRowboatStapel(direkt, ohne.deps).client.opts.organisation, undefined);

  const embed = falscheTeile();
  baueRowboatStapel(waehleModus({}), { ...embed.deps, organisation });
  assert.deepEqual(embed.log[0], ['embed:neu', ['logger']], 'Embed-Client bekommt nur den Logger');
});

test('Netzsperre: direkt gibt sie dem Protokoll (gleiche Sperre am Stapel), embed bekommt keine', T, () => {
  const t = falscheTeile();
  const zeilen = [];
  t.deps.logger = { ...stillerLogger, warn: (z) => zeilen.push(z) };
  const stapel = baueRowboatStapel(waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }), t.deps);
  const sperre = t.protokollOpts.netzSperre;
  assert.ok(sperre && typeof sperre.sperren === 'function', 'Protokoll bekommt eine Netzsperre');
  assert.equal(stapel.netzSperre, sperre);
  assert.equal(sperre.sperren({ url: 'https://fonts.googleapis.com/css2?family=Roboto' }), true);
  assert.equal(sperre.sperren({ url: 'app://-/index.html' }), false);
  assert.equal(zeilen.length, 1, 'Log ueber den Logger des Stapels');

  const e = falscheTeile();
  const argumente = [];
  e.deps.registerAppProtocol = (...a) => argumente.push(a);
  const embed = baueRowboatStapel(waehleModus({}), e.deps);
  assert.equal(argumente.length, 1);
  assert.equal(argumente[0].length, 2, 'registerAppProtocol(session, client) wie bisher, ohne Sperre');
  assert.equal(embed.netzSperre, undefined);
});

test('Stapel direkt: Space-Wechsel setzt den Haken nur bei anderem bekanntem Space; neuVerbinden = stop + start', T, () => {
  const t = falscheTeile();
  const stapel = baueRowboatStapel(waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }), t.deps);
  assert.deepEqual(stapel.wechsleSpace(undefined), { space: 'rowboat', neuLaden: false });
  assert.deepEqual(stapel.wechsleSpace('ideas'), { space: 'ideas', neuLaden: true });
  assert.deepEqual(t.log.at(-1), ['direkt:haken', 'ideas']);
  assert.equal(stapel.space, 'ideas');
  assert.equal(t.faehigkeitenDeps, undefined);
  assert.equal(stapel.wechsleSpace('ideas').neuLaden, false);
  const fremd = stapel.wechsleSpace('video');
  assert.equal(fremd.neuLaden, false);
  assert.equal(stapel.space, 'ideas');
  const vorher = t.log.length;
  stapel.neuVerbinden();
  assert.deepEqual(t.log.slice(vorher), [['direkt:stop'], ['direkt:start']]);
});

test('Rueckweg: direkt -> embed -> direkt ueber die Entscheidung liefert jedes Mal den richtigen Stapel; Partition und Herkunft gleich', T, () => {
  const folge = ['direkt', 'embed', 'direkt'];
  const gesehen = [];
  for (const wert of folge) {
    const t = falscheTeile();
    const stapel = baueRowboatStapel(waehleModus({ VIBEMIND_ROWBOAT_MODUS: wert }), t.deps);
    gesehen.push([stapel.modus, stapel.client.art, stapel.partition, stapel.origin]);
    const fremd = wert === 'direkt' ? 'embed:' : 'direkt:';
    assert.ok(!t.log.some(([x]) => x.startsWith(fremd)), `${wert}: nichts vom anderen Stapel`);
    stapel.stop();
  }
  assert.deepEqual(gesehen, [
    ['direkt', 'direkt', 'persist:rowboat-embed', 'app://-'],
    ['embed', 'embed', 'persist:rowboat-embed', 'app://-'],
    ['direkt', 'direkt', 'persist:rowboat-embed', 'app://-'],
  ]);
  assert.equal(ROWBOAT_PARTITION, 'persist:rowboat-embed');
  assert.equal(ROWBOAT_PARTITION, APP_PARTITION);
  assert.equal(ROWBOAT_ORIGIN, 'app://-');
  assert.equal(RowboatManager.APP_URL, `${ROWBOAT_ORIGIN}/index.html`);
});

// ---------- PDF ----------

function falschesFenster() {
  const erzeugt = [];
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.zerstoert = false;
      this.geladen = [];
      this.webContents = {
        printToPDF: async (o) => { this.druck = o; if (BrowserWindow.druckFehler) throw new Error('Druck kaputt'); return Buffer.from('%PDF-erfunden'); },
      };
      erzeugt.push(this);
    }
    loadFile(p) { this.geladen.push(['datei', p, fs.readFileSync(p, 'utf8')]); return Promise.resolve(); }
    loadURL(u) { this.geladen.push(['url', u]); return Promise.resolve(); }
    destroy() { this.zerstoert = true; }
    isDestroyed() { return this.zerstoert; }
  }
  return { BrowserWindow, erzeugt };
}

test('druckePdf: verstecktes Fenster, Sandbox, kein Preload, kein JavaScript, fluechtige Partition; raeumt immer auf', T, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-modus-pdf-'));
  try {
    const { BrowserWindow, erzeugt } = falschesFenster();
    const drucke = erzeugePdfDrucker({ BrowserWindow, tempVerzeichnis: () => temp });
    const pdf = await drucke('<!doctype html><p>Erfundene Notiz</p>');
    assert.equal(Buffer.from(pdf).toString(), '%PDF-erfunden');
    const w = erzeugt[0];
    assert.equal(w.opts.show, false);
    const wp = w.opts.webPreferences;
    assert.equal(wp.sandbox, true);
    assert.equal(wp.contextIsolation, true);
    assert.equal(wp.nodeIntegration, false);
    assert.equal(wp.javascript, false);
    assert.equal('preload' in wp, false);
    assert.ok(wp.partition && !wp.partition.startsWith('persist:'), wp.partition);
    assert.equal(w.geladen[0][0], 'datei');
    assert.match(w.geladen[0][2], /Erfundene Notiz/);
    assert.equal(w.zerstoert, true);
    assert.deepEqual(fs.readdirSync(temp), [], 'Temp-Datei geloescht');
    BrowserWindow.druckFehler = true;
    await assert.rejects(drucke('<p>x</p>'), /Druck kaputt/);
    assert.equal(erzeugt[1].zerstoert, true);
    assert.deepEqual(fs.readdirSync(temp), []);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

// ---------- Wissens-HTML-Register (Navigationssperre) ----------

test('Wissens-HTML-Register: nur app://workspace, ohne Query und Fragment, Obergrenze', () => {
  const r = erzeugeWissensHtmlRegister({ max: 2 });
  r.melden('app://workspace/projekte/a.html?v=3#oben');
  assert.equal(r.enthaelt('app://workspace/projekte/a.html'), true);
  assert.equal(r.enthaelt('APP://Workspace/projekte/a.html?v=9'), true);
  assert.equal(r.enthaelt('app://workspace/projekte/b.html'), false);
  r.melden('https://example.invalid/x.html');
  assert.equal(r.enthaelt('https://example.invalid/x.html'), false);
  r.melden('app://workspace/b.html');
  r.melden('app://workspace/c.html');
  assert.equal(r.enthaelt('app://workspace/projekte/a.html'), false, 'aelteste faellt weg');
  assert.equal(r.enthaelt('app://workspace/c.html'), true);
  for (const kaputt of [undefined, null, 42, '', 'kein url']) {
    r.melden(kaputt);
    assert.equal(r.enthaelt(kaputt), false);
  }
});

// ---------- Startpruefungen ----------

test('parseProzessListe und embedProzessGefunden: Rowboat-App erkannt, andere nicht', () => {
  const csv = '"System Idle Process","0","Services","0","8 K"\r\n"Rowboat.exe","4242","Console","1","200.000 K"\r\n"electron.exe","77","Console","1","1 K"\r\n';
  assert.deepEqual(parseProzessListe(csv), ['System Idle Process', 'Rowboat.exe', 'electron.exe']);
  assert.equal(embedProzessGefunden(['explorer.exe', 'Rowboat.exe']), true);
  assert.equal(embedProzessGefunden(['rowboat']), true);
  assert.equal(embedProzessGefunden(['explorer.exe', 'rowboat-helper.exe', 'VibeMind.exe']), false);
  assert.equal(embedProzessGefunden(null), false);
  assert.deepEqual(parseProzessListe('/usr/bin/rowboat\nbash\n'), ['rowboat', 'bash']);
});

test('leseRendererVersion: version.json im Build, sonst package.json daneben, sonst null', () => {
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-modus-ver-'));
  try {
    const dist = path.join(basis, 'dist');
    fs.mkdirSync(dist);
    assert.equal(leseRendererVersion(dist), null);
    fs.writeFileSync(path.join(basis, 'package.json'), JSON.stringify({ version: '0.4.0' }));
    assert.equal(leseRendererVersion(dist), '0.4.0');
    fs.writeFileSync(path.join(dist, 'version.json'), JSON.stringify({ version: '0.5.0' }));
    assert.equal(leseRendererVersion(dist), '0.5.0');
    fs.writeFileSync(path.join(dist, 'version.json'), '{kaputt');
    assert.equal(leseRendererVersion(dist), '0.4.0');
    assert.equal(leseRendererVersion(null), null);
  } finally {
    fs.rmSync(basis, { recursive: true, force: true });
  }
});

function falscheUhr() {
  const laufend = new Map();
  let n = 0;
  return {
    laufend,
    setInterval: (fn, ms) => { n += 1; laufend.set(n, { fn, ms }); return n; },
    clearInterval: (id) => laufend.delete(id),
  };
}

test('Startpruefung: laufende Embed-App -> Warnung und Hinweis, nichts beendet', T, async () => {
  const meldungen = [];
  const warnungen = [];
  const p = starteDirektPruefungen({
    client: { gesundheit: async () => ({ ok: true, serverVersion: '1.2.3' }) },
    prozessListe: async () => ['explorer.exe', 'Rowboat.exe'],
    rendererVersion: '1.2.3',
    timers: falscheUhr(),
    logger: { ...stillerLogger, warn: (x) => warnungen.push(x) },
    melde: (art, text) => meldungen.push([art, text]),
  });
  await p.bereit;
  const embed = meldungen.find(([art]) => art === 'embed-prozess');
  assert.ok(embed && /Embed/.test(embed[1]), JSON.stringify(meldungen));
  assert.ok(warnungen.some((w) => /Embed/.test(w)));
  p.stop();
});

test('Startpruefung: Prozessliste kaputt -> keine Warnung, kein Wurf', T, async () => {
  const meldungen = [];
  const p = starteDirektPruefungen({
    client: { gesundheit: async () => ({ ok: true }) },
    prozessListe: async () => { throw new Error('tasklist fehlt'); },
    timers: falscheUhr(),
    logger: stillerLogger,
    melde: (art, text) => meldungen.push([art, text]),
  });
  await p.bereit;
  assert.ok(!meldungen.some(([art, text]) => art === 'embed-prozess' && text));
  p.stop();
});

test('Gesundheit: beim Start und alle 30 s solange die Ansicht da ist; unerreichbar -> Hinweis, wieder da -> Hinweis weg', T, async () => {
  const meldungen = [];
  const uhr = falscheUhr();
  let antwort = { ok: false, art: 'netz' };
  let aktiv = true;
  let fragen = 0;
  const p = starteDirektPruefungen({
    client: { gesundheit: async () => { fragen += 1; return antwort; } },
    prozessListe: async () => [],
    timers: uhr,
    logger: stillerLogger,
    aktiv: () => aktiv,
    melde: (art, text) => meldungen.push([art, text]),
  });
  await p.bereit;
  assert.equal(fragen, 1);
  const [eintrag] = [...uhr.laufend.values()];
  assert.equal(eintrag.ms, 30_000);
  assert.deepEqual(meldungen.filter(([a]) => a === 'gesundheit').at(-1)[0], 'gesundheit');
  assert.match(meldungen.filter(([a]) => a === 'gesundheit').at(-1)[1], /nicht erreichbar/);
  antwort = { ok: true, serverVersion: '1' };
  await eintrag.fn();
  assert.equal(fragen, 2);
  assert.deepEqual(meldungen.filter(([a]) => a === 'gesundheit').at(-1), ['gesundheit', null]);
  aktiv = false;
  await eintrag.fn();
  assert.equal(fragen, 2, 'ohne Ansicht keine Frage');
  p.stop();
  assert.equal(uhr.laufend.size, 0);
});

test('Gesundheit: ohne Verbindung (keine Fern-Datei usw.) kein Unerreichbar-Hinweis – die Karte zeigt schon den Grund', T, async () => {
  const meldungen = [];
  const p = starteDirektPruefungen({
    client: { gesundheit: async () => ({ ok: false, ohneVerbindung: true }) },
    prozessListe: async () => [],
    timers: falscheUhr(),
    logger: stillerLogger,
    melde: (art, text) => meldungen.push([art, text]),
  });
  await p.bereit;
  assert.ok(!meldungen.some(([a, text]) => a === 'gesundheit' && text));
  p.stop();
});

test('Versionen: Renderer-Build und Kern verschieden -> nur Warnung (einmal), gleich oder unbekannt -> still', T, async () => {
  const lauf = async (rendererVersion, serverVersion) => {
    const warnungen = [];
    const meldungen = [];
    const uhr = falscheUhr();
    const p = starteDirektPruefungen({
      client: { gesundheit: async () => ({ ok: true, serverVersion }) },
      prozessListe: async () => [],
      rendererVersion,
      timers: uhr,
      logger: { ...stillerLogger, warn: (x) => warnungen.push(x) },
      melde: (art, text) => meldungen.push([art, text]),
    });
    await p.bereit;
    await [...uhr.laufend.values()][0].fn();
    p.stop();
    return { warnungen: warnungen.filter((w) => /Version/.test(w)), meldungen };
  };
  const anders = await lauf('1.0.0', '2.0.0');
  assert.equal(anders.warnungen.length, 1);
  assert.match(anders.warnungen[0], /1\.0\.0/);
  assert.match(anders.warnungen[0], /2\.0\.0/);
  assert.ok(!anders.meldungen.some(([a, text]) => a === 'gesundheit' && text), 'nur Warnung, kein Hinweis');
  assert.equal((await lauf('2.0.0', '2.0.0')).warnungen.length, 0);
  assert.equal((await lauf(null, '2.0.0')).warnungen.length, 0);
  assert.equal((await lauf('1.0.0', null)).warnungen.length, 0);
});

// ---------- show-rowboat mit optionaler Space-Id (Verdrahtung in main.js) ----------

test('rowboatSpaceWaehlen: ohne Id nichts; anderer Space baut die Ansicht neu; Fehler nur ins Log; ohne Stapel still', T, () => {
  const { rowboatSpaceWaehlen } = require('./rowboat-modus');
  const t = falscheTeile();
  const stapel = baueRowboatStapel(waehleModus({ VIBEMIND_ROWBOAT_MODUS: 'direkt' }), t.deps);
  let neu = 0;
  const manager = { neuAufbauen: () => { neu += 1; return true; } };
  const warnungen = [];
  const logger = { ...stillerLogger, warn: (x) => warnungen.push(x) };
  assert.deepEqual(rowboatSpaceWaehlen({ stapel, manager, spaceId: undefined, logger }), { space: 'rowboat', neuLaden: false });
  assert.equal(neu, 0);
  assert.equal(rowboatSpaceWaehlen({ stapel, manager, spaceId: 'research', logger }).neuLaden, true);
  assert.equal(neu, 1);
  assert.equal(rowboatSpaceWaehlen({ stapel, manager, spaceId: 'research', logger }).neuLaden, false);
  assert.equal(neu, 1);
  assert.equal(rowboatSpaceWaehlen({ stapel, manager, spaceId: 'roarboot', logger }).space, 'rowboat');
  assert.equal(neu, 2);
  rowboatSpaceWaehlen({ stapel, manager, spaceId: 'video', logger });
  assert.equal(neu, 2);
  assert.equal(warnungen.length, 1);
  // Embed: Space-Wahl gibt es nicht, nur Log
  const e = baueRowboatStapel(waehleModus({}), falscheTeile().deps);
  rowboatSpaceWaehlen({ stapel: e, manager, spaceId: 'ideas', logger });
  assert.equal(neu, 2);
  assert.equal(warnungen.length, 2);
  assert.equal(rowboatSpaceWaehlen({ stapel: null, manager, spaceId: 'ideas', logger }), null);
});
