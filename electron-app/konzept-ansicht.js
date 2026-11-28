/**
 * Gezeichnete Konzepte im Rowboat-Reiter (Weg b aus konzept-vollansicht-plan.md).
 *
 * Ein Konzept ist eine selbsttragende HTML-Datei, die sich mit eigenem Skript zeichnet. Rowboat zeigt in der
 * Einbettung nur die Lesefassung (kein Gastbereich). Diese Ansicht zeichnet das Konzept trotzdem, abgeschottet:
 *
 * - eigene BrowserView ohne Preload, sandbox, contextIsolation, kein nodeIntegration, kein webviewTag;
 * - eigene Sitzung nur im Speicher (Partition ohne persist:), nach dem Schliessen geleert;
 * - toter Proxy (auch fuer Loopback) mit Bestaetigung: steht er nicht, wird nicht gezeichnet (fail-closed);
 * - jede Anfrage, die nicht die eine Konzept-Adresse ist, wird abgebrochen (auch data:, blob:, file:, app:);
 * - die Datei kommt aus dem Speicher (der Hauptprozess hat sie gelesen), mit strenger CSP und nosniff;
 *   kein Token, keine Adresse von Rowboat, kein Kanal in der Ansicht;
 * - keine Navigation, keine Fenster, keine Rechte, WebRTC nur ueber den (toten) Proxy.
 *
 * Darueber eine 28-px-Leiste (konzept-leiste.html, eigene Datei der App) mit „Gezeichnet | Lesefassung" und
 * „Im Graphen zeigen". Nur diese Leiste darf etwas ausloesen (ihr eigener webContents.ipc), sie bekommt nur
 * den Titel, nie eine Adresse.
 */
'use strict';

const path = require('node:path');
const { konzeptOeffnenPfad } = require('./konzept-rahmen');

const KONZEPT_PARTITION = 'konzept-vibemind';
const KONZEPT_SCHEMA = 'konzept';
const KONZEPT_URL = 'konzept://ansicht/konzept.html';
const KONZEPT_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; "
  + "font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Port 9 (discard): dort hoert niemand zu. <-loopback> schickt auch 127.0.0.1 und localhost durch den Proxy.
const TOTER_PROXY = { proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' };
const TOTER_PROXY_ERWARTET = 'PROXY 127.0.0.1:9';
const LEISTE_HOEHE = 28;
const MAX_ZEICHEN = 4 * 1024 * 1024;
const LEISTE_KANAL = 'konzept-leiste';
const LEISTE_STAND = 'konzept-leiste-stand';

const WEB_PREFERENCES = Object.freeze({
  partition: KONZEPT_PARTITION,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  javascript: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  plugins: false,
  spellcheck: false,
  enableWebSQL: false,
  navigateOnDragDrop: false,
  safeDialogs: true,
  disableDialogs: true,
  autoplayPolicy: 'user-gesture-required',
});

/** Nur genau die eine Konzept-Adresse darf geladen werden; alles andere (Netz, data:, blob:, file:, app:) nicht. */
function anfrageErlaubt(url) {
  return url === KONZEPT_URL;
}

/** Antwort des konzept:-Schemas: die eine Datei aus dem Speicher, sonst 404. Ohne Datei: 404. */
function konzeptAntwort(url, html) {
  if (url !== KONZEPT_URL || typeof html !== 'string') return { status: 404, headers: { 'content-type': 'text/plain' }, body: '' };
  return {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': KONZEPT_CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'permissions-policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), usb=(), serial=(), hid=(), bluetooth=()',
    },
    body: html,
  };
}

/** Titel fuer die Leiste: der Dateiname ohne .html (nur Text, die Leiste setzt ihn als textContent). */
function titelAus(pfad) {
  const name = String(pfad || '').split('/').pop() || '';
  return name.replace(/\.html?$/i, '').slice(0, 120) || 'Konzept';
}

/** Was die Leiste schicken darf. */
function leistenAktion(wert) {
  return wert === 'lesefassung' || wert === 'graph' ? wert : null;
}

/**
 * Richtet die Sitzung einmal ein: Rechte aus, toter Proxy (bestaetigt), Anfragen-Filter, konzept:-Schema.
 * Gibt true zurueck, wenn der Proxy nachweislich steht; sonst false (dann wird nicht gezeichnet).
 */
async function sitzungEinrichten(ses, holeHtml) {
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  if (typeof ses.setDevicePermissionHandler === 'function') ses.setDevicePermissionHandler(() => false);
  if (typeof ses.setDisplayMediaRequestHandler === 'function') ses.setDisplayMediaRequestHandler((_req, callback) => callback({}));
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !anfrageErlaubt(details.url) }));
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (!anfrageErlaubt(details.url)) { callback({ cancel: true }); return; }
    const headers = { ...details.requestHeaders };
    for (const name of Object.keys(headers)) {
      if (/^(authorization|cookie|x-laura-token)$/i.test(name)) delete headers[name];
    }
    callback({ requestHeaders: headers });
  });
  if (ses.protocol.isProtocolHandled && ses.protocol.isProtocolHandled(KONZEPT_SCHEMA)) ses.protocol.unhandle(KONZEPT_SCHEMA);
  ses.protocol.handle(KONZEPT_SCHEMA, (request) => {
    const a = konzeptAntwort(request.url, holeHtml());
    return new Response(a.body, { status: a.status, headers: a.headers });
  });
  await ses.setProxy(TOTER_PROXY);
  const aufgeloest = await ses.resolveProxy('http://127.0.0.1:1/');
  return aufgeloest === TOTER_PROXY_ERWARTET;
}

/** Sperrt einen webContents der Ansicht ab: keine Navigation, keine Fenster, kein Gast, WebRTC nur per Proxy. */
function absperren(wc, { onFremdeAdresse } = {}) {
  wc.on('will-navigate', (event) => event.preventDefault());
  // Unterrahmen: die CSP (default-src 'none', also auch frame-src) und der Anfragen-Filter lassen keinen laden.
  // Hier nur der Hauptrahmen: ein verhinderter erster Unterrahmen-Ladevorgang liesse das Laden nie fertig werden.
  wc.on('will-frame-navigate', (event) => { if (event.isMainFrame) event.preventDefault(); });
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (typeof wc.setWebRTCIPHandlingPolicy === 'function') wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.on('did-start-navigation', (event, url, _isInPlace, isMainFrame) => {
    // Electron 33: das Ereignis traegt url und isMainFrame; die Stellung (event, url, isInPlace, isMainFrame) gibt es
    // weiterhin. Nur der Hauptrahmen zaehlt; Unterrahmen sind ueber will-frame-navigate und den Anfragen-Filter zu.
    const haupt = typeof isMainFrame === 'boolean' ? isMainFrame : Boolean(event && event.isMainFrame);
    const ziel = typeof url === 'string' ? url : (event && event.url);
    if (haupt && ziel !== KONZEPT_URL && onFremdeAdresse) onFremdeAdresse(ziel);
  });
}

class KonzeptAnsicht {
  constructor({ BrowserView, session, logger = console, onAktion = null, leisteDatei, leistePreload } = {}) {
    if (!BrowserView || !session) throw new TypeError('KonzeptAnsicht braucht BrowserView und session');
    this.BrowserView = BrowserView;
    this.session = session;
    this.logger = logger;
    this.onAktion = onAktion;
    this.leisteDatei = leisteDatei || path.join(__dirname, 'konzept-leiste.html');
    this.leistePreload = leistePreload || path.join(__dirname, 'konzept-leiste-preload.js');
    this.ses = null;
    this.sitzungOk = null;
    this.html = null;
    this.pfad = null;
    this.view = null;
    this.leiste = null;
    this.fenster = null;
    this.navigationen = 0;
  }

  async _sitzung() {
    if (this.sitzungOk === null) {
      this.ses = this.session.fromPartition(KONZEPT_PARTITION);
      this.sitzungOk = sitzungEinrichten(this.ses, () => this.html).catch((err) => {
        this.logger.warn(`[KonzeptAnsicht] Sitzung nicht eingerichtet – ${err.message}`);
        return false;
      });
    }
    return this.sitzungOk;
  }

  _leiste() {
    if (this.leiste) return this.leiste;
    const leiste = new this.BrowserView({
      webPreferences: { preload: this.leistePreload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    leiste.webContents.on('will-navigate', (event) => event.preventDefault());
    leiste.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    leiste.webContents.on('did-finish-load', () => this._stand());
    // Nur diese Leiste: der Kanal sitzt auf ihrem eigenen webContents.ipc.
    leiste.webContents.ipc.on(LEISTE_KANAL, (_event, wert) => {
      const aktion = leistenAktion(wert);
      if (aktion && this.onAktion) this.onAktion(aktion, this.pfad);
    });
    Promise.resolve(leiste.webContents.loadFile(this.leisteDatei)).catch(() => this.logger.warn('[KonzeptAnsicht] Leiste nicht geladen'));
    this.leiste = leiste;
    return leiste;
  }

  _stand() {
    const wc = this.leiste && this.leiste.webContents;
    if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
    wc.send(LEISTE_STAND, { titel: titelAus(this.pfad) });
  }

  /** Ist gerade ein Konzept gezeichnet? */
  offen() {
    return Boolean(this.view);
  }

  /**
   * Zeichnet html (Datei pfad) und haengt Leiste und Ansicht an mainWindow. Wirft bei abgelehntem Pfad,
   * zu grosser Datei, nicht bestaetigtem Proxy oder Ladefehler – dann bleibt nichts offen.
   */
  async zeigen({ mainWindow, pfad, html }) {
    const geprueft = konzeptOeffnenPfad(pfad);
    if (geprueft === null) throw new Error('Pfad abgelehnt: nur Konzepte im Wissensordner');
    if (typeof html !== 'string' || html.length === 0) throw new Error('Leere Datei');
    if (html.length > MAX_ZEICHEN) throw new Error('Datei zu gross');
    if (!(await this._sitzung())) throw new Error('Abschottung nicht bestaetigt');
    await this.schliessen();
    this.html = html;
    this.pfad = geprueft;
    this.navigationen = 0;
    const leiste = this._leiste();
    const view = new this.BrowserView({ webPreferences: { ...WEB_PREFERENCES } });
    this.view = view;
    const wc = view.webContents;
    absperren(wc, {
      onFremdeAdresse: (ziel) => {
        // Nur das Schema, nie die Adresse selbst ins Protokoll.
        const schema = /^([a-z][a-z0-9+.-]*):/i.exec(String(ziel || ''));
        this.logger.warn(`[KonzeptAnsicht] fremde Adresse (${schema ? schema[1] : '?'}) – geschlossen`);
        this.schliessen();
      },
    });
    wc.on('did-navigate', () => { this.navigationen += 1; });
    wc.on('render-process-gone', (_event, details) => {
      this.logger.warn(`[KonzeptAnsicht] Renderer weg (${details && details.reason}) – geschlossen`);
      this.schliessen();
    });
    this.fenster = mainWindow;
    mainWindow.addBrowserView(leiste);
    mainWindow.addBrowserView(view);
    this._stand();
    try {
      await wc.loadURL(KONZEPT_URL);
    } catch (err) {
      await this.schliessen();
      throw new Error(`Konzept nicht geladen: ${err.message}`);
    }
    return { gezeigt: true };
  }

  setBounds({ x, y, width, height }) {
    if (!this.view) return;
    if (this.leiste) this.leiste.setBounds({ x, y, width, height: LEISTE_HOEHE });
    this.view.setBounds({ x, y: y + LEISTE_HOEHE, width, height: Math.max(0, height - LEISTE_HOEHE) });
  }

  /** Nimmt Ansicht und Leiste ab, schliesst den Renderer und leert den Speicher der Sitzung. */
  async schliessen() {
    const view = this.view;
    this.view = null;
    this.html = null;
    if (this.fenster && !(this.fenster.isDestroyed && this.fenster.isDestroyed())) {
      if (view) this.fenster.removeBrowserView(view);
      if (this.leiste) this.fenster.removeBrowserView(this.leiste);
    }
    if (view) {
      try { view.webContents.close(); } catch { /* schon zu */ }
    }
    if (this.ses) {
      try {
        await this.ses.clearStorageData();
        await this.ses.clearCache();
      } catch (err) {
        this.logger.warn(`[KonzeptAnsicht] Speicher nicht geleert – ${err.message}`);
      }
    }
  }

  async destroy() {
    await this.schliessen();
    if (this.leiste) {
      try { this.leiste.webContents.close(); } catch { /* schon zu */ }
      this.leiste = null;
    }
  }
}

module.exports = {
  KonzeptAnsicht,
  KONZEPT_CSP, KONZEPT_PARTITION, KONZEPT_SCHEMA, KONZEPT_URL, LEISTE_HOEHE, LEISTE_KANAL, LEISTE_STAND, MAX_ZEICHEN,
  TOTER_PROXY, TOTER_PROXY_ERWARTET, WEB_PREFERENCES,
  absperren, anfrageErlaubt, konzeptAntwort, leistenAktion, sitzungEinrichten, titelAus,
};
