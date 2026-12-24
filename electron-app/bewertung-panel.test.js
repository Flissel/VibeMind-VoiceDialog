// The evaluation panel of a bubble: one source (metadata.bewertung_lauf), the total is the sum of
// the five bars, the threshold comes from the backend, "veraltet" once a card changed after the run.
// Invented bubble and cards; the run has the form the fixed tool bubble_bewertung writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const panel = require('./renderer/bewertung-panel.js');

const ZEIT = '2026-03-02T10:00:00+00:00';

function lauf(overrides = {}) {
    return {
        version: 1,
        zeit: ZEIT,
        score: 61,
        sichten: {
            coding: { punkte: 14, urteil: 'Schnittstellen fehlen.' },
            swe_design: { punkte: 12, urteil: 'Abnahmekriterien fehlen.' },
            research: { punkte: 10, urteil: '' },
            rowboat: { punkte: 9, urteil: 'Vorwissen kaum festgehalten.' },
            ideas: { punkte: 16, urteil: '' },
        },
        todos: [
            { nr: 1, sicht: 'coding', titel: 'Datenmodell beschreiben', fehlt: 'Es fehlt ein Datenmodell.', karten: ['k-1'],
              punkte: 4, art: 'karte_fuellen', erledigt: false, erledigt_zeit: null, erledigt_durch: null },
            { nr: 2, sicht: 'swe_design', titel: 'Abnahme festlegen', fehlt: 'Keine Abnahmekriterien.', karten: ['k-2', 'k-weg'],
              punkte: 6, art: 'karte_ergaenzen', erledigt: false, erledigt_zeit: null, erledigt_durch: null },
            { nr: 3, sicht: 'rowboat', titel: 'Begriffe sammeln', fehlt: 'Begriffe sind nicht erklärt.', karten: [],
              punkte: 3, art: 'entscheidung', erledigt: true, erledigt_zeit: ZEIT, erledigt_durch: 'agent' },
        ],
        kartenstand: 'abc',
        gekuerzt: false,
        ...overrides,
    };
}

const cards = [
    { id: 'k-1', title: 'Grundidee', updated_at: '2026-03-01T09:00:00+00:00' },
    { id: 'k-2', title: 'Ablauf', updated_at: '2026-03-02T09:59:59+00:00' },
];

function row(meta) {
    return { id: 'idee-1', title: 'Beispielbubble', metadata: meta };
}

test('the total is the stored score (Lauf 39), the sum of the bars only without one; rowboat shows as Wissenslage', () => {
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf({ score: 99 }) }), cards });
    assert.equal(s.leer, false);
    assert.deepEqual(s.sichten.map((b) => [b.label, b.punkte]),
        [['Coding', 14], ['SWE Design', 12], ['Research', 10], ['Wissenslage', 9], ['Ideen', 16]]);
    assert.equal(s.score, 99, 'the score the Brain stored (it decides the promotion with it)');
    assert.equal(s.scoreMax, panel.SCORE_MAX);
    const odd = panel.standOf({ row: row({ bewertung_lauf: lauf({ score: undefined, sichten: { coding: { punkte: 40 }, ideas: { punkte: -3 } } }) }) });
    assert.equal(odd.score, 25, 'no stored score: the sum, each bar 0 to 25');
    assert.equal(panel.standOf({ row: row({ bewertung_lauf: lauf({ score: 400 }) }) }).score, panel.SCORE_MAX, 'never beyond the scale');
});

test('the threshold comes from the backend; without it the default 95, and it decides the state', () => {
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards });
    assert.equal(s.schwelle, 95);
    assert.equal(s.schwelleVorgabe, true);
    assert.equal(s.zustand, 'unter_schwelle');
    const low = panel.standOf({ row: row({ bewertung_lauf: lauf({ quelle: 'mirofish' }) }), cards, schwelle: 60 });
    assert.equal(low.schwelle, 60);
    assert.equal(low.schwelleVorgabe, false);
    assert.equal(low.zustand, 'befoerderbar');
    assert.equal(panel.farbe(low), 'green');
    assert.equal(panel.standOf({ row: row({ bewertung_lauf: lauf() }), schwelle: 'x' }).schwelle, 95);
});

test('out of date once a card was changed after the run, whatever the score', () => {
    const later = [...cards, { id: 'k-3', title: 'Neu', updated_at: '2026-03-02T10:00:01+00:00' }];
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards: later, schwelle: 60 });
    assert.equal(s.veraltet, true);
    assert.equal(s.geaendert, 1);
    assert.equal(s.zustand, 'veraltet', 'not promotable while out of date');
    assert.equal(s.zustandLabel, 'Karten geändert – neu bewerten');
    assert.equal(panel.farbe(s), 'yellow');
});

test('a result card (prototyp, konzept, video) changing its state does not make the run out of date', () => {
    const later = '2026-03-02T10:00:01+00:00';
    const card = (node_type, metadata) => ({ id: 'k-3', title: 'Stadtfest', updated_at: later, node_type, metadata });
    const changed = (c) => panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards: [...cards, c] }).geaendert;
    for (const art of ['prototyp', 'konzept', 'video']) {
        assert.equal(changed(card('dokument', { art, stand: 'fertig' })), 0, art);
        assert.equal(changed(card('dokument', JSON.stringify({ art }))), 0, `${art}, metadata as text`);
        assert.equal(changed(card('note', { art })), 1, `${art} on another kind of card`);
    }
    for (const metadata of [{ art: 'white_paper' }, { art: 'zusammenfassung' }, { art: 'folien' }, { art: ['video'] },
        {}, null, undefined, '{kaputt', 7, ['prototyp']]) {
        assert.equal(changed(card('dokument', metadata)), 1, JSON.stringify(metadata));
    }
    const named = lauf({ todos: [{ nr: 1, sicht: 'ideas', titel: 'Prüfen', karten: ['k-3'], punkte: 1 }] });
    const s = panel.standOf({ row: row({ bewertung_lauf: named }), cards: [card('dokument', { art: 'prototyp' })] });
    assert.deepEqual(s.todos[0].karten, [{ id: 'k-3', title: 'Stadtfest', gone: false }], 'a to-do still finds the card');
});

test('to-dos: open first by points, cards resolved, a gone card named, done ones last', () => {
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards });
    assert.deepEqual(s.todos.map((t) => t.nr), [2, 1, 3]);
    assert.equal(s.offen, 2);
    assert.deepEqual(s.todos[0].karten, [{ id: 'k-2', title: 'Ablauf', gone: false }, { id: 'k-weg', title: '', gone: true }]);
    assert.equal(s.todos[0].artLabel, 'Karte ergänzen');
    assert.equal(s.todos[2].durch, 'agent');
});

test('metadata as text, a hand value apart, the course; no run at all is an empty panel', () => {
    const meta = JSON.stringify({
        handwert: { score: 80, zeit: ZEIT },
        eval_history: [{ zeit: ZEIT, score: 80, art: 'hand' }, { zeit: ZEIT, score: 61, sichten: {}, art: 'lauf' }, { score: 'x' }],
    });
    const s = panel.standOf({ row: row(meta) });
    assert.equal(s.leer, true);
    assert.deepEqual(s.handwert, { score: 80, zeit: ZEIT });
    assert.deepEqual(s.verlauf.map((h) => [h.score, h.art]), [[80, 'hand'], [61, 'lauf']]);
    assert.equal(panel.farbe(s), '');
    // the old evaluations are no source any more
    const old = panel.standOf({ row: row({ ai_eval: { completeness: 8 }, last_eval: { total_score: 47 } }) });
    assert.equal(old.leer, true);
});

test('the sentences of the buttons; a bad number gives none', () => {
    assert.equal(panel.LAUF_SATZ, 'Bewerte diese Bubble');
    assert.equal(panel.todoSatz(2, 'agent'), 'Erledige To-do 2');
    assert.equal(panel.todoSatz('2', 'hand'), 'To-do 2 erledigt');
    assert.equal(panel.todoSatz(0, 'agent'), '');
    assert.equal(panel.todoSatz(2.5, 'agent'), '');
    assert.equal(panel.todoSatz(25, 'hand'), 'To-do 25 erledigt');
    assert.equal(panel.todoSatz(26, 'hand'), '', 'the Brain numbers 1 to 25');
    assert.equal(panel.todoSatz(2, 'x'), '');
});

// ---- the drawn panel, with a small stand-in for the document ----

// A click with the mouse says how often it was clicked (detail 1); a click from Enter/Space says 0.
const MOUSE = { detail: 1, isTrusted: true };
const KEYBOARD_CLICK = { detail: 0, isTrusted: true };

function fakeDoc() {
    const doc = { activeElement: null };
    const make = (tag) => {
        const node = {
            tagName: tag.toUpperCase(), className: '', textContent: '', title: '', id: '', type: '', disabled: false,
            dataset: {}, style: {}, children: [], listeners: {},
            append(...kids) { for (const k of kids) { this.children.push(k); } },
            replaceChildren(...kids) { this.children = kids; },
            contains(other) { return all(this).includes(other); },
            addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
            fire(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); },
            focus() { doc.activeElement = this; this.fire('focus'); },
            blur() { if (doc.activeElement === this) doc.activeElement = doc.body; },
        };
        return node;
    };
    doc.createElement = make;
    doc.body = make('body');
    doc.activeElement = doc.body;
    return doc;
}

function all(node) {
    return [node, ...node.children.flatMap(all)];
}

function textOf(node) {
    return all(node).map((n) => n.textContent).join(' | ');
}

test('the panel: German, score and threshold, warning, to-do buttons that call back, card links', () => {
    const doc = fakeDoc();
    const box = doc.createElement('div');
    const later = [...cards, { id: 'k-3', title: 'Neu', updated_at: '2026-03-02T11:00:00+00:00' }];
    const calls = { run: 0, todo: [], card: [] };
    panel.render(doc, box, panel.standOf({ row: row({ bewertung_lauf: lauf(), handwert: { score: 80 } }), cards: later }), {
        onRun: () => { calls.run += 1; },
        onTodo: (nr, wie) => calls.todo.push([nr, wie]),
        onCard: (id) => calls.card.push(id),
    });
    const text = textOf(box);
    for (const part of ['Beispielbubble', '61', 'Schwelle zum Befördern: 95 (Vorgabe)', 'Karten geändert – neu bewerten',
        'Wohl veraltet: eine Karte wurde nach der Bewertung geändert', 'Wissenslage', '9/25', 'To-dos', ' (2 offen von 3)',
        'Abnahme festlegen', '+6', 'Karte gelöscht', 'erledigt vom Agenten', 'Handwert', '80 von Hand', 'Neu bewerten']) {
        assert.ok(text.includes(part), part);
    }
    assert.ok(!/GO|NEEDS_WORK|Top Missing|Rowboat/.test(text), 'no old words');
    const nodes = all(box);
    const rerun = nodes.find((n) => n.id === 'eval-rerun-btn');
    assert.equal(rerun.dataset.satz, 'Bewerte diese Bubble');
    rerun.fire('click', MOUSE);
    assert.equal(calls.run, 1);
    const buttons = nodes.filter((n) => n.className === 'bewertung-todo-btn');
    assert.deepEqual(buttons.map((b) => [b.dataset.todoNr, b.dataset.todoWie, b.textContent]),
        [['2', 'agent', 'Agent soll das erledigen'], ['2', 'hand', 'erledigt'], ['1', 'agent', 'Agent soll das erledigen'], ['1', 'hand', 'erledigt']]);
    buttons[0].fire('click', MOUSE);
    buttons[3].fire('click', MOUSE);
    assert.deepEqual(calls.todo, [[2, 'agent'], [1, 'hand']]);
    nodes.find((n) => n.className === 'bewertung-karte' && n.dataset.cardId === 'k-2').fire('click', MOUSE);
    assert.deepEqual(calls.card, ['k-2']);
    const mark = nodes.find((n) => n.className === 'score-bar-schwelle');
    assert.equal(mark.style.left, '95%');

    panel.render(doc, box, panel.standOf({ row: row({}) }), { laeuft: true });
    const empty = textOf(box);
    assert.ok(empty.includes('Noch keine Bewertung für diese Bubble.') && empty.includes('Bewertung läuft'));
    assert.equal(all(box).find((n) => n.id === 'eval-rerun-btn').disabled, true, 'no second run while one goes');
});

test('white paper and decision to-dos are done by hand: no agent button; at the threshold only a careful word', () => {
    const doc = fakeDoc();
    const box = doc.createElement('div');
    const run = lauf({ quelle: 'mirofish', todos: [
        { nr: 1, sicht: 'ideas', titel: 'Papier', fehlt: 'Kein White Paper.', karten: [], punkte: 5, art: 'white_paper', erledigt: false },
        { nr: 2, sicht: 'ideas', titel: 'Wahl', fehlt: 'Offen.', karten: [], punkte: 2, art: 'entscheidung', erledigt: false },
    ] });
    panel.render(doc, box, panel.standOf({ row: row({ bewertung_lauf: run }), cards, schwelle: 60 }), {});
    const nodes = all(box);
    assert.deepEqual(nodes.filter((n) => n.className === 'bewertung-todo-btn').map((b) => [b.dataset.todoNr, b.dataset.todoWie]),
        [['1', 'hand'], ['2', 'hand']]);
    const text = textOf(box);
    assert.ok(text.includes('Von Hand: „Erstelle ein White Paper aus dieser Bubble“'));
    assert.ok(text.includes('Schwelle erreicht'));
    assert.ok(text.includes('Beförderbar, wenn seit der Bewertung keine Karte geändert wurde'));
});

test('the window: one source, no threshold of its own, the module loaded before the bar', () => {
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.ok(html.indexOf('src="bewertung-panel.js"') > 0 && html.indexOf('src="bewertung-panel.js"') < html.indexOf('src="bubble-bar.js"'));
    assert.ok(!/>= 66|>= 60|NEEDS_WORK|ai_eval|per_agent|missing_items/.test(html), 'no old evaluation read in the window');
    assert.match(html, /canvas_nodes\?linked_idea_id=eq\.\$\{encodeURIComponent\(row\.id\)\}&select=id,title,updated_at,node_type,metadata`/);
    assert.match(html, /window\.VibeBewertung\.standOf\(\{ row, cards \}\)/);
    assert.match(html, /window\.startBewertung = function/);
});

// ---- Lauf 34: a key on a focused button must not send a to-do by itself ----

function drawn({ now, ...actions } = {}) {
    const doc = fakeDoc();
    const box = doc.createElement('div');
    const clock = { t: now === undefined ? 10000 : now };
    const calls = { todo: [], run: 0, card: [] };
    panel.render(doc, box, panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards }), {
        now: () => clock.t,
        onTodo: (nr, wie) => calls.todo.push([nr, wie]),
        onRun: () => { calls.run += 1; },
        onCard: (id) => calls.card.push(id),
        ...actions,
    });
    const nodes = all(box);
    const todoBtn = (nr, wie) => nodes.find((n) => n.className === 'bewertung-todo-btn' && n.dataset.todoNr === String(nr) && n.dataset.todoWie === wie);
    return { doc, box, clock, calls, nodes, todoBtn, run: nodes.find((n) => n.id === 'eval-rerun-btn') };
}

test('a mouse click works and gives the focus away at once', () => {
    const p = drawn();
    const b = p.todoBtn(2, 'agent');
    b.focus();
    b.fire('click', MOUSE);
    assert.deepEqual(p.calls.todo, [[2, 'agent']]);
    assert.equal(p.doc.activeElement, p.doc.body, 'no button keeps the focus after the click');
    p.run.focus();
    p.run.fire('click', MOUSE);
    assert.equal(p.calls.run, 1);
    assert.equal(p.doc.activeElement, p.doc.body);
});

test('Tab and then Enter (or Space) still work', () => {
    const p = drawn();
    p.clock.t += 2000;                         // the person reads, then tabs to the button
    const b = p.todoBtn(1, 'hand');
    b.focus();
    p.clock.t += 300;
    b.fire('keydown', { key: 'Enter', repeat: false, isTrusted: true });
    b.fire('click', KEYBOARD_CLICK);
    assert.deepEqual(p.calls.todo, [[1, 'hand']]);
    const r = p.run;
    r.focus();
    p.clock.t += 300;
    r.fire('keydown', { key: ' ', repeat: false, isTrusted: true });
    r.fire('click', KEYBOARD_CLICK);
    assert.equal(p.calls.run, 1);
});

test('a key held down, a key right after drawing, a key without focus or a script click send nothing', () => {
    const p = drawn();
    const b = p.todoBtn(2, 'agent');
    // the focus landed on the button while Enter was still held: only repeats arrive
    b.focus();
    p.clock.t += 600;
    b.fire('keydown', { key: 'Enter', repeat: true, isTrusted: true });
    b.fire('click', KEYBOARD_CLICK);
    // a fresh key, but within 400 ms after the panel was drawn
    const q = drawn();
    const c = q.todoBtn(2, 'agent');
    c.focus();
    q.clock.t += panel.KEY_GRACE_MS - 1;
    c.fire('keydown', { key: 'Enter', repeat: false, isTrusted: true });
    c.fire('click', KEYBOARD_CLICK);
    // a key that was pressed before the button got the focus
    const r = drawn();
    const d = r.todoBtn(1, 'agent');
    r.clock.t += 1000;
    d.fire('keydown', { key: 'Enter', repeat: false, isTrusted: true });
    r.clock.t += 10;
    d.focus();
    d.fire('click', KEYBOARD_CLICK);
    // a click() raised by a script: no key at all
    d.fire('click', { detail: 0, isTrusted: false });
    // the second click of one key press does not count again
    const s = drawn();
    const e = s.todoBtn(1, 'hand');
    s.clock.t += 1000;
    e.focus();
    s.clock.t += 100;
    e.fire('keydown', { key: 'Enter', repeat: false, isTrusted: true });
    e.fire('click', KEYBOARD_CLICK);
    e.fire('click', KEYBOARD_CLICK);
    assert.deepEqual([p.calls.todo, q.calls.todo, r.calls.todo], [[], [], []]);
    assert.deepEqual(s.calls.todo, [[1, 'hand']]);
});

test('drawing again puts the focus on no button and takes it from the old one', () => {
    const p = drawn();
    const b = p.todoBtn(2, 'agent');
    b.focus();
    panel.render(p.doc, p.box, panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards }), { now: () => p.clock.t });
    assert.equal(p.doc.activeElement, p.doc.body);
    assert.ok(!all(p.box).includes(p.doc.activeElement));
});

test('while a to-do of the panel is open the to-do buttons and Neu bewerten are off, with the reason', () => {
    const sp = panel.createTodoSperre({ now: () => 0 });
    sp.start(2, 'agent');
    sp.sent('spur-1');
    const p = drawn({ sperre: sp.current() });
    const buttons = p.nodes.filter((n) => n.className === 'bewertung-todo-btn');
    assert.ok(buttons.length > 0 && buttons.every((b) => b.disabled));
    assert.equal(p.run.disabled, true);
    assert.ok(textOf(p.box).includes('To-do 2 ist abgeschickt'));
    buttons[0].fire('click', MOUSE);
    assert.deepEqual(p.calls.todo, [], 'a switched-off button sends nothing');
    const running = drawn({ laeuft: true });
    assert.ok(running.nodes.filter((n) => n.className === 'bewertung-todo-btn').every((b) => b.disabled), 'and while an evaluation runs');
});

test('the lock: answer, question back, "Ja, erledigen", the order, the database, and time limits', () => {
    const clock = { t: 0 };
    const sp = panel.createTodoSperre({ now: () => clock.t });
    assert.equal(sp.current(), null);

    // question back, then "Ja, erledigen" starts an order; the to-do done in the database ends it
    sp.start(3, 'agent');
    sp.sent('spur-a');
    sp.answered({ trace_id: 'spur-x', note: 'rueckfrage' });
    assert.equal(sp.current().phase, 'gesendet', 'the answer of another sentence does not count');
    sp.answered({ trace_id: 'spur-a', note: 'rueckfrage', success: true });
    assert.equal(sp.current().phase, 'rueckfrage');
    assert.match(sp.current().text, /Rückfrage im Chat offen/);
    sp.answered({ trace_id: 'spur-b', accepted: true, orders: ['auftrag-1'] });
    assert.equal(sp.current().phase, 'auftrag');
    sp.order('auftrag-1', { stand: 'laeuft' });
    assert.equal(sp.current().phase, 'auftrag');
    sp.stand({ leer: false, todos: [{ nr: 3, erledigt: false }, { nr: 1, erledigt: true }] });
    assert.equal(sp.current().phase, 'auftrag', 'another to-do done does not free it');
    sp.stand({ leer: false, todos: [{ nr: 3, erledigt: true }] });
    assert.equal(sp.current(), null);

    // any other sentence drops the question back
    sp.start(1, 'agent');
    sp.sent('spur-c');
    sp.answered({ trace_id: 'spur-c', note: 'rueckfrage' });
    sp.answered({ trace_id: 'spur-d', note: '' });
    assert.equal(sp.current(), null);

    // the order ended (also with an error): free again
    sp.start(1, 'agent');
    sp.sent('spur-e');
    sp.answered({ trace_id: 'spur-e', accepted: true, orders: ['auftrag-2'] });
    sp.order('auftrag-9', { stand: 'fehler' });
    assert.equal(sp.current().phase, 'auftrag', 'another order');
    sp.order('auftrag-2', { stand: 'fehler' });
    assert.equal(sp.current(), null);

    // marked done by hand: the answer frees it, the database shows it done
    sp.start(2, 'hand');
    sp.sent('spur-f');
    sp.answered({ trace_id: 'spur-f', success: true });
    assert.equal(sp.current(), null);

    // nothing sent: cleared; an answer that never comes and a forgotten question end by time
    sp.start(2, 'agent');
    sp.clear();
    assert.equal(sp.current(), null);
    sp.start(2, 'agent');
    sp.sent('spur-g');
    clock.t += panel.SPERRE_MS.gesendet + 1;
    assert.equal(sp.current(), null);
    sp.start(2, 'agent');
    sp.sent('spur-h');
    sp.answered({ trace_id: 'spur-h', note: 'rueckfrage' });
    clock.t += panel.SPERRE_MS.rueckfrage + 1;
    assert.equal(sp.current(), null, 'the Brain forgets the question after 120 s');
});

test('the window keeps the lock: a to-do button goes through it, a second one waits, a new bubble frees it', () => {
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.match(html, /onTodo: _bewertungTodo,/);
    assert.match(html, /sperre: _todoSperre \? _todoSperre\.current\(\) : null,/);
    assert.match(html, /if \(!sp \|\| sp\.current\(\) \|\| _bewertungLauf\) return;/);
    assert.match(html, /addEventListener\('vibemind:sentence-sent'/);
    assert.match(html, /addEventListener\('vibemind:sentence-answered'/);
    assert.match(html, /if \(_todoSperre && _todoSperre\.current\(\)\) return false;/);
    assert.match(html, /if \(_todoSperre\) _todoSperre\.clear\(\);/);
    assert.match(html, /if \(_todoSperre\) _todoSperre\.stand\(stand\);/);
});

// ---- H1: the bar only opens the panel; a run starts in it, a young run asks once more ----

test('a run younger than 10 minutes with no card changed asks once more; otherwise not', () => {
    const t = Date.parse(ZEIT);
    const fresh = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards });
    assert.equal(panel.brauchtBestaetigung(fresh, t + 9 * 60 * 1000), true);
    assert.equal(panel.brauchtBestaetigung(fresh, t + 10 * 60 * 1000), false, 'ten minutes old: no question');
    const changed = panel.standOf({ row: row({ bewertung_lauf: lauf() }),
        cards: [...cards, { id: 'k-3', title: 'Neu', updated_at: '2026-03-02T10:01:00+00:00' }] });
    assert.equal(panel.brauchtBestaetigung(changed, t + 2 * 60 * 1000), false, 'a card changed: run without asking');
    assert.equal(panel.brauchtBestaetigung(panel.standOf({ row: row({}), cards }), t), false, 'no run yet');
});

test('the question replaces "Neu bewerten": yes runs, Abbrechen does not, both behind the key guard', () => {
    const calls = { confirm: 0, cancel: 0 };
    const p = drawn({ bestaetigen: true, onConfirm: () => { calls.confirm += 1; }, onCancel: () => { calls.cancel += 1; } });
    assert.equal(p.run, undefined, 'no run button while the question is open');
    assert.ok(textOf(p.box).includes('Trotzdem neu bewerten?'));
    const yes = p.nodes.find((n) => n.id === 'eval-rerun-confirm-btn');
    assert.equal(yes.textContent, 'Ja, neu bewerten (5–10 Abo-Aufrufe)');
    yes.focus();
    yes.fire('click', KEYBOARD_CLICK);
    assert.equal(calls.confirm, 0, 'a key on a focused button right after drawing sends nothing');
    yes.fire('click', MOUSE);
    assert.equal(calls.confirm, 1);
    p.nodes.find((n) => n.textContent === 'Abbrechen').fire('click', MOUSE);
    assert.equal(calls.cancel, 1);
    assert.equal(drawn().run.textContent, 'Neu bewerten (5–10 Abo-Aufrufe)');
});

test('the window: the bar button only toggles, the open panel reads again after a run', () => {
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.match(html, /bestaetigen: _runConfirm/);
    assert.match(html, /VibeBewertung\.brauchtBestaetigung\(_bewertungStand\)/);
    for (const name of ['vibemind:order-ended', 'vibemind:canvas-node-updated']) assert.ok(html.includes(`'${name}'`), name);
    assert.match(html, /setInterval\(_refreshIfOpen, BEWERTUNG_OFFEN_MS\)/);
    assert.match(html, /clearInterval\(_offenTimer\)/);
});

// ---- only a run of MiroFish may promote; a shortened run says so ----

test('a run of the agent never says "Schwelle erreicht": promoting waits for MiroFish', () => {
    const agent = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards, schwelle: 60 });
    assert.equal(agent.quelle, 'agent', 'missing source = agent');
    assert.equal(agent.zustand, 'unter_schwelle');
    assert.equal(panel.standOf({ row: row({ bewertung_lauf: lauf({ quelle: 'agent' }) }), cards, schwelle: 60 }).zustand, 'unter_schwelle');
    assert.equal(panel.standOf({ row: row({ bewertung_lauf: lauf({ quelle: 'irgendwas' }) }), cards, schwelle: 60 }).quelle, 'agent');
    const textFor = (stand) => { const doc = fakeDoc(); const box = doc.createElement('div'); panel.render(doc, box, stand, {}); return textOf(box); };
    const text = textFor(agent);
    assert.ok(text.includes('Noch nicht beförderbar'));
    assert.ok(text.includes('Befördert wird erst nach einer Bewertung durch MiroFish.'));
    assert.ok(!text.includes('Schwelle erreicht'));
    // MiroFish below the threshold: not yet, but no word about the source
    const fishLow = textFor(panel.standOf({ row: row({ bewertung_lauf: lauf({ quelle: 'mirofish' }) }), cards }));
    assert.ok(fishLow.includes('Noch nicht beförderbar') && !fishLow.includes('durch MiroFish'));
    const fishHigh = textFor(panel.standOf({ row: row({ bewertung_lauf: lauf({ quelle: 'mirofish' }) }), cards, schwelle: 60 }));
    assert.ok(fishHigh.includes('Schwelle erreicht') && !fishHigh.includes('durch MiroFish'));
});

test('a shortened run shows "gekürzt bewertet"', () => {
    const textFor = (run) => { const doc = fakeDoc(); const box = doc.createElement('div');
        panel.render(doc, box, panel.standOf({ row: row({ bewertung_lauf: run }), cards }), {}); return textOf(box); };
    assert.ok(textFor(lauf({ gekuerzt: true })).includes('gekürzt bewertet'));
    assert.ok(!textFor(lauf()).includes('gekürzt'));
});


// ---- Stufe 1 und 2 (operator, 29.11.2026): progress, a run that stored nothing, merged to-dos, the course
// as a line, the to-dos drawn on the Ideen-Fläche. Invented bubble and cards.

function doppelt() {
    return lauf({ quelle: 'mirofish', todos: [
        { nr: 1, sicht: 'coding', titel: 'Datenmodell beschreiben', fehlt: 'Es fehlt ein Datenmodell.', karten: ['k-1'], punkte: 4, art: 'karte_fuellen', erledigt: false },
        { nr: 2, sicht: 'swe_design', titel: 'Abnahme festlegen', fehlt: 'Keine Abnahme.', karten: ['k-2'], punkte: 6, art: 'karte_ergaenzen', erledigt: false },
        { nr: 3, sicht: 'research', titel: 'datenmodell  beschreiben', fehlt: 'Quellen zum Modell fehlen.', karten: ['k-1'], punkte: 2, art: 'karte_fuellen', erledigt: false },
        { nr: 4, sicht: 'ideas', titel: 'Datenmodell beschreiben', fehlt: 'Andere Karte.', karten: ['k-2'], punkte: 1, art: 'karte_fuellen', erledigt: false },
        { nr: 5, sicht: 'rowboat', titel: 'Abnahme festlegen', fehlt: 'Schon erledigt.', karten: ['k-2'], punkte: 3, art: 'karte_ergaenzen', erledigt: true },
    ] });
}

test('the same to-do in several views is one entry (title and cards alike); done ones and other cards stay apart', () => {
    const s = panel.standOf({ row: row({ bewertung_lauf: doppelt() }), cards });
    const z = panel.zusammenfassen(s.todos);
    assert.deepEqual(z.map((t) => t.nrs), [[2], [1, 3], [4], [5]]);
    const eins = z.find((t) => t.nr === 1);
    assert.equal(eins.gewinn, 6);
    assert.deepEqual(eins.teile.map((x) => [x.nr, x.sicht, x.sichtKey, x.punkte]), [[1, 'Coding', 'coding', 4], [3, 'Research', 'research', 2]]);
    assert.equal(s.todos.length, 5, 'the stored to-dos stay as they are');

    const doc = fakeDoc();
    const box = doc.createElement('div');
    const calls = [];
    panel.render(doc, box, s, { onTodo: (nr, wie) => calls.push([nr, wie]) });
    const items = all(box).filter((n) => /^bewertung-todo( |$)/.test(n.className));
    assert.equal(items.length, 4);
    const merged = items.find((n) => n.dataset.nrs === '1,3');
    assert.ok(merged.className.includes('zusammen'));
    const text = textOf(merged);
    for (const part of ['1 + 3.', '+6', 'Coding +4', 'Research +2', 'die Knöpfe gelten für To-do 1']) assert.ok(text.includes(part), part);
    const knopf = all(merged).find((n) => n.className === 'bewertung-todo-btn' && n.dataset.todoWie === 'hand');
    assert.equal(knopf.dataset.satz, 'To-do 1 erledigt');
    knopf.fire('click', MOUSE);
    assert.deepEqual(calls, [[1, 'hand']]);
});

test('progress of a run from the stand of its order: roles done and calls, the bar; a run that stored nothing says why', () => {
    assert.deepEqual(panel.laufAnzeige({ stand: 'laeuft', fortschritt: { rollen: 3, von: 5, aufrufe: 3, prozent: 59 } }),
        { text: 'Rolle 3 von 5 fertig · 3 Abo-Aufrufe', prozent: 59, rollen: 3, von: 5, aufrufe: 3 });
    assert.equal(panel.laufAnzeige({ stand: 'laeuft', fortschritt: { rollen: 5, von: 5, aufrufe: 6 } }).text,
        'Alle 5 Rollen fertig · 6 Abo-Aufrufe – das Ergebnis wird geprüft und gespeichert.');
    assert.equal(panel.laufAnzeige({ stand: 'laeuft', fortschritt: { rollen: 1, von: 5, aufrufe: 1 } }).text, 'Rolle 1 von 5 fertig · 1 Abo-Aufruf');
    assert.deepEqual(panel.laufAnzeige({ stand: 'laeuft', meldung: 'MiroFish: die Rollen urteilen.' }),
        { text: 'MiroFish: die Rollen urteilen.', prozent: null, rollen: null, von: null, aufrufe: null });
    assert.equal(panel.laufAnzeige({ stand: 'laeuft' }).text, 'Bewertung läuft …');
    assert.equal(panel.laufAnzeige({ stand: 'laeuft', fortschritt: { rollen: 9, von: 5 } }).rollen, null, 'out of range: no numbers');
    assert.equal(panel.laufAnzeige({ stand: 'fertig' }), null);
    assert.equal(panel.laufAnzeige(null), null);
    assert.deepEqual(panel.abgelehntOf({ stand: 'fehler', meldung: 'Bei Coding passen Punkte und Raster nicht zusammen; gespeichert ist nichts.',
        grund: 'punkte der Sicht coding (12) ungleich Summe des Rasters (13)' }),
    { meldung: 'Bei Coding passen Punkte und Raster nicht zusammen; gespeichert ist nichts.', grund: 'punkte der Sicht coding (12) ungleich Summe des Rasters (13)' });
    assert.equal(panel.abgelehntOf({ stand: 'fehler' }).meldung, 'Die Bewertung ist nicht gespeichert worden.');
    assert.equal(panel.abgelehntOf({ stand: 'laeuft' }), null);

    const doc = fakeDoc();
    const box = doc.createElement('div');
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf() }), cards });
    panel.render(doc, box, s, { laeuft: true, fortschritt: panel.laufAnzeige({ stand: 'laeuft', fortschritt: { rollen: 2, von: 5, aufrufe: 2, prozent: 41 } }) });
    assert.ok(textOf(box).includes('Rolle 2 von 5 fertig · 2 Abo-Aufrufe'));
    assert.equal(all(box).find((n) => n.className === 'bewertung-fortschritt-fill').style.width, '41%');
    panel.render(doc, box, s, { laeuft: false, abgelehnt: { meldung: 'MiroFish hat einen anderen Kartenstand bewertet; gespeichert ist nichts.', grund: 'kartenstand anders als beim Start' } });
    const text = textOf(box);
    assert.ok(text.includes('Letzte Bewertung nicht gespeichert: MiroFish hat einen anderen Kartenstand bewertet'));
    assert.ok(text.includes('Genauer Grund: kartenstand anders als beim Start'));
    panel.render(doc, box, s, { laeuft: true, abgelehnt: { meldung: 'alt', grund: '' } });
    assert.ok(!textOf(box).includes('Letzte Bewertung nicht gespeichert'), 'a new run hides the old refusal');
});

test('the course as a line of points: oldest left, height by score, the threshold as a mark, who evaluated', () => {
    const meta = { bewertung_lauf: lauf(), eval_history: [
        { zeit: '2026-03-01T10:00:00+00:00', score: 40, art: 'lauf', quelle: 'agent' },
        { zeit: '2026-03-01T12:00:00+00:00', score: 80, art: 'hand' },
        { zeit: ZEIT, score: 61, art: 'lauf', quelle: 'mirofish' },
    ] };
    const s = panel.standOf({ row: row(meta), cards });
    assert.deepEqual(s.verlauf.map((h) => [h.score, h.art, h.quelle]), [[40, 'lauf', 'agent'], [80, 'hand', null], [61, 'lauf', 'mirofish']]);
    const doc = fakeDoc();
    const box = doc.createElement('div');
    panel.render(doc, box, s, {});
    const punkte = all(box).filter((n) => /^verlauf-punkt /.test(n.className));
    assert.deepEqual(punkte.map((p) => [p.style.left, p.style.bottom, p.className.split(' ')[1]]),
        [['0%', '40%', 'verlauf-agent'], ['50%', '80%', 'verlauf-hand'], ['100%', '61%', 'verlauf-mirofish']]);
    assert.ok(punkte[2].title.endsWith(': 61 (MiroFish)'));
    assert.equal(all(box).find((n) => n.className === 'verlauf-schwelle').style.bottom, '95%');
    assert.ok(textOf(box).includes('61 MiroFish'), 'the rows name MiroFish too');
    const einer = panel.standOf({ row: row({ bewertung_lauf: lauf(), eval_history: [{ zeit: ZEIT, score: 61 }] }), cards });
    const box2 = doc.createElement('div');
    panel.render(doc, box2, einer, {});
    assert.equal(all(box2).filter((n) => n.className === 'verlauf-linie').length, 0, 'one point is no line');
});

test('the to-dos for the Ideen-Fläche: open only, merged, the five with most gain, only cards that exist', () => {
    const todos = [];
    for (let nr = 1; nr <= 7; nr += 1) {
        todos.push({ nr, sicht: 'coding', titel: `Punkt ${nr}`, fehlt: 'fehlt', karten: nr === 7 ? ['k-weg', 'k-1'] : ['k-1'], punkte: nr, art: 'karte_fuellen', erledigt: nr === 6 });
    }
    todos.push({ nr: 8, sicht: 'ideas', titel: 'Punkt 1', fehlt: 'auch', karten: ['k-1'], punkte: 1, art: 'karte_fuellen', erledigt: false });
    const s = panel.standOf({ row: row({ bewertung_lauf: lauf({ todos }) }), cards });
    const f = panel.flaechenTodos(s);
    assert.equal(panel.FLAECHE_MAX, 5);
    assert.deepEqual(f.map((t) => [t.nr, t.gewinn]), [[7, 7], [5, 5], [4, 4], [3, 3], [1, 2]]);
    assert.deepEqual(f[0].karten, [{ id: 'k-1', title: 'Grundidee' }], 'a gone card is not drawn');
    assert.deepEqual(f[4].nrs, [1, 8]);
    assert.equal(f[0].satz, 'To-do 7 erledigt');
    assert.equal(f[0].sichtKey, 'coding');
    assert.deepEqual(panel.flaechenTodos(panel.standOf({ row: row({}) })), []);
    assert.deepEqual(panel.flaechenTodos(null), []);
});

test('the shell: the run keeps its order and asks its stand, a refusal shows, the to-dos go to the canvas', () => {
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.match(html, /fortschritt: _bewertungLauf \? _bewertungLauf\.fortschritt : null,\s*abgelehnt: _bewertungAbgelehnt,/);
    assert.match(html, /if \(d\.accepted && Array\.isArray\(d\.orders\)\) lauf\.orders = /);
    assert.match(html, /api\.orderStand\(lauf\.orders\[0\]\)/);
    assert.match(html, /window\.VibeBewertung\.abgelehntOf\(st\)/);
    assert.match(html, /window\.VibeBewertung\.laufAnzeige\(st\)/);
    assert.match(html, /canvas\.setTodos\(list, \{/);
    assert.match(html, /onTodo: \(nr, event\) => _bewertungTodo\(nr, 'hand', event\)/, 'erledigt on the canvas: the same sentence and lock as the panel');
    // the run is set before the sentence goes out, so its trace is caught
    const start = html.slice(html.indexOf('window.startBewertung = function'));
    assert.ok(start.indexOf('_bewertungLauf = { seit') < start.indexOf('_bewertungSatz(window.VibeBewertung'));
});

// ---- a marketing idea is neither evaluated nor promoted: the window with the real canvas and bar ----

test('evaluating is offered for every category but exactly marketing', () => {
    assert.equal(panel.angeboten('marketing'), false);
    for (const other of [undefined, null, '', 'projekt', 'Marketing', 'marketing ', 0, {}, ['marketing']]) {
        assert.equal(panel.angeboten(other), true, JSON.stringify(other));
    }
});

const IDEE_A = '0000000a';
const IDEE_B = '0000000b';
const ZEILE = '&select=id,category,metadata';

/** The script of the panel in index.html, with universe_canvas.js, bewertung-panel.js and bubble-bar.js as they are. */
function fenster() {
    const read = (file) => fs.readFileSync(path.join(__dirname, 'renderer', file), 'utf8');
    const doc = fakeDoc();
    const make = doc.createElement;
    doc.createElement = (tag) => {
        const node = make(tag);
        const names = new Set();
        const attrs = {};
        node.classList = { add: (c) => names.add(c), remove: (...cs) => cs.forEach((c) => names.delete(c)), contains: (c) => names.has(c),
            toggle: (c, on) => { if (on) names.add(c); else names.delete(c); } };
        node.setAttribute = (k, v) => { attrs[k] = String(v); };
        node.getAttribute = (k) => (k in attrs ? attrs[k] : null);
        node.insertBefore = (kid) => { kid.parentNode = node; node.children.push(kid); };
        return node;
    };
    const root = doc.createElement('div');
    const page = {};
    for (const id of ['eval-toggle', 'eval-toggle-dot', 'eval-toggle-score', 'eval-panel', 'eval-panel-content', 'eval-panel-data',
        'space-view', 'space-header']) {
        page[id] = doc.createElement('div');
        page[id].id = id;
        page[id].parentNode = root;
        root.append(page[id]);
    }
    doc.getElementById = (id) => all(root).find((n) => n.id === id) || null;
    doc.querySelector = () => null;
    doc.addEventListener = () => {};

    const listeners = {};
    const timers = new Set();
    const fragen = [];
    const sent = [];
    const ruhe = () => new Promise((resolve) => setImmediate(resolve));
    const win = vm.createContext({
        document: doc, console: { log() {}, warn() {}, error() {} },
        setInterval: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t; }, clearInterval: (t) => timers.delete(t),
        setTimeout: () => 0, clearTimeout() {},
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
        addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
        dispatchEvent: (e) => { for (const fn of listeners[e.type] || []) fn(e); return true; },
        fetch: (url) => new Promise((resolve) => fragen.push({ url, offen: true, async antwort(rows) {
            this.offen = false;
            resolve({ ok: true, status: 200, json: async () => rows });
            await ruhe();
        } })),
        vibemind: { supabase: { url: 'http://db', anonKey: 'k' } },
        VibeIdeasChat: { submit: (text) => { sent.push(text); }, fold() {}, folded: () => false },
    });
    win.window = win;
    win.self = win;
    for (const file of ['universe_canvas.js', 'bewertung-panel.js', 'bubble-bar.js']) vm.runInContext(read(file), win);
    const html = read('index.html');
    const from = html.indexOf('<script>', html.indexOf('id="eval-panel-data"')) + '<script>'.length;
    vm.runInContext(html.slice(from, html.indexOf('</script>', from)), win);

    const board = { element: { parentNode: null }, todos: [], opts: {}, close() {}, setQuery() {}, setRoot() {},
        setTodos(list, opts) { this.todos = list; this.opts = opts; return true; } };
    const canvas = Object.create(win.UniverseCanvas.prototype);
    Object.assign(canvas, { container: { parentNode: null }, _board: board, lastNodes: [], bubbleId: null, category: null });
    win.spaceCanvas = canvas;
    const bar = win.VibeBubbleBar.create(doc, win);
    bar.watch(null);
    bar.mount();

    const zeit = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const metadata = { bewertung_lauf: lauf({ zeit }) };
    const cards = lauf().todos.flatMap((t) => t.karten).map((id) => ({ id, title: 'Karte ' + id, updated_at: '2026-01-01T00:00:00Z' }));
    const offen = (teil) => fragen.filter((f) => f.offen && f.url.includes(teil));
    const w = {
        win, canvas, board, page, timers, sent, fragen, ruhe, offen,
        knopf: bar.buttons.evaluate,
        panelOffen: () => page['eval-panel'].classList.contains('open'),
        reiter: () => page['eval-toggle'].classList.contains('visible'),
        /** As enterSpace: first the panel hears of the bubble, after the animation the canvas. */
        betreten(id) { win.onEvalBubbleEnter(id, { dbId: id }); canvas.setBubble(id); },
        verlassen() { win.onEvalBubbleExit(); canvas.leaveBubble(); },
        /** The stored run of the open bubble arrives at the panel. */
        async bewertung(id) {
            for (const f of offen('select=id,title,metadata')) await f.antwort([{ id, title: 'Stadtfest', metadata }]);
            for (const f of offen('canvas_nodes?')) await f.antwort(cards);
        },
        /** The next look of the canvas at the row of the bubble. */
        async einordnung(id, category) {
            if (!offen(ZEILE).length) canvas._loadBubbleRow();
            await offen(ZEILE).at(-1).antwort([{ id, category, metadata }]);
        },
    };
    return w;
}

test('the open panel closes when the idea turns out to be marketing: no polling, no to-dos, no tab', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    w.win.toggleEvalPanel();
    await w.bewertung(IDEE_A);
    assert.ok(w.panelOffen() && w.reiter() && w.board.todos.length > 0, 'before it is known: as today');
    assert.equal(w.timers.size, 1, 'the open panel reads again by itself');

    await w.einordnung(IDEE_A, 'marketing');
    assert.equal(w.panelOffen(), false);
    assert.equal(w.reiter(), false);
    assert.deepEqual([...w.board.todos], []);
    assert.equal(w.timers.size, 0);
    assert.equal(w.knopf.disabled, true);

    // what used to make the panel read or draw does nothing now
    const before = w.fragen.length;
    w.win.dispatchEvent({ type: 'vibemind:canvas-node-updated' });
    assert.equal(w.fragen.length, before);
    w.win.dispatchEvent({ type: 'vibemind:sentence-answered', detail: { success: true } });
    // the panel asks nothing; only the bar has the row read again, the answer may have changed the category
    assert.deepEqual(w.fragen.slice(before).map((f) => f.url.endsWith(ZEILE)), [true]);
    w.win.showEvalPanel();                 // an old message of the backend reads the database once more
    await w.bewertung(IDEE_A);
    assert.equal(w.panelOffen(), false);
    assert.deepEqual([...w.board.todos], [], 'a run read later draws no to-dos either');
});

test('no way opens the panel or starts a run of a marketing idea', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    const opts = w.board.opts;
    await w.einordnung(IDEE_A, 'marketing');
    w.win.toggleEvalPanel();               // tab, bar
    opts.onPanel();                        // "Die ganze Bewertung zeigen" on a drawn to-do
    opts.onTodo(1, { isTrusted: true });   // "erledigt" on it
    assert.equal(w.win.startBewertung({ isTrusted: true }), false);   // "Neu bewerten"
    assert.equal(w.panelOffen(), false);
    assert.deepEqual(w.sent, []);
    assert.equal(w.timers.size, 0);
});

test('a run or a to-do that is under way stops being followed when the idea becomes marketing', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    assert.equal(w.win.startBewertung({ isTrusted: true }), true);
    assert.equal(w.timers.size, 2, 'the run and the open panel');
    await w.einordnung(IDEE_A, 'marketing');
    assert.equal(w.timers.size, 0);
    assert.equal(w.panelOffen(), false);

    const t = fenster();
    t.betreten(IDEE_A);
    await t.bewertung(IDEE_A);
    t.win.VibeIdeasChat.submit = () => t.win.dispatchEvent({ type: 'vibemind:sentence-sent', detail: { trace_id: 't-1' } });
    t.board.opts.onTodo(1, { isTrusted: true });
    assert.equal(t.timers.size, 1, 'the lock of the to-do');
    await t.einordnung(IDEE_A, 'marketing');
    assert.equal(t.timers.size, 0);
    await t.einordnung(IDEE_A, null);
    assert.equal(t.board.opts.gesperrt, '', 'no lock is left when it is offered again');
});

test('the category changes back while the idea is open: offered again, the panel stays closed', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    w.win.toggleEvalPanel();
    await w.einordnung(IDEE_A, 'marketing');
    await w.einordnung(IDEE_A, 'projekt');
    assert.equal(w.panelOffen(), false);
    assert.equal(w.reiter(), true);
    assert.equal(w.knopf.disabled, false);
    assert.ok(w.board.todos.length > 0);
    w.win.toggleEvalPanel();
    assert.equal(w.panelOffen(), true);
});

test('from a marketing idea to another one: everything back at once, late answers change nothing', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    await w.einordnung(IDEE_A, 'marketing');
    w.canvas._loadBubbleRow();
    const spaet = w.offen(ZEILE)[0];

    w.betreten(IDEE_B);
    assert.equal(w.knopf.disabled, false);
    assert.equal(w.reiter(), true);
    assert.equal(w.panelOffen(), false, 'it does not open by itself');
    w.win.toggleEvalPanel();
    await spaet.antwort([{ id: IDEE_A, category: 'marketing', metadata: {} }]);
    assert.equal(w.panelOffen(), true);
    assert.equal(w.knopf.disabled, false);
    await w.bewertung(IDEE_B);
    assert.ok(w.board.todos.length > 0);
});

test('A, B, A with the first answers of A still open: neither the category nor its run count', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    const reihe = w.offen(ZEILE)[0];
    const lauf1 = w.offen('select=id,title,metadata')[0];
    w.betreten(IDEE_B);
    w.betreten(IDEE_A);
    w.win.toggleEvalPanel();
    await reihe.antwort([{ id: IDEE_A, category: 'marketing', metadata: {} }]);
    assert.equal(w.panelOffen(), true);
    assert.equal(w.knopf.disabled, false);
    const before = w.fragen.length;
    await lauf1.antwort([{ id: IDEE_A, title: 'Stadtfest', metadata: {} }]);
    assert.equal(w.fragen.length, before, 'the old answer does not even ask for its cards');
});

test('the run of the last idea is dropped too when its cards arrive after the switch', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.offen('select=id,title,metadata')[0].antwort([{ id: IDEE_A, title: 'Stadtfest', metadata: { bewertung_lauf: lauf() } }]);
    const karten = w.offen('canvas_nodes?')[0];
    w.betreten(IDEE_B);
    await karten.antwort([{ id: 'k1', title: 'Karte 1' }]);
    assert.equal(w.page['eval-toggle-score'].textContent, '—');
    assert.deepEqual([...w.board.todos], []);
});

test('while the next idea opens, an answer for the one still drawn does not reach its panel', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    w.win.toggleEvalPanel();
    w.win.onEvalBubbleEnter(IDEE_B, { dbId: IDEE_B });   // the animation runs, the canvas still shows A
    await w.einordnung(IDEE_A, 'marketing');
    assert.equal(w.panelOffen(), true);
    assert.equal(w.reiter(), true);
    w.canvas.setBubble(IDEE_B);
    assert.equal(w.panelOffen(), true);
    assert.equal(w.knopf.disabled, false);
});

test('entering the same marketing idea again and leaving it: the tab stays away, nothing is drawn', async () => {
    const w = fenster();
    w.betreten(IDEE_A);
    await w.bewertung(IDEE_A);
    await w.einordnung(IDEE_A, 'marketing');
    w.betreten(IDEE_A);
    assert.equal(w.reiter(), false);
    await w.bewertung(IDEE_A);
    assert.deepEqual([...w.board.todos], []);
    w.verlassen();
    assert.equal(w.reiter(), false);
    assert.deepEqual([...w.board.todos], []);
});
