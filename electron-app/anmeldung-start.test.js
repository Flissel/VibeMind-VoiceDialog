const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { vorDemStart, nachDemFenster, beiAenderung, neuStarten, menue, markeFuerSeite, erlaubnis, einrichten, ruhendeSitzung } = require('./anmeldung-start');
const konto = require('./renderer/konto');

const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');
const AN = { modus: 'an', adresse: new URL('http://127.0.0.1:8173'), fehler: '' };
const ruhe = () => new Promise((resolve) => setImmediate(resolve));
const stumm = { warn() {}, log() {} };

function bild(stufe, bereiche = []) {
    return { stufe, mail: 'ada@example.invalid', organisation: { slug: 'acme', name: 'Acme' }, organisationen: [], bereiche, meldung: '' };
}

function fakeSitzung(anfang) {
    const s = { rufe: [], beobachter: [], jetzt: anfang };
    s.starten = async () => { s.rufe.push('starten'); return s.jetzt; };
    s.zustand = () => s.jetzt;
    s.beobachten = (fn) => { s.beobachter.push(fn); return () => {}; };
    s.melde = (neu) => { s.jetzt = neu; for (const fn of s.beobachter) fn(neu); };
    s.abmelden = async () => { s.rufe.push('abmelden'); };
    s.stoppen = () => s.rufe.push('stoppen');
    return s;
}

function fakeFenster(ergebnis) {
    const f = { rufe: [], auf: false };
    f.zeigen = async (modus = 'anmelden', eltern = null) => { f.rufe.push(['zeigen', modus, eltern]); f.auf = true; return typeof ergebnis === 'function' ? ergebnis() : ergebnis; };
    f.schliessen = () => { f.rufe.push(['schliessen']); f.auf = false; };
    f.offen = () => f.auf;
    return f;
}

function fakeApp() {
    const a = { rufe: [] };
    a.relaunch = () => a.rufe.push('relaunch');
    a.quit = () => a.rufe.push('quit');
    a.getPath = () => path.join(__dirname, 'gibt-es-nicht');
    return a;
}

test('switched off: neither the session nor the window is touched', async () => {
    const sitzung = fakeSitzung(bild('offen'));
    const fenster = fakeFenster(bild('offen'));
    const start = await vorDemStart({ einstellungen: { modus: 'aus', adresse: null, fehler: '' }, sitzung, fenster, logger: stumm });
    assert.deepEqual(start, { erlaubt: null, beenden: false });
    assert.deepEqual(sitzung.rufe, []);
    assert.deepEqual(fenster.rufe, []);
});

test('switched on without an access service: the window says so and the app stays closed', async () => {
    const sitzung = fakeSitzung(bild('offen'));
    const fenster = fakeFenster(bild('offen'));
    const start = await vorDemStart({ einstellungen: { modus: 'an', adresse: null, fehler: 'kein-ziel' }, sitzung, fenster, logger: stumm });
    assert.deepEqual(start, { erlaubt: [], beenden: true });
    assert.deepEqual(sitzung.rufe, []);
    assert.deepEqual(fenster.rufe, [['zeigen', 'kein-ziel', null]]);
});

test('a stored sign-in that still holds: no window at all', async () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const fenster = fakeFenster(bild('offen'));
    const start = await vorDemStart({ einstellungen: AN, sitzung, fenster, logger: stumm });
    assert.deepEqual(start, { erlaubt: ['ideas', 'sales'], beenden: false });
    assert.deepEqual(fenster.rufe, []);
});

test('Verwaltung comes with the role, never from the areas of the organisation', async () => {
    const mitRolle = { ...bild('angemeldet', ['ideas']), verwalten: true };
    const start = await vorDemStart({ einstellungen: AN, sitzung: fakeSitzung(mitRolle), fenster: fakeFenster(bild('offen')), logger: stumm });
    assert.deepEqual(start, { erlaubt: ['ideas', 'verwaltung'], beenden: false });

    const ohneRolle = { ...bild('angemeldet', ['ideas', 'verwaltung']), verwalten: false };
    const ohne = await vorDemStart({ einstellungen: AN, sitzung: fakeSitzung(ohneRolle), fenster: fakeFenster(bild('offen')), logger: stumm });
    assert.deepEqual(ohne, { erlaubt: ['ideas'], beenden: false });

    // signed in through the window: the same
    const imFenster = await vorDemStart({ einstellungen: AN, sitzung: fakeSitzung(bild('offen')), fenster: fakeFenster(mitRolle), logger: stumm });
    assert.deepEqual(imFenster, { erlaubt: ['ideas', 'verwaltung'], beenden: false });
});

test('Verwaltung while the app runs: the same picture takes nothing away, the role gone takes it away', () => {
    const mitRolle = { ...bild('angemeldet', ['ideas']), verwalten: true };
    const sitzung = fakeSitzung(mitRolle);
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'verwaltung']);
    const gesendet = [];
    const fenster = { isDestroyed: () => false, webContents: { send: (...args) => gesendet.push(args) } };
    const manager = { geschlossen: 0, closeDisallowed() { this.geschlossen += 1; } };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, hauptfenster: () => fenster, externe: () => manager, env: {}, alle: () => ['ideas', 'verwaltung'] });

    sitzung.melde(mitRolle);
    assert.deepEqual(gesendet, [], 'the same picture: no space_switches_changed');
    assert.deepEqual(grenze.liste(), ['ideas', 'verwaltung']);

    sitzung.melde({ ...bild('angemeldet', ['ideas', 'verwaltung']), verwalten: false });
    assert.deepEqual(grenze.liste(), ['ideas'], 'a "verwaltung" among the areas does not keep it');
    assert.deepEqual(gesendet, [['python-message', { type: 'space_switches_changed', hidden: ['clawport', 'verwaltung'], start: 'ideas' }]]);
    assert.equal(manager.geschlossen, 1);
});

test('review focus 1: vorDemStart returns while the window is still open; only nachDemFenster closes it', async () => {
    const sitzung = fakeSitzung(bild('offen'));
    const fenster = fakeFenster(bild('angemeldet', ['ideas']));
    const start = await vorDemStart({ einstellungen: AN, sitzung, fenster, logger: stumm });
    assert.deepEqual(start, { erlaubt: ['ideas'], beenden: false });
    assert.deepEqual(fenster.rufe, [['zeigen', 'anmelden', null]]);
    assert.equal(fenster.offen(), true);
    nachDemFenster({ fenster });
    assert.equal(fenster.offen(), false);
    nachDemFenster({ fenster: null }); // switched off: nothing to close
});

test('the window closed without a sign-in, in every stage: the app ends', async () => {
    for (const stufe of ['offen', 'wahl', 'gesperrt', 'kein-bereich', 'nicht-erreichbar']) {
        const start = await vorDemStart({ einstellungen: AN, sitzung: fakeSitzung(bild(stufe)), fenster: fakeFenster(bild(stufe)), logger: stumm });
        assert.deepEqual(start, { erlaubt: [], beenden: true }, stufe);
    }
});

test('a start that throws still leads to the window, never past it', async () => {
    const sitzung = fakeSitzung(bild('offen'));
    sitzung.starten = async () => { throw new Error('Datei kaputt'); };
    const fenster = fakeFenster(bild('offen'));
    const start = await vorDemStart({ einstellungen: AN, sitzung, fenster, logger: stumm });
    assert.equal(start.beenden, true);
    assert.deepEqual(fenster.rufe, [['zeigen', 'anmelden', null]]);
});

test('the granted spaces only ever shrink while the app runs', () => {
    const aus = erlaubnis();
    assert.equal(aus.liste(), null);
    assert.equal(aus.einschraenken(['ideas']), false);
    assert.equal(aus.liste(), null, 'sign-in off stays off');

    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales', 'marketing']);
    assert.equal(grenze.einschraenken(['ideas', 'sales', 'marketing', 'learning']), false, 'a new space waits for the next start');
    assert.deepEqual(grenze.liste(), ['ideas', 'sales', 'marketing']);
    assert.equal(grenze.einschraenken(['ideas', 'learning']), true);
    assert.deepEqual(grenze.liste(), ['ideas']);
    assert.equal(grenze.einschraenken(['ideas', 'sales']), false, 'what was taken away does not come back either');
    assert.deepEqual(grenze.liste(), ['ideas']);
});

test('no longer signed in: the app starts again, once', () => {
    for (const stufe of ['gesperrt', 'offen', 'kein-bereich', 'wahl', 'nicht-erreichbar']) {
        const sitzung = fakeSitzung(bild('angemeldet', ['ideas']));
        const app = fakeApp();
        const grenze = erlaubnis();
        grenze.setzen(['ideas']);
        beiAenderung({ sitzung, app, erlaubnis: grenze, env: {}, alle: () => ['ideas'] });
        sitzung.melde(bild(stufe));
        sitzung.melde(bild(stufe));
        assert.deepEqual(app.rufe, ['relaunch', 'quit'], stufe);
    }
});

test('a space taken away: the page is told, an open view of it closes, the app keeps running', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales', 'marketing']));
    const app = fakeApp();
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales', 'marketing']);
    const gesendet = [];
    const fenster = { isDestroyed: () => false, webContents: { send: (...args) => gesendet.push(args) } };
    const manager = { geschlossen: 0, closeDisallowed() { this.geschlossen += 1; } };
    const alle = () => ['ideas', 'desktop', 'sales', 'marketing'];
    beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster: () => fenster, externe: () => manager, env: {}, alle });

    sitzung.melde(bild('angemeldet', ['ideas', 'sales', 'marketing', 'learning']));
    assert.deepEqual(gesendet, [], 'more spaces: nothing happens before the next start');

    sitzung.melde(bild('angemeldet', ['sales', 'marketing']));
    // hidden is everything hidden: switched off by the environment (clawport) and not granted
    assert.deepEqual(gesendet, [['python-message', { type: 'space_switches_changed', hidden: ['clawport', 'ideas', 'desktop'], start: 'sales' }]]);
    assert.equal(manager.geschlossen, 1);
    assert.deepEqual(app.rufe, []);

    // review focus 4: the start space itself was taken away, the page gets another one to go to
    assert.equal(gesendet[0][1].start, 'sales');
});

test('a space taken away before the main window exists: nothing breaks', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales']);
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, hauptfenster: () => null, externe: () => null, env: {}, alle: () => ['ideas', 'sales'] });
    sitzung.melde(bild('angemeldet', ['ideas']));
    assert.deepEqual(grenze.liste(), ['ideas']);
    const zerstoert = { isDestroyed: () => true, webContents: { send() { throw new Error('zerstoert'); } } };
    const zweite = erlaubnis();
    zweite.setzen(['ideas', 'sales']);
    const s2 = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    beiAenderung({ sitzung: s2, app: fakeApp(), erlaubnis: zweite, hauptfenster: () => zerstoert, env: {}, alle: () => ['ideas', 'sales'] });
    assert.doesNotThrow(() => s2.melde(bild('angemeldet', ['ideas'])));
});

// ---- Marken: a switch of the brand while the app runs (Welle 0) ----

const markeB = (bereiche, extra = {}) => ({ ...bild('angemeldet', bereiche), organisation: { slug: 'markeb', name: 'Marke B' }, ...extra });

function wechselAufbau(anfang, start = ['ideas']) {
    const sitzung = fakeSitzung(anfang);
    const app = fakeApp();
    const grenze = erlaubnis();
    grenze.setzen(start);
    const gesendet = [];
    const fenster = { isDestroyed: () => false, webContents: { send: (...args) => gesendet.push(args) } };
    const manager = { rufe: [], closeDisallowed() { this.rufe.push('closeDisallowed'); }, neuLadenMarkenfaehig() { this.rufe.push('neuLadenMarkenfaehig'); } };
    const coding = { rufe: [], neuLadenMarke() { this.rufe.push('neuLadenMarke'); return true; } };
    const video = { rufe: [], neuLadenMarke() { this.rufe.push('neuLadenMarke'); } };
    beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster: () => fenster, externe: () => manager, coding: () => coding, video: () => video, env: {},
        alle: () => ['ideas', 'desktop', 'sales', 'marketing'] });
    return { sitzung, app, grenze, gesendet, manager, coding, video };
}

test('erlaubnis().wechseln: replaces the list, wider too, and says whether something changed', () => {
    const grenze = erlaubnis();
    grenze.setzen(['ideas']);
    assert.equal(grenze.wechseln(['ideas', 'sales']), true);
    assert.deepEqual(grenze.liste(), ['ideas', 'sales']);
    assert.equal(grenze.wechseln(['sales', 'ideas']), false, 'the same spaces in another order: no change');
    assert.equal(grenze.wechseln(['marketing']), true);
    assert.deepEqual(grenze.liste(), ['marketing']);
    const neu = ['ideas'];
    grenze.wechseln(neu);
    neu.push('sales');
    assert.deepEqual(grenze.liste(), ['ideas'], 'a copy, not the list handed in');

    const aus = erlaubnis();
    assert.equal(aus.wechseln(['ideas']), false);
    assert.equal(aus.liste(), null, 'sign-in off stays off');
});

test('beiAenderung bei Markenwechsel startet nicht neu', () => {
    const { sitzung, app, grenze, gesendet, manager } = wechselAufbau(bild('angemeldet', ['ideas']));

    sitzung.melde(markeB(['ideas', 'sales', 'marketing']));
    assert.deepEqual(app.rufe, [], 'no relaunch, no quit');
    assert.deepEqual(grenze.liste(), ['ideas', 'sales', 'marketing'], 'the brand brings its own spaces, more too');
    assert.deepEqual(gesendet, [
        ['python-message', { type: 'space_switches_changed', hidden: ['clawport', 'desktop'], start: 'ideas' }],
        ['python-message', { type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } }],
    ]);
    assert.deepEqual(manager.rufe, ['closeDisallowed', 'neuLadenMarkenfaehig']);

    // the same brand again: back to the rule of today, only ever narrower
    sitzung.melde(markeB(['ideas', 'sales', 'marketing', 'learning']));
    assert.deepEqual(grenze.liste(), ['ideas', 'sales', 'marketing']);
    assert.equal(gesendet.length, 2);
    assert.deepEqual(manager.rufe, ['closeDisallowed', 'neuLadenMarkenfaehig']);

    // and back to the first brand: a switch once more
    sitzung.melde(bild('angemeldet', ['ideas']));
    assert.deepEqual(grenze.liste(), ['ideas']);
    assert.deepEqual(gesendet.at(-1), ['python-message', { type: 'marke_geaendert', marke: { slug: 'acme', name: 'Acme' } }]);
    assert.deepEqual(app.rufe, []);
});

test('ohne Wechsel weiter nur einschraenken', () => {
    const { sitzung, app, grenze, gesendet, manager } = wechselAufbau(bild('angemeldet', ['ideas', 'sales']), ['ideas', 'sales']);
    sitzung.melde(bild('angemeldet', ['ideas', 'sales', 'marketing']));
    assert.deepEqual(grenze.liste(), ['ideas', 'sales'], 'more spaces of the same brand wait for the next start');
    assert.deepEqual(gesendet, []);
    assert.deepEqual(manager.rufe, []);
    sitzung.melde(bild('angemeldet', ['sales']));
    assert.deepEqual(grenze.liste(), ['sales']);
    assert.deepEqual(gesendet, [['python-message', { type: 'space_switches_changed', hidden: ['clawport', 'ideas', 'desktop', 'marketing'], start: 'sales' }]]);
    assert.deepEqual(manager.rufe, ['closeDisallowed'], 'no reload of brand-aware pages without a switch');
    assert.deepEqual(app.rufe, []);
});

test('review focus 4: a failed switch keeps the old brand, nothing reloads, the app keeps running', () => {
    const { sitzung, app, grenze, gesendet, manager } = wechselAufbau(bild('angemeldet', ['ideas']));
    // the session keeps the old brand and only says it did not work (zugang-sitzung.js wechseln)
    sitzung.melde({ ...bild('angemeldet', ['ideas']), meldung: 'Der Wechsel hat nicht geklappt.' });
    assert.deepEqual(grenze.liste(), ['ideas']);
    assert.deepEqual(gesendet, []);
    assert.deepEqual(manager.rufe, []);
    assert.deepEqual(app.rufe, []);
});

test('beiAenderung: the first picture without a known brand only notes it', () => {
    const { sitzung, app, grenze, gesendet, manager } = wechselAufbau(bild('offen'));
    sitzung.melde(bild('angemeldet', ['ideas', 'sales']));
    assert.deepEqual(gesendet, [], 'noted, nothing reloaded');
    assert.deepEqual(manager.rufe, []);
    assert.deepEqual(grenze.liste(), ['ideas'], 'and the rule of today: nothing wider');
    sitzung.melde(markeB(['sales']));
    assert.deepEqual(grenze.liste(), ['sales']);
    assert.deepEqual(gesendet.at(-1), ['python-message', { type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } }]);
    assert.deepEqual(manager.rufe, ['closeDisallowed', 'neuLadenMarkenfaehig']);
    assert.deepEqual(app.rufe, []);
});

test('beiAenderung: a picture without a slug is no switch, it only narrows (fail closed)', () => {
    const { sitzung, app, grenze, gesendet, manager } = wechselAufbau(bild('angemeldet', ['ideas', 'sales']), ['ideas', 'sales']);
    const ohneSlug = (bereiche) => ({ ...bild('angemeldet', bereiche), organisation: { slug: '', name: 'Ohne' } });
    sitzung.melde(ohneSlug(['ideas', 'sales', 'marketing']));
    assert.deepEqual(grenze.liste(), ['ideas', 'sales'], 'nothing wider');
    assert.deepEqual(gesendet, []);
    assert.deepEqual(manager.rufe, []);
    sitzung.melde({ ...ohneSlug(['ideas']), organisation: null });
    assert.deepEqual(grenze.liste(), ['ideas'], 'narrower still works');
    assert.ok(!gesendet.some(([, n]) => n.type === 'marke_geaendert'), 'never a brand message');
    assert.deepEqual(manager.rufe, ['closeDisallowed']);
    // the brand of before is still the one compared with: back to acme is no switch either
    sitzung.melde(bild('angemeldet', ['ideas', 'sales']));
    assert.deepEqual(grenze.liste(), ['ideas']);
    assert.ok(!gesendet.some(([, n]) => n.type === 'marke_geaendert'));
    assert.deepEqual(app.rufe, []);
});

test('beiAenderung: a switch loads the Coding page again; narrowing or a failed switch does not', () => {
    const { sitzung, coding } = wechselAufbau(bild('angemeldet', ['ideas', 'sales']), ['ideas', 'sales']);
    sitzung.melde(bild('angemeldet', ['sales']));
    assert.deepEqual(coding.rufe, [], 'narrower, same brand');
    sitzung.melde({ ...bild('angemeldet', ['sales']), meldung: 'Der Wechsel hat nicht geklappt.' });
    assert.deepEqual(coding.rufe, [], 'a failed switch');
    sitzung.melde(markeB(['ideas', 'sales']));
    assert.deepEqual(coding.rufe, ['neuLadenMarke']);
    sitzung.melde(bild('angemeldet', ['ideas']));
    assert.deepEqual(coding.rufe, ['neuLadenMarke', 'neuLadenMarke'], 'and back');
});

test('beiAenderung: a real switch loads "Aus dem Marketing" of the Video Studio again, once; the same brand does not', () => {
    const { sitzung, video } = wechselAufbau(bild('angemeldet', ['ideas', 'sales']), ['ideas', 'sales']);
    sitzung.melde(bild('angemeldet', ['sales']));
    assert.deepEqual(video.rufe, [], 'narrower, same brand');
    sitzung.melde({ ...bild('angemeldet', ['sales']), meldung: 'Der Wechsel hat nicht geklappt.' });
    assert.deepEqual(video.rufe, [], 'a failed switch');
    sitzung.melde(markeB(['ideas', 'sales']));
    assert.deepEqual(video.rufe, ['neuLadenMarke'], 'a real switch: exactly once');
    sitzung.melde(markeB(['ideas', 'sales']));
    assert.deepEqual(video.rufe, ['neuLadenMarke'], 'the same brand again: not');
    sitzung.melde(bild('angemeldet', ['ideas']));
    assert.deepEqual(video.rufe, ['neuLadenMarke', 'neuLadenMarke'], 'and back');
});

test('einrichten().folgen hands the video sources on to beiAenderung', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas']));
    const a = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: 'http://127.0.0.1:8173' }, app: fakeApp(), logger: stumm,
        teile: { sitzung, fenster: fakeFenster(bild('angemeldet', ['ideas'])), speicher: {} } });
    const video = { rufe: [], neuLadenMarke() { this.rufe.push('neuLadenMarke'); } };
    a.folgen({ hauptfenster: () => null, externe: () => null, video: () => video, alle: () => ['ideas'] });
    sitzung.melde(markeB(['ideas']));
    assert.deepEqual(video.rufe, ['neuLadenMarke']);
});

test('beiAenderung: without the Video Studio (not made yet) a switch breaks nothing', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas']);
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, hauptfenster: () => null, externe: () => null, coding: () => null, video: () => null, env: {}, alle: () => ['ideas'] });
    assert.doesNotThrow(() => sitzung.melde(markeB(['ideas'])));
});

test('beiAenderung: the hidden spaces follow the brand of the picture; a custom space of the old brand goes, the new one comes', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-anmeldung-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const datei = path.join(dir, 'custom-spaces.json');
    const probe = (id, port, org) => ({ id, label: id, icon: '\u{1F9EA}', color: '#7c3aed', url: `http://127.0.0.1:${port}/`, org });
    fs.writeFileSync(datei, JSON.stringify({ app: [probe('custom-probea', 6201, 'acme'), probe('custom-probeb', 6202, 'markeb')] }));
    const env = { CUSTOM_SPACES_DATEI: datei };
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'custom-probea']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'custom-probea']);
    const gesendet = [];
    const fenster = { isDestroyed: () => false, webContents: { send: (...args) => gesendet.push(args) } };
    const manager = { rufe: [], closeDisallowed() { this.rufe.push('closeDisallowed'); }, neuLadenMarkenfaehig() { this.rufe.push('neuLadenMarkenfaehig'); } };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, hauptfenster: () => fenster, externe: () => manager, env,
        alle: () => ['ideas', 'custom-probea', 'custom-probeb'] });

    sitzung.melde(markeB(['ideas', 'custom-probea', 'custom-probeb']));
    const [, schalter] = gesendet[0];
    assert.equal(schalter.type, 'space_switches_changed');
    assert.deepEqual(schalter.hidden, ['clawport', 'custom-probea'], 'allowed on markeb, but of acme: hidden');
    assert.deepEqual(manager.rufe, ['closeDisallowed', 'neuLadenMarkenfaehig'], 'the open view of the old brand closes');

    sitzung.melde(bild('angemeldet', ['ideas', 'custom-probea', 'custom-probeb']));
    assert.deepEqual(gesendet.at(-2)[1].hidden, ['clawport', 'custom-probeb'], 'back on acme');
});

test('beiAenderung: a switch before the main window and the spaces exist breaks nothing', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas']);
    const app = fakeApp();
    beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster: () => null, externe: () => null, coding: () => null, env: {}, alle: () => ['ideas', 'sales'] });
    assert.doesNotThrow(() => sitzung.melde(markeB(['ideas', 'sales'])));
    assert.deepEqual(grenze.liste(), ['ideas', 'sales']);
    assert.deepEqual(app.rufe, []);
});

test('neuStarten: relaunch and quit, once per app', () => {
    const app = fakeApp();
    neuStarten(app);
    neuStarten(app);
    assert.deepEqual(app.rufe, ['relaunch', 'quit']);
});

test('the account menu: who, where, and what can be done; never a token', () => {
    const tun = { wechseln() {}, passwort() {}, abmelden() {} };
    const eine = menue({ zustand: bild('angemeldet', ['ideas']), mehrereOrganisationen: false, tun });
    assert.deepEqual(eine.map((z) => z.label || z.type), ['ada@example.invalid', 'Acme', 'separator', 'Passwort ändern…', 'Abmelden']);
    assert.equal(eine[0].enabled, false);
    assert.equal(eine[1].enabled, false);
    assert.equal(eine[3].click, tun.passwort);
    assert.equal(eine[4].click, tun.abmelden);

    const mehrere = menue({ zustand: bild('angemeldet', ['ideas']), mehrereOrganisationen: true, tun });
    assert.deepEqual(mehrere.map((z) => z.label || z.type), ['ada@example.invalid', 'Acme', 'separator', 'Organisation wechseln…', 'Passwort ändern…', 'Abmelden']);
    assert.equal(mehrere[3].click, tun.wechseln);

    const geheim = { ...bild('angemeldet'), access_token: 'aaa.bbb.ccc', refresh_token: 'rrrrrrrr' };
    assert.doesNotMatch(JSON.stringify(menue({ zustand: geheim, mehrereOrganisationen: true, tun })), /aaa\.bbb\.ccc|rrrrrrrr/);
    assert.deepEqual(menue({ zustand: { ...bild('angemeldet'), organisation: null }, mehrereOrganisationen: false, tun }).map((z) => z.label || z.type),
        ['ada@example.invalid', 'separator', 'Passwort ändern…', 'Abmelden']);
});

test('einrichten, switched off: no part is built and the app behaves as before', async () => {
    const gebaut = [];
    const electron = { app: fakeApp(), BrowserWindow: class { constructor() { gebaut.push('fenster'); } }, ipcMain: { handle() { gebaut.push('handle'); }, on() { gebaut.push('on'); } }, safeStorage: {}, Menu: {} };
    const a = einrichten({ env: {}, ...electron, logger: stumm });
    assert.equal(a.an, false);
    assert.deepEqual(await a.vorDemStart(), { erlaubt: null, beenden: false });
    assert.equal(a.erlaubt(), null);
    assert.deepEqual(a.konto(), { an: false, mail: '', organisation: '' });
    assert.equal(a.bearer(), '');
    a.nachDemFenster();
    a.folgen({});
    a.kontoMenue(null);
    a.stoppen();
    assert.deepEqual(gebaut, []);
    assert.deepEqual(electron.app.rufe, []);
});

test('einrichten, switched on: the parts are handed over and the menu acts through them', async () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    sitzung.bearer = () => 'aaa.bbb.ccc';
    sitzung.jetzt.organisationen = [{ slug: 'acme', name: 'Acme' }, { slug: 'zwei', name: 'Zwei' }];
    const fenster = fakeFenster(bild('angemeldet', ['ideas', 'sales']));
    const speicher = { wahl: 'acme', wahlSchreiben(slug) { this.wahl = slug; } };
    const app = fakeApp();
    const menues = [];
    const Menu = { buildFromTemplate: (vorlage) => ({ vorlage, popup: (wo) => menues.push({ vorlage, wo }) }) };
    const a = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: 'http://127.0.0.1:8173' }, app, Menu, logger: stumm, teile: { sitzung, fenster, speicher } });
    assert.equal(a.an, true);
    assert.deepEqual(await a.vorDemStart(), { erlaubt: ['ideas', 'sales'], beenden: false });
    assert.deepEqual(a.erlaubt(), ['ideas', 'sales']);
    assert.deepEqual(a.konto(), { an: true, mail: 'ada@example.invalid', organisation: 'Acme' });
    assert.equal(a.bearer(), 'aaa.bbb.ccc');

    const haupt = { isDestroyed: () => false, webContents: { send() {} } };
    a.folgen({ hauptfenster: () => haupt, externe: () => null, alle: () => ['ideas', 'sales'] });
    assert.equal(sitzung.beobachter.length, 1);

    a.kontoMenue(haupt);
    assert.equal(menues.length, 1);
    assert.equal(menues[0].wo.window, haupt);
    const zeile = (label) => menues[0].vorlage.find((z) => z.label === label);
    zeile('Passwort ändern…').click();
    assert.deepEqual(fenster.rufe.at(-1), ['zeigen', 'passwort', haupt]);
    zeile('Abmelden').click();
    await ruhe();
    assert.deepEqual(sitzung.rufe.filter((r) => r === 'abmelden'), ['abmelden']);
    zeile('Organisation wechseln…').click();
    assert.equal(speicher.wahl, '');
    assert.deepEqual(app.rufe, ['relaunch', 'quit']);

    a.stoppen();
    assert.equal(sitzung.rufe.at(-1), 'stoppen');
});

test('einrichten().marke(): the active brand, the brands to choose and whether one may be made; names only', async () => {
    const KEINE = { an: false, slug: '', name: '', liste: [], anlegen: false };
    const aus = einrichten({ env: {}, app: fakeApp(), logger: stumm });
    assert.deepEqual(aus.marke(), KEINE, 'sign-in off');
    const ohneDienst = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an' }, app: fakeApp(), logger: stumm, teile: { fenster: fakeFenster(bild('offen')) } });
    assert.deepEqual(ohneDienst.marke(), KEINE, 'switched on without an access service');

    const sitzung = fakeSitzung({
        ...bild('angemeldet', ['ideas']),
        organisation: { slug: 'vibemind', name: 'VibeMind' },
        organisationen: [{ slug: 'vibemind', name: 'VibeMind', art: 'marke' }, { slug: 'markeb', name: 'Marke B', art: 'marke' }],
        markeAnlegen: true,
        access_token: 'aaa.bbb.ccc', refresh_token: 'rrrrrrrr',
    });
    sitzung.bearer = () => 'aaa.bbb.ccc';
    const a = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: 'http://127.0.0.1:8173' }, app: fakeApp(), logger: stumm,
        teile: { sitzung, fenster: fakeFenster(bild('offen')), speicher: {} } });
    const marke = a.marke();
    assert.deepEqual(marke, {
        an: true, slug: 'vibemind', name: 'VibeMind',
        liste: [{ slug: 'vibemind', name: 'VibeMind' }, { slug: 'markeb', name: 'Marke B' }],
        anlegen: true,
    });
    assert.doesNotMatch(JSON.stringify(marke), /aaa\.bbb\.ccc|rrrrrrrr|ada@example/, 'never a token, never the mail');

    // the stage of a choice: no brand yet, an empty list, the right to make one
    sitzung.jetzt = { ...bild('wahl'), organisation: null, organisationen: [], markeAnlegen: true };
    assert.deepEqual(a.marke(), { an: true, slug: '', name: '', liste: [], anlegen: true });
    sitzung.jetzt = { ...bild('angemeldet', ['ideas']), markeAnlegen: undefined };
    assert.equal(a.marke().anlegen, false);
});

test('the resting session (no access service) knows no brand and may make none', async () => {
    const leer = ruhendeSitzung().zustand();
    assert.equal(leer.markeAnlegen, false);
    assert.deepEqual(leer.organisationen, []);
    assert.equal(leer.organisation, null);
});

test('the account button shows itself only while the sign-in is on', async () => {
    const knopf = { hidden: true, title: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } };
    const doc = { getElementById: (id) => (id === 'konto-btn' ? knopf : null) };
    const rufe = [];
    assert.equal(await konto.install(doc, { getKonto: async () => ({ an: false, mail: '', organisation: '' }), kontoMenue: () => rufe.push('menue') }), false);
    assert.equal(knopf.hidden, true);
    assert.equal(await konto.install(doc, {}), false, 'an older preload: the button stays away');
    assert.equal(await konto.install(doc, { getKonto: async () => ({ an: true, mail: 'ada@example.invalid', organisation: 'Acme' }), kontoMenue: () => rufe.push('menue') }), true);
    assert.equal(knopf.hidden, false);
    assert.equal(knopf.title, 'ada@example.invalid · Acme');
    knopf.listeners.click();
    assert.deepEqual(rufe, ['menue']);
});

test('the tooltip of the account button follows a switch of the brand', async () => {
    const knopf = { hidden: true, title: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } };
    const doc = { getElementById: (id) => (id === 'konto-btn' ? knopf : null) };
    let jetzt = { an: true, mail: 'ada@example.invalid', organisation: 'VibeMind' };
    let geaendert = null;
    const bridge = { getKonto: async () => jetzt, kontoMenue() {}, onMarkeGeaendert: (fn) => { geaendert = fn; } };
    assert.equal(await konto.install(doc, bridge), true);
    assert.equal(knopf.title, 'ada@example.invalid · VibeMind');
    jetzt = { an: true, mail: 'ada@example.invalid', organisation: 'Marke B' };
    geaendert({ type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(knopf.title, 'ada@example.invalid · Marke B');
    // a failed read keeps the last tooltip
    bridge.getKonto = async () => { throw new Error('weg'); };
    geaendert({ type: 'marke_geaendert', marke: { slug: 'markec', name: 'Marke C' } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(knopf.title, 'ada@example.invalid · Marke B');
});

test('Markenwechsel lädt den Kalender in Rowboat neu, ein entzogenes Recht prüft ihn', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const rufe = [];
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales']);
    const manager = { closeDisallowed() { rufe.push('closeDisallowed'); }, neuLadenMarkenfaehig() { rufe.push('neuLaden'); } };
    const rowboat = { kalenderNeuPruefen: (o = {}) => rufe.push(['kalender', o.marke === true, [...grenze.liste()]]) };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, externe: () => manager, rowboat: () => rowboat, env: {}, alle: () => ['ideas', 'sales'] });
    sitzung.melde(markeB(['ideas', 'sales']));
    assert.deepEqual(rufe, ['closeDisallowed', 'neuLaden', ['kalender', true, ['ideas', 'sales']]]);
    rufe.length = 0;
    sitzung.melde(markeB(['ideas']));
    assert.deepEqual(rufe, ['closeDisallowed', ['kalender', false, ['ideas']]], 'erst die neuen Rechte, dann die Prüfung');
});

test('ein Bild ohne Marke prüft den Kalender immer, auch wenn die Rechte gleich bleiben', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales']);
    const rufe = [];
    const rowboat = { kalenderNeuPruefen: (o = {}) => rufe.push([o.marke === true, [...grenze.liste()]]) };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, rowboat: () => rowboat, env: {}, alle: () => ['ideas', 'sales'] });
    const ohneMarke = (bereiche) => ({ ...bild('angemeldet', bereiche), organisation: null });
    sitzung.melde(ohneMarke(['ideas', 'sales']));
    assert.deepEqual(rufe, [[false, ['ideas', 'sales']]], 'ohne Marke gibt es keinen Kalender mehr');
    sitzung.melde(ohneMarke(['ideas']));
    assert.deepEqual(rufe.slice(1), [[false, ['ideas']]], 'einmal je Bild, nach den neuen Rechten');
    sitzung.melde(bild('angemeldet', ['ideas']));
    assert.equal(rufe.length, 2, 'dieselbe Marke mit denselben Rechten prüft nichts');
});

test('Freigaben und Mitschriften in Rowboat folgen denselben Bildern wie der Kalender', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales']);
    const rufe = [];
    const mitschriften = [];
    const mit = (liste) => (o = {}) => liste.push([o.marke === true, [...grenze.liste()]]);
    const rowboat = { kalenderNeuPruefen() {}, freigabenNeuPruefen: mit(rufe), meetingsNeuPruefen: mit(mitschriften) };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, rowboat: () => rowboat, env: {}, alle: () => ['ideas', 'sales'] });
    sitzung.melde(markeB(['ideas', 'sales']));
    sitzung.melde(markeB(['ideas']));
    sitzung.melde({ ...bild('angemeldet', ['ideas']), organisation: null });
    assert.deepEqual(rufe, [[true, ['ideas', 'sales']], [false, ['ideas']], [false, ['ideas']]], 'nach den neuen Rechten');
    assert.deepEqual(mitschriften, rufe);
});

test('fehlt die Marke kurz und kommt dieselbe zurück, prüfen Freigaben und Mitschriften noch einmal; der Kalender nicht', () => {
    const sitzung = fakeSitzung(bild('angemeldet', ['ideas', 'sales']));
    const grenze = erlaubnis();
    grenze.setzen(['ideas', 'sales']);
    const rufe = [];
    const rowboat = { kalenderNeuPruefen: () => rufe.push('kalender'), freigabenNeuPruefen: (o = {}) => rufe.push(o.marke === true ? 'neue Marke' : 'freigaben'), meetingsNeuPruefen: (o = {}) => rufe.push(o.marke === true ? 'neue Marke' : 'meetings') };
    beiAenderung({ sitzung, app: fakeApp(), erlaubnis: grenze, rowboat: () => rowboat, env: {}, alle: () => ['ideas', 'sales'] });
    const da = bild('angemeldet', ['ideas', 'sales']);
    sitzung.melde({ ...da, organisation: null });
    assert.deepEqual(rufe.splice(0), ['kalender', 'freigaben', 'meetings']);
    sitzung.melde(da);
    assert.deepEqual(rufe.splice(0), ['freigaben', 'meetings']);
    sitzung.melde(da);
    assert.deepEqual(rufe.splice(0), [], 'nur nach einer Lücke');
    sitzung.melde({ ...da, organisation: null });
    rufe.length = 0;
    sitzung.melde(markeB(['ideas', 'sales']));
    sitzung.melde(markeB(['ideas', 'sales']));
    assert.deepEqual(rufe, ['kalender', 'neue Marke', 'neue Marke']);
});

test('einrichten().folgen reicht Rowboat durch; ohne Rowboat bricht nichts', () => {
    const lauf = (rowboat) => {
        const sitzung = fakeSitzung(bild('angemeldet', ['ideas']));
        const a = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: 'http://127.0.0.1:8173' }, app: fakeApp(), logger: stumm,
            teile: { sitzung, fenster: fakeFenster(bild('angemeldet', ['ideas'])), speicher: {} } });
        a.folgen({ hauptfenster: () => null, externe: () => null, alle: () => ['ideas'], ...(rowboat ? { rowboat } : {}) });
        sitzung.melde(markeB(['ideas']));
    };
    let gerufen = 0;
    lauf(() => ({ kalenderNeuPruefen() { gerufen += 1; } }));
    assert.equal(gerufen, 1);
    assert.doesNotThrow(() => lauf());
    assert.doesNotThrow(() => lauf(() => null));
});

test('main.js: the sign-in comes before anything else of the app starts, the window closes after the main window exists', () => {
    const main = read('main.js');
    const bereit = main.indexOf('app.whenReady().then(async () => {');
    const vor = main.indexOf('await anmeldung.vorDemStart()', bereit);
    const ende = main.indexOf('if (anmeldungsStart.beenden)', vor);
    assert.ok(bereit > 0 && vor > bereit && ende > vor, 'vorDemStart in app.whenReady, and the app ends when nobody signs in');
    for (const spaeter of ["runExternalStartup('Docker bootstrap'", "runExternalStartup('media-compose'", 'setupIpcHandlers();', "runExternalStartup('Python backend'"]) {
        const ort = main.indexOf(spaeter, bereit);
        assert.ok(ort > ende, 'after the sign-in: ' + spaeter);
    }
    const fensterDa = main.indexOf('createWindow();', main.indexOf('setupIpcHandlers();', bereit));
    const zu = main.indexOf('anmeldung.nachDemFenster();', bereit);
    assert.ok(zu > fensterDa, 'review focus 1: the sign-in window closes only after createWindow()');
    assert.match(main.slice(fensterDa, zu + 40), /^createWindow\(\);\s+(\/\/[^\n]*\n\s+)*anmeldung\.nachDemFenster\(\);/, 'directly after it');
    assert.match(main, /anmeldung\.folgen\(\{ hauptfenster: \(\) => mainWindow, externe: \(\) => externalSpaces, coding: \(\) => dashboardManager, video: \(\) => \(videoManager \? videoManager\.quellen : null\), rowboat: \(\) => rowboatManager, alle: \(\) => allSpaceIds\(process\.env\) \}\)/);

    // what the page and the external spaces get is bounded by the sign-in
    assert.match(main, /ipcMain\.handle\('get-space-switches', \(\) => verborgeneBereiche\(process\.env, erlaubteBereiche\(\), allSpaceIds\(process\.env\), aktiveMarke\(\)\)\)/);
    assert.match(main, /ipcMain\.handle\('get-external-spaces', \(\) => describeForRenderer\(process\.env, erlaubteBereiche\(\), aktiveMarke\(\)\)\)/);
    assert.match(main, /ipcMain\.handle\('get-start-space'/);
    assert.match(main, /return startBereich\(alle, verborgeneBereiche\(process\.env, erlaubteBereiche\(\), alle, aktiveMarke\(\)\)\);/);
    assert.match(main, /const aktiveMarke = \(\) => \(anmeldung \? anmeldung\.marke\(\)\.slug : ''\);/, 'the active brand: a slug only, \'\' while there is none');
    assert.match(main, /externalSpaces = new ExternalSpaceManager\(mainWindow, \{ erlaubt: erlaubteBereiche, bearer: /);
    assert.match(main, /externalSpaces = new ExternalSpaceManager\(mainWindow, \{[^\n]*marke: anmeldung\.an \? \(\) => anmeldung\.marke\(\)\.slug : null \}\);/,
        'the external spaces learn the active brand, a slug only');
    assert.match(main, /followCustomSpaces\(\{ env: process\.env, logger: console, manager: externalSpaces, mainWindow, erlaubt: erlaubteBereiche, marke: aktiveMarke \}\)/);

    // the timer of the session ends with the app
    const quit = main.indexOf("app.on('before-quit'");
    assert.match(main.slice(quit, quit + 400), /if \(anmeldung\) anmeldung\.stoppen\(\);/);
});

test('main.js hands the sign-in to the spaces', () => {
    const main = read('main.js');
    const bearer = 'bearer: anmeldung.an ? () => anmeldung.bearer() : null';
    assert.ok(main.includes(`externalSpaces = new ExternalSpaceManager(mainWindow, { erlaubt: erlaubteBereiche, ${bearer}, marke: anmeldung.an ? () => anmeldung.marke().slug : null });`), 'the external spaces');
    assert.ok(main.includes(`videoManager = new VideoManager(mainWindow, { ${bearer}, marke: anmeldung.an ? () => anmeldung.marke().slug : null });`), 'the video sources learn the active brand, a slug only');
    assert.ok(main.includes(`dashboardManager = new DashboardManager(mainWindow, { ${bearer}, marke: anmeldung.an ? () => anmeldung.marke().slug : null });`),
        'the Coding page learns the active brand, a slug only');
    assert.match(read('video-manager.js'), /new VideoQuellen\(\{[^}]*bearer: dependencies\.bearer/, 'handed on to the video sources');
    assert.match(read('video-manager.js'), /new VideoQuellen\(\{[^}]*marke: dependencies\.marke/, 'the brand too');
});

test('markeFuerSeite nennt sales nur mit dem Schalter SALES_ANMELDUNG', () => {
    const marke = { an: true, slug: 'markeb', name: 'Marke B', liste: [], anlegen: false };
    const vorher = process.env.SALES_ANMELDUNG;
    try {
        delete process.env.SALES_ANMELDUNG;
        assert.equal(markeFuerSeite(marke).markenfaehig.includes('sales'), false);
        process.env.SALES_ANMELDUNG = 'an'; // read on every call: main.js loads the .env after its first requires
        assert.deepEqual(markeFuerSeite(marke).markenfaehig, ['abrechnung', 'portfolio', 'projects', 'marketing', 'sales']);
        assert.deepEqual(markeFuerSeite(marke, ['marketing']).markenfaehig, ['marketing'], 'a list handed in stays');
    } finally {
        if (vorher === undefined) delete process.env.SALES_ANMELDUNG;
        else process.env.SALES_ANMELDUNG = vorher;
    }
});

test('main.js: only the main window may ask for the account and open its menu', () => {
    const main = read('main.js');
    assert.match(main, /ipcMain\.handle\('konto:zustand', \(event\) => \(vomHauptfenster\(event\) && anmeldung \? anmeldung\.konto\(\) : KEIN_KONTO\)\)/);
    assert.match(main, /ipcMain\.on\('konto:menue', \(event\) => \{\s+if \(vomHauptfenster\(event\) && anmeldung\) anmeldung\.kontoMenue\(mainWindow\);/);
});

test('preload and page: the account button is there, hidden until the sign-in is on', () => {
    const preload = read('preload.js');
    assert.match(preload, /getKonto: \(\) => ipcRenderer\.invoke\('konto:zustand'\)/);
    assert.match(preload, /kontoMenue: \(\) => ipcRenderer\.send\('konto:menue'\)/);
    const page = read('renderer', 'index.html');
    assert.match(page, /<button class="titlebar-btn konto-btn" id="konto-btn" type="button" aria-label="Konto" hidden>[^<]*<\/button>\s+<button class="titlebar-btn" id="minimize-btn">/);
    assert.match(page, /<script defer src="konto\.js"><\/script>/);
    assert.match(read('renderer', 'styles', 'titlebar.css'), /\.konto-btn\[hidden\] \{ display: none; \}/);
});

test('every test file of the sign-in runs with the unit tests', () => {
    const skript = JSON.parse(read('package.json')).scripts['test:unit'];
    for (const datei of ['zugang-einstellungen', 'zugang-client', 'rechnerstart', 'zugang-speicher', 'zugang-sitzung', 'zugang-bereiche', 'anmeldefenster', 'anmeldung-start', 'marken', 'marke-menue']) {
        assert.ok(skript.split(/\s+/).includes(datei + '.test.js'), datei);
    }
});
