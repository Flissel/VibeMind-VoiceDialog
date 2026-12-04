const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  RENDERER_DIST_ENV, WORKSPACE_HTML_CSP, erstelleDirektAppHandler, registriereDirektProtokoll,
  rendererDistPfad, rendererDistPruefen, workspaceResponseDecision,
} = require('./rowboat-direkt-protokoll');

// Erfundenes Token. Es darf in keiner Antwort (Kopf oder Rumpf) und bei keinem fremden Host auftauchen.
const TOKEN = 'tok_TEST_PROTOKOLL_789';
const GEHEIM_INHALT = 'GEHEIMER-INHALT-AUSSERHALB';

function tempDist(t) {
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-direkt-'));
  t.after(() => fs.rmSync(basis, { recursive: true, force: true }));
  const dist = path.join(basis, 'dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'fonts'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Beispiel</title>');
  fs.writeFileSync(path.join(dist, 'assets', 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dist, 'assets', 'stil.css'), 'body{}');
  fs.writeFileSync(path.join(dist, 'assets', 'logo.svg'), '<svg/>');
  fs.writeFileSync(path.join(dist, 'fonts', 'f.woff2'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(dist, 'daten.bin'), Buffer.from([0, 1]));
  // Daneben, mit gleichem Namensanfang: darf nie erreichbar sein.
  fs.mkdirSync(path.join(basis, 'dist-geheim'));
  fs.writeFileSync(path.join(basis, 'dist-geheim', 'x.txt'), GEHEIM_INHALT);
  fs.writeFileSync(path.join(basis, 'geheim.txt'), GEHEIM_INHALT);
  let verbindung = false;
  try {
    fs.symlinkSync(path.join(basis, 'dist-geheim'), path.join(dist, 'ausbruch'), 'junction');
    verbindung = true;
  } catch {
    verbindung = false;
  }
  return { basis, dist, verbindung };
}

function anfrage(url, init) {
  return new Request(url, init);
}

async function alsText(res) {
  const kopf = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n');
  const rumpf = await res.text();
  return { kopf, rumpf, alles: `${res.status}\n${kopf}\n${rumpf}` };
}

// ---------- Renderer-Build ----------

test('Renderer-Build: Pfad aus Umgebung oder injiziert; brauchbar nur mit index.html', (t) => {
  const { dist, basis } = tempDist(t);
  assert.equal(rendererDistPfad({ env: { [RENDERER_DIST_ENV]: dist } }), dist);
  assert.equal(rendererDistPfad({ env: { [RENDERER_DIST_ENV]: dist }, pfad: basis }), basis, 'injiziert geht vor');
  assert.equal(rendererDistPfad({ env: {} }), null);
  assert.equal(rendererDistPfad({ env: { [RENDERER_DIST_ENV]: '  ' } }), null);
  assert.equal(rendererDistPruefen(dist), true);
  assert.equal(rendererDistPruefen(basis), false, 'ohne index.html');
  assert.equal(rendererDistPruefen(path.join(basis, 'fehlt')), false);
  assert.equal(rendererDistPruefen(null), false);
  assert.equal(rendererDistPruefen('relativ/dist'), false, 'nur absolute Pfade');
});

test('app://-/: liefert Dateien aus dem Build mit passendem MIME-Typ, SPA-Pfade bekommen index.html', async (t) => {
  const { dist } = tempDist(t);
  const handler = erstelleDirektAppHandler({ rendererDist: dist, zugang: () => null, fetch: () => assert.fail('kein fetch') });
  const faelle = [
    ['app://-/index.html', 'text/html', '<!doctype html>'],
    ['app://-/', 'text/html', '<!doctype html>'],
    ['app://-', 'text/html', '<!doctype html>'],
    ['app://-/sessions/abc', 'text/html', '<!doctype html>'],
    ['app://-/assets/app.js', 'text/javascript', 'console.log'],
    ['app://-/assets/stil.css', 'text/css', 'body'],
    ['app://-/assets/logo.svg', 'image/svg+xml', '<svg'],
    ['app://-/fonts/f.woff2', 'font/woff2', null],
    ['app://-/daten.bin', 'application/octet-stream', null],
    ['app://-/assets/app.js?v=7', 'text/javascript', 'console.log'],
  ];
  for (const [url, typ, anfang] of faelle) {
    const res = await handler(anfrage(url));
    assert.equal(res.status, 200, url);
    assert.ok((res.headers.get('content-type') || '').startsWith(typ), `${url}: ${res.headers.get('content-type')}`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', url);
    const text = await res.text();
    if (anfang) assert.ok(text.startsWith(anfang), url);
  }
  const fehlt = await handler(anfrage('app://-/assets/fehlt.js'));
  assert.equal(fehlt.status, 404);
});

test('app://-/: Ausbrueche werden mit 404 abgelehnt (.., kodiert, Backslash, Laufwerk, absolut, NUL, Verbindung)', async (t) => {
  const { dist, verbindung } = tempDist(t);
  const handler = erstelleDirektAppHandler({ rendererDist: dist, zugang: () => null, fetch: () => assert.fail('kein fetch') });
  const boese = [
    'app://-/../geheim.txt',
    'app://-/%2e%2e/geheim.txt',
    'app://-/%2e%2e%2fgeheim.txt',
    'app://-/assets/%2e%2e%2f%2e%2e%2fgeheim.txt',
    'app://-/..%2fdist-geheim%2fx.txt',
    'app://-/%2E%2E%5Cgeheim.txt',
    'app://-/..%5c..%5cgeheim.txt',
    'app://-/assets%5c..%5c..%5cgeheim.txt',
    'app://-/C:/Windows/win.ini',
    'app://-/C%3A%5CWindows%5Cwin.ini',
    'app://-/%2Fetc%2Fpasswd',
    'app://-//etc/passwd',
    'app://-/index.html%00.js',
    'app://-/%00',
    'app://-/index.html::$DATA',
    'app://-/... /geheim.txt',
    'app://-/%252e%252e/geheim.txt',
    'app://-/%E0%A4%A',
    'app://-/ausbruch/x.txt',
  ];
  for (const url of boese) {
    const res = await handler(anfrage(url));
    const { rumpf } = await alsText(res);
    assert.equal(res.status, 404, url);
    assert.ok(!rumpf.includes(GEHEIM_INHALT), `Inhalt von aussen bei ${url}`);
  }
  if (!verbindung) t.diagnostic('Junction konnte nicht angelegt werden; Verbindungs-Fall nur als 404 ohne Ziel geprueft');
});

test('app://-/: ohne brauchbaren Build 404 statt Absturz', async () => {
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => null });
  const res = await handler(anfrage('app://-/index.html'));
  assert.equal(res.status, 404);
});

// ---------- Workspace-Weiterleitung ----------

async function falscherKern(t) {
  const st = { anfragen: [] };
  const server = http.createServer((req, res) => {
    st.anfragen.push({ url: req.url, method: req.method, authorization: req.headers.authorization, range: req.headers.range });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.statusCode = 401;
      res.end('{"error":{"code":"unauthorized"}}');
      return;
    }
    const u = req.url.split('?')[0];
    // Kopfzeilen, die nie zum Renderer duerfen
    res.setHeader('set-cookie', 'sitzung=abc');
    res.setHeader('x-echo-auth', String(req.headers.authorization));
    if (u === '/workspace/notes/a.md') {
      res.setHeader('content-type', 'text/markdown; charset=utf-8');
      res.end('# Beispiel');
    } else if (u === '/workspace/media/v.mp4') {
      const daten = Buffer.alloc(100, 7);
      res.setHeader('content-type', 'video/mp4');
      res.setHeader('accept-ranges', 'bytes');
      const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
      if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        res.statusCode = 206;
        res.setHeader('content-range', `bytes ${a}-${b}/100`);
        res.setHeader('content-length', String(b - a + 1));
        res.end(daten.subarray(a, b + 1));
      } else {
        res.setHeader('content-length', '100');
        res.end(daten);
      }
    } else if (u === '/workspace/knowledge/k.html') {
      res.setHeader('content-type', 'text/html');
      res.end('<p>Konzept</p>');
    } else if (u === '/workspace/knowledge/ohne') {
      res.end('roh');
    } else if (u === '/workspace/notes/Mein%20Plan%23.md') {
      res.setHeader('content-type', 'text/markdown');
      res.end('ok');
    } else if (u === '/workspace/umleiten') {
      res.statusCode = 302;
      res.setHeader('location', st.fangUrl || 'http://127.0.0.1:1/fang');
      res.end();
    } else if (u === '/workspace/kaputt') {
      res.statusCode = 500;
      res.setHeader('content-type', 'text/plain');
      res.end(`interner Fehler ${req.headers.authorization}`);
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return { st, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

async function fangServer(t) {
  const st = { anfragen: [] };
  const server = http.createServer((req, res) => {
    st.anfragen.push({ url: req.url, authorization: req.headers.authorization });
    res.end(`gefangen ${req.headers.authorization || ''}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return { st, url: `http://127.0.0.1:${server.address().port}/fang` };
}

function spionFetch(erlaubterUrsprung) {
  const aufrufe = [];
  const f = async (url, init) => {
    aufrufe.push({ url: String(url), init });
    return globalThis.fetch(url, init);
  };
  f.aufrufe = aufrufe;
  f.pruefe = () => {
    for (const a of aufrufe) {
      const auth = new Headers(a.init && a.init.headers).get('authorization');
      if (auth) assert.equal(new URL(a.url).origin, erlaubterUrsprung, `Token an fremden Ursprung: ${a.url}`);
    }
  };
  return f;
}

test('app://workspace: GET mit Bearer an {baseUrl}/workspace, Kopf-Whitelist, Token nie in der Antwort', async (t) => {
  const kern = await falscherKern(t);
  const f = spionFetch(kern.baseUrl);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }), fetch: f });
  const res = await handler(anfrage('app://workspace/notes/a.md'));
  const { kopf, rumpf, alles } = await alsText(res);
  assert.equal(res.status, 200);
  assert.equal(rumpf, '# Beispiel');
  assert.match(res.headers.get('content-type'), /^text\/markdown/);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('x-echo-auth'), null);
  assert.ok(!alles.includes(TOKEN), `Token in Antwort: ${kopf}`);
  assert.deepEqual(kern.st.anfragen.map((a) => [a.method, a.url, a.authorization]), [['GET', '/workspace/notes/a.md', `Bearer ${TOKEN}`]]);
  f.pruefe();
});

test('app://workspace: Range und 206 mit content-range, accept-ranges, content-length gehen durch; HEAD bleibt HEAD', async (t) => {
  const kern = await falscherKern(t);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }) });
  const res = await handler(anfrage('app://workspace/media/v.mp4', { headers: { range: 'bytes=10-19' } }));
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 10-19/100');
  assert.equal(res.headers.get('accept-ranges'), 'bytes');
  assert.equal(res.headers.get('content-length'), '10');
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(Buffer.from(await res.arrayBuffer()).length, 10);
  assert.equal(kern.st.anfragen[0].range, 'bytes=10-19');
  const kopf = await handler(anfrage('app://workspace/media/v.mp4', { method: 'HEAD' }));
  assert.equal(kopf.status, 200);
  assert.equal(kern.st.anfragen[1].method, 'HEAD');
  // Unsinniger Range-Kopf geht nicht mit
  const unsinn = await handler(anfrage('app://workspace/media/v.mp4', { headers: { range: 'zeilen=1-2' } }));
  assert.equal(unsinn.status, 200);
  assert.equal(kern.st.anfragen.at(-1).range, undefined);
});

test('app://workspace: Wissens-HTML bekommt CSP und nosniff wie withWorkspaceHtmlHeaders; ohne Typ nosniff', async (t) => {
  const kern = await falscherKern(t);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }) });
  const html = await handler(anfrage('app://workspace/knowledge/k.html'));
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('content-security-policy'), WORKSPACE_HTML_CSP);
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(html.headers.get('x-dns-prefetch-control'), 'off');
  assert.equal(html.headers.get('content-type'), 'text/html; charset=utf-8');
  const ohne = await handler(anfrage('app://workspace/knowledge/ohne'));
  assert.equal(ohne.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ohne.headers.get('content-security-policy'), null);
  const md = await handler(anfrage('app://workspace/notes/a.md'));
  assert.equal(md.headers.get('content-security-policy'), null);
});

test('workspaceResponseDecision: gleiche Entscheidungen wie im Fork (konzept.ts)', () => {
  assert.equal(workspaceResponseDecision({ relPaths: ['notes/a.html'], contentType: 'text/html' }), 'unveraendert');
  assert.equal(workspaceResponseDecision({ relPaths: ['knowledge/a.html'], contentType: 'text/plain' }), 'konzept');
  assert.equal(workspaceResponseDecision({ relPaths: ['Knowledge. /a.HTM'], contentType: null }), 'konzept');
  assert.equal(workspaceResponseDecision({ relPaths: ['knowledge/a'], contentType: 'application/xhtml+xml' }), 'konzept');
  assert.equal(workspaceResponseDecision({ relPaths: ['knowledge/a.png'], contentType: 'image/png' }), 'unveraendert');
  assert.equal(workspaceResponseDecision({ relPaths: ['knowledge/a.bin'], contentType: 'application/octet-stream' }), 'nosniff');
  assert.equal(workspaceResponseDecision({ relPaths: ['knowledge/a.html'], contentType: 'text/plain', ok: false }), 'nosniff');
  assert.equal(workspaceResponseDecision({ relPaths: ['../x'], contentType: 'text/html' }), 'konzept');
  assert.equal(workspaceResponseDecision({ relPaths: ['notes/x'], contentType: 'text/plain', csp: WORKSPACE_HTML_CSP }), 'konzept');
});

test('app://workspace: Pfadsegmente neu kodiert, Query bis auf v= entfernt', async (t) => {
  const kern = await falscherKern(t);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }) });
  const res = await handler(anfrage('app://workspace/notes/Mein%20Plan%23.md?v=3&token=abc&x=1'));
  assert.equal(res.status, 200);
  assert.equal(kern.st.anfragen[0].url, '/workspace/notes/Mein%20Plan%23.md?v=3');
  await handler(anfrage('app://workspace/notes/a.md?x=1'));
  assert.equal(kern.st.anfragen[1].url, '/workspace/notes/a.md');
  await handler(anfrage(`app://workspace/notes/a.md?v=${'9'.repeat(100)}`));
  assert.equal(kern.st.anfragen[2].url, '/workspace/notes/a.md', 'ueberlanges v faellt weg');
});

test('app://workspace: Ausbrueche erreichen den Kern nie (404)', async (t) => {
  const kern = await falscherKern(t);
  const f = spionFetch(kern.baseUrl);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }), fetch: f });
  const boese = [
    'app://workspace/',
    'app://workspace',
    'app://workspace/notes/..%2f..%2frpc%2fx',
    'app://workspace/notes%5c..%5c..%5crpc',
    'app://workspace/notes/%00a.md',
    'app://workspace/./notes/a.md/%2e',
    'app://workspace/%E0%A4%A',
    'app://workspace/C:/Windows/win.ini',
  ];
  for (const url of boese) {
    const res = await handler(anfrage(url));
    assert.equal(res.status, 404, url);
  }
  assert.equal(kern.st.anfragen.length, 0);
  assert.equal(f.aufrufe.length, 0);
  // Ein %2e%2e-Segment loest schon der URL-Parser auf (wie in Chromium); es bleibt unter /workspace/.
  await handler(anfrage('app://workspace/%2e%2e/rpc/x'));
  assert.deepEqual(kern.st.anfragen.map((a) => a.url), ['/workspace/rpc/x']);
  f.pruefe();
});

test('app://workspace: Umleitung des Kerns wird nicht verfolgt, der fremde Host sieht kein Token', async (t) => {
  const kern = await falscherKern(t);
  const fang = await fangServer(t);
  kern.st.fangUrl = fang.url;
  const f = spionFetch(kern.baseUrl);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }), fetch: f });
  const res = await handler(anfrage('app://workspace/umleiten'));
  const { alles } = await alsText(res);
  assert.equal(res.status, 502);
  assert.ok(!alles.includes(TOKEN));
  assert.equal(res.headers.get('location'), null);
  assert.equal(fang.st.anfragen.length, 0, 'fremder Host wurde nicht angefragt');
  f.pruefe();
});

test('app://workspace: Fehlerstatus geht durch, Rumpf ist eigener Kurztext ohne Token; Netzfehler 502; ohne Zugang 503', async (t) => {
  const kern = await falscherKern(t);
  const handler = erstelleDirektAppHandler({ rendererDist: null, zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }) });
  for (const [url, status] of [['app://workspace/kaputt', 500], ['app://workspace/gibtsnicht', 404]]) {
    const res = await handler(anfrage(url));
    const { alles } = await alsText(res);
    assert.equal(res.status, status, url);
    assert.ok(!alles.includes(TOKEN), url);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
  const netz = erstelleDirektAppHandler({
    rendererDist: null,
    zugang: () => ({ baseUrl: kern.baseUrl, token: TOKEN }),
    fetch: async () => { throw new Error(`kaputt ${TOKEN}`); },
  });
  const r502 = await netz(anfrage('app://workspace/notes/a.md'));
  assert.equal(r502.status, 502);
  assert.ok(!(await alsText(r502)).alles.includes(TOKEN));
  let gerufen = 0;
  const ohne = erstelleDirektAppHandler({ rendererDist: null, zugang: () => null, fetch: async () => { gerufen += 1; return new Response(''); } });
  const r503 = await ohne(anfrage('app://workspace/notes/a.md'));
  assert.equal(r503.status, 503);
  assert.equal(gerufen, 0);
});

test('app://workspace: baseUrl mit Pfad-Praefix bleibt unter /<praefix>/workspace/', async () => {
  const aufrufe = [];
  const handler = erstelleDirektAppHandler({
    rendererDist: null,
    zugang: () => ({ baseUrl: 'http://127.0.0.1:9/kern', token: TOKEN }),
    fetch: async (url) => { aufrufe.push(String(url)); return new Response('x', { headers: { 'content-type': 'text/plain' } }); },
  });
  await handler(anfrage('app://workspace/a%2Fb/c.md'));
  assert.deepEqual(aufrufe, ['http://127.0.0.1:9/kern/workspace/a/b/c.md']);
});

test('andere Hosts (space-*, file-preview, unbekannt) -> 404 mit Kurztext, kein fetch', async (t) => {
  const { dist } = tempDist(t);
  let gerufen = 0;
  const handler = erstelleDirektAppHandler({
    rendererDist: dist,
    zugang: () => ({ baseUrl: 'http://127.0.0.1:9', token: TOKEN }),
    fetch: async () => { gerufen += 1; return new Response(''); },
  });
  for (const url of ['app://space-blob/o/s/h', 'app://space-document/o/s/a', 'app://file-preview/x', 'app://fremd/index.html', 'app://127.0.0.1/x']) {
    const res = await handler(anfrage(url));
    const { rumpf, alles } = await alsText(res);
    assert.equal(res.status, 404, url);
    assert.ok(rumpf.length > 0 && rumpf.length < 120, url);
    assert.ok(!alles.includes(TOKEN));
  }
  assert.equal(gerufen, 0);
});

// ---------- Anmeldung an der Sitzung ----------

test('registriereDirektProtokoll: Rechte, Rueckhalt und app-Handler auf der Sitzung (wie registerAppProtocol)', async (t) => {
  const { dist } = tempDist(t);
  const s = {
    handler: null, check: null, request: null, beforeRequest: null,
    setPermissionCheckHandler(fn) { this.check = fn; },
    setPermissionRequestHandler(fn) { this.request = fn; },
    webRequest: { onBeforeRequest(fn) { s.beforeRequest = fn; } },
    protocol: { handle(scheme, fn) { assert.equal(scheme, 'app'); s.handler = fn; } },
  };
  registriereDirektProtokoll(s, { rendererDist: dist, zugang: () => null });
  assert.equal(typeof s.handler, 'function');
  assert.equal(typeof s.beforeRequest, 'function');
  assert.equal(s.check(null, 'media'), true);
  assert.equal(s.check(null, 'geolocation'), false);
  const res = await s.handler(anfrage('app://-/index.html'));
  assert.equal(res.status, 200);
});

test('registriereDirektProtokoll: Netzsperre immer an – nichts verlaesst die Sitzung ausser app/data/blob/about', async (t) => {
  const { dist } = tempDist(t);
  const neueSitzung = () => {
    const s = {
      beforeRequest: null,
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      webRequest: { onBeforeRequest(fn) { s.beforeRequest = fn; } },
      protocol: { handle() {} },
    };
    s.frage = (details) => {
      let antwort;
      s.beforeRequest(details, (a) => { antwort = a; });
      return antwort;
    };
    return s;
  };
  const haupt = { url: 'app://-/index.html', parent: null, frameTreeNodeId: 1 };
  // ohne eingespritzte Sperre: eigene Vorgabe
  const s = neueSitzung();
  registriereDirektProtokoll(s, { rendererDist: dist, zugang: () => null, logger: { warn() {}, info() {} } });
  assert.deepEqual(s.frage({ url: 'https://fonts.googleapis.com/css2?family=Roboto', frame: haupt, resourceType: 'stylesheet' }), { cancel: true });
  assert.deepEqual(s.frage({ url: 'wss://beispiel.invalid/x', frame: haupt, resourceType: 'webSocket' }), { cancel: true });
  assert.deepEqual(s.frage({ url: 'file:///C:/erfunden/x.txt', frame: haupt, resourceType: 'xhr' }), { cancel: true });
  assert.deepEqual(s.frage({ url: 'app://-/index.html', resourceType: 'mainFrame' }), {});
  assert.deepEqual(s.frage({ url: 'app://workspace/knowledge/a.md', frame: haupt, resourceType: 'xhr' }), {});
  assert.deepEqual(s.frage({ url: 'data:text/html,x', resourceType: 'mainFrame' }), {});
  // eingespritzte Sperre wird gefragt
  const gefragt = [];
  const s2 = neueSitzung();
  registriereDirektProtokoll(s2, {
    rendererDist: dist,
    zugang: () => null,
    netzSperre: { sperren: (d) => { gefragt.push(d.url); return true; } },
  });
  assert.deepEqual(s2.frage({ url: 'app://-/index.html', resourceType: 'mainFrame' }), { cancel: true });
  assert.deepEqual(gefragt, ['app://-/index.html']);
});
