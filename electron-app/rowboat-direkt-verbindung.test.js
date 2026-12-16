const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const test = require('node:test');
const util = require('node:util');
const { WebSocketServer } = require('ws');

const { RowboatDirektFehler, createRowboatDirektVerbindung, wartezeit } = require('./rowboat-direkt-verbindung');

// Erfundenes Token. Es darf nie in Meldungen, Ereignissen oder Logs auftauchen.
const TOKEN = 'tok_TEST_GEHEIM_123';
const SERVER_VERSION = '9.9.9-test';

function warte(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function bis(fn, ms = 3000) {
  const ende = Date.now() + ms;
  for (;;) {
    const wert = fn();
    if (wert) return wert;
    if (Date.now() > ende) assert.fail('Bedingung nicht erreicht');
    await warte(5);
  }
}

function sammleLogger() {
  const aufrufe = [];
  const log = (stufe) => (...args) => aufrufe.push([stufe, ...args]);
  return { aufrufe, debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), log: log('log') };
}

function sammleEreignisse(verbindung) {
  const liste = [];
  const emit = verbindung.emit.bind(verbindung);
  verbindung.emit = (name, ...args) => {
    liste.push([name, ...args]);
    return emit(name, ...args);
  };
  return liste;
}

function antworte(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

// Nachbau des Kern-Protokolls (router.ts, server.ts, ws-hub.ts) auf 127.0.0.1 mit freiem Port.
async function falscherKern({ rpc = {}, health } = {}) {
  const st = { rpc: [], health: [], upgrades: [], hellos: [], nachrichten: [], verbindungen: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/health') {
        st.health.push({ authorization: req.headers.authorization, organisation: req.headers['x-vibemind-organisation'] });
        if (health) return health(req, res);
        return antworte(res, 200, { ok: true, name: 'rowboat-server', apiVersion: 0, serverVersion: SERVER_VERSION });
      }
      const m = /^\/rpc\/([^/?]+)$/.exec(req.url);
      if (req.method === 'POST' && m) {
        const kanal = decodeURIComponent(m[1]);
        st.rpc.push({
          kanal, body, authorization: req.headers.authorization, contentType: req.headers['content-type'],
          organisation: req.headers['x-vibemind-organisation'],
        });
        if (req.headers.authorization !== `Bearer ${TOKEN}`) {
          return antworte(res, 401, { error: { code: 'unauthorized', message: 'missing or invalid bearer token' } });
        }
        const h = rpc[kanal];
        if (!h) return antworte(res, 404, { error: { code: 'unknown_channel', message: `unknown channel: ${kanal}` } });
        return h(req, res, body === '' ? undefined : JSON.parse(body));
      }
      res.statusCode = 404;
      res.end();
    });
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    st.upgrades.push({ url: req.url, authorization: req.headers.authorization, organisation: req.headers['x-vibemind-organisation'] });
    if (req.url !== '/events' || req.headers.authorization !== `Bearer ${TOKEN}`) {
      ws.close(4401, 'unauthorized');
      return;
    }
    const conn = { ws, seq: 0, subs: new Set() };
    conn.send = (msg) => { conn.seq += 1; ws.send(JSON.stringify({ seq: conn.seq, ...msg })); };
    st.verbindungen.push(conn);
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      st.nachrichten.push(msg);
      if (msg.type === 'hello') {
        st.hellos.push(msg);
        conn.send({ type: 'welcome', apiVersion: 0, serverVersion: SERVER_VERSION, capabilities: [] });
      } else if (msg.type === 'subscribe') conn.subs.add(msg.turnId);
      else if (msg.type === 'unsubscribe') conn.subs.delete(msg.turnId);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    st,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    letzte: () => st.verbindungen[st.verbindungen.length - 1],
    offen: () => st.verbindungen.filter((c) => c.ws.readyState === 1),
    async close() {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

function neu(kern, extra = {}) {
  return createRowboatDirektVerbindung({
    baseUrl: kern.baseUrl,
    token: TOKEN,
    clientName: 'vibemind-test',
    clientVersion: '0.0.1',
    backoffMinMs: 10,
    backoffMaxMs: 40,
    logger: sammleLogger(),
    ...extra,
  });
}

async function fehlerVon(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail('kein Fehler');
}

// ---------- Aufbau ----------

test('Aufbau: baseUrl muss http(s) sein, Token Pflicht; Meldungen ohne Token', () => {
  for (const baseUrl of ['ftp://kern.beispiel.test', 'kern.beispiel.test', '', undefined, `http://n:${TOKEN}@kern.beispiel.test`]) {
    const err = (() => { try { createRowboatDirektVerbindung({ baseUrl, token: TOKEN }); } catch (e) { return e; } })();
    assert.ok(err instanceof Error, `kein Fehler fuer ${baseUrl}`);
    assert.ok(!err.message.includes(TOKEN));
  }
  for (const token of ['', '   ', undefined, 42]) {
    assert.throws(() => createRowboatDirektVerbindung({ baseUrl: 'http://kern.beispiel.test', token }), /Token/);
  }
});

// ---------- RPC ----------

test('rpc: POST /rpc/<kanal> mit Bearer und JSON, Ergebnis kommt zurueck', async (t) => {
  const kern = await falscherKern({ rpc: { 'sessions:list': (req, res, body) => antworte(res, 200, { sessions: [{ id: 's1' }], echo: body }) } });
  t.after(() => kern.close());
  const v = neu(kern);
  const r = await v.rpc('sessions:list', { limit: 2 });
  assert.deepEqual(r, { sessions: [{ id: 's1' }], echo: { limit: 2 } });
  assert.equal(kern.st.rpc[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(kern.st.rpc[0].contentType, 'application/json');
  assert.equal(kern.st.rpc[0].kanal, 'sessions:list');
});

test('rpc: ohne args geht null als Body mit', async (t) => {
  const kern = await falscherKern({ rpc: { 'app:ping': (req, res, body) => antworte(res, 200, { body: body === undefined ? 'leer' : body }) } });
  t.after(() => kern.close());
  assert.deepEqual(await neu(kern).rpc('app:ping'), { body: null });
});

test('rpc: Fehlerklassen auth, verboten, unbekannt, server mit Fehler-JSON des Kerns', async (t) => {
  const kern = await falscherKern({
    rpc: {
      'x:verboten': (req, res) => antworte(res, 403, { error: { code: 'forbidden', message: 'key not allowed for this route' } }),
      'x:kaputt': (req, res) => antworte(res, 500, { error: { code: 'internal', message: 'Platte voll' } }),
      'x:html': (req, res) => { res.statusCode = 502; res.end('<html>bad gateway</html>'); },
      'x:anfrage': (req, res) => antworte(res, 400, { error: { code: 'invalid_request', message: 'request failed validation' } }),
    },
  });
  t.after(() => kern.close());
  const v = neu(kern);

  const falsch = createRowboatDirektVerbindung({ baseUrl: kern.baseUrl, token: 'tok_TEST_FALSCH_000', logger: sammleLogger() });
  let err = await fehlerVon(falsch.rpc('sessions:list', {}));
  assert.ok(err instanceof RowboatDirektFehler);
  assert.equal(err.art, 'auth');
  assert.equal(err.status, 401);
  assert.equal(err.code, 'unauthorized');

  err = await fehlerVon(v.rpc('x:verboten', {}));
  assert.equal(err.art, 'verboten');
  assert.equal(err.status, 403);

  err = await fehlerVon(v.rpc('gibt:esnicht', {}));
  assert.equal(err.art, 'unbekannt');
  assert.equal(err.status, 404);
  assert.equal(err.code, 'unknown_channel');

  err = await fehlerVon(v.rpc('x:kaputt', {}));
  assert.equal(err.art, 'server');
  assert.equal(err.status, 500);
  assert.equal(err.code, 'internal');
  assert.match(err.message, /Platte voll/);

  err = await fehlerVon(v.rpc('x:html', {}));
  assert.equal(err.art, 'server');
  assert.equal(err.status, 502);

  err = await fehlerVon(v.rpc('x:anfrage', {}));
  assert.equal(err.art, 'server');
  assert.equal(err.status, 400);
  assert.equal(err.code, 'invalid_request');
});

test('rpc: Netzfehler bei geschlossenem Port -> art netz', async () => {
  const kern = await falscherKern();
  const baseUrl = kern.baseUrl;
  await kern.close();
  const v = createRowboatDirektVerbindung({ baseUrl, token: TOKEN, logger: sammleLogger() });
  const err = await fehlerVon(v.rpc('sessions:list', {}));
  assert.equal(err.art, 'netz');
  assert.equal(err.status, 0);
});

test('rpc: Zeitlimit -> art zeit', async (t) => {
  const kern = await falscherKern({ rpc: { 'x:haengt': () => {} } });
  t.after(() => kern.close());
  const err = await fehlerVon(neu(kern).rpc('x:haengt', {}, { timeoutMs: 50 }));
  assert.equal(err.art, 'zeit');
});

test('rpc: ungueltiger Kanalname wird nicht gesendet', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  for (const kanal of ['', '../health', 'a/b', 'a?b', 'a b', 42]) {
    const err = await fehlerVon(neu(kern).rpc(kanal, {}));
    assert.equal(err.art, 'unbekannt');
  }
  assert.equal(kern.st.rpc.length, 0);
});

// ---------- Organisation (aktive Marke) ----------

test('organisation: jeder rpc traegt x-vibemind-organisation mit der aktiven Marke', async (t) => {
  const kern = await falscherKern({ rpc: { 'app:ping': (req, res) => antworte(res, 200, { ok: true }) } });
  t.after(() => kern.close());
  const v = neu(kern, { organisation: () => 'markeb' });
  await v.rpc('app:ping', {});
  await v.rpc('app:ping', {});
  assert.deepEqual(kern.st.rpc.map((r) => r.organisation), ['markeb', 'markeb']);
  assert.equal(kern.st.rpc[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(kern.st.rpc[0].contentType, 'application/json');
});

test('organisation: der Rueckruf wird bei jedem rpc neu gefragt, ohne Neuaufbau', async (t) => {
  const kern = await falscherKern({ rpc: { 'app:ping': (req, res) => antworte(res, 200, { ok: true }) } });
  t.after(() => kern.close());
  const marken = ['markeb', 'acme'];
  let fragen = 0;
  const v = neu(kern, { organisation: () => marken[fragen++] });
  await v.rpc('app:ping', {});
  await v.rpc('app:ping', {});
  assert.equal(fragen, 2);
  assert.deepEqual(kern.st.rpc.map((r) => r.organisation), ['markeb', 'acme']);
});

test('organisation: fehlt, leer, wirft oder ungueltig -> kein Kopf, rpc laeuft trotzdem, keine Logzeile', async (t) => {
  const kern = await falscherKern({ rpc: { 'app:ping': (req, res) => antworte(res, 200, { ok: true }) } });
  t.after(() => kern.close());
  const faelle = [
    ['fehlt', undefined],
    ['kein Rueckruf', 'markeb'],
    ['leer', () => ''],
    ['wirft', () => { throw new Error('kaputt'); }],
    ['Leerzeichen und Grossbuchstabe', () => 'Marke B'],
    ['kein Text', () => 42],
    ['undefined', () => undefined],
  ];
  for (const [name, organisation] of faelle) {
    const logger = sammleLogger();
    const v = neu(kern, { organisation, logger });
    assert.deepEqual(await v.rpc('app:ping', {}), { ok: true }, name);
    const letzte = kern.st.rpc[kern.st.rpc.length - 1];
    assert.equal(letzte.organisation, undefined, `Kopf bei ${name}`);
    assert.equal(letzte.authorization, `Bearer ${TOKEN}`, name);
    assert.deepEqual(logger.aufrufe, [], `Logzeile bei ${name}`);
  }
  assert.equal(kern.st.rpc.length, faelle.length);
});

test('organisation: GET /health und der WebSocket-Aufbau tragen den Kopf nie', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  let fragen = 0;
  const v = neu(kern, { organisation: () => { fragen += 1; return 'markeb'; } });
  t.after(() => v.stop());
  await v.gesundheit();
  assert.equal(kern.st.health[0].organisation, undefined);
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  assert.equal(kern.st.upgrades[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(kern.st.upgrades[0].organisation, undefined);
  assert.equal(fragen, 0, 'Rueckruf nur fuer rpc');
});

// ---------- Gesundheit ----------

test('gesundheit: GET /health ohne Token, Versionen werden gemerkt', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern);
  assert.deepEqual(v.versionen(), { serverVersion: null, apiVersion: null });
  const g = await v.gesundheit();
  assert.deepEqual(g, { ok: true, name: 'rowboat-server', apiVersion: 0, serverVersion: SERVER_VERSION });
  assert.equal(kern.st.health[0].authorization, undefined);
  assert.deepEqual(v.versionen(), { serverVersion: SERVER_VERSION, apiVersion: 0 });
});

test('gesundheit: fremder Dienst -> server, haengt -> zeit, Port zu -> netz', async (t) => {
  const fremd = await falscherKern({ health: (req, res) => antworte(res, 200, { ok: true, name: 'etwas-anderes' }) });
  t.after(() => fremd.close());
  assert.equal((await fehlerVon(neu(fremd).gesundheit())).art, 'server');

  const haengt = await falscherKern({ health: () => {} });
  t.after(() => haengt.close());
  assert.equal((await fehlerVon(neu(haengt).gesundheit({ timeoutMs: 50 }))).art, 'zeit');

  const zu = await falscherKern();
  const baseUrl = zu.baseUrl;
  await zu.close();
  const v = createRowboatDirektVerbindung({ baseUrl, token: TOKEN, logger: sammleLogger() });
  assert.equal((await fehlerVon(v.gesundheit())).art, 'netz');
});

// ---------- WebSocket ----------

test('ws: Token im Kopf, nicht in der URL; hello mit nur registrierten Faehigkeiten; welcome -> verbunden', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern);
  t.after(() => v.stop());
  v.setzeFaehigkeit('open-url', async () => ({ ok: true }));
  v.setzeFaehigkeit('notifications', () => null);
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  const info = await verbunden;
  assert.equal(kern.st.upgrades[0].url, '/events');
  assert.equal(kern.st.upgrades[0].authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(kern.st.hellos[0], { type: 'hello', v: 1, client: { name: 'vibemind-test', version: '0.0.1' }, capabilities: ['open-url', 'notifications'] });
  assert.equal(info.serverVersion, SERVER_VERSION);
  assert.equal(info.apiVersion, 0);
  assert.equal(info.wiederverbunden, false);
  assert.equal(v.verbunden, true);
  assert.deepEqual(v.versionen(), { serverVersion: SERVER_VERSION, apiVersion: 0 });
  assert.throws(() => v.setzeFaehigkeit('focus-client', () => null), /vor start/);
});

test('ws: Ereignisse werden als ereignis(kanal, payload) weitergereicht', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern);
  t.after(() => v.stop());
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  const ereignis = new Promise((r) => v.once('ereignis', (kanal, payload) => r({ kanal, payload })));
  kern.letzte().send({ type: 'event', channel: 'sessions:events', payload: { art: 'neu', id: 's9' } });
  assert.deepEqual(await ereignis, { kanal: 'sessions:events', payload: { art: 'neu', id: 's9' } });
});

test('ws: abonniereTurn sendet subscribe, nach Wiederverbindung erneut; kuendigeTurn sendet unsubscribe', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern);
  t.after(() => v.stop());
  v.abonniereTurn('turn-vorher'); // vor dem Verbinden: wird mit dem welcome gesendet
  const erstes = new Promise((r) => v.once('verbunden', r));
  v.start();
  await erstes;
  v.abonniereTurn('turn-a');
  v.abonniereTurn('turn-a'); // doppelt: nur einmal
  v.abonniereTurn('turn-b');
  await bis(() => kern.letzte().subs.size === 3);
  v.kuendigeTurn('turn-b');
  await bis(() => kern.letzte().subs.size === 2);
  const ersteSubs = kern.st.nachrichten.filter((m) => m.type === 'subscribe').map((m) => m.turnId);
  assert.deepEqual(ersteSubs, ['turn-vorher', 'turn-a', 'turn-b']);
  assert.deepEqual(kern.st.nachrichten.filter((m) => m.type === 'unsubscribe').map((m) => m.turnId), ['turn-b']);

  const getrennt = new Promise((r) => v.once('getrennt', r));
  const zweites = new Promise((r) => v.once('verbunden', r));
  kern.letzte().ws.close(1001, 'server shutting down');
  const grund = await getrennt;
  assert.equal(grund.grund, 'server');
  const info = await zweites;
  assert.equal(info.wiederverbunden, true);
  assert.equal(kern.st.verbindungen.length, 2);
  await bis(() => kern.letzte().subs.size === 2);
  assert.deepEqual([...kern.letzte().subs].sort(), ['turn-a', 'turn-vorher']);
});

test('ws: Faehigkeiten - Antwort, unbekannt, Handler-Fehler ohne Stack, fireAndForget ohne Antwort', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern);
  t.after(() => v.stop());
  const leise = [];
  v.setzeFaehigkeit('open-url', async (payload) => ({ geoeffnet: payload.url }));
  v.setzeFaehigkeit('notifications', (payload) => { leise.push(payload); });
  v.setzeFaehigkeit('loopback-bind', () => { throw new Error('Port belegt\nzweite Zeile'); });
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  const conn = kern.letzte();
  const antworten = () => kern.st.nachrichten.filter((m) => m.type === 'capability-response');

  conn.send({ type: 'capability-request', id: 'cap-1', capability: 'open-url', payload: { url: 'https://beispiel.test/' } });
  conn.send({ type: 'capability-request', id: 'cap-2', capability: 'browser-control', payload: {} });
  conn.send({ type: 'capability-request', id: 'cap-3', capability: 'loopback-bind', payload: {} });
  conn.send({ type: 'capability-request', id: 'cap-4', capability: 'notifications', payload: { titel: 'Hallo' }, fireAndForget: true });
  await bis(() => antworten().length === 3 && leise.length === 1);
  await warte(30);
  const nachId = Object.fromEntries(antworten().map((a) => [a.id, a]));
  assert.deepEqual(nachId['cap-1'], { type: 'capability-response', id: 'cap-1', ok: true, result: { geoeffnet: 'https://beispiel.test/' } });
  assert.equal(nachId['cap-2'].ok, false);
  assert.match(nachId['cap-2'].error, /browser-control/);
  assert.equal(nachId['cap-3'].ok, false);
  assert.equal(nachId['cap-3'].error, 'Port belegt');
  assert.ok(!/\bat\s/.test(nachId['cap-3'].error), 'kein Stack');
  assert.equal(nachId['cap-4'], undefined, 'fireAndForget bekommt keine Antwort');
  assert.deepEqual(leise, [{ titel: 'Hallo' }]);
});

test('ws: Faehigkeiten - Fehlertext geht durch entschaerfe() (Pfadschutz), Ergebnisse nicht', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = neu(kern, { entschaerfe: (text) => String(text).split('/home/beispiel').join('<Heimordner>') });
  t.after(() => v.stop());
  v.setzeFaehigkeit('open-url', async () => ({ pfad: '/home/beispiel/x' }));
  v.setzeFaehigkeit('loopback-bind', () => { throw new Error("EACCES: open '/home/beispiel/geheim.txt'"); });
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  const conn = kern.letzte();
  const antworten = () => kern.st.nachrichten.filter((m) => m.type === 'capability-response');
  conn.send({ type: 'capability-request', id: 'cap-a', capability: 'open-url', payload: {} });
  conn.send({ type: 'capability-request', id: 'cap-b', capability: 'loopback-bind', payload: {} });
  await bis(() => antworten().length === 2);
  const nachId = Object.fromEntries(antworten().map((a) => [a.id, a]));
  assert.deepEqual(nachId['cap-a'].result, { pfad: '/home/beispiel/x' });
  assert.equal(nachId['cap-b'].error, "EACCES: open '<Heimordner>/geheim.txt'");
});

test('ws: 4401 -> getrennt(auth) und fehler(auth), keine Wiederverbindung', async (t) => {
  const kern = await falscherKern();
  t.after(() => kern.close());
  const v = createRowboatDirektVerbindung({ baseUrl: kern.baseUrl, token: 'tok_TEST_FALSCH_000', backoffMinMs: 10, backoffMaxMs: 20, logger: sammleLogger() });
  t.after(() => v.stop());
  const fehler = [];
  v.on('fehler', (e) => fehler.push(e));
  const getrennt = new Promise((r) => v.once('getrennt', r));
  v.start();
  const g = await getrennt;
  assert.equal(g.grund, 'auth');
  assert.equal(g.code, 4401);
  await warte(150);
  assert.equal(kern.st.upgrades.length, 1, 'kein weiterer Versuch');
  assert.ok(fehler.some((e) => e.art === 'auth'));
  assert.equal(v.verbunden, false);
});

test('ws: stop() trennt, beendet Wiederverbindung und laufende rpc', async (t) => {
  const kern = await falscherKern({ rpc: { 'x:haengt': () => {} } });
  t.after(() => kern.close());
  const v = neu(kern);
  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  const laufend = v.rpc('x:haengt', {}, { timeoutMs: 5000 });
  await bis(() => kern.st.rpc.length === 1);
  const getrennt = new Promise((r) => v.once('getrennt', r));
  v.stop();
  assert.equal((await getrennt).grund, 'gestoppt');
  const err = await fehlerVon(laufend);
  assert.equal(err.art, 'netz');
  assert.equal(err.code, 'gestoppt');
  await bis(() => kern.offen().length === 0);
  await warte(120);
  assert.equal(kern.st.verbindungen.length, 1, 'keine neue Verbindung nach stop');
  assert.equal(v.verbunden, false);
});

// ---------- Wartezeit und Zeitgeber ----------

test('wartezeit: exponentiell, gedeckelt, mit Zufallsanteil', () => {
  const o = { minMs: 1000, maxMs: 30000 };
  assert.equal(wartezeit(0, { ...o, zufall: () => 1 }), 1000);
  assert.equal(wartezeit(0, { ...o, zufall: () => 0 }), 500);
  assert.equal(wartezeit(1, { ...o, zufall: () => 1 }), 2000);
  assert.equal(wartezeit(3, { ...o, zufall: () => 1 }), 8000);
  assert.equal(wartezeit(10, { ...o, zufall: () => 1 }), 30000);
  assert.equal(wartezeit(50, { ...o, zufall: () => 0 }), 15000);
  for (let i = 0; i < 20; i++) {
    const w = wartezeit(i, { ...o, zufall: Math.random });
    assert.ok(w >= 500 && w <= 30000);
  }
});

class FalscherSocket extends EventEmitter {
  constructor(url, opts) {
    super();
    this.url = url;
    this.opts = opts;
    this.readyState = 0;
    this.gesendet = [];
    FalscherSocket.alle.push(this);
  }
  send(text) { this.gesendet.push(JSON.parse(text)); }
  close() { this.terminate(); }
  terminate() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', 1006, Buffer.from(''));
  }
}
FalscherSocket.alle = [];

function falscheZeit() {
  const offen = new Map();
  let naechste = 1;
  return {
    offen,
    setTimeout(fn, ms) { const id = naechste++; offen.set(id, { fn, ms }); return id; },
    clearTimeout(id) { offen.delete(id); },
    feuere(id) { const e = offen.get(id); offen.delete(id); e.fn(); },
  };
}

test('Zeitgeber injiziert: Backoff waechst bis zur Decke, Erfolg setzt zurueck, nach stop kein Versuch', () => {
  FalscherSocket.alle = [];
  const zeit = falscheZeit();
  const v = createRowboatDirektVerbindung({
    baseUrl: 'http://kern.beispiel.test:4711', token: TOKEN, WebSocket: FalscherSocket, timers: zeit,
    backoffMinMs: 100, backoffMaxMs: 400, zufall: () => 1, welcomeTimeoutMs: 999999, logger: sammleLogger(),
  });
  v.start();
  assert.equal(FalscherSocket.alle.length, 1);
  assert.equal(FalscherSocket.alle[0].url, 'ws://kern.beispiel.test:4711/events');
  assert.equal(FalscherSocket.alle[0].opts.headers.authorization, `Bearer ${TOKEN}`);

  const wartezeiten = [];
  for (let i = 0; i < 4; i++) {
    FalscherSocket.alle[FalscherSocket.alle.length - 1].terminate();
    const backoff = [...zeit.offen.entries()].filter(([, e]) => e.ms !== 999999);
    assert.equal(backoff.length, 1, 'genau ein Wiederholungs-Zeitgeber');
    wartezeiten.push(backoff[0][1].ms);
    zeit.feuere(backoff[0][0]);
  }
  assert.deepEqual(wartezeiten, [100, 200, 400, 400]);

  // Erfolg: welcome setzt den Zaehler zurueck
  const s = FalscherSocket.alle[FalscherSocket.alle.length - 1];
  s.readyState = 1;
  s.emit('open');
  assert.equal(s.gesendet[0].type, 'hello');
  s.emit('message', Buffer.from(JSON.stringify({ seq: 1, type: 'welcome', apiVersion: 0, serverVersion: 'x' })));
  assert.equal(v.verbunden, true);
  s.terminate();
  const nachErfolg = [...zeit.offen.values()].filter((e) => e.ms !== 999999);
  assert.deepEqual(nachErfolg.map((e) => e.ms), [100]);

  const anzahl = FalscherSocket.alle.length;
  v.stop();
  assert.equal([...zeit.offen.values()].length, 0, 'stop raeumt alle Zeitgeber ab');
  assert.equal(FalscherSocket.alle.length, anzahl);
});

test('Zeitgeber injiziert: kein welcome in der Frist -> Verbindung wird abgebrochen und neu versucht', () => {
  FalscherSocket.alle = [];
  const zeit = falscheZeit();
  const v = createRowboatDirektVerbindung({
    baseUrl: 'http://kern.beispiel.test:4711', token: TOKEN, WebSocket: FalscherSocket, timers: zeit,
    backoffMinMs: 100, backoffMaxMs: 400, zufall: () => 1, welcomeTimeoutMs: 7000, logger: sammleLogger(),
  });
  v.start();
  const s = FalscherSocket.alle[0];
  s.readyState = 1;
  s.emit('open');
  const frist = [...zeit.offen.entries()].find(([, e]) => e.ms === 7000);
  assert.ok(frist, 'welcome-Frist gesetzt');
  zeit.feuere(frist[0]);
  assert.equal(s.readyState, 3);
  assert.ok([...zeit.offen.values()].some((e) => e.ms === 100), 'neuer Versuch geplant');
  v.stop();
});

// ---------- Token bleibt geheim ----------

test('Token taucht in keiner Meldung, keinem Ereignis und keinem Log auf', async (t) => {
  const logger = sammleLogger();
  const kern = await falscherKern({
    rpc: {
      // Der Kern spiegelt das Token absichtlich in seiner Fehlermeldung.
      'x:spiegel': (req, res) => antworte(res, 500, { error: { code: 'internal', message: `kaputt bei ${TOKEN}` } }),
      'x:haengt': () => {},
    },
  });
  t.after(() => kern.close());
  const v = createRowboatDirektVerbindung({ baseUrl: kern.baseUrl, token: TOKEN, clientName: 'vibemind-test', backoffMinMs: 10, backoffMaxMs: 20, logger });
  t.after(() => v.stop());
  const ereignisse = sammleEreignisse(v);
  const fehler = [];
  v.setzeFaehigkeit('loopback-bind', () => { throw new Error(`geheim ${TOKEN} drin`); });

  fehler.push(await fehlerVon(v.rpc('x:spiegel', {})));
  fehler.push(await fehlerVon(v.rpc('x:haengt', {}, { timeoutMs: 30 })));
  fehler.push(await fehlerVon(v.rpc('gibt:esnicht', {})));
  fehler.push(await fehlerVon(v.rpc(`kaputt/${TOKEN}`, {})));

  const verbunden = new Promise((r) => v.once('verbunden', r));
  v.start();
  await verbunden;
  kern.letzte().send({ type: 'capability-request', id: 'cap-9', capability: 'loopback-bind', payload: {} });
  kern.letzte().send({ type: 'error', code: 'bad_message', message: `unrecognized ${TOKEN}` });
  await bis(() => kern.st.nachrichten.some((m) => m.type === 'capability-response'));
  const antwort = kern.st.nachrichten.find((m) => m.type === 'capability-response');
  assert.ok(!antwort.error.includes(TOKEN), 'Token in capability-response');

  // Netzfehler, dann 4401 (falsches Token beim selben Objekt geht nicht -> eigener Durchlauf)
  const zu = await falscherKern();
  const baseZu = zu.baseUrl;
  await zu.close();
  const v2 = createRowboatDirektVerbindung({ baseUrl: baseZu, token: TOKEN, backoffMinMs: 10, backoffMaxMs: 20, logger });
  const e2 = sammleEreignisse(v2);
  fehler.push(await fehlerVon(v2.rpc('sessions:list', {})));
  fehler.push(await fehlerVon(v2.gesundheit()));
  v2.start();
  await warte(80);
  v2.stop();

  const kern4401 = await falscherKern();
  t.after(() => kern4401.close());
  const geheim2 = 'tok_TEST_ANDERS_456';
  const v3 = createRowboatDirektVerbindung({ baseUrl: kern4401.baseUrl, token: geheim2, logger });
  const e3 = sammleEreignisse(v3);
  const g3 = new Promise((r) => v3.once('getrennt', r));
  v3.start();
  await g3;
  fehler.push(await fehlerVon(v3.rpc('sessions:list', {})));

  const alles = util.inspect({ fehler: fehler.map((f) => ({ msg: f.message, str: String(f), stack: f.stack, f })), ereignisse, e2, e3, log: logger.aufrufe, v, v2, v3 }, { depth: 8 });
  assert.ok(!alles.includes(TOKEN), 'Token geleakt');
  assert.ok(!alles.includes(geheim2), 'zweites Token geleakt');
  assert.ok(logger.aufrufe.length > 0, 'es wurde ueberhaupt geloggt');
  assert.ok(ereignisse.length > 0 && e3.length > 0, 'es gab Ereignisse');
});

// P4-Nachtrag: lehnt der Kern (oder ein Proxy davor) schon den WS-Upgrade mit HTTP 401/403 ab, ist das
// dieselbe Lage wie Close 4401: Anmeldung abgelehnt, keine Wiederverbindungs-Schleife.
for (const status of [401, 403]) {
  test(`ws: Upgrade mit HTTP ${status} abgelehnt -> getrennt(auth), fehler(auth), keine Wiederverbindung`, { timeout: 5000 }, async (t) => {
    const upgrades = [];
    const server = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    server.on('upgrade', (req, socket) => {
      upgrades.push(req.url);
      socket.end(`HTTP/1.1 ${status} Nope\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const logger = sammleLogger();
    const v = createRowboatDirektVerbindung({
      baseUrl: `http://127.0.0.1:${server.address().port}`, token: TOKEN, backoffMinMs: 10, backoffMaxMs: 20, logger,
    });
    t.after(() => v.stop());
    const fehler = [];
    v.on('fehler', (e) => fehler.push(e));
    const getrennt = new Promise((r) => v.once('getrennt', r));
    v.start();
    const g = await getrennt;
    assert.equal(g.grund, 'auth');
    await warte(150);
    assert.equal(upgrades.length, 1, 'kein weiterer Versuch');
    const auth = fehler.find((e) => e.art === 'auth');
    assert.ok(auth, 'fehler(auth) gemeldet');
    assert.equal(auth.status, status);
    assert.equal(v.verbunden, false);
    assert.ok(!util.inspect({ fehler, g, log: logger.aufrufe }, { depth: 6 }).includes(TOKEN), 'Token geleakt');
  });
}
