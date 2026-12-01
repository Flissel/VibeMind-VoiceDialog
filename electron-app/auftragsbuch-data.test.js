// The work list of the Auftragsbuch, main-process side (auftragsbuch-data.js): cards from the two
// sources, the one client over the service, and that address and key never leave this module.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createTafel, tafelConfig, tafelAusAntwort, karteAusBuch, karteAusK1, NOT_SET_UP, NOT_REACHABLE } = require('./auftragsbuch-data');

const ENV = { AUFTRAGSBUCH_TAFEL_URL: 'https://buch.example/', AUFTRAGSBUCH_TAFEL_SCHLUESSEL: ' tafel-geheim ' };

function fakeRequest(antworten) {
    const calls = [];
    const request = async (url, options) => {
        calls.push({ url, ...options, body: options.body === undefined ? undefined : JSON.parse(options.body) });
        const naechste = antworten.shift();
        if (naechste instanceof Error) throw naechste;
        return naechste;
    };
    return { calls, request };
}

test('set up only with an http(s) address and a key', () => {
    assert.equal(tafelConfig({}).ready, false);
    assert.equal(tafelConfig({ ...ENV, AUFTRAGSBUCH_TAFEL_URL: 'file:///x' }).ready, false);
    assert.equal(tafelConfig({ ...ENV, AUFTRAGSBUCH_TAFEL_SCHLUESSEL: '' }).ready, false);
    const c = tafelConfig({ ...ENV, AUFTRAGSBUCH_TAFEL_URL: 'https://buch.example/dienst' });
    assert.deepEqual(c, { url: 'https://buch.example/dienst/', token: 'tafel-geheim', ready: true });
});

test('a row of the book becomes a card in the column of its stand', () => {
    const spalte = (stand) => karteAusBuch({ id: 'x', stand, von: 'sales', an: 'marketing', art: 'reel' }).spalte;
    assert.deepEqual(['offen', 'in_arbeit', 'erzeugt', 'werkbank', 'wartet_freigabe', 'fertig', 'fehler', 'abgelaufen', 'abgebrochen', 'unbekannt'].map(spalte),
        ['offen', 'arbeit', 'arbeit', 'arbeit', 'wartet', 'fertig', 'fehler', 'fehler', 'fehler', 'fehler']);
    const k = karteAusBuch({ id: 'a', von: 'hand', an: 'hand', art: 'aufgabe', laden: 'laden-a', stand: 'offen', eltern_id: 'p', wurzel_id: 'p', tiefe: 1,
        eingabe: { titel: 'Texte', bereich: 'marketing' }, ergebnis: 'x'.repeat(900), verlauf: [{ stand: 'offen', zeit: '2026-12-01T08:00:00Z', was: 'Teilauftrag angelegt' }, 'kaputt'] });
    assert.equal(k.titel, 'Texte');
    assert.deepEqual(k.bereich, ['marketing']);
    assert.equal(k.hand, true);
    assert.equal(k.firma, 'laden-a');
    assert.equal(k.ergebnis.length, 600);
    assert.deepEqual(k.verlauf, [{ stand: 'offen', zeit: '2026-12-01T08:00:00Z', was: 'Teilauftrag angelegt' }]);
    const p = karteAusBuch({ id: 'p', von: 'hand', an: 'hand', art: 'projekt', projekt: { titel: 'Website', ziel: 'online' }, lead_ref: 'kontakt-1' });
    assert.deepEqual([p.titel, p.projekt, p.kontakt], ['Website', { titel: 'Website', ziel: 'online' }, 'kontakt-1']);
    assert.deepEqual(karteAusBuch({ id: 'b', von: 'brain', an: 'rowboat', art: 'probe' }).bereich, ['brain']);
});

test('a K1 order is a card of its own source, area Brain, with its plan', () => {
    const k = karteAusK1({ id: 'k', trace_id: 't-1', capability: 'idea_expand', agent: 'schreiber', status: 'abgelehnt', grund: 'Tagesgrenze', angelegt: '2026-12-01T08:00:00Z' });
    assert.deepEqual([k.quelle, k.titel, k.spalte, k.bereich, k.plan, k.fehler, k.hand], ['k1', 'Idee ausbauen · schreiber', 'fehler', ['brain'], 't-1', 'Tagesgrenze', false]);
    assert.equal(karteAusK1({ id: 'k', status: 'laeuft', capability: 'neu' }).spalte, 'arbeit');
});

test('the answer of the service becomes five columns and the cards of both sources', () => {
    const t = tafelAusAntwort({ laden: 'laden-a', auftraege: [{ id: 'a', stand: 'offen' }, null, { stand: 'offen' }], k1: [{ id: 'k', status: 'fertig' }] });
    assert.deepEqual(t.spalten.map((s) => s.title), ['Offen', 'In Arbeit', 'Wartet auf dich', 'Fertig', 'Fehler']);
    assert.deepEqual(t.karten.map((k) => [k.quelle, k.id]), [['buch', 'a'], ['k1', 'k']]);
});

test('not set up: nothing is asked', async () => {
    const f = fakeRequest([]);
    const t = createTafel({ env: {}, request: f.request });
    assert.deepEqual(await t.lesen(), { ok: false, text: NOT_SET_UP });
    assert.deepEqual(await t.projektAnlegen({ titel: 'x' }), { ok: false, text: NOT_SET_UP });
    assert.equal(f.calls.length, 0);
});

test('reading: one GET with its own key; a failure says so calmly and shows no detail', async () => {
    const f = fakeRequest([{ status: 200, data: { laden: 'l', auftraege: [], k1: [] } }, new Error('connect ECONNREFUSED 10.0.0.1'),
        { status: 401, data: { fehler: 'x' } }, { status: 500, data: { fehler: 'interner Fehler' } }]);
    const t = createTafel({ env: ENV, request: f.request });
    assert.equal((await t.lesen(7)).ok, true);
    assert.equal(f.calls[0].url, 'https://buch.example/tafel?tage=7');
    assert.equal(f.calls[0].method, 'GET');
    assert.equal(f.calls[0].headers.Authorization, 'Bearer tafel-geheim');
    assert.deepEqual(await t.lesen(9999), { ok: false, text: NOT_REACHABLE });
    assert.equal(f.calls[1].url, 'https://buch.example/tafel?tage=30');
    assert.deepEqual(await t.lesen(), { ok: false, text: 'Der Schlüssel für das Auftragsbuch passt nicht.' });
    assert.deepEqual(await t.lesen(), { ok: false, text: NOT_REACHABLE });
});

test('writing by hand: only the fields of the service go out; a refusal comes back word for word', async () => {
    const f = fakeRequest([
        { status: 200, data: { id: 'p-1' } },
        { status: 400, data: { fehler: 'Frist ausserhalb heute bis 365 Tage' } },
        { status: 200, data: { id: 'a-1' } },
        { status: 200, data: { geaendert: true } },
        { status: 200, data: { geaendert: false } },
    ]);
    const t = createTafel({ env: ENV, request: f.request });
    assert.deepEqual(await t.projektAnlegen({ titel: 'Website', ziel: 'online', frist: '2026-12-24', kontakt: '', laden: 'fremd' }), { ok: true, id: 'p-1' });
    assert.deepEqual(f.calls[0].body, { titel: 'Website', ziel: 'online', frist: '2026-12-24', kontakt: '' });
    assert.equal(f.calls[0].url, 'https://buch.example/tafel/projekt');
    assert.deepEqual(await t.projektAnlegen({ titel: 'x', frist: '2020-01-01' }), { ok: false, text: 'Frist ausserhalb heute bis 365 Tage' });
    assert.deepEqual(await t.aufgabeAnlegen({ eltern: 'p-1', titel: 'Texte', bereich: 'rowboat', frist: '' }), { ok: true, id: 'a-1' });
    assert.deepEqual(f.calls[2].body, { eltern: 'p-1', titel: 'Texte' });
    assert.deepEqual(await t.standSetzen({ id: 'a-1', von: 'offen', nach: 'fertig' }), { ok: true });
    assert.deepEqual(f.calls[3].body, { id: 'a-1', von: 'offen', nach: 'fertig' });
    assert.equal((await t.standSetzen({ id: 'a-1', von: 'offen', nach: 'fertig' })).ok, false);
});

test('main.js lets only the page "Auftraege" read and write the book', () => {
    const main = require('node:fs').readFileSync(require('node:path').join(__dirname, 'main.js'), 'utf8');
    for (const kanal of ['orders:board-read', 'orders:project-create', 'orders:task-create', 'orders:task-state']) {
        assert.match(main, new RegExp(`ipcMain\\.handle\\('${kanal}', \\(event, \\w+\\) => \\(fromOrdersPage\\(event\\) \\?`), kanal);
    }
});
