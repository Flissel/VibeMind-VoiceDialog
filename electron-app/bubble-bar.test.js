// "In Ideas it is not the same for all: in one bubble Summarize, White Paper, the Eval button,
// Start Voice and the chat are missing" (2026-11-23). Every open bubble now has one fixed bar,
// the same in an empty and a full one, below the header, covering nothing (bubble-bar.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const bar = require('./renderer/bubble-bar');

const BUBBLE = '00000000-0000-4000-8000-00000000000b';
const SENTENCES = { summary: 'Fasse diese Bubble zusammen', whitepaper: 'Erstelle ein White Paper aus dieser Bubble',
    evaluate: 'Bewerte diese Bubble',
    category: {
        marketing: 'Ordne diese Bubble als Marketing ein', crowdfunding: 'Ordne diese Bubble als Crowdfunding ein',
        code_project: 'Ordne diese Bubble als Code-Projekt ein', research: 'Ordne diese Bubble als Recherche ein',
        general: 'Ordne diese Bubble als Allgemein ein', none: 'Nimm die Einordnung dieser Bubble weg',
    } };

function element(doc, tag) {
    const classes = new Set();
    const listeners = {};
    const attrs = {};
    const el = {
        tag, id: '', children: [], parentNode: null, textContent: '', title: '', value: '', type: '',
        disabled: false, hidden: false, dataset: {}, style: {}, className: '',
        classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
            toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
        setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null),
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        fire(type, event = {}) { for (const fn of listeners[type] || []) fn({ currentTarget: el, target: el, stopPropagation() {}, ...event }); },
        click() { if (!el.disabled) el.fire('click', { isTrusted: false }); },
        append(...kids) { for (const k of kids) { k.parentNode = el; el.children.push(k); } },
        contains(other) { for (let n = other; n; n = n.parentNode) if (n === el) return true; return false; },
        focus() { doc.activeElement = el; },
        getBoundingClientRect: () => ({ left: 600, right: 760, top: 50, bottom: 78, width: 160, height: 28 }),
        insertBefore(kid, next) {
            kid.parentNode = el;
            const at = next ? el.children.indexOf(next) : -1;
            if (at < 0) el.children.push(kid); else el.children.splice(at, 0, kid);
        },
    };
    Object.defineProperty(el, 'nextSibling', { get: () => {
        const kids = el.parentNode ? el.parentNode.children : [];
        return kids[kids.indexOf(el) + 1] || null;
    } });
    return el;
}

function page({ cards = [], view = 'karten', voice = true } = {}) {
    const doc = { body: null, activeElement: null };
    const all = (node, out = []) => { out.push(node); for (const k of node.children) all(k, out); return out; };
    doc.createElement = (tag) => element(doc, tag);
    doc.getElementById = (id) => all(doc.root).find((n) => n.id === id) || null;
    doc.root = element(doc, 'html');
    doc.body = element(doc, 'body');
    doc.root.append(doc.body);
    const spaceView = element(doc, 'div'); spaceView.id = 'space-view';
    const header = element(doc, 'div'); header.id = 'space-header';
    const canvasEl = element(doc, 'div'); canvasEl.id = 'space-canvas';
    spaceView.append(header, canvasEl);
    const indicator = element(doc, 'span'); indicator.id = 'voice-indicator'; indicator.className = 'inactive';
    const status = element(doc, 'span'); status.id = 'voice-status'; status.textContent = 'Voice: Inactive';
    const oldVoice = element(doc, 'button'); oldVoice.id = 'voice-btn';
    const score = element(doc, 'span'); score.id = 'eval-toggle-score'; score.textContent = '—';
    doc.body.append(spaceView, indicator, status, oldVoice, score);

    const calls = { sent: [], zoom: [], search: [], views: [], voice: 0, eval: 0, runs: [], folded: false };
    oldVoice.click = () => { calls.voice += 1; };
    let shownView = view;
    let query = '';
    const spaceCanvas = {
        lastNodes: cards,
        currentView: () => shownView,
        cardsState: () => (shownView === 'karten' ? { count: cards.length, shown: cards.length, query, smaller: true, bigger: false } : null),
        searchCards: (text) => { query = text; calls.search.push(text); return true; },
        zoomBy: (step) => { calls.zoom.push(step); return true; },
        showView: (name) => { shownView = name; calls.views.push(name); },
    };
    const win = {
        spaceCanvas,
        vibemind: { bubbleSentences: SENTENCES, ...(voice ? { startVoice() {} } : {}) },
        VibeIdeasChat: {
            submit: (text, opts) => { calls.sent.push([text, opts.typed]); return Promise.resolve(); },
            fold: (f) => { calls.folded = f; },
            folded: () => calls.folded,
        },
        toggleEvalPanel: () => { calls.eval += 1; },
        // index.html: starts a run; the bar must never call it (the run starts only in the panel)
        startBewertung: (e) => { calls.runs.push(e.isTrusted === true); return calls.runs.length === 1; },
    };
    const b = bar.create(doc, win);
    b.mount();
    const ids = () => all(b.element).filter((n) => n.id).map((n) => n.id);
    return { doc, win, b, calls, spaceView, header, indicator, status, score, ids, btn: (id) => doc.getElementById(id) };
}

const threeCards = [{ id: 'k1', title: 'Karte 1' }, { id: 'k2', title: 'Karte 2' }, { id: 'k3', title: 'Karte 3' }];

test('the same buttons, in the same order, in an empty and in a full bubble', () => {
    const full = page({ cards: threeCards });
    const empty = page({ cards: [] });
    const expected = ['bubble-bar', 'bubble-search', 'bubble-count', 'bubble-zoom-out', 'bubble-zoom-in', 'bubble-view-btn',
        'bubble-summary-btn', 'bubble-whitepaper-btn', 'bubble-eval-btn', 'bubble-cat-btn', 'bubble-voice-btn', 'bubble-chat-btn'];
    assert.deepEqual(full.ids(), expected);
    assert.deepEqual(empty.ids(), expected);
    // labels in German, the same everywhere
    for (const p of [full, empty]) {
        assert.equal(p.btn('bubble-summary-btn').textContent, 'Zusammenfassung');
        assert.equal(p.btn('bubble-whitepaper-btn').textContent, 'White Paper');
        assert.equal(p.btn('bubble-eval-btn').textContent, 'Bewerten');
        assert.equal(p.btn('bubble-cat-btn').textContent, 'Einordnung');
        assert.equal(p.btn('bubble-voice-btn').textContent, 'Sprache starten');
        assert.equal(p.btn('bubble-chat-btn').textContent, 'Chat ausblenden');
    }
    assert.equal(full.btn('bubble-count').textContent, '3 Karten');
    assert.equal(empty.btn('bubble-count').textContent, '0 Karten');
});

test('below the header, covering nothing: a row of its own, the view knows it', () => {
    const p = page({ cards: threeCards });
    assert.equal(p.b.element.parentNode, p.spaceView);
    assert.equal(p.spaceView.children.indexOf(p.b.element), p.spaceView.children.indexOf(p.header) + 1);
    assert.ok(p.spaceView.classList.contains('with-bar'));
    p.b.mount();
    assert.equal(p.spaceView.children.filter((c) => c.id === 'bubble-bar').length, 1, 'mounted once');
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'bubble-bar.css'), 'utf8');
    assert.match(css, /#space-view\.with-bar #space-canvas \{\s*height: calc\(100% - 84px\);/);
    assert.match(css, /#space-view\.with-bar #ideas-chat \{\s*top: 84px;/);
    // the controls every view used to bring along are hidden inside a bubble: the bar works them
    for (const old of ['.kv-bar', '.kv-back', '.mermaid-zoom-controls', '.canvas-toolbar', '.zoom-controls', '.ideas-empty-hint']) {
        assert.ok(css.includes(`#space-view.with-bar ${old}`), old);
    }
    assert.ok(css.includes('body.bubble-open #eval-toggle') && css.includes('body.bubble-open #voice-panel'));
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.match(html, /<script defer src="bubble-bar\.js"><\/script>/);
    assert.doesNotMatch(html, /edge-bar\.js/);
    assert.match(html, /<div id="space-canvas"><\/div>\s*<!-- [^>]*-->\s*<\/div>/, 'the bubble view holds only header and canvas');
    assert.match(html, /<button id="back-btn">← Zurück<\/button>/, 'German in the header too');
    assert.match(fs.readFileSync(path.join(__dirname, 'renderer', 'styles.css'), 'utf8'), /styles\/bubble-bar\.css/);
});

test('mounting again writes no class: the observer on the class of the view would call it without end', () => {
    const p = page({ cards: threeCards });
    let writes = 0;
    const add = p.spaceView.classList.add;
    p.spaceView.classList.add = (c) => { writes += 1; add(c); };
    p.b.mount();
    p.b.mount();
    assert.equal(writes, 0);
    // the watch: one change of the view, one sync, then quiet
    let observed = null;
    class Observer { constructor(fn) { this.fn = fn; } observe(el) { if (el === p.spaceView) observed = this.fn; } }
    p.b.watch(Observer);
    observed();
    observed();
    assert.equal(writes, 0);
    assert.ok(p.doc.body.classList.contains('bubble-open'));
});

test('what cannot work now is switched off with its reason, not gone', () => {
    const empty = page({ cards: [], voice: false });
    for (const id of ['bubble-summary-btn', 'bubble-whitepaper-btn', 'bubble-view-btn']) {
        assert.equal(empty.btn(id).disabled, true, id);
        assert.equal(empty.btn(id).title, 'Noch keine Karten in dieser Bubble', id);
    }
    assert.equal(empty.btn('bubble-voice-btn').disabled, true);
    assert.equal(empty.btn('bubble-voice-btn').title, 'Sprachdienst nicht verfügbar');
    assert.equal(empty.btn('bubble-eval-btn').disabled, false, 'an empty bubble can be evaluated too');
    assert.equal(empty.btn('bubble-chat-btn').disabled, false);
    assert.equal(empty.btn('bubble-search').disabled, false);

    const plan = bar.plan({ view: 'karten', cards: { count: 2, shown: 2, query: '', smaller: true, bigger: true } });
    assert.equal(plan.summary.title, 'Gehirn-Chat nicht verfügbar');
    assert.equal(plan.evaluate.disabled, true);
    assert.equal(plan.chat.disabled, true);
    assert.equal(plan.chat.title, 'Chat nur im Ideen-Bereich');
});

test('Zusammenfassung and White Paper send the fixed sentence through the chat, typed only on a click of the person', () => {
    const p = page({ cards: threeCards });
    p.btn('bubble-summary-btn').fire('click', { isTrusted: true });
    p.btn('bubble-whitepaper-btn').fire('click', { isTrusted: true });
    p.btn('bubble-summary-btn').fire('click', { isTrusted: false });   // raised by a script
    assert.deepEqual(p.calls.sent, [[SENTENCES.summary, true], [SENTENCES.whitepaper, true], [SENTENCES.summary, false]]);
    assert.equal(p.btn('bubble-summary-btn').title, `Schickt „${SENTENCES.summary}“ an das Gehirn`);
    const empty = page({ cards: [] });
    empty.btn('bubble-summary-btn').fire('click', { isTrusted: true });
    assert.deepEqual(empty.calls.sent, [], 'switched off sends nothing');
});

test('search, zoom and the view work the canvas; in the diagram the search is off, the zoom works the diagram', () => {
    const p = page({ cards: threeCards });
    const search = p.btn('bubble-search');
    search.value = 'Karte 2';
    search.fire('input');
    assert.deepEqual(p.calls.search, ['Karte 2']);
    assert.equal(p.btn('bubble-zoom-in').disabled, true, 'biggest size reached');
    p.btn('bubble-zoom-out').fire('click');
    assert.deepEqual(p.calls.zoom, [-1]);
    p.btn('bubble-view-btn').fire('click');
    assert.deepEqual(p.calls.views, ['graph']);
    assert.equal(p.btn('bubble-view-btn').textContent, 'Karten');
    assert.equal(search.disabled, true);
    assert.equal(search.title, 'Suche gilt den Karten – erst „Karten“ wählen');
    assert.equal(p.btn('bubble-zoom-in').disabled, false);
    assert.equal(p.btn('bubble-zoom-in').title, 'Verbindungsbild vergrößern');
    p.btn('bubble-view-btn').fire('click');
    assert.deepEqual(p.calls.views, ['graph', 'karten']);
});

test('voice, evaluation and chat: the bar shows their state and works them', () => {
    const p = page({ cards: threeCards });
    p.btn('bubble-voice-btn').fire('click');
    assert.equal(p.calls.voice, 1, 'the old voice button keeps the voice state; the bar clicks it');
    p.indicator.className = 'active';
    p.b.render();
    assert.equal(p.btn('bubble-voice-btn').textContent, 'Sprache stoppen');
    p.indicator.className = 'connecting';
    p.b.render();
    assert.equal(p.btn('bubble-voice-btn').disabled, true);
    assert.deepEqual(bar.voiceState({ available: true, indicator: 'inactive', status: 'Voice: Error' }).state, 'fehler');

    p.score.textContent = '46';
    p.btn('bubble-eval-btn').fire('click', { isTrusted: true });
    assert.deepEqual(p.calls.runs, [], 'Bewerten never starts a run: that is only in the panel');
    assert.equal(p.calls.eval, 1, 'the press opens the panel with the last run');
    p.btn('bubble-eval-btn').fire('click', { isTrusted: true });
    assert.equal(p.calls.eval, 2, 'a second press closes it again');
    assert.deepEqual(p.calls.runs, []);
    assert.equal(p.btn('bubble-eval-btn').textContent, 'Bewerten · 46');
    assert.equal(p.btn('bubble-eval-btn').title, 'Zeigt die letzte Bewertung (46); neu bewerten im Panel');

    p.btn('bubble-chat-btn').fire('click');
    assert.equal(p.calls.folded, true);
    assert.equal(p.btn('bubble-chat-btn').textContent, 'Chat einblenden');
    assert.equal(p.btn('bubble-chat-btn').getAttribute('aria-pressed'), 'false');
});

// ---- the reasons of a bubble: in the database, "0" in the app ----

function canvasWorld(rowsById) {
    const events = [];
    const asked = [];
    const warned = [];
    const window = {
        vibemind: { supabase: { url: 'http://db', anonKey: 'k' } },
        multiverseApp: { getBubbleById: () => null },
        dispatchEvent: (e) => { events.push(e); return true; },
    };
    const context = {
        window,
        document: { getElementById: () => null, querySelector: () => null, createElement: () => ({ setAttribute() {} }) },
        console: { log() {}, warn(...a) { warned.push(a.join(' ')); }, error() {} },
        setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
        fetch: async (url) => {
            const id = /\/ideas\?id=eq\.([^&]+)/.exec(url);
            if (id) asked.push(decodeURIComponent(id[1]));
            return { ok: true, json: async () => (id && rowsById[decodeURIComponent(id[1])] ? [rowsById[decodeURIComponent(id[1])]] : []) };
        },
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8'), context);
    const canvas = Object.create(window.UniverseCanvas.prototype);
    canvas.container = { parentNode: null };
    return { canvas, events, asked, window, warned };
}

test('opening a bubble loads its row from the database, so its reasons show', async () => {
    const reasons = [{ id: 'r1', text: 'Grund eins', karten: ['k1'], erstellt_am: '2026-11-23T10:00:00Z' },
        { id: 'r2', text: 'Grund zwei', karten: [], erstellt_am: '2026-11-23T11:00:00Z' }];
    const w = canvasWorld({ [BUBBLE]: { id: BUBBLE, metadata: { bewertungen: reasons } } });
    w.canvas.setBubble(BUBBLE);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(w.asked, [BUBBLE]);
    const announced = w.events.filter((e) => e.type === 'vibemind:bubble-row');
    assert.equal(announced.length, 1);
    assert.equal(announced[0].detail.row.metadata.bewertungen.length, 2);
    // the chat's list counts what came: 2, not 0
    const { reasonsFor } = require('./renderer/ideas-chat');
    assert.equal(reasonsFor(announced[0].detail.row, [{ id: 'k1', title: 'Karte 1' }]).length, 2);
    // the same bubble again: no second load from setBubble (the 5-s poll repeats it)
    w.canvas.setBubble(BUBBLE);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(w.asked, [BUBBLE]);
});

test('a row that arrives after another bubble was opened is not announced', async () => {
    const other = '00000000-0000-4000-8000-00000000000c';
    const w = canvasWorld({ [BUBBLE]: { id: BUBBLE, metadata: { bewertungen: [] } } });
    w.canvas.setBubble(BUBBLE);
    w.canvas.bubbleId = other;   // the person opened another bubble while the answer was on its way
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(w.events.filter((e) => e.type === 'vibemind:bubble-row').length, 0);
});

test('the chat takes the reasons of the row the canvas announces', () => {
    const src = fs.readFileSync(path.join(__dirname, 'renderer', 'ideas-chat.js'), 'utf8');
    assert.match(src, /addEventListener\('vibemind:bubble-row', \(event\) => bubbleRow\(event\.detail && event\.detail\.row\)\)/);
});

test('the old result windows are gone: nobody sends idea_summarized or white_paper_generated any more', () => {
    const renderer = path.join(__dirname, 'renderer');
    for (const file of ['summaries-panel.js', 'whitepaper-panel.js']) {
        assert.ok(!fs.existsSync(path.join(renderer, file)), file);
    }
    const sources = [path.join(renderer, 'index.html'), path.join(renderer, 'handlers', 'canvas-handlers.js'),
        path.join(renderer, 'styles', 'panels.css'), path.join(renderer, 'styles', 'bubble-bar.css')]
        .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const gone of ['summaries-panel', 'whitepaper-panel', 'summaries-toggle', 'whitepaper-toggle',
        'idea_summarized', 'white_paper_generated', 'summariesPanel', 'whitepaperPanel']) {
        assert.ok(!sources.includes(gone), gone);
    }
});

test('the bar does not jump: "Bewerten" keeps its width with or without a count', () => {
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'bubble-bar.css'), 'utf8');
    // measured in Chromium at 12px: "Bewerten" 71 px, "Bewerten · 47" 94 px, "Bewerten · 999" 100 px
    assert.match(css, /#bubble-bar #bubble-eval-btn \{\s*min-width: 104px;\s*font-variant-numeric: tabular-nums;/);
});

test('a sentence button opens a folded chat: its answer is seen, the press does not seem lost (Lauf 23)', () => {
    const p = page({ cards: threeCards });
    p.calls.folded = true;
    p.btn('bubble-whitepaper-btn').fire('click', { isTrusted: true });
    assert.equal(p.calls.folded, false);
    assert.deepEqual(p.calls.sent, [[SENTENCES.whitepaper, true]]);
});

// ---- a marketing idea is neither evaluated nor promoted (ideas.category) ----

const NICHT_BEWERTET = 'Marketing-Ideen werden nicht bewertet und nicht befördert. Ändern über „Einordnung“.';

test('a marketing idea: Bewerten is off with its reason; Zusammenfassung and White Paper stay', () => {
    const p = page({ cards: threeCards });
    p.score.textContent = '46';
    p.win.spaceCanvas.category = 'marketing';
    const before = p.ids();
    p.b.render();
    const button = p.btn('bubble-eval-btn');
    assert.deepEqual([button.disabled, button.title, button.textContent, button.getAttribute('aria-pressed')],
        [true, NICHT_BEWERTET, 'Bewerten', 'false']);
    assert.deepEqual(p.ids(), before, 'switched off, never removed');
    button.fire('click', { isTrusted: true });
    assert.equal(p.calls.eval, 0);
    p.btn('bubble-summary-btn').fire('click', { isTrusted: true });
    p.btn('bubble-whitepaper-btn').fire('click', { isTrusted: true });
    assert.equal(p.calls.sent.length, 2);
});

test('only the exact word marketing counts; every other category is as without one', () => {
    const env = { view: 'karten', cards: null, toggleEval() {}, score: '46', evalOpen: true };
    const today = bar.plan(env).evaluate;
    assert.equal(today.disabled, false);
    for (const category of [undefined, null, '', 'projekt', 'Marketing', ' marketing', 7, {}, ['marketing']]) {
        assert.deepEqual(bar.plan({ ...env, category }).evaluate, today, JSON.stringify(category));
    }
    assert.equal(bar.plan({ ...env, category: 'marketing' }).evaluate.disabled, true);
});

test('the bar follows a change of the category at once, in both directions', () => {
    const p = page({ cards: threeCards });
    const listeners = {};
    p.win.addEventListener = (type, fn) => { listeners[type] = fn; };
    p.b.watch(null);
    for (const [category, disabled] of [['marketing', true], [null, false]]) {
        p.win.spaceCanvas.category = category;
        listeners['vibemind:bubble-category']();
        assert.equal(p.btn('bubble-eval-btn').disabled, disabled);
    }
});

// ---- the button Einordnung: sets and removes ideas.category by a fixed sentence ----

const CATEGORY_IDS = ['bubble-cat-marketing', 'bubble-cat-crowdfunding', 'bubble-cat-code_project', 'bubble-cat-research',
    'bubble-cat-general', 'bubble-cat-none'];

/** The page with the listeners of the window, the bubble open and its category as the canvas has it. */
function categoryPage({ category = null, loaded = true, cards = threeCards, view = 'karten' } = {}) {
    const p = page({ cards, view });
    const listeners = {};
    const rows = [];
    p.win.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    Object.assign(p.win.spaceCanvas, { category, categoryLoaded: loaded, bubbleId: BUBBLE, reloadBubbleRow: () => { rows.push(p.win.spaceCanvas.bubbleId); } });
    let sync = null;
    class Observer { constructor(fn) { this.fn = fn; } observe(el) { if (el === p.spaceView) sync = this.fn; } }
    p.b.watch(Observer);
    p.b.render();
    const fire = (type, event = {}) => {
        const e = { type, stopped: false, prevented: false, target: p.doc.body, preventDefault() { this.prevented = true; },
            stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, ...event };
        for (const fn of listeners[type] || []) fn(e);
        return e;
    };
    const cat = p.btn('bubble-cat-btn');
    return { ...p, rows, fire, sync: () => sync(), cat, menu: p.btn('bubble-cat-menu'), open: () => cat.fire('click', { isTrusted: true }),
        items: CATEGORY_IDS.map((id) => p.btn(id)), shown: () => !p.btn('bubble-cat-menu').hidden };
}

test('Einordnung opens a menu with the six choices, closed at first; a second press closes it', () => {
    const p = categoryPage();
    assert.equal(p.shown(), false);
    assert.deepEqual(['aria-haspopup', 'aria-expanded', 'aria-controls'].map((a) => p.cat.getAttribute(a)), ['menu', 'false', 'bubble-cat-menu']);
    assert.equal(p.menu.getAttribute('role'), 'menu');
    assert.equal(p.menu.getAttribute('aria-label'), 'Einordnung der Bubble');
    p.open();
    assert.equal(p.shown(), true);
    assert.equal(p.cat.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(p.menu.children.map((c) => [c.id, c.textContent, c.getAttribute('role')]), [
        ['bubble-cat-marketing', 'Marketing', 'menuitemradio'], ['bubble-cat-crowdfunding', 'Crowdfunding', 'menuitemradio'],
        ['bubble-cat-code_project', 'Code-Projekt', 'menuitemradio'], ['bubble-cat-research', 'Recherche', 'menuitemradio'],
        ['bubble-cat-general', 'Allgemein', 'menuitemradio'], ['bubble-cat-none', 'Ohne Einordnung', 'menuitemradio']]);
    p.open();
    assert.equal(p.shown(), false);
    assert.equal(p.cat.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(p.calls.sent, [], 'opening and closing sends nothing');
});

test('a choice sends its fixed sentence, closes the menu, opens a folded chat and shows nothing as set in advance', () => {
    for (const [i, key] of ['marketing', 'crowdfunding', 'code_project', 'research', 'general', 'none'].entries()) {
        const p = categoryPage({ category: 'projekt' });
        p.calls.folded = true;
        p.open();
        p.items[i].fire('click', { isTrusted: true });
        assert.deepEqual(p.calls.sent, [[SENTENCES.category[key], true]], key);
        assert.equal(p.shown(), false);
        assert.equal(p.calls.folded, false);
        assert.equal(p.cat.textContent, 'Einordnung: projekt', 'only the database says what is set');
    }
});

test('a click raised by a script sends untyped, a switched-off choice sends nothing', () => {
    const p = categoryPage({ category: 'marketing' });
    p.open();
    p.items[1].fire('click', { isTrusted: false });
    assert.deepEqual(p.calls.sent, [[SENTENCES.category.crowdfunding, false]]);
    p.open();
    p.items[0].fire('click', { isTrusted: true });
    assert.equal(p.calls.sent.length, 1, 'marketing is set already');
});

test('the current category is on the button and marked in the menu; it alone cannot be chosen', () => {
    for (const [category, label, at] of [['marketing', 'Einordnung: Marketing', 0], ['code_project', 'Einordnung: Code-Projekt', 2],
        ['general', 'Einordnung: Allgemein', 4], [null, 'Einordnung', 5], ['', 'Einordnung', 5]]) {
        const p = categoryPage({ category });
        assert.equal(p.cat.textContent, label);
        assert.deepEqual(p.items.map((i) => i.getAttribute('aria-checked')), CATEGORY_IDS.map((_, i) => String(i === at)), label);
        assert.deepEqual(p.items.map((i) => i.disabled), CATEGORY_IDS.map((_, i) => i === at), label);
    }
});

test('while the category is loading nothing is marked as current, not even "Ohne Einordnung"', () => {
    const p = categoryPage({ loaded: false });
    assert.equal(p.cat.textContent, 'Einordnung');
    assert.ok(p.items.every((i) => i.getAttribute('aria-checked') === 'false' && !i.disabled));
    // the row came and has no category: no vibemind:bubble-category then (nothing changed), only the row
    p.win.spaceCanvas.categoryLoaded = true;
    p.fire('vibemind:bubble-row');
    assert.equal(p.items[5].disabled, true);
});

test('a category this app does not know is shown as text, breaks nothing and can be changed', () => {
    const p = categoryPage({ category: '<b>projekt</b>' });
    assert.equal(p.cat.textContent, 'Einordnung: <b>projekt</b>');
    assert.ok(p.items.every((i) => !i.disabled && i.getAttribute('aria-checked') === 'false'));
    for (const name of ['constructor', 'none', 'toString']) {
        const q = categoryPage({ category: name });
        assert.equal(q.cat.textContent, `Einordnung: ${name}`);
        assert.ok(q.items.every((i) => !i.disabled), name);
    }
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'renderer', 'bubble-bar.js'), 'utf8'), /innerHTML/);
});

test('Einordnung works in a bubble without cards, in both views', () => {
    for (const view of ['karten', 'graph']) {
        const p = categoryPage({ cards: [], view });
        assert.equal(p.cat.disabled, false, view);
        p.open();
        p.items[0].fire('click', { isTrusted: true });
        assert.deepEqual(p.calls.sent, [[SENTENCES.category.marketing, true]], view);
    }
});

test('switched off with its reason: no chat, or a database without the column', () => {
    const p = categoryPage();
    p.open();
    p.win.UniverseCanvas = { _noCategory: true };
    p.b.render();
    assert.deepEqual([p.cat.disabled, p.cat.title, p.shown()], [true, 'Diese Datenbank kennt keine Einordnung', false]);
    p.win.UniverseCanvas._noCategory = false;
    p.win.VibeIdeasChat = null;
    p.b.render();
    assert.deepEqual([p.cat.disabled, p.cat.title], [true, 'Gehirn-Chat nicht verfügbar']);
    p.cat.fire('click', { isTrusted: true });
    assert.equal(p.shown(), false);
    // an older preload without these sentences
    const old = bar.plan({ view: 'karten', cards: null, submit() {}, sentences: { summary: 'x' } }).category;
    assert.deepEqual([old.disabled, old.title], [true, 'Gehirn-Chat nicht verfügbar']);
});

test('Escape closes the menu and only the menu: the scene must not leave the bubble', () => {
    const p = categoryPage();
    assert.equal(p.fire('keydown', { key: 'Escape' }).stopped, false, 'closed: the key is not ours');
    p.open();
    const e = p.fire('keydown', { key: 'Escape' });
    assert.deepEqual([p.shown(), e.stopped, e.prevented], [false, true, true]);
    assert.equal(p.doc.activeElement, p.cat, 'the focus goes back to the button');
});

test('the keys of the menu: arrows, Home and End skip the current one, Tab closes; none reaches the scene', () => {
    const p = categoryPage({ category: 'marketing' });
    const key = (el, name) => {
        const seen = { stopped: false, prevented: false };
        el.fire('keydown', { key: name, stopPropagation() { seen.stopped = true; }, preventDefault() { seen.prevented = true; } });
        return seen;
    };
    assert.deepEqual(key(p.cat, 'ArrowDown'), { stopped: true, prevented: true });
    assert.equal(p.shown(), true);
    assert.equal(p.doc.activeElement, p.items[1], 'the first that can be chosen');
    for (const [name, at] of [['ArrowDown', 2], ['End', 5], ['ArrowDown', 1], ['ArrowUp', 5], ['Home', 1]]) {
        assert.deepEqual(key(p.menu, name), { stopped: true, prevented: true }, name);
        assert.equal(p.doc.activeElement, p.items[at], name);
    }
    // Enter and space stay the browser's own: they become a click of the person
    assert.deepEqual(key(p.menu, 'Enter'), { stopped: true, prevented: false });
    assert.equal(p.shown(), true);
    key(p.menu, 'Tab');
    assert.equal(p.shown(), false);
    assert.equal(key(p.cat, 'Enter').stopped, true, 'Enter on the button must not enter a bubble of the scene');
});

test('a held key chooses nothing: the repeat of Enter and Space does nothing on the button and in the menu', () => {
    const p = categoryPage();
    const press = (el, name, repeat) => {
        const seen = { stopped: false, prevented: false };
        el.fire('keydown', { key: name, repeat, stopPropagation() { seen.stopped = true; }, preventDefault() { seen.prevented = true; } });
        return seen;
    };
    // the browser makes the click of a keydown (Enter) or of a keyup after it (Space): prevented, there is none
    for (const name of ['Enter', ' ']) {
        assert.deepEqual(press(p.cat, name, true), { stopped: true, prevented: true }, 'button ' + name);
        assert.deepEqual(press(p.menu, name, true), { stopped: true, prevented: true }, 'menu ' + name);
        assert.deepEqual(press(p.cat, name, false), { stopped: true, prevented: false }, 'a fresh press works');
        assert.deepEqual(press(p.menu, name, false), { stopped: true, prevented: false }, 'a fresh press works');
    }
});

test('Escape on the button with the menu closed reaches the scene; the held key that closed the menu does not', () => {
    const p = categoryPage();
    const onButton = () => { let stopped = false; p.cat.fire('keydown', { key: 'Escape', stopPropagation() { stopped = true; }, preventDefault() {} }); return stopped; };
    assert.equal(p.fire('keydown', { key: 'Escape' }).stopped, false);
    assert.equal(onButton(), false, 'the person can leave the bubble');
    p.open();
    assert.equal(p.fire('keydown', { key: 'Escape' }).stopped, true);
    assert.equal(p.fire('keydown', { key: 'Escape', repeat: true }).stopped, true, 'still the press that closed the menu');
    assert.equal(p.fire('keydown', { key: 'Escape', repeat: false }).stopped, false, 'the next press leaves the bubble');
    assert.equal(p.fire('keydown', { key: 'Escape', repeat: true }).stopped, false);
});

test('the row switches off the focused choice: the focus goes to the button, Enter then sends nothing', () => {
    const p = categoryPage({ loaded: false });
    const key = (name) => p.doc.activeElement.fire('keydown', { key: name, preventDefault() {} });
    const jump = () => {
        Object.assign(p.win.spaceCanvas, { category: null, categoryLoaded: false });
        p.b.render();
        p.open();
        assert.equal(p.doc.activeElement.id, 'bubble-cat-marketing');
        Object.assign(p.win.spaceCanvas, { category: 'marketing', categoryLoaded: true });
        p.fire('vibemind:bubble-category');
        assert.equal(p.doc.activeElement.id, 'bubble-cat-btn');
        assert.equal(p.shown(), true, 'the menu stays open');
    };
    jump();
    p.doc.activeElement.fire('click', { isTrusted: true });   // what the browser makes of Enter
    assert.deepEqual([p.calls.sent, p.shown()], [[], false]);
    jump();
    key('ArrowUp');
    assert.equal(p.doc.activeElement.id, 'bubble-cat-none', 'the last free choice');
    p.fire('keydown', { key: 'Escape' });
    jump();
    key('ArrowDown');
    assert.equal(p.doc.activeElement.id, 'bubble-cat-crowdfunding', 'the first free choice');
    p.win.spaceCanvas.category = 'general';
    p.fire('vibemind:bubble-category');
    assert.equal(p.doc.activeElement, p.items[1], 'a choice still free keeps the focus');
    p.fire('keydown', { key: 'Escape' });
    p.doc.activeElement = p.btn('bubble-search');
    p.win.spaceCanvas.category = 'crowdfunding';
    p.fire('vibemind:bubble-category');
    assert.equal(p.doc.activeElement, p.btn('bubble-search'), 'a closed menu takes no focus');
});

test('from one bubble without a category straight to another: the menu closes at once, before any new data', () => {
    const other = '00000000-0000-4000-8000-00000000000c';
    for (const go of [(c) => c.setBubble(other), (c) => c.leaveBubble()]) {
        const w = canvasWorld({});              // the real canvas; the bar follows its bubble
        const p = categoryPage({ loaded: false });
        w.canvas.setBubble(BUBBLE);
        Object.defineProperty(p.win.spaceCanvas, 'bubbleId', { get: () => w.canvas.bubbleId });
        w.window.__bubbleBar = p.b;
        p.b.render();
        p.open();
        assert.equal(p.shown(), true);
        go(w.canvas);
        assert.equal(p.shown(), false);
        assert.equal(w.events.length, 0, 'no category changed: nothing to announce');
    }
});

test('a bar that fails to draw keeps no bubble from opening or closing: the row is loaded all the same', async () => {
    const w = canvasWorld({ [BUBBLE]: { id: BUBBLE, category: 'marketing', metadata: {} } });
    let draws = 0;
    w.window.__bubbleBar = { render() { draws += 1; throw new Error('kaputt'); } };
    w.canvas.setBubble(BUBBLE);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([w.asked, w.canvas.category, draws], [[BUBBLE], 'marketing', 1]);
    w.canvas._mermaidPollTimer = 1;
    w.canvas.leaveBubble();
    assert.deepEqual([w.canvas.bubbleId, w.canvas.category, w.canvas._mermaidPollTimer], [null, null, null], 'left to the end');
    assert.equal(w.warned.filter((line) => /non-fatal/.test(line)).length, 2);
});

test('a press outside closes the menu, one inside does not', () => {
    const p = categoryPage();
    p.open();
    p.fire('pointerdown', { target: p.items[2] });
    p.fire('pointerdown', { target: p.cat });
    assert.equal(p.shown(), true);
    p.fire('pointerdown', { target: p.btn('space-canvas') });
    assert.equal(p.shown(), false);
});

test('another bubble or leaving closes the menu; a late click sends nothing into the new bubble', () => {
    const p = categoryPage();
    p.open();
    p.win.spaceCanvas.bubbleId = '00000000-0000-4000-8000-00000000000c';
    p.items[0].fire('click', { isTrusted: true });
    assert.deepEqual([p.calls.sent, p.shown()], [[], false]);
    p.open();
    p.win.spaceCanvas.bubbleId = BUBBLE;
    p.fire('vibemind:bubble-row');
    assert.equal(p.shown(), false);
    p.open();
    p.spaceView.classList.add('hidden');
    p.sync();
    assert.equal(p.shown(), false);
});

test('after an answer the row is read again (an empty bubble in the diagram has no poll), then the bar shows it', () => {
    const p = categoryPage({ cards: [], view: 'graph' });
    p.fire('vibemind:sentence-answered');
    assert.deepEqual(p.rows, [BUBBLE]);
    p.win.spaceCanvas.category = 'marketing';
    p.fire('vibemind:bubble-category');
    assert.equal(p.cat.textContent, 'Einordnung: Marketing');
    assert.equal(p.btn('bubble-eval-btn').title, NICHT_BEWERTET);
});

test('the menu lies in the view, not in the bar, which would clip it; above cards and chat, below the header', () => {
    const p = categoryPage();
    p.b.mount();
    assert.equal(p.menu.parentNode, p.spaceView);
    assert.equal(p.spaceView.children.filter((c) => c.id === 'bubble-cat-menu').length, 1);
    p.open();
    assert.deepEqual([p.menu.style.left, p.menu.style.top], ['0px', '32px'], 'below the button, relative to the view');
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'bubble-bar.css'), 'utf8');
    assert.match(css, /#bubble-cat-menu \{[^}]*position: absolute;[^}]*z-index: 195;/);
    assert.match(css, /#bubble-cat-menu\[hidden\] \{\s*display: none;/);
});
