/**
 * Spruenge aus dem Kalenderblatt in den Sales-Reiter, ueber den ganzen echten Weg: RowboatManager, die Pruefung in
 * ExternalSpaceManager, bringExternalSpaceToFront aus main.js und goTo. Alle Adressen und Kennungen sind erfunden.
 */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const RowboatManager = require('./rowboat-manager');
const { ExternalSpaceManager } = require('./external-spaces');

const S = 'https://sales.example.test';
const SEITEN = '/kalender,/kontakte,/freigaben,/termine';
const ENV = { SALES_UI_URL: `${S}/`, SALES_UI_PATHS: SEITEN, MARKETING_UI_URL: 'https://marketing.example.test/', MARKETING_UI_PATHS: '/termine' };
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const quiet = { log() {}, info() {}, warn() {}, error() {} };

// Wie das Kalenderblatt seine Links baut (Sales, kalender/src/fenster.ts und main.ts); andere hat es nicht.
const kontakt = (id) => `${S}/kontakte/${encodeURIComponent(id)}`;
const termin = (uid) => `${S}/termine/${encodeURIComponent(uid)}`;
const FREIGABEN = `${S}/freigaben`;
const TERMIN = termin('0b7f3c52-6d1e-4a8b-9c40-2f5e8d7a6b19@sales-claw');

/** bringExternalSpaceToFront, wie es in main.js steht. */
function wegAusMain(externalSpaces, gewechselt) {
  const src = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('function bringExternalSpaceToFront(');
  const funktion = src.slice(start, src.indexOf('\n}\n', start) + 2);
  return new Function('externalSpaces', 'currentSpace', 'showExternalSpaceExclusive', 'handleSpaceNavigation', `${funktion}\nreturn bringExternalSpaceToFront;`)(
    externalSpaces, 'roarboot', () => {}, ({ target_space: id }) => gewechselt.push(id));
}

function aufbau({ env = ENV, erlaubt = () => null } = {}) {
  const geladen = [];
  const gewechselt = [];
  const extern = [];
  class BrowserView {
    constructor() {
      this.webContents = {
        session: { webRequest: { onBeforeSendHeaders() {} } }, ipc: { handle() {}, removeHandler() {} }, mainFrame: {},
        setWindowOpenHandler() {}, on() {}, insertCSS() {}, send() {}, isDestroyed: () => false, close() {},
        loadURL: async (url) => { geladen.push(url); }, loadFile: async () => {}, executeJavaScript: async () => {},
      };
    }
    setBounds() {}
  }
  const fenster = {
    on() {}, isDestroyed: () => false, webContents: { send() {} }, setBrowserView() {}, getBrowserView: () => null,
    addBrowserView() {}, removeBrowserView() {}, getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
  };
  const shell = { openExternal: async (url) => { extern.push(url); } };
  const manager = new ExternalSpaceManager(fenster, { BrowserView, shell, logger: quiet, env, erlaubt });
  manager._load = (id) => { geladen.push(manager._targets(manager.spaces.get(id))[0].url); manager.views.get(id).result = { ok: true }; };
  const nachVorn = wegAusMain(manager, gewechselt);
  const client = Object.assign(new EventEmitter(), {
    connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: [], showApp: () => true, invoke: async () => null,
  });
  let auftrag = null;
  const ansicht = { oeffnen(a) { auftrag = a; }, offen: () => auftrag !== null, bereit: () => auftrag !== null, setBounds() {}, verbergen() {}, schliessen() { auftrag = null; } };
  const r = new RowboatManager(fenster, {
    BrowserView, shell, dialog: {}, client, overlayDeps: { logger: quiet },
    spaceLink: { finden: (url) => manager.reiterFuerLink(url), oeffnen: (id, pfad) => nachVorn(id, pfad) },
    kalender: {
      ansicht, zugang: () => ({}), reiter: async () => true,
      link: { finden: (url) => manager.reiterFuerKalender(url), oeffnen: (id, pfad) => nachVorn(id, pfad, { kalender: true }) },
    },
  });
  r.show();
  r.kalenderLage('sichtbar', FLAECHE);
  geladen.length = 0;
  return { manager, geladen, gewechselt, extern, springe: (url) => auftrag.sprung(url) };
}

test('jeder Link des Kalenderblatts öffnet im Sales-Reiter genau seine Seite, geschlossen wie offen', () => {
  for (const url of [
    kontakt('4c2d9a10-77f3-4e55-8a01-3b6c5d4e2f18'), FREIGABEN, TERMIN,
    termin('serie#2026-12-28T09:00:00+01:00@kalender.example.test'), termin('Prüfung im Büro_(1)!*\''),
  ]) {
    const h = aufbau();
    assert.equal(new URL(url).href, url, 'so kommt der Link auch aus der Ansicht');
    h.springe(url);
    assert.deepEqual([h.gewechselt, h.geladen], [['sales'], []], url);
    h.manager.show('sales');
    assert.deepEqual(h.geladen, [url], 'der Reiter geht mit dieser Seite auf');
    h.springe(url);
    assert.deepEqual(h.geladen, [url, url], 'der offene Reiter lädt sie sofort');
    assert.deepEqual(h.extern, []);
  }
});

test('alles andere aus dem Kalender wird verworfen: kein Reiter, keine Seite, kein Browser', () => {
  const h = aufbau();
  h.manager.show('sales');
  h.geladen.length = 0;
  for (const url of [
    'https://fremd.example.test/termine/a%40b', 'http://sales.example.test/termine/a%40b', 'https://sales.example.test:8443/termine/a%40b',
    'https://marketing.example.test/termine/a', 'https://person:erfunden@sales.example.test/termine/a%40b', `blob:${S}/termine/a`, 'javascript:alert(1)', '/termine/a', '', null,
    `${S}/`, `${S}/logout`, `${S}/termineX/a`, `${S}/%74ermine/a`, `${S}//fremd.example.test/termine/a`,
    ...['%2e%2e/logout', '%2E%2E', '../logout', './a', 'a%2e', 'a%2fb', 'a%2Fb', 'a%5cb', 'a\\b', 'a%252fb', 'a%25',
      'a%', 'a%4', 'a%zz', 'a%ff', 'a%00', 'a%0a', 'a%1F', 'a%7f', 'a%c2%85', 'a b', 'a"b', 'a<b', `a${'x'.repeat(2048)}`,
      'a?x=1', 'a?', 'a#b', 'a#'].map((teil) => `${S}/termine/${teil}`),
  ]) h.springe(url);
  assert.deepEqual([h.gewechselt, h.geladen, h.extern], [[], [], []]);
});

test('ohne Eintrag in SALES_UI_PATHS, ohne Recht auf Sales oder ohne den Space geht kein Sprung auf', () => {
  for (const o of [
    { env: { ...ENV, SALES_UI_PATHS: '/kalender,/kontakte' } }, { env: { ...ENV, SALES_UI_PATHS: '' } }, { env: { ...ENV, SALES_UI_URL: '' } },
    { erlaubt: () => ['marketing'] },
  ]) {
    const h = aufbau(o);
    h.springe(TERMIN);
    assert.deepEqual(h.gewechselt, []);
  }
});

test('für Links eines Agenten bleibt es streng: kodierte Zeichen im Pfad nimmt nur der Weg des Kalenders', () => {
  const { manager } = aufbau();
  const pfad = new URL(TERMIN).pathname;
  assert.equal(manager.reiterFuerLink(TERMIN), null);
  assert.equal(manager.goTo('sales', pfad), false);
  assert.equal(manager.goTo('sales', pfad, { query: true }), false);
  assert.equal(manager.goTo('marketing', '/termine/a', { kalender: true }), false, 'nur der Sales-Reiter');
  assert.equal(manager.goTo('sales', '/termine/a%2f..', { kalender: true }), false, 'goTo prüft selbst noch einmal');
  assert.equal(manager.goTo('sales', '/termine/a?x=1', { kalender: true, query: true }), false);
});
