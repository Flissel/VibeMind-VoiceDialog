// The brand switcher of the title bar (renderer/marke.js, anmeldung-start.js markeMenue) and the stage
// "neue-marke" of the sign-in window (anmeldefenster.js, renderer/anmeldung.js). Welle 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { markeMenueVorlage, markeFuerSeite, einrichten, ruhendeSitzung } = require('./anmeldung-start');
const marke = require('./renderer/marke');
const seite = require('./renderer/anmeldung');
const marken = require('./marken');
const anmeldefenster = require('./anmeldefenster');
const { pythonMayForward } = require('./external-spaces');

const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');
const ruhe = () => new Promise((resolve) => setImmediate(resolve));
const stumm = { warn() {}, log() {} };

const DREI = [{ slug: 'vibemind', name: 'VibeMind', art: 'marke' }, { slug: 'markeb', name: 'Marke B', art: 'marke' }, { slug: 'markec', name: 'Marke C', art: 'marke' }];
const zustand = (mehr = {}) => ({
    stufe: 'angemeldet', mail: 'ada@example.invalid', organisation: { slug: 'markeb', name: 'Marke B' }, organisationen: DREI,
    bereiche: ['ideas'], meldung: '', verwalten: false, markeAnlegen: false, ...mehr,
});

// ---- the menu: a pure template ----

test('markeMenueVorlage: one radio row per brand, the active one checked; no "Neue Marke" without the right', () => {
    const rufe = [];
    const tun = { wechseln: (slug) => rufe.push(['wechseln', slug]), anlegen: () => rufe.push(['anlegen']) };
    const vorlage = markeMenueVorlage({ zustand: zustand(), tun });
    assert.deepEqual(vorlage.map((z) => [z.label, z.type, z.checked]), [
        ['VibeMind', 'radio', false], ['Marke B', 'radio', true], ['Marke C', 'radio', false],
    ]);
    assert.ok(!vorlage.some((z) => /Neue Marke/.test(z.label || '')));
    vorlage[2].click();
    vorlage[0].click();
    assert.deepEqual(rufe, [['wechseln', 'markec'], ['wechseln', 'vibemind']]);
    assert.doesNotMatch(JSON.stringify(markeMenueVorlage({ zustand: zustand({ access_token: 'aaa.bbb.ccc' }), tun })), /aaa\.bbb\.ccc|ada@example/);
});

test('markeMenueVorlage: with the right a separator and "+ Neue Marke…"', () => {
    const rufe = [];
    const tun = { wechseln: () => rufe.push('wechseln'), anlegen: () => rufe.push('anlegen') };
    const vorlage = markeMenueVorlage({ zustand: zustand({ markeAnlegen: true }), tun });
    assert.deepEqual(vorlage.map((z) => z.label || z.type), ['VibeMind', 'Marke B', 'Marke C', 'separator', '+ Neue Marke…']);
    vorlage.at(-1).click();
    assert.deepEqual(rufe, ['anlegen']);
});

test('markeMenueVorlage: a sentence of the session is a grey row', () => {
    const tun = { wechseln() {}, anlegen() {} };
    const vorlage = markeMenueVorlage({ zustand: zustand({ meldung: 'Die Marke konnte nicht gewechselt werden.' }), tun });
    const zeile = vorlage.find((z) => z.label === 'Die Marke konnte nicht gewechselt werden.');
    assert.ok(zeile, 'the sentence is in the menu');
    assert.equal(zeile.enabled, false, 'grey: not clickable');
    assert.equal(zeile.type, undefined);
    const mitRecht = markeMenueVorlage({ zustand: zustand({ meldung: 'Die Marke konnte nicht gewechselt werden.', markeAnlegen: true }), tun });
    assert.deepEqual(mitRecht.map((z) => z.label || z.type),
        ['VibeMind', 'Marke B', 'Marke C', 'separator', '+ Neue Marke…', 'separator', 'Die Marke konnte nicht gewechselt werden.']);
});

// ---- the menu in the main process ----

function aufbau(anfang = zustand({ markeAnlegen: true }), { wechselErgebnis } = {}) {
    const s = { rufe: [], beobachter: [], jetzt: anfang };
    s.zustand = () => s.jetzt;
    s.beobachten = (fn) => { s.beobachter.push(fn); return () => {}; };
    s.starten = async () => s.jetzt;
    s.bearer = () => '';
    s.stoppen = () => {};
    let freigeben = null;
    s.organisationWechseln = (slug) => {
        s.rufe.push(['wechseln', slug]);
        return new Promise((resolve) => { freigeben = () => resolve(wechselErgebnis ? wechselErgebnis(slug) : s.jetzt); });
    };
    const fenster = { rufe: [], zeigen: async (modus, eltern) => { fenster.rufe.push([modus, eltern]); return s.jetzt; }, schliessen() {}, offen: () => false };
    const menues = [];
    const Menu = { buildFromTemplate: (vorlage) => ({ popup: (wo) => menues.push({ vorlage, wo }) }) };
    const a = einrichten({ env: { VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: 'http://127.0.0.1:8173' }, app: { relaunch() {}, quit() {}, getPath: () => '' },
        Menu, logger: stumm, teile: { sitzung: s, fenster, speicher: {} } });
    const gesendet = [];
    const haupt = { isDestroyed: () => false, webContents: { send: (...args) => gesendet.push(args) } };
    return { a, s, fenster, menues, haupt, gesendet, freigeben: () => freigeben() };
}

test('markeMenue: a native menu at the main window; a switch says "wechselt" first and the outcome after', async () => {
    const t = aufbau(undefined, { wechselErgebnis: () => zustand({ markeAnlegen: true, meldung: 'Die Marke konnte nicht gewechselt werden.' }) });
    t.a.markeMenue(t.haupt);
    assert.equal(t.menues.length, 1);
    assert.equal(t.menues[0].wo.window, t.haupt);
    const zeile = (label) => t.menues[0].vorlage.find((z) => z.label === label);

    zeile('Marke B').click();
    assert.deepEqual(t.s.rufe, [], 'the active brand: nothing to do');
    assert.deepEqual(t.gesendet, []);

    zeile('VibeMind').click();
    zeile('Marke C').click(); // a second click while the first runs is not taken
    assert.deepEqual(t.s.rufe, [['wechseln', 'vibemind']]);
    assert.deepEqual(t.gesendet, [['python-message', { type: 'marke_stand', wechselt: true, meldung: '' }]]);
    t.freigeben();
    await ruhe();
    assert.deepEqual(t.gesendet.at(-1), ['python-message', { type: 'marke_stand', wechselt: false, meldung: 'Die Marke konnte nicht gewechselt werden.' }]);

    zeile('+ Neue Marke…').click();
    assert.deepEqual(t.fenster.rufe, [['neue-marke', t.haupt]], 'the sign-in window in the stage neue-marke, as a child of the main window');
});

test('markeMenue: nothing while not signed in, without the service or without a window', () => {
    const t = aufbau(zustand({ stufe: 'offen', organisation: null }));
    t.a.markeMenue(t.haupt);
    t.a.markeMenue(null);
    t.a.markeMenue({ isDestroyed: () => true });
    assert.equal(t.menues.length, 0);
    const aus = einrichten({ env: {}, app: {}, logger: stumm });
    assert.doesNotThrow(() => aus.markeMenue(t.haupt));
});

test('markeFuerSeite: names, slugs, the right and the brand-aware spaces; never a token', () => {
    const bild = markeFuerSeite({ an: true, slug: 'markeb', name: 'Marke B', liste: [{ slug: 'markeb', name: 'Marke B' }], anlegen: false });
    assert.deepEqual(bild, { an: true, slug: 'markeb', name: 'Marke B', liste: [{ slug: 'markeb', name: 'Marke B' }], anlegen: false,
        markenfaehig: ['abrechnung', 'portfolio', 'projects', 'marketing'] });
    assert.deepEqual(markeFuerSeite({ an: true, slug: 'markeb', name: 'Marke B', liste: [], anlegen: true }, ['sales']).markenfaehig, ['sales']);
    assert.deepEqual(markeFuerSeite(null), { an: false, slug: '', name: '', liste: [], anlegen: false, markenfaehig: ['abrechnung', 'portfolio', 'projects', 'marketing'] });
});

test('the resting session switches and makes nothing', async () => {
    const r = ruhendeSitzung();
    assert.equal((await r.organisationWechseln('markeb')).stufe, 'offen');
    assert.deepEqual(await r.markeAnlegen('Marke C', 'markec'), { ok: false, text: '' });
});

test('the state messages of the switcher belong to the main process', () => {
    assert.equal(pythonMayForward({ type: 'marke_stand', wechselt: true }), false);
});

// ---- the button in the title bar (renderer/marke.js) ----

function knopfDoc() {
    const knopf = { hidden: true, disabled: false, title: '', textContent: '', dataset: {}, attrs: {}, listeners: {},
        addEventListener(name, fn) { this.listeners[name] = fn; }, setAttribute(k, v) { this.attrs[k] = v; } };
    const anker = { textContent: '', dataset: {} };
    return { knopf, anker, getElementById: (id) => ({ 'marke-btn': knopf, 'titlebar-space': anker }[id] || null) };
}

function knopfBruecke(start) {
    const b = { rufe: [], jetzt: start, stand: null, geaendert: null };
    b.getMarke = async () => b.jetzt;
    b.markeMenue = () => b.rufe.push('menue');
    b.onMarkeStand = (fn) => { b.stand = fn; };
    b.onMarkeGeaendert = (fn) => { b.geaendert = fn; };
    return b;
}

const VM = { an: true, slug: 'vibemind', name: 'VibeMind', liste: [{ slug: 'vibemind', name: 'VibeMind' }, { slug: 'markeb', name: 'Marke B' }], anlegen: false, markenfaehig: [] };

test('the button shows the active brand only while the sign-in is on', async () => {
    const doc = knopfDoc();
    assert.equal(await marke.install(doc, knopfBruecke({ an: false, slug: '', name: '', liste: [], anlegen: false, markenfaehig: [] }), {}), false);
    assert.equal(doc.knopf.hidden, true);
    assert.equal(await marke.install(doc, {}, {}), false, 'an older preload: the button stays away');

    const b = knopfBruecke(VM);
    assert.equal(await marke.install(doc, b, {}), true);
    assert.equal(doc.knopf.hidden, false);
    assert.equal(doc.knopf.textContent, 'VibeMind');
    doc.knopf.listeners.click();
    assert.deepEqual(b.rufe, ['menue']);
});

test('one brand and no right to make one: the name without a menu', async () => {
    const doc = knopfDoc();
    const b = knopfBruecke({ ...VM, liste: [{ slug: 'vibemind', name: 'VibeMind' }] });
    await marke.install(doc, b, {});
    assert.equal(doc.knopf.textContent, 'VibeMind');
    doc.knopf.listeners.click();
    assert.deepEqual(b.rufe, []);
    assert.equal(doc.knopf.dataset.menue, 'aus');
    // the right to make one is a menu of its own
    const mitRecht = knopfDoc();
    const b2 = knopfBruecke({ ...VM, liste: [{ slug: 'vibemind', name: 'VibeMind' }], anlegen: true });
    await marke.install(mitRecht, b2, {});
    mitRecht.knopf.listeners.click();
    assert.deepEqual(b2.rufe, ['menue']);
});

test('while switching the button says "Wechsle…" and is locked, until the session reports back', async () => {
    const doc = knopfDoc();
    const b = knopfBruecke(VM);
    await marke.install(doc, b, {});
    b.stand({ type: 'marke_stand', wechselt: true, meldung: '' });
    assert.equal(doc.knopf.textContent, 'Wechsle…');
    assert.equal(doc.knopf.disabled, true);
    doc.knopf.listeners.click();
    assert.deepEqual(b.rufe, [], 'locked');

    // the switch worked: the new brand
    b.jetzt = { ...VM, slug: 'markeb', name: 'Marke B' };
    b.geaendert({ type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } });
    await ruhe();
    assert.equal(doc.knopf.textContent, 'Marke B');
    assert.equal(doc.knopf.disabled, false);

    // it did not: the old name, unlocked, and the sentence
    b.stand({ type: 'marke_stand', wechselt: true, meldung: '' });
    assert.equal(doc.knopf.textContent, 'Wechsle…');
    b.stand({ type: 'marke_stand', wechselt: false, meldung: 'Die Marke konnte nicht gewechselt werden.' });
    await ruhe();
    assert.equal(doc.knopf.textContent, 'Wechsel fehlgeschlagen');
    assert.equal(doc.knopf.disabled, false);
    assert.equal(doc.knopf.title, 'Die Marke konnte nicht gewechselt werden.');
});

function uhrZumStellen() {
    const u = { wecker: null };
    u.setTimeout = (fn, ms) => { u.wecker = { fn, ms }; return u.wecker; };
    u.clearTimeout = (handle) => { if (u.wecker === handle) u.wecker = null; };
    u.laeuten = () => { const w = u.wecker; u.wecker = null; w.fn(); };
    return u;
}

test('a failed switch: the button says "Wechsel fehlgeschlagen" for about 4 s, then the old name; the sentence stays in the tooltip', async () => {
    const doc = knopfDoc();
    const uhr = uhrZumStellen();
    const b = knopfBruecke(VM);
    await marke.install(doc, b, {}, uhr);
    assert.equal(doc.knopf.attrs['aria-live'], 'polite', 'read out when it changes');
    b.stand({ type: 'marke_stand', wechselt: true, meldung: '' });
    b.stand({ type: 'marke_stand', wechselt: false, meldung: 'Die Marke konnte nicht gewechselt werden.' });
    await ruhe();
    assert.equal(doc.knopf.textContent, 'Wechsel fehlgeschlagen');
    assert.equal(doc.knopf.hidden, false);
    assert.equal(doc.knopf.title, 'Die Marke konnte nicht gewechselt werden.');
    assert.equal(uhr.wecker.ms, 4000);
    uhr.laeuten();
    assert.equal(doc.knopf.textContent, 'VibeMind', 'the old brand again');
    assert.equal(doc.knopf.title, 'Die Marke konnte nicht gewechselt werden.', 'the sentence stays in the tooltip');

    // a new switch hides the old outcome at once; a successful one also drops the sentence
    b.stand({ type: 'marke_stand', wechselt: true, meldung: '' });
    b.stand({ type: 'marke_stand', wechselt: false, meldung: 'Die Marke konnte nicht gewechselt werden.' });
    await ruhe();
    b.stand({ type: 'marke_stand', wechselt: true, meldung: '' });
    assert.equal(doc.knopf.textContent, 'Wechsle…');
    assert.equal(uhr.wecker, null, 'the timer of the old outcome is gone');
    b.jetzt = { ...VM, slug: 'markeb', name: 'Marke B' };
    b.geaendert({ type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } });
    b.stand({ type: 'marke_stand', wechselt: false, meldung: '' });
    await ruhe();
    assert.equal(doc.knopf.textContent, 'Marke B');
    assert.equal(doc.knopf.title, 'Marke wechseln', 'the old sentence is gone');
});

test('hinweis: another brand than vibemind on a space that is not brand-aware; never on the Desktop', () => {
    const b = { ...VM, slug: 'markeb', name: 'Marke B' };
    assert.equal(marke.hinweis(b, 'sales'), 'Daten hier gelten noch für alle Marken');
    // a member of one brand only has no switcher: nothing to tell
    const eine = { ...b, liste: [{ slug: 'markeb', name: 'Marke B' }], anlegen: false };
    assert.equal(marke.hinweis(eine, 'sales'), '', 'one brand, no menu: no hint');
    assert.equal(marke.hinweis({ ...eine, anlegen: true }, 'sales'), 'Daten hier gelten noch für alle Marken', 'the right to make one is a menu');
    assert.equal(marke.hinweis(b, 'desktop'), '', 'the Desktop space never');
    assert.equal(marke.hinweis(VM, 'sales'), '', 'vibemind: no hint');
    assert.equal(marke.hinweis({ ...b, markenfaehig: ['sales'] }, 'sales'), '', 'a brand-aware space: no hint');
    assert.equal(marke.hinweis(b, ''), '');
    assert.equal(marke.hinweis({ ...b, an: false }, 'sales'), '');
    // Verwaltung already follows the brand (its address carries org=<slug>, reloaded on a switch)
    assert.equal(marke.hinweis(b, 'verwaltung'), '', 'Verwaltung follows the brand: no hint');
    assert.deepEqual([...marke.FOLGT_DER_MARKE], ['verwaltung']);
});

test('hinweis: none over a custom space (it follows the brand by its org) and none over the brand-aware spaces of the app', () => {
    const b = { ...VM, slug: 'markeb', name: 'Marke B' };
    assert.equal(marke.hinweis(b, 'custom-leseliste'), '', 'a custom space is shown only on its brand');
    assert.equal(marke.hinweis(b, 'custom-probeb'), '');
    assert.equal(marke.hinweis(b, 'customer'), 'Daten hier gelten noch für alle Marken', 'only the prefix custom- counts');
    // what the page gets from the main process (markeFuerSeite): Abrechnung, Portfolio, Coding and Marketing follow the brand
    const echt = markeFuerSeite({ an: true, slug: 'markeb', name: 'Marke B', liste: b.liste, anlegen: false });
    for (const space of ['abrechnung', 'portfolio', 'projects', 'marketing']) assert.equal(marke.hinweis(echt, space), '', space);
    assert.equal(marke.hinweis(echt, 'sales'), 'Daten hier gelten noch für alle Marken');
});

test('the hint sits on #titlebar-space and follows the space and the brand', async () => {
    const doc = knopfDoc();
    const events = {};
    const win = { multiverseApp: { currentSpace: 'sales' }, addEventListener: (name, fn) => { events[name] = fn; } };
    const b = knopfBruecke(VM);
    await marke.install(doc, b, win);
    assert.equal(doc.anker.dataset.markeHinweis, undefined, 'vibemind: none');
    b.jetzt = { ...VM, slug: 'markeb', name: 'Marke B' };
    b.geaendert({ type: 'marke_geaendert', marke: { slug: 'markeb', name: 'Marke B' } });
    await ruhe();
    assert.equal(doc.anker.dataset.markeHinweis, 'Daten hier gelten noch für alle Marken');
    win.multiverseApp.currentSpace = 'desktop';
    events['vibemind:space-arrived']({ detail: { space: 'desktop' } });
    assert.equal(doc.anker.dataset.markeHinweis, undefined, 'the Desktop space never');
    // into Verwaltung the hint goes, out of it the hint comes back: it follows the space, not only the brand
    win.multiverseApp.currentSpace = 'sales';
    events['vibemind:space-arrived']({ detail: { space: 'sales' } });
    assert.equal(doc.anker.dataset.markeHinweis, 'Daten hier gelten noch für alle Marken');
    win.multiverseApp.currentSpace = 'verwaltung';
    events['vibemind:space-arrived']({ detail: { space: 'verwaltung' } });
    assert.equal(doc.anker.dataset.markeHinweis, undefined, 'Verwaltung follows the brand: no hint');
    win.multiverseApp.currentSpace = 'ideas';
    events['vibemind:space-arrived']({ detail: { space: 'ideas' } });
    assert.equal(doc.anker.dataset.markeHinweis, 'Daten hier gelten noch für alle Marken', 'back once Verwaltung is left');
});

// ---- the sign-in window: stage "neue-marke" ----

const namen = (bild) => ({ titel: bild.titel, felder: bild.felder.map((f) => f.name), knoepfe: bild.knoepfe.map((k) => k.label) });

test('the window in the stage neue-marke: name, short name, "Anlegen"', () => {
    assert.deepEqual(namen(seite.ansicht({ stufe: 'angemeldet' }, 'neue-marke')),
        { titel: 'Neue Marke', felder: ['markenname', 'kurzname'], knoepfe: ['Anlegen', 'Schließen'] });
    // only the umbrella and the right to make a brand: the choice offers nothing but a new brand
    assert.deepEqual(namen(seite.ansicht({ stufe: 'wahl', organisationen: [], markeAnlegen: true }, 'anmelden')),
        { titel: 'Neue Marke', felder: ['markenname', 'kurzname'], knoepfe: ['Anlegen', 'Abmelden'] });
    assert.deepEqual(seite.ansicht({ stufe: 'wahl', organisationen: [], markeAnlegen: true }, 'anmelden').liste, []);
    // brands to choose: the choice as before
    assert.equal(seite.ansicht({ stufe: 'wahl', organisationen: DREI, markeAnlegen: true }, 'anmelden').titel, 'Organisation wählen');
});

test('the short name "marke-b" locks the button; a valid one and a name unlock it', () => {
    assert.equal(seite.anlegenErlaubt('Marke B', 'marke-b'), false);
    assert.equal(seite.anlegenErlaubt('Marke B', 'markeb'), true);
    assert.equal(seite.anlegenErlaubt('   ', 'markeb'), false, 'a name is needed');
    for (const falsch of ['', 'm', 'Markeb', '1marke', 'marke_b', 'a'.repeat(32)]) assert.equal(seite.anlegenErlaubt('Marke', falsch), false, falsch);
});

test('the page and marken.js suggest the same short names and know the same rule', () => {
    assert.equal(seite.KURZNAME.source, marken.KURZNAME.source);
    assert.equal(seite.KURZNAME.flags, marken.KURZNAME.flags);
    const namen = ['Marke B', 'Bäckerei Müller', 'Größe 2', '123 Marke', '  ', '', 'ÄÖÜß', 'a', 'Ab', 'x'.repeat(40), 'Café-Bar_Nord!', '2024', 'öl', 'MARKE c'];
    for (const name of namen) assert.equal(seite.kurznameVorschlag(name), marken.kurznameVorschlag(name), name);
    assert.equal(seite.kurznameVorschlag(42), '');
});

function fakeDoc() {
    const byId = {};
    const make = (tag) => {
        const node = {
            tag, children: [], listeners: {}, dataset: {}, value: '', hidden: false, disabled: false, className: '', textContent: '',
            classList: { toggle() {} },
            append(...kids) { node.children.push(...kids); },
            replaceChildren(...kids) { node.children = kids; },
            addEventListener(name, fn) { node.listeners[name] = fn; },
            focus() {},
        };
        return node;
    };
    const all = (node) => [node, ...node.children.flatMap(all)];
    for (const id of ['titel', 'felder', 'liste', 'meldung', 'knoepfe', 'formular', 'zu']) byId[id] = make('div');
    return {
        byId,
        createElement: make,
        getElementById: (id) => byId[id] || all(byId.felder).find((n) => n.id === id) || null,
        querySelectorAll(selector) {
            if (selector === 'input[type="password"]') return all(byId.felder).filter((n) => n.tag === 'input' && n.type === 'password');
            return [...all(byId.knoepfe), ...all(byId.liste)].filter((n) => n.tag === 'button');
        },
        querySelector(selector) {
            if (selector === '#felder input') return all(byId.felder).find((n) => n.tag === 'input') || null;
            return all(byId.knoepfe).find((n) => n.tag === 'button' && n.type === 'submit') || null;
        },
    };
}

test('the page: the short name follows the name until it is changed by hand; "Anlegen" locked while it does not fit', async () => {
    const doc = fakeDoc();
    const rufe = [];
    const bridge = {
        zustand: async () => ({ modus: 'neue-marke', zustand: { stufe: 'angemeldet', meldung: '' } }),
        markeAnlegen: async (name, kurzname) => { rufe.push([name, kurzname]); return { modus: 'neue-marke', zustand: { stufe: 'angemeldet' }, hinweis: 'Diesen Kurznamen gibt es schon' }; },
        beiAenderung() {}, schliessen() {},
    };
    seite.starten(doc, bridge);
    await ruhe();
    assert.equal(doc.byId.titel.textContent, 'Neue Marke');
    const name = doc.getElementById('feld-markenname');
    const kurz = doc.getElementById('feld-kurzname');
    const anlegen = () => doc.querySelectorAll('#knoepfe button').find((k) => k.dataset.knopf === 'anlegen');
    assert.equal(anlegen().disabled, true, 'empty: locked');

    name.value = 'Bäckerei Nord';
    name.listeners.input();
    assert.equal(kurz.value, 'baeckereinord');
    assert.equal(anlegen().disabled, false);
    name.value = 'Marke C';
    name.listeners.input();
    assert.equal(kurz.value, 'markec', 'anew on every change of the name');

    kurz.value = 'marke-b';
    kurz.listeners.input();
    assert.equal(anlegen().disabled, true, 'marke-b does not fit');
    name.value = 'Marke D';
    name.listeners.input();
    assert.equal(kurz.value, 'marke-b', 'changed by hand: the name no longer writes it');
    doc.byId.formular.listeners.submit({ preventDefault() {} });
    await ruhe();
    assert.deepEqual(rufe, [], 'not sent');

    kurz.value = 'marked';
    kurz.listeners.input();
    assert.equal(anlegen().disabled, false);
    doc.byId.formular.listeners.submit({ preventDefault() {} });
    await ruhe();
    assert.deepEqual(rufe, [['Marke D', 'marked']]);
    assert.equal(doc.byId.meldung.textContent, 'Diesen Kurznamen gibt es schon', 'the sentence of the service');
    assert.equal(kurz.value, 'marked', 'kept for a correction');
});

// the window in the main process

function fensterAufbau(anfang) {
    const e = { fenster: [], handler: {}, lauscher: {} };
    e.BrowserWindow = class {
        constructor(options) {
            this.options = options;
            this.ereignisse = {};
            this.zerstoert = false;
            this.webContents = { on() {}, setWindowOpenHandler() {}, send() {} };
            e.fenster.push(this);
        }
        on(name, fn) { this.ereignisse[name] = fn; }
        once(name, fn) { this.ereignisse[name] = fn; }
        show() {}
        loadFile() {}
        isDestroyed() { return this.zerstoert; }
        destroy() { if (this.zerstoert) return; this.zerstoert = true; if (this.ereignisse.closed) this.ereignisse.closed(); }
        close() { this.destroy(); }
    };
    e.ipcMain = { handle: (kanal, fn) => { e.handler[kanal] = fn; }, on: (kanal, fn) => { e.lauscher[kanal] = fn; } };
    const s = { rufe: [], bild: anfang, antwort: { ok: true, text: '' } };
    s.zustand = () => s.bild;
    s.beobachten = (fn) => { s.melde = fn; return () => {}; };
    s.markeAnlegen = async (name, kurzname) => {
        s.rufe.push([name, kurzname]);
        if (s.antwort.ok && !s.antwort.text) { s.bild = { ...s.bild, stufe: 'angemeldet', organisation: { slug: kurzname, name } }; s.melde(s.bild); }
        return s.antwort;
    };
    const fenster = anmeldefenster.bauen({ BrowserWindow: e.BrowserWindow, ipcMain: e.ipcMain, sitzung: s, pfad: __dirname });
    const ruf = (kanal, daten, sender) => e.handler[kanal]({ sender: sender || e.fenster.at(-1).webContents }, daten);
    return { e, s, fenster, ruf };
}

test('anmeldung:marke: only a valid short name and a name go to the session; the sentence of the service comes back', async () => {
    const t = fensterAufbau(zustand({ markeAnlegen: true }));
    const haupt = { id: 'main window' };
    let zu = false;
    t.fenster.zeigen('neue-marke', haupt).then(() => { zu = true; });
    assert.equal(t.e.fenster[0].options.parent, haupt);
    assert.equal((await t.ruf('anmeldung:zustand')).modus, 'neue-marke');
    await assert.rejects(t.ruf('anmeldung:marke', { name: 'Marke C', kurzname: 'markec' }, { id: 'fremd' }), /nicht erlaubt/);

    for (const daten of [{ name: 'Marke B', kurzname: 'marke-b' }, { name: '', kurzname: 'markec' }, { name: 'x'.repeat(201), kurzname: 'markec' },
        { name: 'Marke C', kurzname: 5 }, {}, null]) {
        const antwort = await t.ruf('anmeldung:marke', daten);
        assert.equal(antwort.hinweis, 'Bitte einen Namen und einen gültigen Kurznamen eingeben.', JSON.stringify(daten));
    }
    assert.deepEqual(t.s.rufe, []);

    t.s.antwort = { ok: false, text: 'Diesen Kurznamen gibt es schon' };
    assert.equal((await t.ruf('anmeldung:marke', { name: 'Marke B', kurzname: 'markeb' })).hinweis, 'Diesen Kurznamen gibt es schon');
    assert.equal(t.fenster.offen(), true);

    t.s.antwort = { ok: true, text: '' };
    const ja = await t.ruf('anmeldung:marke', { name: ' Marke C ', kurzname: 'markec' });
    assert.equal(ja.angelegt, true);
    assert.deepEqual(t.s.rufe.at(-1), ['Marke C', 'markec']);
    await ruhe();
    assert.equal(t.fenster.offen(), false, 'after success the window closes');
    assert.equal(zu, true);
});

test('anmeldung:marke: made, but not switched to or not in the list: the window stays and says so', async () => {
    for (const satz of ['Die Marke ist angelegt, der Wechsel hat nicht geklappt.', 'Die Marke ist angelegt, erscheint aber nicht in deiner Liste.']) {
        const t = fensterAufbau(zustand({ markeAnlegen: true }));
        let zu = false;
        t.fenster.zeigen('neue-marke', { id: 'main window' }).then(() => { zu = true; });
        t.s.antwort = { ok: true, text: satz };
        const antwort = await t.ruf('anmeldung:marke', { name: 'Marke C', kurzname: 'markec' });
        assert.equal(antwort.hinweis, satz);
        assert.equal(antwort.angelegt, true);
        await ruhe();
        assert.equal(t.fenster.offen(), true, 'not closed silently');
        assert.equal(zu, false);
    }
});

test('anmeldung:marke: in the sign-in only at the choice of an account that may make a brand', async () => {
    const ohneRecht = fensterAufbau({ ...zustand({ stufe: 'wahl', organisation: null, organisationen: [] }), markeAnlegen: false });
    ohneRecht.fenster.zeigen();
    await ohneRecht.ruf('anmeldung:marke', { name: 'Marke C', kurzname: 'markec' });
    assert.deepEqual(ohneRecht.s.rufe, []);

    const offen = fensterAufbau(zustand({ stufe: 'offen', organisation: null, markeAnlegen: true }));
    offen.fenster.zeigen();
    await offen.ruf('anmeldung:marke', { name: 'Marke C', kurzname: 'markec' });
    assert.deepEqual(offen.s.rufe, [], 'not before the sign-in');

    const wahl = fensterAufbau({ ...zustand({ stufe: 'wahl', organisation: null, organisationen: [] }), markeAnlegen: true });
    let fertig = null;
    wahl.fenster.zeigen().then((bild) => { fertig = bild; });
    await wahl.ruf('anmeldung:marke', { name: 'Marke C', kurzname: 'markec' });
    await ruhe();
    assert.deepEqual(wahl.s.rufe, [['Marke C', 'markec']]);
    assert.equal(fertig.stufe, 'angemeldet', 'the start goes on with the new brand');
    assert.equal(wahl.fenster.offen(), true, 'and the window stays until the main window exists');
});

// ---- wiring ----

test('main, preload and page are wired for the switcher', () => {
    const main = read('main.js');
    assert.match(main, /ipcMain\.handle\('marke:zustand', \(event\) => markeFuerSeite\(vomHauptfenster\(event\) && anmeldung \? anmeldung\.marke\(\) : null\)\);/);
    assert.match(main, /ipcMain\.on\('marke:menue', \(event\) => \{\s+if \(vomHauptfenster\(event\) && anmeldung\) anmeldung\.markeMenue\(mainWindow\);/);
    const preload = read('preload.js');
    assert.match(preload, /getMarke: \(\) => ipcRenderer\.invoke\('marke:zustand'\)/);
    assert.match(preload, /markeMenue: \(\) => ipcRenderer\.send\('marke:menue'\)/);
    assert.match(preload, /onMarkeGeaendert: \(callback\) => \{\s+ipcRenderer\.on\('python-message', \(_event, message\) => \{\s+if \(message && message\.type === 'marke_geaendert'\) callback\(message\);/);
    assert.match(preload, /onMarkeStand: \(callback\) => \{\s+ipcRenderer\.on\('python-message', \(_event, message\) => \{\s+if \(message && message\.type === 'marke_stand'\) callback\(message\);/);
    const page = read('renderer', 'index.html');
    assert.match(page, /<button class="titlebar-btn marke-btn" id="marke-btn" type="button" aria-label="Marke" hidden><\/button>\s+<button class="titlebar-btn konto-btn" id="konto-btn"/);
    assert.match(page, /<script defer src="marke\.js"><\/script>/);
    const css = read('renderer', 'styles', 'titlebar.css');
    assert.match(css, /\.marke-btn\[hidden\] \{ display: none; \}/);
    assert.match(css, /\.titlebar-space\[data-marke-hinweis\]::after \{\s+content: ' · ' attr\(data-marke-hinweis\);/);
    assert.match(css, /\.titlebar-space:empty:not\(\[data-marke-hinweis\]\) \{\s+display: none;/);
    // the separator always: right after the title of the app the hint must not read as one sentence with it
    assert.doesNotMatch(css, /data-marke-hinweis\]::after \{\s+content: attr\(data-marke-hinweis\)/);
    const fensterPreload = read('anmeldefenster-preload.js');
    assert.match(fensterPreload, /markeAnlegen: \(name, kurzname\) => ipcRenderer\.invoke\('anmeldung:marke', \{ name, kurzname \}\)/);
    assert.ok(JSON.parse(read('package.json')).scripts['test:unit'].split(/\s+/).includes('marke-menue.test.js'));
});
