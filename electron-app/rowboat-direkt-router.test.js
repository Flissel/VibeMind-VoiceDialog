const assert = require('node:assert/strict');
const test = require('node:test');

const {
  ABGELEHNT, EIGENE_PUSHES, KERN_VORSTUFE_KANAELE, KLASSEN, KOMMT_NICHT_PUSHES, STUMMEL_KANAELE, TURNS_KANAELE,
  VOICE_KANAELE, erzeugeRouter, klassifiziere, klassifizierePush,
} = require('./rowboat-direkt-router');
const { VOICE_HANDLER, KERN_VORSTUFE_HANDLER, erzeugeDateiKanaele } = require('./rowboat-direkt-dateien');
const { nichtVerfuegbarFehler } = require('./rowboat-direkt-client');
const manifest = require('./rowboat-kanal-manifest.json');

const T = { timeout: 5000 };

function falscheVerbindung({ serverVersion = '9.8.7', apiVersion = 3 } = {}) {
  const aufrufe = [];
  return {
    aufrufe,
    rpc: async (kanal, args) => { aufrufe.push(['rpc', kanal, args]); return { kanal }; },
    abonniereTurn: (id) => aufrufe.push(['abonniereTurn', id]),
    kuendigeTurn: (id) => aufrufe.push(['kuendigeTurn', id]),
    versionen: () => ({ serverVersion, apiVersion }),
  };
}

function ctxMit(verbindung = falscheVerbindung()) {
  return Object.freeze({ verbindung, serverKanaele: new Set(manifest.server), nichtVerfuegbar: nichtVerfuegbarFehler });
}

// Handgeschriebene Spiegel der zod-Antwortschemas aus packages/shared/src/ipc.ts im Fork (zod liegt hier nicht).
const istText = (v) => typeof v === 'string';
const istBool = (v) => typeof v === 'boolean';
const objekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SCHEMAS = {
  'analytics:bootstrap': (r) => objekt(r) && istText(r.installationId) && istText(r.apiUrl) && istText(r.appVersion)
    && (r.telemetryOptOut === undefined || istBool(r.telemetryOptOut)),
  'app:consumePendingDeepLink': (r) => objekt(r) && (r.url === null || istText(r.url)),
  'app:consumeUpdateInfo': (r) => objekt(r) && istText(r.version) && (r.updatedFrom === null || istText(r.updatedFrom)),
  'app:consumePendingTrayCommand': (r) => objekt(r) && istBool(r.toggleMeetingNotes),
  'quickAsk:getShortcut': (r) => objekt(r) && istText(r.accelerator) && istBool(r.registered) && istBool(r.isDefault),
  'quickAsk:appReady': (r) => objekt(r),
  'ptt:getStatus': (r) => objekt(r) && istBool(r.supported) && istBool(r.running) && istBool(r.eventsSeen),
  'models:checkRecommendationUpdate': (r) => objekt(r) && r.shouldShow === false,
  'app:getVersions': (r) => objekt(r) && istText(r.chrome) && istText(r.node) && istText(r.electron),
  'updater:getStatus': (r) => objekt(r)
    && ['disabled', 'unsupported', 'idle', 'checking', 'downloading', 'ready', 'error'].includes(r.state)
    && istText(r.version)
    && (r.reason === undefined || ['dev', 'platform', 'not-in-applications'].includes(r.reason)),
  'app:setSpacesDockBadge': (r) => objekt(r),
};

// ---------- Klassen ----------

test('klassifiziere: fuenf Klassen, Beispiele je Klasse, Unbekanntes ist null', T, () => {
  assert.deepEqual([...KLASSEN], ['kern', 'turns', 'stummel', 'voice', 'abgelehnt']);
  assert.equal(klassifiziere('workspace:stat'), 'kern');
  assert.equal(klassifiziere('models:listImageModels'), 'kern', 'steht jetzt in der server-Liste');
  assert.equal(klassifiziere('turns:subscribe'), 'turns');
  assert.equal(klassifiziere('turns:unsubscribe'), 'turns');
  assert.equal(klassifiziere('analytics:bootstrap'), 'stummel');
  assert.equal(klassifiziere('dialog:openDirectory'), 'voice');
  assert.equal(klassifiziere('shell:openPath'), 'voice');
  assert.equal(klassifiziere('sessions:sendMessage'), 'kern', 'Vorstufe aendert die Klasse nicht');
  assert.equal(klassifiziere('dialog:openFiles'), 'abgelehnt');
  assert.equal(klassifiziere('spreadsheet:load'), 'abgelehnt');
  assert.equal(klassifiziere('server:rotateKey'), 'abgelehnt');
  for (const k of ['gibt:esnicht', '__proto__', 'constructor', 'toString', '', null, undefined, 42]) {
    assert.equal(klassifiziere(k), null, String(k));
  }
});

test('klassifizierePush: kern (WS), eigen, kommtNicht, sonst null', T, () => {
  assert.equal(klassifizierePush('runs:events'), 'kern');
  assert.equal(klassifizierePush('app:openUrl'), 'eigen');
  assert.equal(klassifizierePush('menu:command'), 'eigen');
  assert.equal(klassifizierePush('quick-ask:tuck'), 'kommtNicht');
  assert.equal(klassifizierePush('gibt:esnicht'), null);
  assert.deepEqual([...EIGENE_PUSHES], ['app:openUrl', 'freigaben:stand', 'kalender:stand', 'meetings:stand', 'menu:command']);
  assert.ok(KOMMT_NICHT_PUSHES.length > 0);
});

test('Listen sind eingefroren', T, () => {
  for (const liste of [ABGELEHNT, EIGENE_PUSHES, KERN_VORSTUFE_KANAELE, KLASSEN, KOMMT_NICHT_PUSHES, STUMMEL_KANAELE,
    TURNS_KANAELE, VOICE_KANAELE]) {
    assert.ok(Object.isFrozen(liste));
  }
  assert.deepEqual([...VOICE_KANAELE].sort(), [...VOICE_HANDLER].sort(), 'P5b: voice = die Datei-Kanaele');
  assert.deepEqual([...KERN_VORSTUFE_KANAELE].sort(), [...KERN_VORSTUFE_HANDLER].sort());
  for (const k of KERN_VORSTUFE_KANAELE) assert.ok(manifest.server.includes(k), k);
});

// ---------- Routing ----------

test('kern -> verbindung.rpc (undefined wird null), turns -> Abo', T, async () => {
  const v = falscheVerbindung();
  const router = erzeugeRouter();
  assert.deepEqual(await router('workspace:stat', { path: 'a.md' }, ctxMit(v)), { kanal: 'workspace:stat' });
  assert.deepEqual(await router('models:listImageModels', undefined, ctxMit(v)), { kanal: 'models:listImageModels' });
  assert.deepEqual(await router('turns:subscribe', { turnId: 't1' }, ctxMit(v)), { success: true });
  assert.deepEqual(await router('turns:unsubscribe', { turnId: 't1' }, ctxMit(v)), { success: true });
  assert.deepEqual(v.aufrufe, [
    ['rpc', 'workspace:stat', { path: 'a.md' }],
    ['rpc', 'models:listImageModels', null],
    ['abonniereTurn', 't1'],
    ['kuendigeTurn', 't1'],
  ]);
  await assert.rejects(router('turns:subscribe', {}, ctxMit(v)), /turnId/);
  await assert.rejects(router('turns:unsubscribe', null, ctxMit(v)), /turnId/);
});

test('abgelehnt und Unbekanntes -> embed_unsupported, nie rpc', T, async () => {
  const v = falscheVerbindung();
  const router = erzeugeRouter();
  // voice-Kanaele ohne eingerichteten Handler verhalten sich wie abgelehnt
  for (const kanal of ['dialog:openDirectory', 'shell:openPath', 'dialog:openFiles', 'spreadsheet:load', 'spreadsheet:find',
    'server:rotateKey', 'browser:navigate', 'gibt:esnicht', '__proto__']) {
    const err = await router(kanal, {}, ctxMit(v)).then(() => null, (e) => e);
    assert.ok(err instanceof Error, kanal);
    assert.equal(err.code, 'embed_unsupported', kanal);
    assert.ok(err.message.startsWith(`embed_unsupported: ${kanal}`), err.message);
  }
  assert.equal(v.aufrufe.length, 0);
});

test('Stummel: jede Antwort erfuellt das zod-Schema des Forks, ohne rpc', T, async () => {
  assert.deepEqual([...STUMMEL_KANAELE].sort(), Object.keys(SCHEMAS).sort());
  const v = falscheVerbindung();
  const router = erzeugeRouter({ vibemindVersion: '4.5.6', rendererVersion: '0.9.0' });
  for (const kanal of STUMMEL_KANAELE) {
    const antwort = await router(kanal, null, ctxMit(v));
    assert.ok(SCHEMAS[kanal](antwort), `${kanal}: ${JSON.stringify(antwort)}`);
  }
  assert.equal(v.aufrufe.length, 0);
});

test('Stummel: Werte im Einzelnen', T, async () => {
  const ctx = ctxMit(falscheVerbindung({ serverVersion: '2.0.1', apiVersion: 7 }));
  const router = erzeugeRouter({ vibemindVersion: '4.5.6', rendererVersion: '0.9.0', prozessVersionen: { node: '20.1.0', chrome: '130.0', electron: '33.3.1' } });
  assert.deepEqual(await router('analytics:bootstrap', null, ctx), { installationId: '', apiUrl: '', appVersion: '4.5.6', telemetryOptOut: true });
  assert.deepEqual(await router('app:consumePendingDeepLink', null, ctx), { url: null });
  assert.deepEqual(await router('app:consumeUpdateInfo', null, ctx), { version: '4.5.6', updatedFrom: null });
  assert.deepEqual(await router('app:consumePendingTrayCommand', null, ctx), { toggleMeetingNotes: false });
  // registered:true, sonst zeigt die Oberflaeche beim Start „Hover shortcut unavailable“
  assert.deepEqual(await router('quickAsk:getShortcut', null, ctx), { accelerator: '', registered: true, isDefault: true });
  assert.deepEqual(await router('quickAsk:appReady', null, ctx), {});
  assert.deepEqual(await router('ptt:getStatus', null, ctx), { supported: false, running: false, eventsSeen: false });
  assert.deepEqual(await router('models:checkRecommendationUpdate', null, ctx), { shouldShow: false });
  assert.deepEqual(await router('app:getVersions', null, ctx), {
    chrome: '130.0', node: '20.1.0', electron: '33.3.1',
    vibemind: '4.5.6', renderer: '0.9.0', kern: '2.0.1', kernApi: 7,
  });
  assert.deepEqual(await router('updater:getStatus', null, ctx), { state: 'disabled', version: '4.5.6' });
  assert.deepEqual(await router('app:setSpacesDockBadge', { unread: 3, forYou: 1 }, ctx), {});
});

test('app:getVersions: ohne Electron (chrome/electron fehlen) trotzdem Texte; Kern unbekannt -> null', T, async () => {
  const ctx = ctxMit(falscheVerbindung({ serverVersion: null, apiVersion: null }));
  const router = erzeugeRouter({ prozessVersionen: { node: '20.1.0' } });
  const r = await router('app:getVersions', null, ctx);
  assert.ok(SCHEMAS['app:getVersions'](r));
  assert.equal(r.chrome, '');
  assert.equal(r.electron, '');
  assert.equal(r.kern, null);
  assert.equal(r.renderer, null);
  assert.equal(typeof r.vibemind, 'string');
});

test('app:consumePendingDeepLink: Anbieter liefert rowboat://-Verweis; anderes wird null', T, async () => {
  const ctx = ctxMit();
  const werte = ['rowboat://chat/neu', null, undefined, 'https://example.invalid/x', 'javascript:alert(1)', 42, `rowboat://${'x'.repeat(5000)}`];
  const gesehen = [];
  let i = 0;
  const router = erzeugeRouter({ deepLink: () => werte[i++] });
  for (let n = 0; n < werte.length; n += 1) gesehen.push((await router('app:consumePendingDeepLink', null, ctx)).url);
  assert.deepEqual(gesehen, ['rowboat://chat/neu', null, null, null, null, null, null]);
  const kaputt = erzeugeRouter({ deepLink: () => { throw new Error('weg'); } });
  assert.deepEqual(await kaputt('app:consumePendingDeepLink', null, ctx), { url: null });
});

test('voice: Handler nur fuer Kanaele der voice-Liste, bekommt (args, ctx), nie rpc durch den Router', T, async () => {
  assert.throws(() => erzeugeRouter({ voice: { 'server:rotateKey': async () => ({}) } }), /voice/);
  assert.throws(() => erzeugeRouter({ voice: { 'sessions:sendMessage': async () => ({}) } }), /voice/);
  assert.throws(() => erzeugeRouter({ voice: { 'shell:openPath': 'kein Handler' } }), /Funktion/);
  assert.doesNotThrow(() => erzeugeRouter({ voice: {} }));
  const gesehen = [];
  const v = falscheVerbindung();
  const ctx = ctxMit(v);
  const router = erzeugeRouter({ voice: { 'shell:openPath': async (args, c) => { gesehen.push([args, c === ctx]); return {}; } } });
  assert.deepEqual(await router('shell:openPath', { path: 'a/b.pdf' }, ctx), {});
  assert.deepEqual(gesehen, [[{ path: 'a/b.pdf' }, true]]);
  assert.equal(v.aufrufe.length, 0);
});

test('Kern-Vorstufe: nur fuer die Sende-Kanaele; ihr Ergebnis geht an rpc, ihr Fehler verhindert das Senden', T, async () => {
  assert.throws(() => erzeugeRouter({ kernVorstufe: { 'workspace:stat': async (a) => a } }), /Vorstufe/);
  assert.throws(() => erzeugeRouter({ kernVorstufe: { 'shell:openPath': async (a) => a } }), /Vorstufe/);
  assert.throws(() => erzeugeRouter({ kernVorstufe: { 'sessions:sendMessage': 42 } }), /Funktion/);
  const v = falscheVerbindung();
  const router = erzeugeRouter({
    kernVorstufe: {
      'sessions:sendMessage': async (args) => ({ ...args, umgeschrieben: true }),
      'sessions:sendOrQueueMessage': async () => { throw Object.assign(new Error('Upload gescheitert'), { code: 'anhang_upload' }); },
    },
  });
  assert.deepEqual(await router('sessions:sendMessage', { sessionId: 's' }, ctxMit(v)), { kanal: 'sessions:sendMessage' });
  assert.deepEqual(v.aufrufe, [['rpc', 'sessions:sendMessage', { sessionId: 's', umgeschrieben: true }]]);
  const err = await router('sessions:sendOrQueueMessage', { sessionId: 's' }, ctxMit(v)).then(() => null, (e) => e);
  assert.equal(err.code, 'anhang_upload');
  assert.equal(v.aufrufe.length, 1, 'nichts gesendet');
  // ohne Vorstufe unveraendert
  const ohne = falscheVerbindung();
  await erzeugeRouter()('sessions:sendMessage', { sessionId: 's' }, ctxMit(ohne));
  assert.deepEqual(ohne.aufrufe, [['rpc', 'sessions:sendMessage', { sessionId: 's' }]]);
});

test('router.stop ruft aufraeumen; ohne aufraeumen harmlos', T, async () => {
  let n = 0;
  await erzeugeRouter({ aufraeumen: async () => { n += 1; } }).stop();
  assert.equal(n, 1);
  await erzeugeRouter().stop();
});

test('erzeugeRouter({ ...erzeugeDateiKanaele() }): Datei-Kanaele laufen ueber den Router', T, async () => {
  const geoeffnet = [];
  const router = erzeugeRouter({
    vibemindVersion: '1.0.0',
    ...erzeugeDateiKanaele({ shell: { openPath: async (p) => { geoeffnet.push(p); return ''; } }, logger: { warn() {} } }),
  });
  const v = falscheVerbindung();
  const err = await router('shell:showItemInFolder', { path: 'a.pdf' }, ctxMit(v)).then(() => null, (e) => e);
  assert.equal(err.code, 'fern_nicht_verfuegbar');
  const gesperrt = await router('shell:openPath', { path: 'werkzeuge/setup.exe' }, ctxMit(v)).then(() => null, (e) => e);
  assert.equal(gesperrt.code, 'typ_gesperrt');
  assert.deepEqual(geoeffnet, []);
  assert.equal(v.aufrufe.length, 0);
  // Text-Nachricht ohne Anhaenge geht unveraendert an den Kern
  await router('sessions:sendMessage', { sessionId: 's', input: { role: 'user', content: 'hallo' } }, ctxMit(v));
  assert.deepEqual(v.aufrufe, [['rpc', 'sessions:sendMessage', { sessionId: 's', input: { role: 'user', content: 'hallo' } }]]);
  await router.stop();
});

test('router.pushKanaele = die Pushes, die VibeMind selbst an die Ansicht schickt', T, () => {
  assert.deepEqual([...erzeugeRouter().pushKanaele], [...EIGENE_PUSHES]);
});
