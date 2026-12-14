const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { bauen, OPTIONEN } = require('./anmeldefenster');
const { ansicht, passwortFehler, starten } = require('./renderer/anmeldung');

const read = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), 'utf8');

/** The parts of Electron the window uses, recording what is done with them. */
function fakeElectron() {
    const e = { fenster: [], handler: {}, lauscher: {} };
    e.BrowserWindow = class {
        constructor(options) {
            this.options = options;
            this.ereignisse = {};
            this.zerstoert = false;
            this.gezeigt = false;
            this.gesendet = [];
            this.webContents = {
                ereignisse: {},
                on: (name, fn) => { this.webContents.ereignisse[name] = fn; },
                setWindowOpenHandler: (fn) => { this.webContents.oeffnen = fn; },
                send: (...args) => this.gesendet.push(args),
            };
            e.fenster.push(this);
        }
        on(name, fn) { this.ereignisse[name] = fn; }
        once(name, fn) { this.ereignisse[name] = fn; }
        show() { this.gezeigt = true; }
        loadFile(file) { this.datei = file; }
        isDestroyed() { return this.zerstoert; }
        destroy() { if (this.zerstoert) return; this.zerstoert = true; if (this.ereignisse.closed) this.ereignisse.closed(); }
        close() { this.destroy(); }
    };
    e.ipcMain = { handle: (kanal, fn) => { e.handler[kanal] = fn; }, on: (kanal, fn) => { e.lauscher[kanal] = fn; } };
    return e;
}

function fakeSitzung(stufe = 'offen') {
    const s = { rufe: [], beobachter: [], bild: { stufe, mail: '', organisation: null, organisationen: [], bereiche: [], meldung: '' } };
    const setze = (neu) => { s.bild = { ...s.bild, stufe: neu }; for (const fn of s.beobachter) fn(s.bild); return s.bild; };
    s.setze = setze;
    s.zustand = () => s.bild;
    s.beobachten = (fn) => { s.beobachter.push(fn); return () => {}; };
    s.anmelden = async (mail, passwort) => { s.rufe.push(['anmelden', mail, passwort]); return setze(passwort === 'richtig-richtig' ? 'angemeldet' : 'offen'); };
    s.organisationWaehlen = async (slug) => { s.rufe.push(['organisation', slug]); return setze('angemeldet'); };
    s.andereOrganisation = async () => { s.rufe.push(['andere']); return setze('wahl'); };
    s.erneutVersuchen = async () => { s.rufe.push(['erneut']); return s.bild; };
    s.abmelden = async () => { s.rufe.push(['abmelden']); setze('offen'); };
    s.passwortAendern = async (alt, neu) => { s.rufe.push(['passwort', alt, neu]); return alt === 'altes-passwort' ? { ok: true } : { ok: false, art: 'abgelehnt', text: 'Das alte Passwort stimmt nicht' }; };
    return s;
}

function aufbau(stufe) {
    const e = fakeElectron();
    const sitzung = fakeSitzung(stufe);
    const fenster = bauen({ BrowserWindow: e.BrowserWindow, ipcMain: e.ipcMain, sitzung, pfad: __dirname });
    const ruf = (kanal, daten, sender) => e.handler[kanal]({ sender: sender || e.fenster.at(-1).webContents }, daten);
    return { e, sitzung, fenster, ruf };
}

test('the window is small, sandboxed and loads only its own page', () => {
    const { e, fenster } = aufbau();
    fenster.zeigen();
    const win = e.fenster[0];
    assert.equal(win.options.width, 420);
    assert.equal(win.options.height, 560);
    assert.equal(win.options.resizable, false);
    assert.equal(win.options.backgroundColor, '#050510');
    assert.equal(win.options.parent, undefined);
    assert.deepEqual(win.options.webPreferences, {
        preload: path.join(__dirname, 'anmeldefenster-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
    });
    assert.equal(win.datei, path.join(__dirname, 'renderer', 'anmeldung.html'));
    assert.ok(fs.existsSync(win.datei) && fs.existsSync(win.options.webPreferences.preload));
    assert.equal(OPTIONEN.show, false);
    win.ereignisse['ready-to-show']();
    assert.equal(win.gezeigt, true);
});

test('the page cannot navigate away and cannot open windows', () => {
    const { e, fenster } = aufbau();
    fenster.zeigen();
    const contents = e.fenster[0].webContents;
    let verhindert = false;
    contents.ereignisse['will-navigate']({ preventDefault: () => { verhindert = true; } });
    assert.equal(verhindert, true);
    assert.deepEqual(contents.oeffnen({ url: 'https://example.invalid/' }), { action: 'deny' });
});

test('only the sign-in window itself may use its channels', async () => {
    const { e, sitzung, fenster, ruf } = aufbau();
    const kanaele = ['anmeldung:zustand', 'anmeldung:anmelden', 'anmeldung:organisation', 'anmeldung:andere', 'anmeldung:erneut', 'anmeldung:abmelden', 'anmeldung:passwort', 'anmeldung:marke'];
    assert.deepEqual(Object.keys(e.handler).sort(), [...kanaele].sort());
    for (const kanal of kanaele) await assert.rejects(ruf(kanal, { mail: 'a@example.invalid', passwort: 'x' }, {}), /nicht erlaubt/, 'no window open: ' + kanal);
    fenster.zeigen();
    const fremd = { id: 'main page' };
    for (const kanal of kanaele) await assert.rejects(ruf(kanal, { mail: 'a@example.invalid', passwort: 'x', slug: 'acme', alt: 'a', neu: 'b' }, fremd), /nicht erlaubt/, kanal);
    assert.deepEqual(sitzung.rufe, []);

    e.lauscher['anmeldung:schliessen']({ sender: fremd });
    assert.equal(fenster.offen(), true, 'another page cannot close it either');
    e.lauscher['anmeldung:schliessen']({ sender: e.fenster[0].webContents });
    assert.equal(fenster.offen(), false);
});

test('mail and password go to the session only when they could be real', async () => {
    const { sitzung, fenster, ruf } = aufbau();
    fenster.zeigen();
    const schlecht = [{}, { mail: '', passwort: 'x' }, { mail: 'a@example.invalid', passwort: '' }, { mail: 'a', passwort: 'x' },
        { mail: 'a@example.invalid', passwort: 5 }, { mail: 'x'.repeat(321), passwort: 'x' }, { mail: 'a@example.invalid', passwort: 'x'.repeat(1025) }, null, 'text'];
    for (const daten of schlecht) {
        const antwort = await ruf('anmeldung:anmelden', daten);
        assert.equal(antwort.hinweis, 'Bitte Mail-Adresse und Passwort eingeben.');
        assert.equal(antwort.zustand.stufe, 'offen');
    }
    assert.deepEqual(sitzung.rufe, []);

    const nein = await ruf('anmeldung:anmelden', { mail: 'ada@example.invalid', passwort: 'falsch' });
    assert.equal(nein.zustand.stufe, 'offen');
    assert.deepEqual(sitzung.rufe, [['anmelden', 'ada@example.invalid', 'falsch']]);
});

test('zeigen resolves as soon as somebody is signed in, and the window stays open until it is closed from outside', async () => {
    const { e, fenster, ruf } = aufbau();
    let fertig = null;
    fenster.zeigen().then((bild) => { fertig = bild; });
    await ruf('anmeldung:anmelden', { mail: 'ada@example.invalid', passwort: 'richtig-richtig' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fertig.stufe, 'angemeldet');
    assert.equal(fenster.offen(), true, 'review focus 1: still open, the main window does not exist yet');
    assert.deepEqual(e.fenster[0].gesendet.at(-1)[0], 'anmeldung:geaendert');
    fenster.schliessen();
    assert.equal(fenster.offen(), false);
    fenster.schliessen(); // twice is fine
});

test('closing the window without signing in resolves with the state as it is', async () => {
    const { e, fenster } = aufbau();
    const lauf = fenster.zeigen();
    e.fenster[0].close();
    assert.equal((await lauf).stufe, 'offen');
    assert.equal(fenster.offen(), false);
});

test('somebody already signed in: zeigen resolves at once', async () => {
    const { fenster } = aufbau('angemeldet');
    assert.equal((await fenster.zeigen()).stufe, 'angemeldet');
});

test('changing the password: its own mode, as a child of the main window, and nothing else works there', async () => {
    const { e, sitzung, fenster, ruf } = aufbau('angemeldet');
    const haupt = { id: 'main window' };
    let fertig = false;
    fenster.zeigen('passwort', haupt).then(() => { fertig = true; });
    assert.equal(e.fenster[0].options.parent, haupt);
    assert.equal(e.fenster[0].options.modal, true);
    assert.equal((await ruf('anmeldung:zustand')).modus, 'passwort');

    assert.equal((await ruf('anmeldung:passwort', { alt: '', neu: 'neues-passwort-1' })).hinweis, 'Bitte beide Passwörter eingeben.');
    const nein = await ruf('anmeldung:passwort', { alt: 'falsch', neu: 'neues-passwort-1' });
    assert.equal(nein.hinweis, 'Das alte Passwort stimmt nicht');
    assert.equal(nein.geaendert, undefined);
    const ja = await ruf('anmeldung:passwort', { alt: 'altes-passwort', neu: 'neues-passwort-1' });
    assert.equal(ja.geaendert, true);

    sitzung.rufe = [];
    await ruf('anmeldung:abmelden');
    await ruf('anmeldung:anmelden', { mail: 'ada@example.invalid', passwort: 'richtig-richtig' });
    await ruf('anmeldung:organisation', { slug: 'acme' });
    assert.deepEqual(sitzung.rufe, [], 'in this mode nobody is signed out or in');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fertig, false, 'stays open until the person closes it');
    e.fenster[0].close();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fertig, true);

    // and the other way round: no password change from the sign-in mode
    const anders = aufbau();
    anders.fenster.zeigen();
    await anders.ruf('anmeldung:passwort', { alt: 'altes-passwort', neu: 'neues-passwort-1' });
    assert.deepEqual(anders.sitzung.rufe, []);
});

test('the page allows only its own script and stylesheet', () => {
    const page = read('renderer', 'anmeldung.html');
    const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self'");
    assert.deepEqual([...page.matchAll(/<script[^>]*>/g)].map((m) => m[0]), ['<script src="anmeldung.js">']);
    assert.deepEqual([...page.matchAll(/<link[^>]*>/g)].map((m) => m[0]), ['<link rel="stylesheet" href="styles/anmeldung.css">']);
    assert.doesNotMatch(page, /style=|onclick=|https?:\/\//);
    assert.ok(fs.existsSync(path.join(__dirname, 'renderer', 'styles', 'anmeldung.css')));
});

test('the preload runs in the sandbox and gives the page its own calls only', () => {
    const exposed = [];
    const sent = [];
    const electron = {
        contextBridge: { exposeInMainWorld: (name, api) => exposed.push({ name, api }) },
        ipcRenderer: { invoke: (...args) => { sent.push(args); }, send: (...args) => { sent.push(args); }, on: () => {} },
    };
    const sandboxRequire = (request) => {
        if (request === 'electron') return electron;
        throw new Error(`module not found: ${request}`);
    };
    vm.runInContext(read('anmeldefenster-preload.js'), vm.createContext({ require: sandboxRequire }), { filename: 'anmeldefenster-preload.js' });
    assert.equal(exposed.length, 1);
    assert.equal(exposed[0].name, 'anmeldung');
    assert.deepEqual(Object.keys(exposed[0].api).sort(),
        ['abmelden', 'andereOrganisation', 'anmelden', 'beiAenderung', 'erneut', 'markeAnlegen', 'organisation', 'passwort', 'schliessen', 'zustand']);
    exposed[0].api.anmelden('ada@example.invalid', 'geheim');
    exposed[0].api.passwort('alt', 'neu');
    // the objects come from the other context, so compare what they hold, not their prototype
    assert.deepEqual(JSON.parse(JSON.stringify(sent)),
        [['anmeldung:anmelden', { mail: 'ada@example.invalid', passwort: 'geheim' }], ['anmeldung:passwort', { alt: 'alt', neu: 'neu' }]]);
});

test('what the window shows for each stage', () => {
    const namen = (bild) => ({ titel: bild.titel, felder: bild.felder.map((f) => f.name), knoepfe: bild.knoepfe.map((k) => k.label), meldung: bild.meldung });
    assert.deepEqual(namen(ansicht({ stufe: 'offen', meldung: '' }, 'anmelden')),
        { titel: 'Anmelden', felder: ['mail', 'passwort'], knoepfe: ['Anmelden'], meldung: '' });
    assert.deepEqual(namen(ansicht({ stufe: 'offen', meldung: 'Mail-Adresse oder Passwort stimmt nicht' }, 'anmelden')).meldung, 'Mail-Adresse oder Passwort stimmt nicht');

    const zwei = [{ slug: 'acme', name: 'Acme' }, { slug: 'zwei', name: 'Zwei' }];
    const wahl = ansicht({ stufe: 'wahl', organisationen: zwei, meldung: '' }, 'anmelden');
    assert.deepEqual(wahl.liste, zwei);
    assert.deepEqual(namen(wahl), { titel: 'Organisation wählen', felder: [], knoepfe: ['Abmelden'], meldung: '' });

    assert.deepEqual(namen(ansicht({ stufe: 'gesperrt', organisationen: [zwei[0]], meldung: 'Pause' }, 'anmelden')),
        { titel: 'Zugang gesperrt', felder: [], knoepfe: ['Erneut versuchen', 'Abmelden'], meldung: 'Pause' });
    assert.deepEqual(namen(ansicht({ stufe: 'gesperrt', organisationen: zwei, meldung: 'Pause' }, 'anmelden')).knoepfe,
        ['Erneut versuchen', 'Andere Organisation', 'Abmelden']);
    assert.deepEqual(namen(ansicht({ stufe: 'kein-bereich', organisationen: zwei, meldung: 'Für dieses Konto ist kein Bereich freigegeben.' }, 'anmelden')).knoepfe,
        ['Erneut versuchen', 'Andere Organisation', 'Abmelden']);
    assert.deepEqual(namen(ansicht({ stufe: 'nicht-erreichbar', meldung: 'Der Zugangsdienst antwortet nicht.' }, 'anmelden')),
        { titel: 'Zugangsdienst nicht erreichbar', felder: [], knoepfe: ['Erneut versuchen', 'Abmelden'], meldung: 'Der Zugangsdienst antwortet nicht.' });

    const drin = ansicht({ stufe: 'angemeldet', meldung: '' }, 'anmelden');
    assert.deepEqual(namen(drin), { titel: 'Angemeldet', felder: [], knoepfe: [], meldung: 'VibeMind wird geöffnet …' });
    assert.equal(drin.ruhig, true);

    assert.deepEqual(namen(ansicht({ stufe: 'angemeldet' }, 'passwort')),
        { titel: 'Passwort ändern', felder: ['alt', 'neu', 'neu2'], knoepfe: ['Passwort ändern', 'Schließen'], meldung: '' });
    assert.deepEqual(namen(ansicht({ stufe: 'offen' }, 'kein-ziel')),
        { titel: 'Anmeldung nicht möglich', felder: [], knoepfe: ['Beenden'], meldung: 'Kein Zugangsdienst eingestellt.' });
    assert.equal(ansicht(undefined, 'anmelden').titel, 'Anmelden');

    for (const feld of [...ansicht({ stufe: 'offen' }, 'anmelden').felder, ...ansicht({}, 'passwort').felder]) {
        if (feld.name !== 'mail') assert.equal(feld.typ, 'password', feld.name);
    }
});

test('a new password is sent only when both entries agree', () => {
    assert.equal(passwortFehler('alt-passwort', 'neues-passwort-1', 'neues-passwort-1'), '');
    assert.match(passwortFehler('alt-passwort', 'neues-passwort-1', 'neues-passwort-2'), /nicht gleich/);
    assert.match(passwortFehler('', 'a', 'a'), /alle drei/);
    assert.match(passwortFehler('a', '', ''), /alle drei/);
    assert.match(passwortFehler('gleich-gleich', 'gleich-gleich', 'gleich-gleich'), /unterscheiden/);
});

/** A document small enough to follow what the page script does with it. */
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
    const doc = {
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
    return doc;
}

const ruhe = () => new Promise((resolve) => setImmediate(resolve));

test('the page empties the password after every try and keeps the mail address', async () => {
    const doc = fakeDoc();
    const rufe = [];
    const offen = { modus: 'anmelden', zustand: { stufe: 'offen', meldung: 'Mail-Adresse oder Passwort stimmt nicht' } };
    const bridge = {
        zustand: async () => ({ modus: 'anmelden', zustand: { stufe: 'offen', meldung: '' } }),
        anmelden: async (mail, passwort) => { rufe.push([mail, passwort]); return offen; },
        beiAenderung() {}, schliessen() {},
    };
    starten(doc, bridge);
    await ruhe();
    assert.equal(doc.byId.titel.textContent, 'Anmelden');
    doc.getElementById('feld-mail').value = 'ada@example.invalid';
    doc.getElementById('feld-passwort').value = 'falsch-falsch';
    doc.byId.formular.listeners.submit({ preventDefault() {} });
    await ruhe();
    assert.deepEqual(rufe, [['ada@example.invalid', 'falsch-falsch']]);
    assert.equal(doc.getElementById('feld-passwort').value, '');
    assert.equal(doc.getElementById('feld-mail').value, 'ada@example.invalid');
    assert.equal(doc.byId.meldung.textContent, 'Mail-Adresse oder Passwort stimmt nicht');
});

test('the page does not send two new passwords that differ, and empties the fields', async () => {
    const doc = fakeDoc();
    const rufe = [];
    const bridge = {
        zustand: async () => ({ modus: 'passwort', zustand: { stufe: 'angemeldet', meldung: '' } }),
        passwort: async (alt, neu) => { rufe.push([alt, neu]); return { modus: 'passwort', zustand: { stufe: 'angemeldet' }, geaendert: true }; },
        beiAenderung() {}, schliessen() {},
    };
    starten(doc, bridge);
    await ruhe();
    assert.equal(doc.byId.titel.textContent, 'Passwort ändern');
    const setze = (alt, neu, neu2) => {
        doc.getElementById('feld-alt').value = alt;
        doc.getElementById('feld-neu').value = neu;
        doc.getElementById('feld-neu2').value = neu2;
    };
    setze('altes-passwort', 'neues-passwort-1', 'neues-passwort-2');
    doc.byId.formular.listeners.submit({ preventDefault() {} });
    await ruhe();
    assert.deepEqual(rufe, []);
    assert.match(doc.byId.meldung.textContent, /nicht gleich/);
    assert.equal(doc.getElementById('feld-neu').value, '');

    setze('altes-passwort', 'neues-passwort-1', 'neues-passwort-1');
    doc.byId.formular.listeners.submit({ preventDefault() {} });
    await ruhe();
    assert.deepEqual(rufe, [['altes-passwort', 'neues-passwort-1']]);
    assert.equal(doc.byId.meldung.textContent, 'Das Passwort ist geändert.');
    assert.equal(doc.getElementById('feld-alt').value, '');
});
