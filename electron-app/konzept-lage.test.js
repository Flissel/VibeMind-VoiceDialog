// Gezeichnetes Konzept neben Rowboats Liste: Lage-Meldungen pruefen, Ansicht einpassen, verbergen, wieder zeigen.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { ansichtLegen, lagePruefen, nurHauptrahmen } = require('./ansicht-lage');
const { KonzeptAnsicht, LEISTE_STAND } = require('./konzept-ansicht');
const { konzeptGezeichnetLage, konzeptGezeichnetZeigen } = require('./rowboat-embed-view');
const RowboatManager = require('./rowboat-manager');

const A = 'knowledge/Konzepte/A.html';
const B = 'knowledge/Konzepte/B.html';
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const ruhig = { warn() {}, info() {} };
const takt = () => new Promise((r) => setImmediate(r));

// ---- Kanal ----

test('Lage: nur Wissens-HTML und brauchbare Zahlen kommen an, alles andere ist ok false', () => {
  const an = [];
  const melde = (...a) => { an.push(a); return true; };
  assert.deepEqual(konzeptGezeichnetLage({ path: A, lage: 'sichtbar', flaeche: FLAECHE }, melde), { ok: true });
  assert.deepEqual(konzeptGezeichnetLage({ path: A, lage: 'verdeckt' }, melde), { ok: true });
  assert.deepEqual(konzeptGezeichnetLage({ path: A, lage: 'weg', flaeche: FLAECHE }, melde), { ok: true });
  assert.deepEqual(an, [[A, 'sichtbar', FLAECHE], [A, 'verdeckt', null], [A, 'weg', null]]);
  for (const args of [
    null, {}, 'x', { path: 'config/a.html', lage: 'weg' }, { path: 'knowledge/../a.html', lage: 'weg' }, { path: A }, { path: A, lage: 'gross' },
    { path: A, lage: 'sichtbar' },
    { path: A, lage: 'sichtbar', flaeche: { ...FLAECHE, x: NaN } },
    { path: A, lage: 'sichtbar', flaeche: { ...FLAECHE, width: Infinity } },
    { path: A, lage: 'sichtbar', flaeche: { ...FLAECHE, height: 0 } },
    { path: A, lage: 'sichtbar', flaeche: { ...FLAECHE, y: '80' } },
  ]) assert.deepEqual(konzeptGezeichnetLage(args, melde), { ok: false }, JSON.stringify(args));
  assert.equal(an.length, 3);
  assert.deepEqual(konzeptGezeichnetLage({ path: A, lage: 'weg' }, undefined), { ok: false });
});

test('Zeichnen: die Flaeche geht geprueft mit, eine kaputte zaehlt als keine', async () => {
  const an = [];
  const zeigen = (...a) => { an.push(a); return { gezeigt: true }; };
  await konzeptGezeichnetZeigen({ path: A, flaeche: { ...FLAECHE, fremd: 1 } }, zeigen);
  await konzeptGezeichnetZeigen({ path: A, flaeche: { x: 1 } }, zeigen);
  await konzeptGezeichnetZeigen({ path: A }, zeigen);
  assert.deepEqual(an, [[A, FLAECHE], [A, null], [A, null]]);
});

// ---- RowboatManager ----

function aufbau({ marketing = true } = {}) {
  const views = [];
  class FakeBrowserView {
    constructor() {
      this.ipcHandlers = new Map();
      this.hoerer = {};
      this.webContents = {
        on: (name, fn) => { (this.hoerer[name] ||= []).push(fn); }, setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {},
        loadURL: async () => {}, loadFile: async () => {}, executeJavaScript: async () => {}, mainFrame: {},
        ipc: { handle: (ch, fn) => this.ipcHandlers.set(ch, fn), removeHandler: (ch) => this.ipcHandlers.delete(ch) },
      };
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
  }
  const mainWindow = {
    groesse: { x: 0, y: 0, width: 1200, height: 800 },
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false,
    getContentBounds() { return this.groesse; }, webContents: { send() {} },
  };
  const client = new EventEmitter();
  Object.assign(client, { connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: [], showApp: () => true });
  client.invoke = async (ch) => { if (client.warte) await client.warte; return ch === 'workspace:stat' ? { kind: 'file', size: 9 } : { data: '<p>x</p>' }; };
  const konzept = {
    gezeigt: [], offenerPfad: null, bounds: null, wahl: null, verborgen: false,
    // Wie die echte Ansicht: schon waehrend loadURL offen, und wer dann schliesst, laesst das Zeigen scheitern.
    laden: null,
    async zeigen({ pfad, gilt, legen }) {
      await takt();
      if (!gilt()) throw new Error('inzwischen geschlossen');
      this.gezeigt.push(pfad); this.offenerPfad = pfad; this.verborgen = false;
      legen();
      if (this.laden) await this.laden;
      if (this.offenerPfad !== pfad) throw new Error('inzwischen geschlossen');
      return { gezeigt: true };
    },
    async schliessen() { this.offenerPfad = null; },
    async destroy() {},
    offen() { return this.offenerPfad !== null; },
    setBounds(b, wahl) { this.bounds = b; this.wahl = wahl; },
    verbergen(ja) { this.verborgen = ja; },
  };
  const reiter = [];
  const r = new RowboatManager(mainWindow, {
    BrowserView: FakeBrowserView, shell: { openExternal: async () => {} }, dialog: {}, client, konzeptAnsicht: konzept, overlayDeps: { logger: ruhig },
  });
  r._zumSpaceReiter = (url) => { reiter.push(url); return marketing; };
  r.show();
  return { r, client, konzept, mainWindow, reiter, views };
}

test('gezeichnet liegt das Konzept genau auf Rowboats Bereich, um den Kopf der App versetzt', async () => {
  const h = aufbau();
  assert.deepEqual(await h.r.konzeptZeigen(A, FLAECHE), { gezeigt: true });
  assert.deepEqual(h.konzept.bounds, { x: 272, y: 155, width: 900, height: 600 });
  assert.deepEqual(h.konzept.wahl, { eingepasst: true });
  assert.equal(h.r.konzeptLage(A, 'sichtbar', { x: 400, y: 80, width: 700, height: 600 }), true);
  assert.deepEqual(h.konzept.bounds, { x: 400, y: 155, width: 700, height: 600 });
});

test('eine alte Rowboat-Seite ohne Flaeche: wie bisher ueber dem ganzen Reiter', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A);
  assert.deepEqual(h.konzept.bounds, { x: 0, y: 75, width: 1200, height: 725 });
  assert.deepEqual(h.konzept.wahl, { eingepasst: false });
});

test('nie ueber den Reiter hinaus; bleibt kein Platz, ist es verborgen und kommt mit dem Platz zurueck', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A, { x: -50, y: -50, width: 9000, height: 9000 });
  assert.deepEqual(h.konzept.bounds, { x: 0, y: 75, width: 1200, height: 725 });
  h.r.konzeptLage(A, 'sichtbar', { x: 272, y: 80, width: 900, height: 28 });
  assert.equal(h.konzept.verborgen, true, 'nur Platz fuer die Leiste');
  h.r.konzeptLage(A, 'sichtbar', FLAECHE);
  assert.equal(h.konzept.verborgen, false);
  h.mainWindow.groesse = { x: 0, y: 0, width: 800, height: 500 };
  h.r.updateBounds();
  assert.deepEqual(h.konzept.bounds, { x: 272, y: 155, width: 528, height: 345 }, 'kleineres Fenster, Meldung steht noch aus');
});

test('verdeckt nimmt es kurz ab, auch ueber eine Groessenaenderung hinweg', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A, FLAECHE);
  h.r.konzeptLage(A, 'verdeckt', null);
  h.r.updateBounds();
  assert.equal(h.konzept.verborgen, true);
  assert.equal(h.konzept.offen(), true, 'bleibt offen');
  h.r.konzeptLage(A, 'sichtbar', FLAECHE);
  assert.equal(h.konzept.verborgen, false);
});

test('Meldungen zu einem anderen oder geschlossenen Konzept aendern nichts', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A, FLAECHE);
  assert.equal(h.r.konzeptLage(B, 'weg', null), false);
  assert.equal(h.konzept.offenerPfad, A);
  h.konzept.onAktion('lesefassung', A);
  assert.equal(h.r.konzeptLage(A, 'sichtbar', FLAECHE), false);
  assert.equal(h.konzept.offen(), false, 'Lesefassung gewaehlt: eine Groessenaenderung holt es nicht zurueck');
});

test('weggeklickt, waehrend es noch laedt: es erscheint nicht mehr, und das ist kein Fehler', async () => {
  const h = aufbau();
  let weiter;
  h.client.warte = new Promise((r) => { weiter = r; });
  const lauf = h.r.konzeptZeigen(A, FLAECHE);
  assert.equal(h.r.konzeptLage(A, 'weg', null), true);
  weiter();
  assert.deepEqual(await lauf, { gezeigt: false });
  assert.deepEqual(h.konzept.gezeigt, []);
});

test('schnell A, B, A: am Ende steht A, B erscheint nie', async () => {
  const h = aufbau();
  const eins = h.r.konzeptZeigen(A, FLAECHE);
  h.r.konzeptLage(A, 'weg', null);
  const zwei = h.r.konzeptZeigen(B, FLAECHE);
  h.r.konzeptLage(B, 'weg', null);
  const drei = h.r.konzeptZeigen(A, FLAECHE);
  assert.deepEqual(await Promise.all([eins, zwei, drei]), [{ gezeigt: false }, { gezeigt: false }, { gezeigt: true }]);
  assert.deepEqual(h.konzept.gezeigt, [A]);
});

test('anderer Reiter und zurueck, auch ueber „Video ansehen“: das Konzept ist wieder gezeichnet', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A, FLAECHE);
  h.r.hide();
  assert.equal(h.konzept.offen(), false);
  h.r.show();
  await takt(); await takt(); await takt();
  assert.equal(h.konzept.offenerPfad, A);
  assert.deepEqual(h.konzept.bounds, { x: 272, y: 155, width: 900, height: 600 });
  h.konzept.onAktion('video', A, 'https://seite.example/v');
  h.r.hide();
  h.r.show();
  await takt(); await takt(); await takt();
  assert.equal(h.konzept.offenerPfad, A);
  assert.deepEqual(h.reiter, ['https://seite.example/v']);
});

const ruhe = async () => { for (let i = 0; i < 6; i += 1) await takt(); };

test('schon beim Anhaengen liegt es richtig, nicht erst nach dem Laden', async () => {
  const h = aufbau();
  let weiter;
  h.konzept.laden = new Promise((r) => { weiter = r; });
  const lauf = h.r.konzeptZeigen(A, FLAECHE);
  await ruhe();
  assert.deepEqual(h.konzept.bounds, { x: 272, y: 155, width: 900, height: 600 });
  h.r.konzeptLage(A, 'verdeckt', null);
  assert.equal(h.konzept.verborgen, true, 'auch waehrend des Ladens');
  weiter();
  assert.deepEqual(await lauf, { gezeigt: true });
  assert.equal(h.konzept.verborgen, true);
});

test('geoeffnet, waehrend der Reiter nicht vorn ist: gezeichnet wird bei der Ankunft', async () => {
  const h = aufbau();
  h.r.hide();
  assert.deepEqual(await h.r.konzeptZeigen(A, null), { gezeigt: false });
  h.r.konzeptLage(A, 'verdeckt', null);
  h.r.konzeptLage(A, 'sichtbar', FLAECHE);
  assert.deepEqual(h.konzept.gezeigt, []);
  h.r.show();
  await ruhe();
  assert.equal(h.konzept.offenerPfad, A);
  assert.deepEqual(h.konzept.bounds, { x: 272, y: 155, width: 900, height: 600 });
  assert.equal(h.r.konzeptLage(A, 'sichtbar', { ...FLAECHE, x: 400 }), true);
  assert.equal(h.konzept.bounds.x, 400, 'zieht danach mit');
});

test('geoeffnet und wieder verlassen, waehrend der Reiter nicht vorn ist: es erscheint nichts', async () => {
  const h = aufbau();
  h.r.hide();
  await h.r.konzeptZeigen(A, FLAECHE);
  assert.equal(h.r.konzeptLage(A, 'weg', null), true);
  h.r.show();
  await ruhe();
  assert.deepEqual(h.konzept.gezeigt, []);
});

test('Reiterwechsel mitten im Lesen oder Laden: kein Fehler, nach der Rueckkehr ist es gezeichnet', async () => {
  for (const wo of ['lesen', 'laden']) {
    const h = aufbau();
    let weiter;
    const halt = new Promise((r) => { weiter = r; });
    if (wo === 'lesen') h.client.warte = halt; else h.konzept.laden = halt;
    const lauf = h.r.konzeptZeigen(A, FLAECHE);
    await ruhe();
    h.r.hide();
    weiter();
    assert.deepEqual(await lauf, { gezeigt: false }, wo);
    assert.equal(h.konzept.offen(), false, wo);
    h.r.show();
    await ruhe();
    assert.equal(h.konzept.offenerPfad, A, wo);
  }
});

test('eine alte Seite (ohne Flaeche und Meldungen): nach dem Reiterwechsel nicht ungefragt wieder gezeichnet', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A);
  h.r.hide();
  h.r.show();
  await ruhe();
  assert.deepEqual(h.konzept.gezeigt, [A]);
  assert.equal(h.konzept.offen(), false);
});

test('selbst geschlossen (fremde Adresse) oder gescheitert: kommt mit dem Reiter nicht zurueck', async () => {
  const selbst = aufbau();
  await selbst.r.konzeptZeigen(A, FLAECHE);
  selbst.konzept.offenerPfad = null;
  const kaputt = aufbau();
  kaputt.konzept.zeigen = async () => { throw new Error('Datei zu gross'); };
  await assert.rejects(kaputt.r.konzeptZeigen(A, FLAECHE), /zu gross/);
  kaputt.konzept.zeigen = async ({ pfad }) => { kaputt.konzept.gezeigt.push(pfad); };
  for (const h of [selbst, kaputt]) { h.r.hide(); h.r.show(); await ruhe(); }
  assert.deepEqual(selbst.konzept.gezeigt, [A]);
  assert.deepEqual(kaputt.konzept.gezeigt, []);
});

test('nicht wieder gezeichnet: Lesefassung gewaehlt, Marketing nicht da oder Rowboat neu geladen', async () => {
  const lese = aufbau();
  await lese.r.konzeptZeigen(A, FLAECHE);
  lese.konzept.onAktion('lesefassung', A);
  const ohne = aufbau({ marketing: false });
  await ohne.r.konzeptZeigen(A, FLAECHE);
  ohne.konzept.onAktion('video', A, 'https://seite.example/v');
  const neu = aufbau();
  await neu.r.konzeptZeigen(A, FLAECHE);
  neu.r.hide();
  neu.r.reload();
  for (const h of [lese, ohne, neu]) {
    h.r.hide();
    h.r.show();
    await takt(); await takt(); await takt();
    assert.deepEqual(h.konzept.gezeigt, [A]);
  }
});

test('Rowboat laedt neu, waehrend ein Konzept offen ist: es bleibt nicht ueber der neuen Seite stehen', async () => {
  const h = aufbau();
  await h.r.konzeptZeigen(A, FLAECHE);
  h.r.reload();
  assert.equal(h.konzept.offen(), false);
  // Auch wenn die Seite sich selbst neu laedt.
  await h.r.konzeptZeigen(A, FLAECHE);
  for (const fn of h.views[0].hoerer['did-navigate']) fn();
  assert.equal(h.konzept.offen(), false);
});

// ---- Baustein ohne Konzept ----

test('ansicht-lage: eine andere Ansicht mit eigenem Kanal kommt ohne alles aus, was Konzepten gehoert', () => {
  const quelle = fs.readFileSync(path.join(__dirname, 'ansicht-lage.js'), 'utf8');
  assert.doesNotMatch(quelle, /require\(/);
  const rufe = [];
  const andere = { setBounds: (...a) => rufe.push(['lage', ...a]), verbergen: (ja) => rufe.push(['verbergen', ja]) };
  const reiter = { x: 0, y: 75, width: 1200, height: 725 };
  const meldung = lagePruefen({ lage: 'sichtbar', flaeche: FLAECHE });
  ansichtLegen(andere, { reiter, flaeche: meldung.flaeche });
  ansichtLegen(andere, { reiter, flaeche: meldung.flaeche, verdeckt: true });
  assert.deepEqual(rufe, [['lage', { x: 272, y: 155, width: 900, height: 600 }, { eingepasst: true }], ['verbergen', false], ['verbergen', true]]);
  const wc = { mainFrame: {} };
  const kanal = nurHauptrahmen(wc, (args) => args);
  assert.equal(kanal({ senderFrame: wc.mainFrame }, 7), 7);
  assert.throws(() => kanal({ senderFrame: {} }, 7), /Rowboats Oberflaeche/);
  assert.throws(() => kanal(null, 7), /Rowboats Oberflaeche/);
});

// ---- Ansicht ----

test('Ansicht: verbergen nimmt Leiste und Bild ab und haengt sie wieder an; gilt() false oeffnet nichts', async () => {
  const views = [];
  class FakeBrowserView {
    constructor() {
      const wc = new EventEmitter();
      Object.assign(wc, {
        sent: [], ipc: { on() {} }, loadURL: async () => {}, loadFile: async () => {}, close() {}, isDestroyed: () => false,
        send: (ch, p) => wc.sent.push([ch, p]), setWindowOpenHandler() {},
      });
      this.webContents = wc;
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
  }
  const win = {
    haengt: [], addBrowserView(v) { this.haengt.push(v); }, removeBrowserView(v) { this.haengt = this.haengt.filter((x) => x !== v); }, isDestroyed: () => false,
  };
  const k = new KonzeptAnsicht({ BrowserView: FakeBrowserView, session: {}, logger: ruhig });
  k.sitzungOk = Promise.resolve(true);
  await assert.rejects(k.zeigen({ mainWindow: win, pfad: A, html: '<p>x</p>', gilt: () => false }), /inzwischen geschlossen/);
  assert.equal(views.length, 0);
  await k.zeigen({ mainWindow: win, pfad: A, html: '<p>x</p>', gilt: () => true });
  const [leiste, bild] = views;
  k.setBounds({ x: 272, y: 155, width: 900, height: 600 }, { eingepasst: true });
  assert.deepEqual(leiste.webContents.sent.at(-1), [LEISTE_STAND, { titel: 'A', notiz: false, video: false, eingepasst: true }]);
  k.verbergen(true);
  k.verbergen(true);
  assert.deepEqual(win.haengt, []);
  assert.equal(k.offen(), true);
  k.verbergen(false);
  assert.deepEqual(win.haengt, [leiste, bild]);
  k.verbergen(true);
  await k.schliessen();
  k.verbergen(false);
  assert.deepEqual(win.haengt, [], 'geschlossen: nichts haengt sich wieder an');
});

test('Leiste: eingepasst ohne Titel und Graph-Knopf, sonst mit beidem', () => {
  const el = {};
  for (const id of ['lesefassung', 'graph', 'notiz', 'video', 'titel', 'kopf']) el[id] = { hidden: false, addEventListener() {} };
  let stand;
  const window = { konzeptLeiste: { beiStand: (fn) => { stand = fn; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'konzept-leiste-seite.js'), 'utf8'), { window, document: { getElementById: (id) => el[id] } });
  stand({ titel: 'A', notiz: true, video: true, eingepasst: true });
  assert.deepEqual([el.kopf.hidden, el.graph.hidden, el.video.hidden, el.notiz.hidden], [true, true, false, false]);
  stand({ titel: 'A', notiz: false, video: false, eingepasst: false });
  assert.deepEqual([el.kopf.hidden, el.graph.hidden, el.video.hidden, el.notiz.hidden], [false, false, true, true]);
});
