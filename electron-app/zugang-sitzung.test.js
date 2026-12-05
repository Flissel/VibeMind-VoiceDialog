const test = require('node:test');
const assert = require('node:assert/strict');

const { bauen, TEXT, ERNEUERN_VORHER, AUSKUNFT_ALLE, ERNEUT_NACH } = require('./zugang-sitzung');
const { gleich } = require('./rechnerstart');

const JETZT = 1_000_000;
const START = 900_000;
const ACME = { id: 'o1', slug: 'acme', name: 'Acme', admin: false };
const ZWEI = { id: 'o2', slug: 'zwei', name: 'Zwei', admin: true };
const AUS = { ok: false, art: 'nicht-erreichbar', text: '' };
const NEIN = { ok: false, art: 'abgelehnt', text: '' };

const gespeichert = (mehr = {}) => ({
    v: 1, mail: 'ada@example.invalid', access_token: 'a0', refresh_token: 'r0', expires_at: JETZT + 3600,
    rechnerstart: START, organisation: { slug: 'acme', name: 'Acme' }, bereiche: ['ideas', 'sales'], ...mehr,
});

/** Everything the session talks to, in memory and with a clock and a timer set by hand. */
function welt({ ablage = null, wahl = '' } = {}) {
    const w = {
        jetzt: JETZT, start: START, rufe: [], wecker: null, gemeldet: [], schritte: [],
        ablage, wahl, nummer: 0,
        organisationen: [ACME],
        zugang: { gesperrt: null, bereiche: ['ideas', 'sales'] },
        antwort: {}, // method name -> function giving the answer instead of the default
    };
    const sitzungAntwort = () => {
        w.nummer += 1;
        return { ok: true, access_token: `a${w.nummer}`, refresh_token: `r${w.nummer}`, expires_at: w.jetzt + 3600 };
    };
    const vorgabe = {
        anmelden: sitzungAntwort,
        erneuern: sitzungAntwort,
        abmelden: () => ({ ok: true }),
        passwort: () => ({ ok: true }),
        organisationen: () => ({ ok: true, betreiber: false, organisationen: w.organisationen }),
        zugang: (token, slug) => ({ ok: true, organisation: { id: 'o', slug }, ...w.zugang }),
    };
    const client = {};
    for (const name of Object.keys(vorgabe)) {
        client[name] = async (...args) => {
            w.rufe.push([name, ...args]);
            w.schritte.push(`ruf:${name}`);
            return (w.antwort[name] || vorgabe[name])(...args);
        };
    }
    const speicher = {
        lesen: () => (w.ablage ? JSON.parse(JSON.stringify(w.ablage)) : null),
        schreiben: (a) => { w.ablage = JSON.parse(JSON.stringify(a)); w.schritte.push(`schreiben:${a.refresh_token}`); },
        verwerfen: () => { w.ablage = null; w.schritte.push('verwerfen'); },
        wahlLesen: () => w.wahl,
        wahlSchreiben: (slug) => { w.wahl = slug; },
    };
    const zeitgeber = {
        setTimeout: (fn, ms) => { w.wecker = { fn, ms }; return w.wecker; },
        clearTimeout: (handle) => { if (w.wecker === handle) w.wecker = null; },
    };
    w.sitzung = bauen({ client, speicher, rechnerstart: { kennung: () => w.start, gleich }, uhr: () => w.jetzt, zeitgeber });
    w.sitzung.beobachten((bild) => w.gemeldet.push(bild.stufe));
    /** Lets the clock pass until the timer rings, runs the tick and waits until it is done. */
    w.tick = async () => {
        const wecker = w.wecker;
        assert.ok(wecker, 'a timer is set');
        w.jetzt += wecker.ms / 1000;
        w.wecker = null;
        wecker.fn();
        await w.sitzung.passwortAendern.call(null, 'x', 'y').catch(() => {}); // queued behind the tick: waits for it
        w.rufe = w.rufe.filter((r) => r[0] !== 'passwort');
    };
    w.namen = () => w.rufe.map((r) => r[0]);
    return w;
}

test('rule 1: nothing stored means the sign-in window', async () => {
    const w = welt();
    const bild = await w.sitzung.starten();
    assert.deepEqual(bild, { stufe: 'offen', mail: '', organisation: null, organisationen: [], bereiche: [], meldung: '', verwalten: false });
    assert.deepEqual(w.rufe, []);
    assert.equal(w.sitzung.bearer(), '');
});

test('rule 2: after a restart of the machine the sign-in is signed out and thrown away', async () => {
    const w = welt({ ablage: gespeichert({ rechnerstart: START - 5000 }) });
    const bild = await w.sitzung.starten();
    assert.equal(bild.stufe, 'offen');
    assert.equal(bild.meldung, TEXT.neustart);
    assert.deepEqual(w.rufe, [['erneuern', 'r0'], ['abmelden', 'a1']]);
    assert.equal(w.ablage, null);

    const ohneNetz = welt({ ablage: gespeichert({ rechnerstart: START - 5000 }) });
    ohneNetz.antwort.erneuern = () => AUS;
    assert.equal((await ohneNetz.sitzung.starten()).stufe, 'offen', 'thrown away even when the service cannot be told');
    assert.equal(ohneNetz.ablage, null);
});

test('rule 3: a stored sign-in that is still fresh opens the app without a renewal', async () => {
    const w = welt({ ablage: gespeichert() });
    const bild = await w.sitzung.starten();
    assert.equal(bild.stufe, 'angemeldet');
    assert.deepEqual(bild.organisation, { slug: 'acme', name: 'Acme' });
    assert.deepEqual(bild.bereiche, ['ideas', 'sales']);
    assert.deepEqual(w.namen(), ['organisationen', 'zugang']);
    assert.equal(w.sitzung.bearer(), 'a0');
});

test('rule 3: a stored sign-in close to its end is renewed first; a refusal throws it away', async () => {
    const w = welt({ ablage: gespeichert({ expires_at: JETZT + ERNEUERN_VORHER - 1 }) });
    assert.equal((await w.sitzung.starten()).stufe, 'angemeldet');
    assert.deepEqual(w.namen(), ['erneuern', 'organisationen', 'zugang']);
    assert.equal(w.sitzung.bearer(), 'a1');
    assert.equal(w.ablage.refresh_token, 'r1');

    const nein = welt({ ablage: gespeichert({ expires_at: JETZT - 10 }) });
    nein.antwort.erneuern = () => NEIN;
    const bild = await nein.sitzung.starten();
    assert.equal(bild.stufe, 'offen');
    assert.equal(bild.meldung, TEXT.abgelaufen);
    assert.equal(nein.ablage, null);
});

test('rule 3 and review focus 2: no answer at the start keeps the sign-in and lets in only while it is valid', async () => {
    const frisch = welt({ ablage: gespeichert() });
    frisch.antwort.organisationen = () => AUS;
    const bild = await frisch.sitzung.starten();
    assert.equal(bild.stufe, 'angemeldet');
    assert.deepEqual(bild.bereiche, ['ideas', 'sales'], 'the spaces of the last answer');
    assert.equal(frisch.wecker.ms, ERNEUT_NACH * 1000);
    assert.equal(frisch.ablage.refresh_token, 'r0');

    const alt = welt({ ablage: gespeichert({ expires_at: JETZT - 10 }) });
    alt.antwort.erneuern = () => AUS;
    const zu = await alt.sitzung.starten();
    assert.equal(zu.stufe, 'nicht-erreichbar');
    assert.equal(zu.meldung, TEXT.nichtErreichbar);
    assert.deepEqual(zu.bereiche, []);
    assert.equal(alt.ablage.refresh_token, 'r0', 'not thrown away');
    assert.equal(alt.sitzung.bearer(), '');

    alt.antwort.erneuern = undefined; // the service is back
    assert.equal((await alt.sitzung.erneutVersuchen()).stufe, 'angemeldet');
});

test('rule 4: an account without an organisation is signed out again', async () => {
    const w = welt();
    w.organisationen = [];
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'offen');
    assert.equal(bild.meldung, TEXT.keineOrganisation);
    assert.deepEqual(w.namen(), ['anmelden', 'organisationen', 'abmelden']);
    assert.equal(w.ablage, null);
});

test('rule 4: several organisations ask once; the choice is remembered after it worked', async () => {
    const w = welt();
    w.organisationen = [ACME, ZWEI];
    const frage = await w.sitzung.anmelden(' Ada@Example.invalid ', 'geheim');
    assert.equal(frage.stufe, 'wahl');
    assert.equal(frage.mail, 'ada@example.invalid');
    assert.deepEqual(frage.organisationen, [{ slug: 'acme', name: 'Acme' }, { slug: 'zwei', name: 'Zwei' }]);
    assert.equal(w.sitzung.bearer(), '', 'no sign-in is handed out before an organisation is chosen');
    assert.equal(w.wahl, '');

    assert.equal((await w.sitzung.organisationWaehlen('gibt-es-nicht')).stufe, 'wahl');
    const bild = await w.sitzung.organisationWaehlen('zwei');
    assert.equal(bild.stufe, 'angemeldet');
    assert.deepEqual(bild.organisation, { slug: 'zwei', name: 'Zwei' });
    assert.equal(w.wahl, 'zwei');
    assert.deepEqual(w.rufe.at(-1), ['zugang', 'a1', 'zwei']);

    const wieder = welt({ ablage: w.ablage, wahl: 'zwei' });
    wieder.organisationen = [ACME, ZWEI];
    assert.equal((await wieder.sitzung.starten()).organisation.slug, 'zwei', 'not asked again');

    const weg = welt({ ablage: w.ablage, wahl: 'frueher' });
    weg.organisationen = [ACME, ZWEI];
    assert.equal((await weg.sitzung.starten()).stufe, 'wahl', 'a remembered choice that is gone asks again');
});

test('rule 5: blocked, no member any more and no space each have their own stage', async () => {
    const gesperrt = welt();
    gesperrt.zugang = { gesperrt: { ebene: 'member', meldung: 'Bitte beim Admin melden' }, bereiche: ['ideas'] };
    const g = await gesperrt.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(g.stufe, 'gesperrt');
    assert.equal(g.meldung, 'Bitte beim Admin melden');
    assert.deepEqual(g.bereiche, []);
    assert.equal(gesperrt.sitzung.bearer(), '');
    assert.equal(gesperrt.wahl, '', 'a blocked organisation is not remembered');
    assert.equal(gesperrt.ablage.refresh_token, 'r1', 'the sign-in stays: after the block is lifted no password is needed');

    const stumm = welt();
    stumm.zugang = { gesperrt: { ebene: 'organization', meldung: '' }, bereiche: [] };
    assert.equal((await stumm.sitzung.anmelden('ada@example.invalid', 'geheim')).meldung, TEXT.gesperrt);

    const leer = welt();
    leer.zugang = { gesperrt: null, bereiche: [] };
    const l = await leer.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(l.stufe, 'kein-bereich');
    assert.equal(l.meldung, TEXT.keinBereich);

    const fremd = welt();
    fremd.antwort.zugang = () => ({ ok: false, art: 'kein-zugang', text: '' });
    const f = await fremd.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(f.stufe, 'offen');
    assert.equal(f.meldung, TEXT.keineOrganisation);
    assert.equal(fremd.ablage, null);
});

test('rule 5: a person blocked in one organisation can go back to the choice', async () => {
    const w = welt();
    w.organisationen = [ACME, ZWEI];
    await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    w.zugang = { gesperrt: { ebene: 'member', meldung: 'Pause' }, bereiche: [] };
    assert.equal((await w.sitzung.organisationWaehlen('acme')).stufe, 'gesperrt');
    assert.equal((await w.sitzung.andereOrganisation()).stufe, 'wahl');
    w.zugang = { gesperrt: null, bereiche: ['ideas'] };
    assert.equal((await w.sitzung.organisationWaehlen('zwei')).stufe, 'angemeldet');

    const eine = welt();
    eine.zugang = { gesperrt: { ebene: 'member', meldung: 'Pause' }, bereiche: [] };
    await eine.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal((await eine.sitzung.andereOrganisation()).stufe, 'gesperrt', 'with one organisation there is nothing to choose');
});

test('rule 6: a failed sign-in stays in the window with a sentence and stores nothing', async () => {
    const faelle = [
        [{ ok: false, art: 'abgelehnt', text: 'Mail-Adresse oder Passwort stimmt nicht' }, 'Mail-Adresse oder Passwort stimmt nicht'],
        [{ ok: false, art: 'abgelehnt', text: '' }, TEXT.abgelehnt],
        [{ ok: false, art: 'gebremst', text: 'Zu viele Versuche. Bitte in einigen Minuten erneut.' }, 'Zu viele Versuche. Bitte in einigen Minuten erneut.'],
        [{ ok: false, art: 'gebremst', text: '' }, TEXT.gebremst],
        [{ ok: false, art: 'ungueltig', text: '' }, TEXT.ungueltig],
        [AUS, TEXT.nichtErreichbar],
    ];
    for (const [antwort, satz] of faelle) {
        const w = welt();
        w.antwort.anmelden = () => antwort;
        const bild = await w.sitzung.anmelden('ada@example.invalid', 'falsch');
        assert.equal(bild.stufe, 'offen');
        assert.equal(bild.meldung, satz);
        assert.equal(w.ablage, null);
        assert.deepEqual(w.namen(), ['anmelden']);
    }
});

test('rule 7: the new renewal value is stored before anything else is done with the new sign-in', async () => {
    const w = welt({ ablage: gespeichert({ expires_at: JETZT + 10 }) });
    await w.sitzung.starten();
    assert.deepEqual(w.schritte.slice(0, 3), ['ruf:erneuern', 'schreiben:r1', 'ruf:organisationen']);

    const neu = welt();
    await neu.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.deepEqual(neu.schritte.slice(0, 3), ['ruf:anmelden', 'schreiben:r1', 'ruf:organisationen']);
    assert.equal(neu.ablage.rechnerstart, START);
});

test('rule 8 and review focus 3: renewals never overlap', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    w.rufe = [];
    let frei;
    w.antwort.erneuern = () => new Promise((resolve) => { frei = () => resolve({ ok: true, access_token: 'a9', refresh_token: 'r9', expires_at: w.jetzt + 3600 }); });
    w.jetzt = JETZT + 3600 + 5; // expired: both calls below need a renewal
    const eins = w.sitzung.passwortAendern('alt', 'neu');
    const zwei = w.sitzung.passwortAendern('alt', 'neu');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(w.namen(), ['erneuern'], 'the second call waits');
    frei();
    await Promise.all([eins, zwei]);
    assert.deepEqual(w.namen(), ['erneuern', 'passwort', 'passwort']);
    assert.deepEqual(w.rufe[1], ['passwort', 'a9', 'alt', 'neu']);
});

test('rule 8: a value another running app has stored is taken over instead of renewing again', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    w.rufe = [];
    w.jetzt = JETZT + 3600 - ERNEUERN_VORHER + 1; // renewal is due
    w.ablage = gespeichert({ access_token: 'a-anderer', refresh_token: 'r-anderer', expires_at: w.jetzt + 3600 });
    await w.tick();
    assert.ok(!w.namen().includes('erneuern'), 'the old value r0 is not used again');
    assert.equal(w.sitzung.bearer(), 'a-anderer');

    // the stored value belongs to somebody else: it is not taken over
    const fremd = welt({ ablage: gespeichert() });
    await fremd.sitzung.starten();
    fremd.rufe = [];
    fremd.jetzt = JETZT + 3600 - ERNEUERN_VORHER + 1;
    fremd.ablage = gespeichert({ mail: 'bea@example.invalid', access_token: 'a-bea', refresh_token: 'r-bea' });
    await fremd.tick();
    assert.deepEqual(fremd.rufe[0], ['erneuern', 'r0']);
    assert.equal(fremd.sitzung.bearer(), 'a1');
});

test('rule 9: while signed in the timer asks every minute and renews in time', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    assert.equal(w.wecker.ms, AUSKUNFT_ALLE * 1000);
    w.rufe = [];
    await w.tick();
    assert.deepEqual(w.namen(), ['zugang']);

    // shortly before the renewal is due the timer rings earlier
    w.jetzt = JETZT + 3600 - ERNEUERN_VORHER - 20 - AUSKUNFT_ALLE; // the tick below adds the minute of the timer
    w.rufe = [];
    await w.tick();
    assert.ok(w.wecker.ms <= 20_000 && w.wecker.ms >= 1000, String(w.wecker.ms));
    w.rufe = [];
    await w.tick();
    assert.deepEqual(w.namen(), ['erneuern', 'zugang'], 'renewed, then asked with the new sign-in');
    assert.deepEqual(w.rufe[1], ['zugang', 'a1', 'acme']);
});

test('rule 9: no answer changes nothing and is tried again soon', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    w.gemeldet = [];
    w.antwort.zugang = () => AUS;
    await w.tick();
    assert.equal(w.sitzung.zustand().stufe, 'angemeldet');
    assert.equal(w.wecker.ms, ERNEUT_NACH * 1000);
    assert.deepEqual(w.gemeldet, []);

    // the sign-in runs out while the service is away: still no refusal, but nothing is handed out
    w.antwort.erneuern = () => AUS;
    w.jetzt = JETZT + 3600 + 5;
    w.rufe = [];
    await w.tick();
    assert.equal(w.sitzung.zustand().stufe, 'angemeldet');
    assert.equal(w.sitzung.bearer(), '');
    assert.equal(w.ablage.refresh_token, 'r0');
    assert.ok(!w.namen().includes('zugang'), 'an expired sign-in is not sent');
    assert.equal(w.wecker.ms, ERNEUT_NACH * 1000);

    w.antwort = {}; // the service is back
    await w.tick();
    assert.equal(w.sitzung.bearer(), 'a1');
});

test('rule 9: a clear answer ends the sign-in and tells the observers', async () => {
    const faelle = [
        [(w) => { w.zugang = { gesperrt: { ebene: 'member', meldung: 'Pause' }, bereiche: [] }; }, 'gesperrt', true],
        [(w) => { w.zugang = { gesperrt: null, bereiche: [] }; }, 'kein-bereich', true],
        [(w) => { w.antwort.zugang = () => NEIN; }, 'offen', false],
        [(w) => { w.antwort.zugang = () => ({ ok: false, art: 'kein-zugang', text: '' }); }, 'offen', false],
    ];
    for (const [stellen, stufe, bleibt] of faelle) {
        const w = welt({ ablage: gespeichert() });
        await w.sitzung.starten();
        w.gemeldet = [];
        stellen(w);
        await w.tick();
        assert.equal(w.sitzung.zustand().stufe, stufe);
        assert.deepEqual(w.gemeldet, [stufe]);
        assert.equal(w.ablage !== null, bleibt, stufe);
        assert.equal(w.wecker, null, 'no timer runs when nobody is signed in');
        assert.equal(w.sitzung.bearer(), '');
    }

    const abgelehnt = welt({ ablage: gespeichert({ expires_at: JETZT + ERNEUERN_VORHER + 30 }) });
    await abgelehnt.sitzung.starten();
    abgelehnt.antwort.erneuern = () => NEIN;
    await abgelehnt.tick(); // rings when the renewal is due
    assert.equal(abgelehnt.sitzung.zustand().stufe, 'offen');
    assert.equal(abgelehnt.sitzung.zustand().meldung, TEXT.abgelaufen);
    assert.equal(abgelehnt.ablage, null);
});

test('rule 10: other spaces are taken over, stored and told to the observers', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    const bilder = [];
    w.sitzung.beobachten((bild) => bilder.push(bild.bereiche));
    w.zugang = { gesperrt: null, bereiche: ['ideas'] };
    await w.tick();
    assert.deepEqual(bilder, [['ideas']]);
    assert.deepEqual(w.ablage.bereiche, ['ideas']);
    await w.tick();
    assert.deepEqual(bilder, [['ideas']], 'the same answer again tells nobody');
});

test('rule 11: signing out tells the service, throws the sign-in away and keeps the chosen organisation', async () => {
    const w = welt({ ablage: gespeichert(), wahl: 'acme' });
    await w.sitzung.starten();
    w.rufe = [];
    await w.sitzung.abmelden();
    assert.deepEqual(w.rufe, [['abmelden', 'a0']]);
    assert.equal(w.ablage, null);
    assert.equal(w.wahl, 'acme');
    assert.equal(w.wecker, null);
    assert.equal(w.sitzung.zustand().stufe, 'offen');
    assert.equal(w.sitzung.bearer(), '');

    // an expired sign-in cannot sign out: it is renewed first so the service can end the session
    const alt = welt({ ablage: gespeichert() });
    await alt.sitzung.starten();
    alt.jetzt = JETZT + 4000;
    alt.rufe = [];
    await alt.sitzung.abmelden();
    assert.deepEqual(alt.rufe, [['erneuern', 'r0'], ['abmelden', 'a1']]);

    const ohneNetz = welt({ ablage: gespeichert() });
    await ohneNetz.sitzung.starten();
    ohneNetz.antwort.abmelden = () => AUS;
    await ohneNetz.sitzung.abmelden();
    assert.equal(ohneNetz.ablage, null, 'thrown away here even when the service cannot be told');
});

test('rule 12: the sign-in is handed out only while signed in and not expired', async () => {
    const w = welt({ ablage: gespeichert() });
    assert.equal(w.sitzung.bearer(), '');
    await w.sitzung.starten();
    assert.equal(w.sitzung.bearer(), 'a0');
    w.jetzt = JETZT + 3600;
    assert.equal(w.sitzung.bearer(), '');
});

test('rule 13: changing the password passes the answer on and changes nothing else', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    const vorher = w.sitzung.zustand();
    w.rufe = [];
    assert.deepEqual(await w.sitzung.passwortAendern('alt-1', 'neu-1'), { ok: true });
    assert.deepEqual(w.rufe, [['passwort', 'a0', 'alt-1', 'neu-1']]);
    w.antwort.passwort = () => ({ ok: false, art: 'abgelehnt', text: 'Das alte Passwort stimmt nicht' });
    assert.deepEqual(await w.sitzung.passwortAendern('falsch', 'neu-1'), { ok: false, art: 'abgelehnt', text: 'Das alte Passwort stimmt nicht' });
    assert.deepEqual(w.sitzung.zustand(), vorher);

    assert.equal((await welt().sitzung.passwortAendern('a', 'b')).ok, false, 'nobody signed in');
});

test('an observer that throws does not break the sign-in, and can be removed', async () => {
    const w = welt();
    const stufen = [];
    w.sitzung.beobachten(() => { throw new Error('kaputt'); });
    const weg = w.sitzung.beobachten((bild) => stufen.push(bild.stufe));
    assert.equal((await w.sitzung.anmelden('ada@example.invalid', 'geheim')).stufe, 'angemeldet');
    assert.deepEqual(stufen, ['angemeldet']);
    weg();
    await w.sitzung.abmelden();
    assert.deepEqual(stufen, ['angemeldet']);
});

test('the password is kept nowhere', async () => {
    const w = welt();
    await w.sitzung.anmelden('ada@example.invalid', 'streng-geheim-9');
    assert.ok(!JSON.stringify(w.ablage).includes('streng-geheim-9'));
    assert.ok(!JSON.stringify(w.sitzung.zustand()).includes('streng-geheim-9'));
});

test('verwalten: Betreiber, nicht Admin der gewaehlten Organisation', async () => {
    const w = welt();
    w.antwort.organisationen = () => ({ ok: true, betreiber: true, organisationen: [ACME] });
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'angemeldet');
    assert.equal(bild.verwalten, true);
    assert.equal(w.sitzung.zustand().verwalten, true);
});

test('verwalten: Admin der gewaehlten Organisation', async () => {
    const w = welt();
    w.organisationen = [ZWEI];
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'angemeldet');
    assert.deepEqual(bild.organisation, { slug: 'zwei', name: 'Zwei' });
    assert.equal(bild.verwalten, true);
});

test('verwalten: nur Mitglied', async () => {
    const w = welt();
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'angemeldet');
    assert.equal(bild.verwalten, false);
});

test('verwalten: Admin einer anderen Organisation als der gewaehlten', async () => {
    const w = welt({ wahl: 'acme' });
    w.organisationen = [ACME, ZWEI];
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'angemeldet');
    assert.deepEqual(bild.organisation, { slug: 'acme', name: 'Acme' });
    assert.equal(bild.verwalten, false);
});

test('verwalten: Stufe wahl', async () => {
    const w = welt();
    w.antwort.organisationen = () => ({ ok: true, betreiber: true, organisationen: [ACME, ZWEI] });
    const bild = await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    assert.equal(bild.stufe, 'wahl');
    assert.equal(bild.verwalten, false);
});

test('verwalten: Start ohne Antwort mit gespeicherter Anmeldung', async () => {
    const w = welt({ ablage: gespeichert() });
    w.antwort.organisationen = () => AUS;
    const bild = await w.sitzung.starten();
    assert.equal(bild.stufe, 'angemeldet');
    assert.equal(bild.verwalten, false);
});

test('verwalten: Betreiber wird beim Abmelden und neuen Anmelden vergessen', async () => {
    const w = welt();
    w.antwort.organisationen = () => ({ ok: true, betreiber: true, organisationen: [ACME] });
    assert.equal((await w.sitzung.anmelden('ada@example.invalid', 'geheim')).verwalten, true);
    await w.sitzung.abmelden();
    assert.equal(w.sitzung.zustand().verwalten, false);

    // a second person without the role: the flag of the first one does not carry over
    await w.sitzung.anmelden('ada@example.invalid', 'geheim');
    w.antwort.organisationen = () => ({ ok: true, betreiber: false, organisationen: [ACME] });
    const zweite = await w.sitzung.anmelden('ben@example.invalid', 'geheim');
    assert.equal(zweite.stufe, 'angemeldet');
    assert.equal(zweite.verwalten, false);

    // a new start without an answer does not keep an operator flag from earlier in this run
    w.antwort.organisationen = () => ({ ok: true, betreiber: true, organisationen: [ACME] });
    assert.equal((await w.sitzung.anmelden('ada@example.invalid', 'geheim')).verwalten, true);
    w.antwort.organisationen = () => AUS;
    const ohne = await w.sitzung.erneutVersuchen();
    assert.equal(ohne.stufe, 'angemeldet');
    assert.equal(ohne.verwalten, false);
});

test('stopping clears the timer', async () => {
    const w = welt({ ablage: gespeichert() });
    await w.sitzung.starten();
    assert.ok(w.wecker);
    w.sitzung.stoppen();
    assert.equal(w.wecker, null);
});
