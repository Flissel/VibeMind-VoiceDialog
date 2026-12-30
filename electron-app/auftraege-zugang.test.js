const test = require('node:test');
const assert = require('node:assert/strict');

const { NUR_HEIMMARKE, heimGesperrt, verborgeneBereiche } = require('./zugang-bereiche');
const { describeForRenderer, allSpaceIds, ExternalSpaceManager } = require('./external-spaces');
const { beiAenderung, erlaubnis } = require('./anmeldung-start');
const { HEIM_MARKE } = require('./custom-spaces');
const { registerOrders } = require('./orders-ipc');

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
                getURL: () => 'file:///app/auftraege/index.html',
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

    // back on the home brand: the page hears of it, and the entry opens with a new view
    sitzung.melde(bild(HEIM_MARKE));
    const letzte = electron.sent.map(([, nachricht]) => nachricht).filter((n) => n.type === 'space_switches_changed');
    assert.equal(letzte.length, 2);
    assert.ok(!letzte[1].hidden.includes('orders'));
    assert.equal(manager.show('orders'), true);
    const neu = manager.views.get('orders').view;
    assert.notEqual(neu, alt);
    assert.equal(neu.closed, false);
});

// ---- the four handlers of the page (orders-ipc.js) ----

const NEIN = {
    'orders:read': { sections: [] },
    'orders:pm-project': { ok: false, text: 'Nicht erlaubt.' },
    'orders:pm-chat-state': { aktiv: false, text: '' },
    'orders:pm-chat-send': { ok: false, text: 'Nicht erlaubt.' },
};
const KANAELE = Object.keys(NEIN);
const JA = {
    'orders:read': { sections: [{ id: 'pm' }] },
    'orders:pm-project': { ok: true, projekt: { slug: 'demo' } },
    'orders:pm-chat-state': { aktiv: true, text: '' },
    'orders:pm-chat-send': { ok: true, antwort: 'Gern.' },
};
const KEIN_RUF = { lesen: [], projekt: [], stand: 0, senden: [], projektGebaut: 0, chatGebaut: 0 };

/**
 * The handlers on a stand-in of ipcMain, with a reader, a project and a chat that note what they are asked.
 * `warten`: what the three slow ones return instead of their answer.
 */
function handler(externalSpaces, { warten } = {}) {
    const kanaele = new Map();
    const rufe = structuredClone(KEIN_RUF);
    const antwort = (kanal) => (warten ? warten() : Promise.resolve(JA[kanal]));
    registerOrders({
        ipcMain: { handle: (name, fn) => { assert.ok(!kanaele.has(name), name); kanaele.set(name, fn); } },
        externalSpaces,
        readOrders: (frage) => { rufe.lesen.push(frage); return antwort('orders:read'); },
        createPmProject: () => {
            rufe.projektGebaut += 1;
            return (slug) => { rufe.projekt.push(slug); return antwort('orders:pm-project'); };
        },
        createPmChat: () => {
            rufe.chatGebaut += 1;
            return {
                state: () => { rufe.stand += 1; return JA['orders:pm-chat-state']; },
                send: (text) => { rufe.senden.push(text); return antwort('orders:pm-chat-send'); },
            };
        },
    });
    assert.deepEqual([...kanaele.keys()].sort(), [...KANAELE].sort());
    return { rufe, frage: async (kanal, sender, wert) => kanaele.get(kanal)({ sender }, wert) };
}

const seite = (manager) => manager.views.get('orders').view.webContents;

test('the modules export what the handlers load when nothing is handed in', () => {
    assert.equal(typeof require('./orders-data').readOrders, 'function');
    const { createPmProject, createPmChat } = require('./pm-data');
    assert.equal(typeof createPmProject, 'function');
    assert.equal(typeof createPmChat, 'function');
});

test('the four handlers answer the page of Aufträge on the home brand', async () => {
    const { manager } = aufbau();
    manager.show('orders');
    const { rufe, frage } = handler(() => manager);
    const sender = seite(manager);
    assert.deepEqual(rufe, KEIN_RUF, 'nothing is built before the first call');
    for (const teil of ['pm', 'alles', undefined]) {
        assert.deepEqual(await frage('orders:read', sender, teil), JA['orders:read']);
    }
    assert.deepEqual(rufe.lesen, [{ teil: 'pm' }, { teil: undefined }, { teil: undefined }]);
    for (let runde = 0; runde < 2; runde += 1) {
        assert.deepEqual(await frage('orders:pm-project', sender, 'demo'), JA['orders:pm-project']);
        assert.deepEqual(await frage('orders:pm-chat-state', sender), JA['orders:pm-chat-state']);
        assert.deepEqual(await frage('orders:pm-chat-send', sender, 'Hallo'), JA['orders:pm-chat-send']);
    }
    assert.deepEqual(rufe.projekt, ['demo', 'demo']);
    assert.deepEqual(rufe.senden, ['Hallo', 'Hallo']);
    assert.equal(rufe.stand, 2);
    assert.equal(rufe.projektGebaut, 1, 'one reader for all calls');
    assert.equal(rufe.chatGebaut, 1, 'one chat for all calls');
});

test('on another brand all four refuse, also for the page itself', async () => {
    const { manager, state } = aufbau();
    manager.show('orders');
    const { rufe, frage } = handler(() => manager);
    const sender = seite(manager);
    state.slug = 'markeb';
    assert.equal(manager.ownsPage('orders', sender), true, 'the view is still there');
    for (const kanal of KANAELE) assert.deepEqual(await frage(kanal, sender, 'pm'), NEIN[kanal], kanal);
    assert.deepEqual(rufe, KEIN_RUF);
});

test('an answer that arrives after the switch is dropped', async () => {
    for (const kanal of ['orders:read', 'orders:pm-project', 'orders:pm-chat-send']) {
        for (const ausgang of ['antwort', 'fehler']) {
            const { manager, state } = aufbau();
            manager.show('orders');
            const offen = Promise.withResolvers();
            const { rufe, frage } = handler(() => manager, { warten: () => offen.promise });
            const antwort = frage(kanal, seite(manager), 'demo');
            assert.equal(rufe.lesen.length + rufe.projekt.length + rufe.senden.length, 1, `${kanal} is on its way`);
            state.slug = 'markeb';
            if (ausgang === 'antwort') offen.resolve(JA[kanal]);
            else offen.reject(new Error('Einzelheit'));
            assert.deepEqual(await antwort, NEIN[kanal], `${kanal}, ${ausgang}`);
        }
    }
});

test('an error reaches the page while it may ask', async () => {
    const { manager } = aufbau();
    manager.show('orders');
    const { frage } = handler(() => manager, { warten: () => Promise.reject(new Error('Einzelheit')) });
    for (const kanal of ['orders:read', 'orders:pm-project', 'orders:pm-chat-send']) {
        await assert.rejects(frage(kanal, seite(manager), 'demo'), /Einzelheit/, kanal);
    }
});

test('with the sign-in off all four answer as before', async () => {
    const { manager } = aufbau({ slug: null, erlaubt: () => null });
    manager.show('orders');
    const { frage } = handler(() => manager);
    for (const kanal of KANAELE) assert.deepEqual(await frage(kanal, seite(manager), 'demo'), JA[kanal], kanal);
});

test('another sender or no manager is refused', async () => {
    const { manager } = aufbau();
    manager.show('orders');
    manager.show('sales');
    const mit = handler(() => manager);
    const ohne = handler(() => null);
    const andere = [manager.views.get('sales').view.webContents, { getURL: () => 'file:///app/auftraege/index.html' }, undefined];
    for (const kanal of KANAELE) {
        for (const sender of andere) assert.deepEqual(await mit.frage(kanal, sender, 'demo'), NEIN[kanal], kanal);
        assert.deepEqual(await ohne.frage(kanal, seite(manager), 'demo'), NEIN[kanal], kanal);
    }
    assert.deepEqual(mit.rufe, KEIN_RUF);
    assert.deepEqual(ohne.rufe, KEIN_RUF);
});
