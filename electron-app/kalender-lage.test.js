const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const RowboatManager = require('./rowboat-manager');

const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const ZUGANG = { url: 'https://sales.example.test/', origins: ['https://sales.example.test'], partition: 'persist:space-sales', koepfe() {} };

function aufbau({ mitKalender = true, info = {} } = {}) {
  const gesendet = [];
  const views = [];
  class BrowserView {
    constructor(optionen) {
      this.optionen = optionen;
      this.handler = new Map();
      this.hoerer = {};
      this.webContents = {
        on: (n, fn) => { (this.hoerer[n] ||= []).push(fn); }, setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, close() {},
        send: (kanal, p) => gesendet.push([kanal, p]), loadURL: async () => {}, loadFile: async () => {}, executeJavaScript: async () => {}, mainFrame: {},
        ipc: { handle: (k, fn) => this.handler.set(k, fn), removeHandler: (k) => this.handler.delete(k) },
      };
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
  }
  const mainWindow = {
    groesse: { x: 0, y: 0, width: 1200, height: 800 }, on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {},
    isDestroyed: () => false, getContentBounds() { return this.groesse; }, webContents: { send() {} },
  };
  const client = new EventEmitter();
  Object.assign(client, { connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js', ...info }, invokeChannels: [], showApp: () => true, invoke: async () => null });
  const k = {
    auftrag: null, geoeffnet: 0, geschlossen: 0, bounds: null, verborgen: null, verborgenJe: [],
    oeffnen(a) { this.auftrag = a; this.geoeffnet += 1; a.melden('laedt'); }, offen() { return this.auftrag !== null; }, bereit() { return this.auftrag !== null; },
    setBounds(b) { this.bounds = b; }, verbergen(ja) { this.verborgen = ja; this.verborgenJe.push(ja); },
    schliessen() { if (this.auftrag) this.geschlossen += 1; this.auftrag = null; },
  };
  const lage = { zugang: ZUGANG, reiter: 0 };
  const r = new RowboatManager(mainWindow, {
    BrowserView, shell: { openExternal: async () => { throw new Error('nie in den Browser'); } }, dialog: {}, client, overlayDeps: { logger: { warn() {}, info() {} } },
    ...(mitKalender ? { kalender: { ansicht: k, zugang: () => lage.zugang, reiter: async () => { lage.reiter += 1; return true; } } } : {}),
  });
  r.show();
  const staende = () => gesendet.filter(([n]) => n === 'kalender:stand').map(([, p]) => p.stand);
  const fehler = (wort) => { const { melden } = k.auftrag; k.schliessen(); melden(wort); };
  return { r, client, k, lage, mainWindow, views, staende, fehler };
}

test('sichtbar öffnet und legt genau auf den Bereich, um den Kopf der App versetzt; weitere Meldungen laden nicht neu', () => {
  const h = aufbau();
  assert.equal(h.r.kalenderLage('sichtbar', FLAECHE), true);
  assert.equal(h.k.auftrag.zugang, ZUGANG);
  assert.deepEqual(h.k.bounds, { x: 272, y: 155, width: 900, height: 600 });
  h.r.kalenderLage('sichtbar', { ...FLAECHE, x: 400, width: 700 });
  assert.deepEqual(h.k.bounds, { x: 400, y: 155, width: 700, height: 600 });
  h.r.kalenderLage('verdeckt', null);
  assert.deepEqual([h.k.verborgen, h.k.offen()], [true, true]);
  h.r.updateBounds();
  assert.equal(h.k.verborgen, true, 'auch über eine Größenänderung hinweg');
  h.r.kalenderLage('sichtbar', FLAECHE);
  assert.deepEqual([h.k.verborgen, h.k.geoeffnet], [false, 1]);
  assert.deepEqual(h.staende(), ['laedt']);
  h.r.kalenderLage('weg', null);
  assert.equal(h.k.geschlossen, 1);
});

test('beginnt der Bereich verdeckt, liegt der Kalender nie über dem ganzen Reiter', () => {
  const h = aufbau();
  h.r.kalenderLage('verdeckt', null);
  h.r.updateBounds();
  assert.equal(h.k.bounds, null);
  assert.ok(!h.k.verborgenJe.includes(false));
  h.r.kalenderLage('sichtbar', FLAECHE);
  assert.deepEqual(h.k.bounds, { x: 272, y: 155, width: 900, height: 600 });
});

test('Reiter verlassen schließt; beim Zurückkommen öffnet er ohne neue Meldung von Rowboat', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.r.hide();
  assert.equal(h.k.offen(), false);
  h.r.kalenderLage('sichtbar', { ...FLAECHE, width: 500 });
  assert.equal(h.k.offen(), false, 'eine Seite im Hintergrund öffnet nichts');
  h.r.show();
  assert.equal(h.k.geoeffnet, 2);
  assert.equal(h.k.bounds.width, 500);
  h.r.hide();
  h.r.kalenderLage('weg', null);
  h.r.show();
  assert.equal(h.k.geoeffnet, 2, 'inzwischen woanders in Rowboat');
});

test('Rowboat lädt sich neu oder verliert die Verbindung: schließen und vergessen', () => {
  for (const was of [(h) => h.views[0].hoerer['did-navigate'].forEach((fn) => fn()), (h) => { h.client.connected = false; h.client.emit('disconnected'); }, (h) => h.r.destroy()]) {
    const h = aufbau();
    h.r.kalenderLage('sichtbar', FLAECHE);
    was(h);
    assert.equal(h.k.offen(), false);
    h.r.updateBounds();
    assert.equal(h.k.geoeffnet, 1);
  }
});

test('nach einem Neuladen von Rowboat öffnet auch ein Reiterwechsel nichts, bis Rowboat seinen Bereich wieder meldet', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.views[0].hoerer['did-navigate'].forEach((fn) => fn());
  h.r.hide();
  h.r.show();
  assert.deepEqual([h.k.offen(), h.k.geoeffnet], [false, 1]);
  h.r.kalenderLage('sichtbar', FLAECHE);
  assert.equal(h.k.geoeffnet, 2);
});

test('show(): erst den Kalender schließen, dann die Ansicht setzen, dann sichtbar wieder öffnen', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const folge = [];
  const { oeffnen, schliessen } = h.k;
  h.k.oeffnen = function (a) { folge.push(`öffnen, sichtbar ${h.r.isVisible}`); oeffnen.call(this, a); };
  h.k.schliessen = function () { folge.push('schließen'); schliessen.call(this); };
  h.mainWindow.setBrowserView = (view) => folge.push(view ? 'setzen' : 'abnehmen');
  h.r.show();
  assert.deepEqual(folge, ['schließen', 'setzen', 'öffnen, sichtbar true'], 'schon vorn');
  h.r.hide();
  folge.length = 0;
  h.r.show();
  assert.deepEqual(folge, ['schließen', 'setzen', 'öffnen, sichtbar true'], 'nach dem Verlassen des Reiters');
});

test('wirft die Frage nach dem Zugang: nicht erreichbar, im Protokoll ein fester Satz ohne Adresse', (t) => {
  const h = aufbau();
  h.r.kalender.zugang = () => { throw new Error('kaputt https://sales.example.test/geheim'); };
  const zeilen = [];
  const schreiben = t.mock.method(process.stdout, 'write', (text) => { zeilen.push(String(text)); return true; });
  try { h.r.kalenderLage('sichtbar', FLAECHE); } finally { schreiben.mock.restore(); }
  assert.deepEqual([h.k.geoeffnet, h.staende()], [0, ['nicht-erreichbar']]);
  assert.equal(zeilen.length, 1);
  assert.match(zeilen[0], /Zugang zum Kalender nicht geprueft/);
  assert.doesNotMatch(zeilen[0], /kaputt|example/);
});

test('lädt nach da (Strg+R im Kalender): das Wort geht an Rowboat, nichts öffnet neu, danach liegt er wieder da', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const { melden, legen } = h.k.auftrag;
  melden('da');
  legen();
  melden('laedt');
  h.r.updateBounds();
  h.r.kalenderLage('sichtbar', { ...FLAECHE, width: 700 });
  assert.deepEqual([h.k.geoeffnet, h.k.geschlossen, h.k.bounds.width], [1, 0, 700]);
  melden('da');
  legen();
  assert.equal(h.k.verborgen, false);
  assert.deepEqual(h.staende(), ['laedt', 'da', 'laedt', 'da']);
});

test('ein Fehler bleibt stehen, bis jemand etwas tut', async () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.fehler('nicht-erreichbar');
  h.r.kalenderLage('sichtbar', { ...FLAECHE, x: 300 });
  h.r.updateBounds();
  assert.equal(h.k.geoeffnet, 1);
  assert.deepEqual(h.staende(), ['laedt', 'nicht-erreichbar']);
  assert.equal(await h.r.kalenderAktion('erneut'), true);
  assert.equal(h.k.geoeffnet, 2);
  h.fehler('anmelden');
  assert.equal(await h.r.kalenderAktion('in-sales'), true);
  assert.equal(h.lage.reiter, 1);
  h.r.hide();
  h.r.show();
  assert.equal(h.k.geoeffnet, 3, 'nach dem Anmelden im Sales-Reiter');
  h.fehler('kein-zugang');
  h.r.kalenderLage('weg', null);
  h.r.kalenderLage('sichtbar', FLAECHE);
  assert.equal(h.k.geoeffnet, 4);
});

test('Markenwechsel: schließen, neu laden; ohne Zugang nur der Satz', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.r.kalenderNeuPruefen({ marke: true });
  assert.deepEqual([h.k.geschlossen, h.k.geoeffnet], [1, 2]);
  h.lage.zugang = { stand: 'andere-marke' };
  h.r.kalenderNeuPruefen({ marke: true });
  assert.equal(h.k.offen(), false);
  assert.equal(h.staende().at(-1), 'andere-marke');
  h.lage.zugang = ZUGANG;
  h.r.kalenderNeuPruefen({ marke: true });
  assert.equal(h.k.geoeffnet, 3, 'zurück bei der ersten Marke, auch nach einem Fehler');
});

test('nur ein Recht fällt weg: schließen, wenn es Sales trifft, sonst weiterlaufen', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.r.kalenderNeuPruefen();
  assert.deepEqual([h.k.geschlossen, h.k.geoeffnet], [0, 1]);
  h.lage.zugang = { stand: 'kein-zugang' };
  h.r.kalenderNeuPruefen();
  assert.equal(h.k.offen(), false);
  assert.equal(h.staende().at(-1), 'kein-zugang');
});

test('ein Sprung aus dem Kalender geht in den Reiter oder wird verworfen, nie in den Browser', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const gegangen = [];
  h.r._zumSpaceReiter = (url) => { gegangen.push(url); return false; };
  h.k.auftrag.sprung('https://sales.example.test/kontakte/7');
  assert.deepEqual(gegangen, ['https://sales.example.test/kontakte/7']);
});

test('Startargument in beiden Betriebsarten; ohne Kalender alles wie bisher', () => {
  const argumente = (h) => h.views[0].optionen.webPreferences.additionalArguments;
  assert.deepEqual(argumente(aufbau()), ['--vibemind-kalender']);
  assert.deepEqual(argumente(aufbau({ info: { zusatzArgumente: ['--vibemind-haken=x'] } })), ['--vibemind-haken=x', '--vibemind-kalender']);
  assert.deepEqual(argumente(aufbau({ mitKalender: false })), []);
  assert.deepEqual(argumente(aufbau({ mitKalender: false, info: { zusatzArgumente: ['--vibemind-haken=x'] } })), ['--vibemind-haken=x']);
  const ohne = aufbau({ mitKalender: false });
  assert.equal(ohne.r.kalenderLage('sichtbar', FLAECHE), false);
  assert.doesNotThrow(() => { ohne.r.kalenderNeuPruefen({ marke: true }); ohne.r.hide(); ohne.r.show(); ohne.r.destroy(); });
  assert.deepEqual(ohne.staende(), []);
  const h = aufbau();
  h.client.emit('connected');
  assert.equal(h.views.length, 1, 'eine neue Verbindung baut die Ansicht nicht unnötig neu');
});

test('ein Sprung nimmt nur den Sales-Reiter, nicht den eines anderen Spaces', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const auf = [];
  h.r._spaceLink = { finden: (url) => ({ id: new URL(url).hostname.split('.')[0], pfad: '/x' }), oeffnen: (id, pfad) => { auf.push([id, pfad]); return true; } };
  h.k.auftrag.sprung('https://marketing.example.test/x');
  assert.deepEqual(auf, []);
  h.k.auftrag.sprung('https://sales.example.test/x');
  assert.deepEqual(auf, [['sales', '/x']]);
});

test('jede Meldung wird angenommen, auch wenn nur ein Wort kam oder der Reiter verborgen ist; das Wort kommt einmal', () => {
  const h = aufbau();
  h.lage.zugang = { stand: 'andere-marke' };
  assert.equal(h.r.kalenderLage('sichtbar', FLAECHE), true);
  assert.equal(h.r.kalenderLage('verdeckt', null), true);
  assert.deepEqual([h.k.geoeffnet, h.staende()], [0, ['andere-marke']]);
  h.r.hide();
  assert.equal(h.r.kalenderLage('sichtbar', FLAECHE), true);
  assert.equal(h.r.kalenderLage('weg', null), true);
});

test('ein spätes Wort einer schon ersetzten Ansicht bleibt ohne Wirkung', () => {
  const h = aufbau();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const { melden } = h.k.auftrag;
  h.r.kalenderNeuPruefen({ marke: true });
  melden('nicht-erreichbar');
  assert.deepEqual(h.staende(), ['laedt', 'laedt']);
  h.r.hide();
  h.r.show();
  assert.equal(h.k.geoeffnet, 3);
});

test('main.js: der Kalender hängt nur mit seiner Einstellung an Rowboat; ohne sie bekommt es wie zuvor keinen', () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.match(main, /\n\s+const kalenderDabei = kalenderAn\(process\.env, \{ anmeldung: anmeldung\.an \}\);\s+rowboatManager = new RowboatManager\(mainWindow, \{/);
  const start = main.indexOf('...(kalenderDabei ? {');
  assert.ok(start > main.indexOf('rowboatManager = new RowboatManager(mainWindow, {'));
  const teil = main.slice(start, main.indexOf('...(rowboatStapel.modus', start)).replace(/\s*\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(teil, [
    '...(kalenderDabei ? { kalender: {',
    'ansicht: new KalenderAnsicht({ BrowserView, logger: console }),',
    "zugang: () => (externalSpaces ? externalSpaces.zweiteAnsicht('sales') : { stand: 'nicht-erreichbar' }),",
    "reiter: async () => bringExternalSpaceToFront('sales', '/kalender') || ERGEBNIS_WEGE.space('sales'),",
    'link: { finden: (url) => (externalSpaces ? externalSpaces.reiterFuerKalender(url) : null),',
    'oeffnen: (id, pfad) => bringExternalSpaceToFront(id, pfad, { kalender: true }), }, }, } : {}),',
  ].join(' '));
  assert.equal(main.split('kalenderDabei').length, 3, 'sonst hängt nichts daran');
  assert.equal(main.split('new KalenderAnsicht(').length, 2, 'und sonst baut niemand eine Ansicht');
});
