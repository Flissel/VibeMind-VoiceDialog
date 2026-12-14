// Custom spaces while the app runs: the real renderer file (renderer/external-spaces.js) in a
// stand-in window with the real THREE; the main process sends `external_spaces_changed`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const THREE = require('./renderer/lib/three.min.js');
const SOURCE = fs.readFileSync(path.join(__dirname, 'renderer', 'external-spaces.js'), 'utf8');

const space = (id, over = {}) => ({
    id, label: id === 'sales' ? 'Sales' : 'Raum ' + id.slice(7), icon: 'A', color: 0x7c3aed, position: [-30, 0, -3],
    agent: { name: 'Raum', slug: id, role: 'Custom Space' }, configured: true, ...over,
});
const SALES = space('sales', { position: [26, 0, 2], agent: { name: 'Sales', slug: 'sales', role: 'Kontakte' } });
const MARKETING = space('marketing', { label: 'Marketing', position: [24, 0, 20], agent: { name: 'Marketing', slug: 'marketing', role: 'x' } });

function world({ list = [SALES, MARKETING, space('custom-eins')], current = 'ideas', deferList = false } = {}) {
    const byId = new Map();
    const bar = { children: [] };
    const element = (tag) => {
        const classes = new Set();
        const el = {
            tag, id: '', title: '', textContent: '', dataset: {}, children: [], parentNode: null, onclick: null,
            classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
            set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
            get className() { return [...classes].join(' '); },
            append(...nodes) { for (const n of nodes) { el.children.push(n); n.parentNode = el; } },
            after(node) {
                if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1); // a move, as in the DOM
                const siblings = el.parentNode.children;
                siblings.splice(siblings.indexOf(el) + 1, 0, node);
                node.parentNode = el.parentNode;
                if (node.id) byId.set(node.id, node);
            },
            remove() {
                if (!el.parentNode) return;
                const siblings = el.parentNode.children;
                siblings.splice(siblings.indexOf(el), 1);
                el.parentNode = null;
                if (el.id && byId.get(el.id) === el) byId.delete(el.id);
            },
        };
        return el;
    };
    const ideasTab = element('button');
    ideasTab.className = 'space-tab';
    ideasTab.id = 'tab-ideas';
    ideasTab.dataset.space = 'ideas';
    bar.children.push(ideasTab);
    ideasTab.parentNode = bar;
    byId.set('tab-ideas', ideasTab);
    const document = {
        readyState: 'complete',
        getElementById: (id) => byId.get(id) || null,
        createElement: (tag) => element(tag),
        querySelectorAll: (selector) => {
            assert.equal(selector, '.space-tab[data-space]');
            return bar.children.filter((c) => c.classList.contains('space-tab') && c.dataset.space);
        },
        querySelector: () => null,
        addEventListener() {},
    };
    const switches = [];
    const frames = [];
    let onMessage = null;
    let releaseList = null;
    const scene = new THREE.Scene();
    const app = {
        scene, spaces: { ideas: { name: 'Ideen' } }, currentSpace: current, clock: { elapsedTime: 0 },
        navigateToSpace: (id, options) => { switches.push({ id, options, via: 'scene' }); app.currentSpace = id; },
    };
    const warnings = [];
    const events = {};
    let timers = [];
    const synced = [];
    const window = {
        document, THREE, multiverseApp: app, currentSpace: current,
        requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
        setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
        clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
        addEventListener: (type, fn) => { (events[type] = events[type] || []).push(fn); },
        removeEventListener: (type, fn) => { events[type] = (events[type] || []).filter((x) => x !== fn); },
        spaceNavigator: {
            syncSpace: (id) => synced.push(id),
            switchSpace: (id, options) => {
                switches.push({ id, options, via: 'navigator', stillThere: Object.keys(app.spaces).filter((k) => k.startsWith('custom-')) });
                window.currentSpace = id;
                app.currentSpace = id;
            },
        },
        vibemind: {
            getExternalSpaces: () => (deferList ? new Promise((resolve) => { releaseList = () => resolve(list); }) : Promise.resolve(list)),
            onPythonMessage: (fn) => { assert.equal(onMessage, null, 'one listener only'); onMessage = fn; },
        },
    };
    const context = vm.createContext({ window, console: { log() {}, warn: (...a) => warnings.push(a.join(' ')), error() {} }, setTimeout, Promise });
    vm.runInContext(SOURCE, context);
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const tabs = () => document.querySelectorAll('.space-tab[data-space]').map((t) => t.dataset.space);
    const tab = (id) => byId.get('tab-' + id) || null;
    const send = (message) => onMessage(message);
    const change = (...spaces) => send({ type: 'external_spaces_changed', spaces });
    const frame = () => { const due = frames.splice(0); for (const fn of due) fn(); };
    const arrive = (id) => { app.currentSpace = id; window.currentSpace = id; for (const fn of (events['vibemind:space-arrived'] || []).slice()) fn({ detail: { space: id } }); };
    const listeners = (type) => (events[type] || []).length;
    const runTimers = () => { const due = timers; timers = []; for (const t of due) t.fn(); };
    return { window, app, scene, tabs, tab, send, change, settle, switches, frame, warnings, release: () => releaseList(),
        arrive, listeners, runTimers, timers: () => timers, synced };
}

test('a custom space in the change gets its tab and its place in the scene, and the gates turn it too', async () => {
    const w = world();
    await w.settle();
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins']);
    w.change(SALES, MARKETING, space('custom-eins'), space('custom-zwei', { label: 'Zwei', position: [31, 0, -8], icon: 'B' }));
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei']);
    const entry = w.app.spaces['custom-zwei'];
    assert.ok(entry && entry.external);
    assert.equal(entry.name, 'Zwei');
    assert.deepEqual([entry.position.x, entry.position.z], [31, -8]);
    assert.ok(w.scene.children.includes(entry.group));
    const tab = w.tab('custom-zwei');
    assert.deepEqual(tab.children.map((c) => c.textContent), ['B', 'Zwei']);
    tab.onclick();
    assert.deepEqual(w.switches.map((s) => [s.id, s.options.quelle]), [['custom-zwei', 'tab']]);
    w.app.clock.elapsedTime = 3;
    w.frame();
    assert.notEqual(entry.gate.ring.rotation.y, 0, 'the turn loop knows the new space');
});

test('a removed custom space loses tab, scene entry and gate; the person in it is sent to ideas first', async () => {
    const w = world({ current: 'custom-eins' });
    await w.settle();
    const entry = w.app.spaces['custom-eins'];
    let disposed = 0;
    entry.gate.ring.geometry.dispose = () => { disposed++; };
    entry.gate.ring.material.dispose = () => { disposed++; };
    w.change(SALES, MARKETING);
    assert.deepEqual(w.switches.map((s) => [s.id, s.options.quelle, s.via]), [['ideas', 'space-entfernt', 'navigator']]);
    assert.deepEqual(w.switches[0].stillThere, ['custom-eins'], 'the move away starts before the space goes');
    assert.equal(w.app.spaces['custom-eins'], undefined);
    assert.equal(w.tab('custom-eins'), null);
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing']);
    assert.equal(w.scene.children.includes(entry.group), false);
    assert.equal(disposed, 2);
    w.app.clock.elapsedTime = 3;
    assert.doesNotThrow(() => w.frame());
});

test('without the navigator the scene itself takes the person to ideas; someone elsewhere is not moved', async () => {
    const w = world({ current: 'custom-eins' });
    await w.settle();
    w.window.spaceNavigator = undefined;
    w.change(SALES, MARKETING);
    assert.deepEqual(w.switches.map((s) => [s.id, s.options.quelle, s.via]), [['ideas', 'space-entfernt', 'scene']]);
    const v = world({ current: 'sales' });
    await v.settle();
    v.change(SALES, MARKETING);
    assert.deepEqual(v.switches, []);
    assert.equal(v.app.spaces['custom-eins'], undefined);
});

test('a new label, icon, colour or place replaces tab and gate; the person in it stays', async () => {
    const w = world({ current: 'custom-eins' });
    await w.settle();
    const old = w.app.spaces['custom-eins'];
    w.change(SALES, MARKETING, space('custom-eins', { label: 'Neuer Name' }));
    assert.equal(w.tab('custom-eins').children[1].textContent, 'Neuer Name');
    assert.equal(w.tab('custom-eins').title, 'Neuer Name');
    assert.equal(w.tab('custom-eins').classList.contains('active'), true, 'still the space on screen');
    assert.deepEqual(w.tabs().filter((id) => id === 'custom-eins'), ['custom-eins'], 'one tab');
    assert.equal(w.app.spaces['custom-eins'].name, 'Neuer Name');
    assert.equal(w.scene.children.includes(old.group), false);
    assert.deepEqual(w.switches, [], 'nobody is moved');
    for (const over of [{ icon: 'Z' }, { color: 0x00ff7f }, { position: [2, 0, -30] }, { configured: false }]) {
        const before = w.app.spaces['custom-eins'];
        w.change(SALES, MARKETING, space('custom-eins', { label: 'Neuer Name', ...over }));
        assert.notEqual(w.app.spaces['custom-eins'], before, JSON.stringify(over));
    }
    assert.deepEqual([w.app.spaces['custom-eins'].position.x, w.app.spaces['custom-eins'].position.z], [-30, -3]);
    const same = w.app.spaces['custom-eins'];
    w.change(SALES, MARKETING, space('custom-eins', { label: 'Neuer Name', configured: false }));
    assert.equal(w.app.spaces['custom-eins'], same, 'nothing differs: nothing is rebuilt');
});

test('ids that are not custom are never touched, and what arrives is checked before use', async () => {
    const w = world();
    await w.settle();
    const sales = w.app.spaces.sales;
    w.change(space('marketing', { label: 'Anders' }), space('ideas', { label: 'Fremd' }), space('custom-eins'));
    assert.equal(w.app.spaces.sales, sales, 'a listed space missing from the message stays');
    assert.equal(w.app.spaces.marketing.name, 'Marketing');
    assert.equal(w.app.spaces.ideas.name, 'Ideen');
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins']);

    const bad = [
        space('custom-UPPER'), space('custom-' + 'a'.repeat(34)), space('custom-x y'), space('custom-'), { id: 'custom-a' },
        space('custom-b', { label: 7 }), space('custom-c', { label: '' }), space('custom-d', { icon: { a: 1 } }),
        space('custom-e', { color: '#7c3aed' }), space('custom-f', { color: -1 }), space('custom-g', { color: 0x1000000 }),
        space('custom-h', { position: [1, 2] }), space('custom-i', { position: [1, NaN, 2] }), space('custom-j', { position: 'x' }),
        null, 'custom-k', 5,
    ];
    w.change(SALES, MARKETING, space('custom-eins'), ...bad);
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins']);
    assert.deepEqual(Object.keys(w.app.spaces).filter((k) => k.startsWith('custom-')), ['custom-eins']);
    for (const message of [null, {}, { type: 'external_spaces_changed' }, { type: 'external_spaces_changed', spaces: 'x' }, { type: 'anders', spaces: [] }]) {
        assert.doesNotThrow(() => w.send(message));
    }
    assert.deepEqual(Object.keys(w.app.spaces).filter((k) => k.startsWith('custom-')), ['custom-eins'], 'a message without a list removes nothing');

    const html = '<img src=x onerror=alert(1)>';
    w.change(SALES, MARKETING, space('custom-eins'), space('custom-html', { label: html, agent: { name: html, slug: 'sales', role: 7 } }));
    assert.equal(w.tab('custom-html').children[1].textContent, html, 'text only');
    assert.deepEqual({ ...w.app.spaces['custom-html'].agent }, { name: html, slug: 'custom-html', role: 'Custom Space' });
    assert.doesNotMatch(SOURCE, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('a change that arrives before install has finished is applied once after it', async () => {
    const w = world({ deferList: true });
    w.change(SALES, MARKETING, space('custom-zwei', { position: [31, 0, -8] }));
    w.change(SALES, MARKETING, space('custom-eins'), space('custom-zwei', { position: [31, 0, -8] }));
    await w.settle();
    assert.deepEqual(w.tabs(), ['ideas'], 'nothing before install');
    w.release();
    await w.settle();
    await w.settle();
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei']);
    w.change(SALES, MARKETING, space('custom-eins'), space('custom-zwei', { position: [31, 0, -8] }));
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei'], 'no double tab');
    assert.equal(w.scene.children.length, 4);
    assert.deepEqual(w.warnings, []);
});

test('a space removed while the person is on the way to it: on arrival they are sent on to ideas', async () => {
    const w = world();
    await w.settle();
    // a gate click, voice or a task calls navigateToSpace directly; currentSpace changes only on arrival
    w.change(SALES, MARKETING);
    assert.deepEqual(w.switches, [], 'not there yet: nobody is moved');
    assert.equal(w.listeners('vibemind:space-arrived'), 1);
    w.arrive('sales');
    assert.deepEqual(w.switches, [], 'arriving elsewhere is fine');
    w.arrive('custom-eins');
    assert.deepEqual(w.switches.map((s) => [s.id, s.options.quelle]), [['ideas', 'space-entfernt']]);
    assert.equal(w.listeners('vibemind:space-arrived'), 0, 'listened once');
    assert.deepEqual(w.timers(), [], 'its timer is gone too');
});

test('the wait for an arrival ends after 5 s, and a space back again by then is left alone', async () => {
    const w = world();
    await w.settle();
    w.change(SALES, MARKETING);
    assert.deepEqual(w.timers().map((t) => t.ms), [5000]);
    w.runTimers();
    assert.equal(w.listeners('vibemind:space-arrived'), 0, 'removed after 5 s');
    w.arrive('custom-eins');
    assert.deepEqual(w.switches, []);

    const v = world();
    await v.settle();
    v.change(SALES, MARKETING);
    v.change(SALES, MARKETING, space('custom-eins'));
    v.arrive('custom-eins');
    assert.deepEqual(v.switches, [], 'it is there again: nothing to do');
    assert.equal(v.listeners('vibemind:space-arrived'), 0);
});

test('a rebuilt tab keeps its place in the strip, and the navigator is told when the person is in it', async () => {
    const w = world({ current: 'custom-eins' });
    await w.settle();
    w.change(SALES, MARKETING, space('custom-eins'), space('custom-zwei', { position: [31, 0, -8] }));
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei']);
    w.change(SALES, MARKETING, space('custom-eins', { label: 'Neu' }), space('custom-zwei', { position: [31, 0, -8] }));
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei'], 'at its old place');
    assert.equal(w.tab('custom-eins').children[1].textContent, 'Neu');
    assert.deepEqual(w.synced, ['custom-eins']);
    w.change(SALES, MARKETING, space('custom-eins', { label: 'Neu' }), space('custom-zwei', { label: 'Auch neu', position: [31, 0, -8] }));
    assert.deepEqual(w.synced, ['custom-eins'], 'not for a space the person is not in');
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing', 'custom-eins', 'custom-zwei']);
});

test('another brand: nachtragen adds the external spaces the start did not describe, with tab, scene entry and turn', async () => {
    const list = [SALES];
    const w = world({ list });
    assert.deepEqual([...await w.window.VibeExternalSpaces.nachtragen()], [], 'nothing before install');
    await w.settle();
    assert.deepEqual(w.tabs(), ['ideas', 'sales']);
    list.push(MARKETING);
    assert.deepEqual([...await w.window.VibeExternalSpaces.nachtragen()], ['marketing']);
    assert.deepEqual(w.tabs(), ['ideas', 'sales', 'marketing']);
    const entry = w.app.spaces.marketing;
    assert.ok(entry && entry.external);
    assert.ok(w.scene.children.includes(entry.group));
    w.tab('marketing').onclick();
    assert.deepEqual(w.switches.map((s) => [s.id, s.options.quelle]), [['marketing', 'tab']]);
    assert.deepEqual([...await w.window.VibeExternalSpaces.nachtragen()], [], 'twice: nothing twice');
    assert.equal(w.scene.children.filter((c) => c === entry.group).length, 1);
    w.app.clock.elapsedTime = 3;
    w.frame();
    assert.notEqual(entry.gate.ring.rotation.y, 0, 'the turn loop knows it');
});
