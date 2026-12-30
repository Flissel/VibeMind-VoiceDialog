// The page "Auftraege" (auftraege/index.html) stays loaded between showings. Lauf 10: "Zeig meine
// Auftraege" jumped there, the answer stood in the chat, the page did not show it. It reads again when shown.
// The page has three views (Heute, Projekte, Weiteres), the record of one project, and the chat below.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { summarize } = require('./orders-data');

const html = fs.readFileSync(path.join(__dirname, 'auftraege', 'index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

function element(tag) {
    const el = { tag, children: [], textContent: '', disabled: false, className: '', listeners: {}, dataset: {}, parent: null,
        append(...c) { for (const x of c) { if (x && typeof x === 'object') x.parent = el; } el.children.push(...c); },
        replaceChildren(...c) { el.children = []; el.append(...c); },
        remove() { if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); },
        contains(x) { return el.children.includes(x); },
        focus() {},
        addEventListener(type, fn) { el.listeners[type] = fn; } };
    return el;
}

/** The page in a stand-in document; the read answers as the brain does (orders-data.summarize). */
function page(views, pmViews = [], projects = {}) {
    const byId = { leiste: element(), ansicht: element(), chat: element(), stand: element(), neu: element() };
    const listeners = {};
    const reads = [];
    const pmReads = [];
    const asked = [];
    const timers = [];
    const document = {
        visibilityState: 'visible',
        getElementById: (id) => byId[id],
        createElement: (tag) => element(tag),
        createTextNode: (text) => ({ textContent: text }),
        addEventListener(type, fn) { listeners[type] = fn; },
    };
    const window = { auftraege: {
        lesen: (teil) => (teil === 'pm'
            ? new Promise((resolve) => pmReads.push(() => resolve(pmViews.shift())))
            : new Promise((resolve) => reads.push(() => resolve(views.shift())))),
        pmProjekt: async (slug) => { asked.push(slug); return projects[slug] || { ok: false, text: 'Projekt nicht gefunden.' }; },
        pmChatStand: async () => ({ aktiv: false, text: 'Chat nicht eingerichtet.' }),
        pmChatSenden: async () => ({ ok: false, text: 'nicht' }),
    } };
    vm.runInNewContext(script, { document, window, Date, setInterval: (fn, ms) => timers.push({ fn, ms }) });
    const all = (el, found = []) => { for (const c of el.children || []) { found.push(c); all(c, found); } return found; };
    const inView = () => all(byId.ansicht);
    return {
        reads, pmReads, asked, timers, stand: byId.stand, ansicht: byId.ansicht, leiste: byId.leiste, chat: byId.chat,
        inView,
        // The first line of every list entry: its own text, or the text of the button that opens a project.
        titles: () => inView().filter((el) => el.tag === 'li').map((li) => li.textContent || li.children[0].textContent),
        sections: () => inView().filter((el) => el.tag === 'section'),
        buttons: (klasse) => inView().filter((el) => el.tag === 'button' && (!klasse || el.className === klasse)),
        go(id) { byId.leiste.children.find((b) => b.dataset.id === id).listeners.click(); },
        show() { document.visibilityState = 'visible'; listeners.visibilitychange(); },
        hide() { document.visibilityState = 'hidden'; listeners.visibilitychange(); },
    };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const empty = summarize({ schedule: { executed: { s1: { ok: true, result: { tasks: [] } } } }, research: { ok: true, components: {} }, minibook: { online: false } });
const one = summarize({ schedule: { executed: { s1: { ok: true, result: { tasks: [{ title: 'Termin A', next_run: 'morgen 9:00' }] } } } },
    research: { ok: true, components: {} }, minibook: { online: false } });

test('shown again, the page reads again and shows the new list', async () => {
    const p = page([empty, one]);
    assert.equal(p.reads.length, 1, 'the first read on load');
    p.reads[0](); await flush();
    assert.deepEqual(p.titles(), []);
    p.hide();
    assert.equal(p.reads.length, 1, 'hidden: no read');
    p.show();
    assert.equal(p.reads.length, 2, 'shown: read again');
    p.reads[1](); await flush();
    assert.deepEqual(p.titles(), ['Termin A']);
    assert.match(p.stand.textContent, /^Stand: /);
});

test('one read at a time: shown while the first read runs does not start a second', async () => {
    const p = page([empty, one]);
    p.show();
    assert.equal(p.reads.length, 1);
    p.reads[0](); await flush();
    p.show();
    assert.equal(p.reads.length, 2);
});

const pmCard = (text, extra = {}) => ({ id: 'pm', title: 'Projektmanager', state: 'ok', text, items: [], groups: [], board: [], heute: [], ...extra });
const BOARD = [
    { id: 'datenaufnahme', title: 'Aufnahme', cards: [{ slug: 'gartenhaus', offen: 2, entwuerfe: 1, warnungen: 0, vorschlag: '' }] },
    { id: 'angebot', title: 'Angebot', cards: [{ slug: 'webshop', offen: 0, entwuerfe: 0, warnungen: 1, vorschlag: 'Umsetzung' }] },
];
const HEUTE = [{ art: 'entwurf', slug: 'gartenhaus', title: 'Entwurf freigeben · gartenhaus', detail: 'runde, mail · im Chat: schick ab12cd34', zeit: '' }];
const RECORD = { ok: true, projekt: {
    slug: 'gartenhaus',
    eigenschaften: [{ name: 'Phase', wert: 'Aufnahme' }, { name: 'Pflichtfelder offen', wert: '2' }],
    phasen: [{ name: 'Aufnahme', status: 'laeuft', zeit: '' }],
    zeitleiste: [{ title: 'Mail ging hinaus', detail: 'runde', zeit: '' }],
    verknuepft: [{ title: 'Wartende Entwürfe', items: [{ title: 'ab12cd34 · gartenhaus', detail: '' }] }, { title: 'Warnungen', items: [] }],
} };

test('the bar has three views; Heute stands first with what waits and the dates', async () => {
    const p = page([{ sections: [pmCard('2 aktive Projekte.', { heute: HEUTE }), ...one.sections] }]);
    assert.deepEqual(p.leiste.children.map((b) => b.textContent), ['Heute', 'Projekte', 'Weiteres'], 'the bar stands before the first read');
    p.reads[0](); await flush();
    assert.equal(p.leiste.children.find((b) => b.className === 'aktiv').textContent, 'Heute');
    assert.deepEqual(p.titles(), ['Entwurf freigeben · gartenhaus', 'Termin A']);
    assert.deepEqual(p.sections().map((s) => s.dataset.id), ['pm', 'schedule']);
    p.go('weiteres');
    assert.deepEqual(p.sections().map((s) => s.dataset.id), ['schedule', 'research', 'minibook']);
});

test('every minute only the project manager is read again; the other sections stay', async () => {
    const p = page([{ sections: [pmCard('1 aktives Projekt.'), ...one.sections] }], [{ sections: [pmCard('2 aktive Projekte.')] }]);
    p.reads[0](); await flush();
    assert.equal(p.sections()[0].children[1].textContent, '1 aktives Projekt.');
    assert.deepEqual(p.timers.map((t) => t.ms), [60000]);

    p.timers[0].fn();
    assert.equal(p.reads.length, 1, 'the brain is not asked every minute');
    assert.equal(p.pmReads.length, 1);
    p.pmReads[0](); await flush();
    assert.equal(p.sections()[0].children[1].textContent, '2 aktive Projekte.');
    assert.deepEqual(p.titles(), ['Termin A'], 'the dates stay');
});

test('Projekte: one column per phase, a card per project; a click opens the record in three parts', async () => {
    const p = page([{ sections: [pmCard('2 aktive Projekte.', { board: BOARD, heute: HEUTE }), ...empty.sections] }], [], { gartenhaus: RECORD });
    p.reads[0](); await flush();
    p.go('projekte');
    const columns = p.inView().filter((el) => el.className === 'spalte');
    assert.deepEqual(columns.map((c) => c.children[0].textContent), ['Aufnahme', 'Angebot']);
    const cards = p.buttons('karte');
    assert.deepEqual(cards.map((c) => c.textContent), ['gartenhaus', 'webshop']);
    assert.deepEqual(cards[1].children.map((c) => c.textContent), ['1 Warnung · Vorschlag: Umsetzung']);

    cards[0].listeners.click();
    assert.deepEqual(p.asked, ['gartenhaus']);
    assert.ok(p.inView().some((el) => el.textContent === 'Wird gelesen …'));
    await flush();
    const parts = p.sections();
    assert.equal(parts.length, 3, 'properties, timeline, linked');
    assert.deepEqual(parts.map((s) => s.children[0].textContent), ['Eigenschaften', 'Zeitleiste', 'Wartende Entwürfe']);
    assert.deepEqual(p.inView().filter((el) => el.tag === 'dd').map((el) => el.textContent), ['Aufnahme', '2']);
    assert.deepEqual(p.titles(), ['Mail ging hinaus', 'ab12cd34 · gartenhaus']);

    p.buttons().find((b) => b.textContent === '← Alle Projekte').listeners.click();
    assert.equal(p.buttons('karte').length, 2, 'back at the board');
});

test('a point of Heute opens its project; a project that is not found says so calmly', async () => {
    const p = page([{ sections: [pmCard('1 aktives Projekt.', { board: BOARD, heute: HEUTE }), ...empty.sections] }]);
    p.reads[0](); await flush();
    p.buttons('zeile')[0].listeners.click();
    assert.deepEqual(p.asked, ['gartenhaus']);
    await flush();
    assert.equal(p.leiste.children.find((b) => b.className === 'aktiv').textContent, 'Projekte');
    assert.ok(p.inView().some((el) => el.textContent === 'Projekt nicht gefunden.'));
});

test('Heute: a signed contract stands as text, never as an element', async () => {
    const vertrag = { art: 'vertrag', slug: 'webshop', title: '<b>x</b>', detail: 'Angebot AN-2026-0001 · nächste Phase: Sicherung · setzen im Chat', zeit: '' };
    const p = page([{ sections: [pmCard('1 aktives Projekt.', { heute: [vertrag] }), ...empty.sections] }]);
    p.reads[0](); await flush();
    const [zeile] = p.buttons('zeile');
    assert.equal(zeile.textContent, '<b>x</b>');
    assert.deepEqual(zeile.children.map((c) => c.tag), ['small']);
    assert.equal(zeile.children[0].textContent, 'Angebot AN-2026-0001 · nächste Phase: Sicherung · setzen im Chat');
    assert.ok(!p.inView().some((el) => el.tag === 'b'), 'no element from the title');
});

test('the chat stands below every view, once', async () => {
    const p = page([empty]);
    p.reads[0](); await flush();
    assert.equal(p.chat.children[0].textContent, 'Chat mit dem Projektmanager');
    p.go('projekte');
    assert.equal(p.chat.children.length, 2);
});

test('Termine, Recherche and Minibook say that they belong to no organisation', async () => {
    const p = page([{ sections: [pmCard('2 aktive Projekte.', { board: BOARD, heute: HEUTE }), ...one.sections] }]);
    p.reads[0](); await flush();
    // The cards that carry the sentence, one entry per paragraph.
    const carriers = () => p.inView()
        .filter((el) => el.tag === 'p' && el.textContent === 'Gehört zu keiner Organisation.')
        .map((el) => el.parent.dataset.id);
    assert.deepEqual(carriers(), ['schedule'], 'Heute');
    assert.ok(p.inView().filter((el) => el.textContent === 'Gehört zu keiner Organisation.')
        .every((el) => el.className === 'text ohne-organisation'));
    p.go('weiteres');
    assert.deepEqual(carriers(), ['schedule', 'research', 'minibook']);
    p.go('projekte');
    assert.deepEqual(carriers(), []);
});
