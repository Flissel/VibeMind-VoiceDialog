// The page "Auftraege" (auftraege/index.html) stays loaded between showings. Lauf 10: "Zeig meine
// Auftraege" jumped there, the answer stood in the chat, the page did not show it. It reads again when shown.
// The page has five views (Tafel and Projekte from the Auftragsbuch; Heute, Projektmanager, Weiteres),
// the record of one project, and the chat below.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { summarize } = require('./orders-data');

const html = fs.readFileSync(path.join(__dirname, 'auftraege', 'index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

function element(tag) {
    const el = { tag, children: [], textContent: '', disabled: false, className: '', listeners: {}, dataset: {}, parent: null, style: {}, value: '',
        append(...c) { for (const x of c) { if (x && typeof x === 'object') x.parent = el; } el.children.push(...c); },
        replaceChildren(...c) { el.children = []; el.append(...c); },
        remove() { if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); },
        contains(x) { return el.children.includes(x); },
        focus() {},
        addEventListener(type, fn) { el.listeners[type] = fn; } };
    return el;
}

/** The page in a stand-in document; the read answers as the brain does (orders-data.summarize). */
function page(views, pmViews = [], projects = {}, boards = []) {
    const byId = { leiste: element(), ansicht: element(), chat: element(), stand: element(), neu: element() };
    const listeners = {};
    const reads = [];
    const pmReads = [];
    const asked = [];
    const timers = [];
    const written = [];
    const boardReads = [];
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
        tafelLesen: async (tage) => { boardReads.push(tage); return boards.length > 1 ? boards.shift() : boards[0] || { ok: false, text: 'Auftragsbuch nicht eingerichtet.' }; },
        projektAnlegen: async (daten) => { written.push(['projekt', JSON.parse(JSON.stringify(daten))]); return daten.titel ? { ok: true, id: 'neu' } : { ok: false, text: 'Eingabe ungueltig' }; },
        aufgabeAnlegen: async (daten) => { written.push(['aufgabe', JSON.parse(JSON.stringify(daten))]); return { ok: true, id: 'neu2' }; },
        standSetzen: async (daten) => { written.push(['stand', JSON.parse(JSON.stringify(daten))]); return { ok: true }; },
    } };
    vm.runInNewContext(script, { document, window, Date, setInterval: (fn, ms) => timers.push({ fn, ms }) });
    const all = (el, found = []) => { for (const c of el.children || []) { found.push(c); all(c, found); } return found; };
    const inView = () => all(byId.ansicht);
    return {
        reads, pmReads, asked, timers, written, boardReads, stand: byId.stand, ansicht: byId.ansicht, leiste: byId.leiste, chat: byId.chat,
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
    p.go('heute');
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

test('the bar has five views, the board first; Heute shows what waits and the dates', async () => {
    const p = page([{ sections: [pmCard('2 aktive Projekte.', { heute: HEUTE }), ...one.sections] }]);
    assert.deepEqual(p.leiste.children.map((b) => b.textContent), ['Tafel', 'Projekte', 'Heute', 'Projektmanager', 'Weiteres'], 'the bar stands before the first read');
    p.reads[0](); await flush();
    assert.equal(p.leiste.children.find((b) => b.className === 'aktiv').textContent, 'Tafel');
    p.go('heute');
    assert.deepEqual(p.titles(), ['Entwurf freigeben · gartenhaus', 'Termin A']);
    assert.deepEqual(p.sections().map((s) => s.dataset.id), ['pm', 'schedule']);
    p.go('weiteres');
    assert.deepEqual(p.sections().map((s) => s.dataset.id), ['schedule', 'research', 'minibook']);
});

test('every minute only the project manager is read again; the other sections stay', async () => {
    const p = page([{ sections: [pmCard('1 aktives Projekt.'), ...one.sections] }], [{ sections: [pmCard('2 aktive Projekte.')] }]);
    p.reads[0](); await flush();
    p.go('heute');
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
    p.go('heute');
    p.buttons('zeile')[0].listeners.click();
    assert.deepEqual(p.asked, ['gartenhaus']);
    await flush();
    assert.equal(p.leiste.children.find((b) => b.className === 'aktiv').textContent, 'Projektmanager');
    assert.ok(p.inView().some((el) => el.textContent === 'Projekt nicht gefunden.'));
});

test('the chat stands below every view, once', async () => {
    const p = page([empty]);
    p.reads[0](); await flush();
    assert.equal(p.chat.children[0].textContent, 'Chat mit dem Projektmanager');
    p.go('projekte');
    assert.equal(p.chat.children.length, 2);
});

// ── Auftragsbuch: board (reading only) and projects (written by hand) ──
const { tafelAusAntwort } = require('./auftragsbuch-data');
const SPAETER = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString();
const FRUEHER = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
const IDS = { p: 'p0000000-0000-4000-8000-000000000001', a: 'a0000000-0000-4000-8000-000000000002',
    b: 'b0000000-0000-4000-8000-000000000003', c: 'c0000000-0000-4000-8000-000000000004',
    r: 'r0000000-0000-4000-8000-000000000005', e: 'e0000000-0000-4000-8000-000000000006' };
const zeile = (id, extra) => ({ id, von: 'hand', an: 'hand', laden: 'laden-a', mandant: 'm', eingabe: {}, ergebnis: '',
    eltern_id: null, wurzel_id: IDS.p, tiefe: 0, stand: 'offen', frist_bis: SPAETER, angelegt: FRUEHER, geaendert: FRUEHER,
    verlauf: [{ stand: 'offen', zeit: FRUEHER, was: 'angelegt' }], ...extra });
const BUCH = tafelAusAntwort({
    laden: 'laden-a',
    auftraege: [
        zeile(IDS.p, { art: 'projekt', projekt: { titel: 'Website neu', ziel: 'Bis Monatsende online' }, lead_ref: 'kontakt-1' }),
        zeile(IDS.a, { art: 'aufgabe', eingabe: { titel: 'Texte', bereich: 'marketing' }, eltern_id: IDS.p, tiefe: 1, stand: 'fertig' }),
        zeile(IDS.b, { art: 'aufgabe', eingabe: { titel: 'Bilder' }, eltern_id: IDS.p, tiefe: 1 }),
        zeile(IDS.c, { art: 'aufgabe', eingabe: { titel: 'Fotos sichten' }, eltern_id: IDS.b, tiefe: 2, stand: 'in_arbeit' }),
        zeile(IDS.r, { von: 'sales', an: 'marketing', laden: 'laden-b', art: 'reel', wurzel_id: IDS.r, stand: 'wartet_freigabe', ergebnis: '{"video": "clip-1"}' }),
        zeile(IDS.e, { von: 'sales', an: 'marketing', art: 'reel', wurzel_id: IDS.e, stand: 'fehler', fehler: 'Zwei Versuche ohne Ergebnis', frist_bis: FRUEHER }),
    ],
    k1: [
        { id: 'k1-1', trace_id: 'plan-x', capability: 'idea_expand', agent: 'schreiber', status: 'laeuft', angelegt: FRUEHER, frist: SPAETER, auftrag: 'Idee ausbauen' },
        { id: 'k1-2', trace_id: 'plan-x', capability: 'idea_whitepaper', agent: 'schreiber', status: 'fertig', angelegt: FRUEHER, ergebnis: 'Fertiger Text' },
    ],
});
const allText = (p) => p.inView().map((el) => el.textContent).filter(Boolean);
const columnCards = (p) => Object.fromEntries(p.inView().filter((el) => el.className === 'spalte')
    .map((s) => [s.dataset.id, s.children.slice(1).map((k) => k.textContent)]));
const pick = (p, name, value) => {
    const box = p.inView().find((el) => el.tag === 'label' && el.textContent === name).children[0];
    box.value = value; box.listeners.change();
};

test('Tafel: five columns by stand, the K1 orders as a source of their own', async () => {
    const p = page([empty], [], {}, [BUCH]);
    await flush();
    assert.deepEqual(p.boardReads, [30]);
    assert.deepEqual(columnCards(p), {
        offen: ['Website neu', 'Bilder'],
        arbeit: ['Fotos sichten', 'Idee ausbauen · schreiber'],
        wartet: ['Reel'],
        fertig: ['Texte', 'White Paper · schreiber'],
        fehler: ['Reel'],
    });
    const k1 = p.buttons('karte').find((k) => k.textContent === 'Idee ausbauen · schreiber');
    assert.equal(k1.children[0].textContent, 'K1 · Brain');
});

test('Tafel: filters by Bereich, Firma, Frist and Quelle', async () => {
    const p = page([empty], [], {}, [BUCH]);
    await flush();
    pick(p, 'Bereich', 'marketing');
    assert.deepEqual(p.buttons('karte').map((k) => k.textContent).sort(), ['Reel', 'Reel', 'Texte']);
    pick(p, 'Bereich', '');
    pick(p, 'Firma', 'laden-b');
    assert.deepEqual(p.buttons('karte').map((k) => k.dataset.id), [IDS.r]);
    pick(p, 'Firma', '');
    pick(p, 'Frist', 'ueberfaellig');
    assert.deepEqual(p.buttons('karte').map((k) => k.dataset.id), [], 'a failed order is not overdue');
    pick(p, 'Frist', '');
    pick(p, 'Quelle', 'k1');
    assert.deepEqual(p.buttons('karte').map((k) => k.dataset.id), ['k1-1', 'k1-2']);
});

test('Tafel: a card shows its chain (parent and children) and its result; K1 shows the same plan', async () => {
    const p = page([empty], [], {}, [BUCH]);
    await flush();
    p.buttons('karte').find((k) => k.dataset.id === IDS.b).listeners.click();
    const detail = () => p.sections().find((s) => s.dataset.id === 'detail');
    const texte = () => allText({ inView: () => { const f = []; const g = (e) => { for (const c of e.children || []) { f.push(c); g(c); } }; g(detail()); return f; } });
    assert.ok(texte().includes('Eltern') && texte().includes('Website neu · offen'));
    assert.ok(texte().includes('Kinder') && texte().includes('Fotos sichten · in Arbeit'));
    assert.ok(texte().includes('Noch keins.'));
    p.buttons().find((b) => b.textContent === 'Website neu · offen').listeners.click();
    assert.match(detail().children[0].children[1].textContent, /Website neu/);
    p.buttons('karte').find((k) => k.dataset.id === IDS.r).listeners.click();
    assert.ok(texte().includes('{"video": "clip-1"}'));
    p.buttons('karte').find((k) => k.dataset.id === 'k1-1').listeners.click();
    assert.ok(texte().includes('Gleicher Plan') && texte().includes('White Paper · schreiber · fertig'));
    assert.ok(texte().includes('Idee ausbauen'), 'the order text');
});

test('Tafel: without a service the board says so calmly', async () => {
    const p = page([empty]);
    await flush();
    assert.ok(allText(p).includes('Auftragsbuch nicht eingerichtet.'));
});

test('Projekte: progress, sub-orders, timeline; buttons change the stand by hand and read again', async () => {
    const p = page([empty], [], {}, [BUCH]);
    await flush();
    p.go('vorhaben');
    const karte = p.sections().find((s) => s.dataset.id === IDS.p);
    assert.equal(karte.children[1].textContent.split(' · ').pop(), '1 von 3 fertig');
    assert.equal(karte.children[2].children[0].style.width, '33%');
    karte.children[0].listeners.click();
    assert.deepEqual(p.inView().filter((el) => el.tag === 'dd').map((el) => el.textContent),
        ['offen', 'Bis Monatsende online', new Date(SPAETER).toLocaleDateString('de-DE'), 'kontakt-1', 'laden-a', '1 von 3 fertig']);
    const teile = p.inView().filter((el) => el.tag === 'li' && el.dataset.id).map((li) => li.textContent);
    assert.deepEqual(teile, ['Texte', 'Bilder', '↳ Fotos sichten']);
    assert.ok(p.titles().some((t) => t === 'Projekt: angelegt'), 'timeline');
    const bilder = p.inView().find((el) => el.tag === 'li' && el.dataset.id === IDS.b);
    const knoepfe = bilder.children[0].children;
    assert.deepEqual(knoepfe.map((k) => k.textContent), ['Beginnen', 'Erledigt', 'Abbrechen']);
    const reads = p.boardReads.length;
    await knoepfe[1].listeners.click();
    assert.deepEqual(p.written, [['stand', { id: IDS.b, von: 'offen', nach: 'fertig' }]]);
    assert.equal(p.boardReads.length, reads + 1, 'read again after writing');
    const fertig = p.inView().find((el) => el.tag === 'li' && el.dataset.id === IDS.a);
    assert.deepEqual(fertig.children[0].children, [], 'a finished sub-order has no buttons');
});

test('Projekte: a new project and a new sub-order go to the book; a refusal is shown', async () => {
    const p = page([empty], [], {}, [BUCH]);
    await flush();
    p.go('vorhaben');
    const feld = (name) => p.inView().find((el) => el.tag === 'label' && el.textContent === name).children[0];
    await p.buttons().find((b) => b.textContent === 'Projekt anlegen').listeners.click();
    assert.ok(allText(p).includes('Eingabe ungueltig'));
    feld('Titel').value = 'Messe';
    feld('Frist').value = '2027-03-01';
    await p.buttons().find((b) => b.textContent === 'Projekt anlegen').listeners.click();
    assert.deepEqual(p.written[1], ['projekt', { titel: 'Messe', ziel: '', frist: '2027-03-01', kontakt: '' }]);

    p.sections().find((s) => s.dataset.id === IDS.p).children[0].listeners.click();
    feld('Neuer Teilauftrag').value = 'Stand bauen';
    pick(p, 'Bereich', 'sales');
    pick(p, 'Unter', IDS.b);
    await p.buttons().find((b) => b.textContent === 'Anlegen').listeners.click();
    assert.deepEqual(p.written[2], ['aufgabe', { eltern: IDS.b, titel: 'Stand bauen', bereich: 'sales', frist: '' }]);
});
