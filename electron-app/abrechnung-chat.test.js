// The conversation with the agent "abrechnung" over OpenFang (Pipeline Teil C, Aufgabe 7).
// Invented ids, names and keys, no real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAbrechnungChat, AGENT, FRAME, TEXT } = require('./abrechnung-chat');

const KEY = 'test-of-schluessel';
const env = { OPENFANG_URL: 'http://127.0.0.1:4200', OPENFANG_API_KEY: KEY };

/** A fake OpenFang that records each call. */
function fake({ agents = [{ id: 'x9', name: 'brain-n8n' }, { id: 'a1', name: 'abrechnung' }], session = () => 's1', status = 200, answer = 'Entwurf angelegt.', bodyText = '' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/api/agents')) return { ok: true, status: 200, json: async () => agents };
    if (url.endsWith('/message')) {
      const s = typeof status === 'function' ? status(calls) : status;
      return { ok: s < 400, status: s, headers: { get: () => 'application/json' }, json: async () => ({ response: answer }), text: async () => bodyText };
    }
    if (/\/api\/agents\/[^/]+$/.test(url)) return { ok: true, status: 200, json: async () => ({ session_id: session(calls) }) };
    throw new Error('unexpected ' + url);
  };
  return { calls, fetchImpl };
}

test('die festen Werte: Agent, Rahmen, Texte', () => {
  assert.equal(AGENT, 'abrechnung');
  assert.equal(FRAME, '[Abrechnung-Chat] Antworte auf Deutsch und knapp. Du legst nur Entwürfe an; senden, annehmen und „Vertrag unterschrieben“ macht der Mensch in der Abrechnung oder in Sales.\n---\n');
  assert.equal(TEXT.keinAgent, 'Der Abrechnungs-Agent ist in OpenFang nicht eingerichtet.');
  for (const name of ['keinOpenFang', 'keinAgent', 'fehlgeschlagen', 'neueSitzung']) assert.equal(typeof TEXT[name], 'string', name);
  assert.equal(typeof TEXT.fehlgeschlagenMitGrund, 'function');
  assert.ok(Object.isFrozen(TEXT));
  assert.deepEqual(createAbrechnungChat({ env, fetchImpl: fake().fetchImpl }).state(), { agent: 'abrechnung' });
});

test('findet den Agenten per Name und schickt Rahmen und Satz', async () => {
  const f = fake();
  const result = await createAbrechnungChat({ env, fetchImpl: f.fetchImpl }).send('Entwurf für probe-projekt');
  assert.deepEqual(result, { ok: true, reply: 'Entwurf angelegt.', newSession: false });
  const post = f.calls.find((c) => c.method === 'POST');
  assert.equal(post.url, 'http://127.0.0.1:4200/api/agents/a1/message');
  assert.deepEqual(post.body, { message: FRAME + 'Entwurf für probe-projekt' });
  assert.equal(post.headers.Authorization, `Bearer ${KEY}`);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
});

test('404 sucht einmal neu', async () => {
  let posts = 0;
  const f = fake({ status: () => (++posts === 1 ? 404 : 200) });
  assert.equal((await createAbrechnungChat({ env, fetchImpl: f.fetchImpl }).send('Hallo')).ok, true);
  assert.equal(f.calls.filter((c) => c.url.endsWith('/api/agents')).length, 2);
});

test('OpenFang fehlt → keinOpenFang', async () => {
  const chat = createAbrechnungChat({ env, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.deepEqual(await chat.send('Hallo'), { ok: false, error: TEXT.keinOpenFang });
});

test('Agent fehlt → keinAgent', async () => {
  const chat = createAbrechnungChat({ env, fetchImpl: fake({ agents: [{ id: 'x9', name: 'brain-n8n' }] }).fetchImpl });
  assert.deepEqual(await chat.send('Hallo'), { ok: false, error: 'Der Abrechnungs-Agent ist in OpenFang nicht eingerichtet.' });
});

test('5xx mit Grund → fehlgeschlagenMitGrund, Schlüssel im Grund maskiert', async () => {
  const f = fake({ status: 500, bodyText: `{"error":"Schlüssel ${KEY} gilt nicht"}` });
  const result = await createAbrechnungChat({ env, fetchImpl: f.fetchImpl }).send('Hallo');
  assert.equal(result.ok, false);
  assert.equal(result.error, TEXT.fehlgeschlagenMitGrund('Schlüssel […] gilt nicht'));
  assert.doesNotMatch(result.error, new RegExp(KEY));
});

test('Sitzungswechsel meldet newSession', async () => {
  let current = 's-a';
  const chat = createAbrechnungChat({ env, fetchImpl: fake({ session: () => current }).fetchImpl });
  assert.equal((await chat.send('Eins')).newSession, false);
  current = 's-b';
  assert.equal((await chat.send('Zwei')).newSession, true);
});

test('Log ohne Inhalt', async () => {
  const lines = [];
  let t = 0;
  const now = () => (t += 100);
  const ok = createAbrechnungChat({ env, fetchImpl: fake({ answer: 'Geheime Antwort' }).fetchImpl, log: (l) => lines.push(l), now });
  await ok.send('Geheimer Satz');
  const bad = createAbrechnungChat({ env, fetchImpl: fake({ status: 500, bodyText: '{"error":"Geheimer Grund"}' }).fetchImpl, log: (l) => lines.push(l), now });
  await bad.send('Geheimer Satz');
  assert.deepEqual(lines, ['[abrechnung] OpenFang antwortet mit 200 nach 100 ms', '[abrechnung] OpenFang antwortet mit 500 nach 100 ms']);
  for (const l of lines) assert.doesNotMatch(l, new RegExp(`Geheim|${KEY}|OPENFANG_API_KEY`), l);
});

test('leerer Satz geht nicht raus', async () => {
  let called = 0;
  const chat = createAbrechnungChat({ env, fetchImpl: async () => { called++; throw new Error('nie'); } });
  assert.deepEqual(await chat.send('  '), { ok: false, error: TEXT.fehlgeschlagen });
  assert.equal(called, 0);
});

test('was die Spalte sagt, steht mit Umlauten, nicht ae/oe/ue', () => {
  const ERSATZ = /\b(ae|oe|ue)[a-z]*|[a-z](ae|oe|ue)(ndern|ndert|nderung|hren|r|ltige|schen|ffnen|cksetzen|ckgesetzt)\b/i;
  const said = [...Object.values(TEXT).map((t) => (typeof t === 'function' ? t('Grund') : t)), FRAME];
  for (const sentence of said) assert.doesNotMatch(sentence, ERSATZ, sentence);
});

test('nachrichtFehler: der Hauptprozess prüft den Satz selbst, höchstens 4000 Zeichen', () => {
  const { nachrichtFehler, MAX_ZEICHEN } = require('./abrechnung-chat');
  assert.equal(MAX_ZEICHEN, 4000);
  assert.equal(nachrichtFehler('Entwurf für probe-projekt'), null);
  assert.equal(nachrichtFehler('x'.repeat(4000)), null, 'genau 4000 geht');
  assert.deepEqual(nachrichtFehler('x'.repeat(4001)), { ok: false, error: TEXT.zuLang });
  for (const leer of ['', '   ', '\n\t']) assert.deepEqual(nachrichtFehler(leer), { ok: false, error: TEXT.leer }, JSON.stringify(leer));
  for (const kein of [undefined, null, 42, {}, ['Satz'], { toString: () => 'Satz' }]) {
    assert.deepEqual(nachrichtFehler(kein), { ok: false, error: TEXT.leer }, String(kein));
  }
  assert.equal(TEXT.zuLang, 'Die Nachricht ist zu lang: höchstens 4000 Zeichen.');
  assert.equal(TEXT.leer, 'Die Nachricht ist leer.');
});
