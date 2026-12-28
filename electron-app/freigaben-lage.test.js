/** Freigaben in Rowboat: Kanäle, Blatt und Reiterwechsel über RowboatManager. Alle Adressen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const RowboatManager = require('./rowboat-manager');
const { FreigabenListe, freigabeAnsicht, leereListe } = require('./freigaben');

const S = 'https://sales.example.test';
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const ZUGANG = { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe() {} };
const eintrag = (kennung) => ({ kennung, art: 'WhatsApp', titel: 'Ada Beispiel', seit: null, gescheitert: false, ziel: `/freigaben?auf=${kennung}#${kennung}` });

function aufbau({ mitFreigaben = true, mitKalender = true, info = {}, konzeptAnsicht = null } = {}) {
  const gesendet = [];
  const views = [];
  const kern = [];
  class BrowserView {
    constructor(optionen) {
      this.optionen = optionen;
      this.handler = new Map();
      this.hoerer = {};
      const haupt = {};
      this.webContents = {
        on: (n, fn) => { (this.hoerer[n] ||= []).push(fn); }, setWindowOpenHandler() {}, insertCSS() {}, isDestroyed: () => false, close() {},
        send: (kanal, p) => gesendet.push([kanal, p]), loadURL: async () => {}, loadFile: async () => {}, executeJavaScript: async () => {}, mainFrame: haupt,
        ipc: { handle: (k, fn) => this.handler.set(k, fn), removeHandler: (k) => this.handler.delete(k) },
      };
      this.ruf = async (kanal, args, senderFrame = haupt) => this.handler.get(kanal)({ senderFrame }, args);
      views.push(this);
    }
    setBounds() {}
  }
  const folge = [];
  const mainWindow = {
    on() {}, addBrowserView() {}, removeBrowserView() {}, setBrowserView(v) { folge.push(v ? 'setzen' : 'abnehmen'); },
    isDestroyed: () => false, getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: { send() {} },
  };
  const client = new EventEmitter();
  Object.assign(client, {
    connected: true, info: { port: 1, token: 't', pid: 1, preloadPath: 'C:/rb/preload.js', ...info },
    invokeChannels: ['freigaben:aktion', 'freigaben:lage', 'freigaben:liste', 'kalender:lage', 'todo:list'], showApp: () => true,
    invoke: async (kanal) => { kern.push(kanal); return null; },
  });
  /** Ansicht als Attrappe: merkt sich Auftrag, Lage und was der Reihe nach geschah. */
  const attrappe = (name) => ({
    auftrag: null, geoeffnet: 0, bounds: null, haengt: false, istBereit: false,
    oeffnen(a) { this.auftrag = a; this.geoeffnet += 1; this.istBereit = false; folge.push(`${name} auf`); a.melden('laedt'); },
    fertig() { this.istBereit = true; this.auftrag.melden('da'); this.auftrag.legen(); },
    offen() { return this.auftrag !== null; }, bereit() { return this.istBereit; },
    setBounds(b) { this.bounds = b; },
    verbergen(ja) { const an = !ja && this.istBereit; if (an !== this.haengt) folge.push(`${name} ${an ? 'an' : 'ab'}`); this.haengt = an; },
    schliessen() { if (this.auftrag) folge.push(`${name} zu`); this.auftrag = null; this.istBereit = false; this.haengt = false; },
  });
  const f = attrappe('Blatt');
  const k = attrappe('Kalender');
  const lage = { zugang: ZUGANG, reiter: 0, antwort: null };
  const daten = (...kennungen) => ({ ...ZUGANG, code: 200, koepfe: {}, daten: { eintraege: kennungen.map(eintrag), gesamt: kennungen.length, unvollstaendig: false } });
  lage.antwort = daten('entwurf-1', 'mails');
  const r = new RowboatManager(mainWindow, {
    BrowserView, shell: { openExternal: async () => { throw new Error('nie in den Browser'); } }, dialog: {}, client, konzeptAnsicht, overlayDeps: { logger: { warn() {}, info() {} } },
    ...(mitKalender ? { kalender: { ansicht: k, zugang: () => ZUGANG, reiter: async () => true } } : {}),
    ...(mitFreigaben ? {
      freigaben: {
        ansicht: f, zugang: () => lage.zugang, reiter: async () => { lage.reiter += 1; return true; },
        liste: new FreigabenListe({ lesen: async () => lage.antwort, logger: { warn() {} } }),
      },
    } : {}),
  });
  r.show();
  const ruf = (kanal, args, frame) => views.at(-1).ruf(kanal, args, frame);
  const zeigen = (kennung = 'entwurf-1', o = {}) => ruf('freigaben:lage', { kennung, lage: 'sichtbar', flaeche: FLAECHE, ...o });
  const staende = () => gesendet.filter(([n]) => n === 'freigaben:stand').map(([, p]) => p.stand);
  const fehler = (wort) => { const { melden } = f.auftrag; f.schliessen(); melden(wort); };
  return { r, client, kern, f, k, lage, views, folge, daten, ruf, zeigen, staende, fehler };
}

test('Liste: ohne Ziel an Rowboat, nie an den Kern und nur aus dem Hauptrahmen', async () => {
  const h = aufbau();
  const { ziel: _z, ...gezeigt } = eintrag('entwurf-1');
  const antwort = await h.ruf('freigaben:liste', null);
  assert.deepEqual([antwort.stand, antwort.eintraege[0], antwort.gesamt, antwort.unvollstaendig], ['da', gezeigt, 2, false]);
  assert.doesNotMatch(JSON.stringify(antwort), /ziel|\/freigaben|example/);
  await h.ruf('freigaben:lage', { kennung: 'mails', lage: 'weg' });
  await h.ruf('freigaben:aktion', { aktion: 'erneut' });
  for (const kanal of ['freigaben:liste', 'freigaben:lage', 'freigaben:aktion']) await assert.rejects(h.ruf(kanal, null, { name: 'Unterrahmen' }), /Oberflaeche/, kanal);
  assert.deepEqual(h.kern, []);
  await h.ruf('todo:list', null);
  assert.deepEqual(h.kern, ['todo:list']);
});

test('Klick: öffnet das gemerkte Ziel genau auf dem Bereich; Unbekanntes und Unbrauchbares öffnet nichts', async () => {
  const h = aufbau();
  assert.deepEqual(await h.zeigen(), { ok: false }, 'vor der ersten Liste ist keine Kennung bekannt');
  await h.ruf('freigaben:liste', null);
  for (const args of [null, {}, { lage: 'weg' }, { kennung: 'entwurf-9', lage: 'sichtbar', flaeche: FLAECHE }, { kennung: '/freigaben', lage: 'sichtbar', flaeche: FLAECHE },
    { kennung: ['entwurf-1'], lage: 'sichtbar', flaeche: FLAECHE }, { kennung: 'entwurf-1', lage: 'sichtbar' }, { kennung: 'entwurf-1', lage: 'gross' }]) {
    assert.deepEqual(await h.ruf('freigaben:lage', args), { ok: false }, JSON.stringify(args));
  }
  assert.deepEqual([h.f.geoeffnet, h.staende()], [0, []]);
  assert.deepEqual(await h.zeigen(), { ok: true });
  assert.deepEqual([h.f.auftrag.zugang.url, h.f.auftrag.ziel, h.f.bounds], [`${S}/`, '/freigaben?auf=entwurf-1#entwurf-1', { x: 272, y: 155, width: 900, height: 600 }]);
  h.f.fertig();
  await h.zeigen('entwurf-1', { flaeche: { ...FLAECHE, width: 700 } });
  await h.ruf('freigaben:lage', { kennung: 'entwurf-1', lage: 'verdeckt' });
  assert.deepEqual([h.f.geoeffnet, h.f.bounds.width, h.f.haengt, h.staende()], [1, 700, false, ['laedt', 'da']]);
  assert.deepEqual(await h.ruf('freigaben:lage', { kennung: 'entwurf-1', lage: 'weg' }), { ok: true });
  assert.equal(h.f.offen(), false);
});

test('andere Kennung: neu öffnen; eine unbekannte schließt das alte Blatt, ein spätes „weg“ des alten nicht das neue', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen('entwurf-1');
  await h.zeigen('mails');
  assert.deepEqual([h.f.geoeffnet, h.f.auftrag.ziel], [2, '/freigaben?auf=mails#mails']);
  assert.deepEqual(await h.ruf('freigaben:lage', { kennung: 'entwurf-1', lage: 'weg' }), { ok: false });
  assert.equal(h.f.offen(), true);
  assert.deepEqual(await h.zeigen('gibt-es-nicht'), { ok: false });
  assert.equal(h.f.offen(), false);
});

test('das offene Blatt hängt nicht an der Liste: ist sie neu oder weg, bleibt es und öffnet auch erneut', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.lage.antwort = h.daten('mails');
  await h.ruf('freigaben:liste', null);
  assert.deepEqual(await h.zeigen(), { ok: true });
  h.fehler('nicht-erreichbar');
  assert.deepEqual(await h.zeigen(), { ok: true });
  assert.equal(h.f.geoeffnet, 1, 'ein Fehler bleibt stehen');
  assert.deepEqual(await h.ruf('freigaben:aktion', { aktion: 'erneut' }), { ok: true });
  assert.deepEqual([h.f.geoeffnet, h.f.auftrag.ziel], [2, '/freigaben?auf=entwurf-1#entwurf-1']);
});

test('„In Sales öffnen“ holt den Reiter; andere Wörter bewirken nichts; ein Sprung nimmt nur den Sales-Reiter', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  assert.deepEqual(await h.ruf('freigaben:aktion', { aktion: 'in-sales' }), { ok: true });
  for (const args of [null, {}, { aktion: 'freigeben' }, { aktion: `${S}/freigaben` }]) assert.deepEqual(await h.ruf('freigaben:aktion', args), { ok: false });
  assert.equal(h.lage.reiter, 1);
  await h.zeigen();
  const auf = [];
  h.r.freigaben.link = { finden: (url) => ({ id: new URL(url).hostname.split('.')[0], pfad: '/x' }), oeffnen: (id, pfad) => { auf.push([id, pfad]); return true; } };
  h.f.auftrag.sprung('https://marketing.example.test/x');
  h.f.auftrag.sprung(`${S}/kontakte/7`);
  assert.deepEqual(auf, [['sales', '/x']]);
});

test('ein Link nach außen geht in den Browser, wenn die Ansicht es erlaubt und kein Reiter ihn nimmt; beim Kalender nie', async (t) => {
  const h = aufbau();
  const log = [];
  const schreiben = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, 'write', (z, ...a) => (String(z).includes('[RowboatManager]') ? Boolean(log.push(String(z))) : schreiben(z, ...a)));
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.r.kalenderLage('sichtbar', FLAECHE);
  const fremd = 'https://fremd.example.test/pull/7';
  const offen = [];
  h.f.auftrag.sprung(fremd, true);
  h.r.freigaben.aussen = async (url) => { offen.push(url); return true; };
  h.f.auftrag.sprung(fremd);
  h.k.auftrag.sprung(fremd, true);
  assert.deepEqual(offen, []);
  h.f.auftrag.sprung(fremd, true);
  assert.deepEqual(offen, [fremd]);
  h.r.freigaben.link = { finden: () => ({ id: 'sales', pfad: '/x' }), oeffnen: () => true };
  h.f.auftrag.sprung(fremd, true);
  assert.deepEqual(offen, [fremd], 'ein Reiter geht vor');
  h.r.freigaben.link = null;
  for (const aussen of [async () => false, async () => { throw new Error(fremd); }, () => { throw new Error(fremd); }]) {
    h.r.freigaben.aussen = aussen;
    h.f.auftrag.sprung(fremd, true);
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(log.filter((z) => z.includes('Sprung aus den Freigaben verworfen')).length, 5);
  assert.doesNotMatch(log.join(), /example/);
});

test('Markenwechsel: Blatt zu, Liste leer, nichts von der alten Marke kommt wieder', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.f.fertig();
  h.r.freigabenNeuPruefen({ marke: true });
  assert.deepEqual([h.f.offen(), h.staende()], [false, ['laedt', 'da', 'laedt', 'andere-marke']], 'erst leeren lassen, dann das Wort zum Blatt');
  assert.deepEqual(await h.zeigen(), { ok: true }, 'das Wort im Blatt bleibt stehen');
  await h.ruf('freigaben:aktion', { aktion: 'erneut' });
  h.r.hide();
  h.r.show();
  assert.deepEqual([h.f.geoeffnet, h.staende().at(-1)], [1, 'andere-marke']);
  h.lage.antwort = h.daten('neu', 'entwurf-1');
  assert.deepEqual((await h.ruf('freigaben:liste', null)).eintraege.map((e) => e.kennung), ['neu', 'entwurf-1']);
  assert.deepEqual([await h.zeigen(), h.f.geoeffnet], [{ ok: true }, 1], 'das alte Blatt zeigt nie die gleiche Kennung der neuen Marke');
  assert.deepEqual(await h.zeigen('mails'), { ok: false }, 'die alte Liste ist vergessen');
  assert.deepEqual(await h.zeigen('neu'), { ok: true });
  assert.equal(h.f.geoeffnet, 2);
  await h.ruf('freigaben:lage', { kennung: 'neu', lage: 'weg' });
  assert.deepEqual([await h.zeigen(), h.f.geoeffnet], [{ ok: true }, 3], 'aus der neuen Liste geklickt, öffnet sie');
});

test('Zugang verloren: Blatt zu und Liste leer; sonst läuft beides weiter', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.r.freigabenNeuPruefen();
  assert.deepEqual([h.f.offen(), h.staende()], [true, ['laedt']], 'nichts geändert, nichts gemeldet');
  h.lage.zugang = { stand: 'kein-zugang' };
  h.r.freigabenNeuPruefen();
  assert.deepEqual([h.f.offen(), h.staende().slice(1)], [false, ['laedt', 'kein-zugang']]);
  h.r.freigabenNeuPruefen();
  assert.deepEqual(h.staende().slice(-2), ['laedt', 'kein-zugang'], 'auch nach einem Fehler bleibt es nicht bei „lädt“');
  h.lage.zugang = ZUGANG;
  assert.deepEqual(await h.zeigen('mails'), { ok: false });
});

test('kommt der Zugang zurück, heißt es wieder „lädt“: einmal, und ein noch gewolltes Blatt öffnet neu', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  h.lage.zugang = { stand: 'andere-marke' };
  h.r.freigabenNeuPruefen();
  h.lage.zugang = ZUGANG;
  h.r.freigabenNeuPruefen();
  assert.deepEqual([h.staende(), h.f.geoeffnet], [['laedt', 'laedt'], 0], 'ohne Blatt nur für die Liste');
  h.r.freigabenNeuPruefen();
  assert.equal(h.staende().length, 2, 'danach ist nichts mehr nachzuholen');

  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.lage.zugang = { stand: 'andere-marke' };
  h.r.freigabenNeuPruefen();
  assert.deepEqual([h.f.offen(), h.staende().at(-1)], [false, 'andere-marke']);
  h.lage.zugang = ZUGANG;
  h.r.freigabenNeuPruefen();
  assert.deepEqual([h.f.offen(), h.f.geoeffnet, h.staende().at(-1)], [true, 2, 'laedt'], 'dieselbe Marke, dasselbe Blatt');

  h.lage.zugang = { stand: 'andere-marke' };
  h.r.freigabenNeuPruefen();
  h.lage.zugang = ZUGANG;
  h.r.freigabenNeuPruefen({ marke: true });
  assert.deepEqual([h.f.offen(), h.staende().at(-1)], [false, 'andere-marke'], 'mit einer anderen Marke bleibt es zu');
});

test('ohne offenes Blatt: Marke oder Zugang geändert heißt für Rowboat „lädt“, damit es die alte Liste leert und neu holt', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  h.r.freigabenNeuPruefen({ marke: true });
  assert.deepEqual([h.staende(), h.f.geoeffnet], [['laedt'], 0]);
  h.r.freigabenNeuPruefen();
  assert.deepEqual(h.staende(), ['laedt']);
  h.lage.zugang = { stand: 'andere-marke' };
  h.r.hide();
  h.r.freigabenNeuPruefen();
  assert.deepEqual(h.staende(), ['laedt', 'laedt'], 'auch wenn der Reiter gerade nicht vorn ist');
});

test('Markenwechsel, während Blatt und Liste laden: beides von der alten Marke kommt nicht mehr an', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  const { melden } = h.f.auftrag;
  let fertig;
  const alt = h.lage.antwort;
  h.lage.antwort = new Promise((r) => { fertig = () => r(alt); });
  const liste = h.ruf('freigaben:liste', null);
  h.r.freigabenNeuPruefen({ marke: true });
  melden('da');
  h.lage.antwort = h.daten('neu');
  fertig();
  assert.deepEqual((await liste).eintraege.map((e) => e.kennung), ['neu']);
  assert.deepEqual(h.staende(), ['laedt', 'laedt', 'andere-marke']);
});

test('Rowboat lädt sich neu oder verliert die Verbindung: das Blatt schließt', async () => {
  for (const was of [(h) => h.views[0].hoerer['did-navigate'].forEach((fn) => fn()), (h) => { h.client.connected = false; h.client.emit('disconnected'); }, (h) => h.r.destroy()]) {
    const h = aufbau();
    await h.ruf('freigaben:liste', null);
    await h.zeigen();
    was(h);
    assert.equal(h.f.offen(), false);
  }
});

test('Startargument nur mit Freigaben; ohne sie antwortet die Liste „kein-zugang“ und nichts öffnet', async () => {
  const argumente = (h) => h.views[0].optionen.webPreferences.additionalArguments;
  assert.deepEqual(argumente(aufbau()), ['--vibemind-kalender', '--vibemind-freigaben']);
  assert.deepEqual(argumente(aufbau({ mitKalender: false, info: { zusatzArgumente: ['--vibemind-haken=x'] } })), ['--vibemind-haken=x', '--vibemind-freigaben']);
  const ohne = aufbau({ mitFreigaben: false });
  assert.deepEqual(argumente(ohne), ['--vibemind-kalender']);
  assert.deepEqual(await ohne.ruf('freigaben:liste', null), leereListe('kein-zugang'));
  assert.deepEqual([await ohne.zeigen(), await ohne.ruf('freigaben:aktion', { aktion: 'in-sales' })], [{ ok: false }, { ok: false }]);
  assert.doesNotThrow(() => { ohne.r.freigabenNeuPruefen({ marke: true }); ohne.r.hide(); ohne.r.show(); ohne.r.destroy(); });
  assert.deepEqual([ohne.staende(), ohne.kern], [[], []]);
});

// ---- Reiterwechsel ----

test('Reiter verlassen nimmt das Blatt nur ab, Zurückkommen legt es ohne Neuladen wieder an; der Kalender schließt wie bisher', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.f.fertig();
  h.r.kalenderLage('sichtbar', FLAECHE);
  h.k.fertig();
  h.folge.length = 0;
  h.r.hide();
  assert.deepEqual([h.f.offen(), h.f.haengt, h.k.offen()], [true, false, false]);
  assert.ok(h.folge.indexOf('Blatt ab') >= 0 && h.folge.indexOf('Blatt ab') < h.folge.indexOf('abnehmen'), 'erst abnehmen, dann den Reiter wechseln');
  await h.zeigen('entwurf-1', { flaeche: { ...FLAECHE, width: 500 } });
  h.r.updateBounds();
  assert.equal(h.f.haengt, false, 'im Hintergrund legt nichts es an');
  h.folge.length = 0;
  h.r.show();
  assert.deepEqual(h.folge.filter((w) => !w.startsWith('Kalender')), ['setzen', 'Blatt an']);
  assert.deepEqual([h.f.geoeffnet, h.f.bounds.width, h.k.geoeffnet, h.staende()], [1, 500, 2, ['laedt', 'da']]);
  h.folge.length = 0;
  h.r.show();
  assert.deepEqual(h.folge.filter((w) => !w.startsWith('Kalender')), ['Blatt ab', 'setzen', 'Blatt an'], 'schon vorn: setBrowserView nimmt alles ab, danach liegt es wieder da');
  assert.equal(h.f.geoeffnet, 1);
});

test('wird das Blatt im Hintergrund fertig oder verdeckt, erscheint es erst mit dem Reiter und nur, wenn es zu sehen sein soll', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.r.hide();
  h.f.fertig();
  assert.equal(h.f.haengt, false);
  h.r.show();
  assert.equal(h.f.haengt, true);
  h.r.hide();
  await h.ruf('freigaben:lage', { kennung: 'entwurf-1', lage: 'verdeckt' });
  h.r.show();
  assert.deepEqual([h.f.haengt, h.f.offen()], [false, true]);
  h.r.hide();
  await h.ruf('freigaben:lage', { kennung: 'entwurf-1', lage: 'weg' });
  h.r.show();
  assert.deepEqual([h.f.offen(), h.f.geoeffnet], [false, 1]);
});

test('im Hintergrund: ein Fehler öffnet beim Zurückkommen neu, ein Markenwechsel schließt das verborgene Blatt', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.r.hide();
  h.fehler('anmelden');
  h.r.show();
  assert.equal(h.f.geoeffnet, 2, 'vielleicht inzwischen in Sales angemeldet');
  h.r.hide();
  h.r.freigabenNeuPruefen({ marke: true });
  assert.equal(h.f.offen(), false);
  h.r.show();
  assert.deepEqual([h.f.geoeffnet, h.staende().at(-1)], [2, 'andere-marke']);
});

/** Die echte Ansicht statt der Attrappe; gibt die gebauten BrowserViews zurueck, `geladen` = Argumente von loadURL. */
function echteAnsicht(h) {
  const sitzung = Object.assign(new EventEmitter(), {
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, webRequest: { onBeforeRequest() {}, onResponseStarted() {} },
  });
  const gemacht = [];
  class BrowserView {
    constructor() {
      this.webContents = Object.assign(new EventEmitter(), {
        id: 7, session: sitzung, geladen: [], loadURL: async (...a) => { this.webContents.geladen.push(a); }, executeJavaScript: async () => true,
        getUserAgent: () => 'x', setUserAgent() {}, setWindowOpenHandler() {}, isDestroyed: () => false, close() {},
      });
      gemacht.push(this);
    }
    setBounds() {}
    setBackgroundColor() {}
  }
  h.r._freigabenBereich.ansicht = freigabeAnsicht({ BrowserView, logger: { warn() {} }, uhr: { setTimeout: () => 1, clearTimeout() {} } });
  return gemacht;
}

test('mit der echten Ansicht: nach jedem Reiterwechsel liegt genau dieselbe Seite wieder über Rowboat', async () => {
  const h = aufbau();
  const am = new Set(h.views); // der Reiter ist schon vorn
  Object.assign(h.r.mainWindow, { addBrowserView: (v) => am.add(v), removeBrowserView: (v) => am.delete(v), setBrowserView: (v) => { am.clear(); if (v) am.add(v); } });
  const gemacht = echteAnsicht(h);
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  const [blatt] = gemacht;
  blatt.webContents.emit('did-navigate', {}, `${S}/freigaben`, 200);
  blatt.webContents.emit('dom-ready');
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual([...am], [h.views[0], blatt]);
    h.r.hide();
    assert.deepEqual([...am], []);
    h.r.show();
    h.r.show();
  }
  assert.deepEqual([gemacht.length, blatt.webContents.geladen.length], [1, 1]);
});

test('„Erneut versuchen“ nach einer gescheiterten Entscheidung liest die Karte neu und schickt die Entscheidung nie noch einmal ab', async () => {
  const h = aufbau();
  const gemacht = echteAnsicht(h);
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  gemacht[0].webContents.emit('did-navigate', {}, `${S}/freigaben`, 200);
  gemacht[0].webContents.emit('did-navigate', {}, `${S}/aktion/freigeben`, 502);
  assert.equal(h.staende().at(-1), 'nicht-erreichbar');
  h.r.hide();
  h.r.show();
  await h.ruf('freigaben:aktion', { aktion: 'erneut' });
  assert.ok(gemacht.length > 1);
  for (const { webContents } of gemacht) {
    assert.deepEqual(webContents.geladen, [[`${S}/freigaben?auf=entwurf-1#entwurf-1`]], 'nur das gemerkte Ziel, ohne postData');
  }
});

test('Klick auf eine Notiz im Konzept und das Freigabe-Blatt stören sich nicht: Klick, Reiterwechsel, Neuladen', async () => {
  const konzept = {
    istOffen: false, onAktion: null, async zeigen() { this.istOffen = true; }, async schliessen() { this.istOffen = false; },
    offen() { return this.istOffen; }, setBounds() {}, verbergen() {}, async destroy() {},
  };
  const h = aufbau({ konzeptAnsicht: konzept });
  const [rowboat] = h.views;
  rowboat.hoerer['did-finish-load'].forEach((fn) => fn());
  const geoeffnet = [];
  rowboat.webContents.executeJavaScript = async (s) => { geoeffnet.push(s); };
  let halt = null;
  h.client.invoke = async (kanal) => {
    if (kanal !== 'workspace:stat') return { data: '<p>x</p>' };
    if (halt) await halt;
    return { kind: 'file', size: 10, isSymlink: false };
  };
  /** Klick, während dessen Antwort von Rowboat noch aussteht, `dazwischen` geschieht. */
  const klick = async (dazwischen = () => {}) => {
    let weiter;
    halt = new Promise((r) => { weiter = r; });
    const lauf = konzept.onAktion('verweis', 'knowledge/a.html', 'knowledge/b.md');
    halt = null;
    dazwischen();
    weiter();
    await lauf;
    await new Promise((r) => setImmediate(r));
  };
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.f.fertig();
  await h.r.konzeptZeigen('knowledge/a.html', FLAECHE);

  await klick(() => { h.r.hide(); h.r.show(); });
  assert.deepEqual([geoeffnet.length, konzept.offen(), h.f.geoeffnet, h.f.haengt], [0, true, 1, true], 'Reiterwechsel: der alte Klick gilt nicht mehr, beides liegt wieder da');
  await klick();
  assert.deepEqual([geoeffnet.length, konzept.offen(), h.f.geoeffnet, h.f.haengt], [1, false, 1, true], 'der Klick nimmt nur das Konzept weg');
  await h.r.konzeptZeigen('knowledge/a.html', FLAECHE);
  await klick(() => rowboat.hoerer['did-navigate'].forEach((fn) => fn()));
  assert.deepEqual([geoeffnet.length, konzept.offen(), h.f.offen()], [1, false, false], 'neue Seite: beides ist weg, und keine Notiz geht auf');
  h.r.hide();
  h.r.show();
  assert.deepEqual([konzept.offen(), h.f.geoeffnet], [false, 1]);
});

// ---- Anschluss in main.js ----

/** Der Block `freigaben: {…}` aus main.js, gebaut mit den übergebenen Teilen. */
function ausMain(teile) {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const start = main.indexOf('...(freigabenDabei ? {');
  assert.ok(start > main.indexOf('rowboatManager = new RowboatManager(mainWindow, {'));
  const ende = main.indexOf('} : {}),', start) + '} : {})'.length;
  return new Function(...Object.keys(teile), `return ({ ${main.slice(start, ende)} });`)(...Object.values(teile));
}

test('main.js: die Freigaben hängen nur mit ihrer Einstellung an Rowboat', () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.match(main, /\n\s+const freigabenDabei = freigabenAn\(process\.env, \{ anmeldung: anmeldung\.an \}\);/);
  assert.deepEqual([main.split('freigabenDabei').length, main.split('freigabeAnsicht({').length, main.split('new FreigabenListe(').length], [3, 2, 2]);
  assert.deepEqual(ausMain({ freigabenDabei: false }), {});
});

test('main.js: Liste, Zugang und Reiter gehen an Sales; Sprünge nur auf gelistete Seiten, auch mit Suchteil und kodierten Zeichen', async () => {
  const { ExternalSpaceManager } = require('./external-spaces');
  const stumm = { log() {}, info() {}, warn() {}, error() {} };
  const geholt = [];
  const manager = new ExternalSpaceManager(null, {
    BrowserView: class {}, shell: {}, logger: stumm, bearer: () => 'erfunden', marke: () => 'markeb', erlaubt: () => null,
    env: { SALES_UI_URL: `${S}/`, SALES_ANMELDUNG: 'an', SALES_UI_PATHS: '/freigaben,/kontakte' },
    overlayDeps: { fetchImpl: async (url) => { geholt.push(url); return new Response('{"eintraege":[],"gesamt":0,"unvollstaendig":false}', { headers: { 'content-type': 'application/json' } }); } },
  });
  const vorn = [];
  const teile = (externalSpaces) => ({
    freigabenDabei: true, BrowserView: class {}, console: stumm, externalSpaces, FreigabenListe,
    freigabeAnsicht: () => 'ansicht', ERGEBNIS_WEGE: { space: async (id) => { vorn.push([id]); return true; }, adresse: async (url) => { vorn.push(['Browser', url]); return true; } },
    bringExternalSpaceToFront: (id, pfad, o = {}) => { const da = manager.goTo(id, pfad, o.kalender ? o : { query: true }); if (da) vorn.push([id, pfad]); return da; },
  });
  const { freigaben } = ausMain(teile(manager));
  assert.equal(freigaben.ansicht, 'ansicht');
  assert.deepEqual(await freigaben.liste.holen(), { ...leereListe('da') });
  assert.deepEqual(geholt, [`${S}/freigaben/offen.json`]);
  assert.equal(freigaben.zugang().partition, 'persist:space-sales');
  assert.equal(await freigaben.reiter(), true);
  assert.deepEqual(vorn.splice(0), [['sales', '/freigaben']]);
  const springe = (url) => { const ziel = freigaben.link.finden(url); return Boolean(ziel) && freigaben.link.oeffnen(ziel.id, ziel.pfad); };
  for (const pfad of ['/kontakte/7#verlauf', '/freigaben/bewerbung/7/anschreiben.pdf?fassung=2', '/kontakte/a%40b']) {
    assert.equal(springe(S + pfad), true, pfad);
    assert.deepEqual(vorn.splice(0), [['sales', pfad]]);
  }
  for (const url of [`${S}/aktion/senden`, `${S}/kontakte/a%2fb`, 'https://fremd.example.test/kontakte/7', 'javascript:alert(1)']) assert.equal(springe(url), false, url);
  assert.deepEqual(vorn, []);

  assert.equal(await freigaben.aussen('https://fremd.example.test/pull/7'), true);
  assert.deepEqual(vorn, [['Browser', 'https://fremd.example.test/pull/7']], 'über den geprüften Weg der Ergebnis-Karten');

  const frueh = ausMain(teile(null)).freigaben;
  assert.deepEqual([frueh.zugang(), await frueh.liste.holen(), frueh.link.finden(`${S}/freigaben`)], [{ stand: 'nicht-erreichbar' }, leereListe('nicht-erreichbar'), null]);
});
