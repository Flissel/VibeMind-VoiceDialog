/** Bericht und Handbuch einer Mitschrift und die Seiten eines Termins über Rowboat: Regeln, Kanäle, Blatt mit der echten Ansicht. Alle Adressen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { FREIGABE_REGELN } = require('./freigaben');
const { teilErlaubt: kalenderTeil } = require('./kalender-ansicht');
const { MEETINGS_ARG, MEETINGS_REGELN, MEETINGS_SCHALTER, blattZiel, meetingsAn, meetingsAnsicht } = require('./meetings-blatt');
const { TermineListe } = require('./meetings-termine');
const RowboatManager = require('./rowboat-manager');
const { leereListe } = require('./sales-liste');

const S = 'https://sales.example.test';
const ID = '3f2b8c1e-0a4d-4c6b-9e7f-1234567890ab';
const ID2 = '00000000-1111-4222-8333-444444444444';
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const EIGEN = { 'X-VibeMind-Seite': ['ohne-rahmen'] };
const adresse = (seite = 'bericht', kennung = ID) => `${S}/mitschriften/blatt?kennung=${kennung}&seite=${seite}`;
/** Zwei Termine: einer kommt, einer ist in Aufnahme. */
const [T1, T2] = ['a0000000-0000-5000-8000-000000000001', 'a0000000-0000-5000-8000-000000000002'];
const AKTE = '/termine/eins%40kalender.example.test';
const STEUERUNG = '/termine/zwei%40kalender.example.test/live';
const termin = (kennung, ziel, stand = 'kommt') => ({ kennung, titel: 'Erstgespräch', beginn: '2026-12-30T09:00:00+00:00', ende: '2026-12-30T10:00:00+00:00', stand, ziel });
const TERMINE = [termin(T2, STEUERUNG, 'laeuft'), termin(T1, AKTE)];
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

test('ein Termin hat keinen Weg aus der Kennung allein: ihn kennt nur die Liste', () => {
  assert.equal(blattZiel('termin', ID), null);
});

test('Hauptrahmen: genau diese zwei Seiten einer Mitschrift, von anderen Bereichen nichts', () => {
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

test('Hauptrahmen: Akte und Steuerseite eines Termins, nur mit den Suchteilen reiter und m, keine Datei, nichts Kodiertes, was Sales anders läse', () => {
  const erlaubt = (pfad, origins = [S]) => MEETINGS_REGELN.seiteErlaubt(pfad.startsWith('/') ? S + pfad : pfad, origins);
  for (const pfad of [AKTE, STEUERUNG, `${AKTE}/live`, '/termine/a_b-c.d~e', '/termine/%C3%BC%23%3A%2B1', `${AKTE}?reiter=bildschirm`, `${AKTE}?m=kein_bot_gesperrt`, `${AKTE}?reiter=bildschirm&m=bild_unbekannt`,
    `${AKTE}?m=x&reiter=y`, `${STEUERUNG}?m=nicht_aktiv`, `${AKTE}#bilder`, `${AKTE}?`]) assert.equal(erlaubt(pfad), true, pfad);
  for (const pfad of ['/termine', '/termine/', '/termine?reiter=details', '/termine//live', `${AKTE}/`, `${AKTE}/live/`, `${AKTE}/x`, `${AKTE}/live/x`, `${AKTE}/bilder.json`, `${AKTE}/live.json`, `${AKTE}/bild/${ID}.jpg`,
    '/termine/kommende.json', '/termine/kommende%2Ejson', '/termine/kommende.%6Ason', '/termine/x.JSON', '/termine/live.js', '/termine/x.js', '/termine/x.jpg', '/termine/x.json/live',
    '/termine/a%2fb', '/termine/a%2Fb/live', '/termine/a%5cb', '/termine/a%2eb', '/termine/a%252fb', '/termine/a%00b', '/termine/a%0ab', '/termine/a%7f', '/termine/a%ff', '/termine/a%', '/termine/../kontakte/1', '/termine/%2e%2e/kontakte',
    '/Termine/a', '/xtermine/a', '/x/termine/a',
    ...['x=1', 'reiter=a&x=1', 'reiter=a&reiter=b', 'm=a&m=a', 'm=a&%6D=b', 'q=a', '=', 'download=1', 'Reiter=a', 'rahmen=ohne'].flatMap((q) => [`${AKTE}?${q}`, `${STEUERUNG}?${q}`])]) assert.equal(erlaubt(pfad), false, pfad);
  for (const url of [`https://fremd.example.test${AKTE}`, `http://sales.example.test${AKTE}`, `https://a:b@sales.example.test${AKTE}`, `data:text/html,${AKTE}`]) assert.equal(erlaubt(url), false, url);
});

test('Bestandteile eines Termins: nur seine zwei Skripte, seine Daten und Bilder, nur gelesen', () => {
  const darf = (pfad, methode = 'GET', seite = S + AKTE) => MEETINGS_REGELN.teilErlaubt(pfad.startsWith('/') ? S + pfad : pfad, [S], methode, seite);
  const gut = ['/termine/live.js', '/static/termin_bilder/bilder.js', `${AKTE}/live.json`, `${AKTE}/bilder.json`, `${AKTE}/bilder.json?q=Preise%20%26%20Plan`, `${AKTE}/bild/${ID}.jpg`];
  for (const pfad of gut) {
    assert.equal(darf(pfad), true, pfad);
    for (const methode of ['POST', 'PUT', 'DELETE', 'HEAD', null]) assert.equal(darf(pfad, methode), false, `${methode} ${pfad}`);
    assert.equal(darf(`https://fremd.example.test${pfad}`), false, pfad);
    assert.equal(darf(pfad, 'GET', S + STEUERUNG), true, pfad);
    for (const seite of [adresse(), adresse('handbuch'), `https://fremd.example.test${AKTE}`, '', undefined]) assert.equal(darf(pfad, 'GET', seite ?? null), false, `${pfad} von ${seite}`);
  }
  for (const pfad of [AKTE, `${AKTE}/live`, `${AKTE}.json`, '/termine/kommende.json', '/termine/x.js', '/static/termin_bilder/', '/static/termin_bilder/x.js', '/static/termin_bilder/%2e%2e/x.js', '/static/termin_bilder/bilder.js?x=1',
    '/termine/live.js?x=1', `${AKTE}/live.json?x=1`, `${AKTE}/bilder.json?q=a&q=b`, `${AKTE}/bilder.json?q=a&x=1`, `${AKTE}/bilder.json?x=1`, `${AKTE}/bild/${ID}.jpg?x=1`, `${AKTE}/bild/${ID}.png`, `${AKTE}/bild/7.jpg`, `${AKTE}/bild/${ID.toUpperCase()}.jpg`,
    `/termine/a/b/live.json`, `/termine/a%2fb/live.json`, `/termine/a%2fb/bild/${ID}.jpg`, `/termine/a%5cb/bilder.json`, '/termine//live.json', '/kontakte/bild.png', '/static/kalender/skript.js']) assert.equal(darf(pfad), false, pfad);
});

test('Schrift von Sales: auf den Seiten eines Termins mit derselben Regel wie im Kalender, in Bericht und Handbuch nie', () => {
  const darf = (url, seite = S + AKTE, methode = 'GET') => MEETINGS_REGELN.teilErlaubt(url, [S], methode, seite);
  for (const pfad of ['/marketing/schrift/a.woff2', '/marketing/schrift/schriften.css']) {
    for (const seite of [S + AKTE, S + STEUERUNG, `${S}${AKTE}?reiter=bildschirm`]) assert.equal(darf(S + pfad, seite), true, `${pfad} auf ${seite}`);
    for (const seite of [adresse(), adresse('handbuch'), null]) assert.equal(darf(S + pfad, seite), false, `${pfad} auf ${seite}`);
    assert.equal(darf(S + pfad, S + AKTE, 'POST'), false);
    assert.equal(MEETINGS_REGELN.seiteErlaubt(S + pfad, [S]), false, 'nur als Bestandteil');
  }
  for (const url of ['/marketing/', '/marketing/schrift', '/marketing/schriften.css', '/marketing/editor', '/marketing/bild/a.png', '/x/marketing/schrift/a.woff2', '/Marketing/schrift/a.woff2', '/marketing/schrift/../editor',
    '/marketing/schrift/%2e%2e/editor', '/marketing/schrift/..%2feditor', '/marketing/schrift/a%5cb', '/marketing/schrift/a%00'].map((pfad) => S + pfad)
    .concat(['https://fremd.example.test/marketing/schrift/a.woff2', 'http://sales.example.test/marketing/schrift/a.woff2', 'https://a:b@sales.example.test/marketing/schrift/a.woff2'])) {
    assert.equal(darf(url), false, url);
    assert.equal(kalenderTeil(url, [S]), false, `im Kalender ebenso: ${url}`);
  }
});

test('nach außen: nur von der Seite eines Termins, nur https und nie Sales selbst; ein Bericht öffnet weiter nichts', () => {
  const { nachAussen } = MEETINGS_REGELN;
  for (const seite of [S + AKTE, S + STEUERUNG]) {
    assert.equal(nachAussen('https://meet.example.test/raum', [S], seite), true, seite);
    for (const url of ['http://meet.example.test/raum', `${S}/kontakte/1`, 'https://a:b@meet.example.test/', 'javascript:alert(1)', 'file:///C:/x', '']) assert.equal(nachAussen(url, [S], seite), false, url);
  }
  for (const seite of [adresse(), adresse('handbuch'), 'https://fremd.example.test/termine/a', '', undefined]) assert.equal(nachAussen('https://meet.example.test/raum', [S], seite), false, String(seite));
});

test('Bestandteile einer Mitschrift nur data:, keine Rahmen; Kennung im User-Agent und Antworten wie bei den Freigaben', () => {
  for (const methode of ['GET', 'POST']) {
    assert.equal(MEETINGS_REGELN.teilErlaubt('data:image/png;base64,AAAA', [S], methode), true);
    for (const url of [`${S}/static/a.css`, `${S}/marketing/schrift/a.woff2`, adresse(), 'https://fremd.example.test/a.png', 'blob:x', null]) assert.equal(MEETINGS_REGELN.teilErlaubt(url, [S], methode, adresse()), false, String(url));
  }
  assert.equal(MEETINGS_REGELN.unterrahmen, false);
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
  const antwortVon = (eintraege) => ({ url: `${S}/`, origins: [S], code: 200, koepfe: {}, daten: { eintraege, gesamt: eintraege.length, unvollstaendig: false } });
  const lage = { antwort: antwortVon(TERMINE), aussen: [], ziele: [], zugang: { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe() {} }, reiter: 0, links: [] };
  const teile = { BrowserView, logger: { warn() {} }, uhr: { setTimeout: () => 1, clearTimeout() {} } };
  const r = new RowboatManager(mainWindow, {
    BrowserView, shell: { openExternal: async () => { throw new Error('nie in den Browser'); } }, dialog: {}, client, overlayDeps: { logger: { warn() {}, info() {} } },
    spaceLink: { finden: (url) => (url.startsWith(`${S}/`) ? { id: 'sales', pfad: url.slice(S.length) } : null), oeffnen: (id, pfad) => { lage.links.push([id, pfad]); return true; } },
    ...(mitFreigaben ? { freigaben: { ansicht: { schliessen() {}, verbergen() {}, offen: () => false }, liste: {}, zugang: () => lage.zugang, reiter: async () => true } } : {}),
    ...(mitMeetings ? { meetings: { ansicht: meetingsAnsicht(teile), zugang: () => lage.zugang, reiter: async (ziel, seite) => { lage.reiter += 1; lage.ziele.push([ziel, seite]); return true; },
      termine: new TermineListe({ lesen: async () => lage.antwort, logger: { warn() {} } }), aussen: async (url) => { lage.aussen.push(url); return true; } } } : {}),
  });
  r.show();
  const [rowboat] = views;
  const ruf = async (kanal, args, senderFrame = rowboat.webContents.mainFrame) => rowboat.handler.get(kanal)({ senderFrame }, args);
  const zeigen = (o = {}) => ruf('meetings:lage', { seite: 'bericht', kennung: ID, lage: 'sichtbar', flaeche: FLAECHE, ...o });
  const zeigenTermin = (kennung = T1, o = {}) => zeigen({ seite: 'termin', kennung, ...o });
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
  const darf = (url, resourceType, method = 'GET') => { let a; h.anfrage({ webContentsId: blatt().webContents.id, resourceType, url, method }, (x) => { a = x; }); return a.cancel !== true; };
  return { r, client, kern, lage, antwortVon, am, rowboat, ruf, zeigen, zeigenTermin, weg, staende, blaetter, blatt, antworten, darf };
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
  assert.deepEqual(h.lage.ziele, [[adresse().slice(S.length), 'bericht']], 'der Reiter bekommt Weg und Seite der offenen Wahl');
});

test('Marke gewechselt: das Blatt schließt, „andere-marke“ bleibt stehen; neu geklickt öffnet es wieder', async () => {
  const h = aufbau();
  h.r.meetingsNeuPruefen({ marke: true });
  assert.deepEqual(h.staende(), ['laedt'], 'ohne Blatt nur für die Terminliste');
  await h.zeigen();
  await h.antworten();
  h.r.meetingsNeuPruefen({ marke: true });
  assert.deepEqual([h.am.has(h.blatt()), h.staende()], [false, ['laedt', 'laedt', 'da', 'laedt', 'andere-marke']]);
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
    assert.equal((await h.ruf('meetings:termine')).stand, mitMeetings ? 'da' : 'kein-zugang');
    for (const kanal of ['meetings:termine', 'meetings:lage', 'meetings:aktion']) await assert.rejects(h.ruf(kanal, null, {}), /Oberflaeche/, kanal);
    assert.deepEqual(h.kern, []);
    await h.ruf('todo:list', null);
    assert.deepEqual(h.kern, ['todo:list']);
    assert.doesNotThrow(() => { h.r.meetingsNeuPruefen({ marke: true }); h.r.destroy(); });
  }
  for (const kanal of ['meetings:termine', 'meetings:lage', 'meetings:aktion']) {
    assert.equal(router.klassifiziere(kanal), 'abgelehnt', kanal);
    assert.deepEqual([manifest.invoke.includes(kanal), manifest.server.includes(kanal)], [true, false], kanal);
  }
  assert.deepEqual([router.klassifizierePush('meetings:stand'), manifest.push.includes('meetings:stand'), manifest.serverPush.includes('meetings:stand')], ['eigen', true, false]);
});

// ---- Termine ----

test('Termine: Rowboat bekommt keinen Weg, und ohne Schalter nur „kein-zugang“', async () => {
  const h = aufbau();
  const antwort = await h.ruf('meetings:termine', { seite: 'egal' });
  const { ziel: _z, ...gezeigt } = TERMINE[0];
  assert.deepEqual([antwort.stand, antwort.eintraege[0], antwort.gesamt, antwort.unvollstaendig], ['da', gezeigt, 2, false]);
  assert.doesNotMatch(JSON.stringify(antwort), /ziel|\/termine|example/);
  const ohne = aufbau({ mitMeetings: false });
  assert.deepEqual(await ohne.ruf('meetings:termine'), leereListe('kein-zugang'));
  assert.deepEqual(await ohne.zeigenTermin(), { ok: false });
});

test('Klick auf einen Termin: öffnet den gemerkten Weg; unbekannte, verschwundene und unbrauchbare Kennungen öffnen nichts', async () => {
  const h = aufbau();
  assert.deepEqual(await h.zeigenTermin(), { ok: false }, 'vor der ersten Liste ist keine bekannt');
  await h.ruf('meetings:termine');
  for (const kennung of [ID, T1.toUpperCase(), AKTE, '', [T1], null]) assert.deepEqual(await h.zeigenTermin(kennung), { ok: false }, String(kennung));
  assert.deepEqual([h.blaetter().length, h.staende()], [0, []]);
  assert.deepEqual(await h.zeigenTermin(), { ok: true });
  assert.deepEqual(h.blatt().webContents.geladen, [[S + AKTE, 'Browser/1.0 VibeMind-Ohne-Rahmen']]);
  await h.antworten();
  assert.deepEqual([h.am.has(h.blatt()), h.staende()], [true, ['laedt', 'da']]);
  h.lage.antwort = h.antwortVon([TERMINE[0]]);
  await h.ruf('meetings:termine');
  assert.deepEqual([await h.zeigenTermin(T1, { lage: 'verdeckt', flaeche: undefined }), h.blaetter().length], [{ ok: true }, 1], 'das offene Blatt hängt nicht an der Liste');
  await h.zeigenTermin(T1, { lage: 'weg', flaeche: undefined });
  assert.deepEqual([await h.zeigenTermin(), h.blaetter().length], [{ ok: false }, 1], 'zwischen Anzeigen und Klick verschwunden');
  assert.deepEqual(await h.zeigenTermin(T2), { ok: true });
  assert.equal(h.blatt().webContents.geladen[0][0], S + STEUERUNG);
});

test('Termin, Bericht und zurück, auch mit derselben Kennung: ein spätes „weg“ des vorigen nimmt dem neuen nichts weg', async () => {
  const h = aufbau();
  await h.ruf('meetings:termine');
  const wegTermin = () => h.zeigenTermin(T1, { lage: 'weg', flaeche: undefined });
  await h.zeigenTermin();
  await h.antworten();
  await h.zeigen({ kennung: T1 });
  await h.antworten();
  assert.deepEqual([await wegTermin(), h.am.has(h.blatt()), h.blatt().webContents.geladen[0][0]], [{ ok: false }, true, adresse('bericht', T1)]);
  await h.zeigenTermin();
  await h.antworten();
  assert.deepEqual([await h.weg({ kennung: T1 }), h.am.has(h.blatt()), h.blatt().webContents.geladen[0][0]], [{ ok: false }, true, S + AKTE]);
  assert.deepEqual([await wegTermin(), h.am.has(h.blatt()), h.blaetter().length], [{ ok: true }, false, 3]);
});

test('Knöpfe und Links eines Termins: seine Seiten bleiben im Blatt, das Meeting geht nach außen, andere Seiten in den Sales-Reiter', async () => {
  const h = aufbau();
  await h.ruf('meetings:termine');
  await h.zeigenTermin();
  await h.antworten();
  const wc = h.blatt().webContents;
  const klick = (url) => { let verhindert = false; wc.emit('will-navigate', { preventDefault() { verhindert = true; } }, url); return !verhindert; };
  for (const pfad of [`${AKTE}?reiter=bildschirm&m=bild_unbekannt`, `${AKTE}?m=kein_bot_gesperrt`, `${AKTE}/live`]) {
    assert.deepEqual([klick(S + pfad), h.darf(S + pfad, 'mainFrame', 'POST')], [true, true], pfad);
    let verhindert = false;
    wc.emit('will-redirect', { preventDefault() { verhindert = true; } }, S + pfad, false, true);
    assert.equal(verhindert, false, pfad);
  }
  assert.equal(h.darf(`${S}/marketing/schrift/a.woff2`, 'font'), true);
  assert.deepEqual([h.darf(`${S}/termine/live.js`, 'script'), h.darf(`${S}${AKTE}/live.json`, 'xhr'), h.darf(`${S}${AKTE}/live.json`, 'ping', 'POST'), h.darf(S + AKTE, 'subFrame'), h.darf(`${S}${AKTE}/bilder.json`, 'subFrame')], [true, true, false, false, false]);
  assert.equal(klick(`${S}/kontakte/7`), false);
  for (const url of ['https://meet.example.test/raum', 'http://meet.example.test/raum']) assert.deepEqual(wc.fenster({ url }), { action: 'deny' });
  assert.equal(klick('https://fremd.example.test/'), false);
  await takt();
  assert.deepEqual([h.lage.aussen, h.lage.links, h.am.has(h.blatt()), h.staende().at(-1)], [['https://meet.example.test/raum'], [['sales', '/kontakte/7']], true, 'da'], 'nur der Klick auf ein neues Fenster geht nach außen');

  await h.zeigen();
  h.darf(adresse(), 'mainFrame');
  await h.antworten();
  for (const pfad of ['/marketing/schrift/a.woff2', '/termine/live.js']) assert.equal(h.darf(S + pfad, 'font'), false, 'ein Bericht lädt weiter nichts nach');
  h.blatt().webContents.fenster({ url: 'https://fremd.example.test/' });
  await takt();
  assert.equal(h.lage.aussen.length, 1, 'aus einem Bericht geht weiter nichts nach außen');
});

test('„Erneut versuchen“ nach einem Abbruch beim Abschicken lädt den gemerkten Weg und schickt nichts noch einmal ab', async () => {
  const h = aufbau();
  await h.ruf('meetings:termine');
  await h.zeigenTermin(T2);
  await h.antworten();
  h.blatt().webContents.emit('did-fail-load', {}, -101, '', S + STEUERUNG, true);
  assert.deepEqual([h.staende().at(-1), h.am.has(h.blatt())], ['nicht-erreichbar', false]);
  await h.ruf('meetings:aktion', { aktion: 'erneut' });
  assert.deepEqual(h.blaetter().map((b) => b.webContents.geladen[0][0]), [S + STEUERUNG, S + STEUERUNG]);
  await h.ruf('meetings:aktion', { aktion: 'in-sales' });
  assert.deepEqual(h.lage.ziele, [[STEUERUNG, 'termin']], '„In Sales öffnen“ nennt dem Reiter den Weg dieses Termins');
});

test('Marke gewechselt: „lädt“ für die Liste, dann das Wort zum Blatt; alte Kennungen und Antworten von unterwegs gelten nicht mehr', async () => {
  const h = aufbau();
  await h.ruf('meetings:termine');
  await h.zeigenTermin();
  await h.antworten();
  let fertig;
  const alt = h.lage.antwort;
  h.lage.antwort = new Promise((r) => { fertig = () => r(alt); });
  const liste = h.ruf('meetings:termine');
  h.r.meetingsNeuPruefen({ marke: true });
  assert.deepEqual([h.am.has(h.blatt()), h.staende()], [false, ['laedt', 'da', 'laedt', 'andere-marke']]);
  await h.ruf('meetings:aktion', { aktion: 'in-sales' });
  assert.deepEqual(h.lage.ziele, [[null, 'termin']], 'der alte Weg gilt nicht mehr, die Seite ist weiter bekannt');
  h.lage.antwort = h.antwortVon([termin(ID2, '/termine/neu')]);
  fertig();
  assert.deepEqual((await liste).eintraege.map((e) => e.kennung), [ID2]);
  assert.deepEqual([await h.zeigenTermin(T2), await h.zeigenTermin(ID2)], [{ ok: false }, { ok: true }]);
  assert.equal(h.blatt().webContents.geladen[0][0], `${S}/termine/neu`);
});

test('Zugang verloren und wieder da: jedes Mal heißt es „lädt“, sonst nie', async () => {
  const h = aufbau();
  await h.ruf('meetings:termine');
  h.r.meetingsNeuPruefen();
  assert.deepEqual(h.staende(), [], 'nichts geändert, nichts gemeldet');
  const { zugang } = h.lage;
  h.lage.zugang = { stand: 'kein-zugang' };
  h.r.meetingsNeuPruefen();
  assert.deepEqual([h.staende(), await h.zeigenTermin()], [['laedt'], { ok: false }]);
  h.lage.zugang = zugang;
  h.r.meetingsNeuPruefen();
  h.r.meetingsNeuPruefen();
  assert.deepEqual(h.staende(), ['laedt', 'laedt']);
});

test('Startargument nur mit Meetings, neben dem der Freigaben', () => {
  const argumente = (o) => aufbau(o).rowboat.optionen.webPreferences.additionalArguments;
  assert.deepEqual(argumente(), ['--vibemind-meetings']);
  assert.deepEqual(argumente({ mitFreigaben: true, info: { zusatzArgumente: ['--vibemind-haken=x'] } }), ['--vibemind-haken=x', '--vibemind-freigaben', '--vibemind-meetings']);
  assert.deepEqual(argumente({ mitMeetings: false }), []);
});

// ---- Anschluss in main.js ----

test('main.js: hängt nur mit der Einstellung an Rowboat; „In Sales öffnen“ zeigt bei einem Termin seine Seite, sonst /mitschriften, und wenn das nicht geht, den Reiter selbst', async () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(main, /\n\s+const meetingsDabei = meetingsAn\(process\.env, \{ anmeldung: anmeldung\.an \}\);/);
  const start = main.indexOf('...(meetingsDabei ? {');
  assert.ok(start > main.indexOf('rowboatManager = new RowboatManager(mainWindow, {'));
  const block = main.slice(start, main.indexOf('} : {}),', start) + '} : {})'.length);
  const bauen = (teile) => new Function(...Object.keys(teile), `return ({ ${block} });`)(...Object.values(teile));
  assert.deepEqual(bauen({ meetingsDabei: false }), {});

  const vorn = [];
  const gelesen = [];
  const teile = {
    meetingsDabei: true, BrowserView: class {}, console: { warn() {} }, meetingsAnsicht: () => 'ansicht', TermineListe,
    externalSpaces: { zweiteAnsicht: (id) => `Zugang ${id}`, jsonLesen: async (id, pfad) => { gelesen.push([id, pfad]); return { stand: 'anmelden' }; } },
    bringExternalSpaceToFront: (id, pfad, o) => { vorn.push([id, pfad, ...(o ? [o] : [])]); return true; },
    ERGEBNIS_WEGE: { space: async (id) => { vorn.push([id]); return true; }, adresse: async (url) => { vorn.push(['Browser', url]); return true; } },
  };
  const { meetings } = bauen(teile);
  assert.deepEqual([meetings.ansicht, meetings.zugang(), await meetings.reiter()], ['ansicht', 'Zugang sales', true]);
  assert.deepEqual(vorn.splice(0), [['sales', '/mitschriften']]);
  assert.deepEqual([await meetings.termine.holen(), gelesen], [leereListe('anmelden'), [['sales', '/termine/kommende.json']]]);
  for (const seite of ['bericht', 'handbuch']) {
    for (const ziel of [adresse(seite).slice(S.length), null]) await meetings.reiter(ziel, seite);
    assert.deepEqual(vorn.splice(0), [['sales', '/mitschriften'], ['sales', '/mitschriften']], seite);
  }
  assert.deepEqual([await meetings.reiter(null, 'termin'), vorn.splice(0)], [true, [['sales']]], 'ein Termin ohne gültigen Weg: der Reiter selbst, nicht die Mitschriften');
  for (const ziel of [AKTE, STEUERUNG]) await meetings.reiter(ziel, 'termin');
  assert.deepEqual(vorn.splice(0), [['sales', AKTE, { kalender: true }], ['sales', STEUERUNG, { kalender: true }]], 'mit kodierten Zeichen im Pfad, wie beim Kalender');
  await meetings.aussen('https://meet.example.test/raum');
  assert.deepEqual(vorn.splice(0), [['Browser', 'https://meet.example.test/raum']]);
  const ohne = bauen({ ...teile, externalSpaces: null, bringExternalSpaceToFront: () => false }).meetings;
  assert.deepEqual([ohne.zugang(), await ohne.reiter(), await ohne.reiter(AKTE, 'termin'), vorn], [{ stand: 'nicht-erreichbar' }, true, true, [['sales'], ['sales']]]);
  assert.deepEqual([await ohne.termine.holen(), ohne.link.finden(`${S}/kontakte/1`)], [leereListe('nicht-erreichbar'), null]);

  const { ExternalSpaceManager } = require('./external-spaces');
  const manager = new ExternalSpaceManager(null, {
    BrowserView: class {}, shell: {}, logger: { log() {}, info() {}, warn() {}, error() {} }, bearer: () => 'erfunden', marke: () => 'markeb', erlaubt: () => null,
    env: { SALES_UI_URL: `${S}/`, SALES_ANMELDUNG: 'an', SALES_UI_PATHS: '/mitschriften,/termine,/kontakte' },
  });
  const nachVorn = (id, pfad, o = {}) => { const da = manager.goTo(id, pfad, o.kalender ? o : { query: true }); if (da) vorn.push([id, pfad]); return da; };
  const echt = bauen({ ...teile, externalSpaces: manager, bringExternalSpaceToFront: nachVorn }).meetings;
  vorn.length = 0;
  await echt.reiter(STEUERUNG, 'termin');
  const springe = (url) => { const ziel = echt.link.finden(url); return Boolean(ziel) && echt.link.oeffnen(ziel.id, ziel.pfad); };
  for (const pfad of ['/kontakte/7#verlauf', '/kontakte/a%40b', `${AKTE}/bild/${ID}.jpg`]) assert.equal(springe(S + pfad), true, pfad);
  assert.deepEqual(vorn, [['sales', STEUERUNG], ['sales', '/kontakte/7#verlauf'], ['sales', '/kontakte/a%40b'], ['sales', `${AKTE}/bild/${ID}.jpg`]]);
  for (const url of [`${S}/freigaben`, `${S}/kontakte/a%2fb`, 'https://fremd.example.test/kontakte/7']) assert.equal(springe(url), false, url);
});
