/** Was die Listen aus Sales gemeinsam haben, an einer erfundenen Liste. Den ganzen Weg prüfen freigaben-liste.test.js und meetings-termine.test.js. */
const assert = require('node:assert/strict');
const test = require('node:test');

const { SalesListe, anzeigeText, istZeitpunkt, leereListe, zielPruefen } = require('./sales-liste');

const S = 'https://sales.example.test';
const gut = (eintraege, mehr = {}) => ({ url: `${S}/`, origins: [S], code: 200, koepfe: {}, daten: { eintraege, gesamt: eintraege.length, unvollstaendig: false, ...mehr } });

function liste(...antworten) {
  const log = [];
  const gelesen = [];
  const l = new SalesListe({
    pfad: '/dinge/offen.json', name: 'Dinge', logger: { warn: (t) => log.push(t) },
    eintragPruefen: (roh, dienst) => (roh.gut ? { eintrag: { kennung: roh.kennung }, ziel: `${dienst.url}${roh.kennung}` } : null),
    lesen: async (pfad) => { gelesen.push(pfad); const a = antworten.length > 1 ? antworten.shift() : antworten[0]; return typeof a === 'function' ? a() : a; },
  });
  return { l, log, gelesen };
}

test('holt ihren Pfad, prüft jeden Eintrag mit der eigenen Regel und merkt sich nur die Wege der guten', async () => {
  const { l, gelesen, log } = liste(gut([{ gut: true, kennung: 'a' }, { gut: false, kennung: 'b' }, { gut: true, kennung: 'a' }]), { stand: 'kein-zugang' });
  assert.deepEqual(await l.holen(), { stand: 'da', eintraege: [{ kennung: 'a' }], gesamt: 3, unvollstaendig: true });
  assert.deepEqual([gelesen, l.ziel('a'), l.ziel('b')], [['/dinge/offen.json'], `${S}/a`, null]);
  assert.deepEqual(await l.holen(), leereListe('kein-zugang'));
  assert.deepEqual([l.ziel('a'), log], [null, ['[Dinge] kein-zugang']], 'das Protokoll nennt den Namen der Liste');
});

test('leeren() vergisst die Wege und verwirft, was noch unterwegs ist', async () => {
  let fertig;
  const { l } = liste(() => new Promise((r) => { fertig = () => r(gut([{ gut: true, kennung: 'alt' }])); }), gut([{ gut: true, kennung: 'neu' }]));
  const antwort = l.holen();
  l.leeren();
  fertig();
  assert.deepEqual((await antwort).eintraege, [{ kennung: 'neu' }]);
  assert.deepEqual([l.ziel('alt'), l.ziel('neu')], [null, `${S}/neu`]);
});

test('Texte, Zeitpunkte und Wege: nur was sicher zu zeigen oder zu öffnen ist', () => {
  assert.deepEqual([anzeigeText(' Ada\n\u202eBeispiel\u0007 '), anzeigeText('x'.repeat(200)).length, anzeigeText(null), anzeigeText(' \u202e ')], ['Ada Beispiel', 120, '', '']);
  for (const zeit of ['2026-12-31T23:30:00+00:00', '2026-12-31T23:30Z', '2026-12-31T23:30:00.123456+01:00']) assert.equal(istZeitpunkt(zeit), true, zeit);
  for (const zeit of ['2026-12-31', '2026-12-31T23:30:00', '2026-13-31T23:30:00Z', 'morgen', '', null, undefined, 0]) assert.equal(istZeitpunkt(zeit), false, String(zeit));
  const pruefen = (ziel) => zielPruefen(ziel, { url: `${S}/`, origins: [S] }, (url, origins) => origins.includes(new URL(url).origin) && new URL(url).pathname.startsWith('/dinge/'));
  assert.equal(pruefen('/dinge/a%40b?x=1#y'), '/dinge/a%40b?x=1#y');
  for (const ziel of ['/anderes', `${S}/dinge/a`, '//fremd.example.test/dinge/a', 'dinge/a', '/dinge/../anderes', '', null, undefined, 7, ['/dinge/a']]) assert.equal(pruefen(ziel), null, String(ziel));
});
