/** Ansicht mit eigenen Regeln neben dem Kalender in derselben Sitzung. Alle Adressen und Kennungen sind erfunden. */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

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
    const a = { ansicht, staende: [], spruenge: [], wc: null };
    a.oeffnen = (ziel) => {
      ansicht.oeffnen({ fenster, zugang, ziel, melden: (w) => a.staende.push(w), sprung: (u) => a.spruenge.push(u), legen: () => ansicht.verbergen(false) });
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
