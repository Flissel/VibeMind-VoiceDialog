/** Freigaben in Rowboat: Kanäle, Blatt und Reiterwechsel über RowboatManager. Alle Adressen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const RowboatManager = require('./rowboat-manager');
const { FreigabenListe, leereListe } = require('./freigaben');

const S = 'https://sales.example.test';
const FLAECHE = { x: 272, y: 80, width: 900, height: 600 };
const ZUGANG = { url: `${S}/`, origins: [S], partition: 'persist:space-sales', koepfe() {} };
const eintrag = (kennung) => ({ kennung, art: 'WhatsApp', titel: 'Ada Beispiel', seit: null, gescheitert: false, ziel: `/freigaben?auf=${kennung}#${kennung}` });

function aufbau({ mitFreigaben = true, mitKalender = true, info = {} } = {}) {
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
    BrowserView, shell: { openExternal: async () => { throw new Error('nie in den Browser'); } }, dialog: {}, client, overlayDeps: { logger: { warn() {}, info() {} } },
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

test('Markenwechsel: Blatt zu, Liste leer, nichts von der alten Marke kommt wieder', async () => {
  const h = aufbau();
  await h.ruf('freigaben:liste', null);
  await h.zeigen();
  h.f.fertig();
  h.r.freigabenNeuPruefen({ marke: true });
  assert.deepEqual([h.f.offen(), h.staende()], [false, ['laedt', 'da', 'laedt', 'nicht-erreichbar']], 'erst leeren lassen, dann das Wort zum Blatt');
  assert.deepEqual(await h.zeigen(), { ok: false }, 'die Kennung gehört zur alten Marke');
  await h.ruf('freigaben:aktion', { aktion: 'erneut' });
  h.r.hide();
  h.r.show();
  assert.deepEqual([h.f.geoeffnet, h.staende().at(-1)], [1, 'nicht-erreichbar']);
  h.lage.antwort = h.daten('neu', 'entwurf-1');
  assert.deepEqual((await h.ruf('freigaben:liste', null)).eintraege.map((e) => e.kennung), ['neu', 'entwurf-1']);
  assert.deepEqual([await h.zeigen(), h.f.geoeffnet], [{ ok: false }, 1], 'auch nicht, wenn die neue Marke dieselbe Kennung hat');
  assert.deepEqual(await h.zeigen('mails'), { ok: false }, 'die alte Liste ist vergessen');
  assert.deepEqual(await h.zeigen('neu'), { ok: true });
  assert.equal(h.f.geoeffnet, 2);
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
  assert.deepEqual(h.staende(), ['laedt', 'laedt', 'nicht-erreichbar']);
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
