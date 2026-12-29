const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { format } = require('node:util');

const { APP_PARTITION, APP_SCHEME_PRIVILEGES, EMBED_ALLOWED_PERMISSIONS, KONZEPT_ZEIGEN_KANAL, attachEmbedIpc, configureEmbedSession, focusWindow, proxyAppRequest, registerAppProtocol } = require('./rowboat-embed-view');

function fakeWebContents() {
  const handlers = new Map();
  const sent = [];
  return {
    handlers, sent, destroyed: false, mainFrame: { name: 'haupt' },
    ipc: {
      handle: (ch, fn) => { if (handlers.has(ch)) throw new Error(`doppelt: ${ch}`); handlers.set(ch, fn); },
      removeHandler: (ch) => handlers.delete(ch),
    },
    send(ch, p) { sent.push([ch, p]); },
    isDestroyed() { return this.destroyed; },
  };
}
function fakeClient(connected = true) {
  const c = new EventEmitter();
  c.connected = connected;
  c.info = connected ? { port: 4321, token: 'tok-geheim', pid: 1, preloadPath: 'C:/rb/preload.js' } : null;
  c.calls = [];
  c.invoke = async (ch, args) => { c.calls.push([ch, args]); return { ok: true, ch }; };
  return c;
}

/** Was Electron tut, wenn ein Handler ablehnt: der Fehler geht samt Stapel auf die Konsole, sein Text an die Seite. */
async function abgelehnt(fehler, kanal = 'workspace:readFile') {
  const wc = fakeWebContents();
  const client = fakeClient();
  client.invoke = async () => { throw fehler; };
  attachEmbedIpc(wc, client, [kanal]);
  const err = await wc.handlers.get(kanal)({}, {}).then(() => null, (e) => e);
  return { konsole: format(`Error occurred in handler for '${kanal}':`, err), seite: String(err), err };
}

test('ein Fehler zu einer Mitschrift: auf der Konsole nur Art und Fehlerwort, die Seite bekommt den ganzen Text', async () => {
  for (const ort of ['<Arbeitsordner>\\knowledge\\Mitschriften\\Kurse\\2026-12-28 Probetitel.md', '<Arbeitsordner>/knowledge/mitschriften/Kurse/2026-12-28 Probetitel.md', 'knowledge/_konflikte/Mitschriften/Kurse/Probetitel.md']) {
    const fehler = Object.assign(new TypeError(`ENOENT: no such file or directory, lstat '${ort}'`), { code: 'internal', status: 500 });
    fehler.cause = new Error(`auch hier: ${ort}`);
    const { konsole, seite, err } = await abgelehnt(fehler);
    assert.equal(konsole, "Error occurred in handler for 'workspace:readFile': TypeError ENOENT");
    assert.equal(seite, `TypeError: ENOENT: no such file or directory, lstat '${ort}'`);
    assert.equal(err.code, 'internal');
  }
  const ohneWort = await abgelehnt(Object.assign(new Error("Not a file: 'knowledge/Mitschriften/Kurse/EILIG: Probetitel.md'"), { code: 'internal' }));
  assert.equal(ohneWort.konsole, "Error occurred in handler for 'workspace:readFile': Error internal");
  assert.equal((await abgelehnt(new Error('knowledge/Mitschriften/x.md'))).konsole, "Error occurred in handler for 'workspace:readFile': Error");
});

test('jeder andere Fehler steht wie bisher auf der Konsole', async () => {
  for (const text of ["ENOENT: no such file or directory, open '<Arbeitsordner>/knowledge/Notes/a.md'", 'embed_unsupported: x', "open 'knowledge/Meine-Mitschriften/a.md'"]) {
    const fehler = Object.assign(new Error(text), { code: 'internal' });
    const vorher = format(fehler);
    const { konsole, err } = await abgelehnt(fehler);
    assert.equal(err, fehler);
    assert.equal(konsole, `Error occurred in handler for 'workspace:readFile': ${vorher}`);
  }
});

test('jeder Kanal bekommt einen Handler auf genau dieser Ansicht, Aufrufe gehen an den Client', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  attachEmbedIpc(wc, client, ['workspace:exists', 'runs:list']);
  assert.deepEqual([...wc.handlers.keys()], [KONZEPT_ZEIGEN_KANAL, 'konzept:gezeichnetLage', 'kalender:lage', 'kalender:aktion', 'freigaben:liste', 'freigaben:lage', 'freigaben:aktion', 'meetings:termine', 'meetings:lage', 'meetings:aktion', 'workspace:exists', 'runs:list']);
  assert.deepEqual(await wc.handlers.get('workspace:exists')({}, { path: 'a' }), { ok: true, ch: 'workspace:exists' });
  assert.deepEqual(client.calls, [['workspace:exists', { path: 'a' }]]);
});

test('Gezeichnet: voice beantwortet den Kanal selbst, nie als invoke, auch wenn Rowboat ihn meldet', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  const gezeigt = [];
  attachEmbedIpc(wc, client, [KONZEPT_ZEIGEN_KANAL, 'workspace:exists'], {
    onKonzeptZeigen: async (pfad) => { gezeigt.push(pfad); return { gezeigt: true }; },
  });
  const h = wc.handlers.get(KONZEPT_ZEIGEN_KANAL);
  assert.deepEqual(await h({ senderFrame: wc.mainFrame }, { path: 'knowledge\\Konzepte\\.\\Quitte.html' }), { gezeigt: true });
  assert.deepEqual(gezeigt, ['knowledge/Konzepte/Quitte.html']);
  assert.deepEqual(client.calls, []);
});

test('Gezeichnet: Ausbrueche, Kanal, fremde Ordner und Nicht-HTML werden abgelehnt', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  const gezeigt = [];
  attachEmbedIpc(wc, client, [], { onKonzeptZeigen: async (pfad) => { gezeigt.push(pfad); return { gezeigt: true }; } });
  const h = wc.handlers.get(KONZEPT_ZEIGEN_KANAL);
  const boese = [
    'knowledge/../config/x.html', 'knowledge\\..\\config\\x.html', '../knowledge/a.html', 'knowledge/Kanal/a.html',
    'Knowledge\\KANAL \\a.html', 'knowledge/Kanal::$INDEX_ALLOCATION/a.html', 'knowledge/a.html:strom.html', 'config/a.html', 'C:\\Windows\\a.html', 'knowledge/a.md', 'knowledge/a\u0000.html',
    'knowledge/' + 'a'.repeat(1100) + '.html', '', 42,
  ];
  for (const p of boese) await assert.rejects(async () => h({ senderFrame: wc.mainFrame }, { path: p }), /Pfad abgelehnt/, String(p));
  await assert.rejects(async () => h({ senderFrame: wc.mainFrame }, null), /Pfad abgelehnt/);
  assert.deepEqual(gezeigt, []);
  assert.deepEqual(client.calls, []);
});

test('Gezeichnet ohne Ansicht: gezeigt false; Fehler der Ansicht kommen als Fehler an', async () => {
  const wc = fakeWebContents();
  attachEmbedIpc(wc, fakeClient(), []);
  assert.deepEqual(await wc.handlers.get(KONZEPT_ZEIGEN_KANAL)({ senderFrame: wc.mainFrame }, { path: 'knowledge/a.html' }), { gezeigt: false });
  const wc2 = fakeWebContents();
  attachEmbedIpc(wc2, fakeClient(), [], { onKonzeptZeigen: async () => { throw new Error('Abschottung nicht bestaetigt'); } });
  await assert.rejects(async () => wc2.handlers.get(KONZEPT_ZEIGEN_KANAL)({ senderFrame: wc2.mainFrame }, { path: 'knowledge/a.html' }), /Abschottung/);
});

test('Gezeichnet: nur aus Rowboats Hauptrahmen; ein Unterrahmen oder ein Aufruf ohne Rahmen wird abgelehnt', async () => {
  const wc = fakeWebContents();
  const gezeigt = [];
  attachEmbedIpc(wc, fakeClient(), [], { onKonzeptZeigen: async (pfad) => { gezeigt.push(pfad); return { gezeigt: true }; } });
  const h = wc.handlers.get(KONZEPT_ZEIGEN_KANAL);
  await assert.rejects(async () => h({ senderFrame: { name: 'unter' } }, { path: 'knowledge/a.html' }), /Rowboats Oberflaeche/);
  await assert.rejects(async () => h({}, { path: 'knowledge/a.html' }), /Rowboats Oberflaeche/);
  await assert.rejects(async () => h(null, { path: 'knowledge/a.html' }), /Rowboats Oberflaeche/);
  assert.deepEqual(gezeigt, []);
});

test('Kalender: die App beantwortet Lage und Aktion selbst, geprüft und nur aus dem Hauptrahmen', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  const an = [];
  attachEmbedIpc(wc, client, ['kalender:lage', 'kalender:aktion', 'workspace:exists'], {
    onKalenderLage: (...a) => { an.push(a); return true; },
    onKalenderAktion: async (a) => { an.push([a]); return true; },
  });
  const ruf = (kanal, args, senderFrame = wc.mainFrame) => wc.handlers.get(kanal)({ senderFrame }, args);
  const flaeche = { x: 1, y: 2, width: 3, height: 4 };
  assert.deepEqual(await ruf('kalender:lage', { lage: 'sichtbar', flaeche }), { ok: true });
  assert.deepEqual(await ruf('kalender:lage', { lage: 'weg' }), { ok: true });
  assert.deepEqual(await ruf('kalender:aktion', { aktion: 'in-sales' }), { ok: true });
  assert.deepEqual(await ruf('kalender:aktion', { aktion: 'erneut' }), { ok: true });
  for (const args of [null, {}, { lage: 'sichtbar' }, { lage: 'gross' }]) assert.deepEqual(await ruf('kalender:lage', args), { ok: false });
  for (const args of [null, {}, { aktion: 'https://example.test' }]) assert.deepEqual(await ruf('kalender:aktion', args), { ok: false });
  assert.deepEqual(an, [['sichtbar', flaeche], ['weg', null], ['in-sales'], ['erneut']]);
  assert.throws(() => ruf('kalender:lage', { lage: 'weg' }, { name: 'anderer' }));
  assert.deepEqual(client.calls, [], 'geht nie an Rowboat');
});

test('Kalender: ohne Anschluss in der App ist die Antwort ok false', async () => {
  const wc = fakeWebContents();
  attachEmbedIpc(wc, fakeClient(), []);
  assert.deepEqual(await wc.handlers.get('kalender:lage')({ senderFrame: wc.mainFrame }, { lage: 'weg' }), { ok: false });
  assert.deepEqual(await wc.handlers.get('kalender:aktion')({ senderFrame: wc.mainFrame }, { aktion: 'erneut' }), { ok: false });
});

test('Push geht an die Ansicht, nach detach nicht mehr; Handler sind entfernt', () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  const detach = attachEmbedIpc(wc, client, ['workspace:exists']);
  client.emit('push', 'runs:events', { x: 1 });
  detach();
  client.emit('push', 'runs:events', { x: 2 });
  assert.deepEqual(wc.sent, [['runs:events', { x: 1 }]]);
  assert.equal(wc.handlers.size, 0);
  attachEmbedIpc(wc, client, ['workspace:exists']); // erneut anschliessbar ohne „doppelt“
});

test('browser:setVisible {visible:true} meldet den Browser-Bereich, reicht aber trotzdem weiter', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  let notes = 0;
  attachEmbedIpc(wc, client, ['browser:setVisible'], { onBrowserPane: () => { notes += 1; } });
  await wc.handlers.get('browser:setVisible')({}, { visible: false });
  await wc.handlers.get('browser:setVisible')({}, { visible: true });
  assert.equal(notes, 1);
  assert.equal(client.calls.length, 2);
});

test('Push an eine zerstoerte Ansicht wird verworfen', () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  attachEmbedIpc(wc, client, []);
  wc.destroyed = true;
  client.emit('push', 'runs:events', { x: 1 });
  assert.deepEqual(wc.sent, []);
});

test('app://-Proxy: Token im Header, nie in der URL; Range geht durch; kodierte Pfade bleiben', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([url, init]); return new Response('ok', { status: 206 }); };
  const client = fakeClient();
  const res = await proxyAppRequest(new Request('app://workspace/Meine%20Notizen/b%C3%A4r.png?x=1', { headers: { range: 'bytes=0-9' } }), client, fetchImpl);
  assert.equal(res.status, 206);
  const [url, init] = seen[0];
  assert.equal(url, 'http://127.0.0.1:4321/app/workspace/Meine%20Notizen/b%C3%A4r.png?x=1');
  assert.ok(!url.includes('tok-geheim'));
  assert.equal(init.headers.authorization, 'Bearer tok-geheim');
  assert.equal(init.headers.range, 'bytes=0-9');
  assert.equal(init.method, 'GET');
});

test('app://-Proxy: Oberflaeche unter app://-/index.html', async () => {
  const seen = [];
  await proxyAppRequest(new Request('app://-/index.html'), fakeClient(), async (url) => { seen.push(url); return new Response(''); });
  assert.deepEqual(seen, ['http://127.0.0.1:4321/app/-/index.html']);
});

test('app://-Proxy ohne Verbindung: 503, kein Abruf', async () => {
  let called = false;
  const res = await proxyAppRequest(new Request('app://-/index.html'), fakeClient(false), async () => { called = true; return new Response(''); });
  assert.equal(res.status, 503);
  assert.equal(called, false);
});

function fakeSession() {
  const handlers = {};
  return {
    handlers,
    setPermissionRequestHandler(fn) { handlers.request = fn; },
    setPermissionCheckHandler(fn) { handlers.check = fn; },
    webRequest: { onBeforeRequest(fn) { handlers.beforeRequest = fn; } },
  };
}

test('Einbettungssitzung erlaubt nur Rowboats eigene Berechtigungen', () => {
  const ses = fakeSession();
  configureEmbedSession(ses);
  assert.deepEqual([...EMBED_ALLOWED_PERMISSIONS].sort(), ['clipboard-read', 'clipboard-sanitized-write', 'display-capture', 'media']);
  for (const perm of ['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write']) {
    assert.equal(ses.handlers.check(null, perm), true, perm);
    let granted;
    ses.handlers.request(null, perm, (ok) => { granted = ok; });
    assert.equal(granted, true, perm);
  }
  for (const perm of ['geolocation', 'notifications', 'openExternal', 'midi', 'pointerLock', 'fullscreen']) {
    assert.equal(ses.handlers.check(null, perm), false, perm);
    let granted;
    ses.handlers.request(null, perm, (ok) => { granted = ok; });
    assert.equal(granted, false, perm);
  }
});

test('registerAppProtocol haengt am Protokoll genau dieser Sitzung; Schema-Rechte wie in Rowboat', async () => {
  const handled = [];
  const ses = { ...fakeSession(), protocol: { handle: (scheme, fn) => handled.push([scheme, fn]) } };
  registerAppProtocol(ses, fakeClient(), async () => new Response('x'));
  assert.equal(handled[0][0], 'app');
  assert.equal(typeof ses.handlers.request, 'function', 'Berechtigungen der Sitzung nicht eingeschraenkt');
  assert.equal(typeof ses.handlers.beforeRequest, 'function', 'Rueckhalt der Konzept-Flaeche nicht angemeldet');
  assert.equal(await (await handled[0][1](new Request('app://-/index.html'))).text(), 'x');
  assert.equal(APP_PARTITION, 'persist:rowboat-embed');
  assert.deepEqual(APP_SCHEME_PRIVILEGES, { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } });
});

test('app://-Proxy: Abbruch am Upstream schlaegt fehl -> 502, ohne Token oder Ziel im Body', async () => {
  const fetchImpl = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  const res = await proxyAppRequest(new Request('app://-/index.html'), fakeClient(), fetchImpl);
  assert.equal(res.status, 502);
  const body = await res.text();
  assert.equal(body, 'Rowboat nicht erreichbar');
  assert.ok(!body.includes('tok-geheim'));
  assert.ok(!body.includes('127.0.0.1'));
});

test('app://-Proxy leitet den Abbruch des Renderers (request.signal) an den Upstream weiter', async () => {
  const seen = [];
  const controller = new AbortController();
  await proxyAppRequest(new Request('app://-/index.html', { signal: controller.signal }), fakeClient(), async (url, init) => { seen.push(init); return new Response(''); });
  const [init] = seen;
  assert.ok(init.signal, 'signal fehlt im fetch-init');
  assert.equal(init.signal.aborted, false);
  controller.abort();
  assert.equal(init.signal.aborted, true);
});

test('app:consumePendingDeepLink: liefert consumePendingUrl lokal, sonst wird weitergereicht', async () => {
  const wc = fakeWebContents();
  const client = fakeClient();
  const queue = ['rowboat://open?x=1'];
  attachEmbedIpc(wc, client, ['app:consumePendingDeepLink'], { consumePendingUrl: () => queue.shift() || null });
  assert.deepEqual(await wc.handlers.get('app:consumePendingDeepLink')({}, null), { url: 'rowboat://open?x=1' });
  assert.deepEqual(client.calls, []);
  assert.deepEqual(await wc.handlers.get('app:consumePendingDeepLink')({}, null), { ok: true, ch: 'app:consumePendingDeepLink' });
  assert.equal(client.calls.length, 1);
});

function fakeWindow({ minimized = false, destroyed = false } = {}) {
  const calls = [];
  return {
    calls,
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore() { calls.push('restore'); },
    show() { calls.push('show'); },
    focus() { calls.push('focus'); },
  };
}

test('focusWindow: minimiertes Fenster erst restore, dann show und focus', () => {
  const win = fakeWindow({ minimized: true });
  assert.equal(focusWindow(win), true);
  assert.deepEqual(win.calls, ['restore', 'show', 'focus']);
});

test('focusWindow: sichtbares Fenster nur show und focus; fehlendes/zerstoertes nichts', () => {
  const win = fakeWindow();
  focusWindow(win);
  assert.deepEqual(win.calls, ['show', 'focus']);
  const dead = fakeWindow({ destroyed: true });
  assert.equal(focusWindow(dead), false);
  assert.deepEqual(dead.calls, []);
  assert.equal(focusWindow(null), false);
});

test('bringRowboatToFront holt nach dem Space-Wechsel das Hauptfenster nach vorn', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'main.js'), 'utf8');
  const body = src.slice(src.indexOf('function bringRowboatToFront()'), src.indexOf('function handleSpaceNavigation('));
  assert.match(body, /handleSpaceNavigation\(\{ target_space: 'roarboot' \}\)/);
  assert.match(body, /focusRowboatWindow\(mainWindow\);\s*\}\s*$/);
  assert.match(src, /focusWindow: focusRowboatWindow \} = require\('\.\/rowboat-embed-view'\)/);
});
