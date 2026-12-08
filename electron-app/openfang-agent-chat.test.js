// The general conversation with one OpenFang agent (Pipeline Teil C, Aufgabe 7). Invented ids, names and keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOpenFangAgentChat, ANSWER_MS, LIST_MS } = require('./openfang-agent-chat');

const AGENT = 'test-agent';
const FRAME = '[Test-Rahmen]\n---\n';
const ID = 'a1';
const KEY = 'test-of-schluessel';
const env = { OPENFANG_URL: 'http://127.0.0.1:4200', OPENFANG_API_KEY: KEY };

const texte = Object.freeze({
  keinOpenFang: 'kein OpenFang',
  keinAgent: 'kein Agent',
  fehlgeschlagen: 'fehlgeschlagen',
  fehlgeschlagenMitGrund: (grund) => `fehlgeschlagen: ${grund}`,
  neueSitzung: 'neue Sitzung',
});

/** A fake OpenFang that records each call. */
function fake({
  agents = () => [{ id: 'x9', name: 'anderer' }, { id: ID, name: AGENT }],
  session = () => 's1',
  status = 200,
  answer = { response: 'Gern.' },
  type = 'application/json',
  bodyText = '',
} = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null, signal: init.signal });
    if (url.endsWith('/api/agents')) return { ok: true, status: 200, json: async () => agents(calls) };
    if (url.endsWith('/message')) {
      const s = typeof status === 'function' ? status(calls) : status;
      return {
        ok: s < 400, status: s, headers: { get: () => type },
        json: async () => answer, text: async () => (s < 400 ? String(answer) : bodyText),
      };
    }
    const m = url.match(/\/api\/agents\/([^/]+)$/);
    if (m) return { ok: true, status: 200, json: async () => ({ id: decodeURIComponent(m[1]), session_id: session(calls) }) };
    throw new Error('unexpected ' + url);
  };
  return { calls, fetchImpl };
}

const chatWith = (f, extra = {}) => createOpenFangAgentChat({ agent: AGENT, frame: FRAME, texte, env, fetchImpl: f.fetchImpl, ...extra });

test('findet den Agenten per Name und schickt Rahmen und Satz; der Schlüssel geht nur in den Kopf', async () => {
  const f = fake({ answer: { response: 'Ich lege den Entwurf an.' } });
  const result = await chatWith(f).send('  Entwurf bitte  ');
  assert.deepEqual(result, { ok: true, reply: 'Ich lege den Entwurf an.', newSession: false });
  const list = f.calls[0];
  assert.equal(list.url, 'http://127.0.0.1:4200/api/agents');
  assert.equal(list.method, 'GET');
  const post = f.calls.find((c) => c.method === 'POST');
  assert.equal(post.url, `http://127.0.0.1:4200/api/agents/${ID}/message`);
  assert.deepEqual(post.body, { message: FRAME + 'Entwurf bitte' });
  for (const c of f.calls) {
    assert.equal(c.headers.Authorization, `Bearer ${KEY}`);
    assert.doesNotMatch(c.url, new RegExp(KEY));
  }
  assert.doesNotMatch(JSON.stringify(post.body), new RegExp(KEY));
  assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
});

test('die Antwort kommt aus "response" oder "text", auch als Klartext', async () => {
  assert.equal((await chatWith(fake({ answer: { text: 'aus text' } })).send('Hallo')).reply, 'aus text');
  assert.equal((await chatWith(fake({ answer: { response: 'aus response', text: 'nicht das' } })).send('Hallo')).reply, 'aus response');
  assert.equal((await chatWith(fake({ answer: 'Klartext', type: 'text/plain' })).send('Hallo')).reply, 'Klartext');
});

test('ohne Schlüssel geht kein Authorization-Kopf mit', async () => {
  const f = fake();
  await createOpenFangAgentChat({ agent: AGENT, frame: FRAME, texte, env: { OPENFANG_URL: env.OPENFANG_URL }, fetchImpl: f.fetchImpl }).send('Hallo');
  for (const c of f.calls) assert.equal('Authorization' in c.headers, false);
});

test('die Kennung wird gemerkt; die Liste wird nur einmal gelesen', async () => {
  const f = fake();
  const chat = chatWith(f);
  await chat.send('Eins');
  await chat.send('Zwei');
  assert.equal(f.calls.filter((c) => c.url.endsWith('/api/agents')).length, 1);
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 2);
});

test('404 sucht einmal neu und schickt den Satz an die neue Kennung', async () => {
  let posts = 0;
  let lists = 0;
  const f = fake({
    agents: () => (++lists === 1 ? [{ id: ID, name: AGENT }] : [{ id: 'a2', name: AGENT }]),
    status: () => (++posts === 1 ? 404 : 200),
  });
  const result = await chatWith(f).send('Hallo');
  assert.equal(result.ok, true);
  assert.equal(f.calls.filter((c) => c.url.endsWith('/api/agents')).length, 2);
  const urls = f.calls.filter((c) => c.method === 'POST').map((c) => c.url);
  assert.deepEqual(urls, [`http://127.0.0.1:4200/api/agents/${ID}/message`, 'http://127.0.0.1:4200/api/agents/a2/message']);
});

test('404 zweimal: nur ein neuer Versuch, dann fehlgeschlagen', async () => {
  const f = fake({ status: 404 });
  const result = await chatWith(f).send('Hallo');
  assert.equal(result.ok, false);
  assert.equal(result.error, texte.fehlgeschlagen);
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 2);
  assert.equal(f.calls.filter((c) => c.url.endsWith('/api/agents')).length, 2);
});

test('404 und danach fehlt der Agent → keinAgent', async () => {
  let lists = 0;
  const f = fake({ agents: () => (++lists === 1 ? [{ id: ID, name: AGENT }] : []), status: 404 });
  const result = await chatWith(f).send('Hallo');
  assert.equal(result.ok, false);
  assert.equal(result.error, texte.keinAgent);
});

test('OpenFang fehlt → keinOpenFang', async () => {
  const down = chatWith({ fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.deepEqual(await down.send('Hallo'), { ok: false, error: texte.keinOpenFang });
  const refusing = chatWith({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
  assert.deepEqual(await refusing.send('Hallo'), { ok: false, error: texte.keinOpenFang });
});

test('Agent fehlt → keinAgent, auch bei der Liste in { agents: [...] }', async () => {
  const f = fake({ agents: () => [{ id: 'x9', name: 'anderer' }] });
  assert.deepEqual(await chatWith(f).send('Hallo'), { ok: false, error: texte.keinAgent });
  assert.equal(f.calls.some((c) => c.method === 'POST'), false);
  const wrapped = fake({ agents: () => ({ agents: [{ id: ID, name: AGENT }] }) });
  assert.equal((await chatWith(wrapped).send('Hallo')).ok, true);
});

test('5xx mit Grund → fehlgeschlagenMitGrund, Schlüssel im Grund maskiert', async () => {
  const send = async (status, bodyText) => (await chatWith(fake({ status, bodyText })).send('Hallo')).error;
  assert.equal(await send(500, '{"error":"Modell unbekannt"}'), texte.fehlgeschlagenMitGrund('Modell unbekannt'));
  assert.equal(await send(502, '{"error":{"message":"Anbieter nicht erreichbar"}}'), texte.fehlgeschlagenMitGrund('Anbieter nicht erreichbar'));
  const masked = await send(500, `{"error":"Schluessel ${KEY} abgelehnt"}`);
  assert.equal(masked, texte.fehlgeschlagenMitGrund('Schluessel […] abgelehnt'));
  const keyLike = await send(500, '{"error":"bad key sk-abcdefghijklmnop1234 used"}');
  assert.equal(keyLike, texte.fehlgeschlagenMitGrund('bad key […] used'));
  const bearer = await send(503, `{"detail":"Authorization: Bearer ${KEY} failed"}`);
  assert.doesNotMatch(bearer, new RegExp(KEY));
  assert.equal(await send(500, ''), texte.fehlgeschlagen);
  assert.equal(await send(500, '<html>Fehler</html>'), texte.fehlgeschlagen);
  assert.equal(await send(400, '{"error":"nur bei 5xx"}'), texte.fehlgeschlagen);
});

test('Sitzungswechsel meldet newSession, einmal je Wechsel', async () => {
  let current = 's-a';
  const f = fake({ session: () => current });
  const chat = chatWith(f);
  assert.equal((await chat.send('Eins')).newSession, false, 'der erste Satz kennt keine ältere Sitzung');
  assert.equal((await chat.send('Zwei')).newSession, false);
  current = 's-b';
  const after = await chat.send('Drei');
  assert.equal(after.ok, true);
  assert.equal(after.newSession, true);
  assert.equal((await chat.send('Vier')).newSession, false, 'nur einmal je Wechsel');
  current = undefined;
  assert.equal((await chat.send('Fünf')).newSession, false, 'ohne Sitzungskennung kein Wechsel');
  const lookup = f.calls.find((c) => c.url.endsWith(`/api/agents/${ID}`));
  assert.equal(lookup.method, 'GET');
  assert.equal(lookup.headers.Authorization, `Bearer ${KEY}`);
});

test('Sitzungswechsel auch bei einem Fehler gemeldet', async () => {
  let current = 's-a';
  let posts = 0;
  const f = fake({ session: () => current, status: () => (++posts === 2 ? 500 : 200), bodyText: '' });
  const chat = chatWith(f);
  await chat.send('Eins');
  current = 's-b';
  const failed = await chat.send('Zwei');
  assert.deepEqual(failed, { ok: false, error: texte.fehlgeschlagen, newSession: true });
});

/** A clock that moves 250 ms each time it is read. */
function clock() {
  let t = 1000;
  return () => (t += 250);
}

test('Log ohne Inhalt: nur Agent, Status und Dauer', async () => {
  const lines = [];
  const log = (l) => lines.push(l);
  await chatWith(fake({ answer: { response: 'Geheime Antwort' } }), { log, now: clock() }).send('Geheimer Satz');
  await chatWith(fake({ status: 500, bodyText: `{"error":"Geheimer Grund ${KEY}"}` }), { log, now: clock() }).send('Geheimer Satz');
  await chatWith({ fetchImpl: async () => { throw new Error(`ECONNREFUSED ${KEY}`); } }, { log, now: clock() }).send('Geheimer Satz');
  await chatWith(fake({ agents: () => [] }), { log, now: clock() }).send('Geheimer Satz');
  assert.deepEqual(lines, [
    '[test-agent] OpenFang antwortet mit 200 nach 250 ms',
    '[test-agent] OpenFang antwortet mit 500 nach 250 ms',
    '[test-agent] OpenFang nicht erreichbar (Agentenliste) nach 250 ms',
    '[test-agent] Agent fehlt in OpenFang',
  ]);
  for (const l of lines) assert.doesNotMatch(l, new RegExp(`Geheim|${KEY}|OPENFANG_API_KEY`), l);
});

test('leerer Satz geht nicht raus', async () => {
  let called = 0;
  const chat = chatWith({ fetchImpl: async () => { called++; throw new Error('nie'); } });
  for (const empty of ['  ', '', '\n\t', undefined, null, 42]) {
    const result = await chat.send(empty);
    assert.equal(result.ok, false);
    assert.equal(result.error, texte.fehlgeschlagen);
  }
  assert.equal(called, 0);
});

test('Zeitlimit: Liste 5 s, Antwort 180 s', async (t) => {
  assert.equal(LIST_MS, 5000);
  assert.equal(ANSWER_MS, 180000);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hang = (signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

  // the list: aborted after 5 s
  let listCalled;
  const listSeen = new Promise((r) => { listCalled = r; });
  const slowList = chatWith({ fetchImpl: (url, init) => { listCalled(); return hang(init.signal); } });
  const pendingList = slowList.send('Hallo');
  await listSeen;
  t.mock.timers.tick(LIST_MS);
  assert.deepEqual(await pendingList, { ok: false, error: texte.keinOpenFang });

  // the answer: still waiting just before 180 s, aborted at 180 s
  const lines = [];
  let postCalled;
  const postSeen = new Promise((r) => { postCalled = r; });
  let aborted = false;
  const f = fake();
  const slowAnswer = chatWith({
    fetchImpl: (url, init) => {
      if (!url.endsWith('/message')) return f.fetchImpl(url, init);
      postCalled();
      init.signal.addEventListener('abort', () => { aborted = true; });
      return hang(init.signal);
    },
  }, { log: (l) => lines.push(l), now: clock() });
  const pendingAnswer = slowAnswer.send('Hallo');
  await postSeen;
  t.mock.timers.tick(ANSWER_MS - 1);
  assert.equal(aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(await pendingAnswer, { ok: false, error: texte.fehlgeschlagen, newSession: false });
  assert.deepEqual(lines, ['[test-agent] keine Antwort von OpenFang (Zeitlimit) nach 250 ms']);
});

test('ohne Agent, Rahmen oder vollständige Texte wird nichts gebaut', () => {
  const ok = { agent: AGENT, frame: FRAME, texte, env, fetchImpl: async () => ({}) };
  assert.throws(() => createOpenFangAgentChat({ ...ok, agent: '' }), TypeError);
  assert.throws(() => createOpenFangAgentChat({ ...ok, frame: 1 }), TypeError);
  assert.throws(() => createOpenFangAgentChat({ ...ok, texte: { ...texte, neueSitzung: undefined } }), TypeError);
  assert.throws(() => createOpenFangAgentChat({ ...ok, texte: { ...texte, fehlgeschlagenMitGrund: 'kein Aufruf' } }), TypeError);
  assert.equal(typeof createOpenFangAgentChat(ok).send, 'function');
});
