const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { gruppeVon, LEISTE_HOEHE } = require('./verwaltung-gruppe');
const { describeForRenderer, EXTERNAL_SPACES, ExternalSpaceManager } = require('./external-spaces');
const { HEIM_MARKE } = require('./custom-spaces');

test('the group Verwaltung: four sub-pages in this order, the ids stay', () => {
    const seiten = ['verwaltung', 'orders', 'abrechnung', 'portfolio'].map(gruppeVon);
    assert.deepEqual(seiten.map((g) => g.seite), ['Organisation', 'Aufträge', 'Angebote und Verträge', 'Portfolio']);
    assert.deepEqual(seiten.map((g) => g.platz), [0, 1, 2, 3]);
    for (const g of seiten) assert.deepEqual([g.id, g.label, g.icon], ['verwaltung', 'Verwaltung', '\u{1F511}']);
    for (const id of ['sales', 'ideas', 'custom-eins', '', undefined, 'toString']) assert.equal(gruppeVon(id), null);
});

test('the page learns the group of the four spaces and of no other', () => {
    const offen = describeForRenderer({}, null, '');
    assert.deepEqual(offen.filter((s) => 'gruppe' in s).map((s) => s.id), ['orders', 'abrechnung', 'portfolio']);
    for (const s of offen.filter((e) => 'gruppe' in e)) assert.deepEqual(s.gruppe, gruppeVon(s.id));
    assert.equal(offen.some((s) => s.id === 'verwaltung'), false, 'sign-in off: no Organisation');
    // the space keeps its own name; only the sub-page is called otherwise
    assert.equal(offen.find((s) => s.id === 'abrechnung').label, EXTERNAL_SPACES.find((s) => s.id === 'abrechnung').label);

    const fremd = describeForRenderer({}, ['verwaltung', 'orders'], 'markeb');
    assert.deepEqual(fremd.map((s) => s.id), ['verwaltung']);
    assert.equal(fremd[0].gruppe.seite, 'Organisation');
});

/** A manager on a window of 1400 x 900, and the bounds of the page of a space once it is shown. */
function aufbau({ env = {}, erlaubt = () => null, marke = () => '' } = {}) {
    class BrowserView {
        constructor() {
            this.webContents = {
                on() {}, setWindowOpenHandler() {}, insertCSS: () => Promise.resolve(), isDestroyed: () => false,
                session: { webRequest: { onBeforeSendHeaders() {} } },
            };
        }
        setBounds(bounds) { this.bounds = bounds; }
        setBackgroundColor() {}
    }
    const window = {
        view: null, on() {}, isDestroyed: () => false, webContents: { send() {} },
        setBrowserView(view) { this.view = view; },
        getBrowserView() { return this.view; },
        getContentBounds: () => ({ width: 1400, height: 900 }),
    };
    const manager = new ExternalSpaceManager(window, { BrowserView, shell: {}, logger: { log() {} }, env, erlaubt, marke });
    manager._load = (id) => { manager.views.get(id).result = { ok: true }; };
    const flaeche = (id) => {
        assert.equal(manager.show(id), true, id);
        return manager.views.get(id).view.bounds;
    };
    return { manager, flaeche };
}

test('the view of a sub-page starts below the bar of the group', () => {
    assert.equal(LEISTE_HOEHE, 34);
    const { manager, flaeche } = aufbau({ env: { SALES_UI_URL: 'https://sales.example.test/' } });
    assert.deepEqual(flaeche('orders'), { x: 0, y: 109, width: 1400, height: 791 });
    assert.deepEqual(flaeche('sales'), { x: 0, y: 75, width: 1400, height: 825 });
    assert.deepEqual(flaeche('orders'), { x: 0, y: 109, width: 1400, height: 791 }, 'and again on the way back');

    // with the bar "Zurück" and "Start" below it
    manager.barShown = true;
    manager._updateBounds();
    assert.deepEqual(manager.views.get('orders').view.bounds, { x: 0, y: 137, width: 1400, height: 763 });
});

test('the bar has its place also when only one sub-page is allowed', () => {
    const { flaeche } = aufbau({ erlaubt: () => ['orders'], marke: () => HEIM_MARKE });
    assert.deepEqual(flaeche('orders'), { x: 0, y: 109, width: 1400, height: 791 });
});

test('a custom space keeps its whole area', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-gruppe-'));
    try {
        const file = path.join(dir, 'custom-spaces.json');
        fs.writeFileSync(file, JSON.stringify({ app: [{ id: 'custom-eins', label: 'Eins', icon: '\u{1F9EA}', color: '#7c3aed', url: 'http://127.0.0.1:6201/' }] }));
        const { flaeche } = aufbau({ env: { CUSTOM_SPACES_DATEI: file } });
        assert.deepEqual(flaeche('custom-eins'), { x: 0, y: 75, width: 1400, height: 825 });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
