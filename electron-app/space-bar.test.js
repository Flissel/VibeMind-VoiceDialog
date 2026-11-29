const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ExternalSpaceManager, barState, backTarget, BAR_HEIGHT, LANDING_MS } = require('./external-spaces');
const { create } = require('./renderer/space-bar');
const { view } = require('./renderer/space-bar');

// The Sales case from the app: signed in at the start, then through inbox and post to the
// course notes inside the same view (same origin, no new window). Invented address.
const START = 'https://sales.example.test:8445/';

function fakeElectron() {
    const made = [];
    class BrowserView {
        constructor(options) {
            this.options = options;
            this.bounds = null;
            const handlers = {};
            const history = [];
            let index = -1;
            this.webContents = {
                session: { webRequest: { onBeforeSendHeaders() {} } },
                setWindowOpenHandler() {}, isDestroyed: () => false,
                on(name, handler) { handlers[name] = handler; },
                getURL: () => (index >= 0 ? history[index] : ''),
                canGoBack: () => index > 0,
                getActiveIndex: () => index,
                goBack() { index -= 1; handlers['did-navigate'] && handlers['did-navigate']({}, history[index]); },
                goToIndex(i) { index = i; handlers['did-navigate'] && handlers['did-navigate']({}, history[index]); },
                // what the page does when a link is followed
                follow(url, inPage = false) {
                    history.splice(index + 1);
                    history.push(url);
                    index = history.length - 1;
                    const name = inPage ? 'did-navigate-in-page' : 'did-navigate';
                    if (handlers[name]) handlers[name]({}, url);
                },
            };
            made.push(this);
        }
        setBounds(bounds) { this.bounds = bounds; }
    }
    const sent = [];
    const window = {
        view: undefined,
        on() {}, isDestroyed: () => false, webContents: { send: (channel, message) => sent.push({ channel, message }) },
        setBrowserView(v) { this.view = v; },
        getContentBounds: () => ({ width: 1400, height: 900 }),
    };
    return { BrowserView, window, made, sent };
}

function manager(env = { SALES_UI_URL: START }, { redirect } = {}) {
    const electron = fakeElectron();
    const loads = [];
    const clock = { t: 1000 };
    const m = new ExternalSpaceManager(electron.window, {
        BrowserView: electron.BrowserView, shell: { openExternal() {} }, logger: { log() {} }, env, now: () => clock.t,
    });
    // loading the start address = the page arrives there (the status check passed), perhaps moves
    // on by itself (redirect), and then the landing time is over: what follows is the user
    m._load = (id) => {
        loads.push(id);
        const entry = m.views.get(id);
        entry.result = { ok: true };
        entry.view.webContents.follow(m.spaces.get(id).url);
        if (redirect) { clock.t += 300; entry.view.webContents.follow(redirect); }
        clock.t += LANDING_MS + 1;
    };
    const bars = () => electron.sent.filter((s) => s.message.type === 'external_space_nav').map((s) => s.message);
    return { m, electron, loads, bars };
}

test('the bar decides on yes/no only: away from the start address, and back where history allows', () => {
    assert.deepEqual(barState(START, START, true, false), { verlassen: false, zurueck: false }, 'at the start: no bar, even with a sign-in behind it');
    assert.deepEqual(barState(START, 'https://sales.example.test:8445', true, false), { verlassen: false, zurueck: false }, 'trailing slash');
    assert.deepEqual(barState(START, START + '?tab=2#x', true, false), { verlassen: false, zurueck: false }, 'query and fragment are the same page');
    assert.deepEqual(barState(START, 'https://sales.example.test:8445/mitschriften/kurs?id=7', true, false), { verlassen: true, zurueck: true });
    assert.deepEqual(barState(START, 'https://sales.example.test:8445/mitschriften/kurs', false, false), { verlassen: true, zurueck: false });
    // Lernen: the start sends the page to another origin (the course platform itself)
    assert.deepEqual(barState('https://lernen.example.test/lernen/', 'http://kurse.example.test:13000/login', true, false), { verlassen: true, zurueck: true });
    assert.deepEqual(barState(START, 'data:text/html,karte', true, false), { verlassen: false, zurueck: false }, 'status card');
    assert.deepEqual(barState(START, START + 'x', true, true), { verlassen: false, zurueck: false }, 'a card result: no bar');
});

test('Sales: follow links to the course notes, the bar appears; back and start bring the page home', () => {
    const { m, electron, loads, bars } = manager();
    m.show('sales');
    const page = electron.made[0].webContents;
    assert.equal(bars().at(-1).verlassen, false, 'opened at the start: no bar');
    assert.equal(electron.made[0].bounds.y, 75);

    page.follow('https://sales.example.test:8445/posteingang');
    page.follow('https://sales.example.test:8445/mitschriften/kurs?id=7');
    assert.deepEqual(bars().at(-1), { type: 'external_space_nav', space: 'sales', verlassen: true, zurueck: true });
    assert.deepEqual(electron.made[0].bounds, { x: 0, y: 75 + BAR_HEIGHT, width: 1400, height: 900 - 75 - BAR_HEIGHT }, 'the page moves below the bar');
    assert.doesNotMatch(JSON.stringify(bars()), /example\.test|mitschriften|posteingang/, 'no address reaches the renderer');

    assert.equal(m.back('sales'), true);
    assert.equal(page.getURL(), 'https://sales.example.test:8445/posteingang');
    assert.equal(bars().at(-1).verlassen, true);
    assert.equal(m.back('sales'), true);
    assert.equal(bars().at(-1).verlassen, false, 'back at the start: the bar goes');
    assert.equal(electron.made[0].bounds.y, 75);

    page.follow('https://sales.example.test:8445/mitschriften/kurs');
    assert.equal(m.home('sales'), true);
    assert.deepEqual(loads, ['sales', 'sales'], 'start = the first opening again (check, sign-in)');
    assert.equal(bars().at(-1).verlassen, false);
});

test('"Zurück" skips entries with the same address: one press always shows another page', () => {
    // pure rule: index -> place, the index on screen
    const P = (p) => `https://sales.example.test:8445${p}`;
    assert.equal(backTarget([P(''), P('/post'), P('/mitschriften/kurs'), P('/mitschriften/kurs')], 3), 1);
    assert.equal(backTarget([P(''), P('/post')], 1), 0);
    assert.equal(backTarget([P('/x'), P('/x'), P('/x')], 2), -1, 'nothing different behind: no way back');
    assert.equal(backTarget([P(''), undefined, P('/post')], 2), 1, 'an entry not known counts as different');
    assert.equal(backTarget([], 0), -1);

    // the case from the app: the course notes were reached through a detour that left a second
    // entry of the same page (sign-in redirect); the first press used to change nothing
    const { m, electron, bars } = manager();
    m.show('sales');
    const page = electron.made[0].webContents;
    page.follow('https://sales.example.test:8445/posteingang');
    page.follow('https://sales.example.test:8445/mitschriften/kurs?id=7');
    page.follow('https://sales.example.test:8445/mitschriften/kurs?id=7&angemeldet=1');
    assert.equal(bars().at(-1).zurueck, true);
    assert.equal(m.back('sales'), true);
    assert.equal(page.getURL(), 'https://sales.example.test:8445/posteingang', 'the first press leaves the course notes');
    assert.equal(m.back('sales'), true);
    assert.equal(bars().at(-1).verlassen, false, 'the second reaches the start');

    // only repeats of the same page behind it: the bar offers no "Zurück"
    const two = manager();
    two.m.show('sales');
    const again = two.electron.made[0].webContents;
    again.follow('https://sales.example.test:8445/post', true);
    assert.equal(two.bars().at(-1).zurueck, true);
    again.follow('https://sales.example.test:8445/post?neu=1', true);
    assert.equal(two.bars().at(-1).zurueck, true, 'the start is still behind, a different page');
});

test('a link inside the page (only the fragment or history.pushState) counts too', () => {
    const { m, electron, bars } = manager();
    m.show('sales');
    electron.made[0].webContents.follow('https://sales.example.test:8445/freigaben', true);
    assert.equal(bars().at(-1).verlassen, true);
});

test('only the space on screen is driven; leaving it removes the bar', () => {
    const { m, electron, bars } = manager({ SALES_UI_URL: START, EVENT_UI_URL: 'https://events.example.test/' });
    m.show('sales');
    electron.made[0].webContents.follow('https://sales.example.test:8445/post');
    m.show('events');
    assert.deepEqual(bars().at(-1), { type: 'external_space_nav', space: 'events', verlassen: false, zurueck: false });
    assert.equal(m.back('sales'), false, 'Sales is not on screen');
    assert.equal(m.home('sales'), false);
    m.hideAll();
    assert.deepEqual(bars().at(-1), { type: 'external_space_nav', space: null, verlassen: false, zurueck: false });
    assert.equal(m.back('gibt-es-nicht'), false);
});

test('the renderer shows the bar only for a page away from its start, with a title and aria-label on each button', () => {
    const label = (id) => ({ sales: 'Sales' }[id] || id);
    assert.deepEqual(view({ space: 'sales', verlassen: false, zurueck: true }, label), { shown: false, space: 'sales', back: false, home: false, name: '' });
    assert.deepEqual(view({ space: 'sales', verlassen: true, zurueck: false }, label), { shown: true, space: 'sales', back: false, home: true, name: 'Sales' });
    assert.deepEqual(view({ space: 'sales', verlassen: true, zurueck: true }, label), { shown: true, space: 'sales', back: true, home: true, name: 'Sales' });
    assert.equal(view({ space: null, verlassen: true, zurueck: true }, label).shown, false);

    const source = fs.readFileSync(path.join(__dirname, 'renderer', 'space-bar.js'), 'utf8');
    assert.match(source, /back\.title = /);
    assert.match(source, /back\.setAttribute\('aria-label', /);
    assert.match(source, /home\.title = /);
    assert.match(source, /home\.setAttribute\('aria-label', /);
    assert.match(source, /top: 75px; height: 28px;/, 'the bar sits where the page made room');
});

test('main, preload and page are wired to the bar', () => {
    const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');
    const main = read('main.js');
    assert.match(main, /ipcMain\.on\('external-space-back', \(_event, id\) => \{\s*if \(externalSpaces && externalSpaces\.has\(id\)\) externalSpaces\.back\(id\);/);
    assert.match(main, /ipcMain\.on\('external-space-home', \(_event, id\) => \{\s*if \(externalSpaces && externalSpaces\.has\(id\)\) externalSpaces\.home\(id\);/);
    const preload = read('preload.js');
    assert.match(preload, /externalSpaceBack: \(id\) => ipcRenderer\.send\('external-space-back', id\)/);
    assert.match(preload, /externalSpaceHome: \(id\) => ipcRenderer\.send\('external-space-home', id\)/);
    assert.match(preload, /message\.type === 'external_space_nav'/);
    assert.match(read('renderer', 'index.html'), /<script defer src="space-bar\.js"><\/script>/);
});

test('Events: the page goes from its start to its sign-in by itself; that is no "away", no bar', async () => {
    const EVENTS = 'https://events.example.test:3170/';
    const { m, electron, bars } = manager({ EVENT_UI_URL: EVENTS }, { redirect: 'https://events.example.test:3170/anmelden' });
    m.show('events');
    await m.ready('events'); // Events loads after its sign-in attempt (events-access.js); without a key there is none
    const page = electron.made[0].webContents;
    assert.equal(page.getURL(), 'https://events.example.test:3170/anmelden');
    assert.deepEqual(bars().at(-1), { type: 'external_space_nav', space: 'events', verlassen: false, zurueck: false }, 'landing on the sign-in: no bar');
    assert.equal(electron.made[0].bounds.y, 75, 'the page keeps its place');

    page.follow('https://events.example.test:3170/termine');     // the user, after the landing time
    assert.equal(bars().at(-1).verlassen, true, 'a page the user went to: the bar');
    assert.equal(m.back('events'), true);
    assert.equal(bars().at(-1).verlassen, false, 'back on the sign-in it landed on: the bar goes');

    // the pure rule
    assert.equal(barState(EVENTS, EVENTS + 'anmelden', true, false, ['https://events.example.test:3170/anmelden']).verlassen, false);
    assert.equal(barState(EVENTS, EVENTS + 'termine', true, false, ['https://events.example.test:3170/anmelden']).verlassen, true);
});

/** Just enough of a page for create(): elements with attributes, a body with a class list. */
function fakePage() {
    const classes = new Set();
    const el = (tag) => ({
        tag, hidden: false, attrs: {}, children: [], textContent: '', className: '',
        setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); },
        appendChild(c) { this.children.push(c); }, addEventListener() {},
    });
    const body = el('body');
    body.classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) };
    return { doc: { head: el('head'), body, createElement: el }, body };
}

test('while the bar is shown the space sign top right moves below it, and back when it goes', () => {
    const { doc, body } = fakePage();
    const made = create(doc, { externalSpaceBack() {}, externalSpaceHome() {} }, (id) => ({ events: 'Events' }[id] || id));
    const style = doc.head.children[0].textContent;
    const top = (rule) => Number((style.match(new RegExp(rule + String.raw`\s*\{[^}]*top:\s*(\d+)px`)) || [])[1]);
    const indicatorTop = Number(fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'space-nav.css'), 'utf8')
        .match(/#space-indicator \{[^}]*top: (\d+)px/)[1]);
    assert.ok(top('#space-bar') + BAR_HEIGHT > indicatorTop, 'without the move the bar would cover the sign (the case seen)');
    assert.ok(top(String.raw`body\.space-bar-open #space-indicator`) >= top('#space-bar') + BAR_HEIGHT, 'moved: below the bar');

    made.render({ space: 'events', verlassen: true, zurueck: false });
    assert.equal(body.classList.contains('space-bar-open'), true);
    made.render({ space: 'events', verlassen: false, zurueck: false });
    assert.equal(body.classList.contains('space-bar-open'), false);
});
