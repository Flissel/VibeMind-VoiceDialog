const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const util = require('node:util');
const vm = require('node:vm');

const {
  GRUND, KANAL_LISTE_KANAL, PFAD_KANAL, RowboatDirektClient, hakenArgument, nichtVerfuegbarFehler, standardRouter,
} = require('./rowboat-direkt-client');
const { RowboatDirektFehler } = require('./rowboat-direkt-verbindung');
const { RowboatFernKonfigFehler } = require('./rowboat-direkt-konfig');
const manifest = require('./rowboat-kanal-manifest.json');

// Erfundene Zugangsdaten. Sie duerfen in reason, info, Ereignissen und Fehlern nie auftauchen.
const TOKEN = 'tok_TEST_FASSADE_654';
const BASIS = 'http://127.0.0.1:47111';

function tempDist(t, mitIndex = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-fassade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (mitIndex) fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  return dir;
}

function falscheVerbindung() {
  const v = new EventEmitter();
  v.verbunden = false;
  v.aufrufe = [];
  v.rpc = async (kanal, args) => { v.aufrufe.push(['rpc', kanal, args]); return { kanal }; };
  v.abonniereTurn = (id) => v.aufrufe.push(['abonniereTurn', id]);
  v.kuendigeTurn = (id) => v.aufrufe.push(['kuendigeTurn', id]);
  v.start = () => v.aufrufe.push(['start']);
  v.stop = () => v.aufrufe.push(['stop']);
  v.melde = () => { v.verbunden = true; v.emit('verbunden', { serverVersion: '1', apiVersion: 0, capabilities: [], wiederverbunden: false }); };
  v.trenne = (grund) => { v.verbunden = false; v.emit('getrennt', { grund, code: 1006 }); };
  return v;
}

const stillerLogger = { info() {}, warn() {}, error() {}, log() {} };

function neu(t, extra = {}) {
  const verbindung = falscheVerbindung();
  const erzeugt = [];
  const client = new RowboatDirektClient({
    ladeKonfig: () => ({ baseUrl: BASIS, token: TOKEN }),
    rendererDist: tempDist(t),
    erzeugeVerbindung: (opts) => { erzeugt.push(opts); return verbindung; },
    logger: stillerLogger,
    // Die Wurzel fuer den Pfadschutz holen nur die Tests dazu (sonst stuende ein getRoot in jeder rpc-Liste).
    holeWurzel: async () => null,
    ...extra,
  });
  return { client, verbindung, erzeugt };
}

function ohneToken(wert, wo) {
  const text = util.inspect(wert, { depth: 8, showHidden: true });
  assert.ok(!text.includes(TOKEN), `Token in ${wo}`);
}

// ---------- Oberflaeche wie RowboatEmbedClient ----------

test('Oberflaeche: connected, info, reason, invokeChannels = Manifest-invoke, showApp false', (t) => {
  const { client } = neu(t);
  assert.equal(client.connected, false);
  assert.equal(client.info, null);
  assert.equal(typeof client.reason, 'string');
  assert.deepEqual(client.invokeChannels, manifest.invoke);
  assert.equal(client.showApp(), false);
});

test('start: Verbindung mit baseUrl und Token aus der Fern-Datei, verbunden -> connected-Ereignis mit Preload', async (t) => {
  const { client, verbindung, erzeugt } = neu(t, { clientVersion: '1.2.3' });
  const ereignisse = [];
  client.on('connected', (info) => ereignisse.push(info));
  client.start();
  assert.equal(erzeugt.length, 1);
  assert.equal(erzeugt[0].baseUrl, BASIS);
  assert.equal(erzeugt[0].token, TOKEN);
  assert.equal(erzeugt[0].clientName, 'vibemind');
  assert.equal(erzeugt[0].clientVersion, '1.2.3');
  assert.deepEqual(verbindung.aufrufe, [['start']]);
  assert.equal(client.reason, GRUND.VERBINDE);
  verbindung.melde();
  assert.equal(client.connected, true);
  assert.equal(client.reason, '');
  assert.equal(client.info.preloadPath, path.join(__dirname, 'rowboat-direkt-preload.js'));
  assert.deepEqual(ereignisse, [{ invokeChannels: manifest.invoke, preloadPath: client.info.preloadPath }]);
  ohneToken({ info: client.info, ereignisse, reason: client.reason }, 'info/Ereignis');
});

test('start: deps.organisation geht unveraendert an die Verbindung; ohne sie keine', (t) => {
  const organisation = () => 'markeb';
  const mit = neu(t, { organisation });
  mit.client.start();
  assert.equal(mit.erzeugt[0].organisation, organisation);
  mit.client.stop();

  const ohne = neu(t);
  ohne.client.start();
  assert.equal(ohne.erzeugt[0].organisation, undefined);
  ohne.client.stop();
});

test('getrennt -> disconnected mit Grund, info weg; zweites verbunden -> wieder connected', (t) => {
  const { client, verbindung } = neu(t);
  const weg = [];
  const da = [];
  client.on('disconnected', (r) => weg.push(r));
  client.on('connected', () => da.push(1));
  client.start();
  verbindung.melde();
  verbindung.trenne('netz');
  assert.equal(client.connected, false);
  assert.equal(client.info, null);
  assert.deepEqual(weg, [GRUND.UNERREICHBAR]);
  assert.equal(client.reason, GRUND.UNERREICHBAR);
  verbindung.melde();
  assert.equal(client.connected, true);
  assert.equal(da.length, 2);
  verbindung.trenne('auth');
  assert.deepEqual(weg, [GRUND.UNERREICHBAR, GRUND.AUTH]);
});

test('push: ereignis der Verbindung geht als push(kanal, payload) weiter', (t) => {
  const { client, verbindung } = neu(t);
  const pushes = [];
  client.on('push', (k, p) => pushes.push([k, p]));
  client.start();
  verbindung.melde();
  verbindung.emit('ereignis', 'runs:events', { nr: 1 });
  verbindung.emit('ereignis', 'turns:events', { turnId: 't1' });
  assert.deepEqual(pushes, [['runs:events', { nr: 1 }], ['turns:events', { turnId: 't1' }]]);
});

// ---------- reason ----------

test('reason: keine Fern-Datei -> keine Verbindung, nicht nutzbar', (t) => {
  const { client, erzeugt } = neu(t, { ladeKonfig: () => null });
  client.start();
  assert.equal(client.reason, GRUND.KEINE_FERN_DATEI);
  assert.equal(erzeugt.length, 0);
  assert.equal(client.connected, false);
  assert.equal(client.workspaceZugang(), null);
});

test('reason: Fern-Datei unbrauchbar -> Meldung der Konfig, nie das Token', (t) => {
  const { client, erzeugt } = neu(t, {
    ladeKonfig: () => { throw new RowboatFernKonfigFehler('Fern-Datei beispiel.json ist kein gueltiges JSON'); },
  });
  client.start();
  assert.match(client.reason, /Fern-Datei/);
  assert.match(client.reason, /kein gueltiges JSON/);
  assert.equal(erzeugt.length, 0);
  const fremd = neu(t, { ladeKonfig: () => { throw new Error(`kaputt ${TOKEN}`); } });
  fremd.client.start();
  assert.equal(fremd.client.reason, GRUND.FERN_DATEI_UNBRAUCHBAR);
  ohneToken(fremd.client.reason, 'reason');
  const schlecht = neu(t, { erzeugeVerbindung: () => { throw new Error(`baseUrl kaputt ${TOKEN}`); } });
  schlecht.client.start();
  assert.equal(schlecht.client.reason, GRUND.FERN_DATEI_UNBRAUCHBAR);
});

test('reason: kein Renderer-Build (fehlt oder ohne index.html) -> keine Verbindung', (t) => {
  for (const rendererDist of [null, tempDist(t, false), path.join(os.tmpdir(), 'gibt-es-nicht-rb')]) {
    const { client, erzeugt } = neu(t, { rendererDist });
    client.start();
    assert.equal(client.reason, GRUND.KEIN_RENDERER, String(rendererDist));
    assert.equal(erzeugt.length, 0);
    assert.equal(client.workspaceZugang(), null);
  }
});

test('reason: Anmeldung abgelehnt (getrennt auth oder fehler auth vor dem ersten verbunden)', (t) => {
  const a = neu(t);
  a.client.start();
  a.verbindung.trenne('auth');
  assert.equal(a.client.reason, GRUND.AUTH);
  const b = neu(t);
  b.client.start();
  b.verbindung.emit('fehler', new RowboatDirektFehler('auth', 'Anmeldung abgelehnt', { status: 403 }));
  assert.equal(b.client.reason, GRUND.AUTH);
});

test('reason: nicht erreichbar (fehler netz/zeit/server vor dem Verbinden)', (t) => {
  for (const art of ['netz', 'zeit', 'server']) {
    const { client, verbindung } = neu(t);
    client.start();
    verbindung.emit('fehler', new RowboatDirektFehler(art, 'weg'));
    assert.equal(client.reason, GRUND.UNERREICHBAR, art);
    assert.equal(client.connected, false);
  }
});

test('stop: Verbindung gestoppt, nicht mehr verbunden', (t) => {
  const { client, verbindung } = neu(t);
  const weg = [];
  client.on('disconnected', (r) => weg.push(r));
  client.start();
  verbindung.melde();
  client.stop();
  assert.ok(verbindung.aufrufe.some((a) => a[0] === 'stop'));
  assert.equal(client.connected, false);
  assert.equal(client.reason, GRUND.GESTOPPT);
  assert.deepEqual(weg, [GRUND.GESTOPPT]);
});

// ---------- Routing ----------

test('invoke: Server-Kanaele gehen an verbindung.rpc, unverbunden wird abgelehnt', async (t) => {
  const { client, verbindung } = neu(t);
  await assert.rejects(client.invoke('workspace:stat', { path: 'a' }), /nicht verbunden/);
  client.start();
  verbindung.melde();
  assert.deepEqual(await client.invoke('workspace:stat', { path: 'a' }), { kanal: 'workspace:stat' });
  assert.deepEqual(await client.invoke('sessions:sendMessage', undefined), { kanal: 'sessions:sendMessage' });
  assert.deepEqual(verbindung.aufrufe.filter((a) => a[0] === 'rpc'), [
    ['rpc', 'workspace:stat', { path: 'a' }],
    ['rpc', 'sessions:sendMessage', null],
  ]);
});

test('invoke: turns:subscribe/unsubscribe -> abonniereTurn/kuendigeTurn, Antwort {success:true}', async (t) => {
  const { client, verbindung } = neu(t);
  client.start();
  verbindung.melde();
  assert.deepEqual(await client.invoke('turns:subscribe', { turnId: 't1' }), { success: true });
  assert.deepEqual(await client.invoke('turns:unsubscribe', { turnId: 't1' }), { success: true });
  assert.deepEqual(verbindung.aufrufe.filter((a) => a[0] !== 'start'), [['abonniereTurn', 't1'], ['kuendigeTurn', 't1']]);
  await assert.rejects(client.invoke('turns:subscribe', {}), /turnId/);
  await assert.rejects(client.invoke('turns:subscribe', null), /turnId/);
});

test('invoke: alles andere wird mit der Fehlerform von embed_unsupported abgelehnt', async (t) => {
  const { client, verbindung } = neu(t);
  client.start();
  verbindung.melde();
  for (const kanal of ['dialog:openDirectory', 'browser:navigate', 'shell:openPath', 'server:rotateKey', 'gibt:esnicht']) {
    const err = await client.invoke(kanal, {}).then(() => null, (e) => e);
    assert.ok(err instanceof Error, kanal);
    assert.equal(err.code, 'embed_unsupported', kanal);
    assert.ok(err.message.startsWith(`embed_unsupported: ${kanal}`), err.message);
  }
  assert.equal(verbindung.aufrufe.filter((a) => a[0] === 'rpc').length, 0);
  const lang = nichtVerfuegbarFehler('x'.repeat(500));
  assert.ok(lang.message.length < 200);
});

test('Vorgabe-Router ist die Tabelle aus rowboat-direkt-router.js: Stummel ohne rpc, routerOptionen gehen durch', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = neu(t, { routerOptionen: { vibemindVersion: '7.7.7', deepLink: () => 'rowboat://chat/x' } });
  verbindung.versionen = () => ({ serverVersion: '1.0.0', apiVersion: 1 });
  client.start();
  verbindung.melde();
  assert.deepEqual(await client.invoke('analytics:bootstrap', null), { installationId: '', apiUrl: '', appVersion: '7.7.7', telemetryOptOut: true });
  assert.deepEqual(await client.invoke('app:consumePendingDeepLink', null), { url: 'rowboat://chat/x' });
  assert.equal((await client.invoke('app:getVersions', null)).kern, '1.0.0');
  assert.deepEqual(await client.invoke('models:listImageModels', null), { kanal: 'models:listImageModels' });
  assert.deepEqual(verbindung.aufrufe.filter((a) => a[0] === 'rpc'), [['rpc', 'models:listImageModels', null]]);
});

test('invoke: eigener Router bekommt (kanal, args, ctx) und ersetzt die Vorgabe', async (t) => {
  const gesehen = [];
  const { client, verbindung } = neu(t, {
    router: async (kanal, args, ctx) => {
      gesehen.push([kanal, args, typeof ctx.verbindung.rpc, ctx.serverKanaele.has('workspace:stat')]);
      if (kanal === 'app:getVersions') return { vibemind: 'x' };
      return standardRouter(kanal, args, ctx);
    },
  });
  client.start();
  verbindung.melde();
  assert.deepEqual(await client.invoke('app:getVersions', null), { vibemind: 'x' });
  assert.deepEqual(await client.invoke('workspace:stat', { path: 'b' }), { kanal: 'workspace:stat' });
  assert.deepEqual(gesehen, [['app:getVersions', null, 'function', true], ['workspace:stat', { path: 'b' }, 'function', true]]);
  ohneToken(gesehen, 'Router-Kontext');
});

test('Router-Fehler (z.B. RowboatDirektFehler) kommen unveraendert an', async (t) => {
  const { client, verbindung } = neu(t);
  verbindung.rpc = async () => { throw new RowboatDirektFehler('verboten', 'nicht erlaubt', { status: 403, code: 'forbidden' }); };
  client.start();
  verbindung.melde();
  const err = await client.invoke('workspace:stat', {}).then(() => null, (e) => e);
  assert.equal(err.code, 'forbidden');
  assert.equal(err.art, 'verboten');
});

test('routerOptionen mit Datei-Kanaelen (P5b): Vorstufe vor dem Senden, stop raeumt ueber router.stop auf', { timeout: 5000 }, async (t) => {
  let aufgeraeumt = 0;
  const { client, verbindung } = neu(t, {
    routerOptionen: {
      kernVorstufe: { 'sessions:sendMessage': async (args) => ({ ...args, input: 'umgeschrieben' }) },
      voice: { 'shell:releaseFilePreview': async () => ({ success: true }) },
      aufraeumen: async () => { aufgeraeumt += 1; },
    },
  });
  client.start();
  verbindung.melde();
  await client.invoke('sessions:sendMessage', { sessionId: 's', input: 'roh' });
  assert.deepEqual(verbindung.aufrufe.filter((a) => a[0] === 'rpc'), [['rpc', 'sessions:sendMessage', { sessionId: 's', input: 'umgeschrieben' }]]);
  assert.deepEqual(await client.invoke('shell:releaseFilePreview', { url: 'app://workspace/a' }), { success: true });
  client.stop();
  assert.equal(aufgeraeumt, 1);
});

test('stop: wirft oder verwirft router.stop, stoppt die Fassade trotzdem', { timeout: 5000 }, async (t) => {
  const warnungen = [];
  const kaputt = neu(t, {
    logger: { ...stillerLogger, warn: (x) => warnungen.push(x) },
    router: Object.assign(async () => null, { stop: () => { throw new Error('weg'); } }),
  });
  kaputt.client.start();
  kaputt.verbindung.melde();
  kaputt.client.stop();
  assert.equal(kaputt.client.connected, false);
  assert.ok(kaputt.verbindung.aufrufe.some((a) => a[0] === 'stop'));
  const verworfen = neu(t, { logger: stillerLogger, router: Object.assign(async () => null, { stop: async () => { throw new Error('weg'); } }) });
  verworfen.client.start();
  verworfen.client.stop();
  await new Promise((r) => setImmediate(r));
  assert.equal(verworfen.client.connected, false);
});

// ---------- Zugang und Token ----------

test('workspaceZugang nur, wenn Fern-Datei und Build brauchbar; Token nirgends sonst sichtbar', (t) => {
  const { client, verbindung } = neu(t);
  assert.equal(client.workspaceZugang(), null, 'vor start');
  client.start();
  assert.deepEqual(client.workspaceZugang(), { baseUrl: BASIS, token: TOKEN });
  verbindung.melde();
  verbindung.emit('ereignis', 'x:y', {});
  verbindung.trenne('netz');
  ohneToken(client, 'Fassade');
  ohneToken({ reason: client.reason, info: client.info, kanaele: client.invokeChannels }, 'Felder');
  assert.ok(!util.inspect(client, { depth: 4 }).includes(BASIS), 'Adresse in der Fassade sichtbar');
});

// ---------- Haken-Argument ----------

test('hakenArgument: nur erlaubte Felder, base64url; der Preload liest es zurueck', () => {
  const arg = hakenArgument({ produkt: 'VibeMind', space: { id: 'ideen', name: 'Ideen' }, agentId: 'a1', begruessung: 'Hallo', token: TOKEN });
  assert.match(arg, /^--vibemind-haken=[A-Za-z0-9_-]+$/);
  assert.ok(!Buffer.from(arg.split('=')[1], 'base64url').toString('utf8').includes(TOKEN));
  assert.equal(hakenArgument({}), null);
  assert.equal(hakenArgument(null), null);

  const freigaben = [];
  const kontext = vm.createContext({
    require: (n) => {
      if (n !== 'electron') throw new Error('nur electron');
      return {
        contextBridge: { exposeInMainWorld: (name, api) => freigaben.push([name, api]) },
        ipcRenderer: { invoke() {}, send() {}, on() {}, removeListener() {} },
        webUtils: {}, webFrame: {},
      };
    },
    process: { argv: ['electron', arg] }, atob, TextDecoder,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'rowboat-direkt-preload.js'), 'utf8'), kontext);
  const haken = Object.fromEntries(freigaben).vibemind;
  assert.deepEqual(JSON.parse(JSON.stringify(haken)), { produkt: 'VibeMind', space: { id: 'ideen', name: 'Ideen' }, agentId: 'a1', begruessung: 'Hallo' });
});

test('info.zusatzArgumente traegt das Haken-Argument fuer webPreferences.additionalArguments', (t) => {
  const { client, verbindung } = neu(t, { haken: { produkt: 'VibeMind', agentId: 'a1' } });
  client.start();
  verbindung.melde();
  assert.deepEqual(client.info.zusatzArgumente, [hakenArgument({ produkt: 'VibeMind', agentId: 'a1' })]);
  const ohne = neu(t);
  ohne.client.start();
  ohne.verbindung.melde();
  assert.deepEqual(ohne.client.info.zusatzArgumente, []);
});

// ---------- Pfadschutz: absoluter Pfad des Kerns nie in Fehlern an die Oberflaeche ----------

// Erfundenes Workdir des Kerns (kein echter Rechner).
const KERN_WURZEL = '/home/beispiel/rowboat';
const warteKurz = () => new Promise((r) => { setImmediate(r); });

function mitWurzel(t, extra = {}) {
  const teile = neu(t, { holeWurzel: undefined, ...extra });
  const { verbindung } = teile;
  verbindung.rpc = async (kanal, args) => {
    verbindung.aufrufe.push(['rpc', kanal, args]);
    if (kanal === 'workspace:getRoot') return { root: KERN_WURZEL };
    if (kanal === 'workspace:readFile' && args && args.path === 'knowledge/fehlt.md') {
      throw new RowboatDirektFehler('server', `ENOENT: no such file or directory, open '${KERN_WURZEL}/knowledge/fehlt.md'`, { status: 500, code: 'internal' });
    }
    if (kanal === 'workspace:readFile') return { data: `Notiz verweist auf ${KERN_WURZEL}/a.md`, encoding: 'utf8' };
    if (kanal === 'workspace:remove') return { success: false, error: `EPERM: operation not permitted, unlink '${KERN_WURZEL}/x.md'` };
    return { kanal };
  };
  return teile;
}

test('Pfadschutz: nach dem Verbinden einmal workspace:getRoot, RPC-Fehler ohne Wurzel, code/art/status bleiben', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = mitWurzel(t);
  client.start();
  verbindung.melde();
  await warteKurz();
  assert.deepEqual(verbindung.aufrufe.filter((a) => a[0] === 'rpc'), [['rpc', 'workspace:getRoot', null]]);
  const err = await client.invoke('workspace:readFile', { path: 'knowledge/fehlt.md' }).then(() => null, (e) => e);
  assert.ok(err instanceof RowboatDirektFehler);
  assert.equal(err.message, "ENOENT: no such file or directory, open '<Arbeitsordner>/knowledge/fehlt.md'");
  assert.deepEqual([err.code, err.art, err.status], ['internal', 'server', 500]);
  assert.ok(!util.inspect(err).includes(KERN_WURZEL), 'auch nicht im Stapel');
  // Wiederverbinden: Wurzel wird erneut geholt (nicht je Aufruf)
  verbindung.trenne('netz');
  verbindung.melde();
  await warteKurz();
  assert.equal(verbindung.aufrufe.filter((a) => a[1] === 'workspace:getRoot').length, 2);
});

test('Pfadschutz: error-Feld einer Antwort entschaerft; Erfolgsantworten (getRoot, Dateiinhalt) unveraendert', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = mitWurzel(t);
  client.start();
  verbindung.melde();
  await warteKurz();
  assert.deepEqual(await client.invoke('workspace:remove', { path: 'x.md' }), {
    success: false, error: "EPERM: operation not permitted, unlink '<Arbeitsordner>/x.md'",
  });
  assert.deepEqual(await client.invoke('workspace:getRoot', null), { root: KERN_WURZEL }, 'getRoot liefert die echte Wurzel');
  assert.deepEqual(await client.invoke('workspace:readFile', { path: 'knowledge/a.md' }), { data: `Notiz verweist auf ${KERN_WURZEL}/a.md`, encoding: 'utf8' });
});

test('Pfadschutz: auch ohne bekannte Wurzel (getRoot gescheitert) greifen die allgemeinen Muster', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = neu(t, { holeWurzel: async () => { throw new Error('nicht da'); } });
  verbindung.rpc = async () => { throw new RowboatDirektFehler('server', "ENOENT: open '/home/beispiel/.rowboat/knowledge/x.md'", { code: 'internal' }); };
  client.start();
  verbindung.melde();
  await warteKurz();
  const err = await client.invoke('workspace:stat', { path: 'knowledge/x.md' }).then(() => null, (e) => e);
  assert.equal(err.message, "ENOENT: open '<Arbeitsordner>/knowledge/x.md'");
});

test('Pfadschutz: Fehler der voice-Kanaele und des eigenen Routers (auch synchron geworfen) werden entschaerft', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = mitWurzel(t, {
    router: (kanal) => {
      if (kanal === 'sync') throw new Error('Temp-Datei C:\\Users\\beispiel\\AppData\\Local\\Temp\\x nicht schreibbar');
      return Promise.reject(new Error(`Download nach ${KERN_WURZEL}/y gescheitert`));
    },
  });
  client.start();
  verbindung.melde();
  await warteKurz();
  const a = await client.invoke('sync', null).then(() => null, (e) => e);
  assert.equal(a.message, 'Temp-Datei <Heimordner>\\AppData\\Local\\Temp\\x nicht schreibbar');
  const b = await client.invoke('async', null).then(() => null, (e) => e);
  assert.equal(b.message, 'Download nach <Arbeitsordner>/y gescheitert');
});

test('Pfadschutz: Pushes – nur error-Felder entschaerft, Daten (Pfade, Text) unveraendert', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = mitWurzel(t);
  const pushes = [];
  client.on('push', (k, p) => pushes.push([k, p]));
  client.start();
  verbindung.melde();
  await warteKurz();
  const daten = { type: 'changed', path: 'knowledge/a.md' };
  verbindung.emit('ereignis', 'workspace:didChange', daten);
  verbindung.emit('ereignis', 'runs:events', { type: 'error', runId: 'r1', error: `EACCES: ${KERN_WURZEL}/config/x.json` });
  verbindung.emit('ereignis', 'turns:events', { type: 'delta', text: `Pfad ${KERN_WURZEL}/b.md` });
  assert.equal(pushes[0][1], daten, 'Datenpush unveraendert (dasselbe Objekt)');
  assert.deepEqual(pushes[1], ['runs:events', { type: 'error', runId: 'r1', error: 'EACCES: <Arbeitsordner>/config/x.json' }]);
  assert.deepEqual(pushes[2], ['turns:events', { type: 'delta', text: `Pfad ${KERN_WURZEL}/b.md` }]);
});

test('Pfadschutz: die Verbindung bekommt entschaerfe() fuer Fehler der Faehigkeiten', { timeout: 5000 }, async (t) => {
  const { client, verbindung, erzeugt } = mitWurzel(t);
  client.start();
  assert.equal(typeof erzeugt[0].entschaerfe, 'function');
  verbindung.melde();
  await warteKurz();
  assert.equal(erzeugt[0].entschaerfe(`open-url: ${KERN_WURZEL}/x`), 'open-url: <Arbeitsordner>/x');
  assert.equal(erzeugt[0].entschaerfe('C:\\Users\\beispiel\\x'), '<Heimordner>\\x');
});

// ---------- Faehigkeiten (P5a) ----------

test('faehigkeiten: Haken laeuft vor verbindung.start(), sendePush geht als push an die Ansichten, stop raeumt ab', { timeout: 5000 }, (t) => {
  const reihenfolge = [];
  let hilfen = null;
  const { client, verbindung } = neu(t, {
    faehigkeiten: (v, h) => {
      reihenfolge.push(['haken', v.aufrufe.length]);
      hilfen = h;
      return { stop: () => reihenfolge.push(['griff.stop']) };
    },
  });
  client.start();
  assert.deepEqual(reihenfolge, [['haken', 0]], 'vor start(): noch kein Aufruf an der Verbindung');
  assert.deepEqual(verbindung.aufrufe, [['start']]);
  const pushes = [];
  client.on('push', (k, p) => pushes.push([k, p]));
  hilfen.sendePush('app:openUrl', { url: 'rowboat://chat/x' });
  assert.deepEqual(pushes, [['app:openUrl', { url: 'rowboat://chat/x' }]]);
  client.stop();
  assert.deepEqual(reihenfolge, [['haken', 0], ['griff.stop']]);
});

test('faehigkeiten: wirft der Haken, verbindet die Fassade trotzdem (ohne Rueckrufe) und warnt', { timeout: 5000 }, (t) => {
  const warnungen = [];
  const { client, verbindung } = neu(t, {
    logger: { ...stillerLogger, warn: (x) => warnungen.push(x) },
    faehigkeiten: () => { throw new Error(`kaputt ${TOKEN}`); },
  });
  client.start();
  assert.deepEqual(verbindung.aufrufe, [['start']]);
  assert.ok(warnungen.some((w) => /Faehigkeiten/.test(w)), warnungen.join('|'));
  ohneToken(warnungen, 'Warnung');
  client.stop();
});

test('faehigkeiten: mit registriereFaehigkeiten an einer echten P3-Verbindung stehen sie im hello', { timeout: 5000 }, (t) => {
  const { createRowboatDirektVerbindung } = require('./rowboat-direkt-verbindung');
  const { registriereFaehigkeiten, ANGEBOTEN } = require('./rowboat-direkt-faehigkeiten');
  const gesendet = [];
  class FalscherSocket extends EventEmitter {
    constructor() { super(); this.readyState = 1; setImmediate(() => this.emit('open')); }
    send(x) { gesendet.push(JSON.parse(x)); }
    terminate() { this.readyState = 3; }
  }
  let echte;
  const client = new RowboatDirektClient({
    ladeKonfig: () => ({ baseUrl: BASIS, token: TOKEN }),
    rendererDist: tempDist(t),
    erzeugeVerbindung: (opts) => { echte = createRowboatDirektVerbindung({ ...opts, WebSocket: FalscherSocket, welcomeTimeoutMs: 999999 }); return echte; },
    faehigkeiten: (v, h) => registriereFaehigkeiten(v, { ...h, shell: { openExternal: async () => {} }, logger: stillerLogger }),
    logger: stillerLogger,
  });
  client.start();
  return new Promise((resolve) => setImmediate(() => {
    assert.equal(gesendet[0].type, 'hello');
    assert.deepEqual([...gesendet[0].capabilities].sort(), [...ANGEBOTEN].sort());
    client.stop();
    resolve();
  }));
});

// ---------- Freigabeliste fuer den Preload (P5a) ----------

function falscheAnsicht() {
  const zuhoerer = new Map();
  const wc = {
    mainFrame: { name: 'haupt' },
    ipc: {
      on: (k, fn) => zuhoerer.set(k, fn),
      removeListener: (k, fn) => { if (zuhoerer.get(k) === fn) zuhoerer.delete(k); },
    },
  };
  return { wc, zuhoerer };
}

test('kanalListe: invoke = Manifest-invoke, push = Manifest-push plus eigene Pushes, send leer', { timeout: 5000 }, (t) => {
  const { EIGENE_PUSHES } = require('./rowboat-direkt-router');
  const { client } = neu(t);
  const liste = client.kanalListe();
  assert.deepEqual(liste.invoke, manifest.invoke);
  for (const k of [...manifest.push, ...EIGENE_PUSHES]) assert.ok(liste.push.includes(k), k);
  assert.equal(new Set(liste.push).size, liste.push.length);
  assert.deepEqual(liste.send, []);
  const mitExtra = neu(t, { router: Object.assign(async () => null, { pushKanaele: ['vibemind:extraPush'] }) });
  assert.ok(mitExtra.client.kanalListe().push.includes('vibemind:extraPush'));
  const ohne = neu(t, { router: async () => null });
  assert.deepEqual(ohne.client.kanalListe().push, manifest.push);
});

test('ansichtAnmelden: Zuhoerer nur auf dieser Ansicht, Liste nur fuer den Hauptrahmen, Abmeldung', { timeout: 5000 }, (t) => {
  const { client } = neu(t);
  const { wc, zuhoerer } = falscheAnsicht();
  const ab = client.ansichtAnmelden(wc);
  assert.deepEqual([...zuhoerer.keys()], [KANAL_LISTE_KANAL, PFAD_KANAL]);
  const haupt = { senderFrame: wc.mainFrame };
  zuhoerer.get(KANAL_LISTE_KANAL)(haupt);
  assert.deepEqual(haupt.returnValue, client.kanalListe());
  const unter = { senderFrame: { name: 'unterrahmen' } };
  zuhoerer.get(KANAL_LISTE_KANAL)(unter);
  assert.deepEqual(unter.returnValue, { invoke: [], push: [], send: [] });
  ohneToken(haupt.returnValue, 'Freigabeliste');
  ab();
  assert.equal(zuhoerer.size, 0);
  assert.ok(fs.readFileSync(path.join(__dirname, 'rowboat-direkt-preload.js'), 'utf8').includes(`'${KANAL_LISTE_KANAL}'`), 'Preload nutzt denselben Kanal');
});

test('Ende-zu-Ende: Preload holt die Liste der Fassade; Manifest-Kanal geht durch, fremder erreicht ipcRenderer nie', { timeout: 5000 }, async (t) => {
  const { client } = neu(t);
  const { wc, zuhoerer } = falscheAnsicht();
  client.ansichtAnmelden(wc);
  const aufrufe = [];
  const freigaben = {};
  const kontext = vm.createContext({
    require: (n) => {
      if (n !== 'electron') throw new Error('nur electron');
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { freigaben[name] = api; } },
        ipcRenderer: {
          sendSync: (k) => { const ev = { senderFrame: wc.mainFrame }; const fn = zuhoerer.get(k); if (fn) fn(ev); return ev.returnValue; },
          invoke: async (k, a) => { aufrufe.push(['invoke', k, a]); return { ok: k }; },
          send: (k) => aufrufe.push(['send', k]),
          on: (k) => aufrufe.push(['on', k]),
          removeListener() {},
        },
        webUtils: {}, webFrame: {},
      };
    },
    process: { argv: [] }, atob, TextDecoder,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'rowboat-direkt-preload.js'), 'utf8'), kontext);
  const { ipc } = freigaben;
  assert.deepEqual(await ipc.invoke('workspace:stat', { path: 'a' }), { ok: 'workspace:stat' });
  assert.deepEqual(await ipc.invoke('konzept:gezeichnetZeigen', { path: 'b' }), { ok: 'konzept:gezeichnetZeigen' });
  for (const fremd of ['vibemind:interneSache', 'rowboat-status', 'ptt:start']) {
    await assert.rejects(ipc.invoke(fremd, {}), /nicht freigegeben/);
    assert.throws(() => ipc.on(fremd, () => {}), /nicht freigegeben/);
    assert.throws(() => ipc.send(fremd, {}), /nicht freigegeben/);
  }
  ipc.on('menu:command', () => {});
  ipc.on('runs:events', () => {});
  assert.deepEqual(aufrufe, [
    ['invoke', 'workspace:stat', { path: 'a' }],
    ['invoke', 'konzept:gezeichnetZeigen', { path: 'b' }],
    ['on', 'menu:command'],
    ['on', 'runs:events'],
  ]);
});

test('passt an attachEmbedIpc: Handler je Manifest-Kanal, Aufruf und Push laufen durch die Fassade', async (t) => {
  const { attachEmbedIpc } = require('./rowboat-embed-view');
  const { client, verbindung } = neu(t);
  client.start();
  verbindung.melde();
  const handlers = new Map();
  const gesendet = [];
  const wc = {
    mainFrame: {},
    ipc: { handle: (k, fn) => handlers.set(k, fn), removeHandler: (k) => handlers.delete(k) },
    send: (k, p) => gesendet.push([k, p]),
    isDestroyed: () => false,
  };
  const ab = attachEmbedIpc(wc, client, client.invokeChannels);
  assert.ok(handlers.size >= manifest.invoke.length);
  assert.deepEqual(await handlers.get('workspace:stat')({}, { path: 'c' }), { kanal: 'workspace:stat' });
  await assert.rejects(handlers.get('dialog:openDirectory')({}, {}), /embed_unsupported/);
  verbindung.emit('ereignis', 'runs:events', { nr: 2 });
  assert.deepEqual(gesendet, [['runs:events', { nr: 2 }]]);
  ab();
  assert.equal(handlers.size, 0);
});

// ---------- P6: Space-Wechsel, Gesundheit, lokale Pfade nur nach Freigabe ----------

test('setzeHaken: neue zusatzArgumente, auch in info solange verbunden; leerer Haken -> keine Argumente', (t) => {
  const { client, verbindung } = neu(t, { haken: { produkt: 'VibeMind', space: { id: 'rowboat', name: 'Boot' } } });
  client.start();
  verbindung.melde();
  const vorher = client.info.zusatzArgumente[0];
  client.setzeHaken({ produkt: 'VibeMind', space: { id: 'ideas', name: 'Ideen' } });
  assert.equal(client.zusatzArgumente.length, 1);
  assert.notEqual(client.zusatzArgumente[0], vorher);
  assert.deepEqual(client.info.zusatzArgumente, client.zusatzArgumente);
  assert.ok(Object.isFrozen(client.info));
  client.setzeHaken(null);
  assert.deepEqual(client.zusatzArgumente, []);
  assert.deepEqual(client.info.zusatzArgumente, []);
  verbindung.trenne('netz');
  client.setzeHaken({ produkt: 'VibeMind' });
  assert.equal(client.info, null);
  assert.equal(client.zusatzArgumente.length, 1);
});

test('gesundheit: fragt die Verbindung; ohne Verbindung oder bei Fehler ok:false, nie ein Wurf', async (t) => {
  const ohne = neu(t, { ladeKonfig: () => null });
  ohne.client.start();
  assert.deepEqual(await ohne.client.gesundheit(), { ok: false, ohneVerbindung: true });
  const { client, verbindung } = neu(t);
  verbindung.gesundheit = async () => ({ ok: true, name: 'rowboat-server', apiVersion: 0, serverVersion: '2.0.0' });
  client.start();
  assert.deepEqual(await client.gesundheit(), { ok: true, name: 'rowboat-server', apiVersion: 0, serverVersion: '2.0.0' });
  verbindung.gesundheit = async () => { throw new RowboatDirektFehler('netz', 'weg'); };
  const kaputt = await client.gesundheit();
  assert.equal(kaputt.ok, false);
  assert.equal(kaputt.ohneVerbindung, undefined);
  ohneToken(kaputt, 'Gesundheit');
});

function ansichtMitPfaden() {
  const zuhoerer = new Map();
  const wc = {
    id: 7,
    mainFrame: { name: 'haupt' },
    ipc: {
      on: (k, fn) => zuhoerer.set(k, fn),
      removeListener: (k, fn) => { if (zuhoerer.get(k) === fn) zuhoerer.delete(k); },
    },
  };
  const melde = (pfad, frame = wc.mainFrame) => {
    const ev = { senderFrame: frame };
    zuhoerer.get(PFAD_KANAL)(ev, pfad);
    return ev.returnValue;
  };
  return { wc, zuhoerer, melde };
}

async function lokalFreigabe(client, absender, pfad) {
  return client.invoke('x:frage', { pfad }, absender);
}

function routerMitFreigabe() {
  return async (_kanal, args, ctx) => typeof ctx.lokalFreigegeben === 'function' && ctx.lokalFreigegeben(args.pfad) === true;
}

test('Pfad-Freigabe: nur was der Hauptrahmen dieser Ansicht gemeldet hat; Unterrahmen, andere Ansicht, ohne Absender: nein', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = neu(t, { router: routerMitFreigabe() });
  client.start();
  verbindung.melde();
  const a = ansichtMitPfaden();
  const b = ansichtMitPfaden();
  b.wc.id = 8;
  client.ansichtAnmelden(a.wc);
  client.ansichtAnmelden(b.wc);
  const pfad = 'C:\\Ablage\\bild.png';
  assert.equal(a.melde(pfad), true);
  assert.equal(await lokalFreigabe(client, a.wc, pfad), true);
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\Ablage\\anderes.png'), false);
  assert.equal(await lokalFreigabe(client, b.wc, pfad), false, 'andere Ansicht');
  assert.equal(await lokalFreigabe(client, undefined, pfad), false, 'ohne Absender');
  assert.equal(a.melde('C:\\Ablage\\unter.png', { name: 'unterrahmen' }), false);
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\Ablage\\unter.png'), false);
  for (const kaputt of ['', 42, null, 'a\u0000b', 'x'.repeat(5000)]) assert.equal(a.melde(kaputt), false);
});

test('Pfad-Freigabe: Obergrenze je Ansicht (aelteste faellt weg), Ablauf nach der Frist, Abmeldung loescht', { timeout: 5000 }, async (t) => {
  let uhr = 1000;
  const { client, verbindung } = neu(t, { router: routerMitFreigabe(), pfadMax: 2, pfadTtlMs: 500, jetzt: () => uhr });
  client.start();
  verbindung.melde();
  const a = ansichtMitPfaden();
  const ab = client.ansichtAnmelden(a.wc);
  a.melde('C:\\a.png');
  a.melde('C:\\b.png');
  a.melde('C:\\c.png');
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\a.png'), false, 'aelteste verdraengt');
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\c.png'), true);
  uhr += 501;
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\c.png'), false, 'abgelaufen');
  a.melde('C:\\d.png');
  ab();
  assert.equal(a.zuhoerer.size, 0);
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\d.png'), false, 'nach Abmeldung');
});

test('Pfad-Freigabe: Preload meldet getPathForFile ueber den privaten Kanal, bevor er den Pfad zurueckgibt', { timeout: 5000 }, async (t) => {
  const { client, verbindung } = neu(t, { router: routerMitFreigabe() });
  client.start();
  verbindung.melde();
  const a = ansichtMitPfaden();
  client.ansichtAnmelden(a.wc);
  const freigaben = {};
  const kontext = vm.createContext({
    require: () => ({
      contextBridge: { exposeInMainWorld: (name, api) => { freigaben[name] = api; } },
      ipcRenderer: {
        sendSync: (k, ...rest) => {
          const ev = { senderFrame: a.wc.mainFrame };
          const fn = a.zuhoerer.get(k);
          if (fn) fn(ev, ...rest);
          return ev.returnValue;
        },
        invoke: async () => null, send() {}, on() {}, removeListener() {},
      },
      webUtils: { getPathForFile: (f) => `C:\\Ablage\\${f.name}` },
      webFrame: { getZoomFactor: () => 1 },
    }),
    process: { argv: [] }, atob, TextDecoder,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'rowboat-direkt-preload.js'), 'utf8'), kontext);
  assert.equal(freigaben.electronUtils.getPathForFile({ name: 'foto.jpg' }), 'C:\\Ablage\\foto.jpg');
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\Ablage\\foto.jpg'), true);
  assert.equal(await lokalFreigabe(client, a.wc, 'C:\\Ablage\\nie.jpg'), false);
});

test('attachEmbedIpc gibt die absendende Ansicht mit: Freigabe gilt fuer Aufrufe genau dieser Ansicht', { timeout: 5000 }, async (t) => {
  const { attachEmbedIpc } = require('./rowboat-embed-view');
  const { client, verbindung } = neu(t, { router: Object.assign(routerMitFreigabe(), { pushKanaele: [] }) });
  client.start();
  verbindung.melde();
  const a = ansichtMitPfaden();
  const handlers = new Map();
  a.wc.ipc.handle = (k, fn) => handlers.set(k, fn);
  a.wc.ipc.removeHandler = (k) => handlers.delete(k);
  a.wc.isDestroyed = () => false;
  a.wc.send = () => {};
  client.ansichtAnmelden(a.wc);
  attachEmbedIpc(a.wc, client, ['shell:readFileBase64']);
  a.melde('C:\\Ablage\\ok.png');
  assert.equal(await handlers.get('shell:readFileBase64')({}, { pfad: 'C:\\Ablage\\ok.png' }), true);
  assert.equal(await handlers.get('shell:readFileBase64')({}, { pfad: 'C:\\Ablage\\nein.png' }), false);
});
