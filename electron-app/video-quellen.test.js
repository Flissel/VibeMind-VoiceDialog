// The Video space shows Laura or "Aus dem Marketing" (the reels page of the marketing service). Invented
// addresses and keys, no real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { VideoQuellen, marketingTarget, quelleOf, BAR_HEIGHT, MARKETING_PARTITION } = require('./video-quellen');
const VideoManager = require('./video-manager');

const read = (...p) => fs.readFileSync(path.join(__dirname, ...p), 'utf8');
const ENV = { MARKETING_UI_URL: 'https://marketing.example.test/oberflaeche/newsletter', MARKETING_UI_KEY: 'test-marketing-ui-key' };
const quiet = { info() {}, warn() {}, log() {} };

function harness() {
  const views = [];
  const opened = [];
  class FakeBrowserView {
    constructor(options) {
      this.options = options;
      this.bounds = [];
      this.handlers = {};
      this.sent = [];
      this.loads = [];
      const self = this;
      this.webContents = {
        on: (event, fn) => { self.handlers[event] = fn; },
        send: (channel, data) => self.sent.push([channel, data]),
        loadFile: async (file) => { self.loads.push(['file', file]); },
        loadURL: async (url) => { self.loads.push(['url', url]); },
        setWindowOpenHandler: (fn) => { self.windowOpen = fn; },
        isDestroyed: () => false,
        destroy: () => {},
        navigationHistory: { clear: () => { self.loads.push(['verlauf-vergessen']); } },
        openDevTools: () => {},
        session: { webRequest: { onBeforeSendHeaders: (filter, fn) => { self.headerFilter = filter; self.headerFn = fn; } } },
      };
      views.push(this);
    }
    setBounds(b) { this.bounds.push(b); }
  }
  let attached = [];
  const mainWindow = {
    on() {},
    getContentBounds: () => ({ width: 1200, height: 800 }),
    setBrowserView: (v) => { attached = v ? [v] : []; },
    addBrowserView: (v) => { attached.push(v); },
    removeBrowserView: (v) => { attached = attached.filter((x) => x !== v); },
    isDestroyed: () => false,
  };
  const overlayDeps = { logger: quiet, fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<title>Reels</title>' }) };
  return { views, opened, mainWindow, FakeBrowserView, attached: () => attached, shell: { openExternal: async (u) => opened.push(u) }, overlayDeps };
}

function manager(h, env = ENV) {
  return new VideoManager(h.mainWindow, { BrowserView: h.FakeBrowserView, shell: h.shell, logger: quiet, env,
    rendererPath: 'C:\\Laura\\index.html', overlayDeps: h.overlayDeps });
}

const tick = () => new Promise((r) => setImmediate(r));

test('the reels page of the marketing service, at the address and with the key of the Marketing space', () => {
  const t = marketingTarget(ENV);
  assert.equal(t.url, 'https://marketing.example.test/oberflaeche/reels');
  assert.equal(t.auth.header(), 'Bearer test-marketing-ui-key');
  assert.deepEqual(t.auth.origins, ['https://marketing.example.test']);
  assert.equal(marketingTarget({ MARKETING_UI_URL: 'http://127.0.0.1:5510/x/' }).auth, null, 'no key, no header');
  assert.equal(quelleOf('marketing'), 'marketing');
  assert.equal(quelleOf('../boese'), 'laura');
});

test('the Video space opens with the bar and Laura below it', () => {
  const h = harness();
  const v = manager(h);
  v.show();
  const [laura, bar] = h.views;
  assert.deepEqual(h.attached(), [bar, laura]);
  assert.match(bar.options.webPreferences.preload, /video-quellen-preload\.js$/);
  assert.equal(bar.options.webPreferences.sandbox, true);
  assert.deepEqual(bar.loads[0][0], 'file');
  assert.match(bar.loads[0][1], /video-quellen\.html$/);
  assert.deepEqual(bar.bounds.at(-1), { x: 0, y: 75, width: 1200, height: BAR_HEIGHT });
  assert.deepEqual(laura.bounds.at(-1), { x: 0, y: 75 + BAR_HEIGHT, width: 1200, height: 800 - 75 - BAR_HEIGHT });
  assert.deepEqual(bar.sent.at(-1), ['video-quelle-stand', { quelle: 'laura', marketing: true }]);
});

test('"Aus dem Marketing" shows the reels page in its own session, with the key only for its own requests', async () => {
  const h = harness();
  const v = manager(h);
  v.show();
  const [laura, bar] = h.views;
  assert.equal(v.chooseSource(bar.webContents, 'marketing'), true);
  const mk = h.views[2];
  await v.quellen.marketingReady;
  assert.equal(mk.options.webPreferences.partition, MARKETING_PARTITION);
  assert.equal(mk.options.webPreferences.preload, undefined, 'a remote page gets no bridge');
  assert.deepEqual(h.attached(), [bar, mk]);
  assert.deepEqual(mk.loads.at(-1), ['url', 'https://marketing.example.test/oberflaeche/reels']);
  assert.deepEqual(mk.bounds.at(-1), { x: 0, y: 75 + BAR_HEIGHT, width: 1200, height: 800 - 75 - BAR_HEIGHT });
  assert.deepEqual(bar.sent.at(-1), ['video-quelle-stand', { quelle: 'marketing', marketing: true }]);

  const own = await new Promise((r) => mk.headerFn({ resourceType: 'media', requestHeaders: {}, frame: { url: 'https://marketing.example.test/oberflaeche/reels' } }, r));
  assert.equal(own.requestHeaders.Authorization, 'Bearer test-marketing-ui-key');
  const foreign = await new Promise((r) => mk.headerFn({ resourceType: 'subFrame', requestHeaders: {}, frame: { url: 'https://fremd.example.test/' } }, r));
  assert.equal(foreign.requestHeaders.Authorization, undefined);

  let prevented = false;
  mk.handlers['will-navigate']({ preventDefault: () => { prevented = true; } }, 'https://fremd.example.test/x');
  assert.equal(prevented, true);
  assert.deepEqual(h.opened, ['https://fremd.example.test/x']);
  assert.deepEqual(mk.windowOpen({ url: 'https://fremd.example.test/y' }), { action: 'deny' });

  assert.equal(v.chooseSource(bar.webContents, 'laura'), true);
  assert.deepEqual(h.attached(), [bar, laura]);
});

test('video sources use the sign-in the same way', async () => {
  let current = 'a1';
  const bearer = () => current;
  const t = marketingTarget(ENV, bearer);
  assert.equal(t.auth.art, 'anmeldung');
  assert.equal(t.auth.header(), 'Bearer a1');
  const lines = [];
  assert.equal(marketingTarget({ MARKETING_UI_URL: 'http://marketing.example.test/x/' }, bearer, { log: (m) => lines.push(m) }).auth, null,
    'never over plain http to another machine');
  assert.equal(lines.length, 1);

  const h = harness();
  const checked = [];
  const overlayDeps = { ...h.overlayDeps, fetchImpl: async (url, options) => { checked.push(options.headers); return h.overlayDeps.fetchImpl(url, options); } };
  const q = new VideoQuellen({ mainWindow: h.mainWindow, BrowserView: h.FakeBrowserView, shell: h.shell, env: ENV, logger: quiet, overlayDeps, bearer });
  q.show({ setBounds() {} });
  const [bar] = h.views;
  assert.equal(q.choose(bar.webContents, 'marketing'), true);
  const mk = h.views[1];
  await q.marketingReady;
  assert.deepEqual(checked.at(-1), { Authorization: 'Bearer a1' }, 'the check before loading sends the sign-in');

  const reels = 'https://marketing.example.test/oberflaeche/reels';
  const ask = (details) => new Promise((r) => mk.headerFn(details, r));
  assert.equal((await ask({ resourceType: 'media', requestHeaders: {}, frame: { url: reels } })).requestHeaders.Authorization, 'Bearer a1');
  current = 'a2';
  assert.equal((await ask({ resourceType: 'media', requestHeaders: {}, frame: { url: reels } })).requestHeaders.Authorization, 'Bearer a2',
    'asked on every request');
  assert.equal((await ask({ resourceType: 'subFrame', requestHeaders: {}, frame: { url: 'https://fremd.example.test/' } })).requestHeaders.Authorization, undefined);
  current = '';
  const without = await ask({ resourceType: 'media', requestHeaders: { Accept: '*/*' }, frame: { url: reels } });
  assert.deepEqual(without.requestHeaders, { Accept: '*/*' }, 'no sign-in right now: no header, and not the key');

  let prevented = false;
  mk.handlers['will-navigate']({ preventDefault: () => { prevented = true; } }, 'https://fremd.example.test/x');
  assert.equal(prevented, true, 'stays on its own address');

  // plain http to another machine: no hook, no header; the Video manager's logger (info, warn) gets one line
  const h2 = harness();
  const warned = [];
  const plain = new VideoQuellen({ mainWindow: h2.mainWindow, BrowserView: h2.FakeBrowserView, shell: h2.shell,
    env: { MARKETING_UI_URL: 'http://marketing.example.test/x/' }, logger: { info() {}, warn: (m) => warned.push(m) }, overlayDeps: h2.overlayDeps, bearer });
  plain.show({ setBounds() {} });
  plain.choose(h2.views[0].webContents, 'marketing');
  await plain.marketingReady;
  assert.equal(h2.views[1].headerFn, undefined);
  assert.ok(warned.length >= 1);
  assert.doesNotMatch(warned.join('\n'), /example\.test|:\/\/|a1/);

  // the Video manager hands its bearer dependency on to the video sources
  const h3 = harness();
  const withSignIn = new VideoManager(h3.mainWindow, { BrowserView: h3.FakeBrowserView, shell: h3.shell, logger: quiet, env: ENV,
    rendererPath: 'C:\\Laura\\index.html', overlayDeps: h3.overlayDeps, bearer });
  assert.equal(withSignIn.quellen.bearer, bearer);
  assert.equal(manager(h3).quellen.bearer, null, 'without it the sign-in is off');
});

// ---- Marken (Welle 1b): "Aus dem Marketing" follows the active brand like the Marketing space ----

const REELS = 'https://marketing.example.test/oberflaeche/reels';
const ENV_ANMELDUNG = { MARKETING_UI_URL: 'https://marketing.example.test/oberflaeche/newsletter' };

/** VideoQuellen with the sign-in on and a brand; `checked` collects the headers of the check before loading. */
function markenQuellen({ slug = 'markeb', token = 'a1' } = {}) {
  const h = harness();
  const state = { slug, token };
  const checked = [];
  const overlayDeps = { ...h.overlayDeps, fetchImpl: async (url, options) => { checked.push(options.headers); return h.overlayDeps.fetchImpl(url, options); } };
  const q = new VideoQuellen({ mainWindow: h.mainWindow, BrowserView: h.FakeBrowserView, shell: h.shell, env: ENV_ANMELDUNG, logger: quiet, overlayDeps,
    bearer: () => state.token, marke: () => state.slug });
  return { h, q, state, checked };
}

async function marketingOffen(m) {
  m.q.show({ setBounds() {} });
  assert.equal(m.q.choose(m.h.views[0].webContents, 'marketing'), true);
  await m.q.marketingReady;
  return m.h.views[1];
}

const ask = (view, details) => new Promise((r) => view.headerFn(details, r));

test('kopf mit marke: "Aus dem Marketing" sends X-VibeMind-Organisation, the check before loading too', async () => {
  const m = markenQuellen();
  const mk = await marketingOffen(m);
  assert.deepEqual(m.checked.at(-1), { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' }, 'the check before loading');
  assert.deepEqual((await ask(mk, { resourceType: 'media', requestHeaders: {}, frame: { url: REELS } })).requestHeaders,
    { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' });
  m.state.slug = 'vibemind';
  assert.equal((await ask(mk, { resourceType: 'media', requestHeaders: {}, frame: { url: REELS } })).requestHeaders['X-VibeMind-Organisation'], 'vibemind',
    'read anew on every request');
  m.state.token = '';
  assert.deepEqual((await ask(mk, { resourceType: 'media', requestHeaders: { Accept: '*/*' }, frame: { url: REELS } })).requestHeaders,
    { Accept: '*/*', 'X-VibeMind-Organisation': 'vibemind' }, 'no sign-in value right now: the brand still goes');
  m.state.slug = '';
  assert.deepEqual((await ask(mk, { resourceType: 'media', requestHeaders: { Accept: '*/*' }, frame: { url: REELS } })).requestHeaders,
    { Accept: '*/*' }, 'no brand: no header');
  m.state.slug = 'markeb';
  assert.deepEqual((await ask(mk, { resourceType: 'subFrame', requestHeaders: { Accept: '*/*' }, frame: { url: 'https://fremd.example.test/' } })).requestHeaders,
    { Accept: '*/*' }, 'a foreign page gets none');

  // the target names the brand only with the sign-in: the key way never carries it
  assert.equal(marketingTarget(ENV, null, quiet, () => 'markeb').auth.kopfOrganisation, undefined);
  assert.equal(marketingTarget(ENV_ANMELDUNG, () => 'a1', quiet, () => 'markeb').auth.kopfOrganisation(), 'markeb');

  // the Video manager hands its marke dependency on to the video sources
  const h3 = harness();
  const marke = () => 'markeb';
  const mitMarke = new VideoManager(h3.mainWindow, { BrowserView: h3.FakeBrowserView, shell: h3.shell, logger: quiet, env: ENV,
    rendererPath: 'C:\\Laura\\index.html', overlayDeps: h3.overlayDeps, bearer: () => 'a1', marke });
  assert.equal(mitMarke.quellen.marke, marke);
  assert.equal(manager(h3).quellen.marke, null, 'without it no brand');
});

test('seiten-kopf wird ersetzt: the page cannot pick another brand, and a foreign page cannot pass one on', async () => {
  const m = markenQuellen();
  const mk = await marketingOffen(m);
  const seiteSchickt = { 'X-VIBEMIND-ORGANISATION': 'vibemind', 'x-vibemind-organisation': 'markec', Accept: '*/*' };
  assert.deepEqual((await ask(mk, { resourceType: 'xhr', requestHeaders: { ...seiteSchickt }, frame: { url: REELS } })).requestHeaders,
    { Accept: '*/*', Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' });
  m.state.slug = '';
  assert.deepEqual((await ask(mk, { resourceType: 'xhr', requestHeaders: { ...seiteSchickt }, frame: { url: REELS } })).requestHeaders,
    { Accept: '*/*', Authorization: 'Bearer a1' }, 'no brand: the page\'s goes too');
  m.state.slug = 'markeb';
  assert.deepEqual((await ask(mk, { resourceType: 'subFrame', requestHeaders: { ...seiteSchickt }, frame: { url: 'https://fremd.example.test/' } })).requestHeaders,
    { Accept: '*/*' }, 'a foreign page: nothing added, its brand header goes');
});

test('neuLadenMarke laedt offene ansicht neu: history forgotten first, then the page with the new brand', async () => {
  const m = markenQuellen({ slug: 'vibemind' });
  const mk = await marketingOffen(m);
  assert.deepEqual(mk.loads, [['url', REELS]]);
  m.state.slug = 'markeb';
  m.q.neuLadenMarke();
  await m.q.marketingReady;
  await tick();
  assert.deepEqual(mk.loads, [['url', REELS], ['verlauf-vergessen'], ['url', REELS], ['verlauf-vergessen']],
    'forgotten before the load and once more after it: no way back into the page of the old brand');
  assert.deepEqual(m.checked.at(-1), { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' }, 'the check asks with the new brand');
  assert.equal(m.h.views.length, 2, 'no new view');

  // open but not shown (Laura chosen, or the space left): it loads afresh too, for the next look
  m.q.choose(m.h.views[0].webContents, 'laura');
  m.q.hide();
  m.state.slug = 'vibemind';
  m.q.neuLadenMarke();
  await m.q.marketingReady;
  assert.equal(mk.loads.filter(([art]) => art === 'url').length, 3);
  assert.deepEqual(m.checked.at(-1)['X-VibeMind-Organisation'], 'vibemind');
});

test('neuLadenMarke ohne offene ansicht tut nichts', () => {
  const m = markenQuellen();
  assert.doesNotThrow(() => m.q.neuLadenMarke());
  assert.equal(m.h.views.length, 0, 'no view is made');
  m.q.show({ setBounds() {} });
  m.q.neuLadenMarke();
  assert.equal(m.h.views.length, 1, 'only the bar: Laura is not the marketing page');
  assert.equal(m.q.marketingView, null);
});

test('only the bar may switch; leaving the space hides everything; the choice stays for the next visit', () => {
  const h = harness();
  const v = manager(h);
  v.show();
  const [, bar] = h.views;
  assert.equal(v.chooseSource({}, 'marketing'), false, 'another page may not switch');
  assert.equal(h.views.length, 2);
  v.chooseSource(bar.webContents, 'marketing');
  v.hide();
  assert.deepEqual(h.attached(), []);
  v.show();
  assert.deepEqual(h.attached(), [bar, h.views[2]]);
});

test('without MARKETING_UI_URL the page comes from the default address of the Marketing space', () => {
  const h = harness();
  const q = new VideoQuellen({ mainWindow: h.mainWindow, BrowserView: h.FakeBrowserView, shell: h.shell, env: {}, logger: quiet, overlayDeps: h.overlayDeps });
  // the Marketing space has a default address; without MARKETING_UI_URL the page comes from there
  assert.equal(marketingTarget({}).url, 'http://127.0.0.1:5510/oberflaeche/reels');
  q.show({ setBounds() {} });
  assert.deepEqual(h.views[0].sent.at(-1), ['video-quelle-stand', { quelle: 'laura', marketing: true }]);
});

test('a window without two views keeps the old way (Laura alone)', () => {
  assert.equal(VideoQuellen.supported({ setBrowserView() {} }), false);
  const h = harness();
  delete h.mainWindow.addBrowserView;
  const v = manager(h);
  assert.equal(v.quellen, null);
  v.show();
  assert.deepEqual(h.attached(), [h.views[0]]);
});

test('the bar page: two buttons, no inline script, the bridge has only waehlen and beiStand; main.js passes the sender', () => {
  const html = read('video-quellen.html');
  assert.match(html, />Laura</);
  assert.match(html, />Aus dem Marketing</);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /<script>(?!<)/);
  const preload = read('video-quellen-preload.js');
  assert.match(preload, /exposeInMainWorld\('videoQuellen', \{/);
  assert.doesNotMatch(preload, /MARKETING|Bearer|http/);
  const main = read('main.js');
  assert.match(main, /ipcMain\.on\('video-quelle', \(event, quelle\) => \{\n\s+if \(videoManager\) videoManager\.chooseSource\(event\.sender, quelle\);/);
});
