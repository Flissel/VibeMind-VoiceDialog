// Knopf „Video ansehen“ in der Konzept-Leiste: Adresse aus der Video-Notiz, nur der Marketing-Reiter, nie der Browser.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { KonzeptAnsicht, LEISTE_KANAL, LEISTE_STAND, leistenAktion, videoAusNotiz } = require('./konzept-ansicht');
const { reiterFuerLink } = require('./external-spaces');
const RowboatManager = require('./rowboat-manager');

const MARKETING = 'https://marketing.example.test:8446';
const SEITE = '/oberflaeche/werkbank/0b5e7c1a-4d2f-4a8b-9c3e-6f1d2a7b8c90';
const VIDEO = MARKETING + SEITE;
const KONZEPT = 'knowledge/Konzepte/Quitte.html';
const NOTIZ = 'knowledge/Konzepte/Quitte \u2013 Video.md';
const notizText = (letzte) => `# Video: Quitte\n\nKonzept: [[Konzepte/Quitte.html]]\nAuftrag: 0b5e7c1a\nFassung: 1\n${letzte}\n`;
const LINK = `[Video ansehen](${VIDEO})`;
const seite = `<!DOCTYPE html><html><body><aside id="rowboat-video-rueckweg"><button data-pfad="${NOTIZ}"></button></aside></body></html>`;
const ruhig = { warn() {}, info() {}, log() {} };
const warte = async () => { for (let i = 0; i < 6; i += 1) await new Promise((res) => setImmediate(res)); };

// ---- Adresse aus der Notiz ----

test('Notiz: neuer Link und alte nackte Adresse geben die Seite des Videos, auch mit CRLF', () => {
  assert.equal(videoAusNotiz(notizText(LINK)), VIDEO);
  assert.equal(videoAusNotiz(notizText(`Ansehen: ${VIDEO}`)), VIDEO);
  assert.equal(videoAusNotiz(notizText(LINK).replace(/\n/g, '\r\n')), VIDEO);
});

test('Notiz: ohne, doppelt, fremde Form oder andere Seite – null', () => {
  for (const zeile of [
    '', 'Ansehen:', `Text ${LINK}`, `${LINK}\n${LINK}`, `${LINK}\nAnsehen: ${VIDEO}`, `[Hier](${VIDEO})`,
    `[Video ansehen](javascript:alert(1))`, `[Video ansehen](file://${SEITE})`,
    `[Video ansehen](https://nutzer:erfunden@marketing.example.test${SEITE})`,
    `[Video ansehen](${VIDEO}?x=1)`, `[Video ansehen](${VIDEO}#x)`, `[Video ansehen](${VIDEO}/an-sales)`,
    `[Video ansehen](${MARKETING}/oberflaeche/marke)`, `[Video ansehen](${MARKETING}/x/..${SEITE})`,
    `[Video ansehen](${MARKETING}/oberflaeche/werkbank/)`, `[Video ansehen](${MARKETING}/${'a'.repeat(600)})`,
  ]) assert.equal(videoAusNotiz(notizText(zeile)), null, zeile.slice(0, 90));
  for (const wert of [null, undefined, 42, {}]) assert.equal(videoAusNotiz(wert), null);
});

// ---- Ansicht und Leiste ----

function ansicht() {
  const views = [];
  class BrowserView {
    constructor() {
      const ipcOn = new Map();
      this.webContents = {
        sent: [], ipcOn, mainFrame: {}, on() {}, setWindowOpenHandler() {}, isDestroyed: () => false, close() {},
        send(...a) { this.sent.push(a); }, loadURL: async () => {}, loadFile: async () => {},
        ipc: { on: (ch, fn) => ipcOn.set(ch, fn) },
      };
      views.push(this);
    }
    setBounds() {}
  }
  const ses = {
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, on() {},
    webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} }, protocol: { handle() {} },
    setProxy: async () => {}, resolveProxy: async () => 'PROXY 127.0.0.1:9', clearStorageData: async () => {}, clearCache: async () => {},
  };
  const aktionen = [];
  const win = { addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false };
  const k = new KonzeptAnsicht({ BrowserView, session: { fromPartition: () => ses }, logger: ruhig, onAktion: (...a) => aktionen.push(a) });
  const klick = () => views[0].webContents.ipcOn.get(LEISTE_KANAL)({}, 'video');
  const stand = () => views[0].webContents.sent.at(-1);
  return { k, win, aktionen, klick, stand, views };
}

test('Leiste: video erst nach der Meldung, ohne Adresse; Klick gibt die Adresse des Hauptprozesses weiter', async () => {
  assert.equal(leistenAktion('video'), 'video');
  const e = ansicht();
  await e.k.zeigen({ mainWindow: e.win, pfad: KONZEPT, html: seite });
  assert.deepEqual(e.stand(), [LEISTE_STAND, { titel: 'Quitte', notiz: true, video: false, eingepasst: false }]);
  e.klick();
  assert.deepEqual(e.aktionen, [], 'ohne Meldung wirkungslos');
  assert.equal(e.k.videoSetzen(NOTIZ, VIDEO), true);
  assert.deepEqual(e.stand(), [LEISTE_STAND, { titel: 'Quitte', notiz: true, video: true, eingepasst: false }]);
  assert.ok(!JSON.stringify(e.views[0].webContents.sent).includes('example.test'), 'keine Adresse an die Leiste');
  e.klick();
  assert.deepEqual(e.aktionen, [['video', KONZEPT, VIDEO]]);
});

test('Leiste: verspaetete Meldung trifft nie ein anderes oder geschlossenes Konzept', async () => {
  const e = ansicht();
  await e.k.zeigen({ mainWindow: e.win, pfad: KONZEPT, html: seite });
  e.k.videoSetzen(NOTIZ, VIDEO);
  await e.k.zeigen({ mainWindow: e.win, pfad: 'knowledge/Konzepte/Birne.html', html: seite.replaceAll('Quitte', 'Birne') });
  assert.equal(e.stand()[1].video, false, 'das neue Konzept vergisst das alte Video');
  assert.equal(e.k.videoSetzen(NOTIZ, VIDEO), false);
  e.klick();
  await e.k.schliessen();
  assert.equal(e.k.videoSetzen('knowledge/Konzepte/Birne \u2013 Video.md', VIDEO), false);
  e.klick();
  assert.deepEqual(e.aktionen, []);
});

test('Preload und Seite der Leiste: video schickt nur das Wort; Knopf versteckt, bis der Stand ja sagt', () => {
  const gesendet = [];
  let api = null;
  const fake = {
    contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } },
    ipcRenderer: { send: (...a) => gesendet.push(a), on() {} },
  };
  const datei = require.resolve('./konzept-leiste-preload');
  const alt = Module._load;
  Module._load = function (anfrage, ...rest) { return anfrage === 'electron' ? fake : alt.call(this, anfrage, ...rest); };
  try { delete require.cache[datei]; require(datei); } finally { Module._load = alt; delete require.cache[datei]; }
  api.video(VIDEO);
  assert.deepEqual(gesendet, [['konzept-leiste', 'video']]);

  const html = fs.readFileSync(path.join(__dirname, 'konzept-leiste.html'), 'utf8');
  assert.match(html, /<button type="button" id="video"[^>]*\bhidden\b[^>]*>Video ansehen<\/button>/);
  const el = {};
  for (const id of ['lesefassung', 'graph', 'notiz', 'video', 'titel', 'kopf']) {
    el[id] = { hidden: true, addEventListener(_ev, fn) { this.klick = fn; } };
  }
  let stand = null;
  const rufe = [];
  const window = { konzeptLeiste: { video: () => rufe.push('video'), beiStand: (fn) => { stand = fn; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'konzept-leiste-seite.js'), 'utf8'), { window, document: { getElementById: (id) => el[id] } });
  stand({ titel: 'Q', notiz: true, video: true, eingepasst: false });
  assert.equal(el.video.hidden, false);
  el.video.klick();
  stand({ titel: 'Q', notiz: true, video: false, eingepasst: false });
  assert.equal(el.video.hidden, true);
  assert.deepEqual(rufe, ['video']);
});

// ---- Rowboat-Reiter mit der echten Weiche ----

const FREI = [{ id: 'marketing', url: `${MARKETING}/oberflaeche`, paths: ['/oberflaeche/werkbank'] }];

function reiter({ notiz = notizText(LINK), stat = { kind: 'file', size: 300, isSymlink: false }, spaces = FREI, kasten = true } = {}) {
  class BrowserView {
    constructor() {
      this.webContents = {
        on() {}, setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, send() {}, close() {}, loadURL: async () => {},
        loadFile: async () => {}, executeJavaScript: async () => {}, mainFrame: {}, ipc: { handle() {}, removeHandler() {} },
      };
    }
    setBounds() {}
  }
  const win = {
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const client = new EventEmitter();
  Object.assign(client, { connected: true, info: { preloadPath: 'C:/rb/preload.js' }, invokeChannels: [], showApp: () => true });
  client.gelesen = [];
  client.invoke = async (ch, { path: p }) => {
    if (ch === 'workspace:readFile') client.gelesen.push(p);
    if (p === KONZEPT) return ch === 'workspace:stat' ? { kind: 'file', size: 300, isSymlink: false } : { data: seite };
    if (stat instanceof Error) throw stat;
    return ch === 'workspace:stat' ? stat : { data: notiz };
  };
  const gemeldet = [];
  const konzept = {
    notiz: null, istOffen: false, geschlossen: 0,
    async zeigen() { this.istOffen = true; this.notiz = kasten ? NOTIZ : null; return { gezeigt: true }; },
    async schliessen() { this.geschlossen += 1; this.istOffen = false; },
    videoSetzen(...a) { gemeldet.push(a); return true; }, async destroy() {}, offen() { return this.istOffen; }, setBounds() {}, verbergen() {},
  };
  const browser = [];
  const geoeffnet = [];
  const r = new RowboatManager(win, {
    BrowserView, shell: { openExternal: async (u) => { browser.push(u); } }, dialog: {}, client, konzeptAnsicht: konzept, overlayDeps: { logger: ruhig },
    spaceLink: { finden: (u) => reiterFuerLink(u, spaces), oeffnen: (...a) => { geoeffnet.push(a); return true; } },
  });
  r.show();
  return { r, client, konzept, gemeldet, browser, geoeffnet };
}

test('Rowboat: Konzept mit Video-Notiz meldet die Seite; der Klick oeffnet genau sie im Marketing-Reiter', async () => {
  for (const notiz of [notizText(LINK), notizText(`Ansehen: ${VIDEO}`)]) {
    const h = reiter({ notiz });
    await h.r.konzeptZeigen(KONZEPT);
    await warte();
    assert.deepEqual(h.gemeldet, [[NOTIZ, VIDEO]]);
    h.konzept.onAktion('video', KONZEPT, VIDEO);
    assert.equal(h.konzept.geschlossen, 1);
    assert.deepEqual(h.geoeffnet, [['marketing', SEITE]]);
    assert.deepEqual(h.browser, []);
  }
});

test('Rowboat: kein Knopf ohne Kasten, ohne Datei, bei Verknuepfung, zu gross, fremder Adresse oder ohne Freigabe', async () => {
  const datei = { kind: 'file', size: 300, isSymlink: false };
  for (const [fall, lesenErlaubt] of [
    [{ kasten: false }, false],
    [{ stat: new Error('ENOENT') }, false],
    [{ stat: { ...datei, isSymlink: true } }, false],
    [{ stat: { ...datei, kind: 'dir' } }, false],
    [{ stat: { ...datei, size: 65 * 1024 } }, false],
    [{ notiz: notizText('') }, true],
    [{ notiz: notizText(`[Video ansehen](https://fremd.example.test${SEITE})`) }, true],
    [{ spaces: [{ ...FREI[0], paths: [] }] }, true],
    [{ spaces: [{ ...FREI[0], id: 'sales' }] }, true],
  ]) {
    const h = reiter(fall);
    assert.deepEqual(await h.r.konzeptZeigen(KONZEPT), { gezeigt: true }, 'das Konzept steht in jedem Fall');
    await warte();
    assert.deepEqual(h.gemeldet, [], JSON.stringify(fall));
    assert.equal(h.client.gelesen.includes(NOTIZ), lesenErlaubt, JSON.stringify(fall));
    assert.deepEqual(h.browser, []);
  }
});

test('Rowboat: verschwindet die Freigabe bis zum Klick, oeffnet sich nichts, auch kein Browser', async () => {
  const spaces = [{ ...FREI[0] }];
  const h = reiter({ spaces });
  await h.r.konzeptZeigen(KONZEPT);
  await warte();
  spaces[0].paths = [];
  h.konzept.onAktion('video', KONZEPT, VIDEO);
  assert.deepEqual([h.geoeffnet, h.browser, h.konzept.geschlossen], [[], [], 1]);
});
