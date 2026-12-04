const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DATEI, WAHL, bauen } = require('./zugang-speicher');

const ANMELDUNG = Object.freeze({
    v: 1, mail: 'ada@example.invalid', access_token: 'aaa.bbb.ccc', refresh_token: 'rrr-erneuern-wert',
    expires_at: 2_000_000_000, rechnerstart: 995_000, organisation: { slug: 'acme', name: 'Acme' }, bereiche: ['ideas', 'sales'],
});

/** Stands in for the operating system: turns the bytes around, so the file is not the plain text. */
function falscherTresor({ da = true } = {}) {
    return {
        isEncryptionAvailable: () => da,
        encryptString: (text) => Buffer.from(Buffer.from(text, 'utf8').reverse()),
        decryptString: (bytes) => Buffer.from(bytes).reverse().toString('utf8'),
    };
}

function ordner(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-zugang-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return path.join(dir, 'zugang'); // does not exist yet: writing has to create it
}

test('what is written is read again, and the file holds no plain text', (t) => {
    const dir = ordner(t);
    const speicher = bauen({ safeStorage: falscherTresor(), ordner: dir });
    assert.equal(speicher.lesen(), null);
    speicher.schreiben(ANMELDUNG);
    assert.deepEqual(speicher.lesen(), ANMELDUNG);
    assert.deepEqual(bauen({ safeStorage: falscherTresor(), ordner: dir }).lesen(), ANMELDUNG, 'a new start reads it too');

    const roh = fs.readFileSync(path.join(dir, DATEI)).toString('latin1');
    for (const wert of ['rrr-erneuern-wert', 'aaa.bbb.ccc', 'ada@example.invalid']) assert.ok(!roh.includes(wert), wert);
    assert.deepEqual(fs.readdirSync(dir), [DATEI], 'no temporary file is left');
});

test('unknown fields are not kept and an incomplete sign-in is not written', (t) => {
    const speicher = bauen({ safeStorage: falscherTresor(), ordner: ordner(t) });
    speicher.schreiben({ ...ANMELDUNG, passwort: 'darf-nie-hinein', organisation: { slug: 'acme', name: 'Acme', mehr: 1 } });
    assert.deepEqual(speicher.lesen(), ANMELDUNG);
    for (const kaputt of [{ ...ANMELDUNG, v: 2 }, { ...ANMELDUNG, refresh_token: '' }, { ...ANMELDUNG, expires_at: '5' },
        { ...ANMELDUNG, bereiche: 'ideas' }, { ...ANMELDUNG, rechnerstart: NaN }, { ...ANMELDUNG, organisation: { name: 'A' } }, null]) {
        assert.throws(() => speicher.schreiben(kaputt));
    }
    assert.deepEqual(speicher.lesen(), ANMELDUNG, 'the old sign-in is still there');
    speicher.schreiben({ ...ANMELDUNG, organisation: null, bereiche: [] });
    assert.equal(speicher.lesen().organisation, null);
});

test('throwing it away removes the file; doing it twice is fine', (t) => {
    const dir = ordner(t);
    const speicher = bauen({ safeStorage: falscherTresor(), ordner: dir });
    speicher.verwerfen(); // nothing there yet
    speicher.schreiben(ANMELDUNG);
    speicher.verwerfen();
    assert.equal(speicher.lesen(), null);
    assert.deepEqual(fs.readdirSync(dir), []);
    speicher.verwerfen();
});

test('a damaged or foreign file means "not signed in" and never throws', (t) => {
    const dir = ordner(t);
    const speicher = bauen({ safeStorage: falscherTresor(), ordner: dir });
    speicher.schreiben(ANMELDUNG);
    const datei = path.join(dir, DATEI);

    fs.writeFileSync(datei, 'kein json nach dem entschluesseln');
    assert.equal(speicher.lesen(), null);

    fs.writeFileSync(datei, falscherTresor().encryptString(JSON.stringify({ ...ANMELDUNG, v: 7 })));
    assert.equal(speicher.lesen(), null);

    fs.writeFileSync(datei, falscherTresor().encryptString(JSON.stringify({ v: 1, mail: 'a@example.invalid' })));
    assert.equal(speicher.lesen(), null);

    speicher.schreiben(ANMELDUNG);
    const fremd = bauen({ safeStorage: { ...falscherTresor(), decryptString() { throw new Error('another user'); } }, ordner: dir });
    assert.equal(fremd.lesen(), null);
});

test('without encryption nothing is written; the sign-in lasts for this run only', (t) => {
    const dir = ordner(t);
    const speicher = bauen({ safeStorage: falscherTresor({ da: false }), ordner: dir });
    assert.equal(speicher.verschluesselt(), false);
    speicher.schreiben(ANMELDUNG);
    assert.deepEqual(speicher.lesen(), ANMELDUNG);
    assert.ok(!fs.existsSync(path.join(dir, DATEI)));
    assert.equal(bauen({ safeStorage: falscherTresor({ da: false }), ordner: dir }).lesen(), null, 'a new start has nothing');
    speicher.verwerfen();
    assert.equal(speicher.lesen(), null);

    const kaputt = bauen({ safeStorage: { isEncryptionAvailable() { throw new Error('not ready'); } }, ordner: dir });
    assert.equal(kaputt.verschluesselt(), false);
    assert.equal(bauen({ safeStorage: null, ordner: dir }).lesen(), null);
});

test('the chosen organisation is kept apart from the sign-in and survives throwing it away', (t) => {
    const dir = ordner(t);
    const speicher = bauen({ safeStorage: falscherTresor(), ordner: dir });
    assert.equal(speicher.wahlLesen(), '');
    speicher.wahlSchreiben('acme');
    speicher.schreiben(ANMELDUNG);
    speicher.verwerfen();
    assert.equal(speicher.wahlLesen(), 'acme');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, WAHL), 'utf8')), { organisation: 'acme' });

    for (const inhalt of ['kein json', '{"organisation": 5}', '{"organisation": "Mit Leer"}', '{}', '[]']) {
        fs.writeFileSync(path.join(dir, WAHL), inhalt);
        assert.equal(speicher.wahlLesen(), '', inhalt);
    }
    speicher.wahlSchreiben('acme');
    speicher.wahlSchreiben(''); // forgets the choice
    assert.equal(speicher.wahlLesen(), '');
    assert.ok(!fs.existsSync(path.join(dir, WAHL)));
});
