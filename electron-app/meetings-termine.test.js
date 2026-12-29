/** Die kommenden Termine aus Sales: holen, prüfen, merken. Kanäle und Blatt stehen in meetings-blatt.test.js. Alle Adressen, Namen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const test = require('node:test');

const { TERMIN_STAENDE, TermineListe } = require('./meetings-termine');
const { leereListe } = require('./sales-liste');

const S = 'https://sales.example.test';
const ID = '3f2b8c1e-0a4d-5c6b-9e7f-1234567890ab';
const ID2 = '00000000-1111-5222-8333-444444444444';
const TERMIN = {
  kennung: ID, titel: 'Erstgespräch', beginn: '2026-12-31T22:30:00+00:00', ende: '2027-01-01T00:15:00+00:00', stand: 'kommt', ziel: '/termine/abc123%40kalender.example.test',
};
const { ziel: _ziel, ...GEZEIGT } = TERMIN;
const daten = (eintraege, mehr = {}) => ({ eintraege, gesamt: eintraege.length, unvollstaendig: false, ...mehr });
const gut = (d) => ({ url: `${S}/`, origins: [S], code: 200, koepfe: {}, daten: d });

function liste(...antworten) {
  const log = [];
  const gelesen = [];
  const l = new TermineListe({
    logger: { warn: (t) => log.push(t) },
    lesen: async (pfad) => { gelesen.push(pfad); return antworten.length > 1 ? antworten.shift() : antworten[0]; },
  });
  return { l, log, gelesen };
}

test('eine gute Liste: Rowboat bekommt Kennung, Titel, Zeiten und Stand, den Weg merkt sich nur die App', async () => {
  const live = { ...TERMIN, kennung: ID2, stand: 'laeuft', ziel: '/termine/x_1%40y/live' };
  const { l, gelesen, log } = liste(gut(daten([live, TERMIN], { gesamt: 60, unvollstaendig: true })));
  assert.equal(l.ziel(ID), null, 'vor dem ersten Holen kennt sie nichts');
  const antwort = await l.holen();
  assert.deepEqual(antwort, { stand: 'da', eintraege: [{ ...GEZEIGT, kennung: ID2, stand: 'laeuft' }, GEZEIGT], gesamt: 60, unvollstaendig: true });
  assert.doesNotMatch(JSON.stringify(antwort), /ziel|\/termine|%40|example/);
  assert.deepEqual([gelesen, l.ziel(ID), l.ziel(ID2), log], [['/termine/kommende.json'], TERMIN.ziel, live.ziel, []]);
});

test('jeder Stand aus der Tabelle, sonst keiner', async () => {
  assert.deepEqual([...TERMIN_STAENDE], ['laeuft', 'pausiert', 'wartet', 'kommt', 'ohne-bot', 'kein-link', 'ohne-aufnahme', 'beendet', 'pruefen']);
  for (const stand of TERMIN_STAENDE) {
    const antwort = await liste(gut(daten([{ ...TERMIN, stand }]))).l.holen();
    assert.deepEqual([antwort.eintraege, antwort.unvollstaendig], [[{ ...GEZEIGT, stand }], false], stand);
  }
});

test('jedes Feld wird geprüft: Unbrauchbares fällt weg, die übrigen bleiben, und die Liste gilt als unvollständig', async () => {
  const schlecht = [
    null, 'x', [],
    ...['7', '', ID.toUpperCase(), `${ID}0`, `${ID}\n`, 'entwurf-1', [ID], null].map((kennung) => ({ ...TERMIN, kennung })),
    ...['', ' \u202e\u0007 ', null, 7].map((titel) => ({ ...TERMIN, titel })),
    ...['', 'da', 'Laeuft', 'unbekannt', 'constructor', null, undefined, ['laeuft']].map((stand) => ({ ...TERMIN, stand })),
    ...['beginn', 'ende'].flatMap((feld) => ['heute', '2026-12-31', '2026-12-31T22:30:00', '2026-99-31T22:30:00Z', null, undefined, 1767220200000].map((zeit) => ({ ...TERMIN, [feld]: zeit }))),
    ...['/termine', '/termine/', '/termine/kommende.json', '/termine/live.js', '/termine/a/b', '/termine/a%2fb', '/termine/a%2Eb', '/termine/a?x=1', '/termine/a/bilder.json', '/kontakte/1', '/login',
      `/mitschriften/blatt?kennung=${ID}&seite=bericht`, 'termine/a', `${S}/termine/a`, '//fremd.example.test/termine/a', 'https://fremd.example.test/termine/a', 'javascript:alert(1)', '', null].map((ziel) => ({ ...TERMIN, ziel })),
  ];
  for (const e of schlecht) {
    const { l } = liste(gut(daten([e, { ...TERMIN, kennung: ID2 }])));
    const antwort = await l.holen();
    assert.deepEqual([antwort.stand, antwort.eintraege.map((x) => x.kennung), antwort.gesamt, antwort.unvollstaendig, l.ziel(ID)], ['da', [ID2], 2, true, null], JSON.stringify(e));
  }
});

test('Titel in einer Zeile, höchstens 120 Zeichen; Absagen sind ein Wort, das Protokoll nennt nur dieses', async () => {
  const [e] = (await liste(gut(daten([{ ...TERMIN, titel: ` Erst\n\u202egespräch ${'x'.repeat(200)}` }]))).l.holen()).eintraege;
  assert.deepEqual([e.titel.startsWith('Erst gespräch xxx'), e.titel.length], [true, 120]);
  const { l, log } = liste({ url: `${S}/`, origins: [S], code: 404, koepfe: {} });
  assert.deepEqual(await l.holen(), leereListe('veraltet'), 'ein Sales, das die Liste noch nicht kennt');
  await l.holen();
  assert.deepEqual(log, ['[Termine] veraltet']);
});
