// Klick auf eine Notiz im gezeichneten Konzept (Verweise, Kasten des Video-Rueckwegs): der Hauptprozess hoert in einer
// getrennten Skript-Welt mit und oeffnet nur Dateien, die im Datenblock des Konzepts stehen.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const vm = require('node:vm');

const { KonzeptAnsicht, verweisLauscher, verweisPfadPruefen, verweiseAusKonzept } = require('./konzept-ansicht');
const RowboatManager = require('./rowboat-manager');

const ruhig = { warn() {}, info() {} };
const warte = () => new Promise((res) => setImmediate(res));
const block = (bezuege) => `<script type="application/json" id="rowboat-konzept">${JSON.stringify({ art: 'konzept', bezuege })}</script>`;
const HTML = `<!DOCTYPE html><html><body>${block(['[[Marke/Marke]]', '[[Konzepte/Birne.html|Birne]]'])}</body></html>`;
const PFAD = 'knowledge/Konzepte/Quitte.html';
const MARKE = 'knowledge/Marke/Marke.md';

test('Verweise aus dem Datenblock: so aufgeloest wie im Konzept selbst; Zweifelhaftes faellt weg', () => {
  assert.deepEqual(verweiseAusKonzept(HTML), [MARKE, 'knowledge/Konzepte/Birne.html']);
  assert.deepEqual(verweiseAusKonzept(block(['[[A#Teil]]', '[[A]]', '[[../x]]', '[[/x]]', '[[Kanal/a.html]]', '[[Kanal/a]]', '[[.git/x]]', '[[a.exe:x]]', '', 7, null])), ['knowledge/A.md']);
  for (const html of ['', '<p>x</p>', '<script id="rowboat-konzept">{</script>', block('x'), block(['[[A]]']) + block(['[[B]]']), null]) {
    assert.deepEqual(verweiseAusKonzept(html), [], String(html));
  }
});

test('Verweis-Pfad: Notiz oder Konzept im Wissensordner, sonst null', () => {
  for (const p of [MARKE, 'knowledge/a b/\u00c4pfel \u2013 Video.md', 'knowledge/x.html']) assert.equal(verweisPfadPruefen(p), p);
  for (const p of ['knowledge/../a.md', 'config/a.md', 'knowledge/a.exe', 'knowledge/.x/a.md', 'knowledge/a\u202e.md', 'knowledge/Kanal/a.md', 'knowledge/a::$DATA.md', '/knowledge/a.md', '', null]) {
    assert.equal(verweisPfadPruefen(p), null, String(p));
  }
});

function lauscher(ziele, aktiv = true) {
  const hoerer = new Set();
  const fenster = {
    navigator: { userActivation: { isActive: aktiv } },
    addEventListener: (_n, fn) => hoerer.add(fn), removeEventListener: (_n, fn) => hoerer.delete(fn),
  };
  fenster.window = fenster;
  const ergebnis = [];
  vm.createContext(fenster);
  vm.runInContext(verweisLauscher(ziele), fenster).then((v) => ergebnis.push(v));
  const seite = vm.runInContext('window', fenster);
  return { ergebnis, hoerer, melde: (data, source = seite) => { for (const fn of [...hoerer]) fn({ data, source }); } };
}

test('Lauscher: nur nach einer echten Handlung, nur eigene Verweise, nur aus der Seite selbst', async () => {
  const still = lauscher([MARKE], false);
  still.melde({ type: 'rowboat:notiz-oeffnen', pfad: MARKE });
  await warte();
  assert.deepEqual(still.ergebnis, [], 'ohne Klick passiert nichts');
  const l = lauscher([MARKE]);
  for (const d of [null, 'x', { type: 'anders', pfad: MARKE }, { type: 'rowboat:notiz-oeffnen', pfad: 'knowledge/geheim.md' }, { type: 'rowboat:notiz-oeffnen' }]) l.melde(d);
  l.melde({ type: 'rowboat:notiz-oeffnen', pfad: MARKE }, {});
  await warte();
  assert.deepEqual(l.ergebnis, []);
  l.melde({ type: 'rowboat:notiz-oeffnen', pfad: MARKE });
  await warte();
  assert.deepEqual(l.ergebnis, [MARKE]);
  assert.equal(l.hoerer.size, 0, 'danach hoert er nicht weiter');
});

test('Lauscher: ein Pfad mit </script> oder Zeilentrennern bleibt Text', () => {
  assert.doesNotThrow(() => new vm.Script(verweisLauscher(['knowledge/a"\u2028</script>.md'])));
});

function fakeElectron() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      const wc = Object.assign(new EventEmitter(), {
        welten: [], closed: false, setWindowOpenHandler() {}, loadURL: async () => {}, loadFile: async () => {}, send() {},
        close() { this.closed = true; }, isDestroyed() { return this.closed; }, ipc: { on() {} },
        executeJavaScriptInIsolatedWorld(welt, skripte) { return new Promise((ok, ab) => this.welten.push({ welt, code: skripte[0].code, ok, ab })); },
      });
      this.webContents = wc;
      views.push(this);
    }
    setBounds() {}
  }
  const ses = {
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, on() {}, webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} },
    protocol: { handle() {}, isProtocolHandled: () => false }, setProxy: async () => {}, resolveProxy: async () => 'PROXY 127.0.0.1:9',
    clearStorageData: async () => {}, clearCache: async () => {},
  };
  return { views, BrowserView: FakeBrowserView, session: { fromPartition: () => ses }, win: { addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false } };
}

test('Ansicht: hoert in einer eigenen Welt, meldet nur Gelistetes und hoert danach wieder', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ ...e, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  await k.zeigen({ mainWindow: e.win, pfad: PFAD, html: HTML });
  const wc = e.views[1].webContents;
  assert.equal(e.views[1].options.webPreferences.preload, undefined, 'weiterhin kein Preload');
  assert.ok(wc.welten[0].welt >= 1000, 'nie die Welt der Seite (0) oder von Electron (999)');
  wc.welten[0].ok(MARKE);
  await warte();
  assert.deepEqual(aktionen, [['verweis', PFAD, MARKE]]);
  assert.equal(wc.welten.length, 2);
  wc.welten[1].ok('knowledge/geheim.md');
  await warte();
  assert.equal(aktionen.length, 1, 'was nicht im Datenblock steht, geht nie hinaus');
});

test('Ansicht: ohne Verweise kein Lauscher, kein Verweis auf sich selbst, nach dem Schliessen keine Aktion', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ ...e, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  await k.zeigen({ mainWindow: e.win, pfad: PFAD, html: `<p>x</p>${block(['[[Konzepte/Quitte.html]]'])}` });
  assert.equal(e.views[1].webContents.welten.length, 0);
  await k.zeigen({ mainWindow: e.win, pfad: PFAD, html: HTML });
  const wc = e.views[2].webContents;
  await k.schliessen();
  wc.welten[0].ok(MARKE);
  await warte();
  assert.deepEqual(aktionen, []);
});

// ---- Rowboat-Reiter ----

async function rowboat() {
  const views = [];
  class FakeBrowserView {
    constructor() {
      const wc = Object.assign(new EventEmitter(), {
        scripts: [], setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {}, loadURL: async () => {}, loadFile: async () => {},
        executeJavaScript: async (s) => { wc.scripts.push(s); if (wc.beimOeffnen) await wc.beimOeffnen(); }, mainFrame: {}, ipc: { handle() {}, removeHandler() {} },
      });
      this.webContents = wc;
      views.push(this);
    }
    setBounds() {}
  }
  const mainWindow = {
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const client = Object.assign(new EventEmitter(), {
    connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: ['workspace:readFile'], fehlt: false, showApp: () => true,
    async invoke(ch) {
      if (ch !== 'workspace:stat') return { data: '<p>x</p>' };
      if (client.fehlt) throw new Error('ENOENT');
      return { kind: 'file', size: 300, isSymlink: false };
    },
  });
  const konzept = {
    geschlossen: 0, istOffen: false, onAktion: null, async zeigen() { this.istOffen = true; }, async schliessen() { this.geschlossen += 1; this.istOffen = false; },
    async destroy() {}, offen() { return this.istOffen; }, setBounds() {}, verbergen() {},
  };
  const r = new RowboatManager(mainWindow, { BrowserView: FakeBrowserView, shell: {}, dialog: {}, client, konzeptAnsicht: konzept, overlayDeps: { logger: ruhig } });
  r.show();
  views.at(-1).webContents.emit('did-finish-load');
  await r.konzeptZeigen(PFAD);
  return { r, wc: views[0].webContents, client, konzept };
}

test('Rowboat: Klick auf eine Notiz oeffnet sie und nimmt das Bild weg', async () => {
  const h = await rowboat();
  await h.konzept.onAktion('verweis', PFAD, MARKE);
  assert.deepEqual(h.wc.scripts, [`window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(MARKE)} } }))`]);
  assert.equal(h.konzept.offen(), false);
});

test('Rowboat: fehlt die Notiz oder passt der Pfad nicht, bleibt das Bild stehen', async () => {
  const h = await rowboat();
  await h.konzept.onAktion('verweis', PFAD, 'knowledge/../geheim.md');
  h.client.fehlt = true;
  await h.konzept.onAktion('verweis', PFAD, MARKE);
  assert.deepEqual(h.wc.scripts, []);
  assert.equal(h.konzept.offen(), true);
});

test('Rowboat: Verweis auf ein anderes Konzept schliesst dessen neues Bild nicht wieder', async () => {
  const h = await rowboat();
  h.wc.beimOeffnen = () => h.r.konzeptZeigen('knowledge/Konzepte/Birne.html');
  await h.konzept.onAktion('verweis', PFAD, 'knowledge/Konzepte/Birne.html');
  assert.equal(h.konzept.offen(), true);
  assert.equal(h.konzept.geschlossen, 0);
});
