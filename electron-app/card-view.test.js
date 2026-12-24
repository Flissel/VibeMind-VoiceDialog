// Kartenansicht in der Huelle: dieselben Beispiele wie spaces/ideas/tests/test_kartenansicht.py
// (erfundene Beispiele in den Formen des Bestands). Regel: nichts Technisches in dem, was ein Mensch liest.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const cv = require(path.join(__dirname, 'renderer', 'card-view.js'));

const ALTES_SCHEMA = { type: 'object', required: ['type', 'pros', 'cons'],
    properties: { type: { const: 'pros_cons_table' }, pros: { type: 'array' } } };

const PRO_CONTRA = {
    id: 'a1b2c3d4', title: 'Karte_1_App', content: 'Karte_1_App', node_type: 'note',
    metadata: { width: 200.0, height: 120.0 }, format_schema: ALTES_SCHEMA,
    content_json: {
        type: 'pros_cons_table',
        pros: [{ point: 'Benutzerfreundliche Oberfläche', weight: 3, evidence: 'schnell' },
            { point: 'Effizienter Query-Builder', weight: 2 }],
        cons: [{ point: 'Hohe Lernkurve für fortgeschrittene Features', weight: 1 }],
    },
};
const VORLAGE = {
    id: 'b1b2c3d4', title: 'Karte_2', content: 'Karte_2', node_type: 'note',
    metadata: {}, format_schema: { type: 'object' },
    content_json: { type: 'technical_specs', title: 'Technische Spezifikation', component: 'Betroffene Komponente',
        specifications: [{ category: 'Performance', priority: 'must_have', requirement: 'Konkrete Anforderung' }] },
};
const SPECS = {
    id: 'c1b2c3d4', title: 'Karte_3_Spec', content: 'Karte_3_Spec', node_type: 'note', metadata: {},
    content_json: { type: 'technical_specs', specifications: [
        { category: 'Security', priority: 'must_have', requirement: 'PSD2-konforme Zahlungsfreigabe',
            acceptance_criteria: 'SCA bei jeder Zahlung' },
        { category: 'Performance', requirement: 'Zahlung in unter 2 Sekunden' }] },
};
const NOTIZ = {
    id: 'd1b2c3d4', title: 'Karte_4_API', node_type: 'note', metadata: {}, content_json: null,
    content: 'Beispiel REST-API integration.\n\nEndpoints:\n- /api/v1/orte (Suche)\n'
        + '- /api/v1/fahrten (Plan)\n\nAuth: OAuth2 client_credentials flow.',
};
const NUR_TITEL = { id: 'e1b2c3d4', title: 'Karte 5', content: 'Karte 5', node_type: 'note',
    metadata: {}, content_json: null };
const RECHERCHE = {
    id: '00000000-0000-4000-8000-00000000000c', title: 'Research: Bubble A 2026-09-17 15:13:39',
    node_type: 'research', content_json: null, format_schema: null,
    metadata: { width: 320.0, height: 220.0, artifact_ref: 'artifact_v1_01ABC', citation_count: 41 },
    content: '# Wettbewerbsanalyse: Bubble A\n\n**Auftraggeber:** Bubble A (B2C Mobile App)\n'
        + '**Sprache:** Deutsch\n\n---\n\n## 0. Executive Summary\n\nBubble A tritt in einen Markt mit '
        + '**zwei** Wettbewerbsringen ein.\n\nDas ergibt ein echtes Blue-Ocean-Feld.\n\n'
        + '## 1. Wettbewerbsprofile\n\n| App | Land |\n|---|---|\n| App X | US |\n\n## 2. Quellen\n\n- Quelle A\n',
};
const SWOT = {
    id: 'f1b2c3d4', title: 'Karte_6', content: 'Karte_6', node_type: 'note', metadata: {},
    content_json: { type: 'swot', subject: 'Was analysiert wird',
        strengths: [{ point: 'Starke Marktposition', impact: 'high' }],
        weaknesses: [{ point: 'Mangelnde Ressourcen' }], opportunities: [], threats: [] },
};
const NEU_FORMATIERT = {
    id: 'a2b2c3d4', title: 'Preise', content: 'A kostet 1\nB kostet 2', node_type: 'note', metadata: {},
    format_schema: { type: 'table' }, content_json: { type: 'table', title: 'Preise', text: 'A kostet 1\nB kostet 2' },
};
const VORSCHLAG = { id: 'a3b2c3d4', title: 'Karte 8', content: 'Eine Kombination aus NFC und Offline-Routing.',
    node_type: 'note', content_json: null, metadata: { ai_generated: true, source_title: 'Karte_7_Quelle' } };

const ALLE = [PRO_CONTRA, VORLAGE, SPECS, NOTIZ, NUR_TITEL, RECHERCHE, SWOT, NEU_FORMATIERT, VORSCHLAG];
const FELDNAMEN = /[{}[\]]|\b[a-z]+_[a-z_]+\b|must_have|pros_cons|content_json|artifact_ref/;

function* lesbareTexte(ansicht) {
    if (Array.isArray(ansicht)) for (const v of ansicht) yield* lesbareTexte(v);
    else if (ansicht && typeof ansicht === 'object') {
        for (const [key, value] of Object.entries(ansicht)) if (key !== 'id') yield* lesbareTexte(value);
    } else if (typeof ansicht === 'string') yield ansicht;
}

test('Format steht im strukturierten Inhalt, nicht im Schema-Typ', () => {
    assert.equal(cv.cardFormat(PRO_CONTRA), 'pros_cons');
    assert.equal(cv.cardFormat(VORLAGE), 'technical_specs');
    assert.equal(cv.cardFormat({ format_schema: ALTES_SCHEMA }), 'pros_cons');
    assert.equal(cv.cardFormat({ format_schema: { type: 'kanban' } }), 'kanban');
    assert.equal(cv.cardFormat({ format_schema: { type: 'object' } }), 'note');
    assert.equal(cv.cardFormat(RECHERCHE), 'research');
    assert.equal(cv.cardFormat(NOTIZ), 'note');
});

test('Pro und Contra zeigt Punkte mit Seite und Anzahl', () => {
    assert.deepEqual(cv.cardShort(PRO_CONTRA), {
        titel: 'Karte 1 App', art: 'Pro und Contra',
        zeilen: ['Pro: Benutzerfreundliche Oberfläche', 'Pro: Effizienter Query-Builder',
            'Contra: Hohe Lernkurve für fortgeschrittene Features'],
        umfang: '2 Pro · 1 Contra', quelle: null, leer: false,
    });
});

test('Vorlagentext gilt als leer', () => {
    const k = cv.cardShort(VORLAGE);
    assert.deepEqual([k.art, k.zeilen, k.umfang, k.leer], ['Anforderungen', [], null, true]);
});

test('Anforderungen zeigen die Anforderung', () => {
    const k = cv.cardShort(SPECS);
    assert.deepEqual(k.zeilen, ['PSD2-konforme Zahlungsfreigabe', 'Zahlung in unter 2 Sekunden']);
    assert.equal(k.umfang, '2 Anforderungen');
});

test('Text, der nur den Titel wiederholt, zeigt nichts doppelt', () => {
    const k = cv.cardShort(NUR_TITEL);
    assert.deepEqual([k.titel, k.zeilen, k.leer], ['Karte 5', [], true]);
});

test('Notiz zeigt die ersten Zeilen ohne Aufzaehlungszeichen', () => {
    const k = cv.cardShort(NOTIZ);
    assert.equal(k.art, 'Notiz');
    assert.deepEqual(k.zeilen, ['Beispiel REST-API integration.', 'Endpoints:', '/api/v1/orte (Suche)']);
});

test('Recherche zeigt die Zusammenfassung, Datum und Quellen', () => {
    const k = cv.cardShort(RECHERCHE);
    assert.equal(k.titel, 'Recherche: Bubble A');
    assert.equal(k.art, 'Recherche');
    assert.deepEqual(k.zeilen, ['Bubble A tritt in einen Markt mit zwei Wettbewerbsringen ein.', 'Das ergibt ein echtes Blue-Ocean-Feld.']);
    assert.equal(k.quelle, 'Recherche vom 17.09.2026 · 41 Quellen');
    assert.equal(k.umfang, '4 Abschnitte');
});

test('SWOT ohne Vorlagentext', () => {
    const k = cv.cardShort(SWOT);
    assert.deepEqual(k.zeilen, ['Stärken: Starke Marktposition', 'Schwächen: Mangelnde Ressourcen']);
    assert.equal(k.umfang, '1 Stärke · 1 Schwäche');
});

test('neu formatierte Karte zeigt ihren Text unter dem neuen Format', () => {
    const k = cv.cardShort(NEU_FORMATIERT);
    assert.deepEqual([k.art, k.zeilen], ['Tabelle', ['A kostet 1', 'B kostet 2']]);
});

test('Vorschlag nennt seine Herkunft', () => {
    assert.equal(cv.cardShort(VORSCHLAG).quelle, 'Vorschlag aus „Karte 7 Quelle“');
});

test('lange Zeilen werden gekuerzt', () => {
    const k = cv.cardShort({ ...NOTIZ, content: 'Wort '.repeat(100) });
    assert.ok(Array.from(k.zeilen[0]).length <= cv.CARD_LINE_CHARS);
    assert.ok(k.zeilen[0].endsWith('…'));
});

test('weitere Formate', () => {
    const faelle = [
        [{ type: 'action_list', items: [{ task: 'Angebot schicken', status: 'completed' }, { task: 'Anrufen' }] },
            ['Angebot schicken (erledigt)', 'Anrufen'], '1 von 2 erledigt', 'Aufgabenliste'],
        [{ type: 'kanban', columns: [{ name: 'Offen', cards: [{ title: 'Logo' }] }, { name: 'Fertig', cards: [] }] },
            ['Offen (1): Logo'], '1 Karte in 2 Spalten', 'Kanban'],
        [{ type: 'table', headers: ['Posten', 'Preis'], rows: [['Stand', '900'], ['Druck', '120']] },
            ['Stand · 900', 'Druck · 120'], '2 Zeilen', 'Tabelle'],
        [{ type: 'hierarchy', levels: [{ items: [{ name: 'Fragen', children: [{ name: 'Wer?' }] }] }] },
            ['Wer?'], '1 Punkt', 'Gliederung'],
        [{ type: 'user_story', stories: [{ role: 'Als Kunde', want: 'möchte ich teilen', benefit: 'x' }] },
            ['Als Kunde möchte ich teilen'], '1 Geschichte', 'Nutzergeschichten'],
        [{ type: 'flowchart', nodes: [{ id: 's', type: 'start', label: 'Start' }, { id: 'p', type: 'process', label: 'Antrag prüfen' }] },
            ['Antrag prüfen'], '1 Schritt', 'Ablauf'],
        [{ type: 'mindmap', center: { label: 'Messe' }, branches: [{ label: 'Stand', children: [{ label: 'Licht' }] }] },
            ['Messe', 'Licht'], '1 Zweig', 'Mindmap'],
    ];
    for (const [inhalt, zeilen, umfang, art] of faelle) {
        const k = cv.cardShort({ id: 'a1b2c3d4', title: 'X', content: 'X', content_json: inhalt });
        assert.deepEqual([k.zeilen, k.umfang, k.art], [zeilen, umfang, art], inhalt.type);
    }
});

test('nichts Technisches auf keiner Karte', () => {
    for (const zeile of ALLE) {
        for (const text of lesbareTexte(cv.cardShort(zeile))) {
            if (text.includes('/api/')) continue; // Pfade, die ein Mensch selbst notiert hat, bleiben
            assert.doesNotMatch(text, FELDNAMEN, `${zeile.title}: ${text}`);
        }
    }
});

test('kaputte Formen brechen nichts', () => {
    for (const inhalt of [{ type: 'pros_cons', pros: 'x' }, { type: 'swot', strengths: [null, 3] },
        { type: 'kanban', columns: [{ cards: 'x' }] }, { type: 5 }, 'kein dict']) {
        const k = cv.cardShort({ id: 'a1b2c3d4', title: null, content: null, content_json: inhalt });
        assert.equal(k.titel, 'Ohne Titel');
        assert.equal(k.leer, true);
    }
});

test('aufgeklappt: alles lesbar, Verbindungen nach Titel, geloeschte Ziele fallen weg', () => {
    const kanten = [{ from_node_id: 'a1b2c3d4', to_node_id: 'c1b2c3d4', edge_type: 'related' },
        { from_node_id: 'd1b2c3d4', to_node_id: 'a1b2c3d4', edge_type: 'expanded_from' },
        { from_node_id: 'a1b2c3d4', to_node_id: 'e1b2c3d4', edge_type: 'parent_child' },
        { from_node_id: 'a1b2c3d4', to_node_id: 'geloescht', edge_type: 'related' }];
    const titel = new Map([['c1b2c3d4', 'Karte 3 Spec'], ['d1b2c3d4', 'Karte 4 API'], ['e1b2c3d4', 'Karte 5']]);
    const ansicht = cv.cardRead(PRO_CONTRA, kanten, titel);
    assert.deepEqual(ansicht.abschnitte, [
        { ueberschrift: 'Pro', zeilen: ['Benutzerfreundliche Oberfläche', 'Effizienter Query-Builder'] },
        { ueberschrift: 'Contra', zeilen: ['Hohe Lernkurve für fortgeschrittene Features'] },
    ]);
    assert.deepEqual(ansicht.verbindungen, [
        { id: 'c1b2c3d4', titel: 'Karte 3 Spec', art: 'verwandt' },
        { id: 'd1b2c3d4', titel: 'Karte 4 API', art: 'Ausgangspunkt' },
        { id: 'e1b2c3d4', titel: 'Karte 5', art: 'Unterpunkt' },
    ]);
    assert.equal(ansicht.text, null);
    for (const text of lesbareTexte(ansicht)) assert.doesNotMatch(text, FELDNAMEN, text);
    // Kanten, wie der Canvas sie laedt (type statt edge_type), und von der anderen Seite gelesen
    const von = cv.cardRead(SPECS, [{ from_node_id: 'a1b2c3d4', to_node_id: 'c1b2c3d4', type: 'parent_child' }],
        new Map([['a1b2c3d4', 'Karte 1 App']]));
    assert.deepEqual(von.verbindungen, [{ id: 'a1b2c3d4', titel: 'Karte 1 App', art: 'Oberpunkt' }]);
});

test('Recherche aufgeklappt hat Gliederung und den vollen Text', () => {
    const ansicht = cv.cardRead(RECHERCHE, [], new Map());
    assert.deepEqual(ansicht.abschnitte.map((a) => a.ueberschrift),
        ['Wettbewerbsanalyse: Bubble A', '0. Executive Summary', '1. Wettbewerbsprofile', '2. Quellen']);
    assert.deepEqual(ansicht.abschnitte[2].zeilen, ['App · Land', 'App X · US']);
    assert.equal(ansicht.text, RECHERCHE.content);
    assert.equal(ansicht.leer, false);
});

test('Zeilen, wie der Canvas sie bekommt (Titel und Text unter content), lesen sich gleich', () => {
    const geladen = { id: PRO_CONTRA.id, type: 'note', position: { x: 1, y: 2 },
        content: { title: PRO_CONTRA.title, text: PRO_CONTRA.content }, content_json: PRO_CONTRA.content_json };
    assert.deepEqual(cv.cardShort(geladen), cv.cardShort(PRO_CONTRA));
    const alsText = { ...NOTIZ, content_json: JSON.stringify({ type: 'technical_specs', specifications: [{ requirement: 'Schnell' }] }) };
    assert.deepEqual(cv.cardShort(alsText).zeilen, ['Schnell']);
});

test('Markdown wird gelesen, nie ausgefuehrt', () => {
    const md = cv.renderMarkdown(RECHERCHE.content
        + '\n<script>alert(1)</script>\n[Quelle](https://example.org/a?b="c") und <img src=x onerror=alert(1)>\n1. eins\n2. zwei');
    assert.doesNotMatch(md.html, /<script|<img|onerror=alert\(1\)>|href=/);
    assert.match(md.html, /&lt;script&gt;/);
    assert.match(md.html, /<h2 id="kv-h-0">Wettbewerbsanalyse: Bubble A<\/h2>/);
    assert.match(md.html, /<table><thead><tr><th>App<\/th><th>Land<\/th><\/tr><\/thead><tbody><tr><td>App X<\/td><td>US<\/td><\/tr><\/tbody><\/table>/);
    assert.match(md.html, /<strong>zwei<\/strong>/);
    assert.match(md.html, /<ul>\n<li>Quelle A<\/li>\n<\/ul>/);
    assert.match(md.html, /<ol>\n<li>eins<\/li>\n<li>zwei<\/li>\n<\/ol>/);
    assert.match(md.html, /<span class="kv-link" role="link" tabindex="0" data-url="https:\/\/example.org\/a\?b=%22c%22"[^>]*>Quelle<\/span>/);
    assert.deepEqual(md.headings.map((h) => h.text),
        ['Wettbewerbsanalyse: Bubble A', '0. Executive Summary', '1. Wettbewerbsprofile', '2. Quellen']);
});

// ---- Einbindung: Canvas zeigt die Karten als Raster, Abfrage laeuft weiter, Ansicht umschaltbar ----
const fs = require('node:fs');
const vm = require('node:vm');

function canvasWorld({ fetch } = {}) {
    const boards = [];
    const events = [];
    const listeners = [];
    const container = { innerHTML: '', appendChild() {} };
    const store = new Map();
    const window = {
        localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
        dispatchEvent: (e) => { events.push(e); return true; },
        CardView: {
            board(doc, options) {
                const b = { element: { parentNode: null }, updates: [], opened: [], closed: 0, options,
                    mount(c) { this.element.parentNode = c; }, update(n, e) { this.updates.push([n.length, e.length]); },
                    open(id) { this.opened.push(id); return true; }, close() { this.closed += 1; }, setQuery() {}, roots: [], setRoot(id) { this.roots.push(id); } };
                boards.push(b);
                return b;
            },
        },
        renderMermaidIntoContainer: async () => true,
        mermaid: {},
    };
    let polls = 0;
    const context = {
        window, console: { log() {}, warn() {}, error() {} },
        document: { getElementById: () => null, querySelector: () => null, createElement: () => ({ addEventListener() {} }),
            addEventListener: (...a) => listeners.push(a) },
        setInterval: () => { polls += 1; return polls; }, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
        fetch,
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8'), context);
    const canvas = Object.create(window.UniverseCanvas.prototype);
    canvas.container = container;
    canvas.nodes = new Map();
    canvas.edges = [];
    canvas._showBanner = () => {};
    return { canvas, boards, window, store, events, polls: () => polls };
}

test('der Canvas zeigt die Karten als Raster und laedt sie weiter alle 5 s', () => {
    const w = canvasWorld();
    w.canvas.loadNodes([PRO_CONTRA, SPECS], [{ from_node_id: 'a1b2c3d4', to_node_id: 'c1b2c3d4', type: 'related' }]);
    assert.equal(w.boards.length, 1);
    assert.equal(w.boards[0].element.parentNode, w.canvas.container);
    assert.deepEqual(w.boards[0].updates, [[2, 1]]);
    assert.equal(w.canvas._mermaidMode, true, 'Aenderungen laden neu wie beim Verbindungsbild');
    assert.equal(w.polls(), 1);
    w.canvas.loadNodes([PRO_CONTRA, SPECS, NOTIZ], []);
    assert.equal(w.boards.length, 1, 'ein Raster, das bleibt: Suche, Groesse und offene Karte gehen nicht verloren');
    assert.deepEqual(w.boards[0].updates, [[2, 1], [3, 0]]);
    assert.equal(w.canvas.showCard('c1b2c3d4'), true);
    assert.deepEqual(w.boards[0].opened, ['c1b2c3d4']);
});

test('Umschalten aufs Verbindungsbild und zurueck, gemerkt fuer den naechsten Start', () => {
    const w = canvasWorld();
    w.canvas.loadNodes([PRO_CONTRA], []);
    w.boards[0].options.onGraph();
    assert.equal(w.store.get('vibemind.canvas.ansicht'), 'graph');
    assert.equal(w.canvas.showCard('a1b2c3d4'), false, 'im Verbindungsbild oeffnet der Chat keine Karte im Raster');
    w.canvas.showView('karten');
    assert.equal(w.store.get('vibemind.canvas.ansicht'), 'karten');
    assert.equal(w.boards[0].updates.length, 2);
});

test('eine andere Bubble: die offene Karte der letzten schliesst', () => {
    const w = canvasWorld();
    w.canvas.loadNodes([PRO_CONTRA], []);
    w.canvas.setBubble('0000000b');
    assert.equal(w.boards[0].closed, 1);
    w.canvas.setBubble('0000000b');
    assert.equal(w.boards[0].closed, 1);
});

test('beim ersten Laden aus Python zeigt eine Ergebnis-Karte sofort Art, Stand und Knopf', () => {
    // die Form baut python/ipc/canvas_manager.py enter_bubble (python/tests/test_enter_bubble_karten.py)
    const ausPython = { id: 'v1', db_id: 'v1', type: 'dokument', position: { x: 360, y: -300 },
        content: { title: PROTOTYP.title, text: PROTOTYP.content }, connections: [], metadata: PROTOTYP.metadata };
    const w = canvasWorld();
    const b = verweisBrett({});
    w.canvas._board = b.board;
    w.canvas.container.append = () => {};
    w.canvas.loadNodes([ausPython], []);
    assert.equal(b.teil(b.karte('v1'), 'kv-top').children[0].textContent, 'Prototyp');
    assert.equal(b.teil(b.karte('v1'), 'kv-stand').textContent, 'fertig');
    assert.equal(b.knopf('v1').disabled, false);
});

// ---- die Einordnung der Idee (ideas.category) an der Leinwand ----

const IDEE_A = '0000000a';
const IDEE_B = '0000000b';

/** Leinwand, deren Abfragen der Test einzeln beantwortet, in beliebiger Reihenfolge. */
function einordnungWelt() {
    const fragen = [];
    const w = canvasWorld({ fetch: (url) => new Promise((resolve, reject) => {
        const antwort = async (rows, ok = true) => {
            resolve({ ok, status: ok ? 200 : 500, json: async () => rows });
            await new Promise((r) => setImmediate(r));
        };
        const abgelehnt = async (status) => { resolve({ ok: false, status, json: async () => ({}) }); await new Promise((r) => setImmediate(r)); };
        fragen.push({ url, antwort, abgelehnt, bruch: async () => { reject(new Error('weg')); await new Promise((r) => setImmediate(r)); } });
    }) });
    const zeile = (id, category) => [{ id, category, metadata: {} }];
    const namen = (type) => w.events.filter((e) => e.type === type);
    return { ...w, fragen, zeile, namen };
}

test('die Einordnung kommt mit der Zeile der Idee; ihr Ereignis traegt die Zeile wie bisher', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    assert.equal(w.canvas.category, null, 'noch nicht geladen');
    assert.match(w.fragen[0].url, /\/ideas\?id=eq\.0000000a&select=id,category,metadata$/);
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    assert.equal(w.canvas.category, 'marketing');
    assert.deepEqual(w.namen('vibemind:bubble-row').map((e) => [e.detail.row.id, e.detail.row.category, e.detail.bubbleId]),
        [[IDEE_A, 'marketing', IDEE_A]]);
    for (const kaputt of [undefined, null, 7, {}, ['marketing']]) {
        w.canvas._loadBubbleRow();
        await w.fragen.at(-1).antwort(w.zeile(IDEE_A, kaputt));
        assert.equal(w.canvas.category, null, JSON.stringify(kaputt));
    }
});

test('die Einordnung folgt der naechsten Abfrage in beide Richtungen und meldet nur den Wechsel', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    for (const category of ['projekt', 'marketing', 'marketing', 'projekt']) {
        w.canvas._loadBubbleRow();
        await w.fragen.at(-1).antwort(w.zeile(IDEE_A, category));
        assert.equal(w.canvas.category, category);
    }
    assert.deepEqual(w.namen('vibemind:bubble-category').map((e) => e.detail.category), ['projekt', 'marketing', 'projekt']);
});

test('eine gescheiterte oder leere Abfrage laesst die bekannte Einordnung stehen', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    w.canvas._loadBubbleRow();
    await w.fragen[1].antwort([], true);
    w.canvas._loadBubbleRow();
    await w.fragen[2].antwort(w.zeile(IDEE_A, null), false);
    w.canvas._loadBubbleRow();
    await w.fragen[3].bruch();
    assert.equal(w.canvas.category, 'marketing');
});

test('andere Idee: die Einordnung ist sofort weg, eine spaete Antwort der alten aendert nichts', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    w.canvas._loadBubbleRow();              // die Abfrage alle 5 s, noch offen ...
    w.canvas.setBubble(IDEE_B);             // ... beim Wechsel
    assert.equal(w.canvas.category, null);
    assert.equal(w.namen('vibemind:bubble-category').at(-1).detail.category, null, 'die Leiste erfaehrt es sofort');
    const vorher = w.events.length;
    await w.fragen[1].antwort(w.zeile(IDEE_A, 'marketing'));
    assert.equal(w.canvas.category, null);
    assert.equal(w.events.length, vorher, 'kein Ereignis');
    await w.fragen[2].antwort(w.zeile(IDEE_B, 'marketing'));
    w.canvas._loadBubbleRow();
    w.canvas.leaveBubble();
    assert.equal(w.canvas.category, null, 'verlassen: ebenso sofort');
    await w.fragen[3].antwort(w.zeile(IDEE_B, 'marketing'));
    assert.equal(w.canvas.category, null);
});

test('geladen oder noch nicht: die Leinwand trennt "keine Einordnung" von "noch nicht bekannt"', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    assert.equal(w.canvas.categoryLoaded, false);
    await w.fragen[0].abgelehnt(500);
    assert.equal(w.canvas.categoryLoaded, false, 'gescheitert heisst nicht geladen');
    w.canvas.reloadBubbleRow();
    await w.fragen[1].antwort(w.zeile(IDEE_A, null));
    assert.deepEqual([w.canvas.category, w.canvas.categoryLoaded], [null, true]);
    w.canvas.reloadBubbleRow();
    await w.fragen[2].bruch();
    assert.equal(w.canvas.categoryLoaded, true, 'der bekannte Stand bleibt');
    w.canvas.setBubble(IDEE_B);
    assert.equal(w.canvas.categoryLoaded, false, 'andere Idee: wieder unbekannt');
    w.canvas.leaveBubble();
    w.canvas.reloadBubbleRow();
    assert.equal(w.fragen.length, 4, 'ohne offene Idee keine Abfrage');
});

test('das Ereignis der Zeile kommt, wenn der Stand schon als geladen gilt', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    const stand = [];
    w.window.dispatchEvent = (e) => { stand.push([e.type, w.canvas.categoryLoaded]); return true; };
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    assert.deepEqual(stand, [['vibemind:bubble-category', true], ['vibemind:bubble-row', true]]);
});

test('A, B, A: die Antwort aus dem ersten Besuch von A gilt nicht mehr, auch nicht nach Verlassen', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    w.canvas.setBubble(IDEE_B);
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    assert.equal(w.canvas.category, null);
    assert.deepEqual(w.events, []);
    w.canvas.leaveBubble();
    w.canvas.setBubble(IDEE_A);
    await w.fragen[2].antwort(w.zeile(IDEE_A, 'marketing'));
    assert.equal(w.canvas.category, null);
    await w.fragen[3].antwort(w.zeile(IDEE_A, 'projekt'));
    assert.equal(w.canvas.category, 'projekt', 'die Antwort dieses Besuchs gilt');
});

test('ueberholt eine neuere Abfrage die aeltere, bleibt es beim neueren Stand', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    w.canvas._loadBubbleRow();
    await w.fragen[1].antwort(w.zeile(IDEE_A, 'marketing'));
    await w.fragen[0].antwort(w.zeile(IDEE_A, null));
    assert.equal(w.canvas.category, 'marketing');
});

test('ohne die Spalte category: einmal ohne sie gefragt und gemerkt, Wurzel und Gruende kommen an', async () => {
    const w = einordnungWelt();
    w.canvas.loadNodes([PRO_CONTRA], []);
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].abgelehnt(400);
    assert.equal(w.fragen.length, 2);
    assert.match(w.fragen[1].url, /\/ideas\?id=eq\.0000000a&select=id,metadata$/);
    await w.fragen[1].antwort([{ id: IDEE_A, metadata: { wurzel: 'a1b2c3d4', bewertungen: [{ grund: 'x' }] } }]);
    assert.equal(w.canvas.category, null);
    assert.equal(w.boards[0].roots.at(-1), 'a1b2c3d4');
    assert.equal(w.namen('vibemind:bubble-row').at(-1).detail.row.metadata.bewertungen.length, 1);
    w.canvas._loadBubbleRow();
    w.canvas.setBubble(IDEE_B);
    assert.deepEqual(w.fragen.slice(2).map((f) => f.url.split('&')[1]), ['select=id,metadata', 'select=id,metadata'], 'gemerkt, auch fuer die naechste Idee');
});

test('die zweite Anfrage ohne category: spaet gilt sie so wenig wie die erste', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].abgelehnt(400);
    w.canvas.setBubble(IDEE_B);
    w.canvas.setBubble(IDEE_A);                                   // A, B, A, die zweite Anfrage des ersten Besuchs offen
    await w.fragen[1].antwort([{ id: IDEE_A, metadata: { wurzel: 'alt' } }]);
    assert.deepEqual(w.namen('vibemind:bubble-row'), []);

    const v = einordnungWelt();
    v.canvas.setBubble(IDEE_A);
    v.canvas._loadBubbleRow();
    await v.fragen[0].abgelehnt(400);
    await v.fragen[1].abgelehnt(400);
    await v.fragen[3].antwort([{ id: IDEE_A, metadata: { wurzel: 'neu' } }]);
    await v.fragen[2].antwort([{ id: IDEE_A, metadata: { wurzel: 'alt' } }]);
    assert.deepEqual(v.namen('vibemind:bubble-row').map((e) => e.detail.row.metadata.wurzel), ['neu'], 'die neuere Frage behaelt recht');

    const x = einordnungWelt();
    x.canvas.setBubble(IDEE_A);
    x.canvas.setBubble(IDEE_B);                                   // beide noch mit category gefragt
    x.canvas._loadBubbleRow();
    await x.fragen[1].abgelehnt(400);
    await x.fragen[3].antwort([{ id: IDEE_B, metadata: {} }]);    // jetzt gemerkt
    await x.fragen[2].abgelehnt(400);
    await x.fragen[4].antwort([{ id: IDEE_B, metadata: { wurzel: 'neu' } }]);
    assert.equal(x.namen('vibemind:bubble-row').at(-1).detail.row.metadata.wurzel, 'neu', 'auch eine Frage von vor dem Merken bekommt ihre zweite');

    const u = einordnungWelt();
    u.canvas.setBubble(IDEE_A);
    u.canvas.leaveBubble();
    await u.fragen[0].abgelehnt(400);
    assert.equal(u.fragen.length, 1, 'verlassen: keine zweite Anfrage mehr');
});

test('andere Fehler wie bisher: keine zweite Anfrage; scheitert auch die zweite, wird nichts gemerkt', async () => {
    const w = einordnungWelt();
    w.canvas.setBubble(IDEE_A);
    await w.fragen[0].antwort(w.zeile(IDEE_A, 'marketing'));
    for (const status of [401, 404, 500, 503]) {
        w.canvas._loadBubbleRow();
        const vorher = w.fragen.length;
        await w.fragen.at(-1).abgelehnt(status);
        assert.equal(w.fragen.length, vorher, String(status));
    }
    w.canvas._loadBubbleRow();
    await w.fragen.at(-1).abgelehnt(400);
    await w.fragen.at(-1).abgelehnt(400);
    w.canvas._loadBubbleRow();
    assert.match(w.fragen.at(-1).url, /select=id,category,metadata$/, 'die 400 kam nicht von der Spalte');
    assert.equal(w.canvas.category, 'marketing');
});

test('Quellen sind Links: nur http/https, Satzzeichen bleiben Text', () => {
    const md = cv.renderMarkdown([
        '## Quellen',
        '1. Beispiel, A. (2026). Titel. Abgerufen am 1.1.2026 von https://example.org/bericht?x=1&y=2.',
        '2. <https://example.com/seite_(2)>',
        '3. (siehe https://example.net/a__b__c), weiter',
        '4. javascript:alert(1) und file:///C:/geheim und [boese](javascript:alert(1))',
        '5. Quelle:https://example.org/z',
    ].join('\n'));
    const urls = [...md.html.matchAll(/data-url="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    assert.deepEqual(urls, [
        'https://example.org/bericht?x=1&y=2',
        'https://example.com/seite_(2)',
        'https://example.net/a__b__c',
        'https://example.org/z',
    ]);
    assert.match(md.html, /y=2<\/span>\./, 'der Punkt am Satzende gehoert nicht zur Adresse');
    assert.doesNotMatch(md.html, /<strong>/, 'Unterstriche in Adressen werden nicht fett');
    assert.doesNotMatch(md.html, /data-url="(javascript|file)/);
    assert.equal(cv.safeUrl('javascript:alert(1)'), null);
    assert.equal(cv.safeUrl('https://user:pw@example.org/'), null);
    assert.equal(cv.safeUrl('https://example.org/a b'), null);
    assert.equal(cv.safeUrl('http://example.org'), 'http://example.org/');
});

test('ein Klick auf einen Link oeffnet ihn im Browser des Systems, nie in der App', () => {
    const external = require('./external-link');
    const opened = [];
    const shell = { openExternal: async (url) => { opened.push(url); } };
    return Promise.all([
        external.openExternal(shell, 'https://example.org/x'),
        external.openExternal(shell, 'javascript:alert(1)'),
        external.openExternal(shell, 'file:///C:/Windows'),
        external.openExternal(shell, 42),
    ]).then((results) => {
        assert.deepEqual(results.map((r) => r.success), [true, false, false, false]);
        assert.deepEqual(opened, ['https://example.org/x']);
        const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
        assert.match(main, /ipcMain\.handle\('app:open-external', \(_event, url\) => require\('\.\/external-link'\)\.openExternal\(shell, url\)\)/);
        const preload = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
        assert.match(preload, /openExternal: \(url\) => ipcRenderer\.invoke\('app:open-external', url\)/);
    });
});

test('Wiki-Ueberschriften "== Titel ==" werden Ueberschriften', () => {
    assert.deepEqual(cv.headingOf('== Abschnitt 1 =='), { level: 1, text: 'Abschnitt 1' });
    assert.deepEqual(cv.headingOf('=== Teil ==='), { level: 2, text: 'Teil' });
    assert.equal(cv.headingOf('== offen'), null);
    assert.equal(cv.headingOf('a == b'), null);
    const md = cv.renderMarkdown('Vorab\n== Abschnitt 1 ==\nText\n=== Teil ===\nmehr');
    assert.match(md.html, /<h2 id="kv-h-0">Abschnitt 1<\/h2>/);
    assert.match(md.html, /<h3 id="kv-h-1">Teil<\/h3>/);
    assert.doesNotMatch(md.html, /==/);
    assert.equal(cv.plain('== Abschnitt 1 =='), 'Abschnitt 1', 'auf der kleinen Karte ohne Gleichheitszeichen');
});

test('eine leere Bubble zeigt das Raster mit "Noch keine Notizen", nicht die alte Werkzeugleiste', () => {
    const w = canvasWorld();
    let reinit = 0;
    w.canvas.init = () => { reinit += 1; };
    w.canvas.loadNodes([], []);
    assert.equal(w.boards.length, 1);
    assert.equal(w.boards[0].element.parentNode, w.canvas.container);
    assert.deepEqual(w.boards[0].updates, [[0, 0]]);
    assert.equal(w.polls(), 1, 'Karten, die Agenten in die leere Bubble schreiben, erscheinen');
    w.canvas.loadNodes([PRO_CONTRA], []);
    w.canvas.loadNodes(null);
    assert.deepEqual(w.boards[0].updates, [[0, 0], [1, 0], [0, 0]], 'dasselbe Raster, nur leer');
    assert.equal(reinit, 0, 'der alte DOM-Canvas mit seiner Werkzeugleiste wird nicht aufgebaut');
});

test('das Raster sagt in einer leeren Bubble "Noch keine Notizen"', () => {
    const made = [];
    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', hidden: false, dataset: {}, style: { setProperty() {} },
            append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        made.push(node);
        return node;
    };
    const doc = { createElement: fake, addEventListener() {}, removeEventListener() {}, defaultView: null };
    const board = cv.board(doc, {});
    board.mount({ appendChild() {}, append() {} });
    board.update([], []);
    const none = made.find((n) => n.className === 'kv-none');
    assert.equal(none.hidden, false);
    assert.match(none.textContent, /^Noch keine Notizen/);
    board.update([PRO_CONTRA], []);
    assert.equal(none.hidden, true);
});

test('Zoom der Karten: ohne gespeicherte Groesse die mittlere Stufe, Grenzen fuer die Leiste der Bubble', () => {
    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, style: { setProperty() {} },
            append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        return node;
    };
    const stored = {};
    const store = { getItem: (k) => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = v; } };
    const doc = { createElement: fake, addEventListener() {}, removeEventListener() {}, defaultView: { localStorage: store } };
    const board = cv.board(doc, {});
    board.update([PRO_CONTRA], []);
    assert.deepEqual(board.state, { count: 1, shown: 1, query: '', smaller: true, bigger: true }, 'nicht die kleinste Stufe');
    assert.equal(board.zoom(1), true);
    assert.equal(board.zoom(1), true);
    assert.equal(board.zoom(1), false, 'groesste Stufe');
    assert.equal(board.state.bigger, false);
    assert.equal(stored['vibemind.karten.groesse'], '4');
    board.setQuery('nichts davon');
    assert.equal(board.state.shown, 0);
    assert.equal(cv.board(doc, {}).state.bigger, false, 'die gespeicherte Groesse gilt beim naechsten Oeffnen');
});

test('kein technischer Hinweis ("loadNodes: 98 nodes, 82 edges") auf dem Bildschirm', () => {
    const source = fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8');
    assert.doesNotMatch(source, /cy-debug-banner/);
    assert.doesNotMatch(source, /loadNodes: \$\{/);
    const body = /_showBanner\(msg[^)]*\) \{([\s\S]*?)\n    \}/.exec(source)[1];
    assert.doesNotMatch(body, /document|createElement/, 'nur ins Protokoll');
});

test('Esc schliesst nur die Karte, die App verlaesst die Bubble dabei nicht', () => {
    const source = fs.readFileSync(path.join(__dirname, 'renderer', 'card-view.js'), 'utf8');
    assert.match(source, /doc\.addEventListener\('keydown', onKey, true\)/, 'vor dem Fenster (multiverse.js: Esc verlaesst die Bubble)');
    assert.match(source, /e\.stopImmediatePropagation\(\);\s*close\(\);/);
    assert.match(source, /search\.addEventListener\('keydown', \(e\) => \{[\s\S]*?e\.stopPropagation\(\);/, 'Tippen in der Suche wechselt keinen Space');
    const html = fs.readFileSync(path.join(__dirname, 'renderer', 'index.html'), 'utf8');
    assert.ok(html.indexOf('src="card-view.js"') > 0 && html.indexOf('src="card-view.js"') < html.indexOf('src="universe_canvas.js"'));
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles.css'), 'utf8');
    assert.match(css, /styles\/card-view\.css/);
    const chat = fs.readFileSync(path.join(__dirname, 'renderer', 'ideas-chat.js'), 'utf8');
    assert.match(chat, /'Chat einklappen'/);
    assert.match(chat, /canvas\.showCard\(id\)/);
});

test('Suche nach Titel ohne Gross/klein, Umlaute und Unterstriche', () => {
    assert.ok(cv.matches('Karte_1_App', 'karte 1 app'));
    assert.ok(cv.matches('Zahlungsübersicht', 'uebersicht'));
    assert.ok(cv.matches('irgendwas', '  '));
    assert.ok(!cv.matches('Karte 5', 'import'));
});

// Lauf 3 der Pruefung: Kanban "Noch ohne Inhalt", Wurzel unsichtbar, Verweise nur Text.
test('Kanban liest beide Formen und den Inhalt von vor dem Formatieren', () => {
    const spalten = { id: 'k1', title: 'Karte 1', content: 'Karte 1', metadata: {},
        content_json: { type: 'kanban', columns: [{ title: 'Offen', items: ['Logo'] }, { name: 'Fertig', cards: [{ text: 'Flyer' }] }] } };
    assert.deepEqual(cv.cardShort(spalten).zeilen, ['Offen (1): Logo', 'Fertig (1): Flyer']);
    const todo = { id: 'k2', title: 'Karte 2', content: 'Karte 2', metadata: {},
        content_json: { type: 'kanban', todo: [{ title: 'Logo' }], doing: [{ text: 'Flyer' }], done: [] } };
    assert.deepEqual(cv.cardShort(todo).zeilen, ['Offen (1): Logo', 'In Arbeit (1): Flyer']);
    assert.equal(cv.cardShort(todo).leer, false);

    // das Gehirn formatiert: content_json traegt nur den Titel, der Inhalt stand im content_json davor
    const formatiert = { id: 'k3', title: 'Karte 3', content: 'Karte 3', metadata: {},
        format_schema: { type: 'kanban' },
        content_json: { type: 'kanban', title: 'Karte 3', text: 'Karte 3' },
        previous_content_json: JSON.stringify({ type: 'action_list', items: [{ task: 'Angebot schicken', status: 'completed' }, { task: 'Anrufen' }] }) };
    const kurz = cv.cardShort(formatiert);
    assert.equal(kurz.leer, false, 'nicht "Noch ohne Inhalt"');
    assert.equal(kurz.art, 'Kanban');
    assert.deepEqual(kurz.zeilen, ['Aufgaben: Angebot schicken (erledigt)', 'Aufgaben: Anrufen']);
    assert.equal(cv.cardRead(formatiert).leer, false);

    // Text steht im content, das Format traegt einen leeren Text
    const leererText = { id: 'k4', title: 'Karte 4', content: 'Offen: Logo\nIn Arbeit: Flyer', metadata: {},
        content_json: { type: 'kanban', title: 'Karte 4', text: '' } };
    assert.equal(cv.cardShort(leererText).leer, false);
    assert.match(cv.cardRead(leererText).text, /Offen: Logo/);

    // wirklich leer bleibt leer
    const leer = { id: 'k5', title: 'Karte 5', content: 'Karte 5', metadata: {}, content_json: { type: 'kanban', title: 'Karte 5', text: 'Karte 5' } };
    assert.equal(cv.cardShort(leer).leer, true);
});

test('eine Zusammenfassung nennt ihre Karten als Spruenge, nie als Kennung', () => {
    const titles = new Map([['00000000-0000-4000-8000-00000000000a', 'Karte 1'], ['00000000-0000-4000-8000-00000000000b', 'Karte 2'], ['z1', 'Zusammenfassung A']]);
    const summary = { id: 'z1', title: 'Zusammenfassung A', node_type: 'dokument',
        content: '## Kern\n\nAus „Karte 1“ folgt der Plan, „Karte 9“ gibt es nicht.',
        metadata: { art: 'zusammenfassung', quellen: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', 'weg', '00000000-0000-4000-8000-00000000000a'] } };
    const view = cv.cardRead(summary, [], titles);
    assert.deepEqual(view.quellen, [{ id: '00000000-0000-4000-8000-00000000000a', titel: 'Karte 1' }, { id: '00000000-0000-4000-8000-00000000000b', titel: 'Karte 2' }],
        'bekannte Karten, jede einmal, eine geloeschte faellt weg');
    const html = cv.linkMentions(cv.renderMarkdown(view.text).html, titles, 'z1');
    assert.match(html, /„<span class="kv-jump" role="link" tabindex="0" data-card-id="00000000-0000-4000-8000-00000000000a" title="Karte öffnen">Karte 1<\/span>“/);
    assert.match(html, /„Karte 9“/, 'ein unbekannter Titel bleibt Text');
    assert.equal(cv.linkMentions('<p>„Zusammenfassung A“</p>', titles, 'z1'), '<p>„Zusammenfassung A“</p>', 'nie ein Sprung auf sich selbst');
    assert.equal(cv.linkMentions('<p>„<b>x</b>“</p>', titles, 'z1'), '<p>„<b>x</b>“</p>');
    const source = fs.readFileSync(path.join(__dirname, 'renderer', 'card-view.js'), 'utf8');
    assert.match(source, /closest\('\.kv-jump\[data-card-id\]'\)/, 'der Klick oeffnet die Karte im selben Leser');
});

test('die gesetzte Wurzel traegt an ihrer Karte das Zeichen "Wurzel"', () => {
    const made = [];
    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, style: { setProperty() {} },
            append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        made.push(node);
        return node;
    };
    const doc = { createElement: fake, addEventListener() {}, removeEventListener() {}, defaultView: null };
    const board = cv.board(doc, {});
    const a = { id: '00000000-0000-4000-8000-00000000000a', title: 'Karte 1', content: 'Text eins', metadata: {} };
    const b = { id: '00000000-0000-4000-8000-00000000000b', title: 'Karte 2', content: 'Text zwei', metadata: {} };
    board.update([a, b], []);
    const marks = () => made.filter((n) => n.className === 'kv-wurzel');
    assert.equal(marks().length, 0);
    assert.equal(board.setRoot('00000000-0000-4000-8000-00000000000b'), true);
    const grid = made.find((n) => n.className === 'kv-grid');
    const marked = grid.children.filter((card) => card.children.some((part) => part.className === 'kv-top'
        && part.children.some((c) => c.className === 'kv-wurzel' && c.textContent === 'Wurzel')));
    assert.deepEqual(marked.map((card) => card.dataset.cardId), ['00000000-0000-4000-8000-00000000000b']);
    assert.equal(board.setRoot('00000000-0000-4000-8000-00000000000b'), false, 'gleich: kein neues Zeichnen');
    board.setRoot(null);
    assert.equal(board.rootId, null);

    const canvas = fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8');
    assert.match(canvas, /row\.metadata\.wurzel/, 'aus der Zeile der Bubble (bubble_wurzel)');
    assert.match(canvas, /this\._board\.setRoot\(this\._wurzel\)/);
    assert.match(canvas, /this\._board\.setRoot\(null\)/, 'eine andere Bubble: die alte Wurzel gilt nicht');
});

test('eine Dokument-Karte heisst nach ihrer Art und sagt, aus wie vielen Karten sie ist', () => {
    const doc = { id: 'z2', title: 'Zusammenfassung B', node_type: 'dokument', content: 'Kurz gesagt: alles gut.',
        metadata: { art: 'zusammenfassung', quellen: ['a', 'b', 'c'] } };
    assert.equal(cv.cardShort(doc).art, 'Zusammenfassung');
    assert.equal(cv.cardShort(doc).quelle, 'aus 3 Karten');
    assert.equal(cv.cardShort({ ...doc, metadata: { art: 'white_paper', quellen: ['a'] } }).art, 'White Paper');
    assert.equal(cv.cardShort({ ...doc, metadata: { art: 'zusammenfassung' } }).quelle, null);
});

// Seit eine Bubble ein White Paper je Wurzel haben kann: "White Paper 2 von 3: <Titel der Wurzel>".
test('White Paper je Wurzel: Marke "2 von 3", Titel ohne Praefix, die Wurzel steht in den Quellen vorn', () => {
    const papier = { id: 'karte-9', title: 'White Paper 2 von 3: Bühnenplan', node_type: 'dokument',
        content: '## Kern\n\nDer Bühnenplan trägt das Stadtfest.',
        metadata: { art: 'white_paper', quellen: ['karte-2', 'karte-3', 'karte-4'] } };
    const kurz = cv.cardShort(papier);
    assert.equal(kurz.titel, 'Bühnenplan', 'die Art steht an der Karte, der Titel sagt die Wurzel');
    assert.equal(kurz.art, 'White Paper');
    assert.equal(kurz.nummer, '2 von 3');
    assert.equal(kurz.quelle, 'aus 3 Karten');

    // ein einzelnes White Paper, eine andere Art mit demselben Titel, eine unmoegliche Zahl: wie bisher
    const einzeln = cv.cardShort({ ...papier, title: 'White Paper: Stadtfest' });
    assert.equal(einzeln.titel, 'White Paper: Stadtfest');
    assert.equal('nummer' in einzeln, false);
    const notiz = cv.cardShort({ id: 'karte-8', title: 'White Paper 2 von 3: Bühnenplan', content: 'Nur eine Notiz', metadata: {} });
    assert.equal(notiz.titel, 'White Paper 2 von 3: Bühnenplan', 'ohne die Art ginge "White Paper" verloren');
    assert.equal('nummer' in notiz, false);
    assert.equal('nummer' in cv.cardShort({ ...papier, title: 'White Paper 4 von 3: Bühnenplan' }), false);
    assert.equal(cv.cardTitle(papier), 'White Paper 2 von 3: Bühnenplan', 'Suche, Reihenfolge und Spruenge sehen den ganzen Titel');

    const titles = new Map([['karte-2', 'Bühnenplan'], ['karte-3', 'Zeltlager'], ['karte-4', 'Stadtfest'], ['karte-9', cv.cardTitle(papier)]]);
    const gelesen = cv.cardRead(papier, [], titles);
    assert.equal(gelesen.titel, 'Bühnenplan');
    assert.equal(gelesen.nummer, '2 von 3');
    assert.deepEqual(gelesen.quellen, [{ id: 'karte-2', titel: 'Bühnenplan', wurzel: true },
        { id: 'karte-3', titel: 'Zeltlager' }, { id: 'karte-4', titel: 'Stadtfest' }]);
    for (const text of lesbareTexte(gelesen)) assert.doesNotMatch(text, FELDNAMEN, text);
    // die Wurzel ist keine bekannte Karte (mehr): keine andere wird zur Wurzel
    assert.deepEqual(cv.cardRead({ ...papier, metadata: { art: 'white_paper', quellen: ['weg', 'karte-3'] } }, [], titles).quellen,
        [{ id: 'karte-3', titel: 'Zeltlager' }]);
    // eine Zusammenfassung hat keine Wurzel: ihre erste Quelle ist eine Karte wie jede andere
    const zusammen = { id: 'karte-7', title: 'Zusammenfassung Stadtfest', node_type: 'dokument', content: 'Kurz gesagt: alles gut.',
        metadata: { art: 'zusammenfassung', quellen: ['karte-2', 'karte-3'] } };
    assert.deepEqual(cv.cardRead(zusammen, [], titles).quellen, [{ id: 'karte-2', titel: 'Bühnenplan' }, { id: 'karte-3', titel: 'Zeltlager' }]);
    assert.equal('nummer' in cv.cardRead(zusammen, [], titles), false);

    // im Raster und in der Leseansicht
    const made = [];
    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', title: '', hidden: false, disabled: false, dataset: {},
            style: { setProperty() {} }, classList: { add() {} },
            append(...c) { node.children.push(...c); }, prepend(...c) { node.children.unshift(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        made.push(node);
        return node;
    };
    const doc = { createElement: fake, addEventListener() {}, removeEventListener() {}, defaultView: null };
    const board = cv.board(doc, {});
    const karte = (id, title) => ({ id, title, content: 'Text zu ' + title, metadata: {} });
    board.update([papier, karte('karte-2', 'Bühnenplan'), karte('karte-3', 'Zeltlager'), karte('karte-4', 'Stadtfest')], []);
    const grid = made.find((n) => n.className === 'kv-grid');
    const card = grid.children.find((c) => c.dataset.cardId === 'karte-9');
    const top = card.children.find((c) => c.className === 'kv-top');
    assert.deepEqual(top.children.map((c) => [c.className, c.textContent]), [['kv-art', 'White Paper'], ['kv-nummer', '2 von 3']]);
    assert.equal(card.children.find((c) => c.className === 'kv-title').textContent, 'Bühnenplan');
    const andere = grid.children.filter((c) => c.dataset.cardId !== 'karte-9');
    assert.equal(made.filter((n) => n.className === 'kv-nummer').length, 1, 'nur das White Paper traegt die Marke');
    assert.ok(andere.every((c) => c.children.find((p) => p.className === 'kv-top').children.length === 1));
    board.setQuery('white paper 2');
    assert.equal(board.state.shown, 1, 'die Suche findet es weiter nach seinem ganzen Titel');
    board.setQuery('');

    assert.equal(board.open('karte-9'), true);
    const reader = made.find((n) => n.className === 'kv-reader');
    const panel = reader.children[0];
    const head = panel.children.find((c) => c.className === 'kv-read-head');
    const titleBox = head.children.find((c) => c.className === 'kv-read-titles');
    assert.equal(titleBox.children.find((c) => c.className === 'kv-read-meta').textContent, 'White Paper · aus 3 Karten');
    assert.equal(titleBox.children.find((c) => c.className === 'kv-read-title').textContent, 'Bühnenplan');
    assert.equal(head.children.find((c) => c.className === 'kv-nummer').textContent, '2 von 3');
    const quellen = made.find((n) => n.className === 'kv-section kv-links kv-quellen');
    assert.equal(quellen.children[0].textContent, 'Geschrieben aus diesen Karten (3)');
    const knoepfe = quellen.children[1].children;
    assert.equal(knoepfe[0].className, 'kv-link-btn kv-quelle-wurzel');
    assert.deepEqual(knoepfe[0].children.map((c) => c.textContent), ['Wurzel', 'Bühnenplan']);
    assert.deepEqual(knoepfe.slice(1).map((b) => [b.className, b.textContent]), [['kv-link-btn', 'Zeltlager'], ['kv-link-btn', 'Stadtfest']]);

    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'card-view.css'), 'utf8');
    assert.match(css, /\.kv-nummer \{[^}]*margin-right: auto;/);
});

// Gruppieren nach Thema legt Ueberschrift-Karten an (metadata.gruppen_kopf), je eine ueber ihrer Spalte.
test('Gruppieren: die Ueberschrift-Karte steht als Kopf ueber den Karten ihrer Spalte, nicht als Karte', () => {
    const karte = (id, title, x, y, kopf = false) => ({ id, title, content: kopf ? '' : 'Text ' + title, node_type: 'note',
        position: { x, y }, metadata: kopf ? { gruppen_kopf: true } : {} });
    const knoten = [
        karte('00000000-0000-4000-8000-0000000000b1', 'Technik', 0, 0, true),
        karte('00000000-0000-4000-8000-0000000000b2', 'Geld', 240, 0, true),
        karte('00000000-0000-4000-8000-000000000a02', 'Karte 2', 0, 280),
        karte('00000000-0000-4000-8000-000000000a01', 'Karte 1', 0, 140),
        karte('00000000-0000-4000-8000-000000000a03', 'Karte 3', 240, 140),
        karte('00000000-0000-4000-8000-000000000a04', 'Karte 4', 900, 900),
    ];
    const gruppen = cv.grouped(knoten.map(cv.rowOf));
    assert.deepEqual(gruppen.map((g) => [g.head ? g.head.title : null, g.cards.map((c) => c.title)]),
        [['Technik', ['Karte 1', 'Karte 2']], ['Geld', ['Karte 3']], [null, ['Karte 4']]]);
    assert.deepEqual(cv.grouped([karte('00000000-0000-4000-8000-000000000a05', 'Karte 5', 0, 0)].map(cv.rowOf)).length, 1, 'ohne Ueberschriften wie bisher');

    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', hidden: false, dataset: {}, style: { setProperty() {} },
            append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        return node;
    };
    const madeBy = (cls) => (n) => n.className === cls;
    const made = [];
    const doc = { createElement: (t) => { const n = fake(t); made.push(n); return n; }, addEventListener() {}, removeEventListener() {}, defaultView: null };
    const board = cv.board(doc, {});
    board.update(knoten, []);
    const grid = made.find(madeBy('kv-grid'));
    const reihe = grid.children.map((n) => n.className === 'kv-gruppe' ? '# ' + n.children[0].textContent
        : n.className.startsWith('kv-gruppe') ? '# ' + n.textContent : n.children[1].textContent);
    assert.deepEqual(reihe, ['# Technik', 'Karte 1', 'Karte 2', '# Geld', 'Karte 3', '# Ohne Gruppe', 'Karte 4']);
    assert.equal(board.state.count, 6, 'rows of the board; the line counts only cards');
    const zahl = made.find((n) => /^\d+ Karten$/.test(n.textContent) && n.className !== 'kv-gruppe-zahl');
    assert.equal(zahl.textContent, '4 Karten', 'Ueberschriften zaehlen nicht als Karten');
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'card-view.css'), 'utf8');
    assert.match(css, /\.kv-gruppe \{\s*grid-column: 1 \/ -1;/);
    const canvas = fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8');
    assert.match(canvas, /if \(data\.metadata && data\.metadata\.gruppen_kopf === true\) el\.classList\.add\('canvas-node--kopf'\);/);
});

// Lauf 10: "6 Karten in 6 Spalten" (Offen, In Arbeit, Fertig, Offen, In Arbeit, Erledigt), columns in
// card width with the text upright. The form is the one of the window log (entered_bubble): the Ideas
// server sends columns (with a colour) AND todo/doing/done for one board. Titles invented.
test('Kanban in der Form des Gehirns: nur die Spalten, auf der Karte kurz, in der Leseansicht lesbar breit', () => {
    const KANBAN = { id: 'k6', title: 'Karte 6', content: 'Karte 6', metadata: { width: 200, height: 100 },
        format_schema: { type: 'kanban' }, format_type: 'kanban',
        content_json: { type: 'kanban', title: 'Karte 6',
            todo: [{ title: 'Punkt 1' }], doing: [{ title: 'Punkt 2' }], done: [{ title: 'Punkt 3' }],
            columns: [{ name: 'Offen', cards: [{ id: 'k3', title: 'Punkt 1' }, { id: 'k4', title: 'Punkt 4' }], color: '#6c757d' },
                { name: 'In Arbeit', cards: [{ id: 'k1', title: 'Punkt 2' }], color: '#0d6efd' },
                { name: 'Fertig', cards: [{ id: 'k2', title: 'Punkt 3' }], color: '#198754' }] } };
    const kurz = cv.cardShort(KANBAN);
    assert.equal(kurz.umfang, '4 Karten in 3 Spalten', 'columns only, todo/doing/done not a second time');
    assert.deepEqual(kurz.zeilen, ['Offen (2): Punkt 1', 'In Arbeit (1): Punkt 2', 'Fertig (1): Punkt 3'], 'one line per column');
    assert.equal(kurz.spalten, undefined, 'no columns side by side in card width');
    const read = cv.cardRead(KANBAN);
    assert.deepEqual(read.abschnitte.map((a) => a.ueberschrift), ['Offen', 'In Arbeit', 'Fertig'], 'the reading view: each column once');

    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, 'renderer', 'styles', 'card-view.css'), 'utf8');
    assert.match(css, /\.kv-read-content\.kv-kanban \{[^}]*grid-auto-columns: minmax\(180px, 1fr\);[^}]*overflow-x: auto;/);
    assert.doesNotMatch(css, /\.kv-spalten/);
    assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, 'renderer', 'card-view.js'), 'utf8'),
        /if \(cardFormat\(row\) === 'kanban'\) content\.classList\.add\('kv-kanban'\);/);
});

// Lauf 13: a board made from one note; its card reads "<title of the note> – <text>" (window log,
// node_updated). On the small card the title stands above already: the line drops it. Titles invented.
test('Kanban aus einer Notiz: die Zeile traegt den Titel der Karte nicht noch einmal', () => {
    const NOTE = { id: 'k7', title: 'Karte 7', content: 'Karte 7 – ein Satz zur Karte', metadata: { width: 200, height: 100 },
        format_schema: { type: 'kanban' }, format_type: 'kanban',
        content_json: { type: 'kanban', title: 'Karte 7', text: 'Karte 7 – ein Satz zur Karte',
            todo: [{ title: 'Karte 7 – ein Satz zur Karte' }], doing: [], done: [],
            columns: [{ name: 'Offen', cards: [{ id: 'k1', title: 'Karte 7 – ein Satz zur Karte' }], color: '#6c757d' },
                { name: 'In Arbeit', cards: [], color: '#0d6efd' }, { name: 'Erledigt', cards: [], color: '#198754' }] } };
    const kurz = cv.cardShort(NOTE);
    assert.deepEqual(kurz.zeilen, ['Offen (1): ein Satz zur Karte']);
    assert.equal(kurz.umfang, '1 Karte in 3 Spalten');
    const read = cv.cardRead(NOTE);
    assert.ok(!JSON.stringify(read.abschnitte).includes('Karte 7 –'), 'the reading view drops it too');
    // a card that only starts like the title stays whole
    const other = { ...NOTE, content_json: { ...NOTE.content_json, columns: [{ name: 'Offen', cards: [{ title: 'Karte 70 bleibt' }] }] } };
    assert.deepEqual(cv.cardShort(other).zeilen, ['Offen (1): Karte 70 bleibt']);
});

// Lauf 15: "Offen (1): Offen: <text>". The note said "Offen: <text>"; its board put that card into the
// column "Offen" (window log, node_updated: "<title> – Offen: <text>"). The status word once. Titles invented.
test('Kanban: beginnt der Kartentext mit dem Namen seiner Spalte und Doppelpunkt, steht das Wort nur einmal', () => {
    const NOTE = { id: 'k8', title: 'Karte 8', content: 'Karte 8 – Offen: Teile bestellen', metadata: { width: 200, height: 100 },
        format_schema: { type: 'kanban' }, format_type: 'kanban',
        content_json: { type: 'kanban', title: 'Karte 8', text: 'Karte 8 – Offen: Teile bestellen',
            todo: [{ title: 'Karte 8 – Offen: Teile bestellen' }], doing: [], done: [],
            columns: [{ name: 'Offen', cards: [{ id: 'k3', title: 'Karte 8 – Offen: Teile bestellen' }], color: '#6c757d' },
                { name: 'In Arbeit', cards: [{ id: 'k4', title: 'Offen: noch zu klaeren' }], color: '#0d6efd' },
                { name: 'Erledigt', cards: [{ id: 'k5', title: 'Offenheit zeigen' }], color: '#198754' }] } };
    const kurz = cv.cardShort(NOTE);
    assert.deepEqual(kurz.zeilen, ['Offen (1): Teile bestellen', 'In Arbeit (1): Offen: noch zu klaeren', 'Erledigt (1): Offenheit zeigen'],
        'only the name of its own column goes; another word or a longer word stays');
    const read = cv.cardRead(NOTE);
    assert.ok(!JSON.stringify(read.abschnitte).includes('Offen: Teile'), 'the reading view drops it too');
});


// Stufe 2 (operator, 29.11.2026): the open to-dos of the evaluation as drawn cards next to the cards they
// name; off by default, a switch in the bar, never cards of the bubble. Invented cards and to-dos.
test('gezeichnete To-dos: aus als Vorgabe, Schalter, nach ihrer letzten Karte, Marke an der Karte, erledigt nur per Klick', () => {
    const made = [];
    const store = new Map();
    const fake = (tag) => {
        const node = { tag, children: [], className: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, style: { setProperty() {} },
            attrs: {}, listeners: {},
            append(...c) { node.children.push(...c); }, replaceChildren(...c) { node.children = c; },
            setAttribute(k, v) { node.attrs[k] = v; }, addEventListener(type, fn) { (node.listeners[type] = node.listeners[type] || []).push(fn); },
            fire(type, event = {}) { for (const fn of node.listeners[type] || []) fn({ stopPropagation() {}, preventDefault() {}, ...event }); },
            remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        made.push(node);
        return node;
    };
    const doc = { createElement: fake, addEventListener() {}, removeEventListener() {},
        defaultView: { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) } } };
    const board = cv.board(doc, {});
    const id = (n) => `karte-${n}`;
    board.update([1, 2, 3].map((n) => ({ id: id(n), title: `Karte ${n}`, content: `Text ${n}`, metadata: {} })), []);
    const grid = made.find((n) => n.className === 'kv-grid');
    const schalter = made.find((n) => n.className === 'kv-btn kv-wide kv-todo-schalter');
    assert.equal(schalter.hidden, true, 'ohne To-dos kein Schalter');

    const calls = [];
    const todos = [
        { nr: 2, nrs: [2, 5], teile: [{ nr: 2, sicht: 'Coding', sichtKey: 'coding', punkte: 4 }, { nr: 5, sicht: 'Research', sichtKey: 'research', punkte: 2 }],
          gewinn: 6, sicht: 'Coding', sichtKey: 'coding', titel: 'Schnittstelle beschreiben', fehlt: 'Das Format fehlt.', satz: 'To-do 2 erledigt',
          karten: [{ id: id(1), title: 'Karte 1' }, { id: id(2), title: 'Karte 2' }] },
        { nr: 4, nrs: [4], teile: [{ nr: 4, sicht: 'Ideen', sichtKey: 'ideas', punkte: 1 }], gewinn: 1, sicht: 'Ideen', sichtKey: 'ideas',
          titel: 'Ohne Karte', fehlt: '', satz: 'To-do 4 erledigt', karten: [] },
    ];
    assert.equal(board.setTodos(todos, { onTodo: (nr) => calls.push(nr) }), true);
    assert.equal(board.setTodos(todos, { onTodo: (nr) => calls.push(nr) }), false, 'gleich: kein neues Zeichnen');
    assert.equal(schalter.hidden, false);
    assert.equal(schalter.textContent, 'To-dos zeigen (2)');
    assert.equal(board.todosAn, false, 'Vorgabe: ausgeblendet');
    assert.equal(grid.children.filter((n) => n.dataset.todoNr).length, 0);

    schalter.fire('click');
    assert.equal(store.get('vibemind.karten.todos'), '1', 'der Schalter wird gemerkt');
    assert.equal(schalter.attrs['aria-pressed'], 'true');
    const reihe = () => grid.children.map((n) => n.dataset.todoNr ? `To-do ${n.dataset.todoNr}` : n.dataset.cardId.slice(-1));
    assert.deepEqual(reihe(), ['1', '2', 'To-do 2', '3', 'To-do 4'], 'nach der letzten seiner Karten; ohne Karte am Ende');
    const box = grid.children[2];
    assert.equal(box.className, 'kv-todo kv-todo-coding');
    assert.ok(JSON.stringify(box.children).includes('To-do 2 + 5') && JSON.stringify(box.children).includes('+6'));
    const karte1 = grid.children[0];
    assert.ok(karte1.className.includes('kv-hat-todo'));
    assert.equal(karte1.dataset.todos, '2');
    assert.equal(made.filter((n) => n.className === 'kv-todo-marke' && n.textContent === 'To-do 2').length >= 2, true, 'die Marke an beiden Karten');

    box.fire('click');   // aufklappen
    const offen = grid.children.find((n) => n.dataset.todoNr === '2');
    assert.ok(offen.className.includes('kv-todo-offen'));
    const flat = (n) => [n, ...n.children.flatMap(flat)];
    const erledigt = flat(offen).find((n) => n.className === 'kv-btn kv-todo-erledigt');
    assert.equal(erledigt.dataset.satz, 'To-do 2 erledigt');
    erledigt.fire('click', { detail: 0 });
    assert.deepEqual(calls, [], 'Enter auf dem Knopf schickt nichts');
    erledigt.fire('click', { detail: 1 });
    assert.deepEqual(calls, [2]);

    board.setTodos(todos, { gesperrt: 'Während die Bewertung läuft', onTodo: (nr) => calls.push(nr) });
    const gesperrt = flat(grid.children.find((n) => n.dataset.todoNr === '2')).find((n) => n.className === 'kv-btn kv-todo-erledigt');
    assert.equal(gesperrt.disabled, true);
    assert.equal(gesperrt.title, 'Während die Bewertung läuft');

    board.setTodos([], {});
    assert.equal(schalter.hidden, true);
    assert.deepEqual(reihe(), ['1', '2', '3'], 'keine To-dos: nur die Karten');
    assert.equal(board.count, 3, 'die To-dos sind nie Karten der Bubble');

    const canvas = fs.readFileSync(path.join(__dirname, 'renderer', 'universe_canvas.js'), 'utf8');
    assert.match(canvas, /setTodos\(list, opts = \{\}\) \{/);
    assert.match(canvas, /if \(this\._todos\) this\._board\.setTodos\(this\._todos\.list, this\._todos\.opts\);/);
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'card-view.css'), 'utf8');
    assert.match(css, /\.kv-todo \{[^}]*border: 1\.5px dashed/);
    assert.match(css, /\.kv-todo-linien \{[^}]*pointer-events: none;/);
});
// Verweis-Karten (idea_prototyp, idea_verweis): das Ergebnis liegt in einem anderen Dienst; die Karte zeigt
// Stand, Fassung, Zeit und „Öffnen“. Beispiele erfunden (Stadtfest).
// 23.12. 16:05 in der Ortszeit des Rechners, auf dem der Test laeuft; gespeichert wird UTC.
const STAND_AM = new Date(2026, 11, 23, 16, 5).toISOString();
const verweisKarte = (metadata, mehr = {}) => ({ id: 'v1', title: 'Buchungsseite Stadtfest', node_type: 'dokument',
    content: 'Klickbarer Entwurf dieser Idee.', metadata, ...mehr });
const PROTOTYP = verweisKarte({ art: 'prototyp', auftrag: 'stadtfest0000001', stand: 'fertig', fassung: 2, stand_am: STAND_AM });
const KONZEPT = verweisKarte({ art: 'konzept', dienst: 'rowboat', kennung: 'knowledge/Konzepte/Stadtfest.html', stand: 'laeuft', stand_am: STAND_AM },
    { id: 'v2', title: 'Konzept Stadtfest', content: 'HTML-Konzept in Rowboat zu dieser Idee.' });
const VIDEO = verweisKarte({ art: 'video', dienst: 'werkbank', kennung: '0a1b2c3d', stand: 'wartet', stand_am: null },
    { id: 'v3', title: 'Video Stadtfest', content: 'Video-Auftrag der Werkbank zu dieser Idee.' });
const NICHT_ZU_OEFFNEN = 'Dieses Ergebnis lässt sich nicht öffnen.';

test('Verweis: Dienst, Kennung, Stand, Fassung und Ortszeit aus den Kartendaten', () => {
    assert.deepEqual(cv.verweisOf(PROTOTYP), { dienst: 'entwurf', kennung: 'stadtfest0000001', stand: 'fertig', standText: 'fertig', fassung: 2, am: '23.12. 16:05' });
    assert.deepEqual(cv.verweisOf(KONZEPT), { dienst: 'rowboat', kennung: 'knowledge/Konzepte/Stadtfest.html', stand: 'laeuft', standText: 'läuft', fassung: null, am: '23.12. 16:05' });
    assert.deepEqual(cv.verweisOf(VIDEO), { dienst: 'werkbank', kennung: '0a1b2c3d', stand: 'wartet', standText: 'wartet', fassung: null, am: null });
    for (const karte of [PROTOTYP, KONZEPT, VIDEO]) {
        assert.deepEqual(cv.cardShort(karte).verweis, cv.verweisOf(karte));
        assert.deepEqual(cv.cardRead(karte, [], new Map()).verweis, cv.verweisOf(karte));
    }
    for (const andere of [NOTIZ, { ...PROTOTYP, node_type: 'note' }, verweisKarte({ art: 'white_paper' }), verweisKarte({}), null, 'x']) {
        assert.equal(cv.verweisOf(andere), null);
    }
    assert.equal('verweis' in cv.cardShort(NOTIZ), false);
    assert.equal('verweis' in cv.cardRead(NOTIZ, [], new Map()), false);
});

test('Verweis: jedes Wort fuer den Stand, ein fremdes heisst unbekannt', () => {
    const lies = (stand) => { const v = cv.verweisOf(verweisKarte({ art: 'prototyp', auftrag: 'a', stand })); return [v.stand, v.standText]; };
    for (const [wort, stand, text] of [['laeuft', 'laeuft', 'läuft'], ['baut', 'laeuft', 'läuft'], ['wartet', 'wartet', 'wartet'],
        ['fertig', 'fertig', 'fertig'], ['abgebrochen', 'abgebrochen', 'abgebrochen'], ['fehler', 'fehler', 'Fehler'], ['unbekannt', 'unbekannt', 'unbekannt']]) {
        assert.deepEqual(lies(wort), [stand, text], wort);
    }
    for (const wort of [undefined, null, 7, '', 'constructor', '__proto__', 'x kv-wert', {}, ['fertig']]) assert.deepEqual(lies(wort), ['unbekannt', 'unbekannt'], String(wort));
});

test('Dokument-Karten: Namen der Arten; unbekannt heisst „Dokument“, ohne Art „White Paper“', () => {
    const art = (metadata, mehr) => cv.cardShort(verweisKarte(metadata, mehr)).art;
    assert.equal(art({ art: 'prototyp' }), 'Prototyp');
    assert.equal(art({ art: 'konzept' }), 'Konzept');
    assert.equal(art({ art: 'video' }), 'Video');
    for (const fremd of ['folien', 'kanban', 'constructor', 7, '']) assert.equal(art({ art: fremd }), 'Dokument', String(fremd));
    for (const ohne of [{}, null, { art: null }]) assert.equal(art(ohne), 'White Paper');
    assert.equal(art({ art: 'prototyp' }, { content_json: { type: 'kanban', title: 'x' } }), 'Prototyp', 'ein Format macht aus dem Ergebnis nichts anderes');
    assert.equal(cv.cardRead(verweisKarte({ art: 'folien' }), [], new Map()).art, 'Dokument');
    assert.equal(cv.cardShort({ ...NOTIZ, metadata: { art: 'folien' } }).art, 'Notiz', 'nur Dokument-Karten');
});

test('Verweis: kaputte Kartendaten ergeben eine Karte ohne Kennung, Fassung oder Zeit', () => {
    const v = cv.verweisOf(verweisKarte({ art: 'konzept', dienst: 'rowboat', kennung: { pfad: 'x' }, stand: 7, stand_am: 'gestern', fassung: '2' }));
    assert.deepEqual(v, { dienst: 'rowboat', kennung: null, stand: 'unbekannt', standText: 'unbekannt', fassung: null, am: null });
    for (const am of [7, '7', '', {}, true, '2026-12-23', '2026-13-45T99:99:00Z']) assert.equal(cv.verweisOf(verweisKarte({ art: 'video', stand_am: am })).am, null, String(am));
    for (const fassung of [0, -1, 1.5, NaN, Infinity, true, [2]]) assert.equal(cv.verweisOf(verweisKarte({ art: 'prototyp', fassung })).fassung, null, String(fassung));
    for (const kennung of [undefined, null, '', '  ', 7]) assert.equal(cv.verweisOf(verweisKarte({ art: 'video', dienst: 'werkbank', kennung })).kennung, null, String(kennung));
    for (const dienst of ['werkbank', 'entwurf', undefined, 7]) {
        assert.equal(cv.verweisOf(verweisKarte({ art: 'konzept', dienst, kennung: 'knowledge/a.html' })).kennung, null, `konzept gehoert nicht zu ${dienst}`);
    }
});

test('Verweis: nie „Noch ohne Inhalt“, auch wenn der Text nur den Titel wiederholt', () => {
    const karte = verweisKarte({ art: 'video' }, { content: 'Buchungsseite Stadtfest' });
    assert.equal(cv.cardShort(karte).leer, false);
    assert.equal(cv.cardRead(karte, [], new Map()).leer, false);
});

/** Ein Raster mit Attrappen: Ereignisse steigen auf wie im Browser, bis eines sie anhaelt. */
function verweisBrett(options) {
    const make = (tag) => {
        const node = { tag, children: [], parent: null, className: '', textContent: '', value: '', title: '', hidden: false, disabled: false,
            dataset: {}, style: { setProperty() {} }, classList: { add() {} }, attrs: {}, listeners: {},
            append(...c) { for (const x of c) { x.parent = node; node.children.push(x); } },
            replaceChildren(...c) { node.children = []; node.append(...c); },
            setAttribute(k, v) { node.attrs[k] = v; },
            addEventListener(type, fn) { (node.listeners[type] = node.listeners[type] || []).push(fn); },
            fire(type, init = {}) {
                let halt = false;
                const event = { type, target: node, prevented: false, stopPropagation() { halt = true; }, preventDefault() { event.prevented = true; }, ...init };
                for (let at = node; at && !halt; at = at.parent) for (const fn of at.listeners[type] || []) fn(event);
                return event;
            },
            remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [] };
        return node;
    };
    const board = cv.board({ createElement: make, addEventListener() {}, removeEventListener() {}, defaultView: options.fenster || null }, options);
    const flat = (n) => [n, ...n.children.flatMap(flat)];
    const teil = (wurzel, cls) => flat(wurzel).find((n) => n.className.split(' ').includes(cls)) || null;
    const karte = (id) => flat(board.element).find((n) => n.tag === 'article' && n.dataset.cardId === id);
    const kopf = () => teil(board.element, 'kv-read-head');
    return { board, teil, karte, kopf, knopf: (id) => teil(karte(id), 'kv-oeffnen'), satz: (id) => teil(karte(id), 'kv-oeffnen-satz') };
}
/** Antworten von Hand: jeder Aufruf wartet, bis der Test ihn beantwortet. */
function vonHand() {
    const rufe = [];
    const onOeffnen = (dienst, kennung) => new Promise((antworte, wirf) => rufe.push({ dienst, kennung, antworte, wirf }));
    return { rufe, onOeffnen };
}
const ruhe = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const gesperrt = (knopf) => knopf.attrs['aria-disabled'] === 'true';

test('Verweis auf der Karte: Stand oben rechts, Fassung und Zeit, Knopf', () => {
    const b = verweisBrett({});
    const zeile = (metadata) => {
        b.board.update([verweisKarte({ art: 'prototyp', auftrag: 'a', ...metadata })], []);
        const z = b.teil(b.karte('v1'), 'kv-verweis');
        return z && z.textContent;
    };
    b.board.update([PROTOTYP], []);
    const oben = b.teil(b.karte('v1'), 'kv-top').children;
    assert.deepEqual([oben[0].textContent, oben.at(-1).className, oben.at(-1).textContent], ['Prototyp', 'kv-stand kv-stand-fertig', 'fertig']);
    assert.equal(b.teil(b.karte('v1'), 'kv-verweis').textContent, 'Fassung 2 · 23.12. 16:05');
    assert.equal(b.knopf('v1').textContent, 'Öffnen');
    assert.equal(b.knopf('v1').disabled, false);
    assert.equal(b.satz('v1').attrs.role, 'status');
    assert.equal(b.satz('v1').textContent, '');

    assert.equal(zeile({ stand: 'fertig', fassung: 2 }), 'Fassung 2');
    assert.equal(zeile({ stand: 'baut', fassung: 0, stand_am: STAND_AM }), '23.12. 16:05');
    assert.equal(zeile({ stand: 'unbekannt', stand_am: STAND_AM }), 'zuletzt 23.12. 16:05');
    assert.equal(zeile({ stand: 'unbekannt', fassung: 2, stand_am: STAND_AM }), 'Fassung 2 · zuletzt 23.12. 16:05');
    assert.equal(zeile({ stand: 'wartet' }), null, 'nichts bekannt: keine Zeile');
});

test('Verweis in der Leseansicht: dasselbe im Kopf', () => {
    const b = verweisBrett({});
    b.board.update([PROTOTYP], []);
    b.board.open('v1');
    assert.equal(b.teil(b.kopf(), 'kv-stand').textContent, 'fertig');
    assert.equal(b.teil(b.kopf(), 'kv-verweis').textContent, 'Fassung 2 · 23.12. 16:05');
    assert.equal(b.teil(b.kopf(), 'kv-oeffnen').textContent, 'Öffnen');
    assert.equal(b.teil(b.kopf(), 'kv-oeffnen-satz').attrs.role, 'status');
});

test('Verweis: kaputte Daten brechen das Raster nicht, kein Knopf ohne brauchbare Kennung', () => {
    const b = verweisBrett({});
    const kaputt = { art: 'konzept', dienst: 'rowboat', kennung: {}, stand: 7, stand_am: 'gestern', fassung: '2' };
    b.board.update([{ ...PROTOTYP, metadata: null }, verweisKarte(kaputt, { id: 'v4' }), NOTIZ], []);
    assert.equal(b.knopf('v1'), null);
    assert.equal(b.teil(b.karte('v1'), 'kv-stand'), null);
    assert.equal(b.knopf('v4'), null);
    assert.equal(b.teil(b.karte('v4'), 'kv-verweis'), null);
    assert.equal(b.teil(b.karte('v4'), 'kv-stand').className, 'kv-stand kv-stand-unbekannt');
    assert.equal(b.karte('v4').className.includes('kv-leer'), false);
    assert.equal(b.knopf(NOTIZ.id), null);
    b.board.open('v4');
    assert.equal(b.teil(b.kopf(), 'kv-oeffnen'), null);
});

test('Prototyp: „Öffnen“ erst mit einer Fassung, sonst aus mit dem Grund', () => {
    const h = vonHand();
    const b = verweisBrett(h);
    const knopf = (metadata) => { b.board.update([verweisKarte({ art: 'prototyp', auftrag: 'a', ...metadata })], []); return b.knopf('v1'); };
    for (const aus of [{ stand: 'baut', fassung: 0 }, { stand: 'wartet' }, { stand: 'fehler', fassung: '2' }]) {
        const k = knopf(aus);
        assert.deepEqual([k.disabled, k.title], [true, 'Noch keine Fassung']);
        k.fire('click');
    }
    assert.equal(h.rufe.length, 0);
    for (const an of [{ stand: 'fertig' }, { stand: 'baut', fassung: 1 }, { stand: 'fehler', fassung: 3 }]) {
        const k = knopf(an);
        assert.deepEqual([k.disabled, k.title], [false, '']);
    }
    b.board.update([VIDEO, KONZEPT], []);
    assert.equal(b.knopf('v2').disabled || b.knopf('v3').disabled, false, 'nur der Prototyp braucht eine Fassung');
});

test('gescheiterter Prototyp: der Satz des Dienstes ist der Grund am Knopf und steht in der Leseansicht', () => {
    const b = verweisBrett({});
    const zeige = (metadata) => {
        b.board.update([verweisKarte({ art: 'prototyp', auftrag: 'a', fassung: 0, ...metadata })], []);
        b.board.open('v1');
        const grund = b.teil(b.kopf(), 'kv-grund');
        return [b.knopf('v1').disabled, b.knopf('v1').title, b.teil(b.kopf(), 'kv-oeffnen').title, grund && grund.textContent];
    };
    const satz = 'Der Lauf wurde nach 20 Minuten beendet';
    for (const stand of ['fehler', 'abgebrochen']) assert.deepEqual(zeige({ stand, fehler: satz }), [true, satz, satz, satz], stand);
    assert.deepEqual(zeige({ stand: 'fehler', fehler: ' Erste Zeile\n\tzweite   Zeile ' })[1], 'Erste Zeile zweite Zeile');
    assert.equal(zeige({ stand: 'fehler', fehler: '<img src=x onerror=alert(1)>' })[3], '<img src=x onerror=alert(1)>', 'als Text');
    const lang = zeige({ stand: 'fehler', fehler: '😀'.repeat(300) })[1];
    assert.equal(lang, '😀'.repeat(199) + '…');
    for (const ohne of [undefined, null, '', ' \n ', 7, { text: 'x' }, ['x']]) {
        assert.deepEqual(zeige({ stand: 'fehler', fehler: ohne }), [true, 'Noch keine Fassung', 'Noch keine Fassung', null], JSON.stringify(ohne));
    }
    for (const stand of ['wartet', 'baut']) assert.deepEqual(zeige({ stand, fehler: satz }), [true, 'Noch keine Fassung', 'Noch keine Fassung', null], stand);
    assert.deepEqual(zeige({ stand: 'fehler', fassung: 2, fehler: satz }), [false, '', '', satz], 'die vorige Fassung laesst sich oeffnen');
    assert.equal(cv.verweisOf({ ...VIDEO, metadata: { ...VIDEO.metadata, stand: 'fehler', fehler: satz } }).grund, undefined, 'nur der Prototyp hat das Feld');
});

test('„Öffnen“ oeffnet das Ergebnis und nicht die Leseansicht, auch mit Enter und Leertaste', async () => {
    const h = vonHand();
    const b = verweisBrett(h);
    b.board.update([PROTOTYP, KONZEPT, VIDEO], []);
    for (const id of ['v1', 'v2', 'v3']) b.knopf(id).fire('click');
    assert.deepEqual(h.rufe.map((r) => [r.dienst, r.kennung]),
        [['entwurf', 'stadtfest0000001'], ['rowboat', 'knowledge/Konzepte/Stadtfest.html'], ['werkbank', '0a1b2c3d']]);
    for (const key of ['Enter', ' ']) {
        const e = b.knopf('v1').fire('keydown', { key });
        assert.equal(e.prevented, false, 'der Browser macht daraus den Klick');
    }
    assert.equal(b.knopf('v1').fire('keydown', { key: 'Enter', repeat: true }).prevented, true, 'gehaltenes Enter oeffnet nicht wieder und wieder');
    assert.equal(b.board.openId, null);
    for (const r of h.rufe) r.antworte({ success: true });
    await ruhe();
    assert.equal(b.satz('v1').textContent, '');
    assert.equal(gesperrt(b.knopf('v1')), false);
    b.karte('v1').fire('click');
    assert.equal(b.board.openId, 'v1', 'die Karte selbst oeffnet weiter die Leseansicht');
    b.teil(b.kopf(), 'kv-oeffnen').fire('click');
    assert.equal(h.rufe.length, 4);
    h.rufe[3].antworte({ success: true });
    await ruhe();
});

test('der Knopf ist bis zur Antwort gesperrt, auch ueber ein neues Zeichnen und in der Leseansicht', async () => {
    const h = vonHand();
    const b = verweisBrett(h);
    b.board.update([KONZEPT], []);
    b.knopf('v2').fire('click');
    b.knopf('v2').fire('click');
    assert.equal(gesperrt(b.knopf('v2')), true);
    b.board.update([{ ...KONZEPT, metadata: { ...KONZEPT.metadata, stand: 'fertig' } }, NOTIZ], []);
    assert.equal(gesperrt(b.knopf('v2')), true, 'die Abfrage alle 5 s hebt die Sperre nicht auf');
    b.knopf('v2').fire('click');
    b.board.open('v2');
    assert.equal(gesperrt(b.teil(b.kopf(), 'kv-oeffnen')), true);
    b.teil(b.kopf(), 'kv-oeffnen').fire('click');
    assert.equal(h.rufe.length, 1);
    h.rufe[0].antworte({ success: true });
    await ruhe();
    assert.equal(gesperrt(b.knopf('v2')), false);
    assert.equal(gesperrt(b.teil(b.kopf(), 'kv-oeffnen')), false);
    b.knopf('v2').fire('click');
    assert.equal(h.rufe.length, 2);
    h.rufe[1].antworte({ success: true });
    await ruhe();
});

test('geht es nicht, steht der Satz auf der Karte: ueber das Auffrischen hinweg, bis zum naechsten Versuch oder 30 s', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = vonHand();
    const b = verweisBrett(h);
    const scheitern = async () => {
        b.knopf('v2').fire('click');
        h.rufe.at(-1).antworte({ success: false, error: 'Die Datei gibt es in Rowboat nicht mehr.' });
        await ruhe();
    };
    b.board.update([KONZEPT], []);
    b.board.open('v2');
    await scheitern();
    assert.equal(b.satz('v2').textContent, 'Die Datei gibt es in Rowboat nicht mehr.');
    assert.equal(b.teil(b.kopf(), 'kv-oeffnen-satz').textContent, 'Die Datei gibt es in Rowboat nicht mehr.');
    assert.equal(gesperrt(b.knopf('v2')), false);
    b.board.update([KONZEPT, NOTIZ], []);
    assert.equal(b.satz('v2').textContent, 'Die Datei gibt es in Rowboat nicht mehr.', 'neu gezeichnet, der Satz bleibt');
    b.knopf('v2').fire('click');
    assert.equal(b.satz('v2').textContent, '', 'ein neuer Versuch raeumt ihn weg');
    t.mock.timers.tick(15000);
    h.rufe.at(-1).antworte({ success: true });
    await ruhe();
    await scheitern();
    t.mock.timers.tick(29999);
    assert.notEqual(b.satz('v2').textContent, '');
    t.mock.timers.tick(1);
    assert.equal(b.satz('v2').textContent, '');
    assert.equal(b.teil(b.kopf(), 'kv-oeffnen-satz').textContent, '');
});

test('Ablehnung, fehlende Bruecke und seltsame Antworten heissen: laesst sich nicht oeffnen', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const wege = [async () => { throw new Error('ipc: intern'); }, () => { throw new Error('intern'); }, () => undefined, async () => null,
        async () => true, async () => ({ success: 'ja' }), async () => ({ success: false }), async () => ({ success: false, error: 7 }), async () => ({ success: false, error: ' ' })];
    const optionen = [...wege.map((onOeffnen) => ({ onOeffnen })), {}, { fenster: {} }, { fenster: { vibemind: {} } }];
    for (const [i, o] of optionen.entries()) {
        const b = verweisBrett(o);
        b.board.update([VIDEO], []);
        b.knopf('v3').fire('click');
        await ruhe();
        assert.equal(b.satz('v3').textContent, NICHT_ZU_OEFFNEN, `Fall ${i}`);
        assert.equal(gesperrt(b.knopf('v3')), false, `Fall ${i}`);
    }
});

test('ohne onOeffnen geht der Knopf ueber window.vibemind.ergebnisOeffnen', async () => {
    const rufe = [];
    const vibemind = { ergebnisOeffnen: async (...a) => { rufe.push(a); return { success: true }; } };
    const b = verweisBrett({ fenster: { vibemind } });
    b.board.update([VIDEO], []);
    b.knopf('v3').fire('click');
    await ruhe();
    assert.deepEqual(rufe, [['werkbank', '0a1b2c3d']]);
    assert.equal(b.satz('v3').textContent, '');
});

test('kommt nie eine Antwort, endet die Sperre nach 20 s; die spaete Antwort aendert nichts mehr', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = vonHand();
    const b = verweisBrett(h);
    b.board.update([KONZEPT], []);
    b.knopf('v2').fire('click');
    t.mock.timers.tick(19999);
    assert.equal(gesperrt(b.knopf('v2')), true, 'Rowboat darf 15 s brauchen');
    t.mock.timers.tick(1);
    assert.equal(gesperrt(b.knopf('v2')), false);
    assert.equal(b.satz('v2').textContent, NICHT_ZU_OEFFNEN);
    b.knopf('v2').fire('click');
    h.rufe[0].antworte({ success: false, error: 'alt' });
    await ruhe();
    assert.equal(gesperrt(b.knopf('v2')), true, 'die Sperre gehoert dem zweiten Versuch');
    assert.equal(b.satz('v2').textContent, '');
    h.rufe[1].antworte({ success: true });
    await ruhe();
});

test('eine zweite Karte aus Rowboat loest die erste ab: die erste meldet dann keinen Fehler', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = vonHand();
    const b = verweisBrett(h);
    const zweite = { ...KONZEPT, id: 'v5', title: 'Konzept Zeltlager', metadata: { ...KONZEPT.metadata, kennung: 'knowledge/Konzepte/Zeltlager.html' } };
    b.board.update([KONZEPT, zweite, VIDEO], []);
    b.knopf('v2').fire('click');
    b.knopf('v5').fire('click');
    b.knopf('v3').fire('click');
    h.rufe[0].antworte({ success: false, error: NICHT_ZU_OEFFNEN });
    h.rufe[1].antworte({ success: false, error: 'Die Datei gibt es in Rowboat nicht mehr.' });
    h.rufe[2].antworte({ success: false, error: 'Der Reiter ist nicht eingerichtet.' });
    await ruhe();
    assert.equal(b.satz('v2').textContent, '');
    assert.equal(gesperrt(b.knopf('v2')), false);
    assert.equal(b.satz('v5').textContent, 'Die Datei gibt es in Rowboat nicht mehr.');
    assert.equal(b.satz('v3').textContent, 'Der Reiter ist nicht eingerichtet.');
});

test('Verweis: jeder Stand hat seine Farbe, gesperrt und Satz haben ihren Stil', () => {
    const css = fs.readFileSync(path.join(__dirname, 'renderer', 'styles', 'card-view.css'), 'utf8');
    for (const stand of ['laeuft', 'wartet', 'fertig', 'abgebrochen', 'fehler', 'unbekannt']) assert.match(css, new RegExp(`\\.kv-stand-${stand}\\b`));
    assert.match(css, /\.kv-oeffnen\[aria-disabled="true"\]/);
    assert.match(css, /\.kv-oeffnen-satz \{/);
    assert.match(css, /\.kv-grund \{/);
});
