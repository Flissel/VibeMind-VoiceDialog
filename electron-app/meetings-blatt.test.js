/** Bericht und Handbuch einer Mitschrift über Rowboat: Regeln, Kanäle, Blatt mit der echten Ansicht. Alle Adressen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { FREIGABE_REGELN } = require('./freigaben');
const { MEETINGS_ARG, MEETINGS_REGELN, MEETINGS_SCHALTER, blattZiel, meetingsAn, meetingsAnsicht } = require('./meetings-blatt');
const RowboatManager = require('./rowboat-manager');

const S = 'https://sales.example.test';
const ID = '3f2b8c1e-0a4d-4c6b-9e7f-1234567890ab';
const ID2 = '00000000-1111-4222-8333-444444444444';
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const EIGEN = { 'X-VibeMind-Seite': ['ohne-rahmen'] };
const adresse = (seite = 'bericht', kennung = ID) => `${S}/mitschriften/blatt?kennung=${kennung}&seite=${seite}`;
const takt = () => new Promise((r) => setImmediate(r));

// ---- Regeln ----

test('Schalter: nur mit eigener Einstellung und denselben Voraussetzungen wie der Kalender', () => {
  const env = { ROWBOAT_MEETINGS: 'an', SALES_ANMELDUNG: 'an', SALES_UI_URL: `${S}/` };
  assert.deepEqual([MEETINGS_ARG, MEETINGS_SCHALTER], ['--vibemind-meetings', 'ROWBOAT_MEETINGS']);
  assert.equal(meetingsAn(env, { anmeldung: true }), true);
  assert.deepEqual([meetingsAn(env, { anmeldung: false }), meetingsAn(env)], [false, false]);
  for (const name of Object.keys(env)) assert.equal(meetingsAn({ ...env, [name]: '' }, { anmeldung: true }), false, name);
  for (const wert of ['1', 'true', 'aus']) assert.equal(meetingsAn({ ...env, ROWBOAT_MEETINGS: wert }, { anmeldung: true }), false, wert);
  assert.equal(meetingsAn({ ...env, ROWBOAT_MEETINGS: '', ROWBOAT_FREIGABEN: 'an', ROWBOAT_MITSCHRIFTEN: 'an' }, { anmeldung: true }), false);
});

test('das Ziel ergibt sich nur aus einer bekannten Seite und einer Kennung', () => {
  assert.equal(blattZiel('bericht', ID), `/mitschriften/blatt?kennung=${ID}&seite=bericht`);
  assert.equal(blattZiel('handbuch', ID), `/mitschriften/blatt?kennung=${ID}&seite=handbuch`);
  for (const seite of ['', 'Bericht', 'akte', 'constructor', '__proto__', 'bericht&download=1', ['bericht'], null, undefined]) assert.equal(blattZiel(seite, ID), null, String(seite));
  for (const kennung of ['', '7', ID.toUpperCase(), `${ID}0`, `${ID}\n`, ` ${ID}`, ID.replaceAll('-', ''), `${ID}&download=1`, `../${ID}`, [ID], null, undefined]) assert.equal(blattZiel('bericht', kennung), null, String(kennung));
});

test('Hauptrahmen: genau diese zwei Seiten einer Mitschrift, sonst nichts', () => {
  const erlaubt = (url) => MEETINGS_REGELN.seiteErlaubt(url, [S]);
  for (const url of [adresse(), adresse('handbuch'), `${adresse('handbuch')}#k3`]) assert.equal(erlaubt(url), true, url);
  const q = `kennung=${ID}&seite=bericht`;
  for (const pfad of ['/mitschriften', `/mitschriften?${q}`, '/mitschriften/blatt', `/mitschriften/bericht?${q}`, `/mitschriften/blatt/?${q}`, `/mitschriften/blatt/x?${q}`,
    `/mitschriften/bl%61tt?${q}`, `/mitschriften%2fblatt?${q}`, `/mitschriften/%2e%2e/blatt?${q}`, `/kontakte/../mitschriften?${q}`,
    `/mitschriften/blatt?${q}&download=1`, `/mitschriften/blatt?download=1&${q}`, `/mitschriften/blatt?${q}&kennung=${ID}`, `/mitschriften/blatt?${q}&kennung=${ID2}`,
    `/mitschriften/blatt?${q}&seite=handbuch`, `/mitschriften/blatt?${q}&`, `/mitschriften/blatt?kennung=${ID}`, '/mitschriften/blatt?seite=bericht',
    `/mitschriften/blatt?kennung=${ID}&seite=akte`, '/mitschriften/blatt?kennung=7&seite=bericht', `/mitschriften/blatt?kennung=${ID.toUpperCase()}&seite=bericht`,
    '/', '/login', '/freigaben', '/kalender?rahmen=ohne', '/aktion/freigeben']) assert.equal(erlaubt(S + pfad), false, pfad);
  for (const url of [adresse().replace('sales.', 'fremd.'), adresse().replace('https:', 'http:'), adresse().replace('//', '//a:b@'), `data:text/html,${adresse()}`, 'about:blank', '', null]) assert.equal(erlaubt(url), false, String(url));
});

test('Bestandteile nur data:, keine Rahmen, nichts nach außen; Kennung im User-Agent und Antworten wie bei den Freigaben', () => {
  for (const methode of ['GET', 'POST']) {
    assert.equal(MEETINGS_REGELN.teilErlaubt('data:image/png;base64,AAAA', [S], methode), true);
    for (const url of [`${S}/static/a.css`, `${S}/marketing/schrift/a.woff2`, adresse(), 'https://fremd.example.test/a.png', 'blob:x', null]) assert.equal(MEETINGS_REGELN.teilErlaubt(url, [S], methode), false, String(url));
  }
  assert.equal(MEETINGS_REGELN.unterrahmen, false);
  assert.equal(MEETINGS_REGELN.nachAussen, undefined);
  assert.equal(MEETINGS_REGELN.userAgent, 'VibeMind-Ohne-Rahmen');
  assert.equal(MEETINGS_REGELN.userAgent, FREIGABE_REGELN.userAgent);
  assert.equal(MEETINGS_REGELN.standAusAntwort, FREIGABE_REGELN.standAusAntwort);
});

// ---- Kanäle und Blatt über RowboatManager ----

/** RowboatManager mit der echten Ansicht; Fenster, Sitzung und BrowserView sind Attrappen. */
function aufbau({ mitMeetings = true, mitFreigaben = false, info = {} } = {}) {
  const gesendet = [];
  const kern = [];
  const views = [];
  const h = { anfrage: null, antwort: null };
  const sitzung = Object.assign(new EventEmitter(), {
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {},
    webRequest: { onBeforeRequest: (...a) => { h.anfrage = a.at(-1); }, onResponseStarted: (...a) => { h.antwort = a.at(-1); } },
  });
  class BrowserView {
    constructor(optionen) {
      this.optionen = optionen;
      this.handler = new Map();
      const wc = Object.assign(new EventEmitter(), {
        id: views.length + 1, session: sitzung, mainFrame: {}, geladen: [], ua: 'Browser/1.0', ohneRahmen: true, zu: false,
        loadURL: async (url) => { wc.geladen.push([url, wc.ua]); }, loadFile: async () => {}, executeJavaScript: async () => wc.ohneRahmen,
        getUserAgent: () => wc.ua, setUserAgent: (ua) => { wc.ua = ua; }, setWindowOpenHandler: (fn) => { wc.fenster = fn; }, insertCSS() {},
        isDestroyed: () => wc.zu, close: () => { wc.zu = true; }, send: (kanal, p) => gesendet.push([kanal, p]),
        ipc: { handle: (k, fn) => this.handler.set(k, fn), removeHandler: (k) => this.handler.delete(k) },
      });
      this.webContents = wc;
      views.push(this);
    }
    setBounds(b) { this.bounds = b; }
    setBackgroundColor() {}
  }
  const am = new Set();
  const mainWindow = {
    on() {}, addBrowserView: (v) => am.add(v), removeBrowserView: (v) => am.delete(v), setBrowserView(v) { am.clear(); if (v) am.add(v); },
    isDestroyed: () => false, getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const client = Object.assign(new EventEmitter(), {
    connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js', ...info },
    invokeChannels: ['meetings:aktion', 'meetings:lage', 'todo:list'], invoke: async (kanal) => { kern.push(kanal); return null; },
  });
  const lage = { zugang: { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe() {} }, reiter: 0, links: [] };
  const teile = { BrowserView, logger: { warn() {} }, uhr: { setTimeout: () => 1, clearTimeout() {} } };
  const r = new RowboatManager(mainWindow, {
    BrowserView, shell: { openExternal: async () => { throw new Error('nie in den Browser'); } }, dialog: {}, client, overlayDeps: { logger: { warn() {}, info() {} } },
    spaceLink: { finden: (url) => (url.startsWith(`${S}/`) ? { id: 'sales', pfad: url.slice(S.length) } : null), oeffnen: (id, pfad) => { lage.links.push([id, pfad]); return true; } },
    ...(mitFreigaben ? { freigaben: { ansicht: { schliessen() {}, verbergen() {}, offen: () => false }, liste: {}, zugang: () => lage.zugang, reiter: async () => true } } : {}),
    ...(mitMeetings ? { meetings: { ansicht: meetingsAnsicht(teile), zugang: () => lage.zugang, reiter: async () => { lage.reiter += 1; return true; } } } : {}),
  });
  r.show();
  const [rowboat] = views;
  const ruf = async (kanal, args, senderFrame = rowboat.webContents.mainFrame) => rowboat.handler.get(kanal)({ senderFrame }, args);
  const zeigen = (o = {}) => ruf('meetings:lage', { seite: 'bericht', kennung: ID, lage: 'sichtbar', flaeche: FLAECHE, ...o });
  const weg = (o = {}) => zeigen({ lage: 'weg', flaeche: undefined, ...o });
  const staende = () => gesendet.filter(([k]) => k === 'meetings:stand').map(([, p]) => p.stand);
  const blaetter = () => views.slice(1);
  const blatt = () => blaetter().at(-1);
  /** Sales antwortet auf den Hauptrahmen des Blatts. */
  const antworten = async (code = 200, koepfe = EIGEN, url = blatt().webContents.geladen[0][0]) => {
    const wc = blatt().webContents;
    h.antwort({ webContentsId: wc.id, resourceType: 'mainFrame', statusCode: code, url, responseHeaders: koepfe });
    wc.emit('did-navigate', {}, url, code);
    wc.emit('dom-ready');
    await takt();
  };
  const darf = (url, resourceType) => { let a; h.anfrage({ webContentsId: blatt().webContents.id, resourceType, url, method: 'GET' }, (x) => { a = x; }); return a.cancel !== true; };
  return { r, client, kern, lage, am, rowboat, ruf, zeigen, weg, staende, blaetter, blatt, antworten, darf };
}

test('Klick: lädt genau die Seite der Mitschrift und legt sie auf den Bereich, sobald sie geprüft ist', async () => {
  const h = aufbau();
  assert.deepEqual(await h.zeigen(), { ok: true });
  assert.deepEqual(h.blatt().webContents.geladen, [[adresse(), 'Browser/1.0 VibeMind-Ohne-Rahmen']]);
  assert.deepEqual([h.am.has(h.blatt()), h.staende()], [false, ['laedt']]);
  await h.antworten();
  assert.deepEqual([h.am.has(h.blatt()), h.blatt().bounds, h.staende()], [true, { x: 272, y: 155, width: 900, height: 600 }, ['laedt', 'da']]);
  assert.deepEqual([h.darf('data:font/woff2;base64,AA', 'font'), h.darf(`${S}/static/a.css`, 'stylesheet'), h.darf('data:text/html,x', 'subFrame')], [true, false, false]);
  await h.zeigen({ lage: 'verdeckt', flaeche: undefined });
  assert.deepEqual([h.am.has(h.blatt()), h.blaetter().length], [false, 1]);
  assert.deepEqual(await h.weg(), { ok: true });
  await takt();
  assert.equal(h.blaetter().length, 1);
  await h.zeigen({ seite: 'handbuch' });
  assert.equal(h.blatt().webContents.geladen[0][0], adresse('handbuch'));
});

test('ungültige Meldungen öffnen und schließen nichts', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.antworten();
  for (const args of [null, 'x', {}, { lage: 'weg' }, { kennung: ID, lage: 'weg' }, { seite: 'bericht', lage: 'weg' }, { seite: 'akte', kennung: ID, lage: 'weg' }, { seite: ['bericht'], kennung: ID, lage: 'weg' },
    { seite: 'bericht', kennung: [ID], lage: 'weg' }, { seite: 'bericht', kennung: ID.toUpperCase(), lage: 'weg' }, { seite: 'bericht', kennung: `/mitschriften/${ID}`, lage: 'sichtbar', flaeche: FLAECHE },
    { seite: 'bericht', kennung: ID2, lage: 'sichtbar' }, { seite: 'bericht', kennung: ID2, lage: 'gross', flaeche: FLAECHE }, { seite: 'bericht', kennung: ID2, lage: 'sichtbar', flaeche: { ...FLAECHE, width: 0 } }]) {
    assert.deepEqual(await h.ruf('meetings:lage', args), { ok: false }, JSON.stringify(args));
  }
  assert.deepEqual([h.blaetter().length, h.am.has(h.blatt()), h.staende()], [1, true, ['laedt', 'da']]);
});

test('andere Kennung oder andere Seite öffnet neu; ein spätes „weg“ der vorigen nimmt der neuen nichts weg', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.zeigen({ kennung: ID2 });
  await h.antworten();
  assert.deepEqual([h.blaetter().length, h.blatt().webContents.geladen[0][0]], [2, adresse('bericht', ID2)]);
  assert.deepEqual([await h.weg(), h.am.has(h.blatt())], [{ ok: false }, true]);
  await h.zeigen({ kennung: ID2, seite: 'handbuch' });
  await h.antworten();
  assert.deepEqual([h.blaetter().length, h.blatt().webContents.geladen[0][0]], [3, adresse('handbuch', ID2)]);
  assert.deepEqual([await h.weg({ kennung: ID2 }), h.am.has(h.blatt())], [{ ok: false }, true]);
  assert.deepEqual([await h.weg({ kennung: ID2, seite: 'handbuch' }), h.am.has(h.blatt())], [{ ok: true }, false]);
});

test('Mitschrift inzwischen gelöscht: der Satz von Sales bleibt stehen; ohne eigene Seite oder mit Grund ist es ein Wort', async () => {
  for (const code of [404, 403, 503]) {
    const h = aufbau();
    await h.zeigen();
    await h.antworten(code);
    assert.deepEqual([h.am.has(h.blatt()), h.staende()], [true, ['laedt', 'da']], String(code));
  }
  for (const [code, koepfe, wort] of [[502, {}, 'nicht-erreichbar'], [401, EIGEN, 'anmelden'], [403, { ...EIGEN, 'x-vibemind-grund': 'andere-marke' }, 'andere-marke'], [403, { 'x-vibemind-grund': 'kein-zugang' }, 'kein-zugang']]) {
    const h = aufbau();
    await h.zeigen();
    await h.antworten(code, koepfe);
    assert.deepEqual([h.am.size, h.staende()], [1, ['laedt', wort]], wort);
  }
  const alt = aufbau();
  await alt.zeigen();
  alt.blatt().webContents.ohneRahmen = false;
  await alt.antworten(404, {});
  assert.deepEqual(alt.staende(), ['laedt', 'veraltet'], 'ein Sales, das die Seite noch nicht kennt');
});

test('Klicks und Umleitungen: nur der Sales-Reiter nimmt sie, nichts geht nach außen, die Anmeldeseite ist ein Wort', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.antworten();
  const wc = h.blatt().webContents;
  const klick = (url) => { let verhindert = false; wc.emit('will-navigate', { preventDefault() { verhindert = true; } }, url); return !verhindert; };
  assert.equal(klick(`${S}/freigaben`), false);
  assert.equal(klick('https://fremd.example.test/'), false);
  assert.deepEqual(wc.fenster({ url: 'https://fremd.example.test/' }), { action: 'deny' });
  await takt();
  assert.deepEqual([h.lage.links, h.am.has(h.blatt())], [[['sales', '/freigaben']], true]);
  wc.emit('will-redirect', { preventDefault() {} }, `${S}/login`, false, true);
  assert.equal(h.staende().at(-1), 'anmelden');
});

test('„In Sales öffnen“ holt den Reiter, „Erneut versuchen“ lädt neu; andere Wörter bewirken nichts', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.antworten(502, {});
  await h.zeigen();
  assert.equal(h.blaetter().length, 1, 'ein Fehler bleibt stehen');
  assert.deepEqual(await h.ruf('meetings:aktion', { aktion: 'erneut' }), { ok: true });
  assert.deepEqual([h.blaetter().length, h.blatt().webContents.geladen[0][0]], [2, adresse()]);
  assert.deepEqual(await h.ruf('meetings:aktion', { aktion: 'in-sales' }), { ok: true });
  for (const args of [null, {}, { aktion: 'loeschen' }, { aktion: adresse() }]) assert.deepEqual(await h.ruf('meetings:aktion', args), { ok: false });
  assert.equal(h.lage.reiter, 1);
});

test('Marke gewechselt: das Blatt schließt, „andere-marke“ bleibt stehen; neu geklickt öffnet es wieder', async () => {
  const h = aufbau();
  h.r.meetingsNeuPruefen({ marke: true });
  assert.deepEqual(h.staende(), [], 'ohne Blatt gibt es nichts zu melden');
  await h.zeigen();
  await h.antworten();
  h.r.meetingsNeuPruefen({ marke: true });
  assert.deepEqual([h.am.has(h.blatt()), h.staende()], [false, ['laedt', 'da', 'andere-marke']]);
  await h.zeigen();
  await h.ruf('meetings:aktion', { aktion: 'erneut' });
  h.r.hide();
  h.r.show();
  assert.deepEqual([h.blaetter().length, h.staende().at(-1)], [1, 'andere-marke']);
  await h.weg();
  await h.zeigen();
  assert.equal(h.blaetter().length, 2);
});

test('Zugang verloren: das Blatt schließt mit dem Wort dafür; kommt er mit derselben Marke zurück, öffnet es neu', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.antworten();
  h.r.meetingsNeuPruefen();
  assert.deepEqual([h.blaetter().length, h.am.has(h.blatt())], [1, true], 'nichts geändert');
  const { zugang } = h.lage;
  h.lage.zugang = { stand: 'kein-zugang' };
  h.r.meetingsNeuPruefen();
  assert.deepEqual([h.am.has(h.blatt()), h.staende().at(-1)], [false, 'kein-zugang']);
  h.lage.zugang = zugang;
  h.r.meetingsNeuPruefen();
  assert.deepEqual([h.blaetter().length, h.blatt().webContents.geladen[0][0], h.staende().at(-1)], [2, adresse(), 'laedt']);
});

test('Reiterwechsel: die Seite bleibt geladen, wer zurückkommt, liest an derselben Stelle weiter; neu geladenes Rowboat schließt sie', async () => {
  const h = aufbau();
  await h.zeigen();
  await h.antworten();
  h.r.hide();
  assert.equal(h.am.size, 0);
  h.r.show();
  assert.deepEqual([h.blaetter().length, [...h.am]], [1, [h.rowboat, h.blatt()]]);
  h.rowboat.webContents.emit('did-navigate');
  assert.deepEqual([...h.am], [h.rowboat]);
});

test('der Kern sieht die Kanäle nie, in beiden Modi, auch ohne Schalter; nur Rowboats Hauptrahmen darf rufen', async () => {
  const router = require('./rowboat-direkt-router');
  const manifest = require('./rowboat-kanal-manifest.json');
  for (const mitMeetings of [true, false]) {
    const h = aufbau({ mitMeetings });
    const da = { ok: mitMeetings };
    assert.deepEqual([await h.zeigen(), await h.weg(), await h.ruf('meetings:aktion', { aktion: 'in-sales' })], [da, da, da]);
    for (const kanal of ['meetings:lage', 'meetings:aktion']) await assert.rejects(h.ruf(kanal, null, {}), /Oberflaeche/, kanal);
    assert.deepEqual(h.kern, []);
    await h.ruf('todo:list', null);
    assert.deepEqual(h.kern, ['todo:list']);
    assert.doesNotThrow(() => { h.r.meetingsNeuPruefen({ marke: true }); h.r.destroy(); });
  }
  for (const kanal of ['meetings:lage', 'meetings:aktion']) {
    assert.equal(router.klassifiziere(kanal), 'abgelehnt', kanal);
    assert.deepEqual([manifest.invoke.includes(kanal), manifest.server.includes(kanal)], [true, false], kanal);
  }
  assert.deepEqual([router.klassifizierePush('meetings:stand'), manifest.push.includes('meetings:stand'), manifest.serverPush.includes('meetings:stand')], ['eigen', true, false]);
});

test('Startargument nur mit Meetings, neben dem der Freigaben', () => {
  const argumente = (o) => aufbau(o).rowboat.optionen.webPreferences.additionalArguments;
  assert.deepEqual(argumente(), ['--vibemind-meetings']);
  assert.deepEqual(argumente({ mitFreigaben: true, info: { zusatzArgumente: ['--vibemind-haken=x'] } }), ['--vibemind-haken=x', '--vibemind-freigaben', '--vibemind-meetings']);
  assert.deepEqual(argumente({ mitMeetings: false }), []);
});

// ---- Anschluss in main.js ----

test('main.js: hängt nur mit der Einstellung an Rowboat; „In Sales öffnen“ holt /mitschriften, sonst den Reiter selbst', async () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(main, /\n\s+const meetingsDabei = meetingsAn\(process\.env, \{ anmeldung: anmeldung\.an \}\);/);
  const start = main.indexOf('...(meetingsDabei ? {');
  assert.ok(start > main.indexOf('rowboatManager = new RowboatManager(mainWindow, {'));
  const block = main.slice(start, main.indexOf('} : {}),', start) + '} : {})'.length);
  const bauen = (teile) => new Function(...Object.keys(teile), `return ({ ${block} });`)(...Object.values(teile));
  assert.deepEqual(bauen({ meetingsDabei: false }), {});

  const vorn = [];
  const teile = {
    meetingsDabei: true, BrowserView: class {}, console, meetingsAnsicht: () => 'ansicht', externalSpaces: { zweiteAnsicht: (id) => `Zugang ${id}` },
    bringExternalSpaceToFront: (id, pfad) => { vorn.push([id, pfad]); return true; }, ERGEBNIS_WEGE: { space: async (id) => { vorn.push([id]); return true; } },
  };
  const { meetings } = bauen(teile);
  assert.deepEqual([meetings.ansicht, meetings.zugang(), await meetings.reiter(), meetings.aussen], ['ansicht', 'Zugang sales', true, undefined]);
  assert.deepEqual(vorn.splice(0), [['sales', '/mitschriften']]);
  const ohne = bauen({ ...teile, externalSpaces: null, bringExternalSpaceToFront: () => false }).meetings;
  assert.deepEqual([ohne.zugang(), await ohne.reiter(), vorn], [{ stand: 'nicht-erreichbar' }, true, [['sales']]]);
});
