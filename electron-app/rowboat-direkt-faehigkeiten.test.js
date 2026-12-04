const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const test = require('node:test');

const { ANGEBOTEN, NICHT_ANGEBOTEN, registriereFaehigkeiten } = require('./rowboat-direkt-faehigkeiten');

const T = { timeout: 8000 };
const stillerLogger = { info() {}, warn() {}, error() {}, log() {} };

function falscheVerbindung(rpcAntwort = async () => ({ accepted: true })) {
  const faehigkeiten = new Map();
  const rpcAufrufe = [];
  return {
    faehigkeiten,
    rpcAufrufe,
    setzeFaehigkeit: (name, handler) => faehigkeiten.set(name, handler),
    rpc: async (kanal, args) => { rpcAufrufe.push([kanal, args]); return rpcAntwort(kanal, args); },
  };
}

class FalscheNotification extends EventEmitter {
  static alle = [];
  static unterstuetzt = true;
  static isSupported() { return FalscheNotification.unterstuetzt; }
  constructor(opts) {
    super();
    this.opts = opts;
    this.gezeigt = false;
    FalscheNotification.alle.push(this);
  }
  show() { this.gezeigt = true; }
}

function neu(extra = {}, verbindung = falscheVerbindung()) {
  FalscheNotification.alle = [];
  FalscheNotification.unterstuetzt = true;
  const geoeffnet = [];
  const pushes = [];
  const fokus = [];
  const deps = {
    shell: { openExternal: async (url) => { geoeffnet.push(url); } },
    Notification: FalscheNotification,
    fokus: () => fokus.push(1),
    istFokussiert: () => false,
    sendePush: (kanal, payload) => pushes.push([kanal, payload]),
    spaceName: () => 'Ideen',
    logger: stillerLogger,
    ...extra,
  };
  const griff = registriereFaehigkeiten(verbindung, deps);
  const rufe = (name, payload) => verbindung.faehigkeiten.get(name)(payload);
  return { verbindung, griff, rufe, geoeffnet, pushes, fokus };
}

// ---------- Anmeldung ----------

test('registriert genau open-url, notifications, focus-client, loopback-bind, loopback-close', T, () => {
  const { verbindung, griff } = neu();
  assert.deepEqual([...verbindung.faehigkeiten.keys()].sort(), [...ANGEBOTEN].sort());
  assert.deepEqual([...ANGEBOTEN].sort(), ['focus-client', 'loopback-bind', 'loopback-close', 'notifications', 'open-url']);
  for (const name of NICHT_ANGEBOTEN) assert.equal(verbindung.faehigkeiten.has(name), false, name);
  assert.deepEqual([...NICHT_ANGEBOTEN].sort(), ['browser-control', 'screen-pointer', 'text-insert']);
  griff.stop();
});

// ---------- open-url ----------

test('open-url: https, http, mailto gehen an shell.openExternal', T, async () => {
  const { rufe, geoeffnet } = neu();
  for (const url of ['https://example.invalid/pfad?x=1', 'http://example.invalid/', 'mailto:jemand@example.invalid']) {
    assert.deepEqual(await rufe('open-url', { url }), { ok: true });
  }
  assert.deepEqual(geoeffnet, ['https://example.invalid/pfad?x=1', 'http://example.invalid/', 'mailto:jemand@example.invalid']);
});

test('open-url: anderes Schema, Zugangsdaten, Unsinn -> Fehler, nie openExternal, kein Geheimnis in der Meldung', T, async () => {
  const { rufe, geoeffnet } = neu();
  const schlecht = [
    'file:///C:/Windows/system32/calc.exe', 'javascript:alert(1)', 'rowboat://chat/x', 'ftp://example.invalid/',
    'data:text/html,hallo', 'vbscript:msgbox', 'ms-settings:privacy', 'keine adresse', '', '   ',
    'https://nutzer:geheimwort@example.invalid/', 'https://nutzer@example.invalid/', `https://example.invalid/${'x'.repeat(5000)}`,
  ];
  for (const url of schlecht) {
    const err = await rufe('open-url', { url }).then(() => null, (e) => e);
    assert.ok(err instanceof Error, url.slice(0, 40));
    assert.ok(!err.message.includes('geheimwort'), err.message);
    assert.ok(err.message.length < 200);
  }
  for (const payload of [undefined, null, 42, {}, { url: 42 }, { url: ['https://example.invalid/'] }]) {
    await assert.rejects(rufe('open-url', payload), Error);
  }
  assert.deepEqual(geoeffnet, []);
});

test('open-url: Fehler von openExternal kommt als Fehler zurueck', T, async () => {
  const { rufe } = neu({ shell: { openExternal: async () => { throw new Error('kein Programm'); } } });
  await assert.rejects(rufe('open-url', { url: 'https://example.invalid/' }), /kein Programm/);
});

// ---------- notifications ----------

test('notifications: Titel "<Space>: Titel", Text, gezeigt; ohne Space der Produktname', T, async () => {
  const a = neu();
  assert.deepEqual(await a.rufe('notifications', { title: 'Chat fertig', message: 'Antwort ist da' }), { ok: true });
  assert.equal(FalscheNotification.alle.length, 1);
  assert.deepEqual(FalscheNotification.alle[0].opts, { title: 'Ideen: Chat fertig', body: 'Antwort ist da' });
  assert.equal(FalscheNotification.alle[0].gezeigt, true);

  const b = neu({ spaceName: () => null });
  await b.rufe('notifications', { title: 'Hinweis', message: 'x' });
  assert.equal(FalscheNotification.alle[0].opts.title, 'VibeMind: Hinweis');

  const c = neu({ spaceName: () => '', produkt: 'Testprodukt' });
  await c.rufe('notifications', { message: 'nur Text' });
  assert.equal(FalscheNotification.alle[0].opts.title, 'Testprodukt');
});

test('notifications: Laengen gedeckelt', T, async () => {
  const { rufe } = neu({ spaceName: () => 'S'.repeat(300) });
  await rufe('notifications', { title: 'T'.repeat(1000), message: 'M'.repeat(5000) });
  const { title, body } = FalscheNotification.alle[0].opts;
  assert.ok(title.length <= 120, title.length);
  assert.ok(body.length <= 500, body.length);
});

test('notifications: onlyWhenBackground beachtet den Fokus', T, async () => {
  let fokussiert = true;
  const { rufe } = neu({ istFokussiert: () => fokussiert });
  await rufe('notifications', { message: 'leise', onlyWhenBackground: true });
  assert.equal(FalscheNotification.alle.length, 0);
  await rufe('notifications', { message: 'immer' });
  assert.equal(FalscheNotification.alle.length, 1);
  fokussiert = false;
  await rufe('notifications', { message: 'jetzt', onlyWhenBackground: true });
  assert.equal(FalscheNotification.alle.length, 2);
});

test('notifications: suppressDuringStartupGrace nur innerhalb der Startfrist', T, async () => {
  let jetzt = 1_000_000;
  const { rufe } = neu({ jetzt: () => jetzt });
  await rufe('notifications', { message: 'Flut', suppressDuringStartupGrace: true });
  assert.equal(FalscheNotification.alle.length, 0);
  jetzt += 60_000;
  await rufe('notifications', { message: 'spaeter', suppressDuringStartupGrace: true });
  assert.equal(FalscheNotification.alle.length, 1);
});

test('notifications: Klick mit rowboat://-Link -> Push app:openUrl und Fokus; sonst nur Fokus', T, async () => {
  const { rufe, pushes, fokus } = neu();
  await rufe('notifications', { message: 'a', link: 'rowboat://chat/sitzung-1' });
  await rufe('notifications', { message: 'b', link: 'https://example.invalid/' });
  await rufe('notifications', { message: 'c' });
  await rufe('notifications', { message: 'd', link: 'javascript:alert(1)' });
  for (const n of FalscheNotification.alle) n.emit('click');
  assert.deepEqual(pushes, [['app:openUrl', { url: 'rowboat://chat/sitzung-1' }]]);
  assert.equal(fokus.length, 4);
});

test('notifications: ohne Unterstuetzung still, ohne Text Fehler', T, async () => {
  const { rufe } = neu();
  FalscheNotification.unterstuetzt = false;
  assert.deepEqual(await rufe('notifications', { message: 'x' }), { ok: true });
  assert.equal(FalscheNotification.alle.length, 0);
  FalscheNotification.unterstuetzt = true;
  for (const payload of [undefined, null, {}, { message: 42 }, { message: '   ' }]) {
    await assert.rejects(rufe('notifications', payload), Error);
  }
});

// ---------- focus-client ----------

test('focus-client ruft den Fokus-Rueckruf', T, async () => {
  const { rufe, fokus } = neu();
  assert.deepEqual(await rufe('focus-client', {}), { ok: true });
  assert.equal(fokus.length, 1);
});

// ---------- loopback ----------

function freierPort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function hole(port, pfad) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pfad, agent: false, timeout: 3000 }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('timeout', () => req.destroy(new Error('Zeit')));
    req.on('error', reject);
  });
}

test('loopback: bindet 127.0.0.1, leitet den Rueckruf mit voller URL an oauth:deliverLoopbackCallback, neutrale Seite', T, async (t) => {
  let antwort = async () => ({ accepted: true });
  const verbindung = falscheVerbindung((kanal, args) => antwort(kanal, args));
  const { rufe, griff } = neu({}, verbindung);
  t.after(() => griff.stop());
  const port = await freierPort();
  assert.deepEqual(await rufe('loopback-bind', { bindingId: 'b-1', port, fallback: false, callbackPath: '/oauth/callback' }), { port });

  const ok = await hole(port, '/oauth/callback?code=CODE123&state=STATE456');
  assert.equal(ok.status, 200);
  assert.match(ok.headers['content-type'], /text\/html/);
  assert.equal(ok.headers.connection, 'close');
  assert.match(ok.text, /Anmeldung abgeschlossen/);
  assert.ok(!ok.text.includes('CODE123') && !ok.text.includes('STATE456'));
  assert.deepEqual(verbindung.rpcAufrufe, [[
    'oauth:deliverLoopbackCallback',
    { bindingId: 'b-1', url: `http://localhost:${port}/oauth/callback?code=CODE123&state=STATE456` },
  ]]);

  antwort = async () => ({ accepted: false, message: 'Geheimnis <b>fett</b>' });
  const nein = await hole(port, '/oauth/callback?error=access_denied');
  assert.equal(nein.status, 200);
  assert.match(nein.text, /nicht abgeschlossen/);
  assert.ok(!nein.text.includes('Geheimnis') && !nein.text.includes('access_denied'));

  antwort = async () => { throw new Error('Kern weg'); };
  const kaputt = await hole(port, '/oauth/callback?code=x');
  assert.match(kaputt.text, /nicht abgeschlossen/);
  assert.ok(!kaputt.text.includes('Kern weg'));

  const fremd = await hole(port, '/anderer/pfad?code=x');
  assert.equal(fremd.status, 404);
  assert.equal(verbindung.rpcAufrufe.length, 3);

  assert.deepEqual(await rufe('loopback-close', { bindingId: 'b-1' }), { ok: true });
  await assert.rejects(hole(port, '/oauth/callback'), /ECONNREFUSED|socket hang up|ECONNRESET/);
  assert.deepEqual(await rufe('loopback-close', { bindingId: 'b-1' }), { ok: true }, 'zweites Schliessen ist harmlos');
});

/**
 * Falsches http: listen(port) schlaegt fuer belegte Ports mit code fehl (beide Familien);
 * v6Fehler laesst nur ::1 scheitern (IPv6 aus).
 */
function falschesHttp(belegt = new Set(), code = 'EADDRINUSE', { v6Fehler = null } = {}) {
  const server = [];
  return {
    server,
    v4: () => server.filter((s) => s.lauscht && s.lauscht.host === '127.0.0.1'),
    v6: () => server.filter((s) => s.lauscht && s.lauscht.host === '::1'),
    createServer(handler) {
      const s = new EventEmitter();
      s.handler = handler;
      s.geschlossen = false;
      s.listen = (port, host) => {
        s.lauscht = { port, host };
        setImmediate(() => {
          if (host === '::1' && v6Fehler) s.emit('error', Object.assign(new Error(v6Fehler), { code: v6Fehler }));
          else if (belegt.has(port)) s.emit('error', Object.assign(new Error(code), { code }));
          else s.emit('listening');
        });
        return s;
      };
      s.close = () => { s.geschlossen = true; return s; };
      s.closeIdleConnections = () => {};
      s.closeAllConnections = () => {};
      server.push(s);
      return s;
    },
  };
}

test('loopback: Portwahl auf 127.0.0.1, ::1 nur auf dem gewaehlten Port; belegter Port mit fallback -> naechster, ohne fallback -> Fehler', T, async () => {
  const h = falschesHttp(new Set([47200, 47201]));
  const { rufe, griff } = neu({ http: h });
  assert.deepEqual(await rufe('loopback-bind', { bindingId: 'a', port: 47200, fallback: true, callbackPath: '/oauth/callback' }), { port: 47202 });
  assert.deepEqual(h.server.map((s) => s.lauscht), [
    { port: 47200, host: '127.0.0.1' }, { port: 47201, host: '127.0.0.1' }, { port: 47202, host: '127.0.0.1' },
    { port: 47202, host: '::1' },
  ]);
  await assert.rejects(rufe('loopback-bind', { bindingId: 'b', port: 47200, fallback: false, callbackPath: '/oauth/callback' }), /47200/);
  griff.stop();
  const eacces = falschesHttp(new Set([47300]), 'EACCES');
  const x = neu({ http: eacces });
  assert.deepEqual(await x.rufe('loopback-bind', { bindingId: 'c', port: 47300, fallback: true, callbackPath: '/cb' }), { port: 47301 });
  x.griff.stop();
});

test('loopback: fallback sucht hoechstens zehn Ports', T, async () => {
  const alle = new Set(Array.from({ length: 20 }, (_, i) => 47400 + i));
  const h = falschesHttp(alle);
  const { rufe, griff } = neu({ http: h });
  await assert.rejects(rufe('loopback-bind', { bindingId: 'a', port: 47400, fallback: true, callbackPath: '/cb' }), /47400/);
  assert.equal(h.server.length, 10);
  griff.stop();
});

test('loopback: mehrere Bindungen, gleiche Kennung ersetzt die alte, stop schliesst alle', T, async () => {
  const h = falschesHttp();
  const { rufe, griff } = neu({ http: h });
  await rufe('loopback-bind', { bindingId: 'a', port: 47500, fallback: false, callbackPath: '/cb' });
  await rufe('loopback-bind', { bindingId: 'b', port: 47501, fallback: false, callbackPath: '/cb' });
  assert.deepEqual(griff.bindungen().sort(), ['a', 'b']);
  await rufe('loopback-close', { bindingId: 'a' });
  assert.deepEqual(griff.bindungen(), ['b']);
  const [v4a, v4b] = h.v4();
  const [v6a, v6b] = h.v6();
  assert.equal(v4a.geschlossen, true);
  assert.equal(v6a.geschlossen, true, '::1-Zwilling von a mit geschlossen');
  assert.equal(v4b.geschlossen, false);
  assert.equal(v6b.geschlossen, false);
  await rufe('loopback-bind', { bindingId: 'b', port: 47502, fallback: false, callbackPath: '/cb' });
  assert.equal(v4b.geschlossen, true, 'alte Bindung b geschlossen');
  assert.equal(v6b.geschlossen, true);
  griff.stop();
  assert.deepEqual(griff.bindungen(), []);
  assert.ok(h.server.every((s) => s.geschlossen), 'stop schliesst beide Familien');
});

test('loopback: ::1 auf demselben Port mit demselben Handler; IPv6 aus ist kein Fehler', T, async () => {
  const h = falschesHttp();
  const a = neu({ http: h });
  assert.deepEqual(await a.rufe('loopback-bind', { bindingId: 'a', port: 47800, fallback: false, callbackPath: '/cb' }), { port: 47800 });
  assert.deepEqual(h.v6().map((s) => s.lauscht), [{ port: 47800, host: '::1' }]);
  assert.equal(h.v6()[0].handler, h.v4()[0].handler);
  a.griff.stop();

  for (const code of ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EADDRINUSE']) {
    const ohne = falschesHttp(new Set(), 'EADDRINUSE', { v6Fehler: code });
    const warnungen = [];
    const b = neu({ http: ohne, logger: { warn: (t) => warnungen.push(t) } });
    assert.deepEqual(await b.rufe('loopback-bind', { bindingId: 'b', port: 47801, fallback: false, callbackPath: '/cb' }), { port: 47801 }, code);
    assert.deepEqual(b.griff.bindungen(), ['b']);
    assert.ok(warnungen.some((t) => t.includes('::1') && t.includes(code)), warnungen.join('|'));
    await b.rufe('loopback-close', { bindingId: 'b' });
    assert.equal(ohne.v4()[0].geschlossen, true);
  }
});

test('loopback: echter Rueckruf ueber ::1 (wenn IPv6-Loopback verfuegbar)', T, async (t) => {
  const v6frei = await new Promise((resolve) => {
    const s = http.createServer();
    s.once('error', () => resolve(false));
    s.listen(0, '::1', () => s.close(() => resolve(true)));
  });
  if (!v6frei) {
    t.skip('kein IPv6-Loopback auf diesem Rechner');
    return;
  }
  const verbindung = falscheVerbindung(async () => ({ accepted: true }));
  const { rufe, griff } = neu({}, verbindung);
  t.after(() => griff.stop());
  const port = await freierPort();
  await rufe('loopback-bind', { bindingId: 'v6', port, fallback: false, callbackPath: '/cb' });
  const antwort = await new Promise((resolve, reject) => {
    const req = http.get({ host: '::1', family: 6, port, path: '/cb?code=x', agent: false, timeout: 3000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('timeout', () => req.destroy(new Error('Zeit')));
    req.on('error', reject);
  });
  assert.equal(antwort, 200);
  assert.equal(verbindung.rpcAufrufe.length, 1);
  await rufe('loopback-close', { bindingId: 'v6' });
});

test('loopback: nach der Zeitgrenze geschlossen', T, async () => {
  const h = falschesHttp();
  const offen = new Map();
  let naechste = 1;
  const timers = {
    setTimeout: (fn, ms) => { const id = naechste++; offen.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => offen.delete(id),
  };
  const { rufe, griff } = neu({ http: h, timers, loopbackTimeoutMs: 1234 });
  await rufe('loopback-bind', { bindingId: 'a', port: 47600, fallback: false, callbackPath: '/cb' });
  const [[id, eintrag]] = [...offen.entries()];
  assert.equal(eintrag.ms, 1234);
  offen.delete(id);
  eintrag.fn();
  assert.deepEqual(griff.bindungen(), []);
  assert.equal(h.server[0].geschlossen, true);
  await rufe('loopback-bind', { bindingId: 'b', port: 47601, fallback: false, callbackPath: '/cb' });
  await rufe('loopback-close', { bindingId: 'b' });
  assert.equal(offen.size, 0, 'Zeitgrenze beim Schliessen aufgehoben');
});

test('loopback: ungueltige Eingaben -> Fehler ohne listen', T, async () => {
  const h = falschesHttp();
  const { rufe, griff } = neu({ http: h });
  const gut = { bindingId: 'a', port: 47700, fallback: false, callbackPath: '/cb' };
  const schlecht = [
    undefined, null, {},
    { ...gut, bindingId: '' }, { ...gut, bindingId: 42 }, { ...gut, bindingId: 'a b' }, { ...gut, bindingId: 'x'.repeat(200) },
    { ...gut, port: 0 }, { ...gut, port: 70000 }, { ...gut, port: 1.5 }, { ...gut, port: '47700' },
    { ...gut, callbackPath: 'cb' }, { ...gut, callbackPath: '' }, { ...gut, callbackPath: '/cb?x=1' }, { ...gut, callbackPath: `/${'p'.repeat(300)}` },
  ];
  for (const payload of schlecht) await assert.rejects(rufe('loopback-bind', payload), Error, JSON.stringify(payload));
  for (const payload of [undefined, {}, { bindingId: 42 }]) await assert.rejects(rufe('loopback-close', payload), Error);
  assert.equal(h.server.length, 0);
  griff.stop();
});
