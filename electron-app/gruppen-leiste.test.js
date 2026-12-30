// The group Verwaltung in the page: one button in the tab strip and the bar with its sub-pages. The
// real renderer files (gruppen-leiste.js, external-spaces.js) run in a stand-in window with the real THREE.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const THREE = require('./renderer/lib/three.min.js');
const { bild } = require('./renderer/gruppen-leiste');
const { apply, zeigen } = require('./renderer/space-switches');
const { describeForRenderer } = require('./external-spaces');
const { gruppeVon, LEISTE_HOEHE } = require('./verwaltung-gruppe');
const { appKeyForSpace } = require('./task-navigation');

const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');
const SOURCES = ['gruppen-leiste.js', 'external-spaces.js'].map((file) => read('renderer', file));

const space = (id, over = {}) => ({
    id, label: 'Raum ' + id, icon: 'A', color: 0x7c3aed, position: [-30, 0, -3],
    agent: { name: 'Raum', slug: id, role: 'x' }, configured: true, ...(gruppeVon(id) && { gruppe: gruppeVon(id) }), ...over,
});

/**
 * A page with the strip (one built-in tab). Every write to an attribute, class or style counts in
 * `writes`, also one that sets the same value again, as a mutation record does in the browser.
 * With `observer` the records reach the MutationObserver of the page through deliver().
 * With `navigate` (the navigateToSpace of the scene) the real space-navigator.js does the switches.
 */
function world({ observer = false, navigate = null } = {}) {
    const page = { writes: 0 };
    const observers = [];
    const wrote = (el, name) => {
        page.writes += 1;
        for (const o of observers) if (o.options.attributeFilter.includes(name) && inside(el, o.target)) o.due = true;
    };
    const moved = (parent) => { for (const o of observers) if (inside(parent, o.target)) o.due = true; };
    const inside = (el, target) => { for (let n = el; n; n = n.parentNode) if (n === target) return true; return false; };
    const element = (tag) => {
        const classes = new Set();
        const attrs = {};
        const data = {};
        const styles = {};
        let hidden = false;
        const place = (node, index) => { node.remove(); el.children.splice(index(), 0, node); node.parentNode = el; moved(el); };
        const el = {
            tag, id: '', title: '', textContent: '', children: [], parentNode: null, onclick: null, attrs, styles,
            get hidden() { return hidden; },
            set hidden(v) { hidden = Boolean(v); wrote(el, 'hidden'); },
            dataset: new Proxy(data, {
                set(t, k, v) { t[k] = String(v); wrote(el, 'data-' + k); return true; },
                deleteProperty(t, k) { delete t[k]; wrote(el, 'data-' + k); return true; },
            }),
            style: {
                setProperty(name, value, priority = '') { styles[name] = [value, priority]; wrote(el, 'style'); },
                removeProperty(name) { delete styles[name]; wrote(el, 'style'); },
            },
            classList: {
                add(c) { classes.add(c); wrote(el, 'class'); },
                remove(c) { classes.delete(c); wrote(el, 'class'); },
                toggle(c, on) { if (on !== classes.has(c)) el.classList[on ? 'add' : 'remove'](c); },
                contains: (c) => classes.has(c),
            },
            get className() { return [...classes].join(' '); },
            set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); wrote(el, 'class'); },
            setAttribute(k, v) { attrs[k] = String(v); wrote(el, k); },
            removeAttribute(k) { delete attrs[k]; wrote(el, k); },
            append(...nodes) { for (const n of nodes) place(n, () => el.children.length); },
            appendChild(n) { el.append(n); },
            insertBefore(n, ref) { place(n, () => (ref ? el.children.indexOf(ref) : el.children.length)); },
            after(n) { el.parentNode.insertBefore(n, el.parentNode.children[el.parentNode.children.indexOf(el) + 1]); },
            remove() {
                if (!el.parentNode) return;
                const parent = el.parentNode;
                parent.children.splice(parent.children.indexOf(el), 1);
                el.parentNode = null;
                moved(parent);
            },
            closest(selector) {
                assert.match(selector, /^#[\w-]+$/);
                for (let n = el; n; n = n.parentNode) if ('#' + n.id === selector) return n;
                return null;
            },
        };
        return el;
    };
    const head = element('head');
    const body = element('body');
    const all = (node = body) => node.children.flatMap((c) => [c, ...all(c)]);
    const document = {
        readyState: 'complete', head, body, createElement: element, addEventListener() {},
        getElementById: (id) => all().find((n) => n.id === id) || null,
        querySelectorAll(selector) {
            if (selector === '.nav-space-btn') return [];
            assert.ok(['.space-tab', '.space-tab[data-space]'].includes(selector), selector);
            return all().filter((n) => n.classList.contains('space-tab') && (selector === '.space-tab' || n.dataset.space));
        },
        querySelector(selector) {
            if (selector === '.agent-indicator') return null;
            assert.equal(selector, '.space-nav-tabs');
            return all().find((n) => n.classList.contains('space-nav-tabs')) || null;
        },
    };
    const nav = element('div');
    nav.id = 'space-nav';
    const strip = element('div');
    strip.className = 'space-nav-tabs';
    const ideas = element('button');
    ideas.className = 'space-tab active';
    ideas.id = 'tab-ideas';
    ideas.dataset.space = 'ideas';
    const content = element('div');
    content.id = 'app';
    strip.append(ideas);
    nav.append(strip);
    body.append(nav, content);

    const switches = [];
    const app = { scene: new THREE.Scene(), spaces: { ideas: {} }, currentSpace: 'ideas', isNavigating: false, getSpaceInfo: () => null };
    if (navigate) app.navigateToSpace = navigate;
    class MutationObserver {
        constructor(fn) { this.fn = fn; this.due = false; }
        observe(target, options) { this.target = target; this.options = options; observers.push(this); }
    }
    const window = {
        document, THREE, multiverseApp: app, ...(observer && { MutationObserver }),
        spaceNavigator: { switchSpace: (id, options) => switches.push([id, { ...options }]) },
    };
    const context = vm.createContext({ window, document, console: { ...console, log() {} }, setTimeout, clearTimeout });
    for (const source of SOURCES) vm.runInContext(source, context);
    if (navigate) vm.runInContext(read('renderer', 'space-navigator.js'), context);
    const { VibeExternalSpaces, VibeGruppen } = window;
    const byId = (id) => document.getElementById(id);
    return {
        page, app, document, body, strip, switches, window, byId,
        add: (...list) => { for (const s of list) VibeExternalSpaces.addSpace(app, THREE, s); },
        addTab: (s) => VibeExternalSpaces.addTab(document, s, () => {}),
        zeichnen: () => VibeGruppen.zeichnen(),
        /** Hands the records over until the page is quiet; the number of rounds. */
        deliver() {
            let rounds = 0;
            while (observers.some((o) => o.due)) {
                rounds += 1;
                assert.ok(rounds <= 5, 'the bar draws itself without end');
                for (const o of observers) if (o.due) { o.due = false; o.fn(); }
            }
            return rounds;
        },
        inStrip: () => strip.children.map((n) => n.id),
        inBar: () => byId('gruppen-leiste').children.map((n) => n.dataset.space),
        /** What syncSpace does with the tabs (space-navigator.js). */
        enter(id) {
            for (const tab of document.querySelectorAll('.space-tab[data-space]')) {
                const on = tab.dataset.space === id;
                if (on !== tab.classList.contains('active')) tab.classList[on ? 'add' : 'remove']('active');
            }
        },
    };
}

test('the group shows, opens and aims by its sub-pages', () => {
    const r = (id, over = {}) => ({ id, hidden: false, active: false, task: '', ...over });
    assert.deepEqual(bild([], ''), { sichtbar: false, offen: false, ziel: '', task: '' });
    assert.deepEqual(bild([r('verwaltung', { hidden: true }), r('orders', { hidden: true, active: true, task: 'running' })], 'orders'),
        { sichtbar: false, offen: false, ziel: '', task: '' }, 'a hidden sub-page opens nothing, even when marked active');
    assert.deepEqual(bild([r('verwaltung'), r('orders', { active: true, task: 'done' })], ''),
        { sichtbar: true, offen: true, ziel: 'verwaltung', task: 'done' });
    assert.equal(bild([r('verwaltung'), r('orders')], 'orders').ziel, 'orders', 'back to the last sub-page');
    assert.equal(bild([r('verwaltung'), r('orders', { hidden: true })], 'orders').ziel, 'verwaltung', 'the last one is gone');
});

test('the four tabs lie in the bar in their order, the strip has one button', () => {
    const w = world();
    w.add(...['orders', 'abrechnung', 'verwaltung', 'portfolio'].map((id) => space(id)));
    assert.deepEqual(w.inBar(), ['verwaltung', 'orders', 'abrechnung', 'portfolio']);
    assert.deepEqual(w.inStrip(), ['tab-ideas', 'gruppe-verwaltung']);
    assert.deepEqual(w.body.children.map((n) => n.id), ['space-nav', 'gruppen-leiste', 'app'], 'the bar comes right behind the strip');

    const bar = w.byId('gruppen-leiste');
    assert.deepEqual([bar.attrs.role, bar.attrs['aria-label'], bar.hidden], ['navigation', 'Verwaltung', true]);
    const group = w.byId('gruppe-verwaltung');
    assert.deepEqual(group.children.map((n) => n.textContent), ['\u{1F511}', 'Verwaltung']);
    assert.equal(group.className, 'gruppe-tab', 'not a tab of a space');
    assert.equal(group.hidden, false);
    const orders = w.byId('tab-orders');
    assert.equal(orders.className, 'space-tab');
    assert.deepEqual([orders.children[1].textContent, orders.title], ['Aufträge', 'Aufträge']);
    assert.deepEqual([w.byId('tab-abrechnung').children[1].textContent, w.byId('tab-abrechnung').title], ['Angebote und Verträge', 'Angebote und Verträge']);
});

test('a sub-page without an address says so in its title', () => {
    const w = world();
    w.add(space('portfolio', { configured: false }));
    assert.equal(w.byId('tab-portfolio').title, 'Portfolio (keine Adresse hinterlegt)');
    assert.equal(w.byId('tab-portfolio').children[1].textContent, 'Portfolio');
});

test('a sub-page that comes later takes its place', () => {
    const w = world();
    w.add(space('verwaltung'), space('portfolio'));
    w.add(space('orders'));
    assert.deepEqual(w.inBar(), ['verwaltung', 'orders', 'portfolio']);
    assert.deepEqual(w.inStrip(), ['tab-ideas', 'gruppe-verwaltung'], 'still one button');
});

test('sign-in off: no Organisation', () => {
    const w = world();
    w.add(...describeForRenderer({}, null, ''));
    assert.equal(w.byId('tab-verwaltung'), null);
    assert.deepEqual(w.inBar(), ['orders', 'abrechnung', 'portfolio']);
    assert.equal(w.byId('gruppe-verwaltung').hidden, false);
    assert.equal(w.inStrip().at(-1), 'gruppe-verwaltung', 'the group is the last of the strip');
    w.byId('gruppe-verwaltung').onclick();
    assert.deepEqual(w.switches, [['orders', { quelle: 'tab' }]], 'the first one there is');
});

test('an admin of another brand gets Organisation only', () => {
    const w = world();
    w.add(...describeForRenderer({}, ['verwaltung', 'orders'], 'markeb'));
    assert.deepEqual(w.inBar(), ['verwaltung']);
    assert.equal(w.byId('tab-verwaltung').children[1].textContent, 'Organisation');
    w.byId('gruppe-verwaltung').onclick();
    assert.deepEqual(w.switches, [['verwaltung', { quelle: 'tab' }]]);
});

test('without a sub-page there is no group', () => {
    const w = world();
    w.add(space('sales'));
    assert.deepEqual(w.inStrip(), ['tab-ideas', 'tab-sales']);
    assert.equal(w.byId('gruppen-leiste'), null);
});

test('a click on a sub-page goes there the short way; the group leads back to it', () => {
    const w = world();
    w.add(space('verwaltung'), space('orders'), space('sales'));
    w.byId('tab-orders').onclick();
    w.byId('tab-sales').onclick();
    assert.deepEqual(w.switches.splice(0), [['orders', { quick: true, quelle: 'unterseite' }], ['sales', { quelle: 'tab' }]]);
    w.enter('orders');
    w.zeichnen();
    w.enter('sales');
    w.zeichnen();
    w.byId('gruppe-verwaltung').onclick();
    assert.deepEqual(w.switches, [['orders', { quelle: 'tab' }]]);
});

test('entered from anywhere: group, bar and mark follow the tabs, and the page comes to rest', () => {
    const w = world({ observer: true });
    w.add(space('verwaltung'), space('orders'), space('sales'));
    w.deliver();
    const group = w.byId('gruppe-verwaltung');
    const bar = w.byId('gruppen-leiste');
    w.enter('orders');
    w.byId('tab-orders').dataset.task = 'running';
    assert.ok(w.deliver() >= 1);
    assert.deepEqual([bar.hidden, group.classList.contains('active'), group.dataset.task, w.body.classList.contains('gruppe-offen')],
        [false, true, 'running', true]);
    w.enter('sales');
    w.byId('tab-orders').dataset.task = 'done';
    w.deliver();
    assert.deepEqual([bar.hidden, group.classList.contains('active'), group.dataset.task, w.body.classList.contains('gruppe-offen')],
        [true, false, 'done', false]);
    delete w.byId('tab-orders').dataset.task;
    w.deliver();
    assert.equal('task' in group.dataset, false);
});

test('drawing again without a change writes nothing', () => {
    const w = world();
    w.add(space('verwaltung'), space('orders'));
    assert.ok(w.byId('gruppen-leiste'));
    const quiet = (state) => {
        w.zeichnen();
        const before = w.page.writes;
        w.zeichnen();
        assert.equal(w.page.writes - before, 0, state);
    };
    quiet('closed');
    w.enter('orders');
    w.byId('tab-orders').dataset.task = 'running';
    quiet('open, with a task');
    apply(w.app, w.document, ['verwaltung', 'orders']);
    quiet('all sub-pages hidden');
});

test('taken away while open: bar and mark go', () => {
    const w = world();
    w.add(space('orders'));
    w.enter('orders');
    w.zeichnen();
    const group = w.byId('gruppe-verwaltung');
    assert.equal(w.byId('gruppen-leiste').hidden, false);
    apply(w.app, w.document, ['orders']);
    w.zeichnen();
    assert.equal(w.byId('gruppen-leiste').hidden, true);
    assert.equal(w.body.classList.contains('gruppe-offen'), false);
    assert.equal(group.classList.contains('active'), false);
    assert.equal(group.hidden, true);
    assert.deepEqual(group.styles.display, ['none', 'important']);
    group.onclick();
    assert.deepEqual(w.switches, [], 'nothing to go to');

    zeigen(w.app, w.document, ['orders']);
    w.zeichnen();
    assert.equal(group.hidden, false);
    assert.equal(group.styles.display, undefined, 'the group is back with its sub-page');
});

test('the group button goes with the last sub-page taken away and comes back with it', () => {
    const w = world({ observer: true });
    w.add(space('verwaltung'), space('orders'));
    w.deliver();
    const group = w.byId('gruppe-verwaltung');
    apply(w.app, w.document, ['verwaltung']);
    w.deliver();
    assert.equal(group.hidden, false, 'one sub-page is left');
    apply(w.app, w.document, ['verwaltung', 'orders']);
    w.deliver();
    assert.equal(group.hidden, true);
    zeigen(w.app, w.document, ['orders']);
    w.deliver();
    assert.equal(group.hidden, false);
});

/** What the page shows of the switch: the active tabs, the bar, the group button. */
const shown = (w) => ({
    active: w.document.querySelectorAll('.space-tab').filter((t) => t.classList.contains('active')).map((t) => t.id),
    bar: !w.byId('gruppen-leiste').hidden,
    group: w.byId('gruppe-verwaltung').classList.contains('active'),
});

test('a jump to orders opens the group on Aufträge', () => {
    const moves = [];
    const w = world({ observer: true, navigate: (id) => { moves.push(id); return true; } });
    w.add(space('verwaltung'), space('orders'));
    w.deliver();
    w.window.spaceNavigator.switchSpace(appKeyForSpace('schedule'), { quick: true });
    w.deliver();
    assert.deepEqual(moves, ['orders']);
    assert.deepEqual(shown(w), { active: ['tab-orders'], bar: true, group: true });
});

test('a refused jump changes nothing on screen', () => {
    const moves = [];
    const w = world({ observer: true, navigate: (id) => { moves.push(id); return false; } });
    w.add(space('verwaltung'), space('orders'));
    apply(w.app, w.document, ['orders']);
    w.deliver();
    w.window.spaceNavigator.switchSpace('orders', { quick: true });
    w.deliver();
    assert.deepEqual(moves, ['orders']);
    assert.deepEqual(shown(w), { active: ['tab-ideas'], bar: false, group: false });
});

test('a jump wanted during a move to a hidden sub-page opens no bar', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const moves = [];
    const w = world({ observer: true, navigate: (id) => { moves.push(id); return false; } });
    w.add(space('verwaltung'), space('orders'));
    w.byId('tab-orders').hidden = true;
    w.app.isNavigating = true;
    w.deliver();
    w.window.spaceNavigator.switchSpace('orders');
    w.deliver();
    assert.deepEqual([shown(w).bar, shown(w).group], [false, false]);
    w.app.isNavigating = false;
    t.mock.timers.tick(100);
    w.deliver();
    assert.deepEqual(moves, ['orders'], 'the wish is carried out after the move');
    assert.deepEqual([shown(w).bar, shown(w).group], [false, false]);
});

/** navigateToSpace from multiverse.js, on a stand-in for the scene. */
function navigateFromScene(app) {
    const source = read('renderer', 'multiverse.js');
    const start = source.indexOf('\n    navigateToSpace(targetSpace, options = {}) {');
    assert.ok(start > 0);
    const method = source.slice(start, source.indexOf('\n    }\n', start) + 6);
    const calls = [];
    const note = (name) => (...args) => { calls.push([name, ...args]); };
    const context = vm.createContext({
        window: {}, document: { documentElement: { style: { setProperty: note('style') } } },
        console: { log: note('log'), error: note('error') }, setTimeout: note('timer'),
    });
    Object.assign(app, { _leaveOpenBubble: note('bubble'), updateGameConsoleAgent: note('agent') });
    Object.assign(app, vm.runInContext(`({${method}})`, context));
    return calls;
}

test('an unknown space is refused before anything moves', () => {
    const app = { spaces: { ideas: {} }, currentSpace: 'ideas', isNavigating: false };
    const calls = navigateFromScene(app);
    const before = { ...app };
    assert.equal(app.navigateToSpace('orders', { quelle: 'tab' }), false);
    assert.deepEqual(calls.filter(([name]) => name === 'bubble'), [], 'an open bubble stays open');
    assert.equal(app.isNavigating, false);
    assert.deepEqual(app, before);
    assert.deepEqual(calls, [['error', '[Multiverse] Unknown space:', 'orders']]);
});

/** The two cases of index.html that carry out a switch told by the backend, on the page of `w`. */
function toldBy(w) {
    const html = read('renderer', 'index.html');
    const cut = (from, to) => {
        const start = html.indexOf(`case '${from}':`);
        const end = html.indexOf(`case '${to}':`, start);
        assert.ok(start > 0 && end > start, from);
        return html.slice(start, end);
    };
    const context = vm.createContext({ window: w.window, document: w.document, console: { log() {} }, showTranscript() {} });
    const cases = cut('space_changed', 'space_suggestion') + cut('navigate_space', 'select_item');
    return vm.runInContext(`(message) => { switch (message.type) { ${cases} } }`, context);
}

/** Portfolio is open, Aufträge hidden; `syncs` are the calls of syncSpace from here on. */
function onPortfolio(navigate) {
    const w = world({ observer: true, navigate });
    w.add(space('orders'), space('portfolio'), space('sales'));
    apply(w.app, w.document, ['orders']);
    const name = w.document.createElement('span');
    name.id = 'current-space-name';
    w.body.append(name);
    w.app.getSpaceInfo = (id) => ({ icon: 'A', name: 'Raum ' + id });
    w.app.currentSpace = 'portfolio';
    const { spaceNavigator } = w.window;
    spaceNavigator.syncSpace('portfolio');
    w.deliver();
    assert.deepEqual(shown(w), { active: ['tab-portfolio'], bar: true, group: true });
    const syncs = [];
    const { syncSpace } = spaceNavigator;
    spaceNavigator.syncSpace = (id) => { syncs.push(id); syncSpace(id); };
    const tell = toldBy(w);
    return { w, name, syncs, tell: (type, id) => { tell({ type, space: id }); w.deliver(); } };
}

for (const type of ['space_changed', 'navigate_space']) {
    test(`${type}: a refused switch leaves the open sub-page as it is`, () => {
        for (const ziel of ['orders', 'gibt-es-nicht']) {
            const moves = [];
            const { w, name, tell } = onPortfolio((id) => { moves.push(id); return false; });
            tell(type, ziel);
            assert.deepEqual(moves, [ziel]);
            assert.deepEqual(shown(w), { active: ['tab-portfolio'], bar: true, group: true }, ziel);
            assert.equal(w.window.currentSpace, 'portfolio');
            assert.equal(name.textContent, 'Raum portfolio');
        }
    });

    test(`${type}: an accepted switch leaves the bar`, () => {
        const { w, syncs, tell } = onPortfolio(() => true);
        tell(type, 'sales');
        assert.deepEqual(shown(w), { active: ['tab-sales'], bar: false, group: false });
        assert.equal(w.window.currentSpace, 'sales');
        assert.deepEqual(syncs, []);
    });

    test(`${type}: while a move runs its arrival syncs, not the refusal`, () => {
        const { w, syncs, tell } = onPortfolio(() => false);
        w.app.isNavigating = true;
        tell(type, 'sales');
        assert.deepEqual(syncs, []);
        assert.equal(w.window.currentSpace, 'sales');
    });
}

test('a custom space added after the group goes to the strip', () => {
    const w = world();
    w.add(space('orders'));
    const tab = w.addTab(space('custom-eins'));
    assert.equal(tab.parentNode, w.strip);
    assert.deepEqual(w.inStrip(), ['tab-ideas', 'tab-custom-eins', 'gruppe-verwaltung']);
    assert.deepEqual(w.inBar(), ['orders']);
});

test('the bar is as high as the room the main process leaves', () => {
    const w = world();
    w.add(space('orders'));
    const css = w.document.head.children.map((n) => n.textContent).join('\n');
    const px = (selector, name) => {
        const rule = css.split('}').map((r) => r.split('{')).find(([s]) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim() === selector);
        assert.ok(rule, selector);
        return Number(rule[1].match(new RegExp('(?:^|[\\s;])' + name + ':\\s*(\\d+)px'))[1]);
    };
    assert.equal(px('#gruppen-leiste', 'top'), 75);
    assert.equal(px('#gruppen-leiste', 'height'), LEISTE_HOEHE);
    assert.equal(px('body.gruppe-offen #space-bar', 'top'), 75 + LEISTE_HOEHE);
    assert.equal(px('body.gruppe-offen #space-indicator', 'top'), 80 + LEISTE_HOEHE);
    assert.equal(px('body.gruppe-offen.space-bar-open #space-indicator', 'top'), 111 + LEISTE_HOEHE);
    assert.match(css, /#gruppen-leiste\[hidden\] \{ display: none; \}/);
});

test('index.html loads the group before the external spaces', () => {
    const html = read('renderer', 'index.html');
    const group = html.indexOf('<script defer src="gruppen-leiste.js"></script>');
    assert.ok(group > 0);
    assert.ok(group < html.indexOf('<script defer src="external-spaces.js"></script>'));
});

test('the group button looks like a tab and is scrolled into view like one', () => {
    const css = read('renderer', 'styles', 'space-nav.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].split(',').map((s) => s.trim()));
    // the accent of a single space (data-space) is not the group's
    const ofTab = rules.flatMap((list) => list.filter((s) => /\.space-tab(?![\w-])/.test(s) && !s.includes('[data-space')).map((s) => [s, list]));
    assert.equal(ofTab.length, 10);
    for (const [s, list] of ofTab) assert.ok(list.includes(s.replace(/\.space-tab(?![\w-])/, '.gruppe-tab')), s);
    assert.match(read('renderer', 'tab-scroll.js'), /querySelector\('\.space-tab\.active, \.gruppe-tab\.active'\)/);
});
