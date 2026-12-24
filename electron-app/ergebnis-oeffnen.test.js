// „Öffnen“ auf der Karte eines Ergebnisses: Dienst und Kennung pruefen, Ziel bilden, Rowboat und Reiter.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { ergebnisOeffnen, wissenPfadPruefen, zielVon } = require('./ergebnis-oeffnen');
const { openExternal } = require('./external-link');
const { ExternalSpaceManager } = require('./external-spaces');
const RowboatManager = require('./rowboat-manager');

const ENTWURF = 'k3x9a7b2c4d6e8f0';
const SEITE = 'knowledge/Konzepte/Stadtfest.html';
const AUFTRAG = '0a1b2c3d';
const NICHT = 'Dieses Ergebnis lässt sich nicht öffnen.';
const FEHLT = 'Die Datei gibt es in Rowboat nicht mehr.';
const KEIN_REITER = 'Der Reiter ist nicht eingerichtet.';
const FRIST_MS = 15000;

// ---- Ziel bilden ----

test('entwurf: 16 Zeichen werden zur Adresse auf diesem Rechner', () => {
  assert.deepEqual(zielVon('entwurf', ENTWURF, {}), { art: 'adresse', url: `http://127.0.0.1:8181/${ENTWURF}/` });
});

test('entwurf: Port aus ENTWURF_AUSLIEFERUNG_PORT, nur 1 bis 65535, sonst 8181', () => {
  const port = (wert) => new URL(zielVon('entwurf', ENTWURF, { ENTWURF_AUSLIEFERUNG_PORT: wert }).url).port;
  assert.equal(port('9191'), '9191');
  assert.equal(port(' 9191 '), '9191');
  assert.equal(port('1'), '1');
  assert.equal(port('65535'), '65535');
  for (const wert of ['', '0', '65536', '-1', '81a', '1e3', '80.5', '9191@example.test', undefined]) {
    assert.equal(port(wert), '8181', String(wert));
  }
});

test('rowboat und werkbank: Pfad und Reiter', () => {
  assert.deepEqual(zielVon('rowboat', SEITE, {}), { art: 'wissen', pfad: SEITE });
  assert.deepEqual(zielVon('werkbank', AUFTRAG, {}), { art: 'space', space: 'sales' });
});

test('abgewiesen: falsche Kennung, unbekannter Dienst, keine Zeichenkette', () => {
  for (const [dienst, kennung] of [
    ['entwurf', '../../x'], ['entwurf', 'ABCDEFGH12345678'], ['entwurf', ENTWURF.slice(1)], ['entwurf', `${ENTWURF}1`],
    ['entwurf', `${ENTWURF}\n`], ['entwurf', SEITE], ['entwurf', [ENTWURF]], ['entwurf', null],
    ['rowboat', 'knowledge/../a.html'], ['rowboat', '/etc/a.html'], ['rowboat', 'knowledge/a.md'],
    ['rowboat', 'knowledge/a%2e.html'], ['rowboat', 'http://127.0.0.1/a.html'], ['rowboat', [SEITE]],
    ['werkbank', '0A1B2C3D'], ['werkbank', '0a1b2c3'], ['werkbank', '0a1b2c3d4'], ['werkbank', '0a1b2c3g'],
    ['werkbank', `${AUFTRAG}\n`], ['werkbank', 12345678],
    ['sales', AUFTRAG], ['', AUFTRAG], ['__proto__', AUFTRAG], ['constructor', AUFTRAG], ['toString', ENTWURF],
    [['entwurf'], ENTWURF], [undefined, undefined], [{ toString: () => 'entwurf' }, ENTWURF],
  ]) assert.equal(zielVon(dienst, kennung, {}), null, JSON.stringify([dienst, kennung]));
});

// Dieselbe Regel wie _ist_rowboat_pfad im Ideen-Dienst (spaces/ideas/mcp_server.py).
test('Pfad in Rowboat: eine .html-Datei unter knowledge/, sonst null', () => {
  const lang = (n) => `knowledge/${'a'.repeat(n - 'knowledge/.html'.length)}.html`;
  const paare = `knowledge/${'\u{1F3AA}'.repeat(400 - 'knowledge/.html'.length)}.html`;
  for (const p of [SEITE, 'knowledge/a.html', 'knowledge/Ideen/Stadtfest ~1a2b/index.html', 'knowledge/Größe – Übersicht.html',
    'knowledge/a..b.html', "knowledge/Q 'A' & #1.html", lang(400), paare]) assert.equal(wissenPfadPruefen(p), p, p);
  assert.ok(paare.length > 400, 'gezaehlt werden Codepunkte, nicht UTF-16');
  for (const p of [
    null, undefined, 42, {}, [SEITE], '', 'knowledge/', 'knowledge/.html', 'a.html', 'Knowledge/a.html', './knowledge/a.html',
    '/etc/a.html', '/knowledge/a.html', 'knowledge/../a.html', 'knowledge/x/../../a.html', 'knowledge/./a.html',
    'knowledge/.versteckt/a.html', 'knowledge/.a.html', 'knowledge//a.html', 'knowledge/a.html/',
    'knowledge/a.md', 'knowledge/a.HTML', 'knowledge/a.html ', 'knowledge/a.html\n', 'knowledge/a.htm',
    'knowledge\\a.html', 'knowledge/a\\b.html', 'knowledge/a%2e.html', 'http://example.test/a.html',
    ...[':', '*', '?', '"', '<', '>', '|', '%'].map((z) => `knowledge/a${z}b.html`),
    ...[0x00, 0x1f, 0x7f, 0x85, 0x9f, 0x61c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069, 0xd800, 0xdfff]
      .map((z) => `knowledge/a${String.fromCharCode(z)}b.html`),
    lang(401),
  ]) assert.equal(wissenPfadPruefen(p), null, JSON.stringify(p));
});

// ---- Oeffnen ----

function wegeAttrappe(antwort = true) {
  const rufe = [];
  const weg = (name) => async (wert) => {
    rufe.push([name, wert]);
    if (antwort instanceof Error) throw antwort;
    return antwort;
  };
  return { rufe, adresse: weg('adresse'), wissen: weg('wissen'), space: weg('space') };
}

test('ergebnisOeffnen: jeder Dienst geht genau seinen Weg', async () => {
  const w = wegeAttrappe();
  for (const [dienst, kennung] of [['entwurf', ENTWURF], ['rowboat', SEITE], ['werkbank', AUFTRAG]]) {
    assert.deepEqual(await ergebnisOeffnen({ dienst, kennung }, w), { success: true });
  }
  assert.deepEqual(w.rufe.map(([name]) => name), ['adresse', 'wissen', 'space']);
  assert.match(w.rufe[0][1], new RegExp(`^http://127\\.0\\.0\\.1:\\d+/${ENTWURF}/$`));
  assert.equal(w.rufe[1][1], SEITE);
  assert.equal(w.rufe[2][1], 'sales');
});

test('ergebnisOeffnen: abgewiesenes ruft keinen Weg und wirft nie', async () => {
  const w = wegeAttrappe();
  for (const anfrage of [{ dienst: 'rowboat', kennung: 'knowledge/../a.html' }, { dienst: '__proto__', kennung: 'x' }, {}, null, undefined, 'x']) {
    assert.deepEqual(await ergebnisOeffnen(anfrage, w), { success: false, error: NICHT });
  }
  assert.deepEqual(w.rufe, []);
  assert.deepEqual(await ergebnisOeffnen({ dienst: 'rowboat', kennung: SEITE }, undefined), { success: false, error: NICHT });
});

test('ergebnisOeffnen: ein deutscher Satz je Grund, ohne Pfad und Adresse', async () => {
  const nein = wegeAttrappe(false);
  assert.deepEqual(await ergebnisOeffnen({ dienst: 'entwurf', kennung: ENTWURF }, nein), { success: false, error: NICHT });
  assert.deepEqual(await ergebnisOeffnen({ dienst: 'rowboat', kennung: SEITE }, nein), { success: false, error: FEHLT });
  assert.deepEqual(await ergebnisOeffnen({ dienst: 'werkbank', kennung: AUFTRAG }, nein), { success: false, error: KEIN_REITER });
  // Ein Weg, der wirft (Rowboat nicht verbunden), sagt nicht, die Datei fehle.
  const wirft = wegeAttrappe(new Error(`ENOENT ${SEITE}`));
  for (const [dienst, kennung] of [['entwurf', ENTWURF], ['rowboat', SEITE], ['werkbank', AUFTRAG]]) {
    assert.deepEqual(await ergebnisOeffnen({ dienst, kennung }, wirft), { success: false, error: NICHT });
  }
});

// ---- Rowboat-Reiter: wissenOeffnen ----

const ABHOLEN = 'app:consumePendingDeepLink';

function rowboat({ verbunden = true } = {}) {
  const views = [];
  class FakeBrowserView {
    constructor() {
      const view = this;
      this.scripts = [];
      this.handlers = new Map();
      this.kanaele = new Map();
      this.webContents = {
        on: (ch, fn) => view.handlers.set(ch, [...(view.handlers.get(ch) || []), fn]),
        setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {},
        loadURL: async () => {}, loadFile: async () => {},
        executeJavaScript: async (s) => { view.scripts.push(s); },
        mainFrame: {}, ipc: { handle: (ch, fn) => view.kanaele.set(ch, fn), removeHandler: (ch) => view.kanaele.delete(ch) },
      };
      views.push(this);
    }
    setBounds() {}
    ereignis(name, ...args) { for (const fn of this.handlers.get(name) || []) fn({}, ...args); }
    /** Neues Dokument im Hauptrahmen. */
    navigiert() { this.ereignis('did-navigate', 'app://-/index.html'); }
    geladen() { this.ereignis('did-finish-load'); }
    /** App holt beim Einhaengen den gemerkten Link; ab da hoert sie auf rowboat:open-note. */
    eingehaengt() { return this.kanaele.get(ABHOLEN)({}, null); }
    fertig() { this.navigiert(); this.geladen(); this.eingehaengt(); }
  }
  const mainWindow = {
    on() {}, setBrowserView() {}, isDestroyed: () => false, webContents: { send() {} },
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
  };
  const client = new EventEmitter();
  Object.assign(client, {
    connected: verbunden, info: { preloadPath: 'C:/erfunden/preload.js' }, invokeChannels: ['workspace:stat', ABHOLEN], calls: [],
    stat: { kind: 'file', size: 300, isSymlink: false },
    invoke: async (ch, args) => {
      if (ch === ABHOLEN) return { url: null };
      client.calls.push([ch, args]);
      if (client.stat instanceof Error) throw client.stat;
      return client.stat;
    },
  });
  const r = new RowboatManager(mainWindow, {
    BrowserView: FakeBrowserView, shell: {}, dialog: {}, client, overlayDeps: { logger: { log() {}, info() {}, warn() {} } },
  });
  return { r, views, client };
}
const warte = async () => { for (let i = 0; i < 3; i += 1) await new Promise((res) => setImmediate(res)); };
const oeffnet = (pfad) => `window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(pfad)} } }))`;

test('wissenOeffnen: warme Ansicht – fragt sofort nach der Datei und oeffnet sie', async () => {
  const h = rowboat();
  h.r.show();
  h.views[0].fertig();
  const lauf = h.r.wissenOeffnen(SEITE);
  assert.equal(h.client.calls.length, 1, 'ohne Warten');
  assert.equal(await lauf, true);
  assert.deepEqual(h.client.calls, [['workspace:stat', { path: SEITE }]]);
  assert.deepEqual(h.views[0].scripts, [oeffnet(SEITE)]);
});

test('wissenOeffnen: wartet, bis der Reiter aufgeht, die Verbindung steht und die Oberflaeche zuhoert', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = rowboat({ verbunden: false });
  const lauf = h.r.wissenOeffnen(SEITE); // noch keine Ansicht: der Reiter kommt erst nach dem Flug
  await warte();
  h.r.show();
  h.views[0].navigiert(); // die Statuskarte ist nicht die Oberflaeche
  h.views[0].geladen();
  await warte();
  assert.deepEqual(h.client.calls, []);
  h.client.connected = true;
  h.client.emit('connected');
  t.mock.timers.tick(FRIST_MS - 1);
  h.views.at(-1).navigiert();
  h.views.at(-1).geladen();
  await warte();
  assert.deepEqual(h.client.calls, [], 'geladen heisst noch nicht, dass jemand auf das Ereignis hoert');
  assert.deepEqual(await h.views.at(-1).eingehaengt(), { url: null }, 'die Antwort an Rowboat bleibt, wie sie war');
  assert.equal(await lauf, true);
  t.mock.timers.tick(FRIST_MS);
  assert.deepEqual(h.views.at(-1).scripts, [oeffnet(SEITE)]);
});

test('wissenOeffnen: haengt sich die Oberflaeche ein, bevor die Seite fertig geladen ist, zaehlt das auch', async () => {
  const h = rowboat();
  h.r.show();
  const lauf = h.r.wissenOeffnen(SEITE);
  h.views[0].navigiert();
  h.views[0].eingehaengt();
  await warte();
  assert.deepEqual(h.client.calls, [], 'vorher fuehrt Electron kein Skript in der Seite aus');
  h.views[0].geladen();
  assert.equal(await lauf, true);
});

test('wissenOeffnen: die Meldung einer alten Seite gilt nicht fuer die neue', async () => {
  const lagen = {
    'voice laedt neu': (h) => { h.r.reload(); h.views[0].navigiert(); },
    'neu verbunden': (h) => { h.client.emit('connected'); h.views[0].navigiert(); },
    'die alte Seite meldet sich noch waehrend des Ladens': (h) => { h.r.reload(); h.views[0].eingehaengt(); h.views[0].navigiert(); },
    'die Seite laedt sich selbst neu': (h) => { h.views[0].navigiert(); },
    'Ansicht neu gebaut': (h) => {
      const alt = h.views[0].kanaele.get(ABHOLEN);
      h.r._rebuildView();
      h.views[1].navigiert();
      alt({}, null);
      h.views[0].navigiert();
    },
  };
  for (const [lage, neu] of Object.entries(lagen)) {
    const h = rowboat();
    h.r.show();
    h.views[0].fertig();
    neu(h);
    const lauf = h.r.wissenOeffnen(SEITE);
    h.views.at(-1).geladen();
    await warte();
    assert.deepEqual(h.client.calls, [], lage);
    h.views.at(-1).eingehaengt();
    assert.equal(await lauf, true, lage);
    assert.deepEqual(h.views.at(-1).scripts, [oeffnet(SEITE)], lage);
  }
});

test('wissenOeffnen: eine Fehlerseite statt der Oberflaeche hoert nicht zu', async () => {
  const h = rowboat();
  h.r.show();
  h.views[0].fertig();
  h.views[0].ereignis('did-fail-load', -102, 'ERR_CONNECTION_REFUSED', 'app://-/index.html', true);
  const lauf = h.r.wissenOeffnen(SEITE);
  await warte();
  assert.deepEqual(h.client.calls, []);
  h.views[0].fertig();
  assert.equal(await lauf, true);
});

test('wissenOeffnen: eine Navigation, die nicht stattfindet, macht die warme Ansicht nicht kalt', async () => {
  const h = rowboat();
  h.r.show();
  h.views[0].fertig();
  h.views[0].ereignis('did-start-navigation', 'https://example.test/', false, true); // Link in den Browser, verhindert
  h.views[0].ereignis('did-fail-load', -3, 'ERR_ABORTED', 'https://example.test/', true);
  h.views[0].ereignis('did-fail-load', -102, 'ERR_CONNECTION_REFUSED', 'https://example.test/', false); // ein Unterrahmen
  assert.equal(await h.r.wissenOeffnen(SEITE), true);
});

test('wissenOeffnen: die Oberflaeche meldet sich nie – nach 15 s ein Fehler, und spaeter oeffnet sich nichts mehr', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = rowboat();
  h.r.show();
  h.views[0].navigiert();
  h.views[0].geladen();
  let ende = null;
  h.r.wissenOeffnen(SEITE).then((w) => { ende = w; }, (err) => { ende = err; });
  await warte();
  t.mock.timers.tick(FRIST_MS - 1);
  await warte();
  assert.equal(ende, null);
  t.mock.timers.tick(1);
  await warte();
  assert.ok(ende instanceof Error, 'nicht false: die Datei fehlt nicht, Rowboat war nicht da');
  h.views[0].eingehaengt();
  await warte();
  assert.deepEqual(h.client.calls, []);
  assert.deepEqual(h.views[0].scripts, []);
});

test('wissenOeffnen: eine Frist fuer Warten und Fragen; eine spaete Antwort oeffnet nichts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = rowboat();
  h.r.show();
  const antworten = statHaelt(h);
  let ende = null;
  h.r.wissenOeffnen(SEITE).then((w) => { ende = w; }, (err) => { ende = err; });
  t.mock.timers.tick(10000);
  h.views[0].fertig();
  await warte();
  assert.equal(antworten.length, 1);
  t.mock.timers.tick(FRIST_MS - 10000 - 1);
  await warte();
  assert.equal(ende, null);
  t.mock.timers.tick(1);
  await warte();
  assert.ok(ende instanceof Error, '15 s insgesamt, nicht 15 s je Schritt');
  antworten[0]();
  await warte();
  assert.deepEqual(h.views[0].scripts, []);
  // danach geht es wieder
  const lauf = h.r.wissenOeffnen(SEITE);
  antworten[1]();
  assert.equal(await lauf, true);
});

test('wissenOeffnen: Datei fehlt, Ordner, Verknuepfung, falscher Pfad – false, nichts geoeffnet', async () => {
  for (const [stat, pfad] of [
    [null, SEITE], [{ kind: 'dir', isSymlink: false }, SEITE], [{ kind: 'file', isSymlink: true }, SEITE],
    [new Error("ENOENT: no such file or directory, lstat '<Arbeitsordner>/x.html'"), SEITE],
    [Object.assign(new Error('weg'), { code: 'ENOENT' }), SEITE],
    [{ kind: 'file', isSymlink: false }, 'knowledge/../a.html'],
    [{ kind: 'file', isSymlink: false }, undefined],
  ]) {
    const h = rowboat();
    h.r.show();
    h.views[0].fertig();
    h.client.stat = stat;
    assert.equal(await h.r.wissenOeffnen(pfad), false, String(stat && (stat.message || stat.kind)));
    assert.deepEqual(h.views[0].scripts, []);
  }
});

test('wissenOeffnen: ein anderer Fehler der Verbindung ist kein „Datei fehlt“', async () => {
  const h = rowboat();
  h.r.show();
  h.views[0].fertig();
  h.client.stat = new Error('Verbindung zu Rowboat getrennt');
  await assert.rejects(h.r.wissenOeffnen(SEITE));
  assert.deepEqual(h.views[0].scripts, []);
});

/** stat antwortet erst auf Zuruf: antworten[i]() beantwortet die i-te Frage. */
function statHaelt(h) {
  const antworten = [];
  const sonst = h.client.invoke;
  h.client.invoke = (ch, args) => {
    if (ch !== 'workspace:stat') return sonst(ch, args);
    h.client.calls.push([ch, args]);
    return new Promise((res) => { antworten.push(() => res(h.client.stat)); });
  };
  return antworten;
}

test('wissenOeffnen: Ansicht waehrend der Frage neu gebaut – nichts geht in die alte oder die neue', async () => {
  const h = rowboat();
  h.r.show();
  h.views[0].fertig();
  const antworten = statHaelt(h);
  const lauf = h.r.wissenOeffnen(SEITE);
  await warte();
  h.r._rebuildView();
  h.views[1].fertig();
  antworten[0]();
  await assert.rejects(lauf);
  assert.deepEqual(h.views.map((v) => v.scripts), [[], []]);
});

test('wissenOeffnen: der zweite Aufruf gewinnt, beim Warten wie bei der Frage nach der Datei', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ZWEITE = 'knowledge/Konzepte/Umzug.html';
  const h = rowboat();
  h.r.show();
  const erster = assert.rejects(h.r.wissenOeffnen(SEITE));
  const zweiter = h.r.wissenOeffnen(ZWEITE);
  await erster;
  t.mock.timers.tick(FRIST_MS - 1);
  h.views[0].fertig();
  assert.equal(await zweiter, true);
  assert.deepEqual(h.views[0].scripts, [oeffnet(ZWEITE)]);

  const g = rowboat();
  g.r.show();
  g.views[0].fertig();
  const antworten = statHaelt(g);
  const alt = assert.rejects(g.r.wissenOeffnen(SEITE));
  await warte();
  const neu = g.r.wissenOeffnen(ZWEITE);
  await warte();
  antworten[1]();
  assert.equal(await neu, true);
  antworten[0]();
  await alt;
  assert.deepEqual(g.views[0].scripts, [oeffnet(ZWEITE)]);
});

test('wissenOeffnen: endet die App beim Warten, endet auch das Warten', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = rowboat();
  h.r.show();
  const lauf = assert.rejects(h.r.wissenOeffnen(SEITE));
  h.r.destroy();
  await lauf;
});

// ---- Reiter, main.js und preload.js ----

test('eingerichtet: ein Reiter mit Adresse, den die Person nutzen darf', () => {
  const manager = (env, erlaubt = null) => new ExternalSpaceManager(null, { BrowserView: class {}, shell: {}, env, erlaubt: () => erlaubt });
  const env = { SALES_UI_URL: 'http://127.0.0.1:9/' };
  assert.equal(manager(env).eingerichtet('sales'), true);
  assert.equal(manager({}).eingerichtet('sales'), false, 'ohne Adresse zeigte der Reiter nur eine Karte');
  assert.equal(manager(env, ['ideas']).eingerichtet('sales'), false);
  assert.equal(manager(env).eingerichtet('gibt-es-nicht'), false);
  assert.equal(manager({}).eingerichtet('orders'), true, 'eine Seite der App braucht keine Adresse');
});

const MAIN = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

/** ERGEBNIS_WEGE aus main.js mit Attrappen fuer alles, was die Wege benutzen. */
function wegeAusMain(namen) {
  const start = MAIN.indexOf('const ERGEBNIS_WEGE = {');
  assert.ok(start > 0);
  const rufe = [];
  const merke = (name) => (...args) => { rufe.push([name, ...args]); };
  const context = vm.createContext({
    require, process: { env: {} }, shell: { openExternal: async (url) => { rufe.push(['browser', url]); } }, openExternal,
    verborgeneBereiche: require('./zugang-bereiche').verborgeneBereiche, erlaubteBereiche: () => null, aktiveMarke: () => '',
    rowboatManager: { wissenOeffnen: async (pfad) => { rufe.push(['wissen', pfad]); return true; } },
    externalSpaces: { eingerichtet: (id) => id === 'sales' }, currentSpace: 'ideas',
    bringRowboatToFront: merke('rowboat vorn'), showExternalSpaceExclusive: merke('reiter zeigen'),
    handleSpaceNavigation: ({ target_space: ziel }) => { rufe.push(['navigation', ziel]); },
    ...namen,
  });
  const quelle = MAIN.slice(start, MAIN.indexOf('\n};\n', start) + 4);
  return { rufe, wege: vm.runInContext(`${quelle}\nERGEBNIS_WEGE;`, context) };
}

test('main.js: Browser, Rowboat nach vorn und dann die Datei, Reiter Sales', async () => {
  const { rufe, wege } = wegeAusMain();
  for (const [dienst, kennung] of [['entwurf', ENTWURF], ['rowboat', SEITE], ['werkbank', AUFTRAG]]) {
    assert.deepEqual(await ergebnisOeffnen({ dienst, kennung }, wege), { success: true });
  }
  assert.deepEqual(rufe.map(([name]) => name), ['browser', 'rowboat vorn', 'wissen', 'navigation']);
  assert.equal(rufe[2][1], SEITE);
  assert.equal(rufe[3][1], 'sales');
});

test('main.js: steht main schon in Sales, kommt der Reiter direkt; ohne Reiter wird nicht navigiert', async () => {
  const schon = wegeAusMain({ currentSpace: 'sales' });
  assert.equal((await ergebnisOeffnen({ dienst: 'werkbank', kennung: AUFTRAG }, schon.wege)).success, true);
  assert.deepEqual(schon.rufe, [['reiter zeigen', 'sales']]);
  for (const externalSpaces of [null, { eingerichtet: () => false }]) {
    const { rufe, wege } = wegeAusMain({ externalSpaces });
    assert.deepEqual(await ergebnisOeffnen({ dienst: 'werkbank', kennung: AUFTRAG }, wege), { success: false, error: KEIN_REITER });
    assert.deepEqual(rufe, []);
  }
});

test('main.js: ohne Rowboat oder ohne Recht darauf bleibt der Reiter, wo er ist', async () => {
  for (const namen of [{ rowboatManager: null }, { erlaubteBereiche: () => ['ideas'] }]) {
    const { rufe, wege } = wegeAusMain(namen);
    assert.deepEqual(await ergebnisOeffnen({ dienst: 'rowboat', kennung: SEITE }, wege), { success: false, error: NICHT });
    assert.deepEqual(rufe, []);
  }
});

test('main.js: der Browser geht nicht auf – ein deutscher Satz', async () => {
  const { wege } = wegeAusMain({ shell: { openExternal: async () => { throw new Error('nein'); } } });
  assert.deepEqual(await ergebnisOeffnen({ dienst: 'entwurf', kennung: ENTWURF }, wege), { success: false, error: NICHT });
});

test('main.js: nur das Hauptfenster darf fragen', () => {
  const start = MAIN.indexOf("ipcMain.handle('app:ergebnis-oeffnen'");
  assert.ok(start > 0);
  const handler = MAIN.slice(start, MAIN.indexOf(';\n', start));
  assert.match(handler, /\(event, dienst, kennung\) => ergebnisOeffnen\(\s*vomHauptfenster\(event\) \? \{ dienst, kennung \} : null, ERGEBNIS_WEGE\)/);
});

test('preload.js: ergebnisOeffnen schickt nur Dienst und Kennung', async () => {
  const gesendet = [];
  let api = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (_name, a) => { api = a; } },
    ipcRenderer: { send() {}, on() {}, sendSync: () => ({}), invoke: async (...a) => { gesendet.push(a); return { success: true }; } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8'), {
    require: () => electron, process: { env: {} }, module: { exports: {} }, console: { log() {} },
  });
  assert.deepEqual(await api.ergebnisOeffnen('rowboat', SEITE, 'mehr'), { success: true });
  assert.deepEqual(gesendet, [['app:ergebnis-oeffnen', 'rowboat', SEITE]]);
});
