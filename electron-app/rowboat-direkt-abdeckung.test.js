const assert = require('node:assert/strict');
const test = require('node:test');

// Abdeckung der Router-Tabelle (Plan 2026-12-04-rowboat-ohne-eigene-app, 3.3 D, P5a): jeder Kanal des Manifests
// ist eingeordnet. Kommt mit einem neuen Fork-Stand ein Kanal dazu, schlaegt dieser Test fehl, bis er in
// rowboat-direkt-router.js in einer Liste steht.
const router = require('./rowboat-direkt-router');
const manifest = require('./rowboat-kanal-manifest.json');

const T = { timeout: 5000 };

/** Alle Abweichungen zwischen einem Manifest und der Router-Tabelle; leer = vollstaendig abgedeckt. */
function pruefeAbdeckung(m, r = router) {
  const probleme = [];
  const listen = {
    kern: m.server,
    turns: r.TURNS_KANAELE,
    stummel: r.STUMMEL_KANAELE,
    voice: r.VOICE_KANAELE,
    abgelehnt: r.ABGELEHNT,
  };
  const invoke = new Set(m.invoke);
  const gesehen = new Map();
  for (const [klasse, liste] of Object.entries(listen)) {
    for (const k of liste) {
      if (!invoke.has(k)) probleme.push(`${klasse}: ${k} steht nicht im Manifest (invoke)`);
      if (gesehen.has(k)) probleme.push(`${k} in ${gesehen.get(k)} und ${klasse}`);
      gesehen.set(k, klasse);
    }
  }
  for (const k of m.invoke) {
    const klasse = r.klassifiziere(k);
    if (klasse === null) probleme.push(`invoke ${k} ist nicht eingeordnet`);
    else if (gesehen.get(k) !== klasse) probleme.push(`invoke ${k}: klassifiziere=${klasse}, Liste=${gesehen.get(k)}`);
  }
  const kernLaut = m.invoke.filter((k) => r.klassifiziere(k) === 'kern').sort();
  if (JSON.stringify(kernLaut) !== JSON.stringify([...m.server].sort())) probleme.push('kern weicht von der server-Liste ab');

  const pushListen = { kern: m.serverPush, eigen: r.EIGENE_PUSHES, kommtNicht: r.KOMMT_NICHT_PUSHES };
  const push = new Set(m.push);
  const pushGesehen = new Map();
  for (const [herkunft, liste] of Object.entries(pushListen)) {
    for (const k of liste) {
      if (!push.has(k)) probleme.push(`push ${herkunft}: ${k} steht nicht im Manifest (push)`);
      if (pushGesehen.has(k)) probleme.push(`push ${k} in ${pushGesehen.get(k)} und ${herkunft}`);
      pushGesehen.set(k, herkunft);
    }
  }
  for (const k of m.push) {
    if (!pushGesehen.has(k)) probleme.push(`push ${k} ist nicht eingeordnet`);
    else if (r.klassifizierePush(k) !== pushGesehen.get(k)) probleme.push(`push ${k}: klassifizierePush weicht ab`);
  }
  return probleme;
}

function kopie() {
  return JSON.parse(JSON.stringify(manifest));
}

test('jeder invoke-Kanal steht in genau einer Klasse, jeder Push hat eine Herkunft', T, () => {
  assert.deepEqual(pruefeAbdeckung(manifest), []);
});

test('kern ist genau die server-Liste des Manifests', T, () => {
  const kern = manifest.invoke.filter((k) => router.klassifiziere(k) === 'kern');
  assert.deepEqual(kern.sort(), [...manifest.server].sort());
  assert.ok(kern.includes('models:listImageModels'));
});

test('Zaehlung je Klasse (fuer den Bericht) und Summe = invoke', T, (t) => {
  const zaehlung = Object.fromEntries(router.KLASSEN.map((k) => [k, 0]));
  for (const k of manifest.invoke) zaehlung[router.klassifiziere(k)] += 1;
  const push = { kern: 0, eigen: 0, kommtNicht: 0 };
  for (const k of manifest.push) push[router.klassifizierePush(k)] += 1;
  t.diagnostic(`invoke ${manifest.invoke.length}: ${JSON.stringify(zaehlung)}`);
  t.diagnostic(`push ${manifest.push.length}: ${JSON.stringify(push)}`);
  assert.equal(Object.values(zaehlung).reduce((a, b) => a + b, 0), manifest.invoke.length);
  assert.equal(Object.values(push).reduce((a, b) => a + b, 0), manifest.push.length);
  assert.equal(zaehlung.kern, manifest.server.length);
  assert.equal(zaehlung.turns, 2);
  assert.equal(manifest.invoke.length, 449);
  assert.deepEqual(zaehlung, { kern: 315, turns: 2, stummel: 11, voice: 11, abgelehnt: 110 });
});

test('P5b: die Datei-Kanaele zaehlen als voice, spreadsheet und dialog:openFiles bleiben abgelehnt', T, () => {
  const { VOICE_HANDLER, KERN_VORSTUFE_HANDLER } = require('./rowboat-direkt-dateien');
  for (const k of VOICE_HANDLER) assert.equal(router.klassifiziere(k), 'voice', k);
  assert.deepEqual([...router.VOICE_KANAELE].sort(), [...VOICE_HANDLER].sort());
  for (const k of ['spreadsheet:load', 'spreadsheet:find', 'dialog:openFiles']) assert.equal(router.klassifiziere(k), 'abgelehnt', k);
  // die Sende-Kanaele mit Anhang-Vorstufe bleiben Kern-Kanaele
  for (const k of KERN_VORSTUFE_HANDLER) assert.equal(router.klassifiziere(k), 'kern', k);
});

test('neuer, nicht eingeordneter invoke-Kanal laesst die Pruefung scheitern', T, () => {
  const m = kopie();
  m.invoke.push('neu:kanalAusDemFork');
  const probleme = pruefeAbdeckung(m);
  assert.ok(probleme.some((p) => p.includes('neu:kanalAusDemFork')), probleme.join('\n'));
});

test('neuer Server-Kanal (invoke und server) faellt ebenfalls auf', T, () => {
  const m = kopie();
  m.invoke.push('neu:serverKanal');
  m.server.push('neu:serverKanal');
  const probleme = pruefeAbdeckung(m);
  assert.ok(probleme.some((p) => p.includes('neu:serverKanal')), probleme.join('\n'));
});

test('neuer Push ohne Herkunft faellt auf; veralteter Listeneintrag ebenso', T, () => {
  const m = kopie();
  m.push.push('neu:pushAusDemFork');
  assert.ok(pruefeAbdeckung(m).some((p) => p.includes('neu:pushAusDemFork')));
  const ohne = kopie();
  ohne.invoke = ohne.invoke.filter((k) => k !== 'server:rotateKey');
  assert.ok(pruefeAbdeckung(ohne).some((p) => p.includes('server:rotateKey')), 'abgelehnt-Eintrag ohne Manifest-Kanal');
});
