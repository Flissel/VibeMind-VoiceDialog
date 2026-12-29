const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const DATEI = 'rowboat-direkt-preload.js';
// Erfundene Werte: duerfen in keiner Freigabe an die Seite auftauchen.
const TOKEN = 'tok_TEST_PRELOAD_321';
const BASIS = 'http://127.0.0.1:47110';

function b64url(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}
function hakenArg(objekt) {
  return `--vibemind-haken=${b64url(JSON.stringify(objekt))}`;
}

const KANAL_LISTE = 'rowboat-direkt:kanaele';
// Erfundene Freigabeliste, wie sie der Hauptprozess je Ansicht per sendSync liefert.
const LISTE = { invoke: ['workspace:stat', 'analytics:bootstrap'], push: ['runs:events', 'app:openUrl'], send: [] };

function fakeElectron(liste = LISTE) {
  const aufrufe = [];
  const zuhoerer = new Map();
  const freigaben = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => freigaben.push({ name, api }) },
    ipcRenderer: {
      sendSync: (ch, ...rest) => {
        aufrufe.push(['sendSync', ch, ...rest]);
        if (typeof liste === 'function') return liste(ch);
        return ch === KANAL_LISTE ? liste : undefined;
      },
      invoke: (ch, args) => { aufrufe.push(['invoke', ch, args]); return Promise.resolve({ antwort: ch }); },
      send: (ch, args) => { aufrufe.push(['send', ch, args]); },
      on: (ch, fn) => { aufrufe.push(['on', ch]); zuhoerer.set(ch, fn); },
      removeListener: (ch, fn) => { aufrufe.push(['removeListener', ch]); if (zuhoerer.get(ch) === fn) zuhoerer.delete(ch); },
    },
    webUtils: { getPathForFile: (f) => `pfad:${f.name}` },
    webFrame: { getZoomFactor: () => 1.25 },
  };
  return { electron, aufrufe, zuhoerer, freigaben };
}

// Wie Electrons Sandbox: nur 'electron' ist ladbar; process.env darf nicht gelesen werden.
function lade(argv, liste) {
  const f = fakeElectron(liste);
  const code = fs.readFileSync(path.join(__dirname, DATEI), 'utf8');
  const kontext = vm.createContext({
    require: (name) => {
      if (name === 'electron') return f.electron;
      throw new Error(`module not found: ${name}`);
    },
    process: {
      argv,
      env: new Proxy({}, { get: () => { throw new Error('process.env gelesen'); } }),
    },
    atob, TextDecoder, console,
  });
  vm.runInContext(code, kontext, { filename: DATEI });
  const nachName = Object.fromEntries(f.freigaben.map((x) => [x.name, x.api]));
  return { ...f, nachName };
}

function alleWerte(wert, sammler = [], gesehen = new Set()) {
  if (wert === null || wert === undefined) return sammler;
  if (typeof wert === 'string') { sammler.push(wert); return sammler; }
  if (typeof wert !== 'object' && typeof wert !== 'function') { sammler.push(String(wert)); return sammler; }
  if (gesehen.has(wert)) return sammler;
  gesehen.add(wert);
  for (const k of Reflect.ownKeys(wert)) {
    if (typeof wert === 'function' && ['prototype', 'caller', 'arguments'].includes(k)) continue;
    sammler.push(String(k));
    alleWerte(wert[k], sammler, gesehen);
  }
  return sammler;
}

const GUTER_HAKEN = { produkt: 'VibeMind', space: { id: 'ideen', name: 'Ideen' }, agentId: 'ideen-agent', begruessung: 'Woran arbeiten wir?' };

test('ohne Haken: ipc, featureFlags, electronUtils – kein vibemind', () => {
  const { freigaben, nachName } = lade(['electron', '--type=renderer']);
  assert.deepEqual(freigaben.map((x) => x.name), ['ipc', 'featureFlags', 'electronUtils']);
  assert.deepEqual({ ...nachName.featureFlags }, { spaces: false, konzeptGast: false, vibemindKalender: false });
});

test('Freigaben-Schalter: nur mit genau dem Startargument, unabhängig vom Kalender', () => {
  assert.deepEqual({ ...lade(['electron', '--vibemind-freigaben']).nachName.featureFlags }, { spaces: false, konzeptGast: false, vibemindKalender: false, vibemindFreigaben: true });
  for (const argv of [[], ['--vibemind-kalender'], ['--vibemind-freigaben=an'], undefined]) {
    assert.equal('vibemindFreigaben' in lade(argv).nachName.featureFlags, false);
  }
});

test('Meetings-Schalter: nur mit genau dem Startargument, sonst fehlt das Feld', () => {
  assert.deepEqual({ ...lade(['electron', '--vibemind-meetings']).nachName.featureFlags }, { spaces: false, konzeptGast: false, vibemindKalender: false, vibemindMeetings: true });
  for (const argv of [[], ['--vibemind-kalender', '--vibemind-freigaben'], ['--vibemind-meetings=an'], undefined]) {
    assert.equal('vibemindMeetings' in lade(argv).nachName.featureFlags, false);
  }
});

test('Kalender-Schalter: nur mit genau dem Startargument', () => {
  assert.deepEqual({ ...lade(['electron', '--vibemind-kalender']).nachName.featureFlags }, { spaces: false, konzeptGast: false, vibemindKalender: true });
  for (const argv of [[], ['--vibemind-kalender=an'], undefined]) {
    assert.equal(lade(argv).nachName.featureFlags.vibemindKalender, false);
  }
});

test('ipc spiegelt Rowboats Preload: invoke, send, on mit Abmeldung; Handler bekommt nur die Daten', { timeout: 5000 }, async () => {
  const { nachName, aufrufe, zuhoerer } = lade([], { ...LISTE, send: ['x:y'] });
  const { ipc } = nachName;
  assert.deepEqual(await ipc.invoke('workspace:stat', { path: 'a.md' }), { antwort: 'workspace:stat' });
  ipc.send('x:y', { a: 1 });
  const empfangen = [];
  const ab = ipc.on('runs:events', (daten) => empfangen.push(daten));
  zuhoerer.get('runs:events')({ sender: 'ereignis' }, { nr: 1 });
  assert.deepEqual(empfangen, [{ nr: 1 }]);
  assert.equal(typeof ab, 'function');
  ab();
  assert.equal(zuhoerer.has('runs:events'), false);
  assert.deepEqual(aufrufe, [
    ['sendSync', KANAL_LISTE],
    ['invoke', 'workspace:stat', { path: 'a.md' }],
    ['send', 'x:y', { a: 1 }],
    ['on', 'runs:events'],
    ['removeListener', 'runs:events'],
  ]);
});

// ---------- Freigabeliste ----------

const SCHRAEG = ['gibt:esnicht', 'ptt:start', '__proto__', 'constructor', 'toString', KANAL_LISTE, '', 42, null, undefined, { toString: () => 'workspace:stat' }];

test('Freigabe: invoke ausserhalb der Liste wird abgelehnt und erreicht ipcRenderer.invoke nie', { timeout: 5000 }, async () => {
  const { nachName, aufrufe } = lade([]);
  for (const kanal of SCHRAEG) {
    const err = await nachName.ipc.invoke(kanal, { a: 1 }).then(() => null, (e) => e);
    assert.ok(err && typeof err.message === 'string', String(kanal)); // Error aus dem vm-Kontext
    assert.match(err.message, /nicht freigegeben/, String(kanal));
  }
  assert.equal(aufrufe.filter((a) => a[0] === 'invoke').length, 0);
  assert.deepEqual(await nachName.ipc.invoke('analytics:bootstrap', null), { antwort: 'analytics:bootstrap' });
});

test('Freigabe: on nur fuer Push-Kanaele der Liste, sonst Fehler ohne ipcRenderer.on', { timeout: 5000 }, () => {
  const { nachName, aufrufe } = lade([]);
  for (const kanal of SCHRAEG) {
    assert.throws(() => nachName.ipc.on(kanal, () => {}), /nicht freigegeben/, String(kanal));
  }
  assert.throws(() => nachName.ipc.on('workspace:stat', () => {}), /nicht freigegeben/, 'invoke-Kanal ist kein Push');
  assert.equal(typeof nachName.ipc.on('app:openUrl', () => {}), 'function');
  assert.deepEqual(aufrufe.filter((a) => a[0] === 'on'), [['on', 'app:openUrl']]);
});

test('Freigabe: send mit leerer send-Liste immer Fehler, ipcRenderer.send nie', { timeout: 5000 }, () => {
  const { nachName, aufrufe } = lade([]);
  for (const kanal of [...SCHRAEG, 'workspace:stat', 'runs:events']) {
    assert.throws(() => nachName.ipc.send(kanal, {}), /nicht freigegeben/, String(kanal));
  }
  assert.equal(aufrufe.filter((a) => a[0] === 'send').length, 0);
});

test('Freigabe: Liste genau einmal beim Laden geholt; spaetere Aenderung im Hauptprozess wirkt nicht', { timeout: 5000 }, async () => {
  const liste = { invoke: ['workspace:stat'], push: [], send: [] };
  const { nachName, aufrufe } = lade([], liste);
  liste.invoke.push('server:rotateKey');
  await assert.rejects(nachName.ipc.invoke('server:rotateKey', null), /nicht freigegeben/);
  await nachName.ipc.invoke('workspace:stat', null);
  assert.deepEqual(aufrufe.filter((a) => a[0] === 'sendSync'), [['sendSync', KANAL_LISTE]]);
});

test('Freigabe: kaputte oder fehlende Liste sperrt alles (fail closed), Preload laedt trotzdem', { timeout: 5000 }, async () => {
  const faelle = [
    () => { throw new Error('kein Zuhoerer'); },
    () => undefined,
    () => null,
    () => 'workspace:stat',
    () => ({ invoke: 'workspace:stat', push: { 0: 'runs:events' } }),
    () => ['workspace:stat'],
  ];
  for (const liefere of faelle) {
    const { nachName, freigaben, aufrufe } = lade([], liefere);
    assert.deepEqual(freigaben.map((x) => x.name), ['ipc', 'featureFlags', 'electronUtils']);
    await assert.rejects(nachName.ipc.invoke('workspace:stat', null), /nicht freigegeben/);
    assert.throws(() => nachName.ipc.on('runs:events', () => {}), /nicht freigegeben/);
    assert.equal(aufrufe.filter((a) => a[0] !== 'sendSync').length, 0);
  }
});

test('Freigabe: nur Texte in den Listen zaehlen; der Listen-Kanal selbst ist nie freigegeben', { timeout: 5000 }, async () => {
  const { nachName, aufrufe } = lade([], { invoke: ['workspace:stat', 7, null, { a: 1 }, KANAL_LISTE], push: [KANAL_LISTE], send: [KANAL_LISTE] });
  await nachName.ipc.invoke('workspace:stat', null);
  await assert.rejects(nachName.ipc.invoke(KANAL_LISTE, null), /nicht freigegeben/);
  assert.throws(() => nachName.ipc.on(KANAL_LISTE, () => {}), /nicht freigegeben/);
  assert.throws(() => nachName.ipc.send(KANAL_LISTE, null), /nicht freigegeben/);
  assert.deepEqual(aufrufe.map((a) => a[0]), ['sendSync', 'invoke']);
});

test('Freigabe: Fehlermeldung kuerzt den Kanalnamen', { timeout: 5000 }, async () => {
  const { nachName } = lade([]);
  const err = await nachName.ipc.invoke('x'.repeat(5000), null).then(() => null, (e) => e);
  assert.ok(err.message.length < 200, err.message.length);
});

test('electronUtils: getPathForFile ueber webUtils, getZoomFactor ueber webFrame', () => {
  const { nachName } = lade([]);
  assert.equal(nachName.electronUtils.getPathForFile({ name: 'bild.png' }), 'pfad:bild.png');
  assert.equal(nachName.electronUtils.getZoomFactor(), 1.25);
});

test('Haken: nur produkt, space{id,name}, agentId, begruessung kommen durch', () => {
  const roh = { ...GUTER_HAKEN, token: TOKEN, baseUrl: BASIS, extra: { tief: TOKEN }, space: { ...GUTER_HAKEN.space, url: BASIS } };
  const { freigaben, nachName } = lade(['electron', hakenArg(roh), `--rowboat-basis=${BASIS}`, TOKEN]);
  assert.deepEqual(freigaben.map((x) => x.name), ['ipc', 'featureFlags', 'electronUtils', 'vibemind']);
  assert.deepEqual(JSON.parse(JSON.stringify(nachName.vibemind)), GUTER_HAKEN);
  assert.ok(Object.isFrozen(nachName.vibemind));
});

test('Haken: Laengengrenzen, Typen und Steuerzeichen – fehlerhafte Felder fallen weg', () => {
  const faelle = [
    [{ produkt: 'x'.repeat(41), agentId: 'a' }, { agentId: 'a' }],
    [{ produkt: 'x'.repeat(40) }, { produkt: 'x'.repeat(40) }],
    [{ agentId: 'a'.repeat(65), begruessung: 'b'.repeat(200) }, { begruessung: 'b'.repeat(200) }],
    [{ begruessung: 'b'.repeat(201), produkt: 'P' }, { produkt: 'P' }],
    [{ space: { id: 'i'.repeat(65), name: 'n' }, produkt: 'P' }, { produkt: 'P' }],
    [{ space: { id: 'i', name: 'n'.repeat(81) }, produkt: 'P' }, { produkt: 'P' }],
    [{ space: { id: 'i' }, produkt: 'P' }, { produkt: 'P' }],
    [{ space: ['i', 'n'], produkt: 'P' }, { produkt: 'P' }],
    [{ produkt: 42, agentId: 'a' }, { agentId: 'a' }],
    [{ produkt: 'Zeile\nzwei', agentId: 'a' }, { agentId: 'a' }],
    [{ produkt: '   ', agentId: 'a' }, { agentId: 'a' }],
  ];
  for (const [roh, erwartet] of faelle) {
    const { nachName } = lade([hakenArg(roh)]);
    assert.deepEqual(JSON.parse(JSON.stringify(nachName.vibemind)), erwartet, JSON.stringify(roh).slice(0, 80));
  }
});

test('Haken: kaputte Eingaben -> kein Haken, Preload laedt trotzdem', () => {
  const kaputt = [
    '--vibemind-haken=',
    '--vibemind-haken=%%%',
    '--vibemind-haken=ab+c/d==',
    `--vibemind-haken=${b64url('{kein json')}`,
    `--vibemind-haken=${b64url('[1,2]')}`,
    `--vibemind-haken=${b64url('null')}`,
    `--vibemind-haken=${b64url('"text"')}`,
    `--vibemind-haken=${Buffer.from([0x7b, 0xff, 0xfe, 0x7d]).toString('base64url')}`,
    hakenArg({ produkt: 'P', fuellung: 'x'.repeat(5000) }),
    hakenArg({ nichts: 'brauchbares' }),
    hakenArg({}),
  ];
  for (const arg of kaputt) {
    const { freigaben } = lade(['electron', arg]);
    assert.deepEqual(freigaben.map((x) => x.name), ['ipc', 'featureFlags', 'electronUtils'], arg.slice(0, 60));
  }
  const ohneArgv = lade(undefined);
  assert.equal(ohneArgv.freigaben.length, 3);
});

test('keine Freigabe enthaelt Token oder Adresse', async () => {
  const roh = { ...GUTER_HAKEN, token: TOKEN, baseUrl: BASIS, begruessung: 'Hallo' };
  const { freigaben, nachName } = lade([hakenArg(roh), `--basis=${BASIS}`, `--token=${TOKEN}`]);
  const werte = alleWerte(freigaben);
  werte.push(String(nachName.electronUtils.getZoomFactor()));
  for (const w of werte) {
    assert.ok(!w.includes(TOKEN), `Token in Freigabe: ${w}`);
    assert.ok(!/https?:\/\//i.test(w), `Adresse in Freigabe: ${w}`);
  }
  const quelle = fs.readFileSync(path.join(__dirname, DATEI), 'utf8');
  assert.ok(!/process\.env/.test(quelle), 'Preload liest keine Umgebung');
});

test('getPathForFile meldet den Pfad synchron ueber den privaten Kanal, bevor er zurueckkommt (P6)', () => {
  const { nachName, aufrufe } = lade([]);
  const vorher = aufrufe.length;
  assert.equal(nachName.electronUtils.getPathForFile({ name: 'bild.png' }), 'pfad:bild.png');
  assert.deepEqual(aufrufe.slice(vorher), [['sendSync', 'rowboat-direkt:pfad', 'pfad:bild.png']]);
  // der Kanal steht in keiner Freigabe der Seite
  assert.ok(!alleWerte(nachName.ipc).includes('rowboat-direkt:pfad'));
});

test('getPathForFile: leerer Pfad wird nicht gemeldet; Fehler beim Melden bricht getPathForFile nicht', () => {
  const leer = lade([]);
  leer.electron.webUtils.getPathForFile = () => '';
  const vorher = leer.aufrufe.length;
  assert.equal(leer.nachName.electronUtils.getPathForFile({}), '');
  assert.deepEqual(leer.aufrufe.slice(vorher), []);
  const kaputt = lade([], (ch) => { if (ch === 'rowboat-direkt:pfad') throw new Error('weg'); return LISTE; });
  assert.equal(kaputt.nachName.electronUtils.getPathForFile({ name: 'x.txt' }), 'pfad:x.txt');
});
