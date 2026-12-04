/**
 * RowboatManager mit der Direkt-Fassade (Paket P6). Der Embed-Weg ist in overlay-managers.test.js abgedeckt und
 * muss unveraendert gruen bleiben; hier nur, was im Direkt-Modus dazukommt.
 */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const RowboatManager = require('./rowboat-manager');
const { CARD_PREFIX } = require('./overlay-status');

const quiet = { log() {}, info() {}, warn() {}, error() {} };
const PRELOAD = 'C:/erfunden/rowboat-direkt-preload.js';
const ARG_A = '--vibemind-haken=AAAA';
const ARG_B = '--vibemind-haken=BBBB';

function tick() { return new Promise((resolve) => setImmediate(resolve)); }

function harness() {
  const views = [];
  const ablauf = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.loads = [];
      this.handlers = new Map();
      this.sent = [];
      this.ipcHandlers = new Map();
      this.geschlossen = false;
      this.webContents = {
        id: views.length + 1,
        mainFrame: {},
        loadURL: async (url) => { ablauf.push(['laden', url.startsWith(CARD_PREFIX) ? 'karte' : url]); this.loads.push(['url', url]); },
        loadFile: async (file) => { this.loads.push(['file', file]); },
        on: (event, handler) => this.handlers.set(event, handler),
        setWindowOpenHandler: () => {},
        insertCSS: () => {},
        isDestroyed: () => false,
        send: (k, p) => this.sent.push([k, p]),
        close: () => { this.geschlossen = true; },
        ipc: { handle: (ch, fn) => this.ipcHandlers.set(ch, fn), removeHandler: (ch) => this.ipcHandlers.delete(ch) },
      };
      views.push(this);
    }
    setBounds() {}
  }
  const mainWindow = {
    on() {}, setBrowserView() {},
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    isDestroyed: () => false, webContents: { send() {} },
  };
  const geoeffnet = [];
  const shell = { openExternal: async (u) => { geoeffnet.push(u); } };
  return { views, ablauf, FakeBrowserView, mainWindow, shell, geoeffnet };
}

function direktClient(h, connected, zusatz = [ARG_A]) {
  const c = new EventEmitter();
  c.connected = connected;
  c.reason = connected ? '' : 'Keine Fern-Datei fuer den Rowboat-Kern (rowboat-fern.json)';
  c.info = connected ? { preloadPath: PRELOAD, rendererDist: 'C:/erfunden/dist', zusatzArgumente: [...zusatz] } : null;
  c.invokeChannels = connected ? ['workspace:stat', 'browser:setVisible'] : [];
  c.invoke = async () => ({});
  c.shown = 0;
  c.showApp = () => { c.shown += 1; return false; };
  c.anmeldungen = [];
  c.ansichtAnmelden = (wc) => {
    h.ablauf.push(['anmelden', wc.id]);
    const eintrag = { wc, ab: false };
    c.anmeldungen.push(eintrag);
    return () => { eintrag.ab = true; h.ablauf.push(['abmelden', wc.id]); };
  };
  c.verbinde = (args = zusatz) => {
    Object.assign(c, { connected: true, reason: '', info: { preloadPath: PRELOAD, rendererDist: 'C:/erfunden/dist', zusatzArgumente: [...args] }, invokeChannels: ['workspace:stat'] });
    c.emit('connected', { invokeChannels: c.invokeChannels, preloadPath: PRELOAD });
  };
  c.trenne = (reason = 'Rowboat-Kern nicht erreichbar') => {
    Object.assign(c, { connected: false, reason, info: null, invokeChannels: [] });
    c.emit('disconnected', reason);
  };
  return c;
}

function direktDeps(extra = {}) {
  const register = new Set();
  const aufrufe = { neuVerbinden: 0 };
  return {
    aufrufe,
    register,
    direkt: {
      wissensHtml: { enthaelt: (u) => register.has(u) },
      neuVerbinden: () => { aufrufe.neuVerbinden += 1; },
      ...extra,
    },
  };
}

function manager(h, client, extra = {}) {
  return new RowboatManager(h.mainWindow, {
    BrowserView: h.FakeBrowserView, shell: h.shell, client, overlayDeps: { logger: quiet }, ...extra,
  });
}

function karte(load) {
  assert.equal(load[0], 'url');
  assert.ok(load[1].startsWith(CARD_PREFIX), load[1]);
  return decodeURIComponent(load[1].slice(CARD_PREFIX.length));
}

test('Direkt verbunden: additionalArguments aus client.info, Direkt-Preload, ansichtAnmelden VOR loadURL', async () => {
  const h = harness();
  const d = direktDeps();
  const r = manager(h, direktClient(h, true), { direkt: d.direkt });
  r.show();
  await r.overlayReady;
  const prefs = h.views[0].options.webPreferences;
  assert.equal(prefs.preload, PRELOAD);
  assert.deepEqual(prefs.additionalArguments, [ARG_A]);
  assert.equal(prefs.webviewTag, false);
  assert.equal(prefs.sandbox, true);
  assert.deepEqual(h.ablauf, [['anmelden', 1], ['laden', 'app://-/index.html']]);
});

test('Direkt: Neuladen meldet die alte Freigabeliste ab und neu an; Abbau meldet ab', async () => {
  const h = harness();
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt });
  r.show();
  await r.overlayReady;
  client.trenne();
  await r.overlayReady;
  assert.equal(client.anmeldungen[0].ab, true, 'beim Wechsel auf die Karte abgemeldet');
  client.verbinde();
  await r.overlayReady;
  assert.deepEqual(h.ablauf, [
    ['anmelden', 1], ['laden', 'app://-/index.html'],
    ['abmelden', 1], ['laden', 'karte'],
    ['anmelden', 1], ['laden', 'app://-/index.html'],
  ]);
  r.destroy();
  assert.equal(client.anmeldungen[1].ab, true);
});

test('Direkt: anderer Haken nach Wiederverbindung baut die Ansicht neu (additionalArguments stehen beim Erzeugen fest)', async () => {
  const h = harness();
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt });
  r.show();
  await r.overlayReady;
  client.trenne();
  await r.overlayReady;
  client.verbinde([ARG_B]);
  await r.overlayReady;
  assert.equal(h.views.length, 2);
  assert.deepEqual(h.views[1].options.webPreferences.additionalArguments, [ARG_B]);
  assert.equal(h.views[0].geschlossen, true);
});

test('neuAufbauen (Space-Wechsel): neue Ansicht mit den neuen Argumenten; ohne Ansicht nichts', async () => {
  const h = harness();
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt });
  assert.equal(r.neuAufbauen(), false);
  assert.equal(h.views.length, 0);
  r.show();
  await r.overlayReady;
  client.info = { ...client.info, zusatzArgumente: [ARG_B] };
  assert.equal(r.neuAufbauen(), true);
  await r.overlayReady;
  assert.equal(h.views.length, 2);
  assert.deepEqual(h.views[1].options.webPreferences.additionalArguments, [ARG_B]);
  assert.deepEqual(h.views[1].loads[0], ['url', 'app://-/index.html']);
});

test('Navigationssperre: vom Kern als Wissens-HTML gemeldete Adresse (auch ausserhalb knowledge/) darf nicht wegnavigieren', async () => {
  const h = harness();
  const d = direktDeps();
  const r = manager(h, direktClient(h, true), { direkt: d.direkt });
  r.show();
  await r.overlayReady;
  const navigiere = h.views[0].handlers.get('will-frame-navigate');
  const versuch = (frameUrl) => {
    let verhindert = false;
    navigiere({ isMainFrame: false, frame: { url: frameUrl }, url: 'https://example.invalid/', preventDefault: () => { verhindert = true; } });
    return verhindert;
  };
  assert.equal(versuch('app://workspace/projekte/bericht.html'), false);
  d.register.add('app://workspace/projekte/bericht.html');
  assert.equal(versuch('app://workspace/projekte/bericht.html'), true);
  assert.equal(versuch('app://workspace/projekte/anderer.html'), false);
  assert.equal(versuch('app://workspace/knowledge/Konzepte/k.html'), true, 'knowledge/ bleibt gesperrt');
});

test('Karte im Direkt-Modus: Grund, Ziel Rowboat-Kern, Hinweise und „Erneut verbinden“; der Link ruft neuVerbinden statt Browser', async () => {
  const h = harness();
  const d = direktDeps();
  const client = direktClient(h, false);
  const r = manager(h, client, { direkt: d.direkt });
  r.show();
  await r.overlayReady;
  const html = karte(h.views[0].loads[0]);
  assert.match(html, /Keine Fern-Datei/);
  assert.match(html, /Rowboat-Kern/);
  assert.match(html, /data-status-aktion="1"/);
  assert.match(html, /Erneut verbinden/);
  assert.match(html, new RegExp(RowboatManager.NEU_VERBINDEN_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
  const navigiere = h.views[0].handlers.get('will-navigate');
  let verhindert = false;
  navigiere({ preventDefault: () => { verhindert = true; } }, RowboatManager.NEU_VERBINDEN_URL);
  assert.equal(verhindert, true);
  assert.equal(d.aufrufe.neuVerbinden, 1);
  assert.deepEqual(h.geoeffnet, [], 'nie in den System-Browser');
  await r.overlayReady;
  assert.equal(h.views[0].loads.length, 2, 'Karte nach dem Versuch neu geladen');
  // andere Adressen wie bisher
  navigiere({ preventDefault() {} }, 'https://example.invalid/hilfe');
  assert.deepEqual(h.geoeffnet, ['https://example.invalid/hilfe']);
});

test('setzeHinweis: Karte zeigt den Hinweis und laedt neu; Zuruecknehmen nimmt ihn wieder heraus', async () => {
  const h = harness();
  const client = direktClient(h, false);
  const r = manager(h, client, { direkt: direktDeps().direkt });
  r.show();
  await r.overlayReady;
  r.setzeHinweis('gesundheit', 'Der Rowboat-Kern ist gerade nicht erreichbar.');
  await r.overlayReady;
  assert.match(karte(h.views[0].loads[1]), /gerade nicht erreichbar/);
  r.setzeHinweis('gesundheit', 'Der Rowboat-Kern ist gerade nicht erreichbar.');
  assert.equal(h.views[0].loads.length, 2, 'gleicher Hinweis: kein Neuladen');
  r.setzeHinweis('gesundheit', null);
  await r.overlayReady;
  assert.doesNotMatch(karte(h.views[0].loads[2]), /gerade nicht erreichbar/);
});

test('Hinweis „Embed-App laeuft“ bei verbundener, sichtbarer Ansicht: einmal als Meldung, die Oberflaeche bleibt', async () => {
  const h = harness();
  const boxes = [];
  const dialog = { showMessageBox: async (_w, opts) => { boxes.push(opts); return { response: 0 }; } };
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt, dialog });
  r.show();
  await r.overlayReady;
  r.setzeHinweis('embed-prozess', 'Die Rowboat-Embed-App läuft noch.');
  r.setzeHinweis('embed-prozess', 'Die Rowboat-Embed-App läuft noch.');
  r.hide();
  r.show();
  await tick();
  assert.equal(boxes.length, 1);
  assert.match(boxes[0].message, /Embed-App/);
  assert.deepEqual(h.views[0].loads.map((l) => l[1]), ['app://-/index.html']);
});

test('Hinweis vor dem ersten Zeigen: Meldung kommt beim ersten show()', async () => {
  const h = harness();
  const boxes = [];
  const dialog = { showMessageBox: async (_w, opts) => { boxes.push(opts); return { response: 0 }; } };
  const r = manager(h, direktClient(h, true), { direkt: direktDeps().direkt, dialog });
  r.setzeHinweis('embed-prozess', 'Die Rowboat-Embed-App läuft noch.');
  assert.equal(boxes.length, 0);
  r.show();
  await tick();
  assert.equal(boxes.length, 1);
});

test('Direkt: openInRowboat und der Browser-Bereich sind ohne eigenes Fenster stille No-ops (nur Log)', async () => {
  const h = harness();
  const boxes = [];
  const dialog = { showMessageBox: async (_w, opts) => { boxes.push(opts); return { response: 0 }; } };
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt, dialog });
  r.show();
  await r.overlayReady;
  assert.equal(r.openInRowboat(), false);
  assert.equal(client.shown, 0);
  await h.views[0].ipcHandlers.get('browser:setVisible')({}, { visible: true }).catch(() => {});
  await tick();
  assert.equal(boxes.length, 0);
  assert.equal(client.shown, 0);
});

test('ueberZeigen: Push menu:command open-about an die geladene Direkt-Ansicht; Embed und Karte: nichts', async () => {
  const h = harness();
  const client = direktClient(h, true);
  const r = manager(h, client, { direkt: direktDeps().direkt });
  assert.equal(r.ueberZeigen(), false, 'noch keine Ansicht');
  r.show();
  await r.overlayReady;
  assert.equal(r.ueberZeigen(), false, 'Seite noch nicht fertig geladen');
  h.views[0].handlers.get('did-finish-load')();
  assert.equal(r.ueberZeigen(), true);
  assert.deepEqual(h.views[0].sent, [['menu:command', { command: 'open-about' }]]);

  const h2 = harness();
  const embed = direktClient(h2, true);
  delete embed.ansichtAnmelden;
  const e = manager(h2, embed);
  e.show();
  await e.overlayReady;
  h2.views[0].handlers.get('did-finish-load')();
  assert.equal(e.ueberZeigen(), false);
  assert.deepEqual(h2.views[0].sent, []);
});

test('Embed unveraendert: ohne direkt geht der Erneut-verbinden-Link wie jede fremde Adresse in den Browser', async () => {
  const h = harness();
  const embed = direktClient(h, false);
  delete embed.ansichtAnmelden;
  embed.reason = 'Rowboat laeuft nicht (start_desktop.py --embed)';
  const r = manager(h, embed);
  r.show();
  await r.overlayReady;
  const html = karte(h.views[0].loads[0]);
  assert.doesNotMatch(html, /data-status-aktion/);
  assert.match(html, /Rowboat-Einbettung/);
  h.views[0].handlers.get('will-navigate')({ preventDefault() {} }, RowboatManager.NEU_VERBINDEN_URL);
  assert.deepEqual(h.geoeffnet, [RowboatManager.NEU_VERBINDEN_URL]);
  r.setzeHinweis('gesundheit', 'x');
  assert.equal(h.views[0].loads.length, 1, 'Hinweise gibt es nur im Direkt-Modus');
});
