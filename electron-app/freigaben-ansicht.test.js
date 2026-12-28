/** Das Freigabe-Blatt: seine Regeln und die Ansicht damit, auch neben dem Kalender in derselben Sitzung. Alles ist erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const vm = require('node:vm');

const { FREIGABEN_ARG, FREIGABE_REGELN, freigabeAnsicht, freigabenAn } = require('./freigaben');
const { KalenderAnsicht } = require('./kalender-ansicht');

const S = 'https://sales.example.test';
const takt = () => new Promise((r) => setImmediate(r));
const ereignis = () => ({ verhindert: false, preventDefault() { this.verhindert = true; } });

/** Eine Sitzung und ein Fenster für mehrere Ansichten; `bauen(BrowserView)` macht jede davon. */
function aufbau(...bauen) {
  const sitzung = new EventEmitter();
  const h = {};
  sitzung.setPermissionCheckHandler = (fn) => { h.check = fn; };
  sitzung.setPermissionRequestHandler = (fn) => { h.recht = fn; };
  const zuhoerer = (name) => (...a) => { h[name] = a.at(-1); };
  sitzung.webRequest = { onBeforeRequest: zuhoerer('vor'), onResponseStarted: zuhoerer('antwort'), onBeforeSendHeaders: zuhoerer('koepfe') };
  const gemacht = [];
  class BrowserView {
    constructor() {
      const wc = new EventEmitter();
      Object.assign(wc, {
        id: gemacht.length + 10, session: sitzung, geladen: [], zu: false, ohneRahmen: true, ua: 'Browser/1.0',
        loadURL: async (url) => { wc.geladen.push([url, wc.ua]); }, executeJavaScript: async () => wc.ohneRahmen,
        getUserAgent: () => wc.ua, setUserAgent: (ua) => { wc.ua = ua; }, setWindowOpenHandler: (fn) => { wc.fenster = fn; },
        isDestroyed: () => wc.zu, close: () => { wc.zu = true; },
      });
      this.webContents = wc;
      gemacht.push(this);
    }
    setBounds() {}
    setBackgroundColor() {}
  }
  const fenster = {
    ansichten: [], addBrowserView(v) { this.ansichten.push(v); }, removeBrowserView(v) { this.ansichten = this.ansichten.filter((x) => x !== v); },
    isDestroyed: () => false,
  };
  const uhr = { setTimeout: () => 1, clearTimeout() {} };
  const log = [];
  const logger = { warn: (t) => log.push(t) };
  const koepfe = () => {};
  const zugang = { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe: (s) => s.webRequest.onBeforeSendHeaders({}, koepfe) };
  const alle = bauen.map((neu) => {
    const ansicht = neu({ BrowserView, logger, uhr });
    const a = { ansicht, staende: [], spruenge: [], hinaus: [], wc: null };
    a.oeffnen = (ziel) => {
      ansicht.oeffnen({ fenster, zugang, ziel, melden: (w) => a.staende.push(w), sprung: (u, hinaus) => { a.spruenge.push(u); if (hinaus) a.hinaus.push(u); }, legen: () => ansicht.verbergen(false) });
      a.view = gemacht.at(-1);
      a.wc = a.view.webContents;
      return a.wc;
    };
    a.antwort = async (url, code = 200, kopf = {}) => {
      h.antwort?.({ webContentsId: a.wc.id, resourceType: 'mainFrame', statusCode: code, url, responseHeaders: kopf });
      a.wc.emit('did-navigate', {}, url, code);
      a.wc.emit('dom-ready');
      await takt();
    };
    a.darf = (url, resourceType = 'mainFrame', method = 'GET') => {
      let r;
      h.vor({ webContentsId: a.wc.id, resourceType, url, method }, (x) => { r = x; });
      return r.cancel !== true;
    };
    a.klick = (url) => { const e = ereignis(); a.wc.emit('will-navigate', e, url); return !e.verhindert; };
    a.umleitung = (url, haupt = true) => { const e = ereignis(); a.wc.emit('will-redirect', e, url, false, haupt); return !e.verhindert; };
    return a;
  });
  return { h, sitzung, fenster, log, alle, koepfe };
}

const PROBE = {
  adresse: (url, ziel) => new URL(ziel, url).href,
  seiteErlaubt: (url) => new URL(url).pathname.startsWith('/probe'),
  teilErlaubt: (url, _origins, methode) => url.startsWith(`${S}/`) && methode === 'GET',
  mitRahmen: () => null,
  unterrahmen: true,
  standAusAntwort: ({ code }) => (code < 500 ? null : 'nicht-erreichbar'),
  userAgent: 'Probe-Zusatz',
};

test('jede Ansicht der Sitzung folgt ihren eigenen Regeln; der Zusatz im User-Agent steht vor dem ersten Laden und nur bei ihr', async () => {
  const { h, sitzung, fenster, alle: [kalender, probe], koepfe } = aufbau((o) => new KalenderAnsicht(o), (o) => new KalenderAnsicht({ ...o, regeln: PROBE, name: 'Probe' }));
  kalender.oeffnen();
  probe.oeffnen('/probe?x=1#a');
  assert.deepEqual(kalender.wc.geladen, [[`${S}/kalender?rahmen=ohne`, 'Browser/1.0']]);
  assert.deepEqual(probe.wc.geladen, [[`${S}/probe?x=1#a`, 'Browser/1.0 Probe-Zusatz']]);

  assert.deepEqual([probe.darf(`${S}/probe`), probe.darf(`${S}/kalender?rahmen=ohne`, 'subFrame'), probe.darf(`${S}/bild`, 'image')], [true, true, true]);
  assert.deepEqual([probe.darf(`${S}/bild`, 'xhr', 'POST'), probe.darf(`${S}/bild`, 'subFrame', 'POST'), probe.darf('https://fremd.example.test/', 'subFrame')], [false, false, false]);
  assert.deepEqual([probe.umleitung(`${S}/bild`, false), probe.umleitung('https://fremd.example.test/', false)], [true, false]);
  assert.deepEqual([kalender.darf(`${S}/probe/bild`, 'image'), kalender.darf(`${S}/kalender?rahmen=ohne`, 'subFrame'), kalender.umleitung(`${S}/kalender/x`, false)], [false, false, false]);
  assert.equal(kalender.darf(`${S}/kalender/termine`, 'xhr', 'POST'), true, 'der Kalender schreibt weiter wie bisher');

  await kalender.antwort(`${S}/kalender?rahmen=ohne`);
  await probe.antwort(`${S}/probe`, 422);
  assert.deepEqual([kalender.staende, probe.staende], [['laedt', 'da'], ['laedt', 'da']]);
  assert.deepEqual(fenster.ansichten, [kalender.view, probe.view]);

  kalender.ansicht.schliessen();
  await takt();
  assert.deepEqual([typeof h.vor, probe.darf(`${S}/kontakte`, 'image', 'POST'), sitzung.listenerCount('will-download')], ['function', false, 1], 'die Sperren der anderen bleiben');
  probe.ansicht.schliessen();
  await takt();
  assert.deepEqual([h.vor, h.check, sitzung.listenerCount('will-download'), h.koepfe], [null, null, 0, koepfe]);
});

// ---- Die Regeln des Freigabe-Blatts ----

const BLATT = `${S}/freigaben?tab=nachrichten&art=whatsapp&auf=entwurf-1#entwurf-1`;

test('Schalter: nur mit eigener Einstellung und denselben Voraussetzungen wie der Kalender', () => {
  const env = { ROWBOAT_FREIGABEN: ' An ', SALES_ANMELDUNG: 'an', SALES_UI_URL: `${S}/` };
  assert.equal(FREIGABEN_ARG, '--vibemind-freigaben');
  assert.equal(freigabenAn(env, { anmeldung: true }), true);
  assert.equal(freigabenAn(env, { anmeldung: false }), false);
  for (const name of Object.keys(env)) assert.equal(freigabenAn({ ...env, [name]: '' }, { anmeldung: true }), false, name);
  assert.equal(freigabenAn({ ...env, ROWBOAT_FREIGABEN: '', ROWBOAT_KALENDER: 'an' }, { anmeldung: true }), false);
});

test('Hauptrahmen: die Freigaben, genau die Wege ihrer Knöpfe und sonst nichts', () => {
  const erlaubt = (u) => FREIGABE_REGELN.seiteErlaubt(u, [S]);
  for (const pfad of ['/freigaben', '/freigaben?tab=marketing&art=newsletter#pult-3', '/freigaben/verlauf/whatsapp', '/freigaben/bewerbung/a%40b/freigeben',
    '/freigaben/newsletter/7/versand', '/freigaben/agent-schritt', '/posteingang/aufraeumen',
    ...['freigeben', 'freigeben-auswahl', 'ablehnen', 'bearbeiten', 'erneut-freigeben', 'verwerfen', 'verwerfen-bestaetigen',
      'eingang-label', 'eingang-kurs', 'eingang-verwerfen'].map((a) => `/aktion/${a}`)]) {
    assert.equal(erlaubt(S + pfad), true, pfad);
  }
  for (const pfad of ['/', '/login', '/freigabenx', '/freigaben/offen.json', '/freigaben/offen.jso%6e', '/freigaben/offen.json?x=1', '/freigaben/bewerbung/7/anschreiben.pdf?fassung=2',
    '/freigaben/bewerbung/7/portal/bewerbung.PDF', '/freigaben/bewerbung/7/anschreiben.pd%66', '/freigaben/a%2fb', '/freigaben/%2e%2e/kontakte', '/freigaben/../kontakte', '/freigaben/a%5cb',
    '/freigaben/a%252fb', '/freigaben/a%00', '/freigaben/a%ff', '/aktion', '/aktion/', '/aktion/freigeben/', '/aktion/freigeben/x', '/aktion/senden', '/aktion/FREIGEBEN', '/aktion/eingang',
    '/posteingang', '/posteingang/aufraeumen/x', '/kontakte/1', '/kalender?rahmen=ohne']) {
    assert.equal(erlaubt(S + pfad), false, pfad);
  }
  for (const u of ['https://fremd.example.test/freigaben', 'http://sales.example.test/freigaben', 'https://a:b@sales.example.test/freigaben', 'javascript:alert(1)', 'data:text/html,x', '', undefined]) {
    assert.equal(erlaubt(u), false, String(u));
  }
});

test('die Sperre der Stufe 2 lässt sich im Blatt nicht umschalten: das ist keine Freigabe', async () => {
  const { f } = blatt();
  await f.antwort(BLATT);
  assert.equal(FREIGABE_REGELN.seiteErlaubt(`${S}/aktion/eingang-stufe2`, [S]), false);
  assert.equal(f.klick(`${S}/aktion/eingang-stufe2`), false);
  assert.equal(f.darf(`${S}/aktion/eingang-stufe2`, 'mainFrame', 'POST'), false);
});

test('Bestandteile und Unterrahmen: nur Sales und data:, nur lesen', () => {
  const erlaubt = (u, methode) => FREIGABE_REGELN.teilErlaubt(u, [S], methode);
  assert.equal(FREIGABE_REGELN.unterrahmen, true);
  for (const u of [`${S}/entwurf/1/html`, `${S}/marketing/entwurf/2/vorschau?fassung=1&format=mail`, `${S}/freigaben/bewerbung/7/portal/bild.png`, 'data:image/png;base64,AA']) {
    assert.deepEqual(['GET', 'HEAD', 'POST', 'PUT', undefined].map((m) => erlaubt(u, m)), [true, true, false, false, false], u);
  }
  for (const u of ['https://fremd.example.test/bild.png', 'https://a:b@sales.example.test/x', `${S}/a%2fb`, `${S}/%2e%2e%2fx`, 'wss://sales.example.test/x', 'file:///C:/x', undefined]) {
    assert.equal(erlaubt(u, 'GET'), false, String(u));
  }
});

test('Antworten: eine Absage mit Text bleibt lesbar, Anmeldung und Ausfall sind ein Wort', () => {
  const faelle = [
    [200, '', null], [400, '', null], [403, '', null], [404, '', null], [409, '', null], [422, 'neu', null], [401, '', 'anmelden'],
    [403, 'andere-marke', 'andere-marke'], [403, 'gesperrt', 'kein-zugang'], [401, 'nicht-angemeldet', 'anmelden'], [503, 'nicht-pruefbar', 'nicht-erreichbar'],
    [500, '', 'nicht-erreichbar'], [502, '', 'nicht-erreichbar'], [304, '', 'nicht-erreichbar'],
  ];
  for (const [code, grund, soll] of faelle) assert.equal(FREIGABE_REGELN.standAusAntwort({ code, grund }), soll, `${code} ${grund}`);
  const eigene = [[500, '', null], [504, '', null], [401, '', 'anmelden'], [503, 'nicht-pruefbar', 'nicht-erreichbar'], [304, '', 'nicht-erreichbar'], [200, '', null]];
  for (const [code, grund, soll] of eigene) assert.equal(FREIGABE_REGELN.standAusAntwort({ code, grund, eigeneSeite: true }), soll, `eigene Seite: ${code} ${grund}`);
});

const blatt = () => {
  const a = aufbau((o) => freigabeAnsicht(o));
  const [f] = a.alle;
  f.oeffnen('/freigaben?tab=nachrichten&art=whatsapp&auf=entwurf-1#entwurf-1');
  return { ...a, f };
};

test('öffnet das Ziel mit dem Zusatz im User-Agent; zeigt nur eine Seite ohne Rahmen', async () => {
  const { f, fenster } = blatt();
  assert.deepEqual(f.wc.geladen, [[BLATT, 'Browser/1.0 VibeMind-Ohne-Rahmen']]);
  await f.antwort(BLATT);
  assert.deepEqual([f.staende, fenster.ansichten], [['laedt', 'da'], [f.view]]);

  const alt = blatt();
  alt.f.wc.ohneRahmen = false;
  await alt.f.antwort(BLATT);
  assert.deepEqual([alt.f.staende, alt.fenster.ansichten, alt.log], [['laedt', 'veraltet'], [], ['[FreigabeAnsicht] veraltet']]);
});

test('eine abgelehnte Entscheidung bleibt im Blatt stehen, der Weg zurück in die Liste auch', async () => {
  const { f, fenster } = blatt();
  await f.antwort(BLATT);
  assert.deepEqual([f.klick(`${S}/aktion/freigeben`), f.darf(`${S}/aktion/freigeben`, 'mainFrame', 'POST')], [true, true]);
  await f.antwort(`${S}/aktion/freigeben`, 409);
  assert.deepEqual([f.staende, fenster.ansichten.length, f.ansicht.bereit()], [['laedt', 'da', 'laedt', 'da'], 1, true]);
  assert.equal(f.umleitung(`${S}/freigaben?tab=nachrichten`), true);
  assert.equal(f.umleitung(`${S}/login`), false);
  assert.equal(f.staende.at(-1), 'anmelden');
});

test('jeder andere Klick geht an die App, auch Fenster und PDFs; keiner schließt das Blatt', async () => {
  const { f } = blatt();
  await f.antwort(BLATT);
  const andere = [`${S}/kontakte/7`, `${S}/freigaben/bewerbung/7/anschreiben.pdf`, `${S}/freigaben/offen.json`, `${S}/aktion/senden`, 'https://fremd.example.test/'];
  for (const url of andere) assert.equal(f.klick(url), false, url);
  assert.deepEqual(f.wc.fenster({ url: `${S}/freigaben` }), { action: 'deny' });
  assert.deepEqual(f.spruenge, [...andere, `${S}/freigaben`]);
  assert.deepEqual([f.wc.geladen.length, f.ansicht.bereit()], [1, true]);
});

test('nach außen darf nur ein Link in ein neues Fenster, https und nicht zu Sales; beim Kalender keiner', async () => {
  const { f } = blatt();
  await f.antwort(BLATT);
  const fremd = 'https://fremd.example.test/pull/7?x=1#a';
  assert.deepEqual(f.wc.fenster({ url: fremd }), { action: 'deny' });
  assert.deepEqual(f.hinaus, [fremd]);
  for (const url of ['http://fremd.example.test/', 'https://a:b@fremd.example.test/', 'mailto:ada@example.test', 'javascript:alert(1)', 'file:///C:/x', 'nichts', `${S}/kontakte/7`, `${S}/freigaben`]) f.wc.fenster({ url });
  f.wc.fenster({ url: fremd, postBody: { data: [] } });
  assert.equal(f.klick(fremd), false, 'ein Sprung im selben Fenster kann auch von der Seite kommen');
  assert.equal(f.umleitung(fremd, false), false);
  assert.equal(f.umleitung(fremd), false);
  f.wc.fenster({ url: fremd });
  assert.deepEqual(f.hinaus, [fremd], 'keine Umleitung, und eine geschlossene Ansicht öffnet nichts mehr');

  const { alle: [kalender] } = aufbau((o) => new KalenderAnsicht(o));
  kalender.oeffnen();
  kalender.wc.fenster({ url: fremd });
  assert.deepEqual([kalender.spruenge, kalender.hinaus], [[fremd], []]);
});

test('ein Ausfall mit eigener Seite von Sales bleibt lesbar, eine fremde Fehlerseite schließt das Blatt; der Kalender kennt den Kopf nicht', async () => {
  const eigen = { 'X-VibeMind-Seite': ['ohne-rahmen'] };
  const { f } = blatt();
  await f.antwort(BLATT, 200, eigen);
  await f.antwort(`${S}/aktion/freigeben`, 504, eigen);
  assert.deepEqual([f.staende, f.ansicht.bereit()], [['laedt', 'da', 'laedt', 'da'], true]);
  await f.antwort(`${S}/aktion/freigeben`, 502);
  assert.deepEqual([f.staende.at(-1), f.ansicht.offen()], ['nicht-erreichbar', false], 'der Kopf der Antwort davor zählt nicht');

  for (const kopf of [{ 'x-vibemind-seite': 'anders' }, { 'x-vibemind-seite': 'ohne-rahmen', 'x-vibemind-grund': 'nicht-pruefbar' }]) {
    const b = blatt();
    await b.f.antwort(BLATT, 503, kopf);
    assert.equal(b.f.staende.at(-1), 'nicht-erreichbar', JSON.stringify(kopf));
  }
  const { alle: [kalender] } = aufbau((o) => new KalenderAnsicht(o));
  kalender.oeffnen();
  await kalender.antwort(`${S}/kalender?rahmen=ohne`, 504, eigen);
  assert.equal(kalender.staende.at(-1), 'nicht-erreichbar');
});

test('zur Karte: einmal je Seite, erst wenn sie am Fenster hängt; der Reiterwechsel und der Kalender lösen nichts aus', async () => {
  const { fenster, alle: [f, kalender] } = aufbau((o) => freigabeAnsicht(o), (o) => new KalenderAnsicht(o));
  const mitschreiben = (a) => {
    const rufe = [];
    a.wc.executeJavaScript = async (text) => { rufe.push([text, fenster.ansichten.includes(a.view)]); return a.wc.ohneRahmen; };
    return rufe;
  };
  f.oeffnen('/freigaben?auf=k#k');
  const rufe = mitschreiben(f);
  const spruenge = () => rufe.filter(([text]) => text === FREIGABE_REGELN.nachAnhaengen);
  await f.antwort(BLATT);
  assert.deepEqual(spruenge().map(([, haengt]) => haengt), [true]);
  f.ansicht.verbergen(true);
  f.ansicht.verbergen(false);
  assert.equal(spruenge().length, 1, 'beim Reiterwechsel bleibt der Scrollstand, wie er war');
  await f.antwort(`${S}/freigaben?gemacht=1#eingang`);
  assert.equal(spruenge().length, 2, 'eine neue Seite, auch nach einer 303, springt wieder');

  f.wc.executeJavaScript = async (text) => { if (text === FREIGABE_REGELN.nachAnhaengen) throw new Error('Seite weg'); return true; };
  await f.antwort(BLATT);
  assert.equal(f.staende.at(-1), 'da', 'misslingt der Sprung, bleibt das Blatt');

  kalender.oeffnen();
  const rufeKalender = mitschreiben(kalender);
  await kalender.antwort(`${S}/kalender?rahmen=ohne`);
  assert.equal(rufeKalender.length, 1, 'nur die Frage nach dem Rahmen');
});

test('zur Karte, in der Seite: nur eine frisch geöffnete, noch nicht gerollte Seite, und erst mit echter Größe', () => {
  const lauf = ({ oben = 3000, hoehe = 400, scrollY = 0, innerHeight = 600, art = 'navigate', ziel = true } = {}) => {
    const e = { gerollt: 0, warten: [] };
    const seite = {
      scrollY, innerHeight,
      performance: { getEntriesByType: () => [{ type: art }] },
      addEventListener: (name, fn, o) => e.warten.push([name, fn, o]),
      document: { querySelector: (q) => (q === ':target' && ziel ? { getBoundingClientRect: () => ({ top: oben, bottom: oben + hoehe }), scrollIntoView: () => { e.gerollt += 1; } } : null) },
    };
    vm.runInNewContext(FREIGABE_REGELN.nachAnhaengen, seite);
    return { e, seite };
  };
  const gerollt = (o) => lauf(o).e.gerollt;
  assert.equal(gerollt(), 1);
  assert.equal(gerollt({ oben: 500 }), 1, 'nur halb im Bild');
  assert.equal(gerollt({ oben: 100 }), 0, 'schon ganz im Bild');
  assert.equal(gerollt({ scrollY: 40 }), 0, 'schon gerollt, vom Browser oder von der Person');
  assert.equal(gerollt({ ziel: false }), 0);
  for (const art of ['reload', 'back_forward']) assert.equal(gerollt({ art }), 0, `${art}: der Browser stellt den alten Stand her`);

  const { e, seite } = lauf({ innerHeight: 0 });
  assert.deepEqual([e.gerollt, e.warten.length, e.warten[0][0], e.warten[0][2].once], [0, 1, 'resize', true], 'ohne Größe erst warten');
  seite.innerHeight = 600;
  e.warten[0][1]();
  assert.equal(e.gerollt, 1);
});
