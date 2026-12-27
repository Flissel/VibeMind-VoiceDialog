// Knopf „Notiz zum Video öffnen“ in der Konzept-Leiste: Pfad aus dem Kasten des Video-Rueckwegs, Leiste, Rowboat.
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const { KonzeptAnsicht, LEISTE_KANAL, LEISTE_STAND, leistenAktion, notizAusKonzept, notizPfadPruefen } = require('./konzept-ansicht');
const RowboatManager = require('./rowboat-manager');

// Genau die Form, die der Werkbank-Bote schreibt (video_rueckweg.py, _kasten; html.escape mit quote=True).
function kasten(pfadRoh) {
  return '<aside id="rowboat-video-rueckweg"><p>Video fertig (Fassung 1, 3:05): Quitte</p>'
    + `<button type="button" data-pfad="${pfadRoh}" `
    + "onclick=\"parent.postMessage({type:'rowboat:notiz-oeffnen',pfad:this.dataset.pfad},'*')\">"
    + 'Notiz zum Video \u00f6ffnen</button></aside>';
}
const seite = (innen) => `<!DOCTYPE html><html><body><h1>Quitte</h1>${innen}</body></html>`;
const NOTIZ = 'knowledge/Konzepte/Quitte \u2013 Video.md';

// ---- reine Entscheidungen ----

test('Notiz-Pfad: nur eine .md-Datei direkt in knowledge/Konzepte/, sonst null', () => {
  assert.equal(notizPfadPruefen(NOTIZ), NOTIZ);
  assert.equal(notizPfadPruefen('knowledge/Konzepte/a.md'), 'knowledge/Konzepte/a.md');
  for (const p of [
    '', null, 42, {}, 'knowledge/Konzepte/', 'knowledge/Konzepte/.md', 'knowledge/Konzepte/.versteckt.md',
    'knowledge/Konzepte/a.html', 'knowledge/Konzepte/a.md.html', 'knowledge/Konzepte/a.MDX',
    'knowledge/Kanal/a.md', 'knowledge/a.md', 'knowledge/konzepte/a.md', 'Konzepte/a.md',
    'knowledge/Konzepte/unter/a.md', 'knowledge/Konzepte/../a.md', 'knowledge/Konzepte/../../etc/a.md',
    '/knowledge/Konzepte/a.md', 'knowledge\\Konzepte\\a.md', 'knowledge//Konzepte/a.md', './knowledge/Konzepte/a.md',
    'knowledge/Konzepte/a:b.md', 'knowledge/Konzepte/a?.md', 'knowledge/Konzepte/a\u0000.md', 'knowledge/Konzepte/a\n.md',
    'knowledge/Konzepte/a.md ', 'knowledge/Konzepte/a.md.', 'knowledge/Konzepte/' + 'a'.repeat(600) + '.md',
    'knowledge/Konzepte/a\u0085.md', 'knowledge/Konzepte/a\u202e.md', 'knowledge/Konzepte/a\u2066.md', 'knowledge/Konzepte/a\u200f.md',
  ]) assert.equal(notizPfadPruefen(p), null, JSON.stringify(p));
});

test('Notiz aus dem Konzept: der eine Kasten des Rueckwegs mit seinem Pfad (Entitaeten aufgeloest)', () => {
  assert.equal(notizAusKonzept(seite(kasten('knowledge/Konzepte/Quitte \u2013 Video.md'))), NOTIZ);
  assert.equal(notizAusKonzept(seite(kasten('knowledge/Konzepte/Q &quot;B&quot; \u2013 Video.md'))), null,
    'Anfuehrungszeichen sind im Dateinamen verboten');
  assert.equal(notizAusKonzept(seite(kasten('knowledge/Konzepte/Q &lt;C&gt; \u2013 Video.md'))), null,
    'spitze Klammern sind im Dateinamen verboten');
  assert.equal(notizAusKonzept(seite(kasten('knowledge/Konzepte/Q &#39;D&#39; \u2013 Video.md'))),
    "knowledge/Konzepte/Q 'D' \u2013 Video.md");
  assert.equal(notizAusKonzept(seite(kasten('knowledge/Konzepte/Q &amp; &#x27;A&#x27; \u2013 Video.md'))),
    "knowledge/Konzepte/Q & 'A' \u2013 Video.md");
});

test('Notiz aus dem Konzept: ohne, doppelt, fremd oder zweifelhaft – null', () => {
  for (const html of [
    null, 42, '', seite('<p>kein Kasten</p>'),
    seite(kasten('knowledge/Konzepte/a.md') + kasten('knowledge/Konzepte/b.md')),
    seite('<aside id="rowboat-video-rueckweg"><p>ohne Knopf</p></aside>'),
    seite('<aside id="rowboat-video-rueckweg"><button data-pfad="knowledge/Konzepte/a.md"></button>'
      + '<button data-pfad="knowledge/Konzepte/b.md"></button></aside>'),
    seite('<aside id="rowboat-video-rueckweg"><p>offen'),
    seite('<button data-pfad="knowledge/Konzepte/a.md"></button><aside id="rowboat-video-rueckweg"></aside>'),
    seite(kasten('knowledge/Kanal/a.md')),
    seite(kasten('knowledge/Konzepte/../a.md')),
    seite(kasten('knowledge/Konzepte/a.html')),
    seite(kasten('knowledge/Konzepte/a&amp;b&nbsp;.md')),
    seite(kasten('knowledge/Konzepte/a&#x2F;..&#x2F;b.md')),
    seite(kasten('knowledge/Konzepte/a&#58;b.md')),
    'x'.repeat(5 * 1024 * 1024),
  ]) assert.equal(notizAusKonzept(html), null, typeof html === 'string' ? html.slice(0, 120) : String(html));
});

test('Leiste kennt das dritte Wort notiz', () => {
  assert.equal(leistenAktion('notiz'), 'notiz');
  assert.equal(leistenAktion('Notiz'), null);
});

// ---- Ansicht mit Attrappen ----

function fakeElectron() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      const wc = {
        loads: [], sent: [], closed: false, ipcOn: new Map(), handlers: new Map(),
        on(ch, fn) { this.handlers.set(ch, fn); }, setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {}, setAudioMuted() {},
        loadURL: async (u) => { wc.loads.push(u); }, loadFile: async (f) => { wc.loads.push(f); },
        send: (ch, p) => wc.sent.push([ch, p]), close: () => { wc.closed = true; }, isDestroyed: () => wc.closed,
        mainFrame: { name: 'haupt' },
      };
      wc.ipc = { on: (ch, fn) => wc.ipcOn.set(ch, fn) };
      this.webContents = wc;
      views.push(this);
    }
    setBounds() {}
  }
  const ses = {
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, on() {},
    webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} },
    protocol: { handle() {}, isProtocolHandled: () => false },
    setProxy: async () => {}, resolveProxy: async () => 'PROXY 127.0.0.1:9',
    clearStorageData: async () => {}, clearCache: async () => {},
  };
  const session = { fromPartition: () => ses };
  const win = { attached: [], addBrowserView(v) { this.attached.push(v); }, removeBrowserView(v) { this.attached = this.attached.filter((x) => x !== v); }, isDestroyed: () => false };
  return { views, FakeBrowserView, session, win };
}
const ruhig = { warn() {}, info() {} };

test('Ansicht: Leiste erfaehrt nur ja/nein, nie den Pfad; notiz geht mit dem geprueften Notiz-Pfad hinaus', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/Quitte.html', html: seite(kasten('knowledge/Konzepte/Quitte \u2013 Video.md')) });
  const leiste = e.views[0];
  assert.deepEqual(leiste.webContents.sent.at(-1), [LEISTE_STAND, { titel: 'Quitte', notiz: true, video: false, eingepasst: false }]);
  assert.ok(!JSON.stringify(leiste.webContents.sent).includes('Video.md'), 'kein Pfad an die Leiste');
  const kanal = leiste.webContents.ipcOn.get(LEISTE_KANAL);
  kanal({}, 'notiz');
  kanal({ senderFrame: { name: 'fremd' } }, 'notiz');
  assert.deepEqual(aktionen, [['notiz', 'knowledge/Konzepte/Quitte.html', NOTIZ]]);
});

test('Ansicht: ohne Kasten kein Knopf, und notiz wird ignoriert; neues Konzept ohne Kasten vergisst die alte Notiz', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/A.html', html: seite(kasten('knowledge/Konzepte/A \u2013 Video.md')) });
  await k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/B.html', html: seite('<p>B</p>') });
  const leiste = e.views[0];
  assert.deepEqual(leiste.webContents.sent.at(-1), [LEISTE_STAND, { titel: 'B', notiz: false, video: false, eingepasst: false }]);
  leiste.webContents.ipcOn.get(LEISTE_KANAL)({}, 'notiz');
  assert.deepEqual(aktionen, []);
  await k.schliessen();
  leiste.webContents.ipcOn.get(LEISTE_KANAL)({}, 'notiz');
  assert.deepEqual(aktionen, []);
});

test('Ansicht: ein Kasten, der auf eine andere Notiz zeigt, gibt keinen Knopf (nur die eigene Video-Notiz)', async () => {
  const e = fakeElectron();
  const aktionen = [];
  const k = new KonzeptAnsicht({ BrowserView: e.FakeBrowserView, session: e.session, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  for (const [pfad, notiz] of [
    ['knowledge/Konzepte/Quitte.html', 'knowledge/Konzepte/Birne \u2013 Video.md'],
    ['knowledge/Konzepte/Quitte.html', 'knowledge/Konzepte/Geheim.md'],
    ['knowledge/Anderswo/Quitte.html', 'knowledge/Konzepte/Quitte \u2013 Video.md'],
    ['knowledge/Konzepte/Quitte.htm', 'knowledge/Konzepte/Quitte \u2013 Video.md'],
  ]) {
    await k.zeigen({ mainWindow: e.win, pfad, html: seite(kasten(notiz)) });
    assert.deepEqual(e.views[0].webContents.sent.at(-1)[1].notiz, false, `${pfad} -> ${notiz}`);
    e.views[0].webContents.ipcOn.get(LEISTE_KANAL)({}, 'notiz');
  }
  assert.deepEqual(aktionen, []);
});

// ---- Leiste: Preload und Seite ----

test('Preload der Leiste: notiz schickt nur das Wort; der Stand gibt nur ja/nein weiter', () => {
  const gesendet = [];
  const hoerer = new Map();
  let api = null;
  const fake = {
    contextBridge: { exposeInMainWorld: (name, a) => { assert.equal(name, 'konzeptLeiste'); api = a; } },
    ipcRenderer: { send: (...a) => gesendet.push(a), on: (ch, fn) => hoerer.set(ch, fn) },
  };
  const datei = require.resolve('./konzept-leiste-preload');
  delete require.cache[datei];
  const alt = Module._load;
  Module._load = function (anfrage, ...rest) { return anfrage === 'electron' ? fake : alt.call(this, anfrage, ...rest); };
  try { require(datei); } finally { Module._load = alt; delete require.cache[datei]; }
  api.notiz('knowledge/x.md');
  assert.deepEqual(gesendet, [['konzept-leiste', 'notiz']]);
  const staende = [];
  api.beiStand((s) => staende.push(s));
  const fn = hoerer.get('konzept-leiste-stand');
  fn({}, { titel: 'Q', notiz: true });
  fn({}, { titel: 'Q', notiz: 'knowledge/x.md' });
  fn({}, null);
  assert.deepEqual(staende, [{ titel: 'Q', notiz: true, video: false, eingepasst: false }, { titel: 'Q', notiz: false, video: false, eingepasst: false }, { titel: 'Konzept', notiz: false, video: false, eingepasst: false }]);
});

test('Seite der Leiste: Knopf versteckt, bis der Stand ja sagt; Klick ruft notiz()', () => {
  const html = fs.readFileSync(path.join(__dirname, 'konzept-leiste.html'), 'utf8');
  assert.match(html, /<button type="button" id="notiz"[^>]*\bhidden\b[^>]*>Notiz zum Video öffnen<\/button>/);
  const el = {};
  for (const id of ['lesefassung', 'graph', 'notiz', 'video', 'titel', 'kopf']) {
    el[id] = { hidden: id === 'notiz', textContent: '', klick: null, addEventListener(ev, fn) { if (ev === 'click') this.klick = fn; } };
  }
  const aufrufe = [];
  let stand = null;
  const window = { konzeptLeiste: {
    lesefassung: () => aufrufe.push('lesefassung'), imGraphen: () => aufrufe.push('graph'), notiz: () => aufrufe.push('notiz'),
    beiStand: (fn) => { stand = fn; },
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'konzept-leiste-seite.js'), 'utf8'), { window, document: { getElementById: (id) => el[id] } });
  assert.equal(el.notiz.hidden, true);
  stand({ titel: 'Q', notiz: true });
  assert.equal(el.notiz.hidden, false);
  el.notiz.klick();
  stand({ titel: 'B', notiz: false });
  assert.equal(el.notiz.hidden, true);
  assert.equal(el.titel.textContent, 'B');
  assert.deepEqual(aufrufe, ['notiz']);
});

// ---- Rowboat-Reiter ----

function rowboatHarness() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.scripts = [];
      this.handlers = new Map();
      const selbst = this;
      this.webContents = {
        on(ch, fn) { if (!selbst.handlers.has(ch)) selbst.handlers.set(ch, []); selbst.handlers.get(ch).push(fn); },
        setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {},
        loadURL: async () => {}, loadFile: async () => {},
        executeJavaScript: async (s) => { this.scripts.push(s); },
        mainFrame: { name: 'haupt' },
        ipc: { handle() {}, removeHandler() {} },
      };
      views.push(this);
    }
    setBounds() {}
    geladen() { for (const fn of this.handlers.get('did-finish-load') || []) fn(); }
  }
  const mainWindow = {
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const { EventEmitter } = require('node:events');
  const client = new EventEmitter();
  client.connected = true;
  client.info = { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' };
  client.invokeChannels = ['workspace:readFile'];
  client.calls = [];
  client.stat = { kind: 'file', size: 300, isSymlink: false };
  client.invoke = async (ch, args) => {
    client.calls.push([ch, args]);
    if (client.statFehler) throw client.statFehler;
    return ch === 'workspace:stat' ? client.stat : { data: '<p>x</p>' };
  };
  client.showApp = () => true;
  const konzept = {
    geschlossen: 0, istOffen: false, onAktion: null,
    async zeigen() { this.istOffen = true; return { gezeigt: true }; },
    async schliessen() { this.geschlossen += 1; this.istOffen = false; },
    async destroy() {}, offen() { return this.istOffen; }, setBounds() {}, verbergen() {},
  };
  const logs = [];
  const r = new RowboatManager(mainWindow, { BrowserView: FakeBrowserView, shell: { openExternal: async () => {} }, dialog: {}, client, konzeptAnsicht: konzept, overlayDeps: { logger: ruhig } });
  return { r, views, client, konzept, logs };
}
const warte = () => new Promise((res) => setImmediate(res));

test('Rowboat: notiz schliesst das Konzept, prueft die Datei und oeffnet sie in Rowboats Oberflaeche', async () => {
  const h = rowboatHarness();
  h.r.show();
  h.views.at(-1).geladen();
  await h.r.konzeptZeigen('knowledge/Konzepte/Quitte.html');
  h.client.calls.length = 0;
  h.konzept.onAktion('notiz', 'knowledge/Konzepte/Quitte.html', NOTIZ);
  assert.equal(h.konzept.geschlossen, 1);
  await warte(); await warte();
  assert.deepEqual(h.client.calls, [['workspace:stat', { path: NOTIZ }]]);
  assert.deepEqual(h.views[0].scripts, [
    `window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(NOTIZ)} } }))`,
  ]);
});

test('Rowboat: notiz ohne Datei, als Verknuepfung, Ordner, Fehler oder fremder Pfad – schliesst nur', async () => {
  for (const [stat, fehler, notiz] of [
    [null, null, NOTIZ],
    [{ kind: 'dir', isSymlink: false }, null, NOTIZ],
    [{ kind: 'file', isSymlink: true }, null, NOTIZ],
    [{ kind: 'file', isSymlink: false }, new Error('ENOENT'), NOTIZ],
    [{ kind: 'file', isSymlink: false }, null, 'knowledge/Konzepte/../geheim.md'],
    [{ kind: 'file', isSymlink: false }, null, 'knowledge/Kanal/a.md'],
    [{ kind: 'file', isSymlink: false }, null, undefined],
  ]) {
    const h = rowboatHarness();
    h.r.show();
    h.views.at(-1).geladen();
    await h.r.konzeptZeigen('knowledge/Konzepte/Quitte.html');
    h.client.stat = stat;
    h.client.statFehler = fehler;
    h.konzept.onAktion('notiz', 'knowledge/Konzepte/Quitte.html', notiz);
    await warte(); await warte();
    assert.equal(h.konzept.geschlossen, 1);
    assert.deepEqual(h.views[0].scripts, [], JSON.stringify([stat, notiz]));
  }
});

test('Rowboat: wird die Ansicht waehrend der Pruefung neu gebaut oder ist sie nicht geladen, geht nichts verloren ins Leere', async () => {
  const h = rowboatHarness();
  h.r.show();
  h.views.at(-1).geladen();
  await h.r.konzeptZeigen('knowledge/Konzepte/Quitte.html');
  let weiter;
  h.client.invoke = (ch, args) => { h.client.calls.push([ch, args]); return new Promise((res) => { weiter = () => res(h.client.stat); }); };
  h.konzept.onAktion('notiz', 'knowledge/Konzepte/Quitte.html', NOTIZ);
  await warte();
  h.r._rebuildView();
  weiter();
  await warte(); await warte();
  for (const v of h.views) assert.deepEqual(v.scripts, [], 'nicht in die alte und nicht in die ungeladene neue Ansicht');

  const g = rowboatHarness();
  g.r.show();
  await g.r.konzeptZeigen('knowledge/Konzepte/Quitte.html');
  g.konzept.onAktion('notiz', 'knowledge/Konzepte/Quitte.html', NOTIZ);
  await warte(); await warte();
  assert.deepEqual(g.views[0].scripts, [], 'Seite noch nicht geladen');
});
