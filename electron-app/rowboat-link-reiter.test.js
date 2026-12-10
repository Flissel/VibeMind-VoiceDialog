/**
 * Links aus der eingebetteten Rowboat-Ansicht: zeigt ein Link auf eine erlaubte Seite eines Spaces mit
 * eigenem Reiter, geht er in diesen Reiter (gleiche Sitzung, Anmeldung bleibt) statt in den System-Browser.
 * Alle Adressen sind erfunden.
 */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const RowboatManager = require('./rowboat-manager');
const { ExternalSpaceManager, pathTarget, reiterFuerLink, resolveSpaces } = require('./external-spaces');

const quiet = { log() {}, info() {}, warn() {}, error() {} };
const SALES = 'https://sales.example.test/';
const WERKBANK = 'https://sales.example.test/marketing/werkbank#uebergaben';

const salesSpaces = (url = SALES, paths = ['/marketing/werkbank']) => [{ id: 'sales', url, paths }];

// ---------------------------------------------------------------------------------------------
// reiterFuerLink(url, spaces)
// ---------------------------------------------------------------------------------------------

test('reiterFuerLink: erlaubte Seite auf der Herkunft eines Spaces ergibt Reiter und Pfad mit Fragment', () => {
  assert.deepEqual(reiterFuerLink(WERKBANK, salesSpaces()), { id: 'sales', pfad: '/marketing/werkbank#uebergaben' });
  assert.deepEqual(reiterFuerLink('https://sales.example.test/marketing/werkbank', salesSpaces()), { id: 'sales', pfad: '/marketing/werkbank' });
  assert.deepEqual(reiterFuerLink('https://sales.example.test/marketing/werkbank/7', salesSpaces()), { id: 'sales', pfad: '/marketing/werkbank/7' });
  // Standard-Port ausgeschrieben ist dieselbe Herkunft
  assert.deepEqual(reiterFuerLink('https://sales.example.test:443/marketing/werkbank', salesSpaces()), { id: 'sales', pfad: '/marketing/werkbank' });
});

test('reiterFuerLink: gleiche Herkunft, aber nicht erlaubte Seite: kein Reiter', () => {
  for (const url of ['https://sales.example.test/marketing/geheim', 'https://sales.example.test/', 'https://sales.example.test/marketing/werkbankx']) {
    assert.equal(reiterFuerLink(url, salesSpaces()), null, url);
  }
});

test('reiterFuerLink: fremde Herkunft, anderer Port, http statt https: kein Reiter', () => {
  for (const url of [
    'https://andere.example.test/marketing/werkbank',
    'https://sales.example.test.andere.example/marketing/werkbank',
    'https://sales.example.test:8443/marketing/werkbank',
    'http://sales.example.test/marketing/werkbank',
  ]) assert.equal(reiterFuerLink(url, salesSpaces()), null, url);
});

test('reiterFuerLink: Zugangsdaten, "..", Escapes und ein nicht erlaubter Query bleiben beim System-Browser', () => {
  for (const url of [
    'https://nutzer:erfunden@sales.example.test/marketing/werkbank',
    'https://nutzer@sales.example.test/marketing/werkbank',
    'https://sales.example.test/marketing/werkbank/../werkbank',
    'https://sales.example.test/andere/../marketing/werkbank',
    'https://sales.example.test/marketing/%2e%2e/marketing/werkbank',
    'https://sales.example.test/marketing/werkbank%2Fx',
    'https://sales.example.test/marketing\\werkbank',
    'https://sales.example.test/marketing/werkbank?x=a%2Fb',
    'https://sales.example.test/marketing/werkbank?',
    'https://sales.example.test/marketing/werkbank?x=<1>#uebergaben',
    'https://sales.example.test/marketing/werkbank#a?b',
    'https://sales.example.test/marketing/werkbank#a b',
  ]) assert.equal(reiterFuerLink(url, salesSpaces()), null, url);
});

test('reiterFuerLink: nur http(s); javascript:, file:, data: und Unsinn ergeben nie einen Reiter', () => {
  for (const url of [
    'javascript:alert(1)', 'file:///C:/marketing/werkbank', 'data:text/html,hallo', 'app://-/index.html',
    'ftp://sales.example.test/marketing/werkbank', 'keine adresse', '', null, undefined, 42,
  ]) assert.equal(reiterFuerLink(url, salesSpaces()), null, String(url));
});

test('reiterFuerLink: localhost und 127.0.0.1 gelten als ein Ort, der Port zaehlt', () => {
  assert.deepEqual(reiterFuerLink('http://localhost:5600/marketing/werkbank#uebergaben', salesSpaces('http://127.0.0.1:5600/')),
    { id: 'sales', pfad: '/marketing/werkbank#uebergaben' });
  assert.deepEqual(reiterFuerLink('http://127.0.0.1:5600/marketing/werkbank', salesSpaces('http://localhost:5600/')),
    { id: 'sales', pfad: '/marketing/werkbank' });
  assert.equal(reiterFuerLink('http://localhost:5601/marketing/werkbank', salesSpaces('http://127.0.0.1:5600/')), null);
  assert.equal(reiterFuerLink('https://localhost:5600/marketing/werkbank', salesSpaces('http://127.0.0.1:5600/')), null);
});

test('reiterFuerLink: ein Space ohne Adresse oder ohne erlaubte Seiten nimmt keinen Link', () => {
  assert.equal(reiterFuerLink(WERKBANK, salesSpaces('', ['/marketing/werkbank'])), null);
  assert.equal(reiterFuerLink(WERKBANK, salesSpaces(SALES, [])), null);
  assert.equal(reiterFuerLink(WERKBANK, [{ id: 'sales', url: SALES }]), null);
  assert.equal(reiterFuerLink(WERKBANK, []), null);
  assert.equal(reiterFuerLink(WERKBANK, null), null);
});

test('reiterFuerLink: Space-Adresse mit Pfad: es zaehlt nur ihre Herkunft', () => {
  assert.deepEqual(reiterFuerLink(WERKBANK, salesSpaces('https://sales.example.test/start/')), { id: 'sales', pfad: '/marketing/werkbank#uebergaben' });
});

test('reiterFuerLink mit der Umgebung: SALES_UI_PATHS mit /marketing/werkbank nimmt den Werkbank-Link an', () => {
  const env = { SALES_UI_URL: SALES, SALES_UI_PATHS: '/,/freigaben,/marketing/werkbank' };
  assert.deepEqual(reiterFuerLink(WERKBANK, resolveSpaces(env, quiet)), { id: 'sales', pfad: '/marketing/werkbank#uebergaben' });
  const ohne = { SALES_UI_URL: SALES, SALES_UI_PATHS: '/,/freigaben' };
  assert.equal(reiterFuerLink(WERKBANK, resolveSpaces(ohne, quiet)), null, 'ohne Eintrag bleibt der Link beim System-Browser');
});

const MARKETING_UI = 'http://127.0.0.1:5510';
const WB_PFAD = '/oberflaeche/werkbank/0b5e7c1a-4d2f-4a8b-9c3e-6f1d2a7b8c90';

test('reiterFuerLink: Werkbank-Link geht in den Marketing-Reiter', () => {
  const env = { MARKETING_UI_URL: `${MARKETING_UI}/mockup/`, MARKETING_UI_PATHS: '/oberflaeche/werkbank' };
  assert.deepEqual(reiterFuerLink(MARKETING_UI + WB_PFAD, resolveSpaces(env, quiet)), { id: 'marketing', pfad: WB_PFAD });
  assert.equal(reiterFuerLink(MARKETING_UI + WB_PFAD, resolveSpaces({ MARKETING_UI_URL: `${MARKETING_UI}/mockup/` }, quiet)), null,
    'ohne Eintrag bleibt der Link beim System-Browser');
});

test('Werkbank-Link einer anderen Herkunft bleibt draussen', () => {
  const env = { MARKETING_UI_URL: `${MARKETING_UI}/mockup/`, MARKETING_UI_PATHS: '/oberflaeche/werkbank' };
  for (const url of ['http://127.0.0.1:5511' + WB_PFAD, 'https://127.0.0.1:5510' + WB_PFAD, 'http://fremd.example.test:5510' + WB_PFAD]) {
    assert.equal(reiterFuerLink(url, resolveSpaces(env, quiet)), null, url);
  }
});

// ---------------------------------------------------------------------------------------------
// ExternalSpaceManager.reiterFuerLink: nur Spaces, die die angemeldete Person nutzen darf
// ---------------------------------------------------------------------------------------------

function fakeWindow() {
  return {
    on() {}, isDestroyed: () => false, webContents: { send() {} },
    setBrowserView() {}, getBrowserView: () => null, getContentBounds: () => ({ width: 1400, height: 900 }),
  };
}

test('ExternalSpaceManager.reiterFuerLink: Sales mit erlaubter Seite; nicht erlaubter Space ergibt null', () => {
  const env = { SALES_UI_URL: SALES, SALES_UI_PATHS: '/marketing/werkbank' };
  const offen = new ExternalSpaceManager(fakeWindow(), { BrowserView: class {}, shell: { openExternal() {} }, logger: quiet, env });
  assert.deepEqual(offen.reiterFuerLink(WERKBANK), { id: 'sales', pfad: '/marketing/werkbank#uebergaben' });
  assert.equal(offen.reiterFuerLink('https://andere.example.test/marketing/werkbank'), null);

  const ohneSales = new ExternalSpaceManager(fakeWindow(), { BrowserView: class {}, shell: { openExternal() {} }, logger: quiet, env, erlaubt: () => ['marketing'] });
  assert.equal(ohneSales.reiterFuerLink(WERKBANK), null, 'ohne Recht auf Sales kein Reiter');
});

// ---------------------------------------------------------------------------------------------
// RowboatManager: setWindowOpenHandler und will-navigate
// ---------------------------------------------------------------------------------------------

function harness() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.handlers = new Map();
      this.windowOpen = null;
      this.webContents = {
        loadURL: async () => {},
        loadFile: async () => {},
        on: (event, handler) => this.handlers.set(event, handler),
        setWindowOpenHandler: (handler) => { this.windowOpen = handler; },
        insertCSS: () => {},
        isDestroyed: () => false,
        send: () => {},
        close: () => {},
        ipc: { handle() {}, removeHandler() {} },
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
  const extern = [];
  const shell = { openExternal: async (url) => { extern.push(url); } };
  return { views, FakeBrowserView, mainWindow, shell, extern };
}

function client() {
  const c = new EventEmitter();
  c.connected = true;
  c.reason = '';
  c.info = { port: 1, token: 't', pid: 1, preloadPath: 'C:/erfunden/preload.js' };
  c.invokeChannels = [];
  c.invoke = async () => ({});
  c.showApp = () => true;
  return c;
}

/** Ein RowboatManager mit der echten Pruefung gegen `spaces`; `oeffnen` sammelt die Reiter-Rueckrufe. */
function rowboat(h, { spaces = salesSpaces(), oeffnen, ohneLink = false } = {}) {
  const reiter = [];
  const spaceLink = {
    finden: (url) => reiterFuerLink(url, spaces),
    oeffnen: oeffnen || ((id, pfad) => { reiter.push([id, pfad]); return true; }),
  };
  const r = new RowboatManager(h.mainWindow, {
    BrowserView: h.FakeBrowserView, shell: h.shell, client: client(), overlayDeps: { logger: quiet },
    ...(ohneLink ? {} : { spaceLink }),
  });
  r.show();
  return { r, reiter, view: h.views[0] };
}

function navigiere(view, url) {
  let verhindert = false;
  view.handlers.get('will-navigate')({ preventDefault: () => { verhindert = true; } }, url);
  return verhindert;
}

test('Rowboat: Link auf erlaubte Sales-Seite (neues Fenster) geht in den Reiter, nicht in den Browser', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  assert.deepEqual(view.windowOpen({ url: WERKBANK }), { action: 'deny' });
  assert.deepEqual(reiter, [['sales', '/marketing/werkbank#uebergaben']]);
  assert.deepEqual(h.extern, []);
});

test('Rowboat: Link auf erlaubte Sales-Seite (Navigation) geht in den Reiter, die Ansicht bleibt', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  assert.equal(navigiere(view, WERKBANK), true);
  assert.deepEqual(reiter, [['sales', '/marketing/werkbank#uebergaben']]);
  assert.deepEqual(h.extern, []);
});

test('Rowboat: gleiche Herkunft, nicht erlaubte Seite: System-Browser wie bisher (beide Wege)', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  const url = 'https://sales.example.test/marketing/geheim';
  assert.deepEqual(view.windowOpen({ url }), { action: 'deny' });
  assert.equal(navigiere(view, url), true);
  assert.deepEqual(reiter, []);
  assert.deepEqual(h.extern, [url, url]);
});

test('Rowboat: fremde Herkunft, anderer Port, http, Zugangsdaten, "..", Query: nie der Reiter, weiter System-Browser', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  const urls = [
    'https://andere.example.test/marketing/werkbank',
    'https://sales.example.test:8443/marketing/werkbank',
    'http://sales.example.test/marketing/werkbank',
    'https://nutzer:erfunden@sales.example.test/marketing/werkbank',
    'https://sales.example.test/andere/../marketing/werkbank',
    'https://sales.example.test/marketing/werkbank?x=a%0Ab',
  ];
  for (const url of urls) {
    view.windowOpen({ url });
    navigiere(view, url);
  }
  assert.deepEqual(reiter, []);
  assert.deepEqual(h.extern, urls.flatMap((url) => [url, url]));
});

test('Rowboat: javascript: und file: gehen nie in einen Reiter', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  for (const url of ['javascript:alert(1)', 'file:///C:/marketing/werkbank']) {
    assert.deepEqual(view.windowOpen({ url }), { action: 'deny' });
    assert.equal(navigiere(view, url), true);
  }
  assert.deepEqual(reiter, []);
});

test('Rowboat: localhost und 127.0.0.1 gelten als ein Ort', () => {
  const h = harness();
  const { reiter, view } = rowboat(h, { spaces: salesSpaces('http://127.0.0.1:5600/') });
  view.windowOpen({ url: 'http://localhost:5600/marketing/werkbank#uebergaben' });
  navigiere(view, 'http://127.0.0.1:5600/marketing/werkbank');
  assert.deepEqual(reiter, [['sales', '/marketing/werkbank#uebergaben'], ['sales', '/marketing/werkbank']]);
  assert.deepEqual(h.extern, []);
});

test('Rowboat: ohne Rueckruf (alter Aufruf) geht jeder fremde Link wie bisher in den System-Browser', () => {
  const h = harness();
  const { view } = rowboat(h, { ohneLink: true });
  assert.deepEqual(view.windowOpen({ url: WERKBANK }), { action: 'deny' });
  assert.equal(navigiere(view, WERKBANK), true);
  assert.deepEqual(h.extern, [WERKBANK, WERKBANK]);
});

test('Rowboat: lehnt der Rueckruf ab oder wirft er, geht der Link in den System-Browser', () => {
  const h = harness();
  const { view } = rowboat(h, { oeffnen: () => false });
  view.windowOpen({ url: WERKBANK });
  const h2 = harness();
  const { view: view2 } = rowboat(h2, { oeffnen: () => { throw new Error('kaputt'); } });
  navigiere(view2, WERKBANK);
  assert.deepEqual(h.extern, [WERKBANK]);
  assert.deepEqual(h2.extern, [WERKBANK]);
});

test('Rowboat: app:// bleibt in der Ansicht, ohne Reiter und ohne Browser', () => {
  const h = harness();
  const { reiter, view } = rowboat(h);
  assert.equal(navigiere(view, 'app://-/index.html#/chat'), false);
  assert.deepEqual(reiter, []);
  assert.deepEqual(h.extern, []);
});

// ---------------------------------------------------------------------------------------------
// main.js: Verdrahtung
// ---------------------------------------------------------------------------------------------

test('main.js gibt dem RowboatManager den Space-Link mit; der Reiter geht den Weg der Szene', () => {
  const src = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.match(src, /spaceLink: \{\s*finden: \(url\) => \(externalSpaces \? externalSpaces\.reiterFuerLink\(url\) : null\),\s*oeffnen: \(id, pfad\) => bringExternalSpaceToFront\(id, pfad\),\s*\}/);
  const start = src.indexOf('function bringExternalSpaceToFront(');
  assert.ok(start > 0);
  const body = src.slice(start, src.indexOf('\n}\n', start));
  // erst die Seite (wartet, bis der Reiter aufgeht), dann der Wechsel: Szene und Leiste ueber space_changed
  // Folgeauftrag Query: der Link-Weg (und nur er) laedt einen eng geprueften Query mit
  assert.ok(body.indexOf('externalSpaces.goTo(id, pfad, { query: true })') > 0);
  assert.ok(body.indexOf('externalSpaces.goTo(id, pfad, { query: true })') < body.indexOf("handleSpaceNavigation({ target_space: id })"));
  assert.match(src, /ipcMain\.on\('external-space-path', \(_event, id, pathText\) => \{\s*if \(externalSpaces && externalSpaces\.has\(id\)\) externalSpaces\.goTo\(id, pathText\);/);
  assert.match(body, /showExternalSpaceExclusive\(id\)/);
  // derselbe Weg wie der Renderer: show-external-space blendet die anderen Ansichten aus (Rowboat eingeschlossen)
  const ipc = src.slice(src.indexOf("ipcMain.on('show-external-space'"), src.indexOf("ipcMain.on('external-space-path'"));
  assert.match(ipc, /showExternalSpaceExclusive\(id\)/);
  const exclusive = src.slice(src.indexOf('function showExternalSpaceExclusive('), src.indexOf('function bringExternalSpaceToFront('));
  assert.match(exclusive, /rowboatManager\.hide\(\)/);
  assert.match(exclusive, /externalSpaces\.show\(id\)/);
});

// ---------------------------------------------------------------------------------------------
// Folgeauftrag Query: ein eng gepruefter Query darf mit in den Reiter
// ---------------------------------------------------------------------------------------------

const FREIGABEN = 'https://sales.example.test/freigaben?tab=marketing&art=uebergaben#uebergaben';
const freigabenSpaces = () => [{ id: 'sales', url: SALES, paths: ['/freigaben', '/marketing/werkbank'] }];

test('Query: der Freigaben-Link geht mit Query und Fragment in den Reiter sales', () => {
  assert.deepEqual(reiterFuerLink(FREIGABEN, freigabenSpaces()), { id: 'sales', pfad: '/freigaben?tab=marketing&art=uebergaben#uebergaben' });
  assert.deepEqual(reiterFuerLink('https://sales.example.test/freigaben?tab=marketing', freigabenSpaces()), { id: 'sales', pfad: '/freigaben?tab=marketing' });
  // erlaubte Escapes im Query (dekodiert harmlos), Unterseite einer erlaubten Seite
  assert.deepEqual(reiterFuerLink('https://sales.example.test/freigaben/7?name=M%C3%BCller%20x&n=1', freigabenSpaces()),
    { id: 'sales', pfad: '/freigaben/7?name=M%C3%BCller%20x&n=1' });
  const genau256 = `a=${'x'.repeat(254)}`;
  assert.equal(reiterFuerLink(`https://sales.example.test/freigaben?${genau256}`, freigabenSpaces()).pfad, `/freigaben?${genau256}`);
});

test('Query: verbotene Zeichen, kaputte oder gefaehrliche Escapes, zu lang, doppeltes ? -> System-Browser', () => {
  for (const query of [
    'tab=<b>', 'tab="x"', "tab='x'", 'tab=a%2Fb', 'tab=a%2fb', 'tab=a%5Cb', 'tab=a%0Ab', 'tab=a%00', 'tab=a%7F', 'tab=a%3Cb', 'tab=a%22',
    'tab=a%3Fb', 'tab=a%23b', 'tab=%', 'tab=a%G1', 'tab=a%2', 'tab=%E9', `a=${'x'.repeat(255)}`,
    'tab=a?b', 'tab=a b', 'tab=a+b', 'tab=a/b', 'tab=a;b', 'tab=a,b', 'tab=a(b)', 'tab=a~b',
  ]) assert.equal(reiterFuerLink(`https://sales.example.test/freigaben?${query}#uebergaben`, freigabenSpaces()), null, query);
  assert.equal(reiterFuerLink('https://sales.example.test/freigaben??tab=a', freigabenSpaces()), null, 'doppeltes ?');
  assert.equal(reiterFuerLink('https://sales.example.test/freigaben?tab=a?art=b', freigabenSpaces()), null, 'zwei ?');
  assert.equal(reiterFuerLink('https://sales.example.test/freigaben?', freigabenSpaces()), null, 'leeres ? wird abgelehnt');
  assert.equal(reiterFuerLink('https://sales.example.test/freigaben?#uebergaben', freigabenSpaces()), null, 'leeres ? vor dem Fragment');
});

test('Query: auf einer nicht erlaubten Seite, fremder Herkunft oder mit Escapes im Pfad -> System-Browser', () => {
  for (const url of [
    'https://sales.example.test/geheim?tab=marketing&art=uebergaben#uebergaben',
    'https://andere.example.test/freigaben?tab=marketing#uebergaben',
    'https://sales.example.test/freigaben/%2e%2e/geheim?tab=marketing',
    'https://sales.example.test/andere/../freigaben?tab=marketing',
    'https://sales.example.test/frei%67aben?tab=marketing',
  ]) assert.equal(reiterFuerLink(url, freigabenSpaces()), null, url);
});

test('Query: pathTarget nimmt ihn nur mit { query: true }; der Aufgaben-Weg bleibt ohne Query', () => {
  const pages = ['/freigaben'];
  const pfad = '/freigaben?tab=marketing&art=uebergaben#uebergaben';
  assert.equal(pathTarget(SALES, pfad, pages), '', 'ohne Option wie bisher kein Query');
  assert.equal(pathTarget(SALES, pfad, pages, { query: true }), `https://sales.example.test${pfad}`);
  assert.equal(pathTarget(SALES, '/freigaben?tab=a%2Fb', pages, { query: true }), '');
  assert.equal(pathTarget(SALES, '/freigaben?', pages, { query: true }), '');
  assert.equal(pathTarget(SALES, '/geheim?tab=a', pages, { query: true }), '');
  assert.equal(pathTarget(SALES, '//andere.example.test/freigaben?tab=a', pages, { query: true }), '');
});

function linkManager() {
  const geladen = [];
  class BrowserView {
    constructor() {
      this.webContents = {
        session: { webRequest: { onBeforeSendHeaders() {} } },
        setWindowOpenHandler() {}, on() {}, isDestroyed: () => false, close() {},
        loadURL: (url) => { geladen.push(url); return Promise.resolve(); },
      };
    }
    setBounds() {}
  }
  const env = { SALES_UI_URL: SALES, SALES_UI_PATHS: '/,/freigaben' };
  const manager = new ExternalSpaceManager(fakeWindow(), { BrowserView, shell: { openExternal() {} }, logger: quiet, env });
  manager._load = (id) => { geladen.push(manager._targets(manager.spaces.get(id))[0].url); manager.views.get(id).result = { ok: true }; };
  return { manager, geladen };
}

test('Query: goTo laedt genau die Adresse mit Query und Fragment – geschlossener und offener Reiter', () => {
  const { manager, geladen } = linkManager();
  const ziel = manager.reiterFuerLink(FREIGABEN);
  assert.deepEqual(ziel, { id: 'sales', pfad: '/freigaben?tab=marketing&art=uebergaben#uebergaben' });

  // Reiter noch nicht offen: die Seite wartet, bis er aufgeht
  assert.equal(manager.goTo(ziel.id, ziel.pfad, { query: true }), true);
  assert.equal(manager.show('sales'), true);
  assert.equal(geladen.at(-1), FREIGABEN);
  assert.ok(geladen.at(-1).includes('?tab=marketing&art=uebergaben#uebergaben'));

  // Reiter offen: dieselbe Sitzung laedt die Adresse sofort
  assert.equal(manager.goTo(ziel.id, ziel.pfad, { query: true }), true);
  assert.equal(geladen.at(-1), FREIGABEN);
});

test('Query: der Aufgaben-Weg (goTo ohne Option, external-space-path) bekommt weiterhin keinen Query', () => {
  const { manager, geladen } = linkManager();
  assert.equal(manager.goTo('sales', '/freigaben?tab=marketing&art=uebergaben#uebergaben'), false);
  assert.equal(manager.goTo('sales', '/freigaben?tab=marketing'), false);
  assert.equal(manager.goTo('sales', '/freigaben#uebergaben'), true, 'ohne Query wie bisher');
  manager.show('sales');
  assert.equal(geladen.at(-1), 'https://sales.example.test/freigaben#uebergaben');
});

test('Query: Rowboat-Klick auf den Freigaben-Link ruft den Reiter mit Query, nicht den Browser', () => {
  const h = harness();
  const { reiter, view } = rowboat(h, { spaces: freigabenSpaces() });
  view.windowOpen({ url: FREIGABEN });
  navigiere(view, FREIGABEN);
  navigiere(view, 'https://sales.example.test/freigaben?tab=<b>');
  assert.deepEqual(reiter, [['sales', '/freigaben?tab=marketing&art=uebergaben#uebergaben'], ['sales', '/freigaben?tab=marketing&art=uebergaben#uebergaben']]);
  assert.deepEqual(h.extern, ['https://sales.example.test/freigaben?tab=<b>']);
});
