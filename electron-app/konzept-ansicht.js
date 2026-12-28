/**
 * Gezeichnete Konzepte im Rowboat-Reiter (Weg b aus konzept-vollansicht-plan.md).
 *
 * Ein Konzept ist eine selbsttragende HTML-Datei, die sich mit eigenem Skript zeichnet. Rowboat zeigt in der
 * Einbettung nur die Lesefassung (kein Gastbereich). Diese Ansicht zeichnet das Konzept trotzdem, abgeschottet:
 *
 * - eigene BrowserView ohne Preload, sandbox, contextIsolation, kein nodeIntegration, kein webviewTag;
 * - eigene Sitzung nur im Speicher (Partition ohne persist:), nach dem Schliessen geleert;
 * - toter Proxy (auch fuer Loopback) mit Bestaetigung: steht er nicht, wird nicht gezeichnet (fail-closed);
 * - jede Netz- und Schema-Anfrage der Sitzung, die nicht die eine Konzept-Adresse ist, bricht der Filter ab
 *   (http, ws, file:, app:, andere konzept:-Pfade); data: und blob: sieht der Filter nicht – die haelt die CSP auf;
 * - die Datei kommt aus dem Speicher (der Hauptprozess hat sie gelesen), mit strenger CSP (auch sandbox
 *   allow-scripts: keine Dialoge, kein Drucken, keine Downloads, keine Formulare) und nosniff;
 *   kein Token, keine Adresse von Rowboat, kein Kanal in der Ansicht;
 * - keine Navigation (Sprungmarken im Dokument ausgenommen), keine Fenster, keine Rechte, keine Downloads,
 *   kein Ton, keine Entwicklerwerkzeuge; WebRTC nur ueber den (toten) Proxy – TURN-Namen gehen nur an ihn,
 *   gemessen mit netLog (konzept-ansicht-probe.js);
 * - immer nur ein Konzept zugleich: zeigen() laeuft hintereinander, ein neues schliesst das alte.
 *
 * Darueber eine 28-px-Leiste (konzept-leiste.html, eigene Datei der App) mit „Gezeichnet | Lesefassung",
 * „Im Graphen zeigen" und, wenn das Konzept den Kasten des Video-Rueckwegs traegt, „Notiz zum Video öffnen" und
 * „Video ansehen" (nur, wenn die Notiz eine Video-Seite nennt, die in den Marketing-Reiter darf; das prueft
 * rowboat-manager.js und meldet sie mit videoSetzen).
 * Die Leiste hat ihren eigenen webContents.ipc, sie bekommt nur den Titel und ja/nein fuer die zwei Video-Knoepfe,
 * nie eine Adresse. Den Notiz-Pfad liest der Hauptprozess aus der schon gelesenen Datei (notizAusKonzept).
 *
 * Notiz-Knoepfe im Konzept selbst („Verweise", Kasten) melden sich mit postMessage an ihre eigene Seite. Einen Kanal
 * hinaus gibt es weiter nicht: der Hauptprozess hoert in einer getrennten Skript-Welt mit (verweisLauscher), nur nach
 * einer echten Handlung der Person und nur fuer Dateien aus dem Datenblock (verweiseAusKonzept). Mehr als „eine davon
 * in Rowboat oeffnen" kann daraus nie werden.
 */
'use strict';

const path = require('node:path');
const { anhaengen } = require('./ansicht-lage');
const { konzeptOeffnenPfad } = require('./konzept-rahmen');

const KONZEPT_PARTITION = 'konzept-vibemind';
const KONZEPT_SCHEMA = 'konzept';
const KONZEPT_URL = 'konzept://ansicht/konzept.html';
const KONZEPT_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; "
  + "font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts";
// Port 9 (discard): dort hoert niemand zu. <-loopback> schickt auch 127.0.0.1 und localhost durch den Proxy.
const TOTER_PROXY = { proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' };
const TOTER_PROXY_ERWARTET = 'PROXY 127.0.0.1:9';
const LEISTE_HOEHE = 28;
const MAX_ZEICHEN = 4 * 1024 * 1024;
// Alles, was ein Konzept ablegen koennte. Bewusst ohne 'shadercache': in der laufenden App (28.12.2026) kam dessen Leeren
// nie zurueck und hielt jedes weitere Zeichnen auf; die Sitzung liegt ohnehin nur im Speicher.
const LEEREN = Object.freeze(['cookies', 'filesystem', 'indexdb', 'localstorage', 'websql', 'serviceworkers', 'cachestorage']);
const LEEREN_FRIST_MS = 2000;
const LEISTE_KANAL = 'konzept-leiste';
const LEISTE_STAND = 'konzept-leiste-stand';
// Kasten des Video-Rueckwegs (spaces/marketing/workers/video_rueckweg.py, _kasten): genau diese Form.
const NOTIZ_KASTEN_ANFANG = '<aside id="rowboat-video-rueckweg">';
const NOTIZ_KASTEN_ENDE = '</aside>';
const NOTIZ_ORDNER = 'knowledge/Konzepte/';
const NOTIZ_MAX_PFAD = 500;
// Zeile der Video-Notiz mit der Seite des Videos (video_rueckweg.py, notiz_text): heute ein Link, bis 27.12.2026 die
// nackte Adresse. Die Seite selbst: /oberflaeche/werkbank/<Auftrag>.
const VIDEO_ZEILE = /^(?:\[Video ansehen\]\(([^\s()]+)\)|Ansehen: (\S+))[ \t]*\r?$/gm;
const VIDEO_SEITE = /^\/oberflaeche\/werkbank\/[A-Za-z0-9-]{1,64}$/;
const VIDEO_MAX_ADRESSE = 500;
const VERWEISE_MAX = 200;
// Skript-Welt des Lauschers: 0 gehoert der Seite, 999 Electron; eigene ab 1000.
const VERWEIS_WELT = 1001;
const NOTIZ_ENTITAETEN = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" };

const WEB_PREFERENCES = Object.freeze({
  partition: KONZEPT_PARTITION,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  devTools: false,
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
      // Zweites Schloss: aus einem konzept:-Dokument loest Chromium dns-prefetch ohnehin nicht auf (gemessen).
      'x-dns-prefetch-control': 'off',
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

/**
 * Bleibt die Ansicht auf ihrer Adresse? Genau die Adresse ja; eine Sprungmarke (#abschnitt) nur bei einer
 * Navigation im selben Dokument. pushState auf einen anderen Pfad oder eine neue Seite: nein.
 */
function adresseBleibt(url, imDokument) {
  if (url === KONZEPT_URL) return true;
  if (!imDokument || typeof url !== 'string') return false;
  const raute = url.indexOf('#');
  return raute !== -1 && url.slice(0, raute) === KONZEPT_URL;
}

/** Was die Leiste schicken darf. */
function leistenAktion(wert) {
  return ['lesefassung', 'graph', 'notiz', 'video'].includes(wert) ? wert : null;
}

/**
 * Notiz zum Video: nur eine .md-Datei direkt in knowledge/Konzepte/ (so schreibt sie der Werkbank-Bote), mit `/`,
 * ohne `..`, ohne versteckten Namen, ohne Steuerzeichen und ohne in Windows-Namen verbotene Zeichen; sonst null.
 * Dieselbe Strenge wie konzeptOeffnenPfad, nur fuer die eine Art Datei.
 */
function notizPfadPruefen(pfad) {
  if (typeof pfad !== 'string' || pfad.length > NOTIZ_MAX_PFAD) return null;
  if (!pfad.startsWith(NOTIZ_ORDNER)) return null;
  const name = pfad.slice(NOTIZ_ORDNER.length);
  // Steuerzeichen (auch C1), Richtungszeichen, Ordnertrenner und in Windows-Namen verbotene Zeichen.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\:<>"|?*]/.test(name)) return null;
  if (name.startsWith('.') || !/^.+\.md$/.test(name)) return null;
  return pfad;
}

/**
 * Die eine Notiz, die zu diesem Konzept gehoert: knowledge/Konzepte/<Name>.html -> knowledge/Konzepte/<Name> – Video.md
 * (so legt der Werkbank-Bote sie an, video_rueckweg.notiz_pfad). Andere Konzepte haben keine Video-Notiz: null.
 */
function eigeneNotiz(konzeptPfad) {
  if (typeof konzeptPfad !== 'string' || !konzeptPfad.startsWith(NOTIZ_ORDNER) || !konzeptPfad.endsWith('.html')) return null;
  const name = konzeptPfad.slice(NOTIZ_ORDNER.length, -'.html'.length);
  return notizPfadPruefen(`${NOTIZ_ORDNER}${name} \u2013 Video.md`);
}

/**
 * Pfad der Notiz aus dem Konzept: genau ein Kasten `<aside id="rowboat-video-rueckweg">…</aside>` mit genau einem
 * `data-pfad="…"`; die Entitaeten, die html.escape schreibt, werden aufgeloest, jede andere macht das Ergebnis null.
 * Ohne Kasten, bei mehreren oder bei allem Zweifelhaften: null (dann gibt es keinen Knopf).
 */
function notizAusKonzept(html) {
  if (typeof html !== 'string' || html.length > MAX_ZEICHEN) return null;
  const a = html.indexOf(NOTIZ_KASTEN_ANFANG);
  if (a === -1 || html.indexOf(NOTIZ_KASTEN_ANFANG, a + 1) !== -1) return null;
  const e = html.indexOf(NOTIZ_KASTEN_ENDE, a);
  if (e === -1) return null;
  const kasten = html.slice(a, e);
  const treffer = [...kasten.matchAll(/\sdata-pfad="([^"]*)"/g)];
  if (treffer.length !== 1) return null;
  let unbekannt = false;
  // Jedes & muss eine der bekannten Entitaeten beginnen; ein loses & oder eine andere Entitaet: null.
  const roh = treffer[0][1].replace(/&(?:([A-Za-z0-9#]{1,8});)?/g, (_m, name) => {
    if (name && Object.prototype.hasOwnProperty.call(NOTIZ_ENTITAETEN, name)) return NOTIZ_ENTITAETEN[name];
    unbekannt = true;
    return '';
  });
  if (unbekannt) return null;
  return notizPfadPruefen(roh);
}

/**
 * Adresse der Video-Seite aus dem Text der Video-Notiz: genau eine solche Zeile, http(s), ohne Zugangsdaten, ohne
 * Anfrage und Sprungmarke, genau die Seite eines Auftrags; sonst null. Die Notiz ist nicht vertraut (Agenten duerfen
 * sie aendern): ob die Adresse zum Marketing-Reiter gehoert, entscheidet danach noch die Weiche der App.
 */
function videoAusNotiz(text) {
  if (typeof text !== 'string' || text.length > MAX_ZEICHEN) return null;
  const treffer = [...text.matchAll(VIDEO_ZEILE)];
  if (treffer.length !== 1) return null;
  const roh = treffer[0][1] || treffer[0][2];
  if (roh.length > VIDEO_MAX_ADRESSE) return null;
  let url;
  try { url = new URL(roh); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || url.search || url.hash || !VIDEO_SEITE.test(url.pathname)) return null;
  return url.href === roh ? roh : null;
}

/** Ziel eines Verweises: eine Notiz (.md) oder ein Konzept im Wissensordner, so streng wie konzeptOeffnenPfad; sonst null. */
function verweisPfadPruefen(pfad) {
  if (typeof pfad !== 'string' || pfad.length > NOTIZ_MAX_PFAD) return null;
  // Steuerzeichen (C1) und Richtungszeichen; versteckte Ordner und Dateien.
  // eslint-disable-next-line no-control-regex
  if (/[\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(pfad) || /(^|\/)\./.test(pfad)) return null;
  return konzeptOeffnenPfad(pfad.replace(/\.md$/i, '.html')) === pfad.replace(/\.md$/i, '.html') ? pfad : null;
}

/**
 * Dateien, auf die das Konzept verweist: `bezuege` aus dem einen Datenblock, so aufgeloest wie im Konzept selbst
 * (Vorlage im Fork, Funktion bezug): ohne Anzeigename und Sprungmarke, ohne Endung .md. Ohne lesbaren Block: leer.
 */
function verweiseAusKonzept(html) {
  if (typeof html !== 'string' || html.length > MAX_ZEICHEN) return [];
  const bloecke = [...html.matchAll(/<script\b[^>]*\sid=["']?rowboat-konzept["']?[^>]*>([\s\S]*?)<\/script>/gi)];
  if (bloecke.length !== 1) return [];
  let daten;
  try { daten = JSON.parse(bloecke[0][1]); } catch { return []; }
  if (!daten || !Array.isArray(daten.bezuege)) return [];
  const ziele = daten.bezuege.slice(0, VERWEISE_MAX).filter((b) => typeof b === 'string').map((b) => {
    const s = b.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0].split('#')[0].trim();
    return s ? verweisPfadPruefen(`knowledge/${/\.(md|html?|xhtml)$/i.test(s) ? s : `${s}.md`}`) : null;
  });
  return [...new Set(ziele.filter((z) => z !== null))];
}

/**
 * Skript fuer die getrennte Welt: wartet auf die erste Notiz-Meldung der Seite an sich selbst und gibt den Pfad
 * zurueck. userActivation setzt nur der Browser nach einem echten Klick oder Tastendruck; allein oeffnet eine Seite nichts.
 */
function verweisLauscher(ziele) {
  const liste = JSON.stringify(ziele).replace(/[\u2028\u2029]/g, (z) => (z === '\u2028' ? '\\u2028' : '\\u2029'));
  return `new Promise((fertig) => {
    const ziele = ${liste};
    const hoeren = (e) => {
      if (e.source !== window || !e.data || e.data.type !== 'rowboat:notiz-oeffnen') return;
      if (!ziele.includes(e.data.pfad) || !navigator.userActivation.isActive) return;
      window.removeEventListener('message', hoeren);
      fertig(e.data.pfad);
    };
    window.addEventListener('message', hoeren);
  })`;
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
  // Keine Downloads (auch nicht <a download href="data:...">): die CSP-Sandbox sperrt sie schon, dies ist das zweite Schloss.
  ses.on('will-download', (event, item) => {
    event.preventDefault();
    try { if (item && typeof item.cancel === 'function') item.cancel(); } catch { /* schon weg */ }
  });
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
  if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(true);
  wc.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    // Electron 33: das Ereignis traegt url, isSameDocument und isMainFrame; die Stellung (event, url, isInPlace,
    // isMainFrame) gibt es weiterhin. Nur der Hauptrahmen zaehlt; Unterrahmen sind ueber CSP und Filter zu.
    const haupt = typeof isMainFrame === 'boolean' ? isMainFrame : Boolean(event && event.isMainFrame);
    const imDokument = typeof isInPlace === 'boolean' ? isInPlace : Boolean(event && event.isSameDocument);
    const ziel = typeof url === 'string' ? url : (event && event.url);
    if (haupt && !adresseBleibt(ziel, imDokument) && onFremdeAdresse) onFremdeAdresse(ziel);
  });
}

class KonzeptAnsicht {
  constructor({ BrowserView, session, logger = console, onAktion = null, leisteDatei, leistePreload, leerenFrist = LEEREN_FRIST_MS } = {}) {
    if (!BrowserView || !session) throw new TypeError('KonzeptAnsicht braucht BrowserView und session');
    this.BrowserView = BrowserView;
    this.session = session;
    this.logger = logger;
    this.onAktion = onAktion;
    this.leisteDatei = leisteDatei || path.join(__dirname, 'konzept-leiste.html');
    this.leistePreload = leistePreload || path.join(__dirname, 'konzept-leiste-preload.js');
    this.leerenFrist = leerenFrist;
    this.ses = null;
    this.sitzungOk = null;
    this.html = null;
    this.pfad = null;
    this.notiz = null;
    this.video = null;
    this.verborgen = false;
    this.eingepasst = false;
    this.view = null;
    this.leiste = null;
    this.fenster = null;
    this.navigationen = 0;
    this._reihe = Promise.resolve();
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
    leiste.webContents.ipc.on(LEISTE_KANAL, (event, wert) => {
      // Zweites Schloss: nur der Hauptrahmen der Leiste (sie hat keine Unterrahmen).
      if (event && event.senderFrame && event.senderFrame !== leiste.webContents.mainFrame) return;
      const aktion = leistenAktion(wert);
      if (!aktion || !this.onAktion) return;
      if (aktion === 'notiz') {
        // Nur wenn gerade ein Konzept mit Kasten offen ist; der Pfad kommt aus dem Hauptprozess, nie aus der Leiste.
        if (this.view && this.notiz) this.onAktion('notiz', this.pfad, this.notiz);
        return;
      }
      if (aktion === 'video') {
        if (this.view && this.video) this.onAktion('video', this.pfad, this.video);
        return;
      }
      this.onAktion(aktion, this.pfad);
    });
    Promise.resolve(leiste.webContents.loadFile(this.leisteDatei)).catch(() => this.logger.warn('[KonzeptAnsicht] Leiste nicht geladen'));
    this.leiste = leiste;
    return leiste;
  }

  _stand() {
    const wc = this.leiste && this.leiste.webContents;
    if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
    wc.send(LEISTE_STAND, { titel: titelAus(this.pfad), notiz: Boolean(this.notiz), video: Boolean(this.video), eingepasst: this.eingepasst });
  }

  /**
   * Die (geprueft gemeldete) Seite des Videos zu genau diesem offenen Konzept: „Video ansehen“ erscheint. Kommt die
   * Meldung zu spaet (geschlossen, anderes Konzept) oder hat das Konzept keine Video-Notiz, passiert nichts.
   */
  videoSetzen(notiz, url) {
    if (!this.view || !this.notiz || this.notiz !== notiz || typeof url !== 'string' || !url) return false;
    this.video = url;
    this._stand();
    return true;
  }

  /** Ist gerade ein Konzept gezeichnet? */
  offen() {
    return Boolean(this.view);
  }

  /**
   * Zeichnet html (Datei pfad) und haengt Leiste und Ansicht an mainWindow. Wirft bei abgelehntem Pfad,
   * zu grosser Datei, nicht bestaetigtem Proxy oder Ladefehler – dann bleibt nichts offen.
   * Aufrufe laufen hintereinander (Doppelklick): jeder schliesst das vorige Konzept, nie bleibt eine zweite
   * Ansicht unsichtbar stehen. gilt() false (inzwischen woanders hin geklickt): es wird gar nicht erst geoeffnet.
   * legen() setzt die Lage gleich beim Anhaengen, damit nichts erst an der alten Stelle steht.
   */
  zeigen(args) {
    const lauf = this._reihe.then(() => this._zeigen(args));
    this._reihe = lauf.catch(() => {});
    return lauf;
  }

  async _zeigen({ mainWindow, pfad, html, gilt, legen }) {
    const geprueft = konzeptOeffnenPfad(pfad);
    if (geprueft === null) throw new Error('Pfad abgelehnt: nur Konzepte im Wissensordner');
    if (typeof html !== 'string' || html.length === 0) throw new Error('Leere Datei');
    if (html.length > MAX_ZEICHEN) throw new Error('Datei zu gross');
    if (!(await this._sitzung())) throw new Error('Abschottung nicht bestaetigt');
    await this.schliessen();
    if (typeof gilt === 'function' && !gilt()) throw new Error('Konzept nicht geladen: inzwischen geschlossen');
    this.html = html;
    this.pfad = geprueft;
    // Der Kasten steht im (nicht vertrauten) Konzept: er darf nur auf die eigene Video-Notiz zeigen.
    const notiz = notizAusKonzept(html);
    this.notiz = notiz !== null && notiz === eigeneNotiz(geprueft) ? notiz : null;
    this.video = null;
    this.verborgen = false;
    this.navigationen = 0;
    const leiste = this._leiste();
    const view = new this.BrowserView({ webPreferences: { ...WEB_PREFERENCES } });
    this.view = view;
    const wc = view.webContents;
    // Ereignisse dieser Ansicht schliessen nur sie selbst, nie ein spaeter geoeffnetes Konzept.
    const nurDiese = () => { if (this.view === view) this.schliessen(); };
    absperren(wc, {
      onFremdeAdresse: (ziel) => {
        // Nur das Schema, nie die Adresse selbst ins Protokoll.
        const schema = /^([a-z][a-z0-9+.-]*):/i.exec(String(ziel || ''));
        this.logger.warn(`[KonzeptAnsicht] fremde Adresse (${schema ? schema[1] : '?'}) – geschlossen`);
        nurDiese();
      },
    });
    wc.on('did-navigate', () => { this.navigationen += 1; });
    wc.on('render-process-gone', (_event, details) => {
      this.logger.warn(`[KonzeptAnsicht] Renderer weg (${details && details.reason}) – geschlossen`);
      nurDiese();
    });
    this.fenster = mainWindow;
    mainWindow.addBrowserView(leiste);
    mainWindow.addBrowserView(view);
    if (typeof legen === 'function') legen();
    this._stand();
    try {
      await wc.loadURL(KONZEPT_URL);
    } catch (err) {
      if (this.view === view) await this.schliessen();
      throw new Error(`Konzept nicht geladen: ${err.message}`);
    }
    // Waehrend des Ladens geschlossen (anderer Reiter, Lesefassung): nicht als gezeigt melden.
    if (this.view !== view) throw new Error('Konzept nicht geladen: inzwischen geschlossen');
    this._verweiseHoeren(view, geprueft, html).catch((err) => this.logger.warn(`[KonzeptAnsicht] Verweise nicht klickbar – ${err.message}`));
    return { gezeigt: true };
  }

  /** Klick auf eine Notiz im Bild: solange diese Ansicht offen ist, jede Meldung einzeln (die naechste erst danach). */
  async _verweiseHoeren(view, pfad, html) {
    const ziele = verweiseAusKonzept(html);
    if (this.notiz && !ziele.includes(this.notiz)) ziele.push(this.notiz);
    const andere = ziele.filter((z) => z !== pfad);
    if (andere.length === 0) return;
    while (this.view === view) {
      let ziel;
      try {
        ziel = await view.webContents.executeJavaScriptInIsolatedWorld(VERWEIS_WELT, [{ code: verweisLauscher(andere) }]);
      } catch (err) {
        if (this.view !== view) return; // geschlossen, waehrend gewartet wurde
        throw err;
      }
      if (this.view !== view || !andere.includes(ziel) || !this.onAktion) return;
      await this.onAktion('verweis', pfad, ziel);
    }
  }

  /** eingepasst: die Flaeche liegt neben Rowboats Liste; Titel und „Im Graphen zeigen“ stehen dort schon darueber. */
  setBounds({ x, y, width, height }, { eingepasst = false } = {}) {
    if (!this.view) return;
    if (this.eingepasst !== eingepasst) {
      this.eingepasst = eingepasst;
      this._stand();
    }
    if (this.leiste) this.leiste.setBounds({ x, y, width, height: LEISTE_HOEHE });
    this.view.setBounds({ x, y: y + LEISTE_HOEHE, width, height: Math.max(0, height - LEISTE_HOEHE) });
  }

  /** Nimmt das offene Konzept kurz vom Fenster (etwas in Rowboat liegt darueber) oder haengt es wieder an. */
  verbergen(ja) {
    if (!this.view || this.verborgen === ja) return;
    this.verborgen = ja;
    anhaengen(this.fenster, [this.leiste, this.view], !ja);
  }

  /** Nimmt Ansicht und Leiste ab, schliesst den Renderer und leert den Speicher der Sitzung. */
  async schliessen() {
    const view = this.view;
    this.view = null;
    this.html = null;
    this.notiz = null;
    this.video = null;
    if (this.fenster && !(this.fenster.isDestroyed && this.fenster.isDestroyed())) {
      if (view) this.fenster.removeBrowserView(view);
      if (this.leiste) this.fenster.removeBrowserView(this.leiste);
    }
    if (view) {
      try { view.webContents.close(); } catch { /* schon zu */ }
    }
    if (this.ses) {
      try {
        await this._leeren();
      } catch (err) {
        this.logger.warn(`[KonzeptAnsicht] Speicher nicht geleert – ${err.message}`);
      }
    }
  }

  /** Leert die Sitzung, wartet aber hoechstens die Frist: Aufraeumen darf das naechste Konzept nicht aufhalten. */
  async _leeren() {
    let uhr;
    const frist = new Promise((_ok, ab) => { uhr = setTimeout(() => ab(new Error('keine Antwort')), this.leerenFrist); });
    const leeren = Promise.all([this.ses.clearStorageData({ storages: [...LEEREN] }), this.ses.clearCache()]);
    try {
      await Promise.race([leeren, frist]);
    } finally {
      clearTimeout(uhr);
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
  absperren, adresseBleibt, anfrageErlaubt, eigeneNotiz, konzeptAntwort, leistenAktion, notizAusKonzept, notizPfadPruefen,
  sitzungEinrichten, titelAus, verweisLauscher, verweisPfadPruefen, verweiseAusKonzept, videoAusNotiz,
};
