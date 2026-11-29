// Events without its sign-in page (2026-11-29): the main process asks the service route for the session
// cookie and puts it into the space's own session. The key stays in the main process, goes only to the
// space's own origin, never over http to another machine, and is never logged. All data invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { eventsAccessCookie, keyFile, keyOf, targetOf, readSessionCookie, KEY_FILE_ENV, PATH } = require('./events-access');

const KEY = 'beispiel-dienstschluessel-0123456789-abcdef';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'events-access-'));
const FILE = path.join(DIR, 'vibemind-schluessel');
fs.writeFileSync(FILE, `${KEY}\r\n`);
const ENV = { [KEY_FILE_ENV]: FILE };
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
const SPACE = 'https://events.example.test/start';
const NOW = 1_800_000_000_000;
const ok = (value = 'p.1.2.sig-_A') => ({ status: 200, setCookie: [`event_sitzung=${value}; HttpOnly; Max-Age=43200; Path=/; SameSite=lax; Secure`] });

test('the key: from its own file (not the .env, which the Python backend also gets), at least 32 characters', () => {
  assert.equal(KEY_FILE_ENV, 'EVENT_VIBEMIND_SCHLUESSEL_FILE');
  assert.equal(keyFile({ [KEY_FILE_ENV]: ' C:/x/datei ' }), 'C:/x/datei');
  assert.equal(keyFile({ LOCALAPPDATA: 'C:/Lokal' }), path.join('C:/Lokal', 'VibeMind', 'events', 'vibemind-schluessel'));
  assert.equal(keyFile({}), '');
  assert.equal(keyOf(ENV), KEY, 'trailing CRLF is dropped');
  assert.equal(keyOf({ [KEY_FILE_ENV]: 'egal' }, () => 'x'.repeat(31)), '');
  assert.equal(keyOf({ [KEY_FILE_ENV]: 'egal' }, () => `${'a'.repeat(20)} ${'b'.repeat(20)}`), '', 'no spaces inside');
  assert.equal(keyOf({ [KEY_FILE_ENV]: path.join(DIR, 'fehlt') }), '');
  assert.equal(keyOf({ EVENT_VIBEMIND_SCHLUESSEL: KEY }), '', 'a key in the environment is not used');
});

test('the key goes to https, or to http only on this machine', () => {
  assert.equal(targetOf('https://events.example.test/x').origin, 'https://events.example.test');
  assert.equal(targetOf('http://127.0.0.1:3170/').origin, 'http://127.0.0.1:3170');
  assert.equal(targetOf('http://localhost:3170/').origin, 'http://localhost:3170');
  assert.equal(targetOf('http://events.example.test/'), null, 'never over plain http to another machine');
  assert.equal(targetOf('ftp://events.example.test/'), null);
  assert.equal(targetOf('kaputt'), null);
});

test('the session cookie is read from Set-Cookie, with its lifetime', () => {
  assert.deepEqual(readSessionCookie(ok().setCookie), { value: 'p.1.2.sig-_A', maxAge: 43200 });
  assert.deepEqual(readSessionCookie(['andere=1', 'event_sitzung=a.b; Max-Age=60']), { value: 'a.b', maxAge: 60 });
  assert.equal(readSessionCookie(['andere=1']), null);
  assert.equal(readSessionCookie(['event_sitzung=; Max-Age=0']), null);
  assert.equal(readSessionCookie(['event_sitzung=a b; Max-Age=60']), null);
  assert.equal(readSessionCookie(undefined), null);
});

test('a good answer gives the cookie for the space session, with the attributes the service sets', async () => {
  const asked = [];
  const cookie = await eventsAccessCookie(SPACE, ENV, {
    now: () => NOW, post: async (url, key) => { asked.push([url.origin, key]); return ok(); },
  });
  assert.deepEqual(asked, [['https://events.example.test', KEY]], 'only to the origin of the space');
  assert.deepEqual(cookie, {
    url: 'https://events.example.test/', name: 'event_sitzung', value: 'p.1.2.sig-_A', path: '/',
    httpOnly: true, secure: true, sameSite: 'lax', expirationDate: NOW / 1000 + 43200,
  });
});

test('no key, a bad address, a refusal, no cookie or an error: null, nothing is sent without key', async () => {
  let calls = 0;
  const post = async () => { calls += 1; return ok(); };
  assert.equal(await eventsAccessCookie(SPACE, {}, { post }), null);
  assert.equal(await eventsAccessCookie('http://events.example.test/', ENV, { post }), null);
  assert.equal(calls, 0);
  for (const answer of [{ status: 401 }, { status: 403 }, { status: 404 }, { status: 200, setCookie: [] }]) {
    assert.equal(await eventsAccessCookie(SPACE, ENV, { post: async () => answer }), null);
  }
  assert.equal(await eventsAccessCookie(SPACE, ENV, { post: async () => { throw new Error('ECONNREFUSED'); } }), null);
});

test('the real request: POST to the route, key in X-VibeMind-Dienst, no Origin, no body', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    res.setHeader('Set-Cookie', 'event_sitzung=p.1.2.sig; HttpOnly; Max-Age=43200; Path=/; SameSite=lax');
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const cookie = await eventsAccessCookie(`http://127.0.0.1:${port}/`, ENV);
    assert.equal(cookie.value, 'p.1.2.sig');
    assert.equal(cookie.secure, false);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].method, 'POST');
    assert.equal(seen[0].url, PATH);
    assert.equal(seen[0].headers['x-vibemind-dienst'], KEY);
    assert.equal('origin' in seen[0].headers, false, 'the service refuses calls with Origin');
    assert.equal('sec-fetch-site' in seen[0].headers, false);
    assert.equal(seen[0].headers['content-length'], '0');
  } finally {
    server.close();
  }
});

test('a hanging service is given up after the timeout', async () => {
  const server = http.createServer(() => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    assert.equal(await eventsAccessCookie(`http://127.0.0.1:${port}/`, ENV, { timeoutMs: 50 }), null);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('the manager signs in to Events before the first load and again once the cookie has run out', async () => {
  const { ExternalSpaceManager, EXTERNAL_SPACES } = require('./external-spaces');
  assert.equal(EXTERNAL_SPACES.find((space) => space.id === 'events').access, 'events-dienst');
  const order = [];
  let now = NOW;
  const session = { cookies: { set: async (cookie) => { order.push(`cookie:${cookie.value}`); } }, webRequest: { onBeforeSendHeaders() {} } };
  class View { constructor() { this.webContents = { session, setWindowOpenHandler() {}, on() {} }; } setBounds() {} }
  const window = { on() {}, isDestroyed: () => false, webContents: { send() {} }, setBrowserView() {}, getContentBounds: () => ({ width: 800, height: 600 }) };
  let n = 0;
  const manager = new ExternalSpaceManager(window, {
    BrowserView: View, shell: {}, logger: { log() {} }, now: () => now,
    env: { EVENT_UI_URL: SPACE },
    accessCookies: { 'events-dienst': async (url) => { n += 1; return { url, name: 'event_sitzung', value: `c${n}`, expirationDate: now / 1000 + 43200 }; } },
  });
  manager._load = (id) => { order.push(`load:${id}`); manager.views.get(id).result = { ok: true }; };

  manager.show('events');
  await manager.ready('events');
  assert.deepEqual(order, ['cookie:c1', 'load:events']);

  now += 11 * 3600 * 1000; // still valid: no new sign-in
  manager.show('events');
  await manager.ready('events');
  assert.deepEqual(order, ['cookie:c1', 'load:events']);

  now += 2 * 3600 * 1000; // after 13 hours: sign in again, then load
  manager.show('events');
  await manager.ready('events');
  assert.deepEqual(order, ['cookie:c1', 'load:events', 'cookie:c2', 'load:events']);
  assert.deepEqual(manager._targets(manager.spaces.get('events'))[0].headers, { Cookie: 'event_sitzung=c2' });
});

test('the key never reaches a page, the renderer or a log line', () => {
  const source = fs.readFileSync(path.join(__dirname, 'events-access.js'), 'utf8');
  assert.doesNotMatch(source, /console\.|log\(/, 'events-access.js logs nothing');
  assert.doesNotMatch(source, /env\.EVENT_VIBEMIND_SCHLUESSEL\b|\[['"]EVENT_VIBEMIND_SCHLUESSEL['"]\]/, 'never from the environment');
  for (const file of ['preload.js', 'agentfarm-preload.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, file), 'utf8'), /EVENT_VIBEMIND|events-access/);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'external-spaces.js'), 'utf8'), /log\([^)]*(cookie\.value|EVENT_VIBEMIND)/);
});
