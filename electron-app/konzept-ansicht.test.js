// Gezeichnete Konzepte im Rowboat-Reiter (konzept-ansicht.js): die reinen Entscheidungen, die Ansicht mit
// Attrappen und das Zusammenspiel mit RowboatManager. Der Beweis im echten Electron: konzept-ansicht-probe.js.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const {
  KonzeptAnsicht, adresseBleibt, KONZEPT_CSP, KONZEPT_PARTITION, KONZEPT_URL, LEISTE_HOEHE, LEISTE_KANAL, LEISTE_STAND, MAX_ZEICHEN,
  TOTER_PROXY, WEB_PREFERENCES, absperren, anfrageErlaubt, konzeptAntwort, leistenAktion, sitzungEinrichten, titelAus,
} = require('./konzept-ansicht');
const RowboatManager = require('./rowboat-manager');

// ---- reine Entscheidungen ----

test('Abschottung der Ansicht: kein Preload, Sandbox, Isolation, kein Node, kein webview, Sitzung nur im Speicher', () => {
  assert.equal(WEB_PREFERENCES.preload, undefined);
  assert.equal(WEB_PREFERENCES.sandbox, true);
  assert.equal(WEB_PREFERENCES.contextIsolation, true);
  assert.equal(WEB_PREFERENCES.nodeIntegration, false);
  assert.equal(WEB_PREFERENCES.nodeIntegrationInSubFrames, false);
  assert.equal(WEB_PREFERENCES.webviewTag, false);
  assert.equal(WEB_PREFERENCES.devTools, false, 'auch ueber den Debug-Port kein Ziel mit Werkzeugen');
  assert.equal(WEB_PREFERENCES.javascript, true, 'das Konzept zeichnet sich mit eigenem Skript');
  assert.equal(WEB_PREFERENCES.partition, KONZEPT_PARTITION);
  assert.ok(!KONZEPT_PARTITION.startsWith('persist:'), 'nichts landet auf der Platte');
  assert.ok(Object.isFrozen(WEB_PREFERENCES));
});

test('nur die eine Konzept-Adresse ist erlaubt; Netz, data:, blob:, file:, app: und Varianten nicht', () => {
  assert.equal(anfrageErlaubt(KONZEPT_URL), true);
  for (const url of [
    'http://127.0.0.1:5555/x', 'https://example.test/', 'ws://127.0.0.1:1/', 'data:text/html,<p>x</p>', 'blob:konzept://ansicht/1',
    'file:///C:/Windows/win.ini', 'app://workspace/knowledge/a.html', 'app://-/index.html', 'konzept://ansicht/andere.html',
    KONZEPT_URL + '?x=1', KONZEPT_URL + '#a', 'konzept://ANSICHT/konzept.html', 'about:blank', '', undefined,
  ]) assert.equal(anfrageErlaubt(url), false, String(url));
});

test('Antwort des Schemas: die Datei aus dem Speicher mit strenger CSP und nosniff; sonst 404 ohne Inhalt', () => {
  const a = konzeptAntwort(KONZEPT_URL, '<p>Erfunden</p>');
  assert.equal(a.status, 200);
  assert.equal(a.body, '<p>Erfunden</p>');
  assert.equal(a.headers['content-security-policy'], KONZEPT_CSP);
  assert.equal(a.headers['x-content-type-options'], 'nosniff');
  assert.equal(a.headers['cache-control'], 'no-store');
  assert.match(KONZEPT_CSP, /^default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts$/);
  assert.doesNotMatch(KONZEPT_CSP, /connect-src|http|\*|'self'/);
  // Sandbox nur mit Skripten: keine Dialoge/Drucken (modals), Downloads, Fenster, Formulare, gleiche Herkunft.
  assert.doesNotMatch(KONZEPT_CSP, /allow-(modals|downloads|popups|forms|same-origin|top-navigation)/);
  assert.equal(a.headers['x-dns-prefetch-control'], 'off');
  for (const [url, html] of [['konzept://ansicht/x.html', '<p>x</p>'], [KONZEPT_URL, null], [KONZEPT_URL + '?a', '<p>x</p>']]) {
    const b = konzeptAntwort(url, html);
    assert.equal(b.status, 404);
    assert.equal(b.body, '');
  }
});

test('toter Proxy auch fuer Loopback; Titel nur aus dem Dateinamen; die Leiste kennt zwei Woerter', () => {
  assert.deepEqual(TOTER_PROXY, { proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' });
  assert.equal(titelAus('knowledge/Konzepte/Quitte.html'), 'Quitte');
  assert.equal(titelAus(''), 'Konzept');
  assert.equal(titelAus('knowledge/' + 'a'.repeat(300) + '.html').length, 120);
  assert.equal(leistenAktion('lesefassung'), 'lesefassung');
  assert.equal(leistenAktion('graph'), 'graph');
  for (const w of ['http://x', 'navigate', '', null, {}]) assert.equal(leistenAktion(w), null);
  assert.equal(LEISTE_HOEHE, 28);
});

// ---- Sitzung und webContents mit Attrappen ----

function fakeSession({ resolve = 'PROXY 127.0.0.1:9' } = {}) {
  const s = {
    calls: [], handlers: {}, cleared: 0, cacheCleared: 0,
    setPermissionCheckHandler: (fn) => { s.handlers.check = fn; },
    setPermissionRequestHandler: (fn) => { s.handlers.request = fn; },
    setDevicePermissionHandler: (fn) => { s.handlers.device = fn; },
    setDisplayMediaRequestHandler: (fn) => { s.handlers.display = fn; },
    webRequest: {
      onBeforeRequest: (fn) => { s.handlers.before = fn; },
      onBeforeSendHeaders: (fn) => { s.handlers.headers = fn; },
    },
    protocol: { handle: (scheme, fn) => { s.handlers.protocol = [scheme, fn]; }, isProtocolHandled: () => false, unhandle() {} },
    setProxy: async (cfg) => { s.calls.push(['proxy', cfg]); },
    resolveProxy: async (url) => { s.calls.push(['resolve', url]); return resolve; },
    clearStorageData: async (opt) => { s.cleared += 1; s.geleert = opt; },
    clearCache: async () => { s.cacheCleared += 1; },
    on: (name, fn) => { s.handlers['on:' + name] = fn; },
  };
  return s;
}

test('Sitzung: alle Rechte abgelehnt, Anfragen gefiltert, Kopfzeilen ohne Schluessel, Proxy bestaetigt', async () => {
  const ses = fakeSession();
  let html = '<p>x</p>';
  assert.equal(await sitzungEinrichten(ses, () => html), true);
  assert.equal(ses.handlers.check(null, 'media'), false);
  for (const p of ['media', 'notifications', 'geolocation', 'clipboard-read', 'clipboard-sanitized-write', 'display-capture']) {
    let antwort;
    ses.handlers.request(null, p, (ok) => { antwort = ok; });
    assert.equal(antwort, false, p);
  }
  assert.equal(ses.handlers.device(), false);
  let display;
  ses.handlers.display({}, (r) => { display = r; });
  assert.deepEqual(display, {}, 'kein Bildschirm');
  const vor = (url) => new Promise((r) => ses.handlers.before({ url }, r));
  assert.deepEqual(await vor(KONZEPT_URL), { cancel: false });
  assert.deepEqual(await vor('http://127.0.0.1:5555/'), { cancel: true });
  assert.deepEqual(await vor('data:text/html,x'), { cancel: true });
  const kopf = await new Promise((r) => ses.handlers.headers({ url: KONZEPT_URL, requestHeaders: { Authorization: 'Bearer x', Cookie: 'a=b', 'X-Laura-Token': 't', Accept: '*/*' } }, r));
  assert.deepEqual(kopf, { requestHeaders: { Accept: '*/*' } });
  assert.deepEqual(await new Promise((r) => ses.handlers.headers({ url: 'http://x.test/', requestHeaders: {} }, r)), { cancel: true });
  assert.deepEqual(ses.calls, [['proxy', TOTER_PROXY], ['resolve', 'http://127.0.0.1:1/']]);
  const download = ereignis();
  let abgebrochen = false;
  ses.handlers['on:will-download'](download, { cancel: () => { abgebrochen = true; } });
  assert.equal(download.verhindert, true, 'kein Download');
  assert.equal(abgebrochen, true);
  const [scheme, handler] = ses.handlers.protocol;
  assert.equal(scheme, 'konzept');
  const res = await handler({ url: KONZEPT_URL });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<p>x</p>');
  assert.equal(res.headers.get('content-security-policy'), KONZEPT_CSP);
  html = null;
  assert.equal((await handler({ url: KONZEPT_URL })).status, 404, 'nach dem Schliessen ist nichts mehr da');
});

test('Sitzung: steht der Proxy nicht nachweislich, ist das Ergebnis false (fail-closed)', async () => {
  assert.equal(await sitzungEinrichten(fakeSession({ resolve: 'DIRECT' }), () => ''), false);
});

function fakeWebContents() {
  const wc = new EventEmitter();
  wc.openHandler = null;
  wc.policy = null;
  wc.setWindowOpenHandler = (fn) => { wc.openHandler = fn; };
  wc.setWebRTCIPHandlingPolicy = (p) => { wc.policy = p; };
  wc.stumm = false;
  wc.setAudioMuted = (m) => { wc.stumm = m; };
  return wc;
}
function ereignis() { return { verhindert: false, preventDefault() { this.verhindert = true; } }; }

test('webContents: keine Navigation, keine Umleitung, kein Gast, keine Fenster, WebRTC nur per Proxy', () => {
  const wc = fakeWebContents();
  const fremd = [];
  absperren(wc, { onFremdeAdresse: (u) => fremd.push(u) });
  for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
    const e = ereignis();
    wc.emit(name, e, 'http://127.0.0.1:5555/');
    assert.equal(e.verhindert, true, name);
  }
  const haupt = { ...ereignis(), isMainFrame: true };
  wc.emit('will-frame-navigate', haupt);
  assert.equal(haupt.verhindert, true, 'Hauptrahmen');
  // Unterrahmen: CSP und Anfragen-Filter lassen ihn nicht laden; ein hier verhinderter erster Ladevorgang
  // liesse das Laden der Seite nie fertig werden (im echten Electron gesehen).
  const unter = { ...ereignis(), isMainFrame: false };
  wc.emit('will-frame-navigate', unter);
  assert.equal(unter.verhindert, false, 'Unterrahmen');
  assert.deepEqual(wc.openHandler({ url: 'http://x.test/' }), { action: 'deny' });
  assert.equal(wc.policy, 'disable_non_proxied_udp');
  assert.equal(wc.stumm, true, 'kein Ton');
  wc.emit('did-start-navigation', { url: KONZEPT_URL, isMainFrame: true }, KONZEPT_URL, false, true);
  wc.emit('did-start-navigation', { url: 'http://127.0.0.1:5555/iframe', isMainFrame: false }, 'http://127.0.0.1:5555/iframe', false, false);
  wc.emit('did-start-navigation', { url: 'data:text/html,x', isMainFrame: true }, 'data:text/html,x', false, true);
  wc.emit('did-start-navigation', { url: 'http://127.0.0.1:5555/', isMainFrame: true });
  assert.deepEqual(fremd, ['data:text/html,x', 'http://127.0.0.1:5555/'], 'nur der Hauptrahmen, beide Formen');
  // Sprungmarke im Dokument bleibt; dieselbe Adresse als neue Seite oder ein anderer Pfad per pushState nicht.
  wc.emit('did-start-navigation', { url: KONZEPT_URL + '#abschnitt', isMainFrame: true, isSameDocument: true }, KONZEPT_URL + '#abschnitt', true, true);
  wc.emit('did-start-navigation', { url: KONZEPT_URL + '#b', isMainFrame: true, isSameDocument: true });
  assert.equal(fremd.length, 2, 'Sprungmarken schliessen nicht');
  wc.emit('did-start-navigation', { url: 'konzept://ansicht/anders', isMainFrame: true }, 'konzept://ansicht/anders', true, true);
  wc.emit('did-start-navigation', { url: KONZEPT_URL + '#neu', isMainFrame: true }, KONZEPT_URL + '#neu', false, true);
  assert.deepEqual(fremd.slice(2), ['konzept://ansicht/anders', KONZEPT_URL + '#neu']);
});

test('Sprungmarken: nur im selben Dokument und nur auf der einen Adresse', () => {
  assert.equal(adresseBleibt(KONZEPT_URL, false), true);
  assert.equal(adresseBleibt(KONZEPT_URL + '#a', true), true);
  assert.equal(adresseBleibt(KONZEPT_URL + '#', true), true);
  assert.equal(adresseBleibt(KONZEPT_URL + '#a', false), false);
  assert.equal(adresseBleibt(KONZEPT_URL + '?x#a', true), false);
  assert.equal(adresseBleibt('konzept://ansicht/x.html#a', true), false);
  assert.equal(adresseBleibt('http://127.0.0.1/#' + KONZEPT_URL, true), false);
  assert.equal(adresseBleibt(undefined, true), false);
});

// ---- die Ansicht ----

function fakeElectron() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.bounds = null;
      this.webContents = fakeWebContents();
      this.webContents.loads = [];
      this.webContents.sent = [];
      this.webContents.closed = false;
      this.webContents.ipcOn = new Map();
      this.webContents.ipc = { on: (ch, fn) => this.webContents.ipcOn.set(ch, fn) };
      this.webContents.loadURL = async (url) => {
        this.webContents.loads.push(url);
        if (FakeBrowserView.beimLaden) await FakeBrowserView.beimLaden();
        if (FakeBrowserView.ladeFehler) throw new Error('ERR_FAILED');
      };
      this.webContents.loadFile = async (f) => { this.webContents.loads.push(f); };
      this.webContents.send = (ch, p) => this.webContents.sent.push([ch, p]);
      this.webContents.close = () => { this.webContents.closed = true; };
      this.webContents.isDestroyed = () => this.webContents.closed;
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
  }
  const ses = fakeSession();
  const session = { fromPartition: (p) => { session.partition = p; return ses; } };
  const win = {
    attached: [],
    addBrowserView(v) { this.attached.push(v); },
    removeBrowserView(v) { this.attached = this.attached.filter((x) => x !== v); },
    isDestroyed: () => false,
  };
  return { views, FakeBrowserView, ses, session, win };
}
const ruhig = { warn() {}, info() {} };

test('Ansicht: zeichnet die eine Datei, Leiste darueber, Titel als Text, Grenzen 28 px tiefer', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig, leisteDatei: 'L.html', leistePreload: 'L.js' });
  assert.deepEqual(await k.zeigen({ mainWindow: e.win, pfad: 'knowledge\\Konzepte\\Quitte.html', html: '<p>Erfunden</p>' }), { gezeigt: true });
  assert.equal(e.session.partition, KONZEPT_PARTITION);
  const [leiste, view] = e.views;
  assert.equal(leiste.options.webPreferences.preload, 'L.js');
  assert.equal(view.options.webPreferences.preload, undefined);
  assert.deepEqual(view.webContents.loads, [KONZEPT_URL]);
  assert.deepEqual(e.win.attached, [leiste, view]);
  assert.deepEqual(leiste.webContents.sent.at(-1), [LEISTE_STAND, { titel: 'Quitte', notiz: false, video: false, eingepasst: false }], 'ohne Kasten kein Notiz-Knopf');
  assert.equal(k.pfad, 'knowledge/Konzepte/Quitte.html');
  k.setBounds({ x: 0, y: 75, width: 1200, height: 725 });
  assert.deepEqual(leiste.bounds, { x: 0, y: 75, width: 1200, height: 28 });
  assert.deepEqual(view.bounds, { x: 0, y: 103, width: 1200, height: 697 });
  assert.equal(view.webContents.policy, 'disable_non_proxied_udp');
});

test('Ansicht: abgelehnter Pfad, leere oder zu grosse Datei, Proxy nicht bestaetigt, Ladefehler – nichts bleibt offen', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/../config/a.html', html: '<p>x</p>' }), /Pfad abgelehnt/);
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Kanal/a.html', html: '<p>x</p>' }), /Pfad abgelehnt/);
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '' }), /Leere/);
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: 'x'.repeat(MAX_ZEICHEN + 1) }), /zu gross/);
  assert.equal(e.views.length, 0);
  e.FakeBrowserView.ladeFehler = true;
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '<p>x</p>' }), /nicht geladen/);
  assert.equal(k.offen(), false);
  assert.deepEqual(e.win.attached, []);
  e.FakeBrowserView.ladeFehler = false;

  const e2 = fakeElectron();
  e2.ses.resolveProxy = async () => 'DIRECT';
  const k2 = new KonzeptAnsicht({ BrowserView: e2.FakeBrowserView, session: e2.session, logger: ruhig });
  await assert.rejects(k2.zeigen({ mainWindow: e2.win, pfad: 'knowledge/a.html', html: '<p>x</p>' }), /Abschottung nicht bestaetigt/);
  assert.equal(e2.views.length, 0, 'ohne Abschottung wird keine Ansicht gebaut');
});

// 28.12.2026, laufende App (Electron 33): clearStorageData() ohne Auswahl kam nie zurueck, weil der Shader-Speicher
// haengen blieb. Damit stand die Reihe schon vor dem ersten Konzept, und „Wird gezeichnet …“ blieb stehen.
test('Ansicht: haengt das Leeren des Shader-Speichers, wird trotzdem gezeichnet', async () => {
  const e = fakeElectron();
  const nie = new Promise(() => {});
  e.ses.clearStorageData = (opt) => (!opt || !opt.storages || opt.storages.includes('shadercache') ? nie : Promise.resolve());
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  assert.deepEqual(await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/A.html', html: '<p>a</p>' }), { gezeigt: true });
  assert.deepEqual(await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/B.html', html: '<p>b</p>' }), { gezeigt: true });
  assert.equal(k.offen(), true);
});

test('Ansicht: antwortet das Leeren gar nicht, geht es nach der Frist mit einer Warnung weiter', async () => {
  const e = fakeElectron();
  e.ses.clearStorageData = () => new Promise(() => {});
  const warnungen = [];
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, leerenFrist: 20, logger: { warn: (m) => warnungen.push(m) } });
  assert.deepEqual(await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/A.html', html: '<p>a</p>' }), { gezeigt: true });
  assert.match(warnungen.join(' '), /Speicher nicht geleert/);
});

test('Ansicht: geleert wird alles, was ein Konzept ablegen koennte', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/A.html', html: '<p>a</p>' });
  assert.deepEqual([...e.ses.geleert.storages].sort(),
    ['cachestorage', 'cookies', 'filesystem', 'indexdb', 'localstorage', 'serviceworkers', 'websql']);
});

test('Ansicht: schliessen nimmt ab, schliesst den Renderer und leert den Speicher; fremde Adresse schliesst', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '<p>x</p>' });
  const view = e.views[1];
  const vorher = [e.ses.cleared, e.ses.cacheCleared];
  await k.schliessen();
  assert.equal(k.offen(), false);
  assert.equal(view.webContents.closed, true);
  assert.deepEqual(e.win.attached, []);
  assert.deepEqual([e.ses.cleared, e.ses.cacheCleared], [vorher[0] + 1, vorher[1] + 1], 'auch vor jedem Oeffnen geleert');
  assert.equal(k.html, null);
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/b.html', html: '<p>y</p>' });
  const zweite = e.views[2];
  assert.notEqual(zweite, view, 'jedes Oeffnen ein neuer Renderer');
  zweite.webContents.emit('did-start-navigation', { url: 'http://127.0.0.1:5555/', isMainFrame: true }, 'http://127.0.0.1:5555/', false, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(k.offen(), false);
  assert.equal(zweite.webContents.closed, true);
});

test('Leiste: nur zwei Aktionen, mit dem geprueften Pfad; anderes wird ignoriert', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig, onAktion: (a, p) => aktionen.push([a, p]) });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '<p>x</p>' });
  const kanal = e.views[0].webContents.ipcOn.get(LEISTE_KANAL);
  kanal({}, 'graph');
  kanal({}, 'lesefassung');
  kanal({}, 'http://x.test/');
  kanal({}, { url: 'x' });
  kanal({ senderFrame: { name: 'fremd' } }, 'graph');
  assert.deepEqual(aktionen, [['graph', 'knowledge/a.html'], ['lesefassung', 'knowledge/a.html']], 'fremder Rahmen zaehlt nicht');
});

test('Ansicht: zwei gleichzeitige Aufrufe (Doppelklick) – hintereinander, am Ende genau eine Ansicht', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  const [a, b] = await Promise.all([
    k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '<p>a</p>' }),
    k.zeigen({ mainWindow: e.win, pfad: 'knowledge/b.html', html: '<p>b</p>' }),
  ]);
  assert.deepEqual([a, b], [{ gezeigt: true }, { gezeigt: true }]);
  const konzepte = e.views.filter((v) => v.options.webPreferences.partition === KONZEPT_PARTITION);
  assert.equal(konzepte.length, 2);
  assert.equal(konzepte[0].webContents.closed, true, 'die erste ist zu');
  assert.equal(konzepte[1].webContents.closed, false);
  assert.deepEqual(e.win.attached.filter((v) => konzepte.includes(v)), [konzepte[1]], 'nur eine haengt am Fenster');
  assert.equal(k.pfad, 'knowledge/b.html');
  // Ein Ereignis der alten Ansicht schliesst die neue nicht.
  konzepte[0].webContents.emit('render-process-gone', {}, { reason: 'killed' });
  assert.equal(k.offen(), true);
});

test('Ansicht: waehrend des Ladens geschlossen – nicht als gezeigt gemeldet, nichts bleibt', async () => {
  const e = fakeElectron();
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig });
  e.FakeBrowserView.beimLaden = () => k.schliessen();
  await assert.rejects(k.zeigen({ mainWindow: e.win, pfad: 'knowledge/a.html', html: '<p>a</p>' }), /inzwischen geschlossen/);
  e.FakeBrowserView.beimLaden = null;
  assert.equal(k.offen(), false);
  assert.deepEqual(e.win.attached, []);
});

// ---- RowboatManager ----

function rowboatHarness({ connected = true } = {}) {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.bounds = null;
      this.ipcHandlers = new Map();
      this.scripts = [];
      this.webContents = {
        on() {}, setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {},
        loadURL: async () => {}, loadFile: async () => {},
        executeJavaScript: async (s) => { this.scripts.push(s); },
        mainFrame: { name: 'haupt' },
        ipc: { handle: (ch, fn) => this.ipcHandlers.set(ch, fn), removeHandler: (ch) => this.ipcHandlers.delete(ch) },
      };
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
  }
  const mainWindow = {
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const client = new EventEmitter();
  client.connected = connected;
  client.info = connected ? { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' } : null;
  client.invokeChannels = connected ? ['workspace:readFile'] : [];
  client.calls = [];
  client.datei = { data: '<p>Erfunden</p>' };
  client.stat = { kind: 'file', size: 15, mtimeMs: 0, ctimeMs: 0, isSymlink: false };
  client.invoke = async (ch, args) => { client.calls.push([ch, args]); return ch === 'workspace:stat' ? client.stat : client.datei; };
  client.showApp = () => true;
  const konzept = {
    gezeigt: [], geschlossen: 0, istOffen: false, bounds: null, onAktion: null, fehler: null,
    async zeigen(a) { if (this.fehler) throw this.fehler; this.gezeigt.push(a); this.istOffen = true; return { gezeigt: true }; },
    async schliessen() { this.geschlossen += 1; this.istOffen = false; },
    async destroy() { this.istOffen = false; },
    offen() { return this.istOffen; }, verbergen() {},
    setBounds(b) { this.bounds = b; },
  };
  const r = new RowboatManager(mainWindow, { BrowserView: FakeBrowserView, shell: { openExternal: async () => {} }, dialog: {}, client, konzeptAnsicht: konzept, overlayDeps: { logger: ruhig } });
  return { r, views, client, konzept, mainWindow };
}

test('Rowboat: Gezeichnet liest die Datei ueber den Zugang und zeigt sie ueber dem Reiter', async () => {
  const h = rowboatHarness();
  h.r.show();
  await h.r.overlayReady;
  const handler = h.views[0].ipcHandlers.get('konzept:gezeichnetZeigen');
  assert.deepEqual(await handler({ senderFrame: h.views[0].webContents.mainFrame }, { path: 'knowledge\\Konzepte\\Quitte.html' }), { gezeigt: true });
  assert.deepEqual(h.client.calls, [
    ['workspace:stat', { path: 'knowledge/Konzepte/Quitte.html' }],
    ['workspace:readFile', { path: 'knowledge/Konzepte/Quitte.html', encoding: 'utf8' }],
  ]);
  assert.equal(h.konzept.gezeigt[0].pfad, 'knowledge/Konzepte/Quitte.html');
  assert.equal(h.konzept.gezeigt[0].html, '<p>Erfunden</p>');
  assert.equal(h.konzept.gezeigt[0].mainWindow, h.mainWindow);
  assert.deepEqual(h.konzept.bounds, { x: 0, y: 75, width: 1200, height: 725 }, 'dieselbe Flaeche wie der Reiter');
});

test('Rowboat: Reiter verborgen wartet; Datei nicht lesbar oder Ansicht scheitert – Fehler an die Lesefassung', async () => {
  const h = rowboatHarness();
  assert.deepEqual(await h.r.konzeptZeigen('knowledge/a.html'), { gezeigt: false });
  assert.deepEqual(h.client.calls, [], 'verborgen: nichts gelesen');
  h.r.show();
  h.client.datei = null;
  await assert.rejects(h.r.konzeptZeigen('knowledge/a.html'), /nicht gelesen/);
  h.client.datei = { data: '<p>x</p>' };
  h.konzept.fehler = new Error('Abschottung nicht bestaetigt');
  await assert.rejects(h.r.konzeptZeigen('knowledge/a.html'), /Abschottung/);
});

test('Rowboat: erst stat, dann lesen – zu gross, Verknuepfung oder Ordner wird gar nicht gelesen', async () => {
  for (const [stat, fehler] of [
    [{ kind: 'file', size: MAX_ZEICHEN + 1 }, /zu gross/],
    [{ kind: 'file', size: 10, isSymlink: true }, /Keine Datei/],
    [{ kind: 'dir', size: 0 }, /Keine Datei/],
    [null, /Keine Datei/],
    [{ kind: 'file' }, /zu gross/],
  ]) {
    const h = rowboatHarness();
    h.r.show();
    h.client.stat = stat;
    await assert.rejects(h.r.konzeptZeigen('knowledge/a.html'), fehler, JSON.stringify(stat));
    assert.deepEqual(h.client.calls.map((c) => c[0]), ['workspace:stat'], 'nicht gelesen');
    assert.equal(h.konzept.gezeigt.length, 0);
  }
});

test('Rowboat: show() und Verbindungsverlust schliessen ein offenes Konzept zuerst', async () => {
  const h = rowboatHarness();
  h.r.show();
  await h.r.konzeptZeigen('knowledge/a.html');
  h.r.show();
  assert.equal(h.konzept.geschlossen, 1, 'show');
  await h.r.konzeptZeigen('knowledge/a.html');
  h.client.connected = false;
  h.client.emit('disconnected');
  assert.equal(h.konzept.geschlossen, 2, 'disconnected');
});

test('Rowboat: anderer Reiter (hide) schliesst das Konzept; Lesefassung schliesst; Graph geht an Rowboats Oberflaeche', async () => {
  const h = rowboatHarness();
  h.r.show();
  await h.r.konzeptZeigen('knowledge/a.html');
  h.r.hide();
  assert.equal(h.konzept.geschlossen, 1);
  h.r.show();
  await h.r.konzeptZeigen('knowledge/a.html');
  h.konzept.onAktion('lesefassung', 'knowledge/a.html');
  assert.equal(h.konzept.geschlossen, 2);
  assert.deepEqual(h.views[0].scripts, []);
  await h.r.konzeptZeigen('knowledge/Konzepte/Quitte.html');
  h.konzept.onAktion('graph', 'knowledge/Konzepte/Quitte.html');
  assert.equal(h.konzept.geschlossen, 3);
  assert.deepEqual(h.views[0].scripts, [
    `window.dispatchEvent(new CustomEvent('rowboat:show-in-graph', { detail: { path: "knowledge/Konzepte/Quitte.html" } }))`,
  ]);
});

test('Rowboat ohne Konzept-Ansicht: gezeigt false (die Lesefassung bleibt still)', async () => {
  const h = rowboatHarness();
  const r = new RowboatManager(h.mainWindow, { BrowserView: h.r.BrowserView, shell: {}, dialog: {}, client: h.client, overlayDeps: { logger: ruhig } });
  r.show();
  assert.deepEqual(await r.konzeptZeigen('knowledge/a.html'), { gezeigt: false });
});
