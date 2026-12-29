const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');

const ClawPortManager = require('./clawport-manager');
const DashboardManager = require('./dashboard-manager');
const EyeTermManager = require('./eyeterm-manager');
const MiroFishManager = require('./mirofish-manager');
const RowboatManager = require('./rowboat-manager');
const VideoManager = require('./video-manager');
const { CARD_PREFIX } = require('./overlay-status');

const quiet = { log() {}, info() {}, warn() {}, error() {} };

function harness() {
  const views = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.loads = [];
      this.handlers = new Map();
      this.webContents = {
        loadURL: async (url) => { this.loads.push(['url', url]); },
        loadFile: async (file) => { this.loads.push(['file', file]); },
        on: (event, handler) => this.handlers.set(event, handler),
        setWindowOpenHandler: () => {},
        openDevTools: () => {},
        insertCSS: () => {},
        isDestroyed: () => false,
        send: () => {},
        close: () => {},
        destroy: () => {},
        session: { webRequest: { onHeadersReceived() {} }, clearCache: async () => {} },
      };
      views.push(this);
    }
    setBounds() {}
  }
  const mainWindow = {
    on() {}, setBrowserView() {}, addBrowserView() {}, removeBrowserView() {}, getBrowserView: () => null,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    isDestroyed: () => false, webContents: { send() {} },
  };
  const shell = { openExternal: async () => {} };
  return { views, FakeBrowserView, mainWindow, shell };
}
function card(load) {
  assert.equal(load[0], 'url');
  assert.ok(load[1].startsWith(CARD_PREFIX), load[1]);
  return decodeURIComponent(load[1].slice(CARD_PREFIX.length));
}
function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}
function stop(server) { server.closeAllConnections(); return new Promise((r) => server.close(r)); }
const titled = (title) => (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<title>${title}</title>`); };

test('MiroFish: nicht erreichbare MIROFISH_URL ergibt Statuskarte', async () => {
  const { server, url } = await startServer(titled('x'));
  await stop(server);
  const h = harness();
  const m = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: url }, overlayDeps: { logger: quiet } });
  m.show();
  await m.overlayReady;
  assert.match(card(h.views[0].loads[0]), /MiroFish nicht verfuegbar – nicht erreichbar/);
});

test('MiroFish: HTTP 502 ergibt Statuskarte statt Fehlerseite', async () => {
  const { server, url } = await startServer((req, res) => { res.writeHead(502); res.end('Bad Gateway'); });
  try {
    const h = harness();
    const m = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: url }, overlayDeps: { logger: quiet } });
    m.show();
    await m.overlayReady;
    assert.match(card(h.views[0].loads[0]), /MiroFish nicht verfuegbar – HTTP 502/);
  } finally { await stop(server); }
});

test('MiroFish: fremde App (falscher Titel) ergibt Statuskarte, echte App laedt', async () => {
  const fremd = await startServer(titled('Rowboat'));
  const echt = await startServer(titled('MiroFish Offline - Predict Everything'));
  try {
    const h = harness();
    const a = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: fremd.url }, overlayDeps: { logger: quiet } });
    a.show();
    await a.overlayReady;
    assert.match(card(h.views[0].loads[0]), /fremde App \(Titel „Rowboat“\)/);
    const b = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: echt.url }, overlayDeps: { logger: quiet } });
    b.show();
    await b.overlayReady;
    assert.deepEqual(h.views[1].loads, [['url', echt.url]]);
  } finally { await stop(fremd.server); await stop(echt.server); }
});

test('MiroFish: MIROFISH_UI_URL gewinnt gegen MIROFISH_URL (API fuer Python), sonst Rueckfall auf MIROFISH_URL', async () => {
  const echt = await startServer(titled('MiroFish Offline - Predict Everything'));
  try {
    const h = harness();
    const api = 'http://127.0.0.1:1/api-nicht-laden';
    const a = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_UI_URL: echt.url, MIROFISH_URL: api }, overlayDeps: { logger: quiet } });
    assert.equal(a.mirofishUrl, echt.url);
    a.show();
    await a.overlayReady;
    assert.deepEqual(h.views[0].loads, [['url', echt.url]]);
    const b = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: echt.url }, overlayDeps: { logger: quiet } });
    assert.equal(b.mirofishUrl, echt.url);
    const c = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_UI_URL: '', MIROFISH_URL: echt.url }, overlayDeps: { logger: quiet } });
    assert.equal(c.mirofishUrl, echt.url);
  } finally { await stop(echt.server); }
});

test('ClawPort: fehlender Build ergibt Statuskarte, vorhandener Build laedt', async () => {
  const h = harness();
  const fehlt = new ClawPortManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, rendererPath: 'C:\\nirgends\\index.html', overlayDeps: { existsSync: () => false, logger: quiet } });
  fehlt.show();
  await fehlt.overlayReady;
  assert.match(card(h.views[0].loads[0]), /ClawPort nicht verfuegbar – Datei fehlt/);
  const da = new ClawPortManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, rendererPath: 'C:\\da\\index.html', overlayDeps: { existsSync: () => true, logger: quiet } });
  da.show();
  await da.overlayReady;
  assert.deepEqual(h.views[1].loads, [['file', 'C:\\da\\index.html']]);
});

test('Dashboard: ohne DASHBOARD_DEV_URL und ohne Build Statuskarte, kein :5173', async () => {
  const h = harness();
  const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, dashboardPath: 'C:\\nirgends\\index.html', overlayDeps: { existsSync: () => false, logger: quiet } });
  d.show();
  await d.overlayReady;
  assert.equal(h.views[0].loads.length, 1);
  assert.match(card(h.views[0].loads[0]), /Dashboard \(Coding Engine\) nicht verfuegbar – Datei fehlt/);
  assert.doesNotMatch(card(h.views[0].loads[0]), /5173/);
});

test('Dashboard: DASHBOARD_DEV_URL mit fremder App (Rowboat) ergibt Statuskarte', async () => {
  const fremd = await startServer(titled('Rowboat'));
  try {
    const h = harness();
    const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: { DASHBOARD_DEV_URL: fremd.url }, dashboardPath: 'C:\\nirgends\\index.html', overlayDeps: { existsSync: () => false, logger: quiet } });
    d.show();
    await d.overlayReady;
    assert.match(card(h.views[0].loads[0]), /fremde App \(Titel „Rowboat“\); Datei fehlt/);
  } finally { await stop(fremd.server); }
});

test('eyeTerm: standardmaessig aus, Statuskarte statt Kamera', async () => {
  const h = harness();
  const e = new EyeTermManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, overlayDeps: { logger: quiet } });
  e.show();
  await e.overlayReady;
  assert.match(card(h.views[0].loads[0]), /eyeTerm nicht verfuegbar – aus \(EYETERM_ENABLED nicht gesetzt\)/);
  assert.equal(e.getStatus().enabled, false);
});

test('eyeTerm: eingeschaltet zeigt Knoepfe, aber kein festes Kamerabild', async () => {
  for (const wert of ['1', 'true', 'ja']) {
    const h = harness();
    const e = new EyeTermManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: { EYETERM_ENABLED: wert }, overlayDeps: { logger: quiet } });
    e.show();
    await e.overlayReady;
    const [art, url] = h.views[0].loads[0];
    assert.equal(art, 'url');
    const html = decodeURIComponent(url.replace(/^data:text\/html;charset=utf-8,/, ''));
    for (const knopf of ['id="start"', 'id="stopp"', 'id="kal"', 'id="punkt"']) assert.ok(html.includes(knopf), knopf);
    assert.ok(!/127\.0\.0\.1:\d+\/stream/.test(html), 'keine feste Bild-Adresse ohne Schluessel');
    assert.ok(!/toggleCursor|mouse|klick/i.test(html.replace(/onclick/g, '')), 'kein Klick, keine Maus');
  }
});

test('Video/Laura: fehlender Renderer ergibt Statuskarte statt Absturz', async () => {
  const h = harness();
  const logger = Object.assign(() => {}, quiet);
  const v = new VideoManager(h.mainWindow, {
    BrowserView: h.FakeBrowserView, shell: h.shell, logger,
    resolveRendererPath: () => { throw new Error('Laura renderer missing; run pnpm laura:build (checked C:\\x\\index.html)'); },
  });
  v.show();
  await v.overlayReady;
  const text = card(h.views[0].loads[0]);
  assert.match(text, /Video\/Laura nicht verfuegbar – Renderer fehlt \(pnpm laura:build\)/);
  assert.match(text, /checked C:\\x\\index\.html/);
});

// ---- Fix-Runde 1: erneute Pruefung bei show()/reload(), Statusmeldung, kein ungeprueftes Retry ----

function tick() { return new Promise((resolve) => setImmediate(resolve)); }

function withStatusSink(h) {
  const sent = [];
  h.mainWindow.webContents.send = (channel, payload) => { sent.push([channel, payload]); };
  return sent;
}

const AgentFarmManager = require('./agentfarm-manager');
const FlowzenManager = require('./flowzen-manager');

const FILE_CASES = [
  ['ClawPort', (h, deps) => new ClawPortManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, rendererPath: 'C:/x/index.html', overlayDeps: deps }), /ClawPort nicht verfuegbar/],
  ['Dashboard', (h, deps) => new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, dashboardPath: 'C:/x/index.html', overlayDeps: deps }), /Dashboard \(Coding Engine\) nicht verfuegbar/],
  ['AgentFarm', (h, deps) => new AgentFarmManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, n8nLogin: false, appLog: () => {}, overlayDeps: deps }), /AgentFarm nicht verfuegbar/],
  ['Flowzen', (h, deps) => new FlowzenManager(h.mainWindow, null, { ipcMain: { on() {} }, BrowserView: h.FakeBrowserView, shell: h.shell, overlayDeps: deps }), /Flowzen nicht verfuegbar/],
];

for (const [name, make, cardRe] of FILE_CASES) {
  test(`${name}: war das Ziel beim ersten show() weg, laedt show() es nach Rueckkehr; reload() prueft erneut`, async () => {
    const h = harness();
    let present = false;
    const m = make(h, { existsSync: () => present, logger: quiet });
    m.show();
    await m.overlayReady;
    assert.equal(h.views.length, 1);
    assert.match(card(h.views[0].loads[0]), cardRe);

    present = true;
    m.show();
    await m.overlayReady;
    assert.equal(h.views.length, 1, 'View wird wiederverwendet');
    assert.equal(h.views[0].loads.length, 2);
    assert.equal(h.views[0].loads[1][0], 'file');

    present = false;
    m.reload();
    await m.overlayReady;
    assert.equal(h.views[0].loads.length, 3);
    assert.match(card(h.views[0].loads[2]), cardRe);

    present = true;
    m.reload();
    await m.overlayReady;
    assert.equal(h.views[0].loads[3][0], 'file');
  });
}

test('show() prueft nicht erneut, solange das Ziel geladen ist', async () => {
  const h = harness();
  const m = new ClawPortManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, rendererPath: 'C:/x/index.html', overlayDeps: { existsSync: () => true, logger: quiet } });
  m.show();
  await m.overlayReady;
  m.show();
  await m.overlayReady;
  assert.equal(h.views[0].loads.length, 1);
});

test('MiroFish: Ziel erst weg (Karte), dann da (laedt); reload() prueft wieder inkl. Titelwaechter', async () => {
  let mode = 'down';
  const { server, url } = await startServer((req, res) => {
    if (mode === 'down') { res.writeHead(502); res.end('x'); return; }
    titled(mode === 'fremd' ? 'Rowboat' : 'MiroFish Offline - Predict Everything')(req, res);
  });
  try {
    const h = harness();
    const m = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: url }, overlayDeps: { logger: quiet } });
    m.show();
    await m.overlayReady;
    assert.match(card(h.views[0].loads[0]), /HTTP 502/);

    mode = 'echt';
    m.show();
    await m.overlayReady;
    assert.deepEqual(h.views[0].loads[1], ['url', url]);

    mode = 'fremd';
    m.reload();
    await m.overlayReady;
    assert.match(card(h.views[0].loads[2]), /fremde App \(Titel „Rowboat“\)/);
  } finally { await stop(server); }
});

test('MiroFish: did-fail-load -102 startet kein ungeprueftes Retry mehr', async () => {
  const { server, url } = await startServer(titled('MiroFish Offline - Predict Everything'));
  try {
    const h = harness();
    const sent = withStatusSink(h);
    const m = new MiroFishManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: { MIROFISH_URL: url }, overlayDeps: { logger: quiet } });
    m.show();
    await m.overlayReady;
    h.views[0].handlers.get('did-fail-load')(null, -102, 'ERR_CONNECTION_REFUSED');
    assert.equal(m.retryTimer == null, true, 'kein Retry-Timer');
    assert.equal(sent.at(-1)[1].status, 'error');
    assert.equal(h.views[0].loads.length, 1);
  } finally { await stop(server); }
});

test('did-finish-load meldet bei Statuskarte „unavailable“ mit Grund, sonst „ready“', async () => {
  let up = false;
  const h = harness();
  const sent = withStatusSink(h);
  const m = new ClawPortManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, rendererPath: 'C:/x/index.html', overlayDeps: { existsSync: () => up, logger: quiet } });
  m.show();
  await m.overlayReady;
  h.views[0].handlers.get('did-finish-load')();
  assert.deepEqual(sent.at(-1), ['python-message', { type: 'clawport_view_status', status: 'unavailable', message: 'Datei fehlt' }]);

  up = true;
  m.show();
  await m.overlayReady;
  h.views[0].handlers.get('did-finish-load')();
  assert.deepEqual(sent.at(-1), ['python-message', { type: 'clawport_view_status', status: 'ready' }]);
});

const { EventEmitter } = require('node:events');
const { APP_PARTITION, BROWSER_PANE_NOTE } = require('./rowboat-embed-view');

function rowboatClient(connected) {
  const c = new EventEmitter();
  c.connected = connected;
  c.reason = connected ? '' : 'Rowboat laeuft nicht (start_desktop.py --embed)';
  c.info = connected ? { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' } : null;
  c.invokeChannels = connected ? ['workspace:exists', 'browser:setVisible'] : [];
  c.invoke = async () => ({});
  c.shown = 0;
  c.showApp = () => { c.shown += 1; return true; };
  return c;
}
function withIpc(h) {
  const Base = h.FakeBrowserView;
  h.FakeBrowserView = class extends Base {
    constructor(options) {
      super(options);
      const handlers = new Map();
      this.ipcHandlers = handlers;
      this.webContents.ipc = { handle: (ch, fn) => handlers.set(ch, fn), removeHandler: (ch) => handlers.delete(ch) };
    }
  };
  return h;
}
function rowboat(h, client, extra = {}) {
  return new RowboatManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, client, overlayDeps: { logger: quiet }, ...extra });
}

test('Rowboat: nicht verbunden ergibt Statuskarte mit Hinweis auf start_desktop.py --embed', async () => {
  const h = withIpc(harness());
  const r = rowboat(h, rowboatClient(false));
  r.show();
  await r.overlayReady;
  assert.match(card(h.views[0].loads[0]), /Rowboat nicht verfuegbar – Rowboat laeuft nicht \(start_desktop\.py --embed\)/);
});

test('Rowboat: verbunden laedt app://-/index.html mit Rowboats Preload in eigener Sitzung, Sandbox an', async () => {
  const h = withIpc(harness());
  const r = rowboat(h, rowboatClient(true));
  r.show();
  await r.overlayReady;
  const prefs = h.views[0].options.webPreferences;
  assert.equal(prefs.preload, 'C:/rb/preload.js');
  assert.equal(prefs.partition, APP_PARTITION);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.deepEqual(h.views[0].loads[0], ['url', 'app://-/index.html']);
  // „Gezeichnet“, den Kalender, die Freigaben und die Mitschriften beantwortet voice selbst (immer da), der Rest geht an Rowboat.
  assert.deepEqual([...h.views[0].ipcHandlers.keys()], ['konzept:gezeichnetZeigen', 'konzept:gezeichnetLage', 'kalender:lage', 'kalender:aktion', 'freigaben:liste', 'freigaben:lage', 'freigaben:aktion', 'meetings:termine', 'meetings:lage', 'meetings:aktion', 'workspace:exists', 'browser:setVisible']);
});

test('Rowboat: Verbindung kommt spaeter – Ansicht wird mit Preload neu gebaut und bleibt sichtbar', async () => {
  const h = withIpc(harness());
  const attached = [];
  h.mainWindow.setBrowserView = (v) => attached.push(v);
  const client = rowboatClient(false);
  const r = rowboat(h, client);
  r.show();
  await r.overlayReady;
  Object.assign(client, { connected: true, reason: '', info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: ['workspace:exists'] });
  client.emit('connected', { invokeChannels: client.invokeChannels, preloadPath: 'C:/rb/preload.js' });
  await r.overlayReady;
  assert.equal(h.views.length, 2);
  assert.equal(h.views[1].options.webPreferences.preload, 'C:/rb/preload.js');
  assert.deepEqual(h.views[1].loads[0], ['url', 'app://-/index.html']);
  assert.equal(attached.at(-1), h.views[1]);
});

test('Rowboat: Abbruch zeigt die Statuskarte, Neuverbindung laedt neu ohne neue Ansicht (gleicher Preload)', async () => {
  const h = withIpc(harness());
  const client = rowboatClient(true);
  const r = rowboat(h, client);
  r.show();
  await r.overlayReady;
  Object.assign(client, { connected: false, reason: 'Verbindung zu Rowboat getrennt', info: null, invokeChannels: [] });
  client.emit('disconnected', client.reason);
  await r.overlayReady;
  assert.match(card(h.views[0].loads[1]), /Verbindung zu Rowboat getrennt/);
  assert.equal(h.views[0].ipcHandlers.size, 0, 'Handler beim Abbruch entfernt');
  Object.assign(client, { connected: true, reason: '', info: { port: 2, token: 't2', pid: 2, preloadPath: 'C:/rb/preload.js' }, invokeChannels: ['workspace:exists'] });
  client.emit('connected', { invokeChannels: client.invokeChannels, preloadPath: 'C:/rb/preload.js' });
  await r.overlayReady;
  assert.equal(h.views.length, 1);
  assert.deepEqual(h.views[0].loads[2], ['url', 'app://-/index.html']);
});

test('Rowboat: Rahmen mit Wissens-HTML darf nicht wegnavigieren, andere Rahmen wie bisher', async () => {
  const h = withIpc(harness());
  const r = rowboat(h, rowboatClient(true));
  r.show();
  await r.overlayReady;
  const navigiere = h.views[0].handlers.get('will-frame-navigate');
  assert.equal(typeof navigiere, 'function', 'will-frame-navigate nicht angemeldet');
  for (const ereignis of ['did-frame-navigate', 'did-navigate-in-page', 'destroyed']) {
    assert.equal(typeof h.views[0].handlers.get(ereignis), 'function', `${ereignis} nicht angemeldet (R45)`);
  }
  const versuch = (isMainFrame, frameUrl, url) => {
    let verhindert = false;
    navigiere({ isMainFrame, frame: frameUrl === null ? null : { url: frameUrl }, url, preventDefault: () => { verhindert = true; } });
    return verhindert;
  };
  assert.equal(versuch(false, 'app://workspace/knowledge/Konzepte/k.html', 'https://example.com/?d=geheim'), true);
  assert.equal(versuch(false, 'app://workspace/knowledge/Konzepte/k.html', 'app://workspace/knowledge/b.html'), true);
  // erster Ladevorgang des Rahmens (noch about:blank), Hauptrahmen, Einbettungen, Hintergrund-Berichte: unberuehrt
  assert.equal(versuch(false, 'about:blank', 'app://workspace/knowledge/Konzepte/k.html'), false);
  assert.equal(versuch(false, null, 'app://workspace/knowledge/Konzepte/k.html'), false);
  assert.equal(versuch(true, 'app://-/index.html', 'app://-/index.html'), false);
  assert.equal(versuch(false, 'https://www.youtube.com/embed/x', 'https://www.youtube.com/watch?v=x'), false);
  assert.equal(versuch(false, 'app://workspace/bg-tasks/x/index.html', 'https://example.com/'), false);
});

test('Rowboat: ohne Gastbereich – kein webviewTag, kein Gast-Kennzeichen, jedes Anhaengen verweigert (auch als Statuskarte)', async () => {
  for (const verbunden of [true, false]) {
    const h = withIpc(harness());
    const r = rowboat(h, rowboatClient(verbunden));
    r.show();
    await r.overlayReady;
    const prefs = h.views[0].options.webPreferences;
    assert.equal(prefs.webviewTag, false, `webviewTag (verbunden=${verbunden})`);
    assert.deepEqual(prefs.additionalArguments, [], 'kein --rowboat-konzept-gast: Oberflaeche zeigt den Hinweis');
    const anhaengen = h.views[0].handlers.get('will-attach-webview');
    assert.equal(typeof anhaengen, 'function', 'will-attach-webview nicht angemeldet');
    let verhindert = false;
    anhaengen({ preventDefault: () => { verhindert = true; } }, {}, { src: 'app://workspace/knowledge/Konzepte/k.html?v=0', partition: 'konzept' });
    assert.equal(verhindert, true);
  }
});

test('Rowboat: Browser-Bereich zeigt den Hinweis einmal pro Sitzung, „In Rowboat öffnen“ holt Rowboats Fenster', async () => {
  const h = withIpc(harness());
  const client = rowboatClient(true);
  const boxes = [];
  const dialog = { showMessageBox: async (_win, opts) => { boxes.push(opts); return { response: 0 }; } };
  const r = rowboat(h, client, { dialog });
  r.show();
  await r.overlayReady;
  const setVisible = h.views[0].ipcHandlers.get('browser:setVisible');
  await setVisible({}, { visible: true }).catch(() => {});
  await setVisible({}, { visible: true }).catch(() => {});
  await tick();
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].message, BROWSER_PANE_NOTE);
  assert.deepEqual(boxes[0].buttons, ['In Rowboat öffnen', 'Abbrechen']);
  assert.equal(client.shown, 1);
});

test('Rowboat: Statusmeldung „unavailable“ ohne Verbindung, „ready“ mit Verbindung', async () => {
  const h = withIpc(harness());
  const sent = withStatusSink(h);
  const r = rowboat(h, rowboatClient(false));
  r.show();
  await r.overlayReady;
  h.views[0].handlers.get('did-finish-load')();
  assert.deepEqual(sent.at(-1), ['python-message', { type: 'rowboat_view_status', status: 'unavailable', message: 'Rowboat laeuft nicht (start_desktop.py --embed)' }]);
  const h2 = withIpc(harness());
  const sent2 = withStatusSink(h2);
  const r2 = rowboat(h2, rowboatClient(true));
  r2.show();
  await r2.overlayReady;
  h2.views[0].handlers.get('did-finish-load')();
  assert.deepEqual(sent2.at(-1), ['python-message', { type: 'rowboat_view_status', status: 'ready' }]);
});

function openUrlHarness(connected, onNavigate, now) {
  const h = withIpc(harness());
  const client = rowboatClient(connected);
  client.invokeChannels = connected ? ['app:consumePendingDeepLink'] : [];
  client.invoke = async (ch) => ({ forwarded: ch });
  const r = rowboat(h, client, { onNavigate, ...(now ? { now } : {}) });
  return { h, client, r };
}

test('Rowboat: app:openUrl bei nicht geladener Ansicht ruft onNavigate und liefert die URL einmal lokal', async () => {
  let navs = 0;
  const { h, client, r } = openUrlHarness(false, () => { navs += 1; });
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=a' });
  assert.equal(navs, 1);
  assert.equal(r.consumePendingUrl(), 'rowboat://open?path=a');
  assert.equal(r.consumePendingUrl(), null);
  r.show();
  await r.overlayReady;
  assert.equal(h.views.length, 1);
});

test('Rowboat: pendingUrl wird nach dem Verbinden ueber app:consumePendingDeepLink einmal lokal beantwortet', async () => {
  const { h, client, r } = openUrlHarness(false, () => {});
  r.show();
  await r.overlayReady;
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=b' });
  Object.assign(client, { connected: true, reason: '', info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: ['app:consumePendingDeepLink'] });
  client.emit('connected', { invokeChannels: client.invokeChannels, preloadPath: 'C:/rb/preload.js' });
  await r.overlayReady;
  const handler = h.views.at(-1).ipcHandlers.get('app:consumePendingDeepLink');
  assert.deepEqual(await handler({}, null), { url: 'rowboat://open?path=b' });
  assert.deepEqual(await handler({}, null), { forwarded: 'app:consumePendingDeepLink' });
});

test('Rowboat: app:openUrl bei geladener Ansicht ruft onNavigate, merkt nichts, Push geht an die Ansicht', async () => {
  let navs = 0;
  const { h, client, r } = openUrlHarness(true, () => { navs += 1; });
  r.show();
  await r.overlayReady;
  h.views[0].handlers.get('did-finish-load')();
  const sent = [];
  h.views[0].webContents.send = (ch, p) => sent.push([ch, p]);
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=c' });
  assert.equal(navs, 1);
  assert.equal(r.consumePendingUrl(), null);
  assert.deepEqual(sent, [['app:openUrl', { url: 'rowboat://open?path=c' }]]);
});

test('Rowboat: andere Push-Kanaele und Push ohne url loesen onNavigate nicht aus', () => {
  let navs = 0;
  const { client, r } = openUrlHarness(false, () => { navs += 1; });
  client.emit('push', 'runs:events', { url: 'rowboat://open?x' });
  client.emit('push', 'app:openUrl', {});
  client.emit('push', 'app:openUrl', undefined);
  assert.equal(navs, 0);
  assert.equal(r.consumePendingUrl(), null);
});

test('Rowboat: gemerkte URL verfaellt nach 30 s (Fake-Uhr), danach wird weitergereicht', async () => {
  let t = 1000;
  const { h, client, r } = openUrlHarness(false, () => {}, () => t);
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=old' });
  t += 30001;
  assert.equal(r.consumePendingUrl(), null);
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=fresh' });
  t += 30000;
  assert.equal(r.consumePendingUrl(), 'rowboat://open?path=fresh');
  void h;
});

test('Rowboat: disconnected loescht die gemerkte URL', () => {
  const { client, r } = openUrlHarness(false, () => {});
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=d' });
  client.emit('disconnected', 'weg');
  assert.equal(r.consumePendingUrl(), null);
});

test('Rowboat: Push waehrend des Ladens (angeschlossen, did-finish-load fehlt) wird gemerkt und einmal geliefert', async () => {
  const { h, client, r } = openUrlHarness(true, () => {});
  r.show();
  await r.overlayReady;
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=e' });
  assert.equal(r.consumePendingUrl(), 'rowboat://open?path=e');
  assert.equal(r.consumePendingUrl(), null);
  void h;
});

test('Rowboat: Neuaufbau beim Verbinden behaelt eine frische gemerkte URL', async () => {
  const { h, client, r } = openUrlHarness(false, () => {});
  r.show();
  await r.overlayReady;
  client.emit('push', 'app:openUrl', { url: 'rowboat://open?path=f' });
  Object.assign(client, { connected: true, reason: '', info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js' }, invokeChannels: ['app:consumePendingDeepLink'] });
  client.emit('connected', { invokeChannels: client.invokeChannels, preloadPath: 'C:/rb/preload.js' });
  await r.overlayReady;
  assert.equal(h.views.length, 2);
  assert.equal(r.consumePendingUrl(), 'rowboat://open?path=f');
});

// ---- status cards in plain German (tour of all views, 2026-11-23) ----

test('Dashboard: the card says in German what is missing and what to do, no error code in sight', async () => {
  const h = harness();
  const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, dashboardPath: 'C:\nirgends\index.html', overlayDeps: { existsSync: () => false, logger: quiet } });
  d.show();
  await d.overlayReady;
  const html = card(h.views[0].loads[0]);
  const headline = /<h1 data-status-card="1">([^<]*)<\/h1>/.exec(html)[1];
  const todo = /<p data-status-todo="1">([^<]*)<\/p>/.exec(html)[1];
  assert.equal(headline, 'Die Seite von Dashboard (Coding Engine) ist auf diesem Rechner nicht gebaut.');
  assert.match(todo, /CODING_UI_URL/);
  assert.match(html, /<details><summary>Technische Angaben<\/summary>/, 'the technical reason only folded');
});

test('Dashboard: CODING_UI_URL is tried first; without it the targets stay as before', async () => {
  const { codingUiUrl } = DashboardManager;
  assert.equal(codingUiUrl({}), '');
  assert.equal(codingUiUrl({ CODING_UI_URL: ' http://127.0.0.1:8163 ' }), 'http://127.0.0.1:8163/');
  assert.equal(codingUiUrl({ CODING_UI_URL: 'file:///C:/x.html' }), '');
  assert.equal(codingUiUrl({ CODING_UI_URL: 'kein-url' }), '');
  const coding = await startServer(titled('Coding'));
  try {
    const h = harness();
    const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: { CODING_UI_URL: coding.url }, dashboardPath: 'C:\nirgends\index.html', overlayDeps: { existsSync: () => false, logger: quiet } });
    d.show();
    await d.overlayReady;
    assert.deepEqual(h.views[0].loads[0], ['url', new URL(coding.url).href], 'the page of the Coding service');
  } finally { await stop(coding.server); }
});

test('Dashboard: eine Ansicht, die nach dem Laden abbricht, wird beim naechsten Zeigen neu geprueft', async () => {
  const h = harness();
  const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, dashboardPath: 'C:\da\index.html', overlayDeps: { existsSync: () => true, logger: quiet } });
  d.show();
  await d.overlayReady;
  assert.deepEqual(d.overlayResult && d.overlayResult.ok, true);
  const view = h.views[0];
  const fail = view.handlers.get('did-fail-load');
  fail({}, -3, 'ERR_ABORTED', 'file:///C:/da/index.html', true);
  fail({}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:1/x', false);
  assert.equal(d.overlayResult.ok, true, 'abgebrochenes Laden und Unterrahmen zaehlen nicht');
  fail({}, -102, 'ERR_CONNECTION_REFUSED', 'file:///C:/da/index.html', true);
  assert.deepEqual(d.overlayResult, { ok: false });
  d.hide();
  d.show();
  await d.overlayReady;
  assert.equal(view.loads.length, 2, 'beim Zeigen neu geladen');
  view.handlers.get('render-process-gone')({}, { reason: 'crashed' });
  assert.deepEqual(d.overlayResult, { ok: false });
  d.show();
  await d.overlayReady;
  assert.equal(view.loads.length, 3);
  d.reload();
  await d.overlayReady;
  assert.equal(view.loads.length, 4, 'reload() prueft das Ziel erneut');
});

test('Dashboard: waehrend des ersten Ladens entscheidet die Pruefung, nicht did-fail-load', () => {
  const h = harness();
  const d = new DashboardManager(h.mainWindow, { BrowserView: h.FakeBrowserView, env: {}, dashboardPath: 'C:\da\index.html', overlayDeps: { existsSync: () => true, logger: quiet } });
  d.createView();
  assert.equal(d.overlayResult, null);
  h.views[0].handlers.get('did-fail-load')({}, -102, '', 'file:///C:/da/index.html', true);
  assert.equal(d.overlayResult, null);
});
