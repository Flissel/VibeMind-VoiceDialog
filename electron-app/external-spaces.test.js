const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const THREE = require('./renderer/lib/three.min.js');
const {
    EXTERNAL_SPACES, resolveSpaces, describeForRenderer, authFor, einstiegFor, fromOwnPage, withAuthorization, pathTarget, parsePaths, ExternalSpaceManager, pythonMayForward,
} = require('./external-spaces');
const { HEIM_MARKE } = require('./custom-spaces');
const { sceneEntry, buildGate } = require('./renderer/external-spaces');
const { pickSpace } = require('./renderer/space-pick');
const { appKeyForSpace } = require('./task-navigation');

test('the external spaces are listed once, each with its own place', () => {
    // OpenFang is not among them: it lives in the Agent Farm.
    assert.deepEqual(EXTERNAL_SPACES.map((s) => s.id), ['sales', 'marketing', 'learning', 'events', 'orders', 'abrechnung', 'verwaltung', 'portfolio']);
    const places = new Set(EXTERNAL_SPACES.map((s) => s.position.join(',')));
    assert.equal(places.size, EXTERNAL_SPACES.length);
});

test('addresses come from the environment; private hosts are not written into the code', () => {
    const source = fs.readFileSync(path.join(__dirname, 'external-spaces.js'), 'utf8');
    assert.doesNotMatch(source, /ts\.net|100\.\d+\.\d+\.\d+/);

    const none = resolveSpaces({});
    assert.equal(none.find((s) => s.id === 'marketing').url, 'http://127.0.0.1:5510/mockup/');
    for (const id of ['sales', 'learning', 'events', 'abrechnung', 'portfolio']) assert.equal(none.find((s) => s.id === id).url, '', id);

    const set = resolveSpaces({ SALES_UI_URL: ' https://sales.example.test:8445/ ', EVENT_UI_URL: 'javascript:alert(1)' });
    assert.equal(set.find((s) => s.id === 'sales').url, 'https://sales.example.test:8445/');
    assert.equal(set.find((s) => s.id === 'events').url, '', 'only http and https count');
});

test('the renderer learns neither addresses nor key names', () => {
    const list = describeForRenderer({ SALES_UI_URL: 'https://sales.example.test/' });
    const text = JSON.stringify(list);

    assert.doesNotMatch(text, /example\.test|urlEnv|bearerEnv|defaultUrl/);
    assert.equal(list.find((s) => s.id === 'sales').configured, true);
    assert.equal(list.find((s) => s.id === 'learning').configured, false);
});

test('a key is attached to the address of its own space only, and never overrides the page', () => {
    const env = { OPENFANG_API_KEY: ' geheim-123 ' };
    const openfang = { id: 'probe', label: 'Probe', bearerEnv: 'OPENFANG_API_KEY', url: 'http://127.0.0.1:4200/' };
    const sales = resolveSpaces({ SALES_UI_URL: 'https://sales.example.test/' }).find((s) => s.id === 'sales');

    const auth = authFor(openfang, env);
    assert.equal(auth.header(), 'Bearer geheim-123');
    assert.deepEqual(auth.urls, [
        'http://127.0.0.1:4200/*', 'ws://127.0.0.1:4200/*', 'http://localhost:4200/*', 'ws://localhost:4200/*',
    ]);
    assert.equal(authFor(sales, env), null, 'a space without a key gets none');
    assert.equal(authFor(openfang, {}), null, 'no key in the environment: nothing is sent');

    assert.deepEqual(withAuthorization({ Accept: '*/*' }, 'Bearer x'), { Accept: '*/*', Authorization: 'Bearer x' });
    assert.deepEqual(withAuthorization({ authorization: 'Bearer eigen' }, 'Bearer x'), { authorization: 'Bearer eigen' });
});

function fakeElectron() {
    const made = [];
    class BrowserView {
        constructor(options) {
            this.options = options;
            this.bounds = null;
            this.hooks = [];
            this.webContents = {
                session: { webRequest: { onBeforeSendHeaders: (filter, handler) => this.hooks.push({ filter, handler }) } },
                setWindowOpenHandler: (handler) => { this.windowOpen = handler; }, isDestroyed: () => this.closed === true,
                close: () => { this.closed = true; },
                reloads: 0, reload() { this.reloads++; },
                handlers: {}, on(name, fn) { this.handlers[name] = fn; },
            };
            made.push(this);
        }
        setBounds(bounds) { this.bounds = bounds; }
        setBackgroundColor(color) { this.background = color; }
    }
    const window = {
        view: undefined,
        on() {}, isDestroyed: () => false, webContents: { send() {} },
        setBrowserView(view) { this.view = view; },
        getBrowserView() { return this.view || null; },
        getContentBounds: () => ({ width: 1400, height: 900 }),
    };
    return { BrowserView, shell: { openExternal() {} }, window, made };
}

test('the manager shows one space at a time, each in its own session, and sends the key from the main process', async () => {
    const electron = fakeElectron();
    const loaded = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} },
        env: { OPENFANG_API_KEY: 'geheim-123', SALES_UI_URL: 'https://sales.example.test/' },
    });
    manager.spaces.set('openfang', { id: 'openfang', label: 'Probe mit Schluessel', bearerEnv: 'OPENFANG_API_KEY', url: 'http://127.0.0.1:4200/' });
    manager._load = (id) => { loaded.push(id); manager.views.get(id).result = { ok: true }; };

    assert.equal(manager.show('gibt-es-nicht'), false);
    assert.equal(manager.show('openfang'), true);
    assert.equal(manager.show('sales'), true);
    manager.show('openfang');

    assert.deepEqual(loaded, ['openfang', 'sales'], 'a view is created once and reused');
    assert.deepEqual(electron.made.map((v) => v.options.webPreferences.partition), ['persist:space-openfang', 'persist:space-sales']);
    assert.equal(electron.window.view, electron.made[0]);
    assert.deepEqual(electron.made[0].bounds, { x: 0, y: 75, width: 1400, height: 825 });
    assert.equal(electron.made[0].hooks.length, 1, 'requests of the space with a key get it');
    assert.equal(electron.made[1].hooks.length, 0, 'Sales requests do not');
    let sent;
    electron.made[0].hooks[0].handler({ requestHeaders: {}, resourceType: 'mainFrame' }, (result) => { sent = result; });   // the first load
    assert.equal(sent.requestHeaders.Authorization, 'Bearer geheim-123');

    manager.hideAll();
    assert.equal(electron.window.view, null);
    assert.equal(manager.getIsVisible(), false);
});

test('a path names a place inside the space and nothing else', () => {
    const base = 'https://space.example.test/';
    const pages = ['/', '/liste', '/eintrag'];
    assert.equal(pathTarget(base, '/liste#nr-12', pages), 'https://space.example.test/liste#nr-12');
    assert.equal(pathTarget(base, '/eintrag/42', pages), 'https://space.example.test/eintrag/42');
    assert.equal(pathTarget(base, '/', pages), base);
    for (const bad of ['//evil.example/x', 'https://evil.example/', '/\\evil.example', 'liste', 'javascript:alert(1)', '', null, '/a b',
        '/logout', '/api/senden', '/liste?senden=1', '/eintrag/../logout', '/eintrag/%2e%2e/logout', '/eintragX', '/liste/./x/../../logout']) {
        assert.equal(pathTarget(base, bad, pages), '', String(bad));
    }
    assert.equal(pathTarget('', '/liste', pages), '', 'a space without an address has no paths');
    assert.equal(pathTarget(base, '/liste'), '', 'a space without listed pages takes none');
    assert.equal(pathTarget(base, '/liste', []), '');
});

test('the pages of a space come from the environment, not from this repository', () => {
    assert.deepEqual(parsePaths(' /, /liste ,/eintrag/alt,,//evil.example,/a/../b,kein-pfad,/x?y=1 '), ['/', '/liste', '/eintrag/alt']);
    assert.deepEqual(parsePaths(undefined), []);

    const sales = (env) => resolveSpaces(env).find((s) => s.id === 'sales');
    assert.deepEqual(sales({}).paths, [], 'without the list no path is taken');
    assert.deepEqual(sales({ SALES_UI_PATHS: '/,/liste' }).paths, ['/', '/liste']);
    assert.equal(JSON.stringify(describeForRenderer({ SALES_UI_PATHS: '/geheim' })).includes('geheim'), false, 'the renderer does not learn them');

    const source = fs.readFileSync(path.join(__dirname, 'external-spaces.js'), 'utf8');
    assert.doesNotMatch(source, /paths: \[/, 'no page of a space is listed in the code');
});

test('Marketing nimmt Seiten aus MARKETING_UI_PATHS', () => {
    const marketing = (env) => resolveSpaces(env).find((s) => s.id === 'marketing');
    assert.deepEqual(marketing({}).paths, [], 'without the list no path is taken');
    assert.deepEqual(marketing({ MARKETING_UI_PATHS: '/oberflaeche/werkbank' }).paths, ['/oberflaeche/werkbank']);
    assert.equal(JSON.stringify(describeForRenderer({ MARKETING_UI_PATHS: '/oberflaeche/werkbank' })).includes('werkbank'), false);
});

function salesManager(electron, extra = {}) {
    return new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} },
        env: { SALES_UI_URL: 'https://space.example.test/', SALES_UI_PATHS: '/,/liste,/eintrag', ...extra },
    });
}

test('an open space goes to a path in its own session; a closed one goes there when it is opened', () => {
    const electron = fakeElectron();
    const manager = salesManager(electron);
    const targets = [];
    manager._load = (id) => { targets.push(manager._targets(manager.spaces.get(id))[0].url); manager.views.get(id).result = { ok: true }; };

    assert.equal(manager.goTo('sales', '//evil.example/'), false);
    assert.equal(manager.goTo('orders', '/x'), false, 'a local page has no paths');
    assert.equal(manager.goTo('sales', '/logout'), false, 'only the listed pages of the space');
    assert.equal(manager.goTo('marketing', '/liste'), false, 'a space without listed pages takes none');
    assert.equal(manager.goTo('sales', '/liste'), true);
    manager.show('sales');
    assert.deepEqual(targets, ['https://space.example.test/liste']);

    const went = [];
    electron.made[0].webContents.loadURL = (url) => went.push(url);
    manager.goTo('sales', '/eintrag/42');
    assert.deepEqual(went, ['https://space.example.test/eintrag/42']);
    assert.equal(electron.made[0].options.webPreferences.partition, 'persist:space-sales', 'same session, the sign-in stays');
    manager.show('sales');
    assert.equal(targets.length, 1, 'opening it again does not reload');
});

test('a path that ends on the sign-in page is loaded once more after the sign-in', () => {
    const electron = fakeElectron();
    const manager = salesManager(electron);
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    manager.show('sales');
    const went = [];
    electron.made[0].webContents.loadURL = (url) => went.push(url);
    const arrive = (url) => manager._navigated('sales', url);

    manager.goTo('sales', '/liste#nr-12');
    arrive('https://space.example.test/anmelden');          // the sign-in ran out
    arrive('https://space.example.test/anmelden');          // a wrong password: still there
    assert.equal(went.length, 1);
    arrive('https://space.example.test/');                  // signed in, the page went to its start
    assert.deepEqual(went, ['https://space.example.test/liste#nr-12', 'https://space.example.test/liste#nr-12']);
    arrive('https://space.example.test/liste');
    arrive('https://space.example.test/anderswo');
    assert.equal(went.length, 2, 'only once');

    manager.goTo('sales', '/eintrag/7');
    arrive('https://space.example.test/eintrag/7');         // arrived directly: nothing is repeated
    arrive('https://space.example.test/');
    assert.equal(went.length, 3);
});

test('a space that showed a status card is checked again when it is opened next', () => {
    const electron = fakeElectron();
    const loaded = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env: {},
    });
    manager._load = (id) => { loaded.push(id); manager.views.get(id).result = { ok: false }; };

    manager.show('learning');
    manager.show('learning');

    assert.deepEqual(loaded, ['learning', 'learning']);
});

test('the gate of an external space is its click target and carries what the scene reads', () => {
    const space = describeForRenderer({}).find((s) => s.id === 'marketing');
    const entry = sceneEntry(THREE, space);
    const gate = buildGate(THREE, space, null);
    entry.group = gate.group;
    gate.group.updateMatrixWorld(true);

    assert.equal(entry.external, true);
    assert.equal(entry.name, 'Marketing');
    assert.deepEqual(entry.position.toArray(), space.position);
    const from = new THREE.Vector3(space.position[0], space.position[1] + 1.7, space.position[2] + 12);
    const ray = new THREE.Raycaster(from, new THREE.Vector3(0, 0, -1));
    assert.equal(pickSpace(ray, { marketing: entry }, 'ideas'), 'marketing');
    assert.equal(pickSpace(ray, { marketing: entry }, 'marketing'), null);
});

test('tasks of Lernen and Event-Management now have a place to go', () => {
    assert.equal(appKeyForSpace('learning'), 'learning');
    assert.equal(appKeyForSpace('event-management'), 'events');
    const ids = EXTERNAL_SPACES.map((s) => s.id);
    for (const key of ['learning', 'events']) assert.ok(ids.includes(key), key);
});

test('main process, preload, scene and page are wired to the one manager', () => {
    const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');
    const main = read('main.js');

    assert.match(main, /externalSpaces = new ExternalSpaceManager\(mainWindow, \{ erlaubt: erlaubteBereiche, bearer: [^\n]+\}\)/);
    assert.match(main, /ipcMain\.handle\('get-external-spaces'/);
    assert.match(main, /ipcMain\.on\('show-external-space'/);
    // Every other overlay hides the external ones when it opens.
    assert.ok(main.split('if (externalSpaces) externalSpaces.hideAll();').length - 1 >= 9);
    const preload = read('preload.js');
    for (const name of ['getExternalSpaces', 'showExternalSpace', 'hideExternalSpaces']) assert.match(preload, new RegExp(name));
    const scene = read('renderer', 'multiverse.js');
    assert.match(scene, /this\.spaces\[targetSpace\]\?\.external/);
    assert.match(scene, /window\.vibemind\.hideExternalSpaces\(\)/);
    assert.ok(read('renderer', 'index.html').includes('src="external-spaces.js"'));
});

test('Marketing sends its key to its own address only; without the variable nothing is sent', async () => {
    const env = { MARKETING_UI_URL: 'https://marketing.example.test:8460/mockup/', MARKETING_UI_KEY: ' erfunden-456 ' };
    const marketing = resolveSpaces(env).find((s) => s.id === 'marketing');
    assert.equal(marketing.bearerEnv, 'MARKETING_UI_KEY');

    const auth = authFor(marketing, env);
    assert.equal(auth.header(), 'Bearer erfunden-456');
    assert.deepEqual(auth.urls, ['https://marketing.example.test:8460/*', 'wss://marketing.example.test:8460/*']);
    for (const other of ['https://sales.example.test/', 'https://marketing.example.test/', 'http://marketing.example.test:8460/']) {
        assert.ok(!auth.urls.some((pattern) => other.startsWith(pattern.slice(0, -1))), other);
    }
    assert.equal(authFor(marketing, { MARKETING_UI_URL: env.MARKETING_UI_URL }), null, 'no key in the environment');
    assert.equal(authFor(marketing, { ...env, MARKETING_UI_KEY: '   ' }), null, 'an empty key counts as none');
    for (const id of ['sales', 'learning', 'events']) {
        assert.equal(authFor(resolveSpaces({ ...env, SALES_UI_URL: 'https://sales.example.test/', LEARNING_UI_URL: 'https://l.example.test/', EVENT_UI_URL: 'https://e.example.test/' }).find((s) => s.id === id), env), null, id);
    }

    // the view gets the hook for its own address, and the check before loading sends the key
    // too (else it would see the 401 and show the status card); the page never sees the value
    const electron = fakeElectron();
    const checks = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env,
    });
    manager._load = (id) => { checks.push(manager._targets(manager.spaces.get(id))); manager.views.get(id).result = { ok: true }; };
    manager.show('marketing');
    assert.equal(electron.made[0].hooks.length, 1);
    assert.deepEqual(electron.made[0].hooks[0].filter.urls, auth.urls);
    assert.equal(checks[0][0].url, 'https://marketing.example.test:8460/mockup/');
    assert.equal(checks[0][0].headers.Authorization, 'Bearer erfunden-456');
    assert.doesNotMatch(JSON.stringify(describeForRenderer(env)), /erfunden-456|MARKETING_UI_KEY/);

    const bare = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env: { MARKETING_UI_URL: env.MARKETING_UI_URL },
    });
    const target = bare._targets(bare.spaces.get('marketing'))[0];
    assert.equal(target.headers, undefined, 'without the variable no header at all');
});

test('the key goes only with requests of the space\'s own page; a view with a key does not leave its origin', () => {
    const origins = ['https://marketing.example.test:8460'];
    const own = 'https://marketing.example.test:8460/mockup/';
    const page = (url) => ({ getURL: () => url });
    // the first load and a reload from the status card are the app's own
    assert.equal(fromOwnPage({ resourceType: 'mainFrame', webContents: page('') }, origins), true);
    assert.equal(fromOwnPage({ resourceType: 'mainFrame', webContents: page('data:text/html,karte') }, origins), true);
    // the space's own page: its navigations and its requests
    assert.equal(fromOwnPage({ resourceType: 'mainFrame', webContents: page(own) }, origins), true);
    assert.equal(fromOwnPage({ resourceType: 'xhr', webContents: page(own), frame: { url: own } }, origins), true);
    // a foreign page in the view, or a foreign iframe inside the space: no key
    assert.equal(fromOwnPage({ resourceType: 'xhr', webContents: page('https://fremd.example.test/') }, origins), false);
    assert.equal(fromOwnPage({ resourceType: 'mainFrame', webContents: page('https://fremd.example.test/') }, origins), false);
    assert.equal(fromOwnPage({ resourceType: 'xhr', webContents: page(own), frame: { url: 'https://fremd.example.test/w' } }, origins), false);
    assert.equal(fromOwnPage({ resourceType: 'xhr', webContents: page('') }, origins), false, 'a request without a page is not the space\'s');

    const env = { MARKETING_UI_URL: own, MARKETING_UI_KEY: 'erfunden-456' };
    const electron = fakeElectron();
    const opened = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: { openExternal: (url) => opened.push(url) }, logger: { log() {} }, env,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    manager.show('marketing');
    const view = electron.made[0];
    let sent;
    view.hooks[0].handler({ requestHeaders: { Accept: '*/*' }, resourceType: 'xhr', webContents: page('https://fremd.example.test/') }, (r) => { sent = r; });
    assert.deepEqual(sent.requestHeaders, { Accept: '*/*' }, 'a foreign page gets no key');
    view.hooks[0].handler({ requestHeaders: {}, resourceType: 'xhr', webContents: page(own), frame: { url: own } }, (r) => { sent = r; });
    assert.equal(sent.requestHeaders.Authorization, 'Bearer erfunden-456');

    const go = (url) => { let stopped = false; view.webContents.handlers['will-navigate']({ preventDefault: () => { stopped = true; } }, url); return stopped; };
    assert.equal(go('https://marketing.example.test:8460/kampagnen'), false, 'inside the space: stays');
    assert.equal(go('https://fremd.example.test/'), true, 'another origin: not in the view');
    assert.equal(go('javascript:alert(1)'), true);
    assert.deepEqual(opened, ['https://fremd.example.test/'], 'it opens in the browser instead');

    // a space without a key keeps its free navigation (sign-in pages of other hosts)
    const salesView = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env: { SALES_UI_URL: 'https://sales.example.test/' },
    });
    salesView._load = (id) => { salesView.views.get(id).result = { ok: true }; };
    salesView.show('sales');
    assert.equal(electron.made[1].webContents.handlers['will-navigate'], undefined);
});

// ---- the sign-in of the app (anmeldung-start.js) instead of the fixed key ----

const KEY_ENV = { MARKETING_UI_URL: 'https://marketing.example.test/mockup/', MARKETING_UI_KEY: 'erfunden-456' };
const marketingOf = (env) => resolveSpaces(env).find((s) => s.id === 'marketing');
const lines = () => { const list = []; return { list, log: (m) => list.push(String(m)) }; };

test('authFor: without a sign-in the key goes as before', () => {
    const marketing = marketingOf(KEY_ENV);
    for (const bearer of [null, undefined]) {
        const auth = authFor(marketing, KEY_ENV, bearer);
        assert.equal(auth.art, 'schluessel');
        assert.equal(typeof auth.header, 'function');
        assert.equal(auth.header(), 'Bearer erfunden-456');
        assert.equal(auth.header(), 'Bearer erfunden-456', 'the same value on every call');
        assert.deepEqual(auth.origins, ['https://marketing.example.test']);
    }
    // a space with a key but without the mark keeps sending its key, even with a sign-in
    const probe = { id: 'probe', label: 'Probe', bearerEnv: 'OPENFANG_API_KEY', url: 'http://127.0.0.1:4200/' };
    const auth = authFor(probe, { OPENFANG_API_KEY: 'geheim-123' }, () => 'a1');
    assert.equal(auth.art, 'schluessel');
    assert.equal(auth.header(), 'Bearer geheim-123');
});

test('authFor: with a sign-in the marketing space sends the sign-in, never the key', () => {
    const marketing = marketingOf(KEY_ENV);
    assert.equal(marketing.anmeldung, true, 'the marketing service takes the sign-in');
    const auth = authFor(marketing, KEY_ENV, () => 'a1');
    assert.equal(auth.art, 'anmeldung');
    assert.equal(auth.header(), 'Bearer a1');
    assert.deepEqual(auth.origins, ['https://marketing.example.test']);
    assert.deepEqual(auth.urls, ['https://marketing.example.test/*', 'wss://marketing.example.test/*']);
    assert.doesNotMatch(auth.header(), /erfunden-456/);

    const none = authFor(marketing, KEY_ENV, () => '');
    assert.equal(none.art, 'anmeldung');
    assert.equal(none.header(), '', 'no sign-in right now: nothing, and never the key instead');
    assert.equal(authFor(marketing, { MARKETING_UI_URL: KEY_ENV.MARKETING_UI_URL }, () => 'a1').header(), 'Bearer a1',
        'the sign-in does not need the key in the environment');
});

test('authFor: the header follows a renewed sign-in', () => {
    let current = 'a1';
    const auth = authFor(marketingOf(KEY_ENV), KEY_ENV, () => current);
    assert.equal(auth.header(), 'Bearer a1');
    current = 'a2';
    assert.equal(auth.header(), 'Bearer a2');
});

test('authFor: the sign-in does not travel over plain http to another machine', () => {
    const log = lines();
    const plain = marketingOf({ MARKETING_UI_URL: 'http://marketing.example.test/' });
    assert.equal(authFor(plain, { MARKETING_UI_KEY: 'erfunden-456' }, () => 'a1', log), null);
    assert.equal(log.list.length, 1, 'one line in the log');
    assert.match(log.list[0], /Marketing/);
    assert.doesNotMatch(log.list[0], /example\.test|:\/\/|a1|erfunden-456/, 'no address, no value');

    for (const address of ['https://marketing.example.test/', 'http://127.0.0.1:5510/', 'http://localhost:5510/', 'http://[::1]:5510/']) {
        const auth = authFor(marketingOf({ MARKETING_UI_URL: address }), {}, () => 'a1', log);
        assert.ok(auth, address);
        assert.equal(auth.header(), 'Bearer a1', address);
    }
    assert.equal(log.list.length, 1, 'nothing more is logged for the allowed ways');
});

test('authFor: a space without the mark keeps its own way', () => {
    const env = { ...KEY_ENV, SALES_UI_URL: 'https://sales.example.test/', LEARNING_UI_URL: 'https://l.example.test/', EVENT_UI_URL: 'https://e.example.test/' };
    for (const id of ['sales', 'learning', 'events']) {
        assert.equal(authFor(resolveSpaces(env).find((s) => s.id === id), env, () => 'a1'), null, id);
    }
});

function signInManager(bearer, env = KEY_ENV) {
    const electron = fakeElectron();
    const log = lines();
    const checks = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: log, env, bearer,
    });
    manager._load = (id) => { checks.push(manager._targets(manager.spaces.get(id))); manager.views.get(id).result = { ok: true }; };
    manager.show('marketing');
    return { electron, log, checks, manager, view: electron.made[0] };
}

test('the view asks for the header on every request', () => {
    let current = 'a1';
    const { view, log, checks, manager } = signInManager(() => current);
    const own = 'https://marketing.example.test/mockup/';
    const page = (url) => ({ getURL: () => url });
    const send = (details) => { let sent; view.hooks[0].handler(details, (r) => { sent = r; }); return sent.requestHeaders; };

    assert.equal(view.hooks.length, 1);
    assert.equal(checks[0][0].headers.Authorization, 'Bearer a1', 'the check before loading sends the sign-in too');
    assert.equal(send({ requestHeaders: {}, resourceType: 'xhr', webContents: page(own), frame: { url: own } }).Authorization, 'Bearer a1');
    current = 'a2';
    assert.equal(send({ requestHeaders: {}, resourceType: 'xhr', webContents: page(own), frame: { url: own } }).Authorization, 'Bearer a2');
    assert.equal(manager._targets(manager.spaces.get('marketing'))[0].headers.Authorization, 'Bearer a2');
    assert.deepEqual(send({ requestHeaders: { Accept: '*/*' }, resourceType: 'xhr', webContents: page('https://fremd.example.test/') }),
        { Accept: '*/*' }, 'a foreign page gets nothing');

    // the view stays on its own address, as with the key
    let stopped = false;
    view.webContents.handlers['will-navigate']({ preventDefault: () => { stopped = true; } }, 'https://fremd.example.test/');
    assert.equal(stopped, true);
    assert.ok(log.list.includes('[ExternalSpaces] Marketing: Anmeldung wird mitgegeben'), log.list.join('\n'));
    assert.doesNotMatch(log.list.join('\n'), /a1|a2|erfunden-456|MARKETING_UI_KEY|example\.test/);
});

test('no header is set while there is no valid sign-in', () => {
    const { view, checks } = signInManager(() => '');
    const own = 'https://marketing.example.test/mockup/';
    let sent;
    view.hooks[0].handler({ requestHeaders: { Accept: '*/*' }, resourceType: 'xhr', webContents: { getURL: () => own }, frame: { url: own } }, (r) => { sent = r; });
    assert.deepEqual(sent.requestHeaders, { Accept: '*/*' }, 'no Authorization, and not the key');
    view.hooks[0].handler({ requestHeaders: {}, resourceType: 'mainFrame', webContents: { getURL: () => '' } }, (r) => { sent = r; });
    assert.deepEqual(sent.requestHeaders, {});
    assert.equal(checks[0][0].headers, undefined, 'the check before loading sends nothing either');
});

test('the key path names its variable in the log, never the value', () => {
    const { log } = signInManager(undefined);
    assert.ok(log.list.includes('[ExternalSpaces] Marketing: Schluessel aus MARKETING_UI_KEY wird mitgegeben'), log.list.join('\n'));
    assert.doesNotMatch(log.list.join('\n'), /erfunden-456/);
});

// ---- Abrechnung: a service of its own, set up nowhere yet; it takes only the sign-in of the app ----

const abrechnungOf = (env) => resolveSpaces(env).find((s) => s.id === 'abrechnung');

test('Abrechnung is listed with its names, takes the sign-in, has no address and no key of its own', () => {
    const entry = EXTERNAL_SPACES.find((s) => s.id === 'abrechnung');
    assert.equal(entry.label, 'Abrechnung');
    assert.equal(entry.urlEnv, 'ABRECHNUNG_UI_URL');
    assert.equal('defaultUrl' in entry, false, 'the service runs nowhere yet: no address in the code');
    assert.equal(String(entry.expectTitle), String(/Abrechnung/i));
    assert.equal('bearerEnv' in entry, false, 'the service key stays on the service machine, never in the app');
    assert.equal(entry.anmeldung, true);
    assert.deepEqual(entry.agent, { name: 'Abrechnung', slug: 'abrechnung', role: 'Preise und Angebote' });
    assert.match(entry.hint, /noch nicht eingerichtet/, 'the card says the service is not set up yet');
    assert.match(entry.hint, /ß|ä|ö|ü/, 'German with real umlauts, as the other entries');

    assert.equal(abrechnungOf({}).url, '', 'without ABRECHNUNG_UI_URL there is no address');
    assert.equal(describeForRenderer({}).find((s) => s.id === 'abrechnung').configured, false);
    assert.equal(abrechnungOf({ ABRECHNUNG_UI_URL: ' https://abrechnung.example.test/ ' }).url, 'https://abrechnung.example.test/');
    assert.equal(abrechnungOf({ ABRECHNUNG_UI_URL: 'javascript:alert(1)' }).url, '', 'only http and https count');

    const env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', ABRECHNUNG_UI_KEY: 'erfunden-789' };
    const text = JSON.stringify(describeForRenderer(env));
    assert.doesNotMatch(text, /example\.test|erfunden-789|ABRECHNUNG_UI_KEY|ABRECHNUNG_UI_URL/, 'the renderer learns neither address nor key');
    assert.equal(describeForRenderer(env).find((s) => s.id === 'abrechnung').configured, true);
});

test('Abrechnung: only the sign-in goes, only over https or to this machine; never a key from the environment', () => {
    const env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', ABRECHNUNG_UI_KEY: 'erfunden-789' };
    const abrechnung = abrechnungOf(env);

    assert.equal(authFor(abrechnung, env, null), null, 'sign-in off: nothing goes, even with ABRECHNUNG_UI_KEY set');

    const signIn = authFor(abrechnung, env, () => 'a1');
    assert.equal(signIn.art, 'anmeldung');
    assert.equal(signIn.header(), 'Bearer a1');
    assert.deepEqual(signIn.urls, ['https://abrechnung.example.test/*', 'wss://abrechnung.example.test/*']);
    assert.equal(authFor(abrechnung, env, () => '').header(), '', 'no sign-in right now: nothing, and never the key instead');

    const log = lines();
    assert.equal(authFor(abrechnungOf({ ABRECHNUNG_UI_URL: 'http://abrechnung.example.test/' }), env, () => 'a1', log), null,
        'plain http to another machine: nothing');
    assert.equal(log.list.length, 1);
    assert.match(log.list[0], /Abrechnung/);
    assert.doesNotMatch(log.list[0], /example\.test|a1|erfunden-789/);
    for (const address of ['http://127.0.0.1:8176/', 'http://localhost:8176/', 'http://[::1]:8176/']) {
        assert.equal(authFor(abrechnungOf({ ABRECHNUNG_UI_URL: address }), {}, () => 'a1').header(), 'Bearer a1', address);
    }
    assert.equal(authFor(abrechnungOf({}), env, () => 'a1'), null, 'without an address nothing is sent anywhere');
});

test('Abrechnung shows only when the access service names the area "abrechnung"', () => {
    const env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/' };
    assert.deepEqual(describeForRenderer(env, ['ideas', 'marketing']).map((s) => s.id), ['marketing'], 'not named: no tab');
    assert.deepEqual(describeForRenderer(env, ['abrechnung']).map((s) => s.id), ['abrechnung']);
    assert.ok(describeForRenderer(env, null).some((s) => s.id === 'abrechnung'), 'sign-in off: shown as before');

    const electron = fakeElectron();
    const erlaubt = { liste: ['marketing'] };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env, erlaubt: () => erlaubt.liste, bearer: () => 'a1',
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.has('abrechnung'), false);
    assert.equal(manager.show('abrechnung'), false);
    assert.equal(electron.made.length, 0, 'no view is even made');
    erlaubt.liste = ['abrechnung'];
    assert.equal(manager.show('abrechnung'), true);
    assert.equal(electron.made[0].options.webPreferences.partition, 'persist:space-abrechnung');
    assert.equal(electron.made[0].hooks.length, 1, 'the view gets the sign-in hook, as Marketing');
});

test('Abrechnung with the sign-in off: the view sends no header at all, even with ABRECHNUNG_UI_KEY set', () => {
    const env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', ABRECHNUNG_UI_KEY: 'erfunden-789' };
    const electron = fakeElectron();
    const log = lines();
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: log, env,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.show('abrechnung'), true);
    assert.equal(electron.made[0].hooks.length, 0, 'no header hook: neither a sign-in nor a key');
    assert.doesNotMatch(log.list.join(' '), /Abrechnung: .*mitgegeben|erfunden-789/);
});

test('Abrechnung without an address shows the status card that says the service is not set up yet', async () => {
    const electron = fakeElectron();
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env: {},
        overlayDeps: { logger: { warn() {}, log() {} } },
    });
    let loading;
    const original = manager._load.bind(manager);
    manager._load = (id) => { loading = original(id); return loading; };
    const shown = [];
    const view = () => electron.made[electron.made.length - 1];
    manager.show('abrechnung');
    view().webContents.loadURL = async (url) => { shown.push(url); };
    await loading;
    await manager._load('abrechnung');
    assert.deepEqual(manager._targets(manager.spaces.get('abrechnung')), [], 'nothing to check, nothing to send');
    const card = decodeURIComponent(shown[shown.length - 1].slice('data:text/html;charset=utf-8,'.length));
    assert.match(card, /data-status-todo="1">[^<]*noch nicht eingerichtet/);
    assert.equal(manager.views.get('abrechnung').result.ok, false);
});

// ---- Verwaltung: the admin page of the access service, for operators and admins of the organisation ----

const verwaltungOf = (env) => resolveSpaces(env).find((s) => s.id === 'verwaltung');

test('Verwaltung is listed with its names, takes only the sign-in, has no key and no address of its own', () => {
    const entry = EXTERNAL_SPACES.find((s) => s.id === 'verwaltung');
    assert.equal(entry.label, 'Verwaltung');
    assert.equal(entry.icon, '\u{1F511}');
    assert.equal(entry.color, 0x90a4ae);
    assert.equal(entry.urlEnv, 'VIBEMIND_ZUGANG_URL');
    assert.equal(entry.urlPfad, '/verwaltung?app=1');
    assert.equal('defaultUrl' in entry, false);
    assert.equal(String(entry.expectTitle), String(/verwalten/i));
    assert.equal('bearerEnv' in entry, false, 'no key: the page goes only with the sign-in of the app');
    assert.equal(entry.anmeldung, true);
    assert.equal(entry.hint, 'Die Seite kommt vom Zugangsdienst. Ist er nicht erreichbar, den Reiter später erneut öffnen.');
    assert.deepEqual(entry.agent, { name: 'Verwaltung', slug: 'verwaltung', role: 'Organisationen, Mitglieder, Schlüssel' });
    assert.equal(EXTERNAL_SPACES.findIndex((s) => s.id === 'verwaltung'), EXTERNAL_SPACES.findIndex((s) => s.id === 'abrechnung') + 1, 'after Abrechnung');
});

test('Verwaltung: the page sits on the origin of the access service, as the sign-in takes it', () => {
    // The sign-in (zugang-einstellungen.js adresseVon) uses only the origin of VIBEMIND_ZUGANG_URL, and the
    // page loads /web/... and /v1/... from there. A path in the variable must not move the tab elsewhere.
    const v = verwaltungOf;
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'https://h.example.invalid:8173' }).url, 'https://h.example.invalid:8173/verwaltung?app=1');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'https://h.example.invalid/zugang/' }).url, 'https://h.example.invalid/verwaltung?app=1');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'https://h.example.invalid/zugang?x=1#y' }).url, 'https://h.example.invalid/verwaltung?app=1');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: ' http://127.0.0.1:8173/ ' }).url, 'http://127.0.0.1:8173/verwaltung?app=1');
    assert.equal(v({}).url, '');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'javascript:alert(1)' }).url, '', 'only http and https count');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'kein ziel' }).url, '', 'an invalid address gives none');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'http://h.example.invalid:8173' }).url, '', 'plain http only to this machine, as for the sign-in');
    assert.equal(v({ VIBEMIND_ZUGANG_URL: 'https://wer:pw@h.example.invalid' }).url, '', 'no user in the address, as for the sign-in');
    const { adresseVon } = require('./zugang-einstellungen');
    for (const base of ['https://h.example.invalid/zugang/', 'http://127.0.0.1:8173/a/b']) {
        assert.equal(new URL(v({ VIBEMIND_ZUGANG_URL: base }).url).origin, adresseVon(base).origin, 'the same origin the sign-in goes to');
    }
    assert.equal(resolveSpaces({ VIBEMIND_ZUGANG_URL: 'https://h.example.invalid:8173' }).find((s) => s.id === 'sales').url, '',
        'a space without urlPfad is not touched');
});

test('Verwaltung: the sign-in goes along, with the sign-in off nothing goes', () => {
    const env = { VIBEMIND_ZUGANG_URL: 'https://h.example.invalid:8173' };
    const auth = authFor(verwaltungOf(env), {}, () => 'a1', { log() {} });
    assert.equal(auth.art, 'anmeldung');
    assert.equal(auth.header(), 'Bearer a1');
    assert.deepEqual(auth.urls, ['https://h.example.invalid:8173/*', 'wss://h.example.invalid:8173/*']);
    assert.equal(authFor(verwaltungOf(env), {}, null), null); // Anmeldung aus: nichts
    assert.equal(authFor(verwaltungOf({}), {}, () => 'a1'), null, 'without an address nothing is sent anywhere');
});

test('Verwaltung is named to the page only when the list the app goes by holds it', () => {
    const env = { VIBEMIND_ZUGANG_URL: 'https://h.example.invalid:8173' };
    assert.equal(describeForRenderer(env).some((s) => s.id === 'verwaltung'), false, 'sign-in off: no tab');
    assert.equal(describeForRenderer(env, ['ideas', 'sales']).some((s) => s.id === 'verwaltung'), false);
    const named = describeForRenderer(env, ['verwaltung']);
    assert.deepEqual(named.map((s) => s.id), ['verwaltung']);
    assert.equal(named[0].configured, true);
    assert.doesNotMatch(JSON.stringify(named), /example\.invalid|VIBEMIND_ZUGANG_URL|urlPfad/, 'the renderer learns no address');
});

// ---- Marken: the active brand goes only to brand-aware spaces; Verwaltung follows it (Welle 0) ----

test('authFor schickt die Marke nur markenfaehigen Spaces', () => {
    const env = { MARKETING_UI_URL: 'https://marketing.example.test/mockup/' };
    const marketing = marketingOf(env);
    const ideas = { id: 'ideas', label: 'Ideas', url: 'https://ideas.example.test/', anmeldung: true };
    let slug = 'vibemind';
    const marke = () => slug;

    const vonSelbst = authFor(marketing, env, () => 'a1', { log() {} }, { marke });
    assert.equal(typeof vonSelbst.kopfOrganisation, 'function', 'Marketing is brand-aware (MARKENFAEHIG, Welle 1b): it gets the brand');
    assert.equal(vonSelbst.kopfOrganisation(), 'vibemind');
    assert.equal(authFor(marketing, env, () => 'a1', { log() {} }, { marke, markenfaehig: ['abrechnung'] }).kopfOrganisation, undefined,
        'a list without Marketing: no brand');
    assert.equal(authFor(marketing, env, () => 'a1').kopfOrganisation, undefined, 'without the parameter: as before');

    const liste = ['marketing'];
    const auth = authFor(marketing, env, () => 'a1', { log() {} }, { marke, markenfaehig: liste });
    assert.equal(typeof auth.kopfOrganisation, 'function');
    assert.equal(auth.kopfOrganisation(), 'vibemind');
    slug = 'markeb';
    assert.equal(auth.kopfOrganisation(), 'markeb', 'read anew on every call');
    assert.equal(auth.header(), 'Bearer a1');

    assert.equal(authFor(ideas, {}, () => 'a1', { log() {} }, { marke, markenfaehig: liste }).kopfOrganisation, undefined, 'not listed: never');
    assert.equal(authFor(marketing, env, null, { log() {} }, { marke, markenfaehig: liste }), null, 'sign-in off: nothing at all');
    const mitSchluessel = authFor(marketingOf({ ...env, MARKETING_UI_KEY: 'erfunden-456' }), { MARKETING_UI_KEY: 'erfunden-456' }, null, { log() {} }, { marke, markenfaehig: liste });
    assert.equal(mitSchluessel.art, 'schluessel');
    assert.equal(mitSchluessel.kopfOrganisation, undefined, 'the key way never carries the brand');
    assert.equal(authFor(marketing, env, () => 'a1', { log() {} }, { markenfaehig: liste }).kopfOrganisation, undefined, 'no brand given: none');
});

function markenManager({ liste, slug, erlaubt = null }) {
    const electron = fakeElectron();
    const env = { MARKETING_UI_URL: 'https://marketing.example.test/mockup/', SALES_UI_URL: 'https://sales.example.test/', VIBEMIND_ZUGANG_URL: 'https://h.example.invalid:8173' };
    const state = { slug, loads: [] };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env,
        bearer: () => 'a1', marke: () => state.slug, erlaubt: () => erlaubt, ...(liste ? { markenfaehig: liste } : {}),
    });
    manager._load = (id) => { state.loads.push([id, manager._targets(manager.spaces.get(id))[0]]); manager.views.get(id).result = { ok: true }; };
    return { electron, manager, state };
}

test('the view sends X-VibeMind-Organisation only for a brand-aware space, and only with a brand', () => {
    const own = 'https://marketing.example.test/mockup/';
    const send = (view, details) => { let sent; view.hooks[0].handler(details, (r) => { sent = r; }); return sent.requestHeaders; };
    const vonDort = { resourceType: 'xhr', webContents: { getURL: () => own }, frame: { url: own } };

    const { electron, manager, state } = markenManager({ liste: ['marketing'], slug: 'vibemind' });
    manager.show('marketing');
    const view = electron.made[0];
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: {} }), { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'vibemind' });
    assert.equal(state.loads[0][1].headers['X-VibeMind-Organisation'], 'vibemind', 'the check before loading sends it too');
    state.slug = 'markeb';
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { 'x-vibemind-organisation': 'vibemind' } }),
        { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' }, 'the page cannot pick another brand');
    state.slug = '';
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: {} }), { Authorization: 'Bearer a1' }, 'no brand: no header');
    state.slug = 'markeb';
    assert.deepEqual(send(view, { requestHeaders: { Accept: '*/*' }, resourceType: 'xhr', webContents: { getURL: () => 'https://fremd.example.test/' } }),
        { Accept: '*/*' }, 'a foreign page gets neither');

    // a list without Marketing: the sign-in and no brand
    const leer = markenManager({ liste: ['abrechnung'], slug: 'vibemind' });
    leer.manager.show('marketing');
    assert.deepEqual(send(leer.electron.made[0], { ...vonDort, requestHeaders: {} }), { Authorization: 'Bearer a1' });
    assert.equal(leer.state.loads[0][1].headers['X-VibeMind-Organisation'], undefined);
});

test('Marketing folgt der Marke (MARKENFAEHIG): Kopf auch ohne Anmeldewert, nie für eine fremde Seite, Seitenkopf ersetzt, Vorabprüfung mit Kopf', () => {
    const own = 'https://marketing.example.test/mockup/';
    const send = (view, details) => { let sent; view.hooks[0].handler(details, (r) => { sent = r; }); return sent.requestHeaders; };
    const vonDort = { resourceType: 'xhr', webContents: { getURL: () => own }, frame: { url: own } };

    // the list of the app itself, no list handed in
    const { electron, manager, state } = markenManager({ slug: 'vibemind' });
    manager.show('marketing');
    const view = electron.made[0];
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: {} }), { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'vibemind' });
    assert.equal(state.loads[0][1].headers['X-VibeMind-Organisation'], 'vibemind', 'the check before loading sends it');
    state.slug = 'markeb';
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { 'x-vibemind-organisation': 'vibemind', Accept: '*/*' } }),
        { Accept: '*/*', Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' }, 'a header of the page is replaced');
    assert.deepEqual(send(view, { requestHeaders: { Accept: '*/*', 'X-VibeMind-Organisation': 'markec' }, resourceType: 'xhr', webContents: { getURL: () => 'https://fremd.example.test/' } }),
        { Accept: '*/*' }, 'a foreign page gets none, and its own goes');

    // a brand switch loads the open Marketing view afresh, with the new brand in the check
    assert.deepEqual(manager.neuLadenMarkenfaehig(), ['marketing']);
    assert.equal(state.loads.at(-1)[1].headers['X-VibeMind-Organisation'], 'markeb');

    // no sign-in value right now: the brand still goes, in the view and in the check
    const ohne = markenManager({ slug: 'markeb' });
    ohne.manager._bearer = () => '';
    ohne.manager.show('marketing');
    assert.deepEqual(send(ohne.electron.made[0], { ...vonDort, requestHeaders: { Accept: '*/*' } }), { Accept: '*/*', 'X-VibeMind-Organisation': 'markeb' });
    assert.deepEqual(ohne.state.loads[0][1].headers, { 'X-VibeMind-Organisation': 'markeb' });
});

test('a space with the sign-in never passes on an X-VibeMind-Organisation of its page', () => {
    const own = 'https://marketing.example.test/mockup/';
    const send = (view, details) => { let sent; view.hooks[0].handler(details, (r) => { sent = r; }); return sent.requestHeaders; };
    const vonDort = { resourceType: 'xhr', webContents: { getURL: () => own }, frame: { url: own } };
    const seiteSchickt = { 'X-VIBEMIND-ORGANISATION': 'markeb', 'x-vibemind-organisation': 'markec', Accept: '*/*' };

    // Marketing not in the list, so the app sets none, and the page's goes too
    const leer = markenManager({ liste: ['abrechnung'], slug: 'vibemind' });
    leer.manager.show('marketing');
    assert.deepEqual(send(leer.electron.made[0], { ...vonDort, requestHeaders: { ...seiteSchickt } }), { Accept: '*/*', Authorization: 'Bearer a1' });

    // brand-aware without a brand: absent
    const { electron, manager, state } = markenManager({ liste: ['marketing'], slug: '' });
    manager.show('marketing');
    const view = electron.made[0];
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { ...seiteSchickt } }), { Accept: '*/*', Authorization: 'Bearer a1' });
    // with a brand: only the app's own
    state.slug = 'vibemind';
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { ...seiteSchickt } }), { Accept: '*/*', Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'vibemind' });
    // no sign-in right now: no Authorization, none of the page, but the app's brand
    const ohne = markenManager({ liste: ['marketing'], slug: 'vibemind' });
    ohne.manager._bearer = () => '';
    ohne.manager.show('marketing');
    assert.deepEqual(send(ohne.electron.made[0], { ...vonDort, requestHeaders: { ...seiteSchickt } }), { Accept: '*/*', 'X-VibeMind-Organisation': 'vibemind' });
    // a request of another page to the space's origin: not passed on either
    assert.deepEqual(send(view, { requestHeaders: { ...seiteSchickt }, resourceType: 'xhr', webContents: { getURL: () => 'https://fremd.example.test/' } }), { Accept: '*/*' });
});

test('without a sign-in value the brand still goes: an expired or unreachable sign-in never drops the brand', () => {
    const own = 'https://marketing.example.test/mockup/';
    const send = (view, details) => { let sent; view.hooks[0].handler(details, (r) => { sent = r; }); return sent.requestHeaders; };
    const vonDort = { resourceType: 'xhr', webContents: { getURL: () => own }, frame: { url: own } };

    const { electron, manager, state } = markenManager({ liste: ['marketing'], slug: 'markeb' });
    manager._bearer = () => '';
    manager.show('marketing');
    const view = electron.made[0];
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { Accept: '*/*' } }), { Accept: '*/*', 'X-VibeMind-Organisation': 'markeb' },
        'no Authorization, but the brand');
    assert.deepEqual(state.loads[0][1].headers, { 'X-VibeMind-Organisation': 'markeb' }, 'the check before loading sends the brand too');
    assert.deepEqual(send(view, { requestHeaders: { Accept: '*/*', 'X-VibeMind-Organisation': 'markec' }, resourceType: 'xhr', webContents: { getURL: () => 'https://fremd.example.test/' } }),
        { Accept: '*/*' }, 'a foreign page still gets nothing, and its own brand header goes');

    state.slug = '';
    assert.deepEqual(send(view, { ...vonDort, requestHeaders: { Accept: '*/*' } }), { Accept: '*/*' }, 'no brand: as before');
    const leer = markenManager({ liste: ['marketing'], slug: '' });
    leer.manager._bearer = () => '';
    leer.manager.show('marketing');
    assert.equal(leer.state.loads[0][1].headers, undefined, 'no sign-in and no brand: the check sends nothing');
});

test('Verwaltung folgt der Marke', () => {
    const { electron, manager, state } = markenManager({ slug: 'vibemind', erlaubt: ['verwaltung', 'sales', 'marketing'] });
    manager.show('verwaltung');
    assert.equal(state.loads[0][1].url, 'https://h.example.invalid:8173/verwaltung?app=1&org=vibemind', 'the tab shows the active brand from the first load');
    manager.show('sales');

    state.slug = 'markeb';
    const vorher = electron.made.length;
    manager.neuLadenMarkenfaehig();
    assert.equal(electron.made.length, vorher, 'no view is opened');
    assert.deepEqual(state.loads.slice(2).map(([id]) => id), ['verwaltung'], 'Sales is not brand-aware: not reloaded');
    assert.equal(state.loads[2][1].url, 'https://h.example.invalid:8173/verwaltung?app=1&org=markeb');
    assert.equal(state.loads[2][1].headers.Authorization, 'Bearer a1', 'the check still carries the sign-in');
    assert.equal(state.loads[2][1].headers['X-VibeMind-Organisation'], undefined, 'Verwaltung goes by org=, not by the header');

    state.slug = '';
    manager.show('verwaltung');
    assert.equal(manager.home('verwaltung'), true);
    assert.equal(state.loads.at(-1)[1].url, 'https://h.example.invalid:8173/verwaltung?app=1', 'no brand: the plain address');
});

test('neuLadenMarkenfaehig reloads only open, allowed, brand-aware views', () => {
    const erlaubt = ['marketing', 'sales'];
    const { electron, manager, state } = markenManager({ liste: ['marketing', 'sales'], slug: 'vibemind', erlaubt });
    assert.deepEqual(manager.neuLadenMarkenfaehig(), [], 'nothing open: nothing loaded');
    assert.equal(electron.made.length, 0);

    manager.show('marketing');
    manager.show('sales');
    erlaubt.splice(erlaubt.indexOf('sales'), 1);
    state.slug = 'markeb';
    assert.deepEqual(manager.neuLadenMarkenfaehig(), ['marketing'], 'a space taken away is not loaded again');
    assert.deepEqual(state.loads.map(([id]) => id), ['marketing', 'sales', 'marketing']);
    assert.equal(state.loads.at(-1)[1].headers['X-VibeMind-Organisation'], 'markeb');
});

test('authFor: Abrechnung, Portfolio and the Coding page get the active brand once one is active (MARKENFAEHIG)', () => {
    const env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', PORTFOLIO_UI_URL: 'https://portfolio.example.test/' };
    const spaces = resolveSpaces(env);
    let slug = '';
    const marke = () => slug;
    const coding = { id: 'projects', label: 'Project Space', url: 'http://127.0.0.1:8163/', anmeldung: true };
    const auths = [...['abrechnung', 'portfolio'].map((id) => spaces.find((s) => s.id === id)), coding]
        .map((space) => authFor(space, env, () => 'a1', { log() {} }, { marke }));
    for (const auth of auths) {
        assert.equal(typeof auth.kopfOrganisation, 'function');
        assert.equal(auth.kopfOrganisation(), '', 'no brand active yet: no header');
    }
    slug = 'markeb';
    assert.deepEqual(auths.map((auth) => auth.kopfOrganisation()), ['markeb', 'markeb', 'markeb']);
    assert.equal(authFor(spaces.find((s) => s.id === 'abrechnung'), env, null, { log() {} }, { marke }), null, 'sign-in off: nothing at all');
});

// ---- Sales: the sign-in of the app and the active brand, only with SALES_ANMELDUNG=an ----

const SALES_ENV = { SALES_UI_URL: 'https://sales.example.test/', SALES_ANMELDUNG: 'an' };
const salesOf = (env) => resolveSpaces(env).find((s) => s.id === 'sales');

function salesAnmeldungManager({ env = SALES_ENV, bearer = () => 'a1', slug = 'markeb' } = {}) {
    const electron = fakeElectron();
    const log = lines();
    const state = { slug, loads: [] };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: log, env, bearer, marke: () => state.slug,
    });
    manager._load = (id) => { state.loads.push([id, manager._targets(manager.spaces.get(id))[0]]); manager.views.get(id).result = { ok: true }; };
    return { electron, log, manager, state };
}

test('Sales ohne Schalter: keine Anmeldung, keine Marke, kein Hinweis, die Ansicht bleibt frei', () => {
    for (const wert of [undefined, '', 'aus', 'ja', '1']) {
        const env = { ...SALES_ENV, SALES_ANMELDUNG: wert };
        assert.equal(salesOf(env).anmeldung, undefined, String(wert));
        assert.equal(authFor(salesOf(env), env, () => 'a1', { log() {} }, { marke: () => 'markeb' }), null, String(wert));
        const { electron, log, manager, state } = salesAnmeldungManager({ env });
        manager.show('sales');
        assert.equal(electron.made[0].hooks.length, 0, 'no header hook');
        assert.equal(electron.made[0].webContents.handlers['will-navigate'], undefined, 'no rule to stay on the origin');
        assert.equal(electron.made[0].webContents.handlers['will-redirect'], undefined);
        assert.deepEqual(state.loads, [['sales', { kind: 'url', url: 'https://sales.example.test/', expectTitle: undefined }]]);
        assert.deepEqual(manager.neuLadenMarkenfaehig(), [], 'a brand switch does not touch it');
        assert.doesNotMatch(log.list.join(' '), /mitgegeben/);
    }
});

test('Sales mit Schalter: Anmeldung und Marke an den eigenen Ursprung, je Anfrage frisch, auch in der Vorpruefung', () => {
    let wert = 'a1';
    const { electron, log, manager, state } = salesAnmeldungManager({ env: { ...SALES_ENV, SALES_ANMELDUNG: ' AN ' }, bearer: () => wert });
    const own = 'https://sales.example.test/kontakte';
    manager.show('sales');
    const view = electron.made[0];
    const send = (details) => { let sent; view.hooks[0].handler({ resourceType: 'xhr', requestHeaders: {}, ...details }, (r) => { sent = r; }); return sent.requestHeaders; };
    const vonDort = { webContents: { getURL: () => own }, frame: { url: own } };

    assert.deepEqual(state.loads[0][1].headers, { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' }, 'the check before loading carries both');
    assert.equal(state.loads[0][1].hinweisErlaubt, true);
    assert.equal(view.hooks.length, 1);
    assert.ok(view.hooks[0].filter.urls.every((url) => /^(https|wss):\/\/sales\.example\.test\//.test(url)), 'only the own origin is hooked');
    assert.deepEqual(send(vonDort), { Authorization: 'Bearer a1', 'X-VibeMind-Organisation': 'markeb' });
    wert = 'a2';
    state.slug = 'markec';
    assert.deepEqual(send(vonDort), { Authorization: 'Bearer a2', 'X-VibeMind-Organisation': 'markec' }, 'read anew on every request');
    assert.deepEqual(send({ webContents: { getURL: () => 'https://fremd.example.test/' } }), {}, 'a foreign page gets nothing');

    let stopped = false;
    view.webContents.handlers['will-navigate']({ preventDefault: () => { stopped = true; } }, 'https://fremd.example.test/');
    assert.equal(stopped, true, 'a view with the sign-in stays on its origin');
    assert.doesNotMatch(log.list.join(' '), /a1|a2|example\.test/);
});

test('Sales mit Schalter: nicht ueber http an einen anderen Rechner, und nichts bei ausgeschalteter Anmeldung', () => {
    const log = lines();
    const offen = { SALES_UI_URL: 'http://sales.example.test/', SALES_ANMELDUNG: 'an' };
    assert.equal(authFor(salesOf(offen), offen, () => 'a1', log, { marke: () => 'markeb' }), null);
    assert.equal(log.list.length, 1, 'one line in the log');
    assert.match(log.list[0], /Sales/);
    assert.doesNotMatch(log.list[0], /example\.test|:\/\/|a1|markeb/, 'no address, no value');

    const { electron, manager, state } = salesAnmeldungManager({ bearer: null });
    manager.show('sales');
    assert.equal(electron.made[0].hooks.length, 0, 'sign-in of the app off: no hook');
    assert.equal(state.loads[0][1].headers, undefined, 'and the check sends nothing');
});

test('neuLadenMarkenfaehig laedt Sales nur mit Schalter; eine eigene Liste bleibt', () => {
    const { manager, state } = salesAnmeldungManager();
    manager.show('sales');
    state.slug = 'markec';
    assert.deepEqual(manager.neuLadenMarkenfaehig(), ['sales']);
    assert.equal(state.loads.at(-1)[1].headers['X-VibeMind-Organisation'], 'markec');

    const eigene = authFor(salesOf(SALES_ENV), SALES_ENV, () => 'a1', { log() {} }, { marke: () => 'markeb', markenfaehig: ['marketing'] });
    assert.equal(eigene.kopfOrganisation, undefined, 'a list handed in without Sales: no brand');
});

const fakeSitzung = () => {
    const s = { gesetzt: [], webRequest: { onBeforeSendHeaders: (filter, handler) => s.gesetzt.push({ filter, handler }) } };
    return s;
};

test('Sales: eine zweite Ansicht bekommt Anmeldung und Marke, bevor es den Reiter gibt', () => {
    let wert = 'a1';
    const { electron, manager, state } = salesAnmeldungManager({ bearer: () => wert });
    const zugang = manager.zweiteAnsicht('sales');
    assert.equal(electron.made.length, 0, 'the tab is not made for it');
    assert.equal(zugang.url, 'https://sales.example.test/');
    assert.deepEqual(zugang.origins, ['https://sales.example.test']);

    const sitzung = fakeSitzung();
    zugang.koepfe(sitzung);
    manager.show('sales');
    assert.equal(electron.made[0].options.webPreferences.partition, zugang.partition, 'one session for both');
    const vomReiter = electron.made[0].hooks[0];
    assert.equal(electron.made[0].hooks.length, 1);
    assert.deepEqual(sitzung.gesetzt[0].filter, vomReiter.filter);

    const senden = (hook, details) => { let r; hook.handler({ requestHeaders: {}, ...details }, (x) => { r = x; }); return r.requestHeaders; };
    const eigene = { resourceType: 'xhr', webContents: { getURL: () => 'https://sales.example.test/kalender?rahmen=ohne' } };
    const erste = { resourceType: 'mainFrame', webContents: { getURL: () => '' } };
    const fremde = { resourceType: 'xhr', webContents: { getURL: () => 'https://fremd.example.test/' } };
    for (const [bearer, slug] of [['a1', 'markeb'], ['a2', 'markec']]) {
        wert = bearer;
        state.slug = slug;
        for (const details of [eigene, erste, fremde]) assert.deepEqual(senden(sitzung.gesetzt[0], details), senden(vomReiter, details));
        assert.deepEqual(senden(sitzung.gesetzt[0], erste), { Authorization: `Bearer ${bearer}`, 'X-VibeMind-Organisation': slug });
    }
});

test('Sales: ohne Recht, ohne Anmeldung der App oder ohne Marke gibt es keine zweite Ansicht', () => {
    const stand = (o) => salesAnmeldungManager(o).manager.zweiteAnsicht('sales');
    assert.deepEqual(stand({ slug: '' }), { stand: 'andere-marke' }, 'no brand: never the home brand by accident');
    assert.deepEqual(stand({ env: { ...SALES_ENV, SALES_ANMELDUNG: 'aus' } }), { stand: 'nicht-erreichbar' });
    assert.deepEqual(stand({ env: { ...SALES_ENV, SALES_UI_URL: '' } }), { stand: 'nicht-erreichbar' });
    assert.deepEqual(stand({ env: { ...SALES_ENV, SALES_UI_URL: 'http://sales.example.test/' } }), { stand: 'nicht-erreichbar' }, 'never unencrypted');
    assert.deepEqual(stand({ bearer: null }), { stand: 'nicht-erreichbar' });

    const { manager } = markenManager({ liste: ['sales'], slug: 'markeb', erlaubt: ['marketing'] });
    assert.deepEqual(manager.zweiteAnsicht('sales'), { stand: 'kein-zugang' });
    assert.deepEqual(manager.zweiteAnsicht('gibt-es-nicht'), { stand: 'kein-zugang' });
});

test('hinweisErlaubt gilt nur fuer einen Space mit eigenem Schalter, nicht fuer Marketing', () => {
    const { manager, state } = salesAnmeldungManager({ env: { ...SALES_ENV, MARKETING_UI_URL: 'https://marketing.example.test/mockup/' } });
    manager.show('marketing');
    assert.equal(state.loads[0][1].hinweisErlaubt, undefined);
});

/**
 * Sales with the real check before loading; `dienst.status` is what the service answers (not 200: with its notice).
 * `dienst.nach`: how long it takes, on `dienst.uhr`; with a mocked AbortSignal.timeout (uhrStattZeit) no real time passes.
 */
function salesMitDienst(status, { env = {}, bearer = () => 'a1' } = {}) {
    const electron = fakeElectron();
    const dienst = { status, nach: 0, uhr: 0 };
    const meldungen = [];
    const geladen = [];
    electron.window.webContents.send = (_kanal, nachricht) => meldungen.push(nachricht);
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, bearer, marke: () => 'markeb', now: () => dienst.uhr,
        env: { ...SALES_ENV, SALES_UI_PATHS: '/kontakte', ...env },
        overlayDeps: { logger: { warn() {}, log() {} }, fetchImpl: async (url, { signal }) => {
            dienst.uhr += Math.min(dienst.nach, signal.grenze || Infinity);
            if (signal.grenze <= dienst.nach) throw new DOMException('zu spaet', 'TimeoutError');
            return { ok: dienst.status === 200, status: dienst.status, url, headers: new Headers(dienst.status === 200 ? {} : { 'X-VibeMind-Hinweis': '1' }) };
        } },
    });
    let laden = null;
    const original = manager._load.bind(manager);
    manager._load = (id) => { manager.views.get(id).view.webContents.loadURL = async (url) => { geladen.push(url); }; laden = original(id); return laden; };
    const zeigen = async () => { manager.show('sales'); await laden; };
    return { manager, electron, dienst, meldungen, geladen, zeigen, ergebnis: () => manager.views.get('sales').result, handlers: () => electron.made[0].webContents.handlers };
}

/** The limit of the check becomes a plain number on the signal: salesMitDienst compares it with its own clock. */
const uhrStattZeit = (t) => t.mock.method(AbortSignal, 'timeout', (ms) => ({ grenze: ms }));

test('Sales: ein Hinweis des Dienstes bleibt auf dem Schirm und wird keine Karte', async () => {
    const { manager, meldungen, geladen, zeigen, handlers } = salesMitDienst(403);
    await zeigen();
    handlers()['did-navigate']({}, SALES_ENV.SALES_UI_URL, 403);
    handlers()['did-finish-load']();
    assert.deepEqual(geladen, [SALES_ENV.SALES_UI_URL], 'the page of the service, no card');
    assert.equal(manager.views.get('sales').broken, false);
    assert.equal(meldungen.find((m) => m.type === 'external_space_status').status, 'ready');
});

test('Sales: nach einem Hinweis fragt das erneute Oeffnen den Dienst wieder, eine gute Seite bleibt stehen', async () => {
    const { dienst, geladen, zeigen, ergebnis, handlers } = salesMitDienst(503);
    const start = SALES_ENV.SALES_UI_URL;
    await zeigen();
    handlers()['did-navigate']({}, start, 503);
    assert.equal(ergebnis().hinweis, true);
    await zeigen();
    assert.deepEqual(geladen, [start, start], 'still refused: asked again');
    assert.equal(ergebnis().hinweis, true);

    dienst.status = 200;
    await zeigen();
    assert.deepEqual(geladen, [start, start, start], 'the service is back: loaded again');
    assert.deepEqual(ergebnis(), { ok: true, target: start }, 'the marker is gone');
    await zeigen();
    assert.equal(geladen.length, 3, 'a good page is not loaded again');
});

test('Sales: kommt die Seite nach einem Hinweis von selbst wieder (Strg+R), bleibt sie beim erneuten Oeffnen stehen', async () => {
    const { geladen, zeigen, ergebnis, handlers } = salesMitDienst(503);
    await zeigen();
    handlers()['did-navigate']({}, SALES_ENV.SALES_UI_URL, 503);
    handlers()['did-navigate']({}, SALES_ENV.SALES_UI_URL, 200);
    assert.deepEqual(ergebnis(), { ok: true, target: SALES_ENV.SALES_UI_URL });
    await zeigen();
    assert.equal(geladen.length, 1);
});

test('Sales: ein Pfad waehrend eines Hinweises wird beim naechsten Oeffnen geladen, geprueft wie bei einer Karte', async () => {
    const { manager, dienst, geladen, zeigen } = salesMitDienst(503);
    await zeigen();
    dienst.status = 200;
    assert.equal(manager.goTo('sales', '/kontakte'), true);
    assert.equal(geladen.length, 1, 'not past the check');
    await zeigen();
    assert.deepEqual(geladen, [SALES_ENV.SALES_UI_URL, 'https://sales.example.test/kontakte']);
});

test('Sales: ein Hinweis nach 3 s wird mit Schalter noch angenommen, sonst bleiben es 2 s', async (t) => {
    uhrStattZeit(t);
    const mit = salesMitDienst(503);
    mit.dienst.nach = 3000;
    await mit.zeigen();
    assert.equal(mit.ergebnis().hinweis, true);
    assert.deepEqual(mit.geladen, [SALES_ENV.SALES_UI_URL], 'the notice, no card');

    mit.dienst.nach = 15000;
    await mit.zeigen();
    assert.equal(mit.ergebnis().reason, 'keine Antwort in 15000 ms', 'the wait has an end');

    const alt = [
        ['switch off', { env: { SALES_ANMELDUNG: '' } }],
        ['sign-in of the app off', { bearer: null }],
        ['no sign-in over http to another machine', { env: { SALES_UI_URL: 'http://sales.example.test/' } }],
    ];
    for (const [fall, optionen] of alt) {
        const ohne = salesMitDienst(200, optionen);
        ohne.dienst.nach = 3000;
        await ohne.zeigen();
        assert.equal(ohne.ergebnis().reason, 'keine Antwort in 2000 ms', fall);
    }
});

test('Sales: die laengere Pruefung verkuerzt das Ankommen nicht; ohne Schalter zaehlt es ab dem Start', async (t) => {
    uhrStattZeit(t);
    const start = SALES_ENV.SALES_UI_URL;
    const s = salesMitDienst(200);
    s.dienst.nach = 8000;
    await s.zeigen();
    let hier = `${start}kalender`;
    s.electron.made[0].webContents.getURL = () => hier;
    const leiste = () => s.meldungen.filter((m) => m.type === 'external_space_nav').at(-1).verlassen;
    s.dienst.uhr += 7000;       // the page itself is as slow as its check
    s.handlers()['did-navigate']({}, hier, 200);
    assert.equal(leiste(), false, 'sent on to its start page by the service: no bar');
    s.dienst.uhr += 5001;
    hier = `${start}kontakte`;
    s.handlers()['did-navigate']({}, hier, 200);
    assert.equal(leiste(), true, 'a page the person opened later');

    const ohne = salesMitDienst(200, { env: { SALES_ANMELDUNG: '' } });
    await ohne.zeigen();
    ohne.electron.made[0].webContents.getURL = () => `${start}kalender`;
    ohne.dienst.uhr += 5001;
    ohne.handlers()['did-navigate']({}, `${start}kalender`, 200);
    assert.equal(ohne.meldungen.filter((m) => m.type === 'external_space_nav').at(-1).verlassen, true, 'as before');
});

test('Sales: ein Dokument kurz nach dem Laden zaehlt nicht als Ankommen, Zurueck fuehrt zur Seite', async (t) => {
    uhrStattZeit(t);
    const start = SALES_ENV.SALES_UI_URL;
    const s = salesMitDienst(200);
    await s.zeigen();
    const view = s.electron.made[0];
    const verlauf = [start];
    let stelle = 0;
    Object.assign(view.webContents, { getURL: () => verlauf[stelle], getActiveIndex: () => stelle, canGoBack: () => stelle > 0, goToIndex: (i) => { stelle = i; } });
    s.handlers()['did-navigate']({}, start, 200);
    const leiste = () => { const { verlassen, zurueck } = s.meldungen.filter((m) => m.type === 'external_space_nav').at(-1); return { verlassen, zurueck }; };
    assert.deepEqual(leiste(), { verlassen: false, zurueck: false });

    s.dienst.uhr += 2000;
    const pdf = `${start}medien/datei/a.pdf`;
    view.windowOpen({ url: pdf, referrer: { url: '' } });
    assert.equal(s.geladen.at(-1), pdf);
    verlauf.push(pdf);
    stelle = 1;
    s.handlers()['did-navigate']({}, pdf, 200);
    assert.deepEqual(leiste(), { verlassen: true, zurueck: true });
    assert.equal(s.manager.back('sales'), true);
    assert.equal(view.webContents.getURL(), start);
});

test('eine alte Pruefung, die spaet scheitert, ersetzt die Seite eines neueren Ladens nicht', async () => {
    for (const SALES_ANMELDUNG of ['an', '']) {
        const electron = fakeElectron();
        const pruefungen = [];
        const geladen = [];
        const manager = new ExternalSpaceManager(electron.window, {
            BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, bearer: () => 'a1', marke: () => 'markeb',
            env: { ...SALES_ENV, SALES_ANMELDUNG },
            overlayDeps: { logger: { warn() {}, log() {} }, fetchImpl: () => new Promise((resolve, reject) => { pruefungen.push({ resolve, reject }); }) },
        });
        const laeufe = [];
        const original = manager._load.bind(manager);
        manager._load = (id) => { manager.views.get(id).view.webContents.loadURL = async (url) => { geladen.push(url); }; laeufe.push(original(id)); };
        manager.show('sales');
        manager.home('sales');
        pruefungen[1].resolve({ ok: true, status: 200, url: SALES_ENV.SALES_UI_URL, headers: new Headers() });
        await laeufe[1];
        pruefungen[0].reject(new DOMException('zu spaet', 'TimeoutError'));
        await laeufe[0];
        assert.deepEqual(geladen, [SALES_ENV.SALES_UI_URL], 'no status card over the page');
        assert.equal(manager.views.get('sales').result.ok, true);
    }
});

test('Sales: ein wartender Weg ueberschreibt nach einem Hinweis keinen neueren', async () => {
    const { manager, dienst, geladen, zeigen, ergebnis, handlers } = salesMitDienst(503, { env: { SALES_UI_PATHS: '/kontakte,/kalender' } });
    const start = SALES_ENV.SALES_UI_URL;
    await zeigen();
    manager.goTo('sales', '/kontakte');              // waits: a notice is on screen
    dienst.status = 200;
    handlers()['did-navigate']({}, start, 200);      // the page came back by itself (Ctrl+R)
    assert.deepEqual(ergebnis(), { ok: true, target: start });
    manager.goTo('sales', '/kalender');
    await zeigen();
    assert.deepEqual(geladen, [start, `${start}kalender`], 'the newer path stays on screen');
});

/** Opens a space and gives what its view does with a new window and a navigation. */
function salesFenster({ env = SALES_ENV, bearer, id = 'sales' } = {}) {
    const { electron, manager } = salesAnmeldungManager({ env, ...(bearer === undefined ? {} : { bearer }) });
    const geoeffnet = [];
    const geladen = [];
    manager.shell = { openExternal: async (url) => { geoeffnet.push(url); if (url.startsWith('mailto:')) throw new Error('kein Mailprogramm'); } };
    manager.show(id);
    const view = electron.made[0];
    const optionen = [];
    view.webContents.loadURL = async (url, option) => { geladen.push(url); optionen.push(option); throw new Error('ERR_ABORTED'); };   // a download ends a load this way
    const gehen = (url) => { let gehalten = false; view.webContents.handlers['will-navigate']({ preventDefault: () => { gehalten = true; } }, url); return gehalten; };
    return { view, geoeffnet, geladen, optionen, gehen, plugins: view.options.webPreferences.plugins };
}

test('Sales mit Schalter: ein neues Fenster auf der eigenen Adresse oeffnet in derselben Ansicht, fremde im Browser', async () => {
    const { view, geoeffnet, geladen, plugins } = salesFenster();
    assert.equal(plugins, true, 'the PDF viewer of the view');
    const eigen = [
        'https://sales.example.test/medien/datei/a%20b.pdf',
        'https://sales.example.test/termine/uid%40kalender/bild/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
        'https://sales.example.test/marketing/entwurf/i1/vorschau?fassung=2&format=pdf',
        'https://sales.example.test/freigaben/bewerbung/b1/anschreiben.pdf?fassung=1',
        'https://sales.example.test/freigaben/bewerbung/b1/portal/bewerbung.pdf?lauf=l1',
    ];
    // Sales sends no referrer (Referrer-Policy: no-referrer): Electron then gives an empty one
    for (const url of eigen) assert.deepEqual(view.windowOpen({ url, referrer: { url: '', policy: 'no-referrer' } }), { action: 'deny' }, url);
    assert.deepEqual(geladen, eigen);
    const fremd = ['https://fremd.example.test/', 'http://sales.example.test/', 'https://sales.example.test:8445/'];
    for (const url of fremd) assert.deepEqual(view.windowOpen({ url }), { action: 'deny' }, url);
    assert.deepEqual(geladen, eigen, 'another origin never loads here');
    assert.deepEqual(geoeffnet, fremd);
    for (const url of ['file:///C:/x.html', 'javascript:1', 'data:text/html,x', 'mailto:a@example.test', 'blob:https://sales.example.test/1', '']) {
        assert.deepEqual(view.windowOpen({ url }), { action: 'deny' }, url);
    }
    assert.deepEqual([geladen, geoeffnet], [eigen, fremd], 'nothing else opens');
    await new Promise((resolve) => setImmediate(resolve));     // the refused promises above are caught
});

test('Sales mit Schalter: nur Dokumente und Bilder oeffnen in der Ansicht, nie fuer einen fremden Verweisgeber', () => {
    const pdf = 'https://sales.example.test/medien/datei/a.pdf';
    // Without a referrer nobody can tell a frame from the page: every other own address stays with the browser.
    const andere = ['/', '/freigaben', '/logout', '/post/mail/7', '/medien', '/medien/datei/', '/medien/datei/a/loeschen', '/termine/u1',
        '/termine/u1/bild/x.jpg', '/marketing/entwurf/i1', '/marketing/entwurf/i1/vorschau/x', '/freigaben/bewerbung/b1/freigeben',
        '/x/medien/datei/a.pdf', '/medien/datei/../../logout', '/weiter?ziel=/medien/datei/a.pdf'].map((p) => `https://sales.example.test${p}`);
    const { view, geoeffnet, geladen, optionen } = salesFenster();
    for (const url of andere) assert.deepEqual(view.windowOpen({ url, referrer: { url: '' } }), { action: 'deny' }, url);
    assert.deepEqual([geladen, geoeffnet], [[], andere]);

    geoeffnet.length = 0;
    for (const url of ['https://fremd.example.test/', 'https://sales.example.test:8445/', 'about:srcdoc', 'kein url']) {
        view.windowOpen({ url: pdf, referrer: { url, policy: 'origin' } });
    }
    view.windowOpen({ url: pdf, postBody: { data: [] } });
    assert.deepEqual([geladen, geoeffnet], [[], Array(5).fill(pdf)], 'a foreign opener or a form: to the browser as before');

    const referrer = { url: 'https://sales.example.test/medien', policy: 'origin' };
    view.windowOpen({ url: pdf, referrer });
    view.windowOpen({ url: pdf });
    assert.deepEqual(geladen, [pdf, pdf], 'the own page, with and without a referrer');
    assert.deepEqual(optionen, [{ httpReferrer: referrer }, undefined], 'a referrer goes along');
});

test('Sales mit Schalter: kodierte Trenner, Punkte, Steuerzeichen und doppelte Kodierung oeffnen nie in der Ansicht', () => {
    // the service decodes the path before it picks its page: these could mean another one than the list
    const { view, geoeffnet, geladen } = salesFenster();
    const an = (pfad) => view.windowOpen({ url: `https://sales.example.test${pfad}`, referrer: { url: '' } });
    const schlecht = ['/medien/datei/a%2Floeschen', '/medien/datei/a%2floeschen', '/medien/datei/a%2F..', '/medien/datei/..%2F..%2Flogout',
        '/medien/datei/..%5c..%5Clogout', '/medien/datei/a%00.pdf', '/medien/datei/a.pdf%0A', '/medien/datei/a%1f', '/medien/datei/a%7F',
        '/medien/datei/a%252Floeschen', '/medien/datei/100%25.pdf', '/medien/datei/a%2epdf', '/medien/datei/%2e%2e/%2e%2e/logout',
        '/marketing/entwurf/i1%2Fx/vorschau', '/freigaben/bewerbung/b1%2Ffreigeben%2F/anschreiben.pdf',
        '/termine/u%2F1/bild/0f8fad5b-d9cb-469f-a165-70867728950e.jpg'];
    schlecht.forEach(an);
    assert.deepEqual(geladen, []);
    assert.equal(geoeffnet.length, schlecht.length, 'to the browser as before');

    const gut = ['/medien/datei/angebot-7.pdf', '/medien/datei/%C3%9Cbersicht%20M%C3%A4rz.pdf', '/medien/datei/Übersicht (2).pdf',
        '/termine/uid%40kalender/bild/0f8fad5b-d9cb-469f-a165-70867728950e.jpg'];
    gut.forEach(an);
    assert.equal(geladen.length, gut.length, 'a plain name, an umlaut, a space');
});

test('ohne Anmeldung der App an Sales, und bei Marketing, bleiben neue Fenster und mailto wie bisher', () => {
    const url = 'https://sales.example.test/medien/datei/a.pdf';
    const marketing = 'https://marketing.example.test/bild.pdf';
    const faelle = [
        [{ env: { ...SALES_ENV, SALES_ANMELDUNG: 'aus' } }, url],
        [{ bearer: null }, url],
        [{ env: { ...SALES_ENV, MARKETING_UI_URL: 'https://marketing.example.test/mockup/' }, id: 'marketing' }, marketing],
    ];
    for (const [optionen, eigen] of faelle) {
        const { view, geoeffnet, geladen, plugins, gehen } = salesFenster(optionen);
        assert.equal(plugins, undefined);
        view.windowOpen({ url: eigen });
        assert.deepEqual([geoeffnet, geladen], [[eigen], []]);
        if (optionen.id !== 'marketing') continue;
        assert.equal(gehen('mailto:a@example.test'), true);
        assert.equal(geoeffnet.length, 1, 'Marketing: a mailto link is held back as before');
    }
});

test('Sales mit Schalter: ein mailto-Verweis geht an das Mailprogramm, sonst nichts Neues', async () => {
    const { geoeffnet, gehen } = salesFenster();
    assert.equal(gehen('mailto:a@example.test?subject=Hallo'), true);
    assert.deepEqual(geoeffnet, ['mailto:a@example.test?subject=Hallo']);
    for (const url of ['tel:+491', 'file:///C:/x.html', 'ms-msdt:x', 'kein url']) assert.equal(gehen(url), true, url);
    assert.equal(geoeffnet.length, 1);
    await new Promise((resolve) => setImmediate(resolve));
});

test('neuLadenMarkenfaehig forgets the places and the landing of the pages it loads again, only theirs', () => {
    const { manager, state } = markenManager({ liste: ['marketing'], slug: 'vibemind' });
    manager.show('marketing');
    manager.show('sales');
    manager._places.set('marketing', ['https://marketing.example.test/mockup/', 'https://marketing.example.test/mockup/alt']);
    manager._places.set('sales', ['https://sales.example.test/']);
    manager._landing.set('sales', { until: 1, places: ['x'] });
    const alteLandung = { until: 1, places: ['https://marketing.example.test/mockup/alt'] };
    manager._landing.set('marketing', alteLandung);
    state.slug = 'markeb';
    assert.deepEqual(manager.neuLadenMarkenfaehig(), ['marketing']);
    assert.equal(manager._places.has('marketing'), false, 'no way back into a page of the old brand');
    assert.notEqual(manager._landing.get('marketing'), alteLandung, 'the landing of the old brand is gone');
    assert.deepEqual(manager._landing.get('marketing').places, [], 'a fresh landing for the new load');
    assert.deepEqual(manager._places.get('sales'), ['https://sales.example.test/'], 'a page not loaded again keeps its places');
    assert.deepEqual(manager._landing.get('sales'), { until: 1, places: ['x'] });
});

test('the brand message belongs to the main process', () => {
    assert.equal(pythonMayForward({ type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } }), false);
});

// ---- Lernen: the sign-in of the app goes once to the entry address of LearnHouse (einstiegFor) ----

const EINSTIEG = 'https://api.example.invalid/api/v1/auth/vibemind/einstieg';
const LEARN_WEB = 'https://web.example.invalid/';
const LEARN_ENV = { LEARNING_UI_URL: LEARN_WEB, LEARNING_EINSTIEG_URL: EINSTIEG };
const learningOf = (env) => resolveSpaces(env).find((s) => s.id === 'learning');

/** A manager with the Lernen view open; the access cookie of learning-huelle is issued as `cookie`. */
async function learningManager(bearer, env = LEARN_ENV, { cookie = null, realLoad = false, overlayDeps } = {}) {
    const electron = fakeElectron();
    const log = lines();
    const checks = [];
    const cookiesSet = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: log, env, bearer, overlayDeps,
        accessCookies: { 'learning-huelle': async () => cookie },
    });
    let loading = null;
    if (realLoad) {
        const original = manager._load.bind(manager);
        manager._load = (id) => { loading = original(id); return loading; };
    } else {
        manager._load = (id) => { checks.push(manager._targets(manager.spaces.get(id))); manager.views.get(id).result = { ok: true }; };
    }
    manager.show('learning');
    const view = electron.made[0];
    view.webContents.session.cookies = { set: async (c) => { cookiesSet.push(c); } };
    const loaded = [];
    view.webContents.loadURL = async (url) => { loaded.push(url); };
    await manager.ready('learning');
    if (loading) await loading;
    return { electron, log, checks, manager, view, cookiesSet, loaded };
}

/** What the hook of the view does with one request: the request headers it lets through. */
function sendThrough(view, details) {
    let sent;
    view.hooks[0].handler({ requestHeaders: {}, ...details }, (r) => { sent = r; });
    return sent.requestHeaders;
}

test('einstieg: aus wie heute', async () => {
    const learning = learningOf(LEARN_ENV);
    assert.equal(learning.einstiegEnv, 'LEARNING_EINSTIEG_URL');
    assert.equal(einstiegFor(learning, LEARN_ENV, null), null, 'sign-in off');
    assert.equal(einstiegFor(learning, LEARN_ENV, undefined), null);
    assert.equal(einstiegFor(learning, LEARN_ENV, 'w1'), null, 'not a function');
    for (const value of [undefined, '', '   ']) {
        assert.equal(einstiegFor(learning, { ...LEARN_ENV, LEARNING_EINSTIEG_URL: value }, () => 'w1'), null, String(value));
    }
    assert.equal(einstiegFor(learning, { ...LEARN_ENV, LEARNING_EINSTIEG_URL: 'javascript:alert(1)' }, () => 'w1'), null, 'only http(s)');
    assert.equal(einstiegFor(learning, { ...LEARN_ENV, LEARNING_EINSTIEG_URL: 'kein url' }, () => 'w1'), null);
    for (const id of ['sales', 'marketing', 'events', 'abrechnung', 'verwaltung']) {
        const space = resolveSpaces({ ...LEARN_ENV, SALES_UI_URL: LEARN_WEB }).find((s) => s.id === id);
        assert.equal(einstiegFor(space, { ...LEARN_ENV, SALES_UI_URL: LEARN_WEB }, () => 'w1'), null, `${id} has no entry address`);
    }

    // the app as before: no sign-in, or no entry address
    const cookie = { url: LEARN_WEB, name: 'huelle', value: 'erfunden-h1' };
    for (const [bearer, env] of [[null, LEARN_ENV], [() => 'w1', { LEARNING_UI_URL: LEARN_WEB, LEARNING_EINSTIEG_URL: '' }]]) {
        const { view, checks, cookiesSet } = await learningManager(bearer, env, { cookie });
        assert.equal(checks.length, 1);
        assert.deepEqual(checks[0], [{ kind: 'url', url: LEARN_WEB, expectTitle: undefined, headers: { Cookie: 'huelle=erfunden-h1' } }],
            'loads space.url, with the access cookie as today');
        assert.equal(view.hooks.length, 0, 'no listener on the Lernen session');
        assert.deepEqual(cookiesSet, [cookie], 'the access cookie of learning-huelle is set as before');
    }
});

test('einstieg: erste Ladung ueber den Einstieg', async () => {
    const cookie = { url: LEARN_WEB, name: 'huelle', value: 'erfunden-h1' };
    const { checks, view, manager, cookiesSet, log } = await learningManager(() => 'w1', LEARN_ENV, { cookie });
    assert.equal(checks[0].length, 1);
    const [target] = checks[0];
    assert.equal(target.url, `${EINSTIEG}?weiter=%2F`, 'the first load goes through the entry address');
    assert.equal(target.checkUrl, LEARN_WEB, 'the check before loading looks at the web address, never at the entry');
    assert.deepEqual(target.headers, { Cookie: 'huelle=erfunden-h1' }, 'the check sends the access cookie, never the sign-in');
    assert.deepEqual(cookiesSet, [cookie]);

    // a path waiting for the opening goes along as weiter, path and query, encoded
    manager._pathOnOpen.set('learning', 'https://web.example.invalid/kurs/7?teil=2#a');
    const [next] = manager._targets(manager.spaces.get('learning'));
    assert.equal(next.url, `${EINSTIEG}?weiter=%2Fkurs%2F7%3Fteil%3D2`);
    assert.equal(next.checkUrl, 'https://web.example.invalid/kurs/7?teil=2#a');

    // space.url, will-navigate and the window handler stay as they are
    assert.equal(manager.spaces.get('learning').url, LEARN_WEB);
    assert.equal(view.webContents.handlers['will-navigate'], undefined);
    assert.equal(view.webContents.handlers['will-redirect'], undefined);
    assert.equal(typeof view.windowOpen, 'function');
    assert.ok(log.list.includes('[ExternalSpaces] Lernen: Anmeldung ueber den Einstieg'), log.list.join('\n'));
    assert.doesNotMatch(log.list.join('\n'), /example\.invalid|w1|erfunden/, 'no address, no value in the log');
});

test('einstieg: die Vorpruefung ruft nur die Web-Adresse ab, geladen wird der Einstieg', async () => {
    const fetched = [];
    const overlayDeps = {
        logger: { warn() {}, log() {} },
        fetchImpl: async (url, options) => { fetched.push({ url, options }); return { ok: true, status: 200, body: null }; },
    };
    const { loaded } = await learningManager(() => 'w1', LEARN_ENV, { realLoad: true, overlayDeps });
    assert.deepEqual(fetched.map((f) => f.url), [LEARN_WEB], 'the entry address is never fetched by the check');
    assert.equal(fetched[0].options.headers, undefined, 'no sign-in with the check');
    assert.deepEqual(loaded, [`${EINSTIEG}?weiter=%2F`]);

    // the service is not there: the status card, the entry is not called at all
    fetched.length = 0;
    overlayDeps.fetchImpl = async (url) => { fetched.push({ url }); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
    const down = await learningManager(() => 'w1', LEARN_ENV, { realLoad: true, overlayDeps });
    assert.deepEqual(fetched.map((f) => f.url), [LEARN_WEB]);
    assert.equal(down.loaded.length, 1);
    assert.match(down.loaded[0], /^data:text\/html/, 'a status card, not the entry');
});

test('einstieg: Kopf nur an der Einstiegsadresse', async () => {
    const { view } = await learningManager(() => 'w1');
    assert.equal(view.hooks.length, 1);
    assert.deepEqual(view.hooks[0].filter, { urls: [`${EINSTIEG}*`] });
    assert.equal(sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'mainFrame' }).Authorization, 'Bearer w1');
    assert.equal(sendThrough(view, { url: EINSTIEG, resourceType: 'mainFrame' }).Authorization, 'Bearer w1');
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}-x`, resourceType: 'mainFrame' }), {}, 'another address under the pattern: nothing');
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}/x`, resourceType: 'mainFrame' }), {});
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'xhr' }), {}, 'only the page load itself');
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'subFrame' }), {});
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'mainFrame', requestHeaders: { Authorization: 'Bearer eigen' } }),
        { Authorization: 'Bearer eigen' }, 'a header of the request itself is not overridden');
});

test('einstieg: kein Kopf nach der Weiterleitung', async () => {
    const { view } = await learningManager(() => 'w1');
    const [pattern] = view.hooks[0].filter.urls;
    assert.equal(view.hooks[0].filter.urls.length, 1, 'one pattern only');
    const matches = (url) => url.startsWith(pattern.slice(0, -1));
    assert.equal(matches(`${EINSTIEG}?weiter=%2F`), true);
    for (const url of [LEARN_WEB, 'https://web.example.invalid/kurs/7', 'https://api.example.invalid/', 'https://api.example.invalid/api/v1/kurse']) {
        assert.equal(matches(url), false, `${url} is not under the pattern`);
    }
    // even if the redirect target reached the hook, it would get nothing
    assert.deepEqual(sendThrough(view, { url: LEARN_WEB, resourceType: 'mainFrame' }), {});
});

test('einstieg: Kopf je Anfrage frisch', async () => {
    const values = ['w1', 'w2'];
    let calls = 0;
    const { view } = await learningManager(() => values[calls++] || '');
    assert.equal(calls, 0, 'nothing is read before a request');
    const first = sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'mainFrame' }).Authorization;
    const second = sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'mainFrame' }).Authorization;
    assert.equal(first, 'Bearer w1');
    assert.equal(second, 'Bearer w2');
    assert.deepEqual(sendThrough(view, { url: `${EINSTIEG}?weiter=%2F`, resourceType: 'mainFrame' }), {}, 'no sign-in right now: no header');
});

test('einstieg: http nur im Tailnet und nur zum eingestellten Rechner', () => {
    const space = learningOf({ LEARNING_UI_URL: 'http://100.100.1.2:13000/' });
    const log = lines();
    const at = (address) => einstiegFor(space, { LEARNING_EINSTIEG_URL: address }, () => 'w1', log);
    const same = at('http://100.100.1.2:1338/api/v1/auth/vibemind/einstieg');
    assert.deepEqual({ url: same.url, pattern: same.pattern }, {
        url: 'http://100.100.1.2:1338/api/v1/auth/vibemind/einstieg', pattern: 'http://100.100.1.2:1338/api/v1/auth/vibemind/einstieg*',
    });
    assert.equal(same.header(), 'Bearer w1');
    assert.equal(log.list.length, 0);
    assert.equal(at('http://100.100.1.3:1338/api/v1/auth/vibemind/einstieg'), null, 'another tailnet machine');
    assert.equal(at('http://192.168.1.2:1338/api/v1/auth/vibemind/einstieg'), null, 'not in the tailnet');
    assert.equal(at('http://100.128.1.2:1338/api/v1/auth/vibemind/einstieg'), null, 'just past the tailnet range');
    assert.equal(log.list.length, 3, 'one line each');
    for (const line of log.list) {
        assert.match(line, /Lernen/);
        assert.doesNotMatch(line, /:\/\/|100\.|192\.|w1/, 'no address, no value');
    }
    assert.ok(at('http://127.0.0.1:1338/api/v1/auth/vibemind/einstieg'), 'this machine');
    assert.ok(at('http://localhost:1338/api/v1/auth/vibemind/einstieg'));
    assert.ok(at('https://api.example.invalid/api/v1/auth/vibemind/einstieg'), 'https anywhere');
    assert.equal(log.list.length, 3, 'nothing more is logged for the allowed ways');
    // without query and fragment
    assert.equal(at('https://api.example.invalid/e?x=1#y').url, 'https://api.example.invalid/e');
    // a web address on plain http elsewhere is no tailnet machine to compare with
    const plainWeb = learningOf({ LEARNING_UI_URL: 'http://192.168.1.2:13000/' });
    assert.equal(einstiegFor(plainWeb, { LEARNING_EINSTIEG_URL: 'http://192.168.1.2:1338/e' }, () => 'w1', log), null);
});

// ---- Portfolio: a service of its own with several pages; it takes only the sign-in of the app ----

const portfolioOf = (env) => resolveSpaces(env).find((s) => s.id === 'portfolio');
const PORTFOLIO_ENV = { PORTFOLIO_UI_URL: 'https://portfolio.example.test/', PORTFOLIO_UI_KEY: 'erfunden-321' };

test('Portfolio is listed with its names, takes the sign-in, has no address and no key of its own', () => {
    const entry = EXTERNAL_SPACES.find((s) => s.id === 'portfolio');
    assert.equal(entry.label, 'Portfolio');
    assert.equal(entry.icon, '\u{1F4BC}');
    assert.equal(entry.urlEnv, 'PORTFOLIO_UI_URL');
    assert.equal('defaultUrl' in entry, false, 'no address in the code');
    assert.equal('urlPfad' in entry, false, 'the start page is the address itself');
    assert.equal('pathsEnv' in entry, false, 'no pages for tasks to send the space to');
    assert.equal(String(entry.expectTitle), String(/Portfolio/i));
    assert.equal('bearerEnv' in entry, false, 'the service has no key for programs; only the sign-in of the app');
    assert.equal(entry.anmeldung, true);
    assert.match(entry.hint, /^Die Seite kommt vom Portfolio-Dienst, der außerhalb der App läuft\./);
    assert.deepEqual(entry.agent, { name: 'Portfolio', slug: 'portfolio', role: 'Projekte bewerten und ordnen' });
    assert.equal(EXTERNAL_SPACES.findIndex((s) => s.id === 'portfolio'), EXTERNAL_SPACES.length - 1, 'last, after Verwaltung');

    const others = EXTERNAL_SPACES.filter((s) => s.id !== 'portfolio');
    assert.ok(others.every((s) => s.icon !== entry.icon), 'a sign no other tab has');
    assert.ok(others.every((s) => s.color !== entry.color), 'a colour of its own');
    const scene = fs.readFileSync(path.join(__dirname, 'renderer', 'multiverse.js'), 'utf8');
    assert.ok(!scene.includes('\u{1F4BC}') && !/\\u\{1F4BC\}/i.test(scene), 'no built-in space has the sign either');

    assert.equal(portfolioOf({}).url, '', 'without PORTFOLIO_UI_URL there is no address');
    assert.equal(describeForRenderer({}).find((s) => s.id === 'portfolio').configured, false);
    assert.equal(portfolioOf({ PORTFOLIO_UI_URL: ' https://portfolio.example.test/ ' }).url, 'https://portfolio.example.test/');
    assert.equal(portfolioOf({ PORTFOLIO_UI_URL: 'javascript:alert(1)' }).url, '', 'only http and https count');

    const text = JSON.stringify(describeForRenderer(PORTFOLIO_ENV));
    assert.doesNotMatch(text, /example\.test|erfunden-321|PORTFOLIO_UI_KEY|PORTFOLIO_UI_URL/, 'the renderer learns neither address nor key');
    assert.equal(describeForRenderer(PORTFOLIO_ENV).find((s) => s.id === 'portfolio').configured, true);
});

test('Portfolio: only the sign-in goes, only over https or to this machine; never a key from the environment', () => {
    const portfolio = portfolioOf(PORTFOLIO_ENV);

    assert.equal(authFor(portfolio, PORTFOLIO_ENV, null), null, 'sign-in off: nothing goes, even with PORTFOLIO_UI_KEY set');

    const signIn = authFor(portfolio, PORTFOLIO_ENV, () => 'p1');
    assert.equal(signIn.art, 'anmeldung');
    assert.equal(signIn.header(), 'Bearer p1');
    assert.deepEqual(signIn.urls, ['https://portfolio.example.test/*', 'wss://portfolio.example.test/*']);
    assert.equal(authFor(portfolio, PORTFOLIO_ENV, () => '').header(), '', 'no sign-in right now: nothing, and never a key instead');

    const log = lines();
    assert.equal(authFor(portfolioOf({ PORTFOLIO_UI_URL: 'http://portfolio.example.test/' }), PORTFOLIO_ENV, () => 'p1', log), null,
        'plain http to another machine: nothing');
    assert.equal(log.list.length, 1);
    assert.match(log.list[0], /Portfolio/);
    assert.doesNotMatch(log.list[0], /example\.test|p1|erfunden-321/);
    for (const address of ['http://127.0.0.1:8177/', 'http://localhost:8177/', 'http://[::1]:8177/']) {
        assert.equal(authFor(portfolioOf({ PORTFOLIO_UI_URL: address }), {}, () => 'p1').header(), 'Bearer p1', address);
    }
    assert.equal(authFor(portfolioOf({}), PORTFOLIO_ENV, () => 'p1'), null, 'without an address nothing is sent anywhere');
});

test('Portfolio shows only when the access service names the area "portfolio"', () => {
    const env = { PORTFOLIO_UI_URL: 'https://portfolio.example.test/' };
    assert.deepEqual(describeForRenderer(env, ['ideas', 'abrechnung']).map((s) => s.id), ['abrechnung'], 'not named: no tab');
    assert.deepEqual(describeForRenderer(env, ['portfolio']).map((s) => s.id), ['portfolio']);

    const electron = fakeElectron();
    const erlaubt = { liste: ['abrechnung'] };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env, erlaubt: () => erlaubt.liste, bearer: () => 'p1',
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.has('portfolio'), false);
    assert.equal(manager.show('portfolio'), false);
    assert.equal(electron.made.length, 0, 'no view is even made');
    erlaubt.liste = ['portfolio'];
    assert.equal(manager.show('portfolio'), true);
    assert.equal(electron.made[0].options.webPreferences.partition, 'persist:space-portfolio');
    assert.equal(electron.made[0].hooks.length, 1, 'the view gets the sign-in hook');
});

test('Portfolio with the sign-in off: the view sends no header at all, even with PORTFOLIO_UI_KEY set', () => {
    const electron = fakeElectron();
    const log = lines();
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: log, env: PORTFOLIO_ENV,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.show('portfolio'), true);
    assert.equal(electron.made[0].hooks.length, 0, 'no header hook: neither a sign-in nor a key');
    assert.doesNotMatch(log.list.join(' '), /Portfolio: .*mitgegeben|erfunden-321/);
});

test('Portfolio: the title is checked at the start address only; its own pages (Eingang, Fragen, ...) open without a check', () => {
    const env = { PORTFOLIO_UI_URL: 'https://portfolio.example.test/' };
    const electron = fakeElectron();
    const loaded = [];
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env, erlaubt: () => ['portfolio'], bearer: () => 'p1',
    });
    const [target] = manager._targets(manager.spaces.get('portfolio'));
    assert.deepEqual(target, {
        kind: 'url', url: 'https://portfolio.example.test/', expectTitle: /Portfolio/i, headers: { Authorization: 'Bearer p1' },
    }, 'the check before loading: start address, title, sign-in');

    manager._load = (id) => { loaded.push(id); manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.show('portfolio'), true);
    const contents = electron.made[0].webContents;
    for (const page of ['eingang', 'fragen', 'hinweise', 'projekt/7', 'rangfolge', 'verwaltung']) {
        let stopped = false;
        contents.handlers['will-navigate']({ preventDefault() { stopped = true; } }, `https://portfolio.example.test/${page}`);
        assert.equal(stopped, false, `/${page} stays in the tab`);
        contents.handlers['did-navigate'](null, `https://portfolio.example.test/${page}`);
    }
    assert.deepEqual(loaded, ['portfolio'], 'one check, at the start; moving between its pages checks nothing');
    assert.equal(manager.goTo('portfolio', '/eingang'), false, 'no pages listed: a task cannot send the tab anywhere');
});

// ---- custom spaces (custom-spaces.js) ----

const os = require('node:os');
const { CUSTOM_PLACES } = require('./custom-spaces');
const { BUILT_IN_SPACE_IDS, cleanUrl, reloadCustomSpaces } = require('./external-spaces');

function withCustomFile(content, run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-custom-'));
    try {
        const file = path.join(dir, 'custom-spaces.json');
        fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
        return run({ CUSTOM_SPACES_DATEI: file }, dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
const diffOf = (diff) => ({ added: diff.added, removed: diff.removed, changed: diff.changed });
const customEntry = (over = {}) => ({ id: 'custom-eins', label: 'Eins', icon: '\u{1F9EA}', color: '#7c3aed', url: 'http://127.0.0.1:6201/', ...over });

test('the built-in space keys listed here are the ones the scene builds', () => {
    const scene = fs.readFileSync(path.join(__dirname, 'renderer', 'multiverse.js'), 'utf8');
    const block = scene.slice(scene.indexOf('this.spaces = {'));
    const keys = [...block.slice(0, block.indexOf('};\n')).matchAll(/^ {12}([a-z]+): \{/gm)].map((m) => m[1]);
    assert.deepEqual([...BUILT_IN_SPACE_IDS].sort(), keys.sort());
});

test('without the file the spaces are exactly the listed ones, unchanged', () => {
    const expected = EXTERNAL_SPACES.map((space) => ({
        ...space,
        url: space.urlEnv ? (cleanUrl(({})[space.urlEnv]) || cleanUrl(space.defaultUrl)) : '',
        file: space.localPage ? path.join(__dirname, space.localPage) : '',
        paths: [],
    }));
    const gone = { CUSTOM_SPACES_DATEI: path.join(os.tmpdir(), 'vm-gibt-es-nicht', 'custom-spaces.json') };
    assert.deepEqual(resolveSpaces(gone), expected);
    assert.deepEqual(resolveSpaces({}), expected, 'no file named and no local app data folder');
    assert.deepEqual(resolveSpaces({ CUSTOM_SPACES_DATEI: '' }), expected);
    withCustomFile('{ kaputt', (env) => assert.deepEqual(resolveSpaces(env), expected, 'a broken file changes nothing'));
    assert.equal(expected.length, EXTERNAL_SPACES.length);
    assert.equal(expected.find((s) => s.id === 'marketing').url, 'http://127.0.0.1:5510/mockup/');
});

test('with the file the custom spaces follow the listed ones, which stay as they were', () => {
    const plain = resolveSpaces({ SALES_UI_URL: 'https://sales.example.test/' });
    withCustomFile({ app: [customEntry(), customEntry({ id: 'sales', url: 'http://127.0.0.1:6202/' }),
        customEntry({ id: 'custom-zwei', label: 'Zwei', url: 'http://localhost:6203/' })] }, (env) => {
        const all = resolveSpaces({ ...env, SALES_UI_URL: 'https://sales.example.test/' }, { log() {} });
        assert.deepEqual(all.slice(0, plain.length), plain);
        assert.deepEqual(all.slice(plain.length).map((s) => s.id), ['custom-eins', 'custom-zwei'], 'the built-in id "sales" is refused');
        assert.deepEqual(all[plain.length].position, CUSTOM_PLACES[6201]);
        assert.equal(all.slice(plain.length).every((s) => s.custom === true), true);
        assert.equal(plain.some((s) => s.custom), false);
    });
});

test('the renderer gets exactly id, label, icon, color, position, agent and configured from a custom space', () => {
    withCustomFile({ app: [customEntry()] }, (env) => {
        const list = describeForRenderer(env);
        const mine = list.find((s) => s.id === 'custom-eins');
        assert.deepEqual(Object.keys(mine), ['id', 'label', 'icon', 'color', 'position', 'agent', 'configured']);
        assert.deepEqual(mine, {
            id: 'custom-eins', label: 'Eins', icon: '\u{1F9EA}', color: 0x7c3aed, position: [...CUSTOM_PLACES[6201]],
            agent: { name: 'Eins', slug: 'custom-eins', role: 'Custom Space' }, configured: true,
        });
        assert.doesNotMatch(JSON.stringify(list), /6201|127\.0\.0\.1|läuft gerade nicht/);
    });
});

test('a custom space has no key: authFor gives null, and it has no entry in the task navigation', () => {
    withCustomFile({ app: [customEntry()] }, (env) => {
        const mine = resolveSpaces(env).find((s) => s.id === 'custom-eins');
        assert.equal(authFor(mine, { ...env, PATH: 'x' }), null);
        assert.equal(appKeyForSpace('custom-eins'), null);
    });
});

function customManager(electron, env, extra = {}) {
    return new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env, ...extra,
    });
}

test('a custom space gets what an external page gets: own session, no preload, no node, no header hook', () => {
    withCustomFile({ app: [customEntry({ preload: 'boese.js', bearerEnv: 'PATH' })] }, (env) => {
        const electron = fakeElectron();
        const manager = customManager(electron, { ...env, PATH: 'geheim' });
        manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
        assert.equal(manager.has('custom-eins'), true);
        manager.show('custom-eins');
        assert.deepEqual(electron.made[0].options.webPreferences, {
            partition: 'persist:space-custom-eins', contextIsolation: true, nodeIntegration: false, sandbox: true,
        });
        assert.equal(electron.made[0].hooks.length, 0, 'no header is added to any request');
        assert.equal(manager._targets(manager.spaces.get('custom-eins'))[0].headers, undefined);
    });
});

test('the view of a custom space is opaque white, so a generated page without a background never shows the scene', () => {
    withCustomFile({ app: [customEntry()] }, (env) => {
        const electron = fakeElectron();
        const manager = customManager(electron, { ...env, SALES_UI_URL: 'https://sales.example.test/' });
        manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
        manager.show('custom-eins');
        assert.equal(electron.made[0].background, '#ffffff');
        manager.show('sales');
        assert.equal(electron.made[1].background, undefined, 'a listed space keeps its own look');
    });
});

test('the view of a custom space stays on its own origin; another address opens in the browser', () => {
    withCustomFile({ app: [customEntry()] }, (env) => {
        const electron = fakeElectron();
        const opened = [];
        const manager = customManager(electron, env, { shell: { openExternal: (url) => opened.push(url) } });
        manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
        manager.show('custom-eins');
        const handler = electron.made[0].webContents.handlers['will-navigate'];
        assert.equal(typeof handler, 'function');
        const go = (url) => { let stopped = false; handler({ preventDefault: () => { stopped = true; } }, url); return stopped; };
        assert.equal(go('http://127.0.0.1:6201/seite'), false);
        assert.equal(go('http://localhost:6201/seite'), false, 'the other local name of the same place');
        assert.equal(go('http://127.0.0.1:6202/'), true, 'another port is another origin');
        assert.equal(go('https://fremd.example.test/'), true);
        assert.equal(go('javascript:alert(1)'), true);
        assert.equal(go('kein url'), true);
        assert.deepEqual(opened, ['http://127.0.0.1:6202/', 'https://fremd.example.test/'], 'http(s) goes to the browser, nothing else');
    });
});

test('when the address of a custom space does not answer, the status card shows with its hint', async () => {
    await withCustomFile({ app: [customEntry({ hint: 'eigener Text', expectTitle: 'x' })] }, async (env) => {
        const electron = fakeElectron();
        const shown = [];
        const checked = [];
        const manager = customManager(electron, env, {
            overlayDeps: {
                logger: { warn() {}, log() {} },
                fetchImpl: async (url, options) => { checked.push({ url, options }); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); },
            },
        });
        const mine = manager.spaces.get('custom-eins');
        assert.equal(mine.expectTitle, undefined);
        assert.equal(mine.access, undefined);
        let loading;
        const original = manager._load.bind(manager);
        manager._load = (id) => { loading = original(id); return loading; };
        // let the manager build its view, then give it a webContents that records what is loaded
        manager.show('custom-eins');
        const view = electron.made[electron.made.length - 1];
        await loading;
        view.webContents.loadURL = async (url) => { shown.push(url); };
        await manager._load('custom-eins');
        assert.equal(checked[0].url, 'http://127.0.0.1:6201/');
        assert.equal(checked[0].options.headers, undefined, 'no access kind, no header');
        assert.equal(shown.length, 1);
        const card = decodeURIComponent(shown[0].slice('data:text/html;charset=utf-8,'.length));
        assert.match(card, /data-status-card="1">Der Dienst von Eins läuft nicht\./);
        assert.match(card, /data-status-todo="1">Dieser Space läuft gerade nicht\./);
        assert.doesNotMatch(card, /eigener Text/);
        assert.equal(manager.views.get('custom-eins').result.ok, false);
    });
});

test('the custom list is read once per env object: a changed file changes nothing, a new env reads anew', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-custom-'));
    try {
        const file = path.join(dir, 'custom-spaces.json');
        fs.writeFileSync(file, JSON.stringify({ app: [customEntry()] }));
        const env = { CUSTOM_SPACES_DATEI: file };
        const ids = (e) => resolveSpaces(e).filter((s) => s.custom).map((s) => s.id);
        assert.deepEqual(ids(env), ['custom-eins']);
        fs.writeFileSync(file, JSON.stringify({ app: [customEntry({ id: 'custom-neu', url: 'http://127.0.0.1:6202/' })] }));
        assert.deepEqual(ids(env), ['custom-eins'], 'same env object: same list');
        assert.deepEqual(describeForRenderer(env).filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-eins']);
        fs.writeFileSync(file, '{ halb geschrieben');
        assert.deepEqual(ids(env), ['custom-eins'], 'a half-written file changes nothing');
        const manager = new ExternalSpaceManager(null, { BrowserView: class {}, shell: {}, logger: { log() {} }, env });
        assert.equal(manager.has('custom-eins'), true);
        fs.writeFileSync(file, JSON.stringify({ app: [customEntry({ id: 'custom-neu', url: 'http://127.0.0.1:6202/' })] }));
        assert.deepEqual(ids({ CUSTOM_SPACES_DATEI: file }), ['custom-neu'], 'a new env object reads the new content');
        const first = resolveSpaces(env).find((s) => s.custom);
        first.label = 'veraendert';
        assert.equal(resolveSpaces(env).find((s) => s.custom).label, 'Eins', 'callers get copies');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reloadCustomSpaces reads the file again and names the ids added, removed and changed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-custom-'));
    try {
        const file = path.join(dir, 'custom-spaces.json');
        const write = (...entries) => fs.writeFileSync(file, JSON.stringify({ app: entries }));
        const zwei = customEntry({ id: 'custom-zwei', label: 'Zwei', url: 'http://127.0.0.1:6202/' });
        write(customEntry());
        const env = { CUSTOM_SPACES_DATEI: file };
        const other = { CUSTOM_SPACES_DATEI: file };
        const ids = (e) => resolveSpaces(e).filter((s) => s.custom).map((s) => s.id);
        assert.deepEqual(ids(env), ['custom-eins']);
        assert.deepEqual(ids(other), ['custom-eins']);
        const quietLog = { log() {} };

        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: [], changed: [] }, 'nothing differs');

        write(customEntry(), zwei);
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: ['custom-zwei'], removed: [], changed: [] });
        assert.deepEqual(ids(env), ['custom-eins', 'custom-zwei'], 'resolveSpaces gives the new list');
        assert.deepEqual(describeForRenderer(env).filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-eins', 'custom-zwei']);
        assert.deepEqual(ids(other), ['custom-eins'], 'another env object keeps its own list');

        write(customEntry({ fassung: 'v5' }), zwei);
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: [], changed: ['custom-eins'] }, 'a new fassung');
        assert.equal(resolveSpaces(env).find((s) => s.id === 'custom-eins').fassung, 'v5');

        write(customEntry({ fassung: 'v5' }), { ...zwei, label: 'Zwei neu' });
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: [], changed: ['custom-zwei'] }, 'a new label');
        for (const change of [{ icon: 'B' }, { color: '#00ff7f' }, { url: 'http://localhost:6201/' }]) {
            write(customEntry({ fassung: 'v5', ...change }), { ...zwei, label: 'Zwei neu' });
            assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: [], changed: ['custom-eins'] }, JSON.stringify(change));
        }

        write({ ...zwei, label: 'Zwei neu' });
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: ['custom-eins'], changed: [] });
        assert.deepEqual(ids(env), ['custom-zwei']);
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: [], changed: [] }, 'read again, same content');

        fs.rmSync(file);
        assert.deepEqual(diffOf(reloadCustomSpaces(env, quietLog)), { added: [], removed: ['custom-zwei'], changed: [] }, 'the file is gone');
        assert.deepEqual(ids(env), []);
        assert.deepEqual(ids(other), ['custom-eins']);
        assert.deepEqual(resolveSpaces(env).map((s) => s.id), EXTERNAL_SPACES.map((s) => s.id), 'the listed spaces stay');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** A manager on a real custom spaces file that a test rewrites; `change` rewrites and refreshes. */
function liveManager(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-custom-'));
    try {
        const file = path.join(dir, 'custom-spaces.json');
        const write = (...entries) => fs.writeFileSync(file, JSON.stringify({ app: entries }));
        write(customEntry(), customEntry({ id: 'custom-zwei', label: 'Zwei', url: 'http://127.0.0.1:6202/' }));
        const env = { CUSTOM_SPACES_DATEI: file, SALES_UI_URL: 'https://sales.example.test/' };
        const electron = fakeElectron();
        const lines = [];
        const logger = { log: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)) };
        const manager = new ExternalSpaceManager(electron.window, { BrowserView: electron.BrowserView, shell: electron.shell, logger, env });
        const loads = [];
        manager._load = (id) => { loads.push(id); manager.views.get(id).result = { ok: true }; };
        const change = (...entries) => {
            write(...entries);
            const diff = reloadCustomSpaces(env, logger);
            manager.refreshCustom(diff);
            return diffOf(diff);
        };
        return run({ manager, electron, change, lines, loads, env });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const zweiEntry = (over = {}) => customEntry({ id: 'custom-zwei', label: 'Zwei', url: 'http://127.0.0.1:6202/', ...over });
const PER_ID = ['_ready', '_issued', '_pathOnOpen', '_wanted', '_places', '_landing'];

test('refreshCustom: a removed space on screen is hidden first, its view closed and every trace of it dropped', () => {
    liveManager(({ manager, electron, change, lines }) => {
        manager.show('custom-eins');
        const view = electron.made[0];
        for (const name of PER_ID) manager[name].set('custom-eins', {});
        manager._ready.set('custom-zwei', Promise.resolve());
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        assert.deepEqual(change(zweiEntry()), { added: [], removed: ['custom-eins'], changed: [] });
        assert.equal(electron.window.view, null, 'the view is taken off the window');
        assert.equal(manager.visibleId, null);
        assert.equal(manager.getIsVisible(), false);
        assert.deepEqual(sent, [{ type: 'external_space_nav', space: null, verlassen: false, zurueck: false }]);
        assert.equal(view.closed, true, 'its page is closed');
        assert.equal(manager.has('custom-eins'), false);
        assert.equal(manager.views.has('custom-eins'), false);
        for (const name of PER_ID) assert.equal(manager[name].has('custom-eins'), false, name);
        assert.equal(manager._ready.has('custom-zwei'), true, 'another space keeps its own');
        assert.equal(manager.show('custom-eins'), false);
        assert.equal(manager.has('custom-zwei'), true);
        assert.match(lines.join('\n'), /custom-eins/);
        assert.doesNotMatch(lines.join('\n'), /Eins\b|6201|127\.0\.0\.1/);
    });
});

test('refreshCustom: a removed space not on screen loses its view; the space on screen stays', () => {
    liveManager(({ manager, electron, change }) => {
        manager.show('custom-eins');
        manager.show('sales');
        change(zweiEntry());
        assert.equal(electron.made[0].closed, true);
        assert.equal(manager.visibleId, 'sales', 'the space on screen is left alone');
        assert.equal(electron.window.view, electron.made[1]);
        assert.equal(manager.has('custom-eins'), false);
        change();
        assert.equal(manager.has('custom-zwei'), false, 'a space never opened is simply dropped');
        assert.equal(manager.has('sales'), true);
    });
});

test('refreshCustom: a new fassung of the space on screen shows a new view at once', () => {
    liveManager(({ manager, electron, change, loads }) => {
        manager.show('custom-eins');
        assert.deepEqual(change(customEntry({ fassung: 'v5' }), zweiEntry()), { added: [], removed: [], changed: ['custom-eins'] });
        assert.equal(electron.made.length, 2, 'a new view');
        assert.equal(electron.made[0].closed, true, 'the old one is closed');
        assert.equal(electron.window.view, electron.made[1], 'and the new one is on screen');
        assert.equal(manager.visibleId, 'custom-eins');
        assert.equal(manager.views.get('custom-eins').view, electron.made[1]);
        assert.deepEqual(loads, ['custom-eins', 'custom-eins']);
        assert.equal(manager.spaces.get('custom-eins').fassung, 'v5');
    });
});

test('refreshCustom: a new address of a space not on screen closes its view; the next opening makes a new one', () => {
    liveManager(({ manager, electron, change, loads }) => {
        manager.show('custom-eins');
        manager.hideAll();
        change(customEntry({ url: 'http://localhost:6201/' }), zweiEntry());
        assert.equal(electron.made[0].closed, true);
        assert.equal(manager.views.has('custom-eins'), false);
        assert.equal(electron.window.view, null, 'nothing is shown by itself');
        assert.equal(electron.made.length, 1);
        manager.show('custom-eins');
        assert.equal(electron.made.length, 2);
        assert.deepEqual(manager._targets(manager.spaces.get('custom-eins'))[0].url, 'http://localhost:6201/');
        assert.deepEqual(loads, ['custom-eins', 'custom-eins']);
    });
});

test('refreshCustom: a new label, icon or colour only updates the space; the page is not loaded again', () => {
    liveManager(({ manager, electron, change, loads }) => {
        manager.show('custom-eins');
        change(customEntry({ label: 'Eins neu', icon: 'B', color: '#00ff7f' }), zweiEntry());
        assert.equal(manager.spaces.get('custom-eins').label, 'Eins neu');
        assert.equal(manager.spaces.get('custom-eins').color, 0x00ff7f);
        assert.equal(electron.made.length, 1);
        assert.equal(electron.made[0].closed, undefined);
        assert.equal(electron.window.view, electron.made[0]);
        assert.deepEqual(loads, ['custom-eins']);
    });
});

test('refreshCustom: an added space is known at once; its view comes with the first opening', () => {
    liveManager(({ manager, electron, change }) => {
        assert.deepEqual(change(customEntry(), zweiEntry(), customEntry({ id: 'custom-drei', label: 'Drei', url: 'http://127.0.0.1:6203/' })),
            { added: ['custom-drei'], removed: [], changed: [] });
        assert.equal(manager.has('custom-drei'), true);
        assert.equal(electron.made.length, 0);
        assert.equal(manager.show('custom-drei'), true);
        assert.equal(electron.made[0].options.webPreferences.partition, 'persist:space-custom-drei');
    });
});

test('refreshCustom never touches a listed space, whatever the diff names', () => {
    liveManager(({ manager, electron }) => {
        manager.show('sales');
        const before = manager.spaces.get('sales');
        manager.refreshCustom({ added: ['sales', 'custom-gibt-es-nicht'], removed: ['sales', 'orders'], changed: ['sales', 'marketing'] });
        assert.equal(manager.spaces.get('sales'), before);
        assert.equal(manager.has('orders'), true);
        assert.equal(manager.has('custom-gibt-es-nicht'), false);
        assert.equal(electron.made[0].closed, undefined);
        assert.equal(electron.window.view, electron.made[0]);
        assert.doesNotThrow(() => manager.refreshCustom(undefined));
        assert.doesNotThrow(() => manager.refreshCustom({ removed: 'custom-eins' }));
        assert.equal(manager.has('custom-eins'), true);
    });
});

test('refreshCustom: a space on screen whose org becomes another brand leaves the screen; a new org counts as a change', () => {
    liveManager(({ manager, electron, change, loads }) => {
        manager.show('custom-eins');
        assert.deepEqual(change(customEntry({ org: 'vibemind' }), zweiEntry()), { added: [], removed: [], changed: [] },
            'org vibemind written out is the same as none');
        assert.deepEqual(change(customEntry({ org: 'markeb' }), zweiEntry()), { added: [], removed: [], changed: ['custom-eins'] });
        assert.equal(manager.spaces.get('custom-eins').org, 'markeb');
        assert.equal(manager.visibleId, null, 'no active brand counts as vibemind: the space of markeb leaves the screen');
        assert.equal(electron.window.view, null);
        assert.equal(manager.has('custom-eins'), false);
        assert.deepEqual(loads, ['custom-eins'], 'not loaded again');
    });
});

test('applyCustomSpacesChange names to the window only the custom spaces of the active brand', () => {
    liveManager(({ manager, electron, env }) => {
        const { applyCustomSpacesChange } = require('./external-spaces');
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [customEntry({ org: 'markeb' }), zweiEntry({ label: 'Zwei neu' })] }));
        applyCustomSpacesChange({ env, logger: { log() {} }, manager, mainWindow: electron.window, erlaubt: () => ['custom-eins', 'custom-zwei'], marke: () => 'markeb' });
        assert.deepEqual(sent[0].spaces.filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-eins']);
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [customEntry({ org: 'markeb' }), zweiEntry()] }));
        applyCustomSpacesChange({ env, logger: { log() {} }, manager, mainWindow: electron.window });
        assert.deepEqual(sent[1].spaces.filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-zwei'], 'without a brand: vibemind');
    });
});

test('applyCustomSpacesChange: reloads, refreshes the manager and tells the window, only when something changed', () => {
    liveManager(({ manager, electron, env }) => {
        const { applyCustomSpacesChange } = require('./external-spaces');
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push({ channel, message });
        const calls = [];
        const original = manager.refreshCustom.bind(manager);
        manager.refreshCustom = (diff) => { calls.push(diff); original(diff); };
        const logger = { log() {} };
        assert.deepEqual(diffOf(applyCustomSpacesChange({ env, logger, manager, mainWindow: electron.window })), { added: [], removed: [], changed: [] });
        assert.deepEqual(calls, [], 'nothing changed: nothing happens');
        assert.deepEqual(sent, []);

        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [zweiEntry({ fassung: 'v9' })] }));
        const diff = applyCustomSpacesChange({ env, logger, manager, mainWindow: electron.window });
        assert.equal(diff.status, 'ok');
        assert.deepEqual(diffOf(diff), { added: [], removed: ['custom-eins'], changed: ['custom-zwei'] });
        assert.deepEqual(calls, [diff]);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].channel, 'python-message');
        assert.equal(sent[0].message.type, 'external_spaces_changed');
        assert.deepEqual(sent[0].message.spaces, describeForRenderer(env));
        assert.deepEqual(sent[0].message.spaces.filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-zwei']);
        assert.doesNotMatch(JSON.stringify(sent[0].message), /6202|127\.0\.0\.1|v9|fassung|url/);

        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [] }));
        const gone = { ...electron.window, isDestroyed: () => true, webContents: { send: () => { throw new Error('zerstoert'); } } };
        assert.doesNotThrow(() => applyCustomSpacesChange({ env, logger, manager, mainWindow: gone }));
        assert.equal(manager.has('custom-zwei'), false);
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [customEntry()] }));
        assert.doesNotThrow(() => applyCustomSpacesChange({ env, logger, manager: null, mainWindow: null }));
    });
});

test('main.js watches the custom spaces file after the manager is made and closes the watch on shutdown', () => {
    const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    const made = main.indexOf('externalSpaces = new ExternalSpaceManager(mainWindow, { erlaubt: erlaubteBereiche, bearer: ');
    const follow = main.indexOf('const followCustom = followCustomSpaces({ env: process.env, logger: console, manager: externalSpaces, mainWindow, erlaubt: erlaubteBereiche, marke: aktiveMarke });');
    const watch = main.indexOf('const customWatch = watchCustomSpaces(customSpacesFile(process.env), followCustom.onChange);');
    const first = main.indexOf('followCustom.onChange();', watch);
    assert.ok(made > 0 && follow > made && watch > follow, 'the watch starts after the manager');
    assert.ok(first > watch && first - watch < 600, 'one look right after the watch starts, so no change in between is missed');
    assert.match(main.slice(watch, watch + 600), /customSpacesWatch = \{ close\(\) \{ customWatch\.close\(\); followCustom\.close\(\); \} \};/);
    assert.match(main, /require\('\.\/custom-spaces-watch'\)/);
    const shutdown = main.indexOf('closeAnliegen();', main.indexOf('closeTaskNavigation();'));
    assert.match(main.slice(shutdown - 200, shutdown + 200), /if \(customSpacesWatch\) customSpacesWatch\.close\(\);/);
    assert.match(main, /ipcMain\.handle\('get-external-spaces', \(\) => describeForRenderer\(process\.env, erlaubteBereiche\(\), aktiveMarke\(\)\)\)/);
});

test('a file that cannot be read while the app runs keeps the last list: one line, the renderer is not told', () => {
    liveManager(({ manager, electron, env }) => {
        const { applyCustomSpacesChange } = require('./external-spaces');
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        const ids = () => resolveSpaces(env).filter((s) => s.custom).map((s) => s.id);
        const big = JSON.stringify({ app: [customEntry({ label: 'Geheimname' })], notiz: 'x'.repeat(300 * 1024) });
        for (const content of ['{ halb geschrie', big, JSON.stringify({ anderes: [] }), JSON.stringify({ app: 'text' }), '[]', 'null']) {
            fs.writeFileSync(env.CUSTOM_SPACES_DATEI, content);
            const lines = [];
            const diff = applyCustomSpacesChange({ env, logger: { log: (m) => lines.push(String(m)) }, manager, mainWindow: electron.window });
            assert.equal(diff.status, 'kept', content.slice(0, 20));
            assert.deepEqual(diffOf(diff), { added: [], removed: [], changed: [] });
            assert.deepEqual(lines, ['[CustomSpaces] Datei nicht lesbar, letzte Liste bleibt'], content.slice(0, 20));
            assert.deepEqual(ids(), ['custom-eins', 'custom-zwei']);
            assert.equal(manager.has('custom-eins'), true);
        }
        assert.deepEqual(sent, [], 'the renderer is not told');

        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [] }));
        const diff = applyCustomSpacesChange({ env, logger: { log() {} }, manager, mainWindow: electron.window });
        assert.deepEqual(diffOf(diff), { added: [], removed: ['custom-eins', 'custom-zwei'], changed: [] }, 'a readable empty list removes all');
        assert.equal(sent.length, 1);
        assert.deepEqual(ids(), []);
    });
});

/** followCustomSpaces on stand-in timers. */
function follower(env, manager, mainWindow, extra = {}) {
    const { followCustomSpaces } = require('./external-spaces');
    let timers = [];
    const lines = [];
    const follow = followCustomSpaces({
        env, manager, mainWindow, logger: { log: (m) => lines.push(String(m)) },
        setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
        clearTimeout: (t) => { timers = timers.filter((x) => x !== t); }, ...extra,
    });
    return { follow, lines, timers: () => timers, run: () => { const due = timers; timers = []; for (const t of due) t.fn(); } };
}

test('a file gone while the app runs: the list stays at first and goes after one more look 1 s later', () => {
    liveManager(({ manager, electron, env }) => {
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        const f = follower(env, manager, electron.window);
        fs.rmSync(env.CUSTOM_SPACES_DATEI);
        f.follow.onChange();
        assert.equal(manager.has('custom-eins'), true, 'unchanged at first');
        assert.deepEqual(sent, []);
        assert.deepEqual(f.timers().map((t) => t.ms), [1000]);
        f.run();
        assert.equal(manager.has('custom-eins'), false, 'removed after the second look');
        assert.equal(manager.has('custom-zwei'), false);
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].spaces.filter((s) => s.id.startsWith('custom-')), []);
        assert.deepEqual(f.timers(), []);

        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [customEntry()] }));
        f.follow.onChange();
        assert.equal(manager.has('custom-eins'), true, 'back again: read as usual');
        assert.deepEqual(f.timers(), []);
    });
});

test('a file gone and back before the second look changes nothing; a later change cancels the waiting look; close stops it', () => {
    liveManager(({ manager, electron, env }) => {
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        const f = follower(env, manager, electron.window);
        const content = fs.readFileSync(env.CUSTOM_SPACES_DATEI);
        fs.rmSync(env.CUSTOM_SPACES_DATEI);
        f.follow.onChange();
        assert.equal(f.timers().length, 1);
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, content);
        f.follow.onChange();
        assert.deepEqual(f.timers(), [], 'the later change cancels the waiting look');
        assert.equal(manager.has('custom-eins'), true);
        assert.deepEqual(sent, []);

        fs.rmSync(env.CUSTOM_SPACES_DATEI);
        f.follow.onChange();
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, content);
        f.run();
        assert.equal(manager.has('custom-eins'), true, 'back before the look: unchanged');
        assert.deepEqual(sent, []);

        fs.rmSync(env.CUSTOM_SPACES_DATEI);
        f.follow.onChange();
        f.follow.close();
        assert.deepEqual(f.timers(), [], 'nothing stays alive after close');
        f.follow.onChange();
        assert.deepEqual(f.timers(), []);
        assert.equal(manager.has('custom-eins'), true);
    });
});

test('an error halfway: the other ids are applied and the renderer still gets the current list', () => {
    liveManager(({ manager, electron, env, lines }) => {
        const { applyCustomSpacesChange } = require('./external-spaces');
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        const forget = manager._forgetView.bind(manager);
        manager._forgetView = (id) => { if (id === 'custom-eins') throw new TypeError('Geheimname'); forget(id); };
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [zweiEntry({ label: 'Zwei neu' }),
            customEntry({ id: 'custom-drei', label: 'Drei', url: 'http://127.0.0.1:6203/' })] }));
        const diff = applyCustomSpacesChange({ env, logger: { log() {} }, manager, mainWindow: electron.window });
        assert.deepEqual(diffOf(diff), { added: ['custom-drei'], removed: ['custom-eins'], changed: ['custom-zwei'] });
        assert.equal(manager.has('custom-drei'), true, 'the added one is there');
        assert.equal(manager.spaces.get('custom-zwei').label, 'Zwei neu', 'the changed one is updated');
        assert.ok(lines.some((l) => /custom-eins/.test(l) && /TypeError/.test(l)), 'id and error name are logged');
        assert.doesNotMatch(lines.join('\n'), /Geheimname/);
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].spaces.filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-zwei', 'custom-drei']);

        manager.refreshCustom = () => { throw new Error('ganz kaputt'); };
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [zweiEntry()] }));
        assert.throws(() => applyCustomSpacesChange({ env, logger: { log() {} }, manager, mainWindow: electron.window }));
        assert.equal(sent.length, 2, 'sent even when refreshCustom throws as a whole');
        assert.deepEqual(sent[1].spaces.filter((s) => s.id.startsWith('custom-')).map((s) => s.id), ['custom-zwei']);
        const f = follower(env, manager, electron.window);
        fs.writeFileSync(env.CUSTOM_SPACES_DATEI, JSON.stringify({ app: [] }));
        assert.doesNotThrow(() => f.follow.onChange(), 'the follower never throws');
        assert.equal(f.lines.length, 1);
        assert.doesNotMatch(f.lines[0], /ganz kaputt/);
    });
});

test('a replaced space is shown again only when its view really is on screen', () => {
    liveManager(({ manager, electron, change }) => {
        manager.show('custom-eins');
        const other = { webContents: {} };
        electron.window.setBrowserView(other); // another overlay took the window without telling this manager
        assert.equal(manager.visibleId, 'custom-eins');
        change(customEntry({ fassung: 'v3' }), zweiEntry());
        assert.equal(electron.window.view, other, 'the other overlay stays');
        assert.equal(electron.made.length, 1, 'no new view now');
        assert.equal(electron.made[0].closed, true, 'the old one is closed');
        assert.equal(manager.visibleId, null);
        assert.equal(manager.views.has('custom-eins'), false);
        manager.show('custom-eins');
        assert.equal(electron.made.length, 2, 'made on the next opening');

        manager.show('custom-zwei');
        electron.window.setBrowserView(other);
        change(customEntry({ fassung: 'v3' }));
        assert.equal(electron.window.view, other, 'a removal does not take the window from another overlay');
        assert.equal(manager.visibleId, null);
        assert.equal(manager.has('custom-zwei'), false);
    });
});

test('a line of the Python backend may not speak for the main process about external spaces', () => {
    const { pythonMayForward } = require('./external-spaces');
    for (const type of ['external_spaces_changed', 'external_space_nav', 'external_space_status']) {
        assert.equal(pythonMayForward({ type, spaces: [] }), false, type);
    }
    for (const message of [{ type: 'node_added' }, { type: 'anliegen_stand' }, { type: 'navigate_to_space' }, {}]) {
        assert.equal(pythonMayForward(message), true, JSON.stringify(message));
    }
    const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    const parse = main.indexOf('const message = JSON.parse(line);', main.indexOf("pythonProcess.stdout.on('data'"));
    assert.ok(parse > 0);
    assert.match(main.slice(parse, parse + 400), /if \(!pythonMayForward\(message\)\) \{[^}]*continue;\s*\}/);
    assert.ok(main.indexOf("mainWindow.webContents.send('python-message', message);", parse) > parse + 100);
});

test('reloadVisible keeps a page that shows on the page it is on; nothing when none is shown', () => {
    const electron = fakeElectron();
    const manager = salesManager(electron);
    const loads = [];
    manager._load = (id) => { loads.push(manager._targets(manager.spaces.get(id))[0].url); manager.views.get(id).result = { ok: true }; };
    assert.equal(manager.reloadVisible(), false);
    assert.equal(manager.ownsView(null), false);
    manager.show('sales');
    const view = electron.made[0];
    assert.equal(manager.ownsView(view), true);
    assert.equal(manager.ownsView({ webContents: {} }), false);
    assert.equal(manager.reloadVisible(), true);
    assert.equal(view.webContents.reloads, 1, 'the page itself is reloaded where it is');
    assert.deepEqual(loads, ['https://space.example.test/'], 'no fresh load');
    assert.equal(electron.made.length, 1, 'the same view');
    manager.hideAll();
    assert.equal(manager.reloadVisible(), false);
    assert.equal(manager.ownsView(view), false, 'a hidden view is not in front');
    assert.equal(view.webContents.reloads, 1);
});

test('reloadVisible on a status card or a failed load starts a fresh load at the start address', () => {
    const electron = fakeElectron();
    const manager = salesManager(electron);
    const loads = [];
    manager._load = (id) => { loads.push(manager._targets(manager.spaces.get(id))[0].url); manager.views.get(id).result = { ok: false }; };
    manager.show('sales');
    const view = electron.made[0];
    manager._landing.delete('sales');
    manager._wanted.set('sales', { target: 'https://space.example.test/liste', detour: '/anmelden' });
    assert.equal(manager.reloadVisible(), true);
    assert.deepEqual(loads, ['https://space.example.test/', 'https://space.example.test/'], 'the start address, checked again');
    assert.equal(manager._landing.has('sales'), true, 'a fresh load: its landing is watched again');
    assert.equal(manager._wanted.has('sales'), false);
    assert.equal(view.webContents.reloads, 0, 'a status card is not reloaded as a page');
    manager.views.get('sales').result = null;
    manager.reloadVisible();
    assert.equal(loads.length, 3, 'no result yet: a fresh load as well');
    assert.equal(view.webContents.reloads, 0);
});

test('reloadVisible of a space whose access ran out signs in again first, as show does', async () => {
    const electron = fakeElectron();
    let issued = 0;
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env: { EVENT_UI_URL: 'https://events.example.test/' },
        accessCookies: { 'events-dienst': async () => { issued++; return null; } }, now: () => 1000 * 1000,
    });
    const loads = [];
    manager._load = (id) => { loads.push(id); manager.views.get(id).result = { ok: true }; };
    manager.show('events');
    await manager.ready('events');
    assert.equal(issued, 1);
    const view = electron.made[0];
    manager._issued.set('events', { name: 'zugang', value: 'x', expirationDate: 2000 });
    assert.equal(manager.reloadVisible(), true);
    assert.equal(view.webContents.reloads, 1, 'access still valid: the page is reloaded where it is');
    assert.equal(issued, 1);
    manager._issued.set('events', { name: 'zugang', value: 'x', expirationDate: 10 });
    assert.equal(manager.reloadVisible(), true);
    await manager.ready('events');
    assert.equal(issued, 2, 'signed in again');
    assert.equal(manager._issued.has('events'), false);
    assert.deepEqual(loads, ['events', 'events']);
    assert.equal(view.webContents.reloads, 1, 'expired access: no plain reload');
});

test('a visible custom space: reloadVisible reloads its page, or loads it afresh after a status card', () => {
    liveManager(({ manager, electron, loads }) => {
        manager.show('custom-eins');
        assert.equal(manager.ownsView(electron.made[0]), true);
        assert.equal(manager.reloadVisible(), true);
        assert.equal(electron.made[0].webContents.reloads, 1);
        assert.deepEqual(loads, ['custom-eins']);
        manager.views.get('custom-eins').result = { ok: false };
        assert.equal(manager.reloadVisible(), true);
        assert.deepEqual(loads, ['custom-eins', 'custom-eins']);
        assert.equal(electron.made.length, 1);
    });
});

test('a view that broke after it had loaded is loaded afresh on the next show', () => {
    liveManager(({ manager, electron, loads, change }) => {
        manager.show('custom-eins');
        const handlers = electron.made[0].webContents.handlers;
        const entry = () => manager.views.get('custom-eins');
        entry().result = null;
        handlers['did-fail-load']({}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:6201/', true);
        assert.equal(Boolean(entry().broken), false, 'during the first load the overlay check decides');
        entry().result = { ok: true };
        handlers['did-fail-load']({}, -3, 'ERR_ABORTED', 'http://127.0.0.1:6201/', true);
        handlers['did-fail-load']({}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:6201/x', false);
        assert.equal(Boolean(entry().broken), false, 'an aborted load or a frame inside the page counts not');
        handlers['did-fail-load']({}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:6201/', true);
        assert.equal(entry().broken, true);
        assert.deepEqual(entry().result, { ok: true }, 'the result stays what the last load reported');
        manager.hideAll();
        manager.show('custom-eins');
        assert.deepEqual(loads, ['custom-eins', 'custom-eins'], 'loaded afresh');
        assert.equal(entry().broken, false, 'cleared by the fresh load');
        handlers['render-process-gone']({}, { reason: 'crashed' });
        assert.equal(entry().broken, true);
        assert.equal(manager.reloadVisible(), true);
        assert.equal(electron.made[0].webContents.reloads, 0, 'a broken page is not reloaded in place');
        assert.equal(loads.length, 3, 'but loaded afresh');
        handlers['render-process-gone']({}, { reason: 'crashed' });
        manager.show('custom-eins');
        assert.equal(loads.length, 4);

        change(customEntry({ fassung: 'v4' }), zweiEntry());
        assert.equal(loads.length, 5, 'the new view of the new version');
        handlers['render-process-gone']({}, { reason: 'crashed' });
        handlers['did-fail-load']({}, -102, '', 'http://127.0.0.1:6201/', true);
        assert.equal(Boolean(entry().broken), false, 'the closed view does not mark its successor');
    });
});

test('a broken mark keeps the bar and lets goTo load its path on the visible space', () => {
    const electron = fakeElectron();
    const manager = salesManager(electron);
    let loads = 0;
    manager._load = (id) => { loads++; manager.views.get(id).result = { ok: true }; };
    manager.show('sales');
    const view = electron.made[0];
    const loaded = [];
    view.webContents.loadURL = (url) => { loaded.push(url); };
    view.webContents.getURL = () => 'https://space.example.test/liste';
    view.webContents.canGoBack = () => true;
    view.webContents.handlers['did-fail-load']({}, -102, '', 'https://space.example.test/liste', true);
    assert.equal(manager.views.get('sales').broken, true);
    manager._reportBar('sales');
    assert.equal(manager.barShown, true, 'the bar with Zurueck stays');
    assert.equal(manager.goTo('sales', '/eintrag/7'), true);
    assert.deepEqual(loaded, ['https://space.example.test/eintrag/7'], 'the path is loaded now, not deferred');
    assert.equal(manager._pathOnOpen.has('sales'), false);
    manager.hideAll();
    manager.show('sales');
    assert.equal(loads, 1, 'the path load counts as a new load: the next show keeps the page');
});

test('several views on the window (getBrowserView refuses): a new fassung and a removal both take effect', () => {
    liveManager(({ manager, electron, change }) => {
        const preview = { webContents: {} };
        electron.window.getBrowserView = () => { throw new Error('mehrere Ansichten'); };
        electron.window.getBrowserViews = () => [electron.window.view, preview].filter(Boolean);
        manager.show('custom-eins');
        change(customEntry({ fassung: 'v5' }), zweiEntry());
        assert.equal(electron.made[0].closed, true, 'the old view is closed');
        assert.equal(electron.made.length, 2);
        assert.equal(electron.window.view, electron.made[1], 'the new version is on screen');
        assert.equal(manager.spaces.get('custom-eins').fassung, 'v5');
        assert.equal(manager.views.get('custom-eins').view, electron.made[1]);

        change(zweiEntry());
        assert.equal(electron.made[1].closed, true);
        assert.equal(manager.has('custom-eins'), false, 'the removed id is gone from the manager');
        assert.equal(manager.views.has('custom-eins'), false);
        assert.equal(manager.visibleId, null);

        manager.show('custom-zwei');
        electron.window.getBrowserViews = () => [preview];
        change(zweiEntry({ fassung: 'v2' }));
        assert.equal(electron.made[2].closed, true);
        assert.equal(electron.made.length, 3, 'not on the window: no new view now');
        assert.equal(manager.spaces.get('custom-zwei').fassung, 'v2');
        electron.window.getBrowserViews = () => { throw new Error('kaputt'); };
        manager.show('custom-zwei');
        assert.doesNotThrow(() => change(zweiEntry({ fassung: 'v3' })));
        assert.equal(manager.spaces.get('custom-zwei').fassung, 'v3');
        assert.equal(manager.views.has('custom-zwei'), false, 'the old view is gone in every case');
    });
});

test('an error in the view step of a change leaves the old space in place, not half the new one', () => {
    liveManager(({ manager, electron, change }) => {
        manager.show('custom-eins');
        const forget = manager._forgetView.bind(manager);
        manager._forgetView = () => { throw new TypeError('kaputt'); };
        change(customEntry({ fassung: 'v6' }), zweiEntry());
        assert.equal(manager.spaces.get('custom-eins').fassung, '', 'no half state: the old space stays');
        manager._forgetView = forget;
        assert.equal(electron.made.length >= 1, true);
    });
});

test('late events of a closed view do not reach the new view of the same space', () => {
    liveManager(({ manager, electron, change }) => {
        manager.show('custom-eins');
        const old = electron.made[0];
        change(customEntry({ fassung: 'v2' }), zweiEntry());
        const sent = [];
        electron.window.webContents.send = (channel, message) => sent.push(message);
        old.webContents.getURL = () => 'http://127.0.0.1:6201/alt';
        old.webContents.getActiveIndex = () => 3;
        old.webContents.handlers['did-navigate']({}, 'http://127.0.0.1:6201/alt');
        old.webContents.handlers['did-finish-load']();
        assert.deepEqual(sent, []);
        assert.equal(manager._places.has('custom-eins'), false);
    });
});

test('custom spaces log their id only; an existing space logs as before', async () => {
    await withCustomFile({ app: [customEntry({ label: 'Geheimname' })] }, async (env) => {
        const lines = [];
        const logger = { log: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)) };
        const electron = fakeElectron();
        const manager = new ExternalSpaceManager(electron.window, {
            BrowserView: electron.BrowserView, shell: electron.shell, logger, env: { ...env, SALES_UI_URL: 'https://sales.example.test/' },
            overlayDeps: { logger, fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } },
        });
        let loading;
        const original = manager._load.bind(manager);
        manager._load = (id) => { loading = original(id); return loading; };
        manager.show('custom-eins');
        await loading;
        const view = electron.made[electron.made.length - 1];
        view.webContents.loadURL = async () => { throw new Error('http://127.0.0.1:6201/ Geheimname'); };
        await manager._load('custom-eins');
        const text = lines.join('\n');
        assert.match(text, /custom-eins shown/);
        assert.match(text, /\[Overlay\] custom-eins nicht verfuegbar – nicht erreichbar \(ECONNREFUSED\)/);
        assert.doesNotMatch(text, /Geheimname|Eins|6201|127\.0\.0\.1/);

        lines.length = 0;
        manager._load = () => { manager.views.get('sales').result = { ok: true }; };
        manager.show('sales');
        assert.deepEqual(lines, ['[ExternalSpaces] Sales shown']);
    });
});

test('a new window opens in the browser only for http and https, for every space', () => {
    const electron = fakeElectron();
    const opened = [];
    let open;
    electron.BrowserView.prototype; // the fake view records its handler through setWindowOpenHandler below
    const manager = salesManager(electron, {});
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    manager._shellOpened = opened;
    manager.shell = { openExternal: (url) => opened.push(url) };
    manager.show('sales');
    open = electron.made[0].windowOpen;
    assert.equal(typeof open, 'function');
    for (const bad of ['file:///C:/x.html', 'ms-msdt:x', 'javascript:1', 'data:text/html,x', 'kein url', '']) {
        assert.deepEqual(open({ url: bad }), { action: 'deny' }, bad);
    }
    assert.deepEqual(opened, []);
    assert.deepEqual(open({ url: 'https://example.invalid/' }), { action: 'deny' });
    assert.deepEqual(opened, ['https://example.invalid/']);
});

test('a server redirect to another origin is held back like a navigation, for custom spaces and spaces with a key', () => {
    const check = (manager, electron, id, own, foreign) => {
        manager._load = (key) => { manager.views.get(key).result = { ok: true }; };
        manager.show(id);
        const view = electron.made[electron.made.length - 1];
        const redirect = view.webContents.handlers['will-redirect'];
        assert.equal(typeof redirect, 'function');
        const go = (url) => { let stopped = false; redirect({ preventDefault: () => { stopped = true; } }, url); return stopped; };
        assert.equal(go(own), false);
        assert.equal(go(foreign), true);
    };
    withCustomFile({ app: [customEntry()] }, (env) => {
        const electron = fakeElectron();
        const opened = [];
        check(customManager(electron, env, { shell: { openExternal: (u) => opened.push(u) } }), electron, 'custom-eins',
            'http://127.0.0.1:6201/weiter', 'https://fremd.example.test/');
        assert.deepEqual(opened, ['https://fremd.example.test/']);
    });
    const electron = fakeElectron();
    check(new ExternalSpaceManager(electron.window, { BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} },
        env: { MARKETING_UI_URL: 'https://marketing.example.test:8460/mockup/', MARKETING_UI_KEY: 'erfunden-456' } }), electron, 'marketing',
        'https://marketing.example.test:8460/x', 'https://fremd.example.test/');
    // a space without key and not custom keeps free navigation
    const plain = salesManager(electron);
    plain._load = (id) => { plain.views.get(id).result = { ok: true }; };
    plain.show('sales');
    assert.equal(electron.made[electron.made.length - 1].webContents.handlers['will-redirect'], undefined);
});

// ---- Abrechnung: the chat column with the agent "abrechnung" (Pipeline Teil C, Aufgabe 8) ----

const { pathToFileURL } = require('node:url');

/** A window that holds several views, as Electron's: setBrowserView replaces all, addBrowserView adds one on top. */
function columnElectron(width = 1200) {
    const electron = fakeElectron();
    class ColumnView extends electron.BrowserView {
        constructor(options) {
            super(options);
            this.url = '';
            this.css = [];
            this.webContents.loadFile = (file) => { this.file = file; this.url = pathToFileURL(file).href; return Promise.resolve(); };
            this.webContents.getURL = () => this.url;
            this.webContents.insertCSS = (css) => { this.css.push(css); return Promise.resolve(); };
        }
    }
    const opened = [];
    const window = {
        views: [], on() {}, isDestroyed: () => false, webContents: { send() {} },
        setBrowserView(view) { this.views = view ? [view] : []; },
        addBrowserView(view) { if (!this.views.includes(view)) this.views.push(view); },
        removeBrowserView(view) { this.views = this.views.filter((v) => v !== view); },
        getBrowserViews() { return [...this.views]; },
        getContentBounds: () => ({ width, height: 900 }),
    };
    return { BrowserView: ColumnView, shell: { openExternal: (url) => opened.push(url) }, window, made: electron.made, opened };
}

function columnManager(electron, env = { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', SALES_UI_URL: 'https://sales.example.test/' }, erlaubt = () => ['abrechnung', 'sales', 'orders']) {
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} }, env, erlaubt, bearer: () => 'a1', marke: () => HEIM_MARKE,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    return manager;
}

test('abrechnung has a chat column', async () => {
    const entry = EXTERNAL_SPACES.find((s) => s.id === 'abrechnung');
    assert.deepEqual(entry.chat, { seite: 'abrechnung-chat/index.html', preload: 'abrechnung-chat-preload.js', breite: 380, nurHeimMarke: true });

    const electron = columnElectron(1200);
    const manager = columnManager(electron);
    assert.equal(manager.show('abrechnung'), true);
    const views = electron.window.getBrowserViews();
    assert.equal(views.length, 2, 'the page of the service and the column');
    const [page, chat] = views;
    assert.equal(page.options.webPreferences.partition, 'persist:space-abrechnung');
    assert.equal(chat.options.webPreferences.partition, 'persist:space-abrechnung-chat');
    assert.deepEqual(page.bounds, { x: 0, y: 75, width: 820, height: 825 });
    assert.deepEqual(chat.bounds, { x: 820, y: 75, width: 380, height: 825 });

    assert.equal(page.options.webPreferences.preload, undefined, 'the page of the service gets no bridge');
    assert.deepEqual(chat.options.webPreferences, {
        partition: 'persist:space-abrechnung-chat', contextIsolation: true, nodeIntegration: false, sandbox: true,
        preload: path.join(__dirname, 'abrechnung-chat-preload.js'),
    });
    assert.equal(chat.file, path.join(__dirname, 'abrechnung-chat', 'index.html'));
    assert.equal(chat.hooks.length, 0, 'the column sends no sign-in anywhere');

    // the column stays on its file and opens no window, not even in the browser
    const navigate = (url) => { let stopped = false; chat.webContents.handlers['will-navigate']({ preventDefault() { stopped = true; } }, url); return stopped; };
    assert.equal(navigate('https://fremd.example.test/'), true);
    assert.equal(navigate(pathToFileURL(path.join(__dirname, 'main.js')).href), true);
    assert.equal(navigate('https://abrechnung.example.test/'), true);
    assert.deepEqual(chat.windowOpen({ url: 'https://fremd.example.test/' }), { action: 'deny' });
    assert.deepEqual(electron.opened, []);

    // the VibeMind look with the colour of the tab (0x4db6ac)
    chat.webContents.handlers['did-finish-load']();
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(chat.css.join('\n'), /--space-accent-rgb: 77,182,172;/);

    // below the bar both move down; Ctrl+R in the column belongs to the tab
    manager.barShown = true;
    manager._updateBounds();
    assert.deepEqual(page.bounds, { x: 0, y: 103, width: 820, height: 797 });
    assert.deepEqual(chat.bounds, { x: 820, y: 103, width: 380, height: 797 });
    assert.equal(manager.ownsView(chat), true);
    // typed inside the column, Ctrl+R reloads the column only (space-reload.js asks ownsColumn first)
    assert.equal(manager.ownsColumn(chat), true);
    assert.equal(manager.ownsColumn(page), false);
    assert.equal(manager.ownsColumn(null), false);

    manager.hideAll();
    assert.deepEqual(electron.window.getBrowserViews(), []);
    assert.equal(manager.ownsColumn(chat), false, 'off screen: no column');

    // another tab takes the whole width; back on Abrechnung the column is the same view again
    manager.show('sales');
    assert.equal(electron.window.getBrowserViews().length, 1);
    assert.equal(electron.window.getBrowserViews()[0].bounds.width, 1200);
    const made = electron.made.length;
    manager.show('abrechnung');
    assert.deepEqual(electron.window.getBrowserViews(), [page, chat]);
    assert.equal(electron.made.length, made, 'no new view');
});

test('ownsChat only for the chat view', () => {
    const electron = columnElectron();
    const manager = columnManager(electron);
    assert.equal(manager.ownsChat('abrechnung', {}), false, 'no column yet');
    manager.show('abrechnung');
    const [page, chat] = electron.window.getBrowserViews();
    manager.show('orders');
    const orders = electron.window.getBrowserViews()[0];
    orders.url = pathToFileURL(path.join(__dirname, 'auftraege', 'index.html')).href; // a page of the app, as the column
    assert.equal(manager.ownsPage('orders', orders.webContents), true);

    assert.equal(manager.ownsChat('abrechnung', chat.webContents), true);
    assert.equal(manager.ownsChat('abrechnung', page.webContents), false, 'the page of the service');
    assert.equal(manager.ownsChat('abrechnung', orders.webContents), false, 'the page of Aufträge');
    assert.equal(manager.ownsChat('orders', orders.webContents), false, 'Aufträge has no column');
    assert.equal(manager.ownsChat('orders', chat.webContents), false);
    assert.equal(manager.ownsChat('abrechnung', null), false);
    assert.equal(manager.ownsChat('gibt-es-nicht', chat.webContents), false);
    chat.url = 'https://abrechnung.example.test/';
    assert.equal(manager.ownsChat('abrechnung', chat.webContents), false, 'a column led to https');
});

test('a custom space cannot bring a chat', () => {
    const chat = { seite: 'abrechnung-chat/index.html', preload: 'abrechnung-chat-preload.js', breite: 380 };
    withCustomFile({ app: [customEntry({ chat }), customEntry({ id: 'abrechnung', url: 'http://127.0.0.1:6202/', chat })] }, (env) => {
        const custom = resolveSpaces(env, { log() {} }).filter((s) => s.custom);
        assert.deepEqual(custom.map((s) => s.id), ['custom-eins'], 'the id "abrechnung" is taken');
        assert.equal('chat' in custom[0], false);

        const electron = columnElectron();
        const manager = columnManager(electron, env, () => null);
        manager.spaces.get('custom-eins').chat = chat; // even a chat that got in later is not built
        assert.equal(manager.show('custom-eins'), true);
        assert.equal(electron.window.getBrowserViews().length, 1);
        assert.equal(electron.made.length, 1);
        assert.equal(electron.made[0].options.webPreferences.preload, undefined);
        assert.equal(manager.ownsChat('custom-eins', electron.made[0].webContents), false);
    });
});

test('main process: the chat of Abrechnung only answers its own column', () => {
    const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    assert.ok(main.includes("externalSpaces.has('abrechnung') && externalSpaces.ownsChat('abrechnung', event.sender)"), 'the condition, word for word');
    for (const channel of ['abrechnung:chat-state', 'abrechnung:chat-send']) {
        const at = main.indexOf(`ipcMain.handle('${channel}'`);
        assert.ok(at > 0, channel);
        const handler = main.slice(at, main.indexOf(';\n', at));
        assert.ok(handler.includes('fromAbrechnungChat(event)'), channel);
        assert.ok(handler.includes("{ ok: false, error: 'Nicht erlaubt.' }"), channel);
    }
    const send = main.slice(main.indexOf("ipcMain.handle('abrechnung:chat-send'"));
    assert.ok(send.slice(0, send.indexOf(';\n')).includes("require('./abrechnung-chat').nachrichtFehler(text) || abrechnungChatOf().send(text)"),
        'the main process checks the sentence itself before it goes to the agent');
    assert.match(main, /const abrechnungChatLog = \(line\) => require\('\.\/protokoll-datei'\)\.protokollZeile\('info', line\);/,
        'the log goes to the log file only, without console.log');
    assert.match(main, /require\('\.\/abrechnung-chat'\)\.createAbrechnungChat\(\{ env: process\.env, log: abrechnungChatLog \}\)/);
    assert.ok(main.indexOf("ipcMain.handle('abrechnung:chat-state'") > main.indexOf("ipcMain.handle('orders:pm-chat-send'"), 'next to the handlers of Aufträge');
});

// ---- Marken (Welle 1a, Fix-Runde 1): the Abrechnung column talks to an agent that knows no brand, so it is
//      there only for the home brand (vibemind); a switch takes it off screen and brings a fresh one back ----

function markenSpalte(slug) {
    const electron = columnElectron(1200);
    const state = { slug };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: electron.shell, logger: { log() {} },
        env: { ABRECHNUNG_UI_URL: 'https://abrechnung.example.test/', SALES_UI_URL: 'https://sales.example.test/' },
        erlaubt: () => ['abrechnung', 'sales'], bearer: () => 'a1', marke: () => state.slug,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    return { electron, manager, state };
}

test('the Abrechnung column only for the home brand: on another brand no column, and its chat is refused', () => {
    const b = markenSpalte('markeb');
    assert.equal(b.manager.show('abrechnung'), true, 'the page of the service follows the brand by its header');
    const views = b.electron.window.getBrowserViews();
    assert.equal(views.length, 1, 'no column');
    assert.equal(b.electron.made.length, 1, 'no column view is even made');
    assert.equal(views[0].bounds.width, 1200, 'the page takes the whole width');
    assert.equal(b.manager.ownsChat('abrechnung', views[0].webContents), false, 'abrechnung:chat-send asks this: refused');

    for (const slug of ['vibemind', '']) {
        const v = markenSpalte(slug);
        v.manager.show('abrechnung');
        const [page, chat] = v.electron.window.getBrowserViews();
        assert.ok(chat, `column on ${slug || 'no brand'}`);
        assert.equal(v.manager.ownsChat('abrechnung', chat.webContents), true);
        assert.equal(page.bounds.width, 820);
    }
});

test('a brand switch takes the column off screen; back on the home brand a fresh column, no transcript of before', () => {
    const { electron, manager, state } = markenSpalte('vibemind');
    manager.show('abrechnung');
    const [page, alt] = electron.window.getBrowserViews();
    assert.equal(manager.ownsChat('abrechnung', alt.webContents), true);

    state.slug = 'markeb';
    manager.neuLadenMarkenfaehig();
    assert.deepEqual(electron.window.getBrowserViews(), [page], 'the column is off screen');
    assert.equal(alt.closed, true, 'and closed: its transcript is gone');
    assert.equal(manager.ownsChat('abrechnung', alt.webContents), false);
    assert.equal(page.bounds.width, 1200, 'the page takes the whole width');

    state.slug = 'vibemind';
    manager.neuLadenMarkenfaehig();
    const [seite, neu] = electron.window.getBrowserViews();
    assert.equal(seite, page);
    assert.ok(neu && neu !== alt, 'a fresh column, not the old one');
    assert.equal(neu.file, path.join(__dirname, 'abrechnung-chat', 'index.html'));
    assert.equal(manager.ownsChat('abrechnung', neu.webContents), true);
    assert.deepEqual(neu.bounds, { x: 820, y: 75, width: 380, height: 825 });

    // a column off screen (another tab open) is closed on a switch too; the next opening makes a fresh one
    manager.show('sales');
    state.slug = 'markeb';
    manager.neuLadenMarkenfaehig();
    assert.equal(neu.closed, true);
    state.slug = 'vibemind';
    manager.neuLadenMarkenfaehig();
    manager.show('abrechnung');
    const spalte = electron.window.getBrowserViews()[1];
    assert.ok(spalte && spalte !== neu && spalte !== alt);
    assert.equal(electron.window.getBrowserViews().length, 2);
});
