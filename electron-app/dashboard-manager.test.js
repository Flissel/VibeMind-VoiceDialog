const test = require('node:test');
const assert = require('node:assert/strict');

const DashboardManager = require('./dashboard-manager');

const quiet = { log() {}, info() {}, warn() {}, error() {} };
const CODING = 'http://127.0.0.1:8163/';

/** A BrowserView with its own session hooks; the overlay check is caught in `checked`. */
function harness() {
    const views = [];
    class FakeBrowserView {
        constructor(options) {
            this.options = options;
            this.hooks = [];
            this.webContents = {
                session: {
                    webRequest: { onBeforeSendHeaders: (filter, handler) => this.hooks.push({ filter, handler }) },
                    setPermissionCheckHandler: (handler) => { this.checkHandler = handler; },
                    setPermissionRequestHandler: (handler) => { this.requestHandler = handler; },
                },
                loadURL: async () => {}, loadFile: async () => {},
                on() {}, openDevTools() {}, isDestroyed: () => false, send() {},
                setWindowOpenHandler: (handler) => { this.windowOpen = handler; },
                getURL: () => CODING,
            };
            views.push(this);
        }
        setBounds() {}
    }
    const mainWindow = { on() {}, setBrowserView() {}, getContentBounds: () => ({ width: 1200, height: 800 }) };
    const checked = [];
    const overlayDeps = {
        existsSync: () => false, logger: quiet,
        fetchImpl: async (url, options) => { checked.push({ url, options }); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); },
    };
    return { views, FakeBrowserView, mainWindow, checked, overlayDeps };
}

function manager(h, { env = { CODING_UI_URL: CODING }, bearer = null, marke = undefined, logger = quiet, shell = undefined } = {}) {
    return new DashboardManager(h.mainWindow, {
        BrowserView: h.FakeBrowserView, env, bearer, logger, dashboardPath: 'C:/nirgends/index.html', overlayDeps: h.overlayDeps,
        ...(shell === undefined ? {} : { shell }),
        ...(marke === undefined ? {} : { marke }),
    });
}

/** What the hook of the view sends for one request. */
function send(view, details) {
    let result;
    view.hooks[0].handler({ requestHeaders: { Accept: '*/*' }, ...details }, (r) => { result = r; });
    return result.requestHeaders;
}

test('ohne bearer: keine Partition, kein Haken', async () => {
    const h = harness();
    const d = manager(h);
    d.createView();
    await d.overlayReady;

    assert.equal(h.views[0].options.webPreferences.partition, undefined, 'the default session as before');
    assert.equal(h.views[0].hooks.length, 0, 'no onBeforeSendHeaders');
    assert.equal(h.checked[0].url, CODING);
    assert.equal(h.checked[0].options.headers, undefined, 'the check sends no header');
});

test('mit bearer: eigene Sitzung und Kopf je Anfrage', () => {
    const h = harness();
    let wert = 'w1';
    manager(h, { bearer: () => wert }).createView();
    const view = h.views[0];

    assert.equal(view.options.webPreferences.partition, 'persist:space-projects');
    assert.equal(view.hooks.length, 1);
    assert.ok(view.hooks[0].filter.urls.includes('http://127.0.0.1:8163/*'));
    assert.ok(!view.hooks[0].filter.urls.some((u) => !u.includes(':8163/')), 'only the origin of the service');

    const request = { url: 'http://127.0.0.1:8163/api/liste', resourceType: 'xhr', frame: { url: CODING }, webContents: view.webContents };
    assert.equal(send(view, request).Authorization, 'Bearer w1');
    wert = 'w2';
    assert.equal(send(view, request).Authorization, 'Bearer w2', 'a renewed sign-in goes with the next request, no reload');
    wert = '';
    assert.equal(send(view, request).Authorization, undefined, 'no sign-in right now: no header');
});

test('mit bearer: Berechtigungen abgelehnt', () => {
    const h = harness();
    manager(h, { bearer: () => 'w1' }).createView();
    const view = h.views[0];

    assert.equal(typeof view.checkHandler, 'function', 'the own session gets a check handler');
    assert.equal(typeof view.requestHandler, 'function', 'the own session gets a request handler');
    for (const permission of ['geolocation', 'media', 'notifications']) {
        let answer;
        view.requestHandler(view.webContents, permission, (granted) => { answer = granted; });
        assert.equal(answer, false, permission);
        assert.equal(view.checkHandler(view.webContents, permission), false, permission);
    }
});

test('ohne bearer: die Standard-Sitzung behaelt die Regel aus main.js', () => {
    const h = harness();
    manager(h).createView();

    assert.equal(h.views[0].checkHandler, undefined);
    assert.equal(h.views[0].requestHandler, undefined);
});

test('fremde Seite bekommt nichts', () => {
    const h = harness();
    manager(h, { bearer: () => 'w1' }).createView();
    const view = h.views[0];

    const headers = send(view, { url: 'http://127.0.0.1:8163/api/liste', resourceType: 'xhr', frame: { url: 'https://fremd.example.invalid/' }, webContents: view.webContents });
    assert.equal(headers.Authorization, undefined);
});

test('http auf fremdem Rechner bekommt nichts', async () => {
    const h = harness();
    const lines = [];
    const d = manager(h, { env: { CODING_UI_URL: 'http://example.invalid:8163/' }, bearer: () => 'w1', logger: { log: (m) => lines.push(m) } });
    d.createView();
    await d.overlayReady;

    assert.equal(h.views[0].hooks.length, 0, 'no hook');
    assert.equal(h.views[0].options.webPreferences.partition, undefined, 'as without the sign-in');
    assert.equal(h.checked[0].options.headers, undefined, 'the check sends nothing either');
    assert.equal(lines.length, 1, 'one log line');
    assert.doesNotMatch(lines[0], /example\.invalid|8163|w1/, 'without address or value');
});

test('Vorabpruefung traegt den Kopf', async () => {
    const h = harness();
    const d = manager(h, { env: { CODING_UI_URL: CODING, DASHBOARD_DEV_URL: 'http://127.0.0.1:9/' }, bearer: () => 'w1' });
    d.createView();
    await d.overlayReady;

    const coding = h.checked.find((c) => c.url === CODING);
    assert.equal(coding.options.headers.Authorization, 'Bearer w1');
    const other = h.checked.find((c) => c.url === 'http://127.0.0.1:9/');
    assert.equal(other.options.headers, undefined, 'another target gets no header');
});

/** A check that times out: the reason names the timeout the target was checked with. */
function timingOut(h) {
    h.overlayDeps.fetchImpl = async (url, options) => {
        h.checked.push({ url, options });
        throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    };
}

test('mit bearer: Vorabpruefung wartet 5000 ms auf den Einlass', async () => {
    const h = harness();
    timingOut(h);
    const d = manager(h, { bearer: () => 'w1' });
    d.createView();
    await d.overlayReady;

    assert.equal(h.checked[0].url, CODING);
    assert.match(d.overlayResult.reason, /^keine Antwort in 5000 ms/, 'the coding target carries timeoutMs 5000');
});

test('ohne bearer: Vorabpruefung ohne eigene Wartezeit', async () => {
    const h = harness();
    timingOut(h);
    const d = manager(h);
    d.createView();
    await d.overlayReady;

    assert.equal(h.checked[0].url, CODING);
    assert.match(d.overlayResult.reason, /^keine Antwort in 2000 ms/, 'no timeoutMs: the default as before');
});

test('ohne CODING_UI_URL bleibt alles wie heute, auch mit bearer', () => {
    const h = harness();
    manager(h, { env: {}, bearer: () => 'w1' }).createView();

    assert.equal(h.views[0].options.webPreferences.partition, undefined);
    assert.equal(h.views[0].hooks.length, 0);
});

// ---- Marken (Welle 1a): the Coding page follows the active brand (MARKENFAEHIG holds 'projects') ----

test('mit Marke: jede Anfrage der eigenen Seite und die Vorabpruefung tragen X-VibeMind-Organisation', async () => {
    const h = harness();
    let slug = 'vibemind';
    const d = manager(h, { bearer: () => 'w1', marke: () => slug });
    d.createView();
    await d.overlayReady;
    const view = h.views[0];
    const request = { url: 'http://127.0.0.1:8163/api/liste', resourceType: 'xhr', frame: { url: CODING }, webContents: view.webContents };

    assert.deepEqual(send(view, request), { Accept: '*/*', Authorization: 'Bearer w1', 'X-VibeMind-Organisation': 'vibemind' });
    assert.equal(h.checked[0].options.headers['X-VibeMind-Organisation'], 'vibemind', 'the check sends it too');
    slug = 'markeb';
    assert.deepEqual(send(view, { ...request, requestHeaders: { 'x-vibemind-organisation': 'vibemind' } }),
        { Authorization: 'Bearer w1', 'X-VibeMind-Organisation': 'markeb' }, 'read anew; the page cannot pick another brand');
    slug = '';
    assert.deepEqual(send(view, request), { Accept: '*/*', Authorization: 'Bearer w1' }, 'no brand: no header');
    slug = 'markeb';
    assert.deepEqual(send(view, { ...request, frame: { url: 'https://fremd.example.invalid/' }, requestHeaders: { 'X-VibeMind-Organisation': 'markec' } }),
        {}, 'a foreign page gets neither, and its own brand header goes');
});

test('leerer Anmeldewert: die Marke geht trotzdem mit, in der Anfrage und in der Vorabpruefung', async () => {
    const h = harness();
    let slug = 'markeb';
    const d = manager(h, { bearer: () => '', marke: () => slug });
    d.createView();
    await d.overlayReady;
    const view = h.views[0];
    const request = { url: 'http://127.0.0.1:8163/api/liste', resourceType: 'xhr', frame: { url: CODING }, webContents: view.webContents };

    assert.deepEqual(send(view, request), { Accept: '*/*', 'X-VibeMind-Organisation': 'markeb' }, 'no Authorization, but the brand');
    assert.deepEqual(h.checked[0].options.headers, { 'X-VibeMind-Organisation': 'markeb' }, 'the check sends the brand too');

    slug = '';
    assert.deepEqual(send(view, request), { Accept: '*/*' }, 'no brand: as before');
    const leer = harness();
    const ohne = manager(leer, { bearer: () => '', marke: () => '' });
    ohne.createView();
    await ohne.overlayReady;
    assert.equal(leer.checked[0].options.headers, undefined, 'no sign-in value and no brand: the check sends nothing, as before');
});

test('ohne Anmeldung keine Marke, auch wenn eine Funktion da ist', async () => {
    const h = harness();
    const d = manager(h, { bearer: null, marke: () => 'markeb' });
    d.createView();
    await d.overlayReady;
    assert.equal(h.views[0].hooks.length, 0);
    assert.equal(h.checked[0].options.headers, undefined);
});

test('neuLadenMarke: die offene Coding-Seite laedt neu, mit der neuen Marke; ohne Ansicht oder ohne Anmeldung nichts', async () => {
    const h = harness();
    let slug = 'vibemind';
    const d = manager(h, { bearer: () => 'w1', marke: () => slug });
    assert.equal(d.neuLadenMarke(), false, 'no view yet: nothing to load');
    assert.equal(h.views.length, 0, 'no view is made');
    d.createView();
    await d.overlayReady;
    slug = 'markeb';
    assert.equal(d.neuLadenMarke(), true);
    await d.overlayReady;
    assert.equal(h.checked.length, 2, 'checked and loaded again');
    assert.equal(h.checked[1].options.headers['X-VibeMind-Organisation'], 'markeb');

    const ohne = harness();
    const aus = manager(ohne, { marke: () => 'markeb' });
    aus.createView();
    await aus.overlayReady;
    assert.equal(aus.neuLadenMarke(), false, 'sign-in off: the page does not follow a brand');
    assert.equal(ohne.checked.length, 1);
});

test('die Coding-Ansicht oeffnet kein Fenster: eine Web-Adresse geht in den Browser, alles andere nirgends hin', () => {
    for (const bearer of [null, () => 'w1']) {
        const h = harness();
        const geoeffnet = [];
        manager(h, { bearer, shell: { openExternal: (url) => geoeffnet.push(url) } }).createView();
        const view = h.views[0];
        assert.equal(typeof view.windowOpen, 'function', 'a handler, with and without the sign-in');
        for (const url of ['https://fremd.example.invalid/', 'http://127.0.0.1:8163/neu', 'file:///C:/x', 'javascript:alert(1)', 'vibemind-video://x', 'kein url']) {
            assert.deepEqual(view.windowOpen({ url }), { action: 'deny' }, url);
        }
        assert.deepEqual(geoeffnet, ['https://fremd.example.invalid/', 'http://127.0.0.1:8163/neu']);
    }
});
