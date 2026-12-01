const test = require('node:test');
const assert = require('node:assert/strict');
const { bellView, barView, reachableOf, install } = require('./renderer/glocke');

const item = (over = {}) => ({ id: 'q-1', space: 'sales', stelle: null, grund: 'Antwort freigeben', art: 'freigabe', erstellt: '2026-01-01T10:00:00Z', ...over });
const name = (space) => ({ sales: 'Sales', ideas: 'Ideen' }[space] || space);

test('bell: nothing, one, many, very many', () => {
    assert.deepEqual(bellView(0), { text: '', title: 'Nichts wartet auf dich', leer: true });
    assert.deepEqual(bellView(1), { text: '1', title: '1 Anliegen wartet auf dich', leer: false });
    assert.equal(bellView(3).title, '3 Anliegen warten auf dich');
    assert.equal(bellView(250).text, '99+');
});
test('bar: open station, closed station, finished, idle', () => {
    const open = barView({ aktiv: true, station: item(), nummer: 1, gesamt: 3, erledigt: false, fertig: false }, name);
    assert.deepEqual(open, { hidden: false, text: 'Tour 1/3 · Sales: Antwort freigeben', weiter: 'Weiter', spaeter: 'Später', beenden: 'Beenden' });
    const done = barView({ aktiv: true, station: item(), nummer: 1, gesamt: 3, erledigt: true, fertig: false }, name);
    assert.deepEqual([done.text, done.spaeter], ['Tour 1/3 · Sales: Erledigt', null]);
    const end = barView({ aktiv: true, station: null, nummer: 3, gesamt: 3, erledigt: false, fertig: true }, name);
    assert.deepEqual(end, { hidden: false, text: 'Alles erledigt', weiter: null, spaeter: null, beenden: 'Zurück' });
    assert.equal(barView({ aktiv: false }, name).hidden, true);
});
test('only spaces the app has and shows count', () => {
    const app = { spaces: { sales: {}, video: { hidden: true } } };
    assert.deepEqual(reachableOf([item(), item({ id: 'q-2', space: 'video' }), item({ id: 'q-3', space: 'events' })], app).map((i) => i.id), ['q-1']);
});

/** A small stand-in window and title bar; every navigation call is recorded in `log`. */
function world(current = 'ideas') {
    const byId = new Map();
    const log = [];
    const element = (tag) => {
        const classes = new Set();
        const listeners = {};
        const el = {
            tag, id: '', hidden: false, title: '', attrs: {}, children: [], parentNode: null,
            classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
            addEventListener(type, fn) { listeners[type] = fn; },
            click() { listeners.click({}); },
            setAttribute(k, v) { el.attrs[k] = v; },
            removeAttribute(k) { delete el.attrs[k]; },
            appendChild(c) { el.children.push(c); c.parentNode = el; if (c.id) byId.set(c.id, c); return c; },
            insertBefore(c) { el.appendChild(c); return c; },
        };
        let text = '';
        Object.defineProperty(el, 'textContent', { get: () => text, set: (v) => { text = v; if (v === '') el.children = []; } });
        return el;
    };
    const controls = element('div');
    const drag = element('div');
    for (const id of ['minimize-btn']) { const b = element('button'); b.id = id; controls.appendChild(b); }
    const anchor = element('span');
    anchor.id = 'titlebar-space';
    drag.appendChild(anchor);
    const listeners = {};
    const timers = [];
    const win = {
        currentSpace: current,
        multiverseApp: { spaces: { sales: {}, ideas: {}, video: {} }, isInsideBubble: false },
        spaceNavigator: {
            switchSpace: (space) => log.push('space ' + space),
            displayName: name,
        },
        VibeResultTarget: { create: () => ({ follow: (z) => { log.push('follow ' + z.space + ' ' + z.bubble_id); return true; } }) },
        vibemind: {
            anliegenGesehen: async (id) => { log.push('gesehen ' + id); },
            externalSpacePath: (space, pfad) => log.push('pfad ' + space + ' ' + pfad),
        },
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        setTimeout: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
        clearTimeout: (t) => { if (t) t.live = false; },
    };
    const doc = { getElementById: (id) => byId.get(id) || null, createElement: element };
    byId.set('minimize-btn', controls.children[0]);
    byId.set('titlebar-space', anchor);
    const glocke = install(win, doc);
    return {
        glocke, log, byId, win, timers,
        pending: (ms) => timers.filter((t) => t.live && t.ms === ms),
        run: (t) => { t.live = false; t.fn(); },
        arrive: (space) => { for (const fn of listeners['vibemind:space-arrived'] || []) fn({ detail: { space } }); },
    };
}

test('a new item lights the bell and moves nowhere', () => {
    const w = world();
    w.glocke.stand([item()]);
    assert.equal(w.byId.get('glocke-zahl').textContent, '1');
    assert.ok(w.byId.get('glocke').classList.contains('neu'));
    w.timers[0].fn();
    assert.ok(!w.byId.get('glocke').classList.contains('neu'));
    assert.deepEqual(w.log, []);
});
test('click starts the tour: path first, then the space, gesehen once', () => {
    const w = world();
    w.glocke.stand([item({ stelle: { pfad: '/freigaben' } })]);
    w.byId.get('glocke').click();
    assert.deepEqual(w.log, ['gesehen q-1', 'pfad sales /freigaben', 'space sales']);
    assert.equal(w.byId.get('tour-text').textContent, 'Tour 1/1 · Sales: Antwort freigeben');
    assert.equal(w.byId.get('tour-leiste').hidden, false);
});
test('the station is closed while the person is there: bar says Erledigt, no move', () => {
    const w = world();
    w.glocke.stand([item()]);
    w.byId.get('glocke').click();
    const before = w.log.length;
    w.glocke.stand([]);
    assert.ok(w.byId.get('tour-text').textContent.endsWith('Erledigt'));
    assert.equal(w.log.length, before);
});
test('Beenden goes back to where the person was; a tab by hand ends the tour without a way back', () => {
    const w = world('ideas');
    w.glocke.stand([item()]);
    w.byId.get('glocke').click();
    w.arrive('sales'); // the tour's own arrival does not abort it
    assert.equal(w.byId.get('tour-leiste').hidden, false);
    w.log.length = 0;
    w.byId.get('tour-beenden').click();
    assert.deepEqual(w.log, ['space ideas']);
    assert.equal(w.byId.get('tour-leiste').hidden, true);
    w.byId.get('glocke').click();
    w.log.length = 0;
    w.arrive('video');
    assert.equal(w.byId.get('tour-leiste').hidden, true);
    assert.deepEqual(w.log, []);
});

test('a space that appears after the first list is counted without a click', () => {
    const w = world();
    delete w.win.multiverseApp.spaces.sales;
    w.glocke.stand([item()]);
    assert.equal(w.byId.get('glocke-zahl').textContent, '');
    assert.ok('data-leer' in w.byId.get('glocke').attrs);
    assert.equal(w.pending(1000).length, 1);
    w.win.multiverseApp.spaces.sales = {};
    w.run(w.pending(1000)[0]);
    assert.equal(w.byId.get('glocke-zahl').textContent, '1');
    assert.ok(w.byId.get('glocke').classList.contains('neu'));
    assert.equal(w.pending(1000).length, 0);
    assert.deepEqual(w.log, []);
});
test('the recheck stops after 30 tries', () => {
    const w = world();
    delete w.win.multiverseApp.spaces.sales;
    w.glocke.stand([item()]);
    for (let i = 0; i < 30; i++) {
        assert.equal(w.pending(1000).length, 1, 'try ' + i);
        w.run(w.pending(1000)[0]);
    }
    assert.equal(w.pending(1000).length, 0);
    assert.equal(w.byId.get('glocke-zahl').textContent, '');
});
test('no timer when everything is reachable', () => {
    const w = world();
    w.glocke.stand([item()]);
    assert.equal(w.pending(1000).length, 0);
    assert.equal(w.pending(1500).length, 1);
});
