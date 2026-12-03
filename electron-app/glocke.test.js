const test = require('node:test');
const assert = require('node:assert/strict');
const { bellView, barView, reachableOf, checkedOf, overlayOpen, install } = require('./renderer/glocke');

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
test('a space name the app only inherits (constructor) is not a space of the app', () => {
    const app = { spaces: { sales: {} } };
    assert.deepEqual(reachableOf([item({ space: 'constructor' }), item({ id: 'q-2', space: 'toString' })], app), []);
});
test('the renderer checks every item again: plain id, string space and reason, stelle null or an object', () => {
    const list = [
        item(),
        item({ id: 'q-2', grund: 42 }),
        item({ id: 'q 3' }),
        item({ id: 'a'.repeat(129) }),
        item({ id: 'q-5', space: 7 }),
        item({ id: 'q-6', stelle: 'nach-oben' }),
        item({ id: 'q-7', stelle: { pfad: '/freigaben' } }),
        null,
    ];
    assert.deepEqual(checkedOf(list).map((i) => i.id), ['q-1', 'q-7']);
    assert.deepEqual(checkedOf('kaputt'), []);
});

/**
 * A small stand-in window and title bar with the REAL way to a place (renderer/result-target.js);
 * every navigation call is recorded in `log`. A switch of space arrives ARRIVE_MS later on the
 * stand-in clock; timers run only when a test drives them.
 */
const ARRIVE_MS = 300;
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
    const listeners = { capture: {}, bubble: {} };
    let now = 0;
    const timers = [];
    const app = {
        currentSpace: current, isNavigating: false, isInsideBubble: false,
        spaces: { sales: {}, ideas: {}, video: {} },
        getBubbleById: () => null,   // the bubble of a station never appears in the overview
        navigateToSpace: (space) => log.push('navigate ' + space),
    };
    const win = {
        currentSpace: current,
        multiverseApp: app,
        spaceNavigator: {
            switchSpace: (space) => {
                log.push('space ' + space);
                app.isNavigating = true;
                win.setTimeout(() => arrive(space), ARRIVE_MS);
            },
            displayName: name,
        },
        bubbleNavigation: {
            enterSpace: (id) => log.push('enter ' + id),
            exitSpace: () => { log.push('exit'); app.isInsideBubble = false; win.spaceCanvas.bubbleId = null; },
        },
        spaceCanvas: { bubbleId: null, selectNode() {} },
        VibeResultTarget: require('./renderer/result-target'),
        vibemind: {
            anliegenGesehen: async (id) => { log.push('gesehen ' + id); },
            externalSpacePath: (space, pfad) => log.push('pfad ' + space + ' ' + pfad),
        },
        addEventListener(type, fn, capture) {
            const phase = capture === true || (capture && capture.capture) ? listeners.capture : listeners.bubble;
            (phase[type] = phase[type] || []).push(fn);
        },
        setTimeout: (fn, ms) => { const t = { fn, ms, at: now + ms, live: true }; timers.push(t); return t; },
        clearTimeout: (t) => { if (t) t.live = false; },
    };
    /** The scene arrives in a space (after a switch, or by hand: a tab, the arrow keys). */
    function arrive(space) {
        app.currentSpace = space;
        win.currentSpace = space;
        app.isNavigating = false;
        for (const fn of listeners.bubble['vibemind:space-arrived'] || []) fn({ detail: { space } });
    }
    /** A key goes the way of the DOM: capture listeners of the window first, then the others. */
    function key(k, target = { tagName: 'DIV' }) {
        const event = {
            key: k, target, stopped: false, prevented: false,
            stopImmediatePropagation() { event.stopped = true; },
            stopPropagation() { event.stopped = true; },
            preventDefault() { event.prevented = true; },
        };
        for (const fn of listeners.capture.keydown || []) { if (event.stopped) break; fn(event); }
        for (const fn of listeners.bubble.keydown || []) { if (event.stopped) break; fn(event); }
        return event;
    }
    const shown = new Set();   // selectors of overlays open on the page
    const doc = { getElementById: (id) => byId.get(id) || null, createElement: element, querySelector: (sel) => (shown.has(sel) ? {} : null) };
    byId.set('minimize-btn', controls.children[0]);
    byId.set('titlebar-space', anchor);
    const glocke = install(win, doc);
    const next = () => timers.filter((t) => t.live).sort((a, b) => a.at - b.at)[0];
    return {
        glocke, log, byId, win, app, timers, arrive, key, listeners, shown,
        pending: (ms) => timers.filter((t) => t.live && t.ms === ms),
        run: (t) => { t.live = false; t.fn(); },
        /** Runs every timer due within `ms` on the stand-in clock, in order. */
        advance(ms) {
            const until = now + ms;
            for (let due = next(); due && due.at <= until; due = next()) { due.live = false; now = due.at; due.fn(); }
            now = until;
        },
        /** Runs every pending timer, including the ones they set, until none is left. */
        flush() {
            for (let i = 0; i < 10000; i++) {
                const due = next();
                if (!due) return;
                due.live = false;
                now = due.at;
                due.fn();
            }
            throw new Error('timers never ran out');
        },
        state: () => glocke.tour.state(),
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
test('a bell click while the tour runs does nothing; there is no list under the bell', () => {
    const w = world('ideas');
    w.glocke.stand([item(), item({ id: 'q-2', erstellt: '2026-01-02T10:00:00Z' })]);
    w.byId.get('glocke').click();
    const before = [w.log.length, w.state().station.id, w.state().nummer];
    w.byId.get('glocke').click();
    assert.deepEqual([w.log.length, w.state().station.id, w.state().nummer], before);
    assert.equal(w.byId.has('glocke-liste'), false);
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
test('an item the renderer rejects is not counted and starts no recheck', () => {
    const w = world();
    w.glocke.stand([item(), item({ id: 'q-2', grund: { text: 'x' } }), item({ id: 'q-3', space: 'constructor' })]);
    assert.equal(w.byId.get('glocke-zahl').textContent, '1');
});

// A bubble station whose bubble never appears: the way there keeps looking for it (result-target.js,
// every 250 ms for 12 s). Every later move of the tour must replace that way, not run beside it.
const bubbleStation = item({ id: 'q-b', space: 'ideas', stelle: { bubble_id: 'b-7' }, grund: 'Karte pruefen', erstellt: '2026-01-01T09:00:00Z' });
function onBubbleStation(from, rest = []) {
    const w = world(from);
    w.glocke.stand([bubbleStation, ...rest]);
    w.byId.get('glocke').click();
    w.advance(1000);   // arrived in Ideas, still looking for the bubble
    assert.equal(w.app.currentSpace, 'ideas');
    return w;
}
const movesAfter = (w, at) => w.log.slice(at).filter((l) => l.startsWith('space '));

test('Weiter from a bubble station that never opens: the next space stays, the tour goes on', () => {
    const w = onBubbleStation('sales', [item({ id: 'q-v', space: 'video', erstellt: '2026-01-02T10:00:00Z' })]);
    const at = w.log.length;
    w.byId.get('tour-weiter').click();
    w.flush();
    assert.deepEqual(movesAfter(w, at), ['space video']);
    assert.equal(w.app.currentSpace, 'video');
    assert.equal(w.state().aktiv, true);
    assert.equal(w.state().station.id, 'q-v');
});
test('Beenden from a bubble station that never opens: back in the origin space for good', () => {
    const w = onBubbleStation('sales');
    const at = w.log.length;
    w.byId.get('tour-beenden').click();
    w.flush();
    assert.deepEqual(movesAfter(w, at), ['space sales']);
    assert.equal(w.app.currentSpace, 'sales');
    assert.equal(w.state().aktiv, false);
});
test('a tab by hand during a bubble station that never opens: nothing pulls the person back', () => {
    const w = onBubbleStation('sales');
    const at = w.log.length;
    w.arrive('video');   // a tab chosen by hand
    assert.equal(w.state().aktiv, false);
    w.flush();
    assert.deepEqual(movesAfter(w, at), []);
    assert.equal(w.app.currentSpace, 'video');
});

test('Esc during a tour ends it, brings the person back and goes no further', () => {
    const w = world('ideas');
    let reachedScene = 0;
    w.win.addEventListener('keydown', () => { reachedScene += 1; });   // the scene's own Esc (multiverse.js)
    w.glocke.stand([item()]);
    w.byId.get('glocke').click();
    w.flush();
    const at = w.log.length;
    const event = w.key('Escape');
    assert.equal(w.state().aktiv, false);
    assert.deepEqual(movesAfter(w, at), ['space ideas']);
    assert.equal(event.stopped, true);
    assert.equal(event.prevented, true);
    assert.equal(reachedScene, 0);
});
test('Esc without a tour passes untouched', () => {
    const w = world('ideas');
    let reachedScene = 0;
    w.win.addEventListener('keydown', () => { reachedScene += 1; });
    const event = w.key('Escape');
    assert.equal(event.stopped, false);
    assert.equal(event.prevented, false);
    assert.equal(reachedScene, 1);
});
test('Esc in a text field during a tour: the tour stays', () => {
    const w = world('ideas');
    w.glocke.stand([item()]);
    w.byId.get('glocke').click();
    const event = w.key('Escape', { tagName: 'INPUT' });
    assert.equal(w.state().aktiv, true);
    assert.equal(event.stopped, false);
});

test('two quick clicks on Weiter: the late arrivals of the earlier stations are the tour\'s own', () => {
    const w = world('ideas');
    w.glocke.stand([
        item({ id: 'q-1', space: 'sales', erstellt: '2026-01-01T10:00:00Z' }),
        item({ id: 'q-2', space: 'video', erstellt: '2026-01-02T10:00:00Z' }),
        item({ id: 'q-3', space: 'ideas', erstellt: '2026-01-03T10:00:00Z' }),
    ]);
    w.byId.get('glocke').click();
    w.byId.get('tour-weiter').click();
    w.byId.get('tour-weiter').click();
    w.arrive('sales');
    w.arrive('video');
    assert.equal(w.state().aktiv, true);
    assert.equal(w.state().station.id, 'q-3');
});

test('Beenden to the Ideas overview leaves the bubble the station opened', () => {
    const w = onBubbleStation('ideas');
    // the bubble of the station is open now
    w.app.isInsideBubble = true;
    w.win.spaceCanvas.bubbleId = 'b-7';
    w.advance(1000);
    const at = w.log.length;
    w.byId.get('tour-beenden').click();
    w.flush();
    assert.deepEqual(w.log.slice(at).filter((l) => l === 'exit'), ['exit']);
    assert.equal(w.app.isInsideBubble, false);
    assert.equal(w.app.currentSpace, 'ideas');
});
test('Beenden to a space switched off meanwhile: a plain switch, and the bubble still looked for pulls no one back', () => {
    const w = onBubbleStation('sales');
    w.app.spaces.sales.hidden = true;   // result-target.js does not go to a space switched off
    const at = w.log.length;
    w.byId.get('tour-beenden').click();
    w.flush();
    assert.deepEqual(movesAfter(w, at), ['space sales']);
    assert.equal(w.app.currentSpace, 'sales');
});

test('Esc while the card reader is open belongs to the reader; once it is closed, Esc ends the tour', () => {
    const w = world('ideas');
    w.glocke.stand([item()]);
    w.byId.get('glocke').click();
    w.flush();
    w.shown.add('.kv-reader:not([hidden])');
    const first = w.key('Escape');
    assert.equal(w.state().aktiv, true);
    assert.equal(first.stopped, false);
    assert.equal(first.prevented, false);
    w.shown.delete('.kv-reader:not([hidden])');
    const second = w.key('Escape');
    assert.equal(w.state().aktiv, false);
    assert.equal(second.stopped, true);
});
test('overlays with their own Esc: reader, format panel, exploration dialog', () => {
    const doc = (sel, byId = {}) => ({ querySelector: (q) => (q === sel ? {} : null), getElementById: (id) => byId[id] || null });
    assert.equal(overlayOpen(doc('.kv-reader:not([hidden])')), true);
    assert.equal(overlayOpen(doc('#exploration-dialog:not(.hidden)')), true);
    assert.equal(overlayOpen(doc(null, { 'format-card': { style: { display: 'flex' } } })), true);
    assert.equal(overlayOpen(doc(null, { 'format-card': { style: { display: 'none' } } })), false);
    assert.equal(overlayOpen(doc(null)), false);
    assert.equal(overlayOpen(null), false);
});
