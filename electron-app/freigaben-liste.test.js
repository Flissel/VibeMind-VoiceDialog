/** Die Liste der wartenden Freigaben: holen im Hauptprozess, prüfen, merken. Alle Adressen, Namen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');

const { ExternalSpaceManager } = require('./external-spaces');
const { FreigabenListe, leereListe } = require('./freigaben');

const S = 'https://sales.example.test';
const stumm = { log() {}, info() {}, warn() {}, error() {} };
const EINTRAG = {
  kennung: 'entwurf-1', art: 'WhatsApp', titel: 'Ada Beispiel', seit: '2026-12-28T10:00:00+00:00', gescheitert: false,
  ziel: '/freigaben?tab=nachrichten&art=whatsapp&auf=entwurf-1#entwurf-1',
};
const { ziel: _ziel, ...GEZEIGT } = EINTRAG;
const daten = (eintraege, mehr = {}) => ({ eintraege, gesamt: eintraege.length, unvollstaendig: false, ...mehr });
const gut = (d) => ({ url: `${S}/`, origins: [S], code: 200, koepfe: {}, daten: d });

function liste(...antworten) {
  const log = [];
  const gelesen = [];
  const l = new FreigabenListe({
    logger: { warn: (t) => log.push(t) },
    lesen: async (pfad) => {
      gelesen.push(pfad);
      const a = antworten.length > 1 ? antworten.shift() : antworten[0];
      return typeof a === 'function' ? a() : a;
    },
  });
  return { l, log, gelesen };
}

test('eine gute Liste: Rowboat bekommt alles außer dem Ziel, die App merkt es sich zur Kennung', async () => {
  const { l, gelesen, log } = liste(gut(daten([EINTRAG, { ...EINTRAG, kennung: 'mails', titel: '3 Mails', seit: null, gescheitert: true }], { gesamt: 7 })));
  assert.equal(l.ziel('entwurf-1'), null, 'vor dem ersten Holen kennt sie nichts');
  assert.deepEqual(await l.holen(), {
    stand: 'da', eintraege: [GEZEIGT, { ...GEZEIGT, kennung: 'mails', titel: '3 Mails', seit: null, gescheitert: true }], gesamt: 7, unvollstaendig: false,
  });
  assert.deepEqual(gelesen, ['/freigaben/offen.json']);
  assert.deepEqual([l.ziel('entwurf-1'), l.ziel('entwurf-2'), l.ziel('constructor'), l.ziel(undefined)], [EINTRAG.ziel, null, null, null]);
  assert.deepEqual(log, []);
});

test('jedes Feld wird geprüft: Unbrauchbares fällt weg und die Liste gilt als unvollständig', async () => {
  const schlecht = [
    null, 'x', { ...EINTRAG, kennung: '../x' }, { ...EINTRAG, kennung: 'a'.repeat(81) }, { ...EINTRAG, kennung: 7 }, { ...EINTRAG, art: '' }, { ...EINTRAG, titel: null }, { ...EINTRAG, titel: ' \u202e\u0007 ' },
    { ...EINTRAG, seit: 'gestern' }, { ...EINTRAG, seit: undefined }, { ...EINTRAG, seit: '2026-99-99T10:00:00Z' }, { ...EINTRAG, gescheitert: 'nein' },
    ...['https://fremd.example.test/freigaben', '//fremd.example.test/freigaben', '/kontakte/1', '/freigaben/../kontakte', '/freigaben/offen.json', '/freigaben/a.pdf', '/login', 'javascript:alert(1)', '', null].map((ziel) => ({ ...EINTRAG, ziel })),
  ];
  for (const e of schlecht) {
    const { l } = liste(gut(daten([e, { ...EINTRAG, kennung: 'gut' }])));
    const antwort = await l.holen();
    assert.deepEqual([antwort.stand, antwort.eintraege.map((x) => x.kennung), antwort.gesamt, antwort.unvollstaendig], ['da', ['gut'], 2, true], JSON.stringify(e));
  }
  const doppelt = await liste(gut(daten([EINTRAG, { ...EINTRAG, titel: 'Zweiter' }]))).l.holen();
  assert.deepEqual([doppelt.eintraege, doppelt.unvollstaendig], [[GEZEIGT], true]);
});

test('Texte ohne Steuer- und Bidi-Zeichen, höchstens 120 Zeichen; höchstens 50 Einträge', async () => {
  const [e] = (await liste(gut(daten([{ ...EINTRAG, titel: ` Ada\n\u202eBei\u2066spiel\u0000 ${'x'.repeat(200)}`, art: 'E\u200f-Mail' }]))).l.holen()).eintraege;
  assert.deepEqual([e.titel.startsWith('Ada Beispiel xxx'), e.titel.length, e.art], [true, 120, 'E-Mail']);
  const [halb] = (await liste(gut(daten([{ ...EINTRAG, titel: `${'x'.repeat(119)}\u{1F600}` }]))).l.holen()).eintraege;
  assert.equal(halb.titel, 'x'.repeat(119), 'kein halbes Zeichen am Ende');
  const viele = await liste(gut(daten(Array.from({ length: 60 }, (_, i) => ({ ...EINTRAG, kennung: `e-${i}` }))))).l.holen();
  assert.deepEqual([viele.eintraege.length, viele.gesamt, viele.unvollstaendig], [50, 60, false], 'die übrigen nennt gesamt');
});

test('gesamt und unvollständig: was nicht stimmt, macht die Liste unvollständig', async () => {
  for (const [mehr, gesamt] of [[{ gesamt: -1 }, 1], [{ gesamt: '7' }, 1], [{ gesamt: 0 }, 1], [{ gesamt: 1.5 }, 1], [{ unvollstaendig: true }, 1], [{ unvollstaendig: undefined }, 1]]) {
    const antwort = await liste(gut(daten([EINTRAG], mehr))).l.holen();
    assert.deepEqual([antwort.gesamt, antwort.unvollstaendig], [gesamt, true], JSON.stringify(mehr));
  }
  for (const form of [null, [], {}, { eintraege: {} }, 'x']) assert.deepEqual(await liste(gut(form)).l.holen(), leereListe('veraltet'));
});

test('jede Absage ist ein Wort ohne Einträge; das Protokoll nennt sie einmal, ohne Adresse', async () => {
  const a = (code, koepfe = {}) => ({ url: `${S}/`, origins: [S], code, koepfe });
  const faelle = [
    [{ stand: 'andere-marke' }, 'andere-marke'], [{ stand: 'kein-zugang' }, 'kein-zugang'], [{ stand: 'nicht-erreichbar' }, 'nicht-erreichbar'],
    [a(303, { location: '/login' }), 'anmelden'], [a(303, { location: `${S}/login?weiter=%2F` }), 'anmelden'], [a(303, { location: 'https://fremd.example.test/login' }), 'nicht-erreichbar'],
    [a(303, { location: '/' }), 'nicht-erreichbar'], [a(302), 'nicht-erreichbar'], [a(303, { location: '/login', 'x-vibemind-grund': 'nicht-angemeldet' }), 'anmelden'],
    [a(403, { 'x-vibemind-grund': 'andere-marke' }), 'andere-marke'], [a(403, { 'x-vibemind-grund': 'gesperrt' }), 'kein-zugang'], [a(503, { 'x-vibemind-grund': 'nicht-pruefbar' }), 'nicht-erreichbar'],
    [a(401), 'anmelden'], [a(403), 'kein-zugang'], [a(404), 'veraltet'], [a(500), 'nicht-erreichbar'],
    [() => { throw new Error(`kaputt ${S}/geheim`); }, 'nicht-erreichbar'],
  ];
  for (const [antwort, soll] of faelle) {
    const { l, log } = liste(gut(daten([EINTRAG])), antwort);
    await l.holen();
    assert.deepEqual(await l.holen(), { stand: soll, eintraege: [], gesamt: 0, unvollstaendig: false });
    assert.equal(l.ziel('entwurf-1'), null, `${soll}: nichts bleibt gemerkt`);
    await l.holen();
    assert.deepEqual(log, [`[Freigaben] ${soll}`]);
  }
});

test('Markenwechsel während des Holens: die alte Antwort wird verworfen und für die neue Marke neu geholt', async () => {
  let fertig;
  const alt = () => new Promise((r) => { fertig = () => r(gut(daten([{ ...EINTRAG, kennung: 'alt' }]))); });
  const { l, gelesen } = liste(alt, gut(daten([{ ...EINTRAG, kennung: 'neu' }])));
  const antwort = l.holen();
  l.leeren();
  fertig();
  assert.deepEqual((await antwort).eintraege.map((e) => e.kennung), ['neu']);
  assert.deepEqual([l.ziel('alt'), l.ziel('neu') !== null, gelesen.length], [null, true, 2]);
  l.leeren();
  assert.equal(l.ziel('neu'), null);

  const immer = liste(() => { immer.l.leeren(); return gut(daten([EINTRAG])); });
  assert.deepEqual(await immer.l.holen(), leereListe('nicht-erreichbar'), 'wechselt sie wieder und wieder, bleibt es bei einem Wort');
  assert.deepEqual([immer.gelesen.length, immer.l.ziel('entwurf-1')], [2, null]);
});

test('überlappende Abrufe: eine ältere Antwort überschreibt nie die Ziele einer neueren, auch wenn sie später kommt', async () => {
  const offen = [];
  const { l } = liste(() => new Promise((r) => { offen.push(r); }));
  const kommt = (...kennungen) => gut(daten(kennungen.map((kennung) => ({ ...EINTRAG, kennung }))));
  const [alt, neu] = [l.holen(), l.holen()];
  offen[1](kommt('neu'));
  assert.equal((await neu).eintraege[0].kennung, 'neu');
  offen[0](kommt('alt'));
  await alt;
  assert.deepEqual([l.ziel('alt'), l.ziel('neu') !== null], [null, true]);

  const [erst, dann] = [l.holen(), l.holen()];
  offen[2](kommt('erst'));
  await erst;
  assert.notEqual(l.ziel('erst'), null, 'in der richtigen Reihenfolge gilt jede');
  offen[3]({ stand: 'nicht-erreichbar' });
  await dann;
  assert.equal(l.ziel('erst'), null);
});

// ---- Der Weg im Hauptprozess (external-spaces.js), gegen einen Dienst auf diesem Rechner ----

async function mitDienst(antworten, pruefen) {
  const anfragen = [];
  const dienst = http.createServer((req, res) => { anfragen.push(req); antworten(req, res); });
  await new Promise((r) => dienst.listen(0, '127.0.0.1', r));
  const wert = { bearer: 'erfunden-1', slug: 'markeb', erlaubt: null };
  const url = `http://127.0.0.1:${dienst.address().port}/`;
  const manager = new ExternalSpaceManager(null, {
    BrowserView: class {}, shell: {}, logger: stumm, env: { SALES_UI_URL: url, SALES_ANMELDUNG: 'an' },
    bearer: () => wert.bearer, marke: () => wert.slug, erlaubt: () => wert.erlaubt,
  });
  try {
    await pruefen({ manager, anfragen, wert, url, lesen: () => manager.jsonLesen('sales', '/freigaben/offen.json') });
  } finally {
    dienst.closeAllConnections();
    await new Promise((r) => dienst.close(r));
  }
}
const json = (res, wert) => { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(wert)); };

test('liest mit Anmeldung und Marke wie der Reiter, je Anfrage frisch', async () => {
  await mitDienst((_req, res) => json(res, { a: 'ü' }), async ({ anfragen, wert, url, lesen }) => {
    const antwort = await lesen();
    assert.deepEqual([antwort.url, antwort.code, antwort.daten], [url, 200, { a: 'ü' }]);
    assert.ok(antwort.origins.includes(new URL(url).origin));
    Object.assign(wert, { bearer: 'erfunden-2', slug: 'markec' });
    await lesen();
    assert.deepEqual(anfragen.map((r) => [r.method, r.url, r.headers.authorization, r.headers['x-vibemind-organisation']]), [
      ['GET', '/freigaben/offen.json', 'Bearer erfunden-1', 'markeb'], ['GET', '/freigaben/offen.json', 'Bearer erfunden-2', 'markec'],
    ]);
    assert.ok(anfragen.every((r) => !/VibeMind-Ohne-Rahmen/.test(r.headers['user-agent'])));
    wert.slug = '';
    assert.deepEqual(await lesen(), { stand: 'andere-marke' });
    Object.assign(wert, { slug: 'markeb', erlaubt: ['marketing'] });
    assert.deepEqual(await lesen(), { stand: 'kein-zugang' });
    assert.equal(anfragen.length, 2, 'ohne Zugang geht nichts hinaus');
  });
});

test('folgt keiner Umleitung und liest von einer Absage nur die Köpfe', async () => {
  let code = 303;
  await mitDienst((_req, res) => { res.writeHead(code, { location: '/login', 'x-vibemind-grund': 'nicht-angemeldet', 'content-type': 'text/html' }); res.end('<p>x</p>'); }, async ({ anfragen, lesen }) => {
    const antwort = await lesen();
    assert.deepEqual([antwort.code, antwort.koepfe.location, antwort.koepfe['x-vibemind-grund'], antwort.daten], [303, '/login', 'nicht-angemeldet', undefined]);
    code = 403;
    assert.equal((await lesen()).code, 403);
    assert.deepEqual(anfragen.map((r) => r.url), ['/freigaben/offen.json', '/freigaben/offen.json']);
  });
});

test('nur JSON, höchstens 256 KB, höchstens 15 s, nur am eigenen Ursprung', async (t) => {
  const antworten = {
    html: (res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('{}'); },
    kaputt: (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"a":'); },
    gross: (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify('x'.repeat(256 * 1024))); },
    passt: (res) => json(res, 'x'.repeat(256 * 1024 - 2)),
  };
  let art = 'html';
  await mitDienst((_req, res) => antworten[art](res), async ({ manager, anfragen, lesen }) => {
    for (art of ['html', 'kaputt', 'gross']) await assert.rejects(lesen(), art);
    art = 'passt';
    const frist = t.mock.method(AbortSignal, 'timeout');
    assert.equal((await lesen()).daten.length, 256 * 1024 - 2);
    assert.deepEqual(frist.mock.calls.map((c) => c.arguments), [[15000]]);
    const vorher = anfragen.length;
    await assert.rejects(manager.jsonLesen('sales', 'https://fremd.example.test/x'));
    assert.equal(anfragen.length, vorher);
  });
});
