const test = require('node:test');
const assert = require('node:assert/strict');

const { NUR_HEIMMARKE, heimGesperrt, verborgeneBereiche } = require('./zugang-bereiche');
const { describeForRenderer, allSpaceIds, ExternalSpaceManager } = require('./external-spaces');
const { beiAenderung, erlaubnis } = require('./anmeldung-start');
const { HEIM_MARKE } = require('./custom-spaces');

test('Aufträge: with the sign-in on only on the home brand, with it off as before', () => {
    assert.deepEqual([...NUR_HEIMMARKE], ['orders']);
    assert.equal(heimGesperrt('orders', ['orders'], HEIM_MARKE), false);
    assert.equal(heimGesperrt('orders', ['orders'], 'markeb'), true);
    assert.equal(heimGesperrt('orders', ['orders'], ''), true, 'no brand known: closed');
    assert.equal(heimGesperrt('orders', null, ''), false, 'sign-in off');
    assert.equal(heimGesperrt('sales', ['sales'], 'markeb'), false);
    assert.equal(heimGesperrt('custom-eins', ['custom-eins'], 'markeb'), false);
});

test('neither the page nor the switches name Aufträge on another brand', () => {
    const ids = (erlaubt, marke) => describeForRenderer({}, erlaubt, marke).map((s) => s.id);
    assert.deepEqual(ids(['orders', 'sales'], 'markeb'), ['sales']);
    assert.deepEqual(ids(['orders', 'sales'], HEIM_MARKE), ['sales', 'orders']);
    assert.deepEqual(ids(['sales'], HEIM_MARKE), ['sales'], 'the home brand alone grants nothing');
    assert.ok(ids(null, '').includes('orders'));
    const alle = ['ideas', 'orders', 'verwaltung'];
    // an admin of another brand: Organisation yes, Aufträge no
    assert.deepEqual(verborgeneBereiche({}, ['ideas', 'orders', 'verwaltung'], alle, 'markeb'), ['clawport', 'orders']);
    assert.deepEqual(verborgeneBereiche({}, ['ideas', 'orders', 'verwaltung'], alle, HEIM_MARKE), ['clawport']);
});

/** A window that holds one view, and views that note when they are closed. */
function fakeElectron() {
    const made = [];
    class BrowserView {
        constructor() {
            this.closed = false;
            this.webContents = {
                on() {}, setWindowOpenHandler() {}, insertCSS: () => Promise.resolve(),
                session: { webRequest: { onBeforeSendHeaders() {} } },
                isDestroyed: () => this.closed, close: () => { this.closed = true; },
            };
            made.push(this);
        }
        setBounds() {}
        setBackgroundColor() {}
    }
    const sent = [];
    const window = {
        view: null, on() {}, isDestroyed: () => false, webContents: { send: (...args) => sent.push(args) },
        setBrowserView(view) { this.view = view; },
        getBrowserView() { return this.view; },
        getContentBounds: () => ({ width: 1200, height: 900 }),
    };
    return { BrowserView, window, made, sent };
}

function aufbau({ slug = HEIM_MARKE, erlaubt = () => ['orders', 'sales'] } = {}) {
    const electron = fakeElectron();
    const state = { slug };
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: {}, logger: { log() {} },
        env: { SALES_UI_URL: 'https://sales.example.test/' }, erlaubt, marke: () => state.slug,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    return { electron, manager, state };
}

test('a brand switch closes and forgets Aufträge, on screen or not', () => {
    // on screen
    const { electron, manager, state } = aufbau();
    assert.equal(manager.show('orders'), true);
    assert.equal(manager.closeDisallowed(), null, 'the home brand: stays');
    const alt = manager.views.get('orders').view;
    assert.equal(electron.window.view, alt);
    state.slug = 'markeb';
    assert.equal(manager.closeDisallowed(), 'orders');
    assert.equal(manager.views.has('orders'), false);
    assert.equal(alt.closed, true);
    assert.equal(manager.visibleId, null);
    assert.equal(electron.window.view, null, 'off the window');

    // no way in on the other brand, and no new view
    const made = electron.made.length;
    assert.equal(manager.has('orders'), false);
    assert.equal(manager.show('orders'), false);
    assert.equal(electron.made.length, made);

    // back on the home brand: a new view
    state.slug = HEIM_MARKE;
    assert.equal(manager.show('orders'), true);
    const neu = manager.views.get('orders').view;
    assert.notEqual(neu, alt);
    assert.equal(neu.closed, false);

    // open, but another space on screen: that one stays
    manager.show('sales');
    state.slug = 'markeb';
    assert.equal(manager.closeDisallowed(), null);
    assert.equal(manager.visibleId, 'sales');
    assert.equal(electron.window.view, manager.views.get('sales').view);
    assert.equal(manager.views.get('sales').view.closed, false);
    assert.equal(manager.views.has('orders'), false);
    assert.equal(neu.closed, true);

    // the sign-in off: nothing is closed
    const aus = aufbau({ slug: '', erlaubt: () => null });
    assert.equal(aus.manager.show('orders'), true);
    assert.equal(aus.manager.closeDisallowed(), null);
    assert.equal(aus.manager.visibleId, 'orders');
    assert.equal(aus.manager.views.get('orders').view.closed, false);
});

test('the brand switch of the session reaches Aufträge: page told, view gone', () => {
    const bild = (slug) => ({
        stufe: 'angemeldet', mail: 'ada@example.invalid', organisation: { slug, name: slug }, organisationen: [],
        bereiche: ['ideas', 'orders', 'sales'], meldung: '',
    });
    const sitzung = { jetzt: bild(HEIM_MARKE), beobachter: [] };
    sitzung.zustand = () => sitzung.jetzt;
    sitzung.beobachten = (fn) => { sitzung.beobachter.push(fn); return () => {}; };
    sitzung.melde = (neu) => { sitzung.jetzt = neu; for (const fn of sitzung.beobachter) fn(neu); };
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'orders', 'sales']);

    const electron = fakeElectron();
    const manager = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: {}, logger: { log() {} }, env: {},
        erlaubt: () => grenze.liste(), marke: () => sitzung.zustand().organisation.slug,
    });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    beiAenderung({
        sitzung, app: { relaunch() {}, quit() {} }, erlaubnis: grenze, hauptfenster: () => electron.window,
        externe: () => manager, env: {}, alle: () => allSpaceIds({}),
    });
    assert.equal(manager.show('orders'), true);
    const alt = manager.views.get('orders').view;

    sitzung.melde(bild('markeb'));
    const schalter = electron.sent.map(([, nachricht]) => nachricht).filter((n) => n.type === 'space_switches_changed');
    assert.equal(schalter.length, 1);
    assert.ok(schalter[0].hidden.includes('orders'));
    assert.ok(!schalter[0].hidden.includes('sales'), 'the other spaces stay');
    assert.equal(manager.views.has('orders'), false);
    assert.equal(alt.closed, true);
    assert.equal(manager.visibleId, null);
});
