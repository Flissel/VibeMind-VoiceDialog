const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  KALENDER_ARG, KALENDER_STAENDE, KalenderAnsicht, LADE_FRIST_MS,
  kalenderAdresse, kalenderAn, seiteErlaubt, standAusAntwort, teilErlaubt,
} = require('./kalender-ansicht');

const S = 'https://sales.example.test';
const SEITE = `${S}/kalender?rahmen=ohne`;
const takt = () => new Promise((r) => setImmediate(r));

test('Schalter: nur mit Einstellung, Sales-Anmeldung, Adresse und laufender Anmeldung', () => {
  const env = { ROWBOAT_KALENDER: ' An ', SALES_ANMELDUNG: 'an', SALES_UI_URL: `${S}/` };
  assert.equal(KALENDER_ARG, '--vibemind-kalender');
  assert.equal(kalenderAn(env, { anmeldung: true }), true);
  assert.equal(kalenderAn(env, { anmeldung: false }), false);
  for (const name of Object.keys(env)) assert.equal(kalenderAn({ ...env, [name]: '' }, { anmeldung: true }), false, name);
  assert.equal(kalenderAn({ ...env, ROWBOAT_KALENDER: '1' }, { anmeldung: true }), false);
  assert.equal(kalenderAn({}, { anmeldung: true }), false);
});

test('Adresse und erlaubte Wege', () => {
  assert.equal(kalenderAdresse(`${S}/irgendwo?x=1#a`), SEITE);
  for (const u of [SEITE, `${S}/kalender?rahmen=ohne&datum=2026-12-27&ansicht=woche`]) assert.equal(seiteErlaubt(u, [S]), true, u);
  for (const u of [`${S}/kalender`, `${S}/kalender?rahmen=mit`, `${S}/kalender?rahmen=ohne&rahmen=mit`, `${S}/kalender/termine.json?rahmen=ohne`,
    `${S}/login`, `${S}/kontakte/1?rahmen=ohne`, 'https://fremd.example.test/kalender?rahmen=ohne', 'javascript:alert(1)', 'data:text/html,x', '', undefined]) {
    assert.equal(seiteErlaubt(u, [S]), false, String(u));
  }
  for (const u of [`${S}/kalender/termine.json?von=1`, `${S}/kalender/termine`, `${S}/static/kalender/kalender.js`, `${S}/marketing/schrift/a.woff2`, 'data:font/woff2;base64,AA']) {
    assert.equal(teilErlaubt(u, [S]), true, u);
  }
  for (const u of [`${S}/static/marke/x.js`, `${S}/kalenderx`, `${S}/marketing/entwurf/1`, `${S}/kalender/%2e%2e/kontakte`, `${S}/kalender%2f..%2fkontakte`,
    `${S}/static/kalender/../../kontakte`, 'https://fremd.example.test/kalender/x', 'wss://sales.example.test/kalender/x', 'file:///C:/x', undefined]) {
    assert.equal(teilErlaubt(u, [S]), false, String(u));
  }
});

test('Grund und Code ergeben den Zustand; ein unbekannter Grund zählt nach dem Code', () => {
  const faelle = [
    [403, 'andere-marke', 'andere-marke'], [403, 'kein-zugang', 'kein-zugang'], [403, 'gesperrt', 'kein-zugang'],
    [401, 'nicht-angemeldet', 'anmelden'], [503, 'nicht-pruefbar', 'nicht-erreichbar'],
    [401, '', 'anmelden'], [403, '', 'kein-zugang'], [403, 'neu', 'kein-zugang'], [404, '', 'nicht-erreichbar'],
    [500, '', 'nicht-erreichbar'], [503, '', 'nicht-erreichbar'], [200, '', null], [200, 'andere-marke', null],
  ];
  for (const [code, grund, soll] of faelle) assert.equal(standAusAntwort({ code, grund }), soll, `${code} ${grund}`);
  assert.deepEqual([...KALENDER_STAENDE], ['laedt', 'da', 'andere-marke', 'kein-zugang', 'anmelden', 'nicht-erreichbar', 'veraltet']);
});

// ---- Attrappen: eine Sitzung für Reiter und Kalender. Leeren oder Proxy setzen wirft, weil es die Methoden nicht gibt. ----

function fakeSitzung() {
  const s = new EventEmitter();
  s.h = {};
  s.setPermissionCheckHandler = (fn) => { s.h.check = fn; };
  s.setPermissionRequestHandler = (fn) => { s.h.recht = fn; };
  const zuhoerer = (name) => (...a) => { s.h[name] = a.at(-1); };
  s.webRequest = {
    onBeforeRequest: zuhoerer('vor'), onResponseStarted: zuhoerer('antwort'), onBeforeSendHeaders: zuhoerer('koepfe'),
    onHeadersReceived: () => { throw new Error('darf nichts an Antworten ändern können'); },
  };
  return s;
}

function aufbau() {
  const sitzung = fakeSitzung();
  const gemacht = [];
  let nummer = 10;
  class BrowserView {
    constructor(optionen) {
      this.optionen = optionen;
      const wc = new EventEmitter();
      Object.assign(wc, {
        id: nummer += 1, session: sitzung, geladen: [], zu: false, ohneRahmen: true,
        loadURL: async (url) => { wc.geladen.push(url); wc.vorLaden = { ...sitzung.h }; },
        executeJavaScript: async () => wc.ohneRahmen,
        setWindowOpenHandler: (fn) => { wc.fenster = fn; },
        isDestroyed: () => wc.zu, close: () => { wc.zu = true; }, getURL: () => wc.geladen.at(-1) || '',
      });
      this.webContents = wc;
      gemacht.push(this);
    }
    setBounds(b) { this.bounds = b; }
    setBackgroundColor(f) { this.farbe = f; }
  }
  const fenster = {
    ansichten: [], addBrowserView(v) { if (!this.ansichten.includes(v)) this.ansichten.push(v); },
    removeBrowserView(v) { this.ansichten = this.ansichten.filter((x) => x !== v); }, isDestroyed: () => false,
  };
  const uhr = { wecker: null, setTimeout(fn, ms) { this.wecker = { fn, ms }; return 1; }, clearTimeout() { this.wecker = null; } };
  const log = [];
  const logger = { info: (t) => log.push(t), warn: (t) => log.push(t) };
  const ansicht = new KalenderAnsicht({ BrowserView, logger, uhr });
  const staende = [];
  const spruenge = [];
  const zugang = { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe: (s) => s.webRequest.onBeforeSendHeaders({}, () => {}) };
  const auftrag = () => ({ fenster, zugang, melden: (w) => staende.push(w), sprung: (u) => spruenge.push(u), legen: () => ansicht.verbergen(false) });
  const oeffnen = () => { ansicht.oeffnen(auftrag()); return gemacht.at(-1).webContents; };
  const antwort = async (wc, code = 200, kopf = {}, url = SEITE) => {
    sitzung.h.antwort?.({ webContentsId: wc.id, resourceType: 'mainFrame', statusCode: code, url, responseHeaders: kopf });
    wc.emit('did-navigate', {}, url, code);
    wc.emit('dom-ready');
    await takt();
  };
  const ereignis = () => ({ verhindert: false, preventDefault() { this.verhindert = true; } });
  return { sitzung, gemacht, fenster, uhr, log, ansicht, staende, spruenge, oeffnen, antwort, ereignis };
}

test('lädt in der Sales-Sitzung mit Kopfzeilen und Sperren ab der ersten Anfrage; sichtbar erst nach der Prüfung', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  const w = h.gemacht[0].optionen.webPreferences;
  assert.equal(w.partition, 'persist:space-sales');
  assert.deepEqual([w.sandbox, w.contextIsolation, w.nodeIntegration, w.webviewTag, w.devTools, w.preload], [true, true, false, false, false, undefined]);
  assert.deepEqual(wc.geladen, [SEITE]);
  for (const name of ['koepfe', 'vor', 'antwort', 'check', 'recht']) assert.equal(typeof wc.vorLaden[name], 'function', name);
  h.ansicht.verbergen(false);
  assert.deepEqual(h.fenster.ansichten, [], 'eine Lage-Meldung zeigt nichts Ungeprüftes');
  assert.deepEqual([h.ansicht.offen(), h.ansicht.bereit()], [true, false]);
  await h.antwort(wc);
  assert.deepEqual(h.staende, ['laedt', 'da']);
  assert.deepEqual(h.fenster.ansichten, [h.gemacht[0]]);
  assert.equal(h.uhr.wecker, null);
  h.ansicht.verbergen(true);
  assert.deepEqual(h.fenster.ansichten, []);
  assert.equal(h.ansicht.offen(), true, 'verdeckt schließt nicht');
});

test('Ablehnung mit Grund, gleich wie die Kopfzeile geschrieben ist: Zustand melden, nie zeigen', async () => {
  for (const [code, kopf, soll] of [
    [403, { 'X-VibeMind-Grund': ['andere-marke'] }, 'andere-marke'], [403, { 'x-vibemind-grund': ['gesperrt'] }, 'kein-zugang'],
    [503, { 'x-vibemind-grund': ['nicht-pruefbar'] }, 'nicht-erreichbar'], [500, {}, 'nicht-erreichbar'],
  ]) {
    const h = aufbau();
    await h.antwort(h.oeffnen(), code, kopf);
    assert.deepEqual(h.staende, ['laedt', soll]);
    assert.deepEqual([h.fenster.ansichten.length, h.ansicht.offen()], [0, false]);
  }
});

test('ein älteres Sales liefert die volle Seite: sie wird nie gezeigt', async () => {
  for (const marke of [false, undefined, 'ja']) {
    const h = aufbau();
    const wc = h.oeffnen();
    wc.ohneRahmen = marke;
    await h.antwort(wc);
    assert.deepEqual(h.staende, ['laedt', 'veraltet']);
    assert.equal(h.fenster.ansichten.length, 0);
  }
});

test('Umleitung auf die Anmeldung wird nie gezeigt, auf beiden Wegen genau einmal gemeldet', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  const e = h.ereignis();
  wc.emit('will-redirect', e, `${S}/login?weiter=%2Fkalender`, false, true);
  let filter;
  h.sitzung.h.vor?.({ webContentsId: wc.id, resourceType: 'mainFrame', url: `${S}/login` }, (r) => { filter = r; });
  await takt();
  assert.equal(e.verhindert, true);
  assert.deepEqual(h.staende, ['laedt', 'anmelden']);
  assert.deepEqual(h.spruenge, [], 'eine Umleitung ist kein Klick');
  assert.ok(filter === undefined || filter.cancel === true);

  const nurFilter = aufbau();
  const wc2 = nurFilter.oeffnen();
  nurFilter.sitzung.h.vor({ webContentsId: wc2.id, resourceType: 'mainFrame', url: `${S}/login` }, (r) => { filter = r; });
  await takt();
  assert.equal(filter.cancel, true);
  assert.deepEqual(nurFilter.staende, ['laedt', 'anmelden']);
});

test('nicht erreichbar: Ladefehler, Absturz und 15 s ohne Ergebnis; ein abgebrochenes Laden zählt nicht', async () => {
  assert.equal(LADE_FRIST_MS, 15000);
  const faelle = [
    (h, wc) => wc.emit('did-fail-load', {}, -102, 'x', SEITE, true),
    (h, wc) => wc.emit('render-process-gone', {}, { reason: 'crashed' }),
    (h) => { assert.equal(h.uhr.wecker.ms, LADE_FRIST_MS); h.uhr.wecker.fn(); },
  ];
  for (const fall of faelle) {
    const h = aufbau();
    const wc = h.oeffnen();
    wc.emit('did-fail-load', {}, -3, 'x', SEITE, true);
    wc.emit('did-fail-load', {}, -102, 'x', SEITE, false);
    assert.deepEqual(h.staende, ['laedt']);
    fall(h, wc);
    await takt();
    assert.deepEqual(h.staende, ['laedt', 'nicht-erreichbar']);
    assert.equal(wc.zu, true);
    assert.doesNotMatch(h.log.join(' '), /example\.test/);
  }
});

test('Markenwechsel während des Ladens: die alte Antwort kommt nie auf den Schirm und nimmt der neuen nichts weg', async () => {
  const h = aufbau();
  const alt = h.oeffnen();
  h.ansicht.schliessen();
  const neu = h.oeffnen();
  await h.antwort(alt);
  assert.deepEqual(h.fenster.ansichten, []);
  assert.deepEqual(h.staende, ['laedt', 'laedt']);
  assert.equal(typeof h.sitzung.h.vor, 'function', 'die Sperren der neuen stehen');
  await h.antwort(neu, 403, { 'x-vibemind-grund': ['andere-marke'] });
  assert.equal(h.staende.at(-1), 'andere-marke');
});

test('Sprünge: im Kalender bleiben, sonst an die App; neue Fenster nie', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  await h.antwort(wc);
  const geh = (url) => { const e = h.ereignis(); wc.emit('will-navigate', e, url); return e.verhindert; };
  assert.equal(geh(`${S}/kalender?rahmen=ohne&datum=2026-12-28`), false);
  assert.equal(geh(`${S}/kalender?datum=2026-12-29`), true);
  assert.equal(wc.geladen.at(-1), `${S}/kalender?datum=2026-12-29&rahmen=ohne`, 'der Parameter wird ergänzt');
  assert.equal(geh(`${S}/kontakte/7`), true);
  assert.deepEqual(wc.fenster({ url: 'https://fremd.example.test/' }), { action: 'deny' });
  assert.deepEqual(h.spruenge, [`${S}/kontakte/7`, 'https://fremd.example.test/']);
  const e = h.ereignis();
  wc.emit('will-attach-webview', e, {}, {});
  assert.equal(e.verhindert, true);
});

test('Sperren treffen nur diese Ansicht; nach dem Schließen ist an der Sitzung nichts übrig', async () => {
  const h = aufbau();
  const reiter = { id: 1 };
  const wc = h.oeffnen();
  await h.antwort(wc);
  const recht = (w) => { let r; h.sitzung.h.recht(w, 'notifications', (x) => { r = x; }, {}); return r; };
  const anfrage = (d) => { let r; h.sitzung.h.vor(d, (x) => { r = x; }); return r; };
  assert.deepEqual([h.sitzung.h.check(wc, 'media'), recht(wc)], [false, false]);
  assert.deepEqual([h.sitzung.h.check(reiter, 'media'), h.sitzung.h.check(null, 'media'), recht(reiter)], [true, true, true], 'wie Electron ohne Zuhörer');
  assert.deepEqual(anfrage({ webContentsId: 1, resourceType: 'xhr', url: 'https://fremd.example.test/' }), {});
  assert.deepEqual(anfrage({ resourceType: 'xhr', url: `${S}/kontakte` }), {}, 'ohne Ansicht (Hintergrund)');
  assert.deepEqual(anfrage({ webContentsId: wc.id, resourceType: 'xhr', url: `${S}/kalender/termine.json` }), {});
  assert.equal(anfrage({ webContentsId: wc.id, resourceType: 'xhr', url: `${S}/kontakte` }).cancel, true);
  assert.equal(anfrage({ webContentsId: wc.id, resourceType: 'subFrame', url: SEITE }).cancel, true);
  const eigener = h.ereignis();
  const fremder = h.ereignis();
  h.sitzung.emit('will-download', eigener, {}, wc);
  h.sitzung.emit('will-download', fremder, {}, reiter);
  assert.deepEqual([eigener.verhindert, fremder.verhindert], [true, false]);

  const koepfe = h.sitzung.h.koepfe;
  h.ansicht.schliessen();
  await takt();
  assert.equal(wc.zu, true);
  assert.deepEqual([h.sitzung.h.check, h.sitzung.h.recht, h.sitzung.h.vor, h.sitzung.h.antwort], [null, null, null, null]);
  assert.equal(h.sitzung.listenerCount('will-download'), 0);
  assert.equal(h.sitzung.h.koepfe, koepfe, 'die Kopfzeilen des Reiters bleiben');
  h.ansicht.schliessen(); // zweimal schadet nicht
});

test('das Modul enthält nichts, was die Sitzung leert', () => {
  const quelle = fs.readFileSync(path.join(__dirname, 'kalender-ansicht.js'), 'utf8');
  assert.doesNotMatch(quelle, /clearStorageData|clearCache|clearAuthCache|setProxy|cookies\.(remove|set)|openExternal/);
});

// ---- Ergänzungen nach der Prüfung ----

const gesperrt = (h, wc, resourceType = 'xhr') => {
  let r;
  h.sitzung.h.vor({ webContentsId: wc.id, resourceType, url: `${S}/kalender/termine.json` }, (x) => { r = x; });
  return r.cancel === true;
};

test('Schließen entlädt die Seite, solange der Filter sie noch kennt, und wartet, bis die leere Seite wirklich da ist', async () => {
  const abgelehnt = () => Promise.reject(Object.assign(new Error('ERR_FAILED'), { errno: -2 }));
  const faelle = [
    ['ein anderer Sprung ist unterwegs: loadURL scheitert vorher', abgelehnt, (h, wc) => wc.emit('did-navigate', {}, 'about:blank', -1)],
    ['loadURL wird mit der alten Seite fertig', async () => {}, (h, wc) => wc.emit('did-navigate', {}, 'about:blank', -1)],
    ['die Seite hängt: Frist', () => new Promise(() => {}), (h) => { assert.equal(h.uhr.wecker.ms, 5000); h.uhr.wecker.fn(); }],
    ['der Renderer stürzt dabei ab', abgelehnt, (h, wc) => wc.emit('render-process-gone', {}, { reason: 'crashed' })],
  ];
  for (const [name, laden, ende] of faelle) {
    const h = aufbau();
    const wc = h.oeffnen();
    await h.antwort(wc);
    wc.mainFrame = { url: SEITE };
    wc.loadURL = (url) => { wc.geladen.push(url); return laden(); };
    h.ansicht.schliessen();
    assert.deepEqual([h.fenster.ansichten.length, h.ansicht.offen()], [0, false], 'sofort vom Schirm');
    assert.deepEqual([wc.geladen.at(-1), wc.zu], [SEITE, false], 'noch im Rückruf wird nichts entladen oder geschlossen');
    await takt();
    wc.emit('did-navigate', {}, `${SEITE}&datum=2026-12-28`, 200); // der Sprung, der noch unterwegs war
    await takt();
    assert.deepEqual([wc.geladen.at(-1), wc.zu], ['about:blank', false], name);
    assert.deepEqual([gesperrt(h, wc, 'ping'), gesperrt(h, wc)], [true, true], `${name}: beim Verlassen kommt nichts durch`);
    ende(h, wc);
    await takt();
    assert.deepEqual([wc.zu, h.sitzung.h.vor, h.uhr.wecker], [true, null, null], name);
    assert.deepEqual(h.staende, ['laedt', 'da']);
  }
});

test('ist der Renderer schon weg oder wirft loadURL sofort, wartet das Schließen nicht', async () => {
  const abgestuerzt = aufbau();
  const wc = abgestuerzt.oeffnen();
  await abgestuerzt.antwort(wc);
  wc.loadURL = (url) => { wc.geladen.push(url); return new Promise(() => {}); };
  wc.emit('render-process-gone', {}, { reason: 'crashed' });
  await takt();
  assert.deepEqual([wc.zu, wc.geladen.at(-1), abgestuerzt.sitzung.h.vor], [true, SEITE, null], 'kein neuer Renderer nur zum Entladen');
  assert.deepEqual(abgestuerzt.staende, ['laedt', 'da', 'nicht-erreichbar']);

  const wirft = aufbau();
  const wc2 = wirft.oeffnen();
  await wirft.antwort(wc2);
  wc2.loadURL = () => { throw new Error('weg'); };
  wirft.ansicht.schliessen();
  await takt();
  assert.deepEqual([wc2.zu, wirft.sitzung.h.vor, wirft.uhr.wecker], [true, null, null]);
});

test('beforeunload hält einen offenen Kalender auf seiner Seite, einen geschlossenen nicht auf', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  await h.antwort(wc);
  const offen = h.ereignis();
  wc.emit('will-prevent-unload', offen);
  h.ansicht.schliessen();
  const zu = h.ereignis();
  wc.emit('will-prevent-unload', zu);
  assert.deepEqual([offen.verhindert, zu.verhindert], [false, true], 'verhindert heißt hier: die Seite darf weg');
});

test('Neuladen: sofort vom Schirm, neu geprüft; fällt die Prüfung durch, wird gemeldet und geschlossen', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  await h.antwort(wc);
  wc.emit('did-navigate', {}, SEITE, 200);
  assert.deepEqual([h.fenster.ansichten.length, h.ansicht.bereit(), h.ansicht.offen()], [0, false, true]);
  assert.deepEqual(h.staende, ['laedt', 'da', 'laedt'], 'der leere Bereich bekommt sein Wort');
  assert.equal(h.uhr.wecker.ms, LADE_FRIST_MS, 'auch das Neuladen hat eine Frist');
  h.ansicht.verbergen(false);
  assert.equal(h.fenster.ansichten.length, 0, 'ungeprüft auch auf Zuruf nicht');
  wc.emit('dom-ready');
  await takt();
  assert.deepEqual([h.fenster.ansichten.length, h.ansicht.bereit()], [1, true]);
  wc.ohneRahmen = false;
  await h.antwort(wc);
  assert.deepEqual(h.staende, ['laedt', 'da', 'laedt', 'da', 'laedt', 'veraltet']);
  await takt();
  assert.deepEqual([h.fenster.ansichten.length, h.ansicht.offen(), wc.zu], [0, false, true]);
});

test('lädt nur einmal gemeldet: eine zweite Navigation vor der Prüfung wiederholt das Wort nicht, eine Absage kommt allein', async () => {
  const h = aufbau();
  const wc = h.oeffnen();
  await h.antwort(wc);
  wc.emit('did-navigate', {}, SEITE, 200);
  wc.emit('did-navigate', {}, SEITE, 200);
  assert.deepEqual(h.staende, ['laedt', 'da', 'laedt']);
  wc.emit('dom-ready');
  await takt();
  wc.emit('did-navigate', {}, SEITE, 500);
  assert.deepEqual(h.staende, ['laedt', 'da', 'laedt', 'da', 'nicht-erreichbar']);
});

test('lassen sich die Kopfzeilen nicht setzen, wird nichts von Sales geladen', async () => {
  const h = aufbau();
  h.ansicht.oeffnen({
    fenster: h.fenster, melden: (w) => h.staende.push(w), sprung() {}, legen() {},
    zugang: { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe() { throw new Error('weg'); } },
  });
  await takt();
  const wc = h.gemacht[0].webContents;
  assert.deepEqual(h.staende, ['laedt', 'nicht-erreichbar']);
  assert.deepEqual(wc.geladen.filter((url) => url !== 'about:blank'), []);
  assert.deepEqual([h.ansicht.offen(), wc.zu, h.fenster.ansichten.length], [false, true, 0]);
});

test('verschwindet eine geschlossene Ansicht erst spät, bleibt sie gesperrt; ihr Ende nimmt der neuen nichts weg', async () => {
  const h = aufbau();
  const alt = h.oeffnen();
  alt.close = () => {};
  h.ansicht.schliessen();
  await takt();
  const abgebrochen = (wc, url = `${S}/kalender/termine.json`) => {
    let r;
    h.sitzung.h.vor({ webContentsId: wc.id, resourceType: 'xhr', url }, (x) => { r = x; });
    return r.cancel === true;
  };
  assert.equal(abgebrochen(alt), true);
  const neu = h.oeffnen();
  await h.antwort(neu);
  assert.deepEqual([abgebrochen(alt), abgebrochen(neu), abgebrochen(neu, `${S}/kontakte`)], [true, false, true]);
  alt.zu = true;
  alt.emit('destroyed');
  assert.deepEqual([abgebrochen(neu), abgebrochen(neu, `${S}/kontakte`), h.sitzung.h.check(neu, 'media')], [false, true, false]);
  assert.equal(h.sitzung.listenerCount('will-download'), 1);
  assert.deepEqual([h.staende.at(-1), h.ansicht.bereit()], ['da', true]);
});
