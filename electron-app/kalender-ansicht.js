/**
 * Das Kalenderblatt von Sales in Rowboats Bereich „Kalender“: eine zweite Ansicht in der Sitzung des Sales-Reiters.
 * Welche Seiten sie zeigen und was sie laden darf, sagen ihre `regeln`; ohne Angabe sind es die des Kalenders
 * (KALENDER_REGELN). Das Freigabe-Blatt (freigaben.js) und das Blatt einer Mitschrift (meetings-blatt.js) sind dieselbe
 * Ansicht mit eigenen Regeln. Alle koennen zugleich in der Sitzung bestehen.
 *
 * - eigene BrowserView ohne Preload, sandbox, contextIsolation, kein nodeIntegration, kein webviewTag;
 * - Anmeldung und Marke kommen aus demselben Kopfzeilen-Hoerer wie beim Reiter (external-spaces.js, zweiteAnsicht);
 *   Electron kennt je Sitzung nur einen davon, er wird hier nie selbst gesetzt und nie entfernt;
 * - Electron regelt Rechte, Anfragen und Downloads nur je Sitzung. Die Hoerer sitzen deshalb an der Sitzung und
 *   entscheiden nach der Nummer der Ansicht; fuer jede andere Ansicht antworten sie wie Electron ohne Hoerer. Sie
 *   bestehen nur, solange es eine Kalender-Ansicht gibt. Grenze: Anfragen eines Shared oder Service Workers tragen keine
 *   Nummer und sind von denen des Reiters nicht zu unterscheiden, der Filter laesst sie durch. Einen Worker koennten nur
 *   Dateien von Sales selbst starten (die Seite erlaubt mit script-src 'self' keine anderen Skripte), und Sales nutzt keinen;
 * - beim Kalender als Seite nur /kalender mit genau einem rahmen=ohne, dazu ihre Bestandteile, keine Unterrahmen;
 *   neue Fenster gibt es fuer keine Ansicht;
 * - auf den Schirm kommt sie erst, wenn die Antwort 2xx war und die Seite sich als Fassung ohne Rahmen ausweist
 *   (<body class="ohne-rahmen">). Alles andere schliesst sie und wird als ein Wort gemeldet (KALENDER_STAENDE).
 *
 * Die Sitzung gehoert dem Reiter: sie wird nie geleert und bekommt keinen Proxy. Im Protokoll steht nie eine Adresse.
 */
'use strict';

const { anhaengen } = require('./ansicht-lage');
const { SALES_SCHALTER, schalterAn } = require('./marken');

const KALENDER_ARG = '--vibemind-kalender';
const KALENDER_SCHALTER = 'ROWBOAT_KALENDER';
const KALENDER_STAENDE = Object.freeze(['laedt', 'da', 'andere-marke', 'kein-zugang', 'anmelden', 'nicht-erreichbar', 'veraltet']);
const LADE_FRIST_MS = 15000;
// Nur fuer eine haengende Seite; sonst dauert das Entladen wenige Millisekunden, und die Ansicht ist schon vom Fenster.
// Haengt sie laenger, wird sie trotzdem geschlossen; was sie dann beim Verlassen schickt, sieht der Filter nicht mehr.
const ENTLADE_FRIST_MS = 5000;
const LEERE_SEITE = 'about:blank';
const SEITE_PFAD = '/kalender';
const SCHRIFT_PFADE = ['/marketing/schrift/'];
const TEIL_PFADE = ['/kalender/', '/static/kalender/', ...SCHRIFT_PFADE];
// Punkt, Schraegstrich, Gegenschraegstrich, Prozent und Steuerzeichen, kodiert: der Dienst koennte daraus einen
// anderen Pfad lesen als der, der hier geprueft wird. Gilt auch fuer Spruenge in den Reiter (external-spaces.js).
const KODIERTER_PFAD = /%(?:2e|2f|5c|25|7f|[01])/i;
const GRUND_KOPF = 'x-vibemind-grund';
/** `ohne-rahmen`: Sales hat diese Seite selbst gezeichnet; die Fehlerseite eines Dienstes davor traegt das nicht. */
const SEITE_KOPF = 'x-vibemind-seite';
const GRUENDE = new Map([
  ['andere-marke', 'andere-marke'], ['kein-zugang', 'kein-zugang'], ['gesperrt', 'kein-zugang'],
  ['nicht-angemeldet', 'anmelden'], ['nicht-pruefbar', 'nicht-erreichbar'],
]);
const OHNE_RAHMEN_FRAGE = "document.body.classList.contains('ohne-rahmen')";
const ABGEBROCHEN = -3; // net::ERR_ABORTED: ein verhinderter oder abgeloester Sprung, kein Fehler

const WEB_PREFERENCES = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  devTools: false,
  navigateOnDragDrop: false,
});

/** Gibt es ein Blatt aus Sales in Rowboat? Nur mit seiner Einstellung, der Sales-Anmeldung, einer Adresse und laufender Anmeldung. */
function salesBlattAn(env, schalter, { anmeldung } = {}) {
  return anmeldung === true && schalterAn(env, schalter) && schalterAn(env, SALES_SCHALTER)
    && typeof env.SALES_UI_URL === 'string' && env.SALES_UI_URL.trim() !== '';
}

function kalenderAn(env, lage) {
  return salesBlattAn(env, KALENDER_SCHALTER, lage);
}

/** Adresse des Kalenderblatts ohne Rahmen am Ursprung von `url`. */
function kalenderAdresse(url) {
  return new URL(`${SEITE_PFAD}?rahmen=ohne`, url).href;
}

/** Die Adresse als URL, wenn sie zu Sales gehoert (ohne Zugangsdaten darin), sonst null. */
function eigeneAdresse(url, origins) {
  let ziel;
  try { ziel = new URL(url); } catch { return null; }
  return origins.includes(ziel.origin) && !ziel.username && !ziel.password ? ziel : null;
}

/** Darf der Hauptrahmen diese Seite laden? Nur /kalender mit genau einem rahmen=ohne. */
function seiteErlaubt(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  if (!ziel || ziel.pathname !== SEITE_PFAD) return false;
  const rahmen = ziel.searchParams.getAll('rahmen');
  return rahmen.length === 1 && rahmen[0] === 'ohne';
}

/** Liegt die Adresse bei Sales unter einem dieser Pfade? */
function unterPfad(url, origins, pfade) {
  const ziel = eigeneAdresse(url, origins);
  return Boolean(ziel) && !KODIERTER_PFAD.test(ziel.pathname) && pfade.some((pfad) => ziel.pathname.startsWith(pfad));
}

/** Eine Schrift von Sales; dieselbe Regel fuer den Kalender und die Seiten eines Termins (meetings-blatt.js). */
function schriftErlaubt(url, origins) {
  return unterPfad(url, origins, SCHRIFT_PFADE);
}

/** Darf die Seite diesen Bestandteil (Skript, Schrift, Daten) laden? */
function teilErlaubt(url, origins) {
  return (typeof url === 'string' && /^data:/i.test(url)) || unterPfad(url, origins, TEIL_PFADE);
}

/** Ein Sprung auf /kalender ohne (oder mit anderem) rahmen: dieselbe Adresse mit rahmen=ohne, sonst null. */
function mitRahmen(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  if (!ziel || ziel.pathname !== SEITE_PFAD) return null;
  ziel.searchParams.set('rahmen', 'ohne');
  return ziel.href;
}

/** Zustand zu einer Antwort; null bei 2xx. Ein bekannter Grund geht vor, sonst zaehlt der Code. */
function standAusAntwort({ code, grund }) {
  if (code >= 200 && code < 300) return null;
  if (GRUENDE.has(grund)) return GRUENDE.get(grund);
  if (code === 401) return 'anmelden';
  return code === 403 ? 'kein-zugang' : 'nicht-erreichbar';
}

/**
 * Was eine Ansicht darf: `adresse(url, ziel)` ihre erste Seite, `seiteErlaubt(url, origins)` der Hauptrahmen,
 * `teilErlaubt(url, origins, methode, seite)` alles andere (`seite`: Adresse, die der Hauptrahmen zuletzt holte),
 * `unterrahmen` ob es Rahmen in der Seite geben darf (dann gilt teilErlaubt auch fuer sie), `mitRahmen(url, origins)` die berichtigte Adresse eines verhinderten Sprungs oder null,
 * `standAusAntwort({ code, grund, eigeneSeite })` null, wenn die Antwort gezeigt werden darf (`eigeneSeite`: nach SEITE_KOPF). `userAgent`: Zusatz am Ende des
 * User-Agents, nur fuer diese Ansicht. `nachAussen(url, origins, seite)`: darf der Link eines neuen Fensters auf
 * der Seite `seite` in den System-Browser? Ohne diese Regel nie. `nachAnhaengen`: Skript, das jede neue Seite einmal
 * bekommt, sobald sie zum ersten Mal am Fenster haengt.
 */
const KALENDER_REGELN = Object.freeze({
  adresse: kalenderAdresse, seiteErlaubt, teilErlaubt, mitRahmen, unterrahmen: false, standAusAntwort,
});

/** Zustand, wenn der Hauptrahmen auf eine nicht erlaubte Seite soll: die Anmeldeseite von Sales oder unbekannt. */
function standAusZiel(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  return ziel && ziel.pathname === '/login' ? 'anmelden' : 'nicht-erreichbar';
}

/** Eine Kopfzeile einer Antwort (`kopf` klein geschrieben), gleich wie ihr Name dort geschrieben ist; '' ohne. */
function kopfAus(koepfe, kopf) {
  const name = Object.keys(koepfe || {}).find((k) => k.toLowerCase() === kopf);
  return name ? String([].concat(koepfe[name])[0]).trim() : '';
}

/** Der Grund einer Ablehnung aus den Kopfzeilen einer Antwort; '' ohne. */
function grundAus(koepfe) {
  return kopfAus(koepfe, GRUND_KOPF);
}

// Sitzung -> { ansichten: Nummer -> Ansicht, download }. Eine geschlossene Ansicht bleibt eingetragen, bis ihre Seite
// entladen und ihr webContents weg ist: so lange bricht der Filter jede ihrer Anfragen ab.
const SITZUNGEN = new WeakMap();

/** Traegt die Ansicht ein; mit der ersten kommen die Hoerer an die Sitzung. */
function sperrenAn(session, v) {
  let buch = SITZUNGEN.get(session);
  if (!buch) {
    const ansichten = new Map();
    const eigene = (webContents) => Boolean(webContents) && ansichten.has(webContents.id);
    buch = { ansichten, download: (event, _item, webContents) => { if (eigene(webContents)) event.preventDefault(); } };
    session.setPermissionCheckHandler((webContents) => !eigene(webContents));
    session.setPermissionRequestHandler((webContents, _permission, callback) => callback(!eigene(webContents)));
    // Ohne Einschraenkung auf Adressen: sonst saehe der Filter fremde Urspruenge nicht.
    session.webRequest.onBeforeRequest((details, callback) => {
      const ansicht = ansichten.get(details.webContentsId);
      if (!ansicht) { callback({}); return; }
      const { regeln, origins } = ansicht;
      const haupt = details.resourceType === 'mainFrame';
      const erlaubt = !ansicht.zu && (haupt ? regeln.seiteErlaubt(details.url, origins)
        : (regeln.unterrahmen || details.resourceType !== 'subFrame') && regeln.teilErlaubt(details.url, origins, details.method, ansicht.geholt));
      if (haupt && erlaubt) ansicht.geholt = details.url;
      callback(erlaubt ? {} : { cancel: true });
      if (haupt && !erlaubt) ansicht.fehler(standAusZiel(details.url, origins));
    });
    // did-navigate kommt danach und nennt nur den Code; Grund und eigene Seite stehen in den Kopfzeilen. Dieses
    // Ereignis kann nichts veraendern.
    session.webRequest.onResponseStarted((details) => {
      const ansicht = ansichten.get(details.webContentsId);
      if (!ansicht || details.resourceType !== 'mainFrame') return;
      ansicht.eigeneSeite = kopfAus(details.responseHeaders, SEITE_KOPF) === 'ohne-rahmen';
      const stand = ansicht.regeln.standAusAntwort({ code: details.statusCode, grund: grundAus(details.responseHeaders), eigeneSeite: ansicht.eigeneSeite });
      if (stand) ansicht.fehler(stand);
    });
    session.on('will-download', buch.download);
    SITZUNGEN.set(session, buch);
  }
  buch.ansichten.set(v.nummer, v);
}

/** Traegt die Ansicht aus; mit der letzten gehen die Hoerer. Der Kopfzeilen-Hoerer des Reiters bleibt. */
function sperrenAb(session, nummer) {
  const buch = SITZUNGEN.get(session);
  if (!buch || !buch.ansichten.delete(nummer) || buch.ansichten.size > 0) return;
  SITZUNGEN.delete(session);
  session.setPermissionCheckHandler(null);
  session.setPermissionRequestHandler(null);
  session.webRequest.onBeforeRequest(null);
  session.webRequest.onResponseStarted(null);
  session.off('will-download', buch.download);
}

class KalenderAnsicht {
  /** `name` steht im Protokoll. */
  constructor({ BrowserView, logger = console, uhr = globalThis, regeln = KALENDER_REGELN, name = 'KalenderAnsicht' } = {}) {
    if (!BrowserView) throw new TypeError(`${name} braucht BrowserView`);
    this.BrowserView = BrowserView;
    this.regeln = regeln;
    this.name = name;
    this.logger = logger;
    this.uhr = uhr;
    this.v = null; // die offene Ansicht; Ereignisse jeder anderen bewirken nichts
  }

  /**
   * Oeffnet das Blatt (eine offene Ansicht wird vorher geschlossen). `zugang`: { url, origins, partition,
   * koepfe(session) }, `ziel`: fuer regeln.adresse, der Kalender braucht keines. `melden(stand)` bekommt die Woerter aus KALENDER_STAENDE, `sprung(url, hinaus)` jeden verhinderten
   * Sprung der Person (Link oder neues Fenster; `hinaus`: er darf nach regeln.nachAussen in den System-Browser), `legen()` wird gerufen, sobald die gepruefte Seite gezeigt werden darf.
   */
  oeffnen({ fenster, zugang, ziel, melden, sprung, legen }) {
    this.schliessen();
    const { regeln } = this;
    const v = {
      regeln, fenster, melden, sprung, legen, origins: zugang.origins, view: null, wc: null, session: null, nummer: null,
      code: null, eigeneSeite: false, seite: 0, angehaengt: 0, bereit: false, haengt: false, zu: false, abgestuerzt: false, wecker: null,
      geholt: '', // Seite, die der Hauptrahmen zuletzt holte: zu ihr gehoeren die Bestandteile, noch vor did-navigate
      adresse: '', // Seite, die zu sehen ist
      fehler: (stand) => this._fehler(v, stand),
    };
    this.v = v;
    melden('laedt');
    if (this.v !== v) return;
    try {
      v.view = new this.BrowserView({ webPreferences: { ...WEB_PREFERENCES, partition: zugang.partition } });
      v.view.setBackgroundColor('#ffffff');
      v.wc = v.view.webContents;
      v.nummer = v.wc.id;
      v.session = v.wc.session;
      zugang.koepfe(v.session);
      sperrenAn(v.session, v);
      this._zuhoeren(v);
      this._frist(v);
      if (regeln.userAgent) v.wc.setUserAgent(`${v.wc.getUserAgent()} ${regeln.userAgent}`);
      this._laden(v, regeln.adresse(zugang.url, ziel));
    } catch {
      v.fehler('nicht-erreichbar'); // nichts ohne vollstaendige Sperren laden
    }
  }

  /** Ist eine Ansicht offen (auch noch ladend oder verdeckt)? */
  offen() { return this.v !== null; }

  /** Ist die offene Seite geprueft? */
  bereit() { return this.v !== null && this.v.bereit; }

  setBounds({ x, y, width, height }) {
    if (this.v && this.v.view) this.v.view.setBounds({ x, y, width, height });
  }

  /** Nimmt die Ansicht vom Fenster oder haengt sie an; eine ungepruefte Seite wird nie angehaengt. */
  verbergen(ja) {
    if (this.v) this._haengen(this.v, !ja && this.v.bereit);
  }

  schliessen() {
    if (this.v) this._schliessen(this.v);
  }

  _laden(v, url) {
    // Ein Fehler kommt als did-fail-load, alles Uebrige faengt die Frist.
    Promise.resolve(v.wc.loadURL(url)).catch(() => {});
  }

  _zuhoeren(v) {
    const { wc, regeln } = v;
    const nurOffen = (fn) => (...args) => { if (this.v === v) fn(...args); };
    wc.on('will-navigate', (event, url) => {
      if (this.v === v && regeln.seiteErlaubt(url, v.origins)) return;
      event.preventDefault();
      if (this.v !== v) return;
      const ergaenzt = regeln.mitRahmen(url, v.origins);
      if (ergaenzt) this._laden(v, ergaenzt);
      else v.sprung(url);
    });
    // Eine Umleitung ist kein Klick der Person: sie wird gemeldet, nicht weitergegeben.
    wc.on('will-redirect', (event, url, _imDokument, haupt) => {
      // Ein umgeleiteter Rahmen wird immer geholt (GET); in einer Ansicht ohne Unterrahmen gibt es keinen.
      const erlaubt = haupt ? regeln.seiteErlaubt(url, v.origins) : regeln.unterrahmen && regeln.teilErlaubt(url, v.origins, 'GET');
      if (this.v === v && erlaubt) return;
      event.preventDefault();
      if (haupt) v.fehler(standAusZiel(url, v.origins));
    });
    wc.on('will-attach-webview', (event) => event.preventDefault());
    // Nur hier geht es nach aussen, und nur mit regeln.nachAussen: will-navigate kommt auch, wenn die Seite sich selbst
    // weiterschickt. Ein neues Fenster kann ein Skript ebenfalls ohne Klick verlangen; darum hat ein Blatt diese Regel nur
    // fuer Seiten, auf denen hoechstens Skripte von Sales laufen.
    wc.setWindowOpenHandler(({ url, postBody }) => {
      if (this.v === v) v.sprung(url, Boolean(regeln.nachAussen) && !postBody && regeln.nachAussen(url, v.origins, v.adresse));
      return { action: 'deny' };
    });
    wc.on('did-navigate', nurOffen((_event, url, code) => {
      // Eine neue Seite, auch nach Strg+R: bis zur Pruefung nicht auf dem Schirm, und Rowboat zeigt so lange „laedt“.
      const war = v.bereit;
      v.seite += 1;
      v.code = code;
      v.adresse = url;
      v.bereit = false;
      this._haengen(v, false);
      const stand = regeln.seiteErlaubt(url, v.origins) ? regeln.standAusAntwort({ code, grund: '', eigeneSeite: v.eigeneSeite }) : standAusZiel(url, v.origins);
      if (stand) { v.fehler(stand); return; }
      this._frist(v);
      if (war) v.melden('laedt');
    }));
    wc.on('dom-ready', nurOffen(() => { if (v.code !== null) this._pruefen(v); }));
    wc.on('did-fail-load', nurOffen((_event, code, _text, _url, haupt) => {
      if (haupt && code !== ABGEBROCHEN) v.fehler('nicht-erreichbar');
    }));
    wc.on('render-process-gone', () => { v.abgestuerzt = true; v.fehler('nicht-erreichbar'); });
    // Haelt die Seite das Verlassen auf (beforeunload), gilt das nur, solange die Ansicht offen ist: dann bricht Electron
    // den Sprung ab wie im Reiter, und Ungespeichertes geht nicht verloren. Eine geschlossene Ansicht haelt nichts auf.
    wc.on('will-prevent-unload', (event) => { if (this.v !== v) event.preventDefault(); });
    // Die Seite hat sich selbst geschlossen (window.close) oder das Fenster ist weg.
    wc.on('destroyed', nurOffen(() => {
      if (v.fenster.isDestroyed()) this._schliessen(v);
      else v.fehler('nicht-erreichbar');
    }));
  }

  /** Fragt die Seite, ob sie die Fassung ohne Rahmen ist; nur dann ist sie bereit. */
  async _pruefen(v) {
    const { seite } = v;
    let ohneRahmen;
    try {
      ohneRahmen = await v.wc.executeJavaScript(OHNE_RAHMEN_FRAGE);
    } catch {
      if (v.seite === seite) v.fehler('nicht-erreichbar');
      return;
    }
    if (this.v !== v || v.seite !== seite) return; // inzwischen geschlossen oder eine andere Seite
    if (ohneRahmen !== true) { v.fehler('veraltet'); return; }
    this._fristAus(v);
    v.bereit = true;
    v.melden('da');
    if (this.v === v) v.legen();
  }

  /** Startet die Ladefrist, wenn noch keine laeuft. */
  _frist(v) {
    if (v.wecker === null) v.wecker = this.uhr.setTimeout(() => v.fehler('nicht-erreichbar'), LADE_FRIST_MS);
  }

  _fristAus(v) {
    if (v.wecker !== null) this.uhr.clearTimeout(v.wecker);
    v.wecker = null;
  }

  _haengen(v, an) {
    if (v.haengt === an) return;
    v.haengt = an;
    if (v.fenster.isDestroyed()) return;
    anhaengen(v.fenster, [v.view], an);
    if (!an || !v.regeln.nachAnhaengen || v.angehaengt === v.seite) return;
    v.angehaengt = v.seite; // die Nummer der Seite, die ihr Skript schon hat
    Promise.resolve(v.wc.executeJavaScript(v.regeln.nachAnhaengen)).catch(() => {}); // misslingt es, ist die Seite trotzdem da
  }

  /** Schliesst die Ansicht und meldet den Zustand; eine schon geschlossene meldet nichts mehr. */
  _fehler(v, stand) {
    if (this.v !== v) return;
    this._schliessen(v);
    this.logger.warn(`[${this.name}] ${stand}`);
    v.melden(stand);
  }

  /**
   * Nimmt die Ansicht sofort ab; entladen und geschlossen wird sie danach (der Anlass kann ein Rueckruf der Sitzung sein,
   * in dem Electron den webContents noch braucht). Was eine Seite beim Verlassen noch schickt (pagehide mit sendBeacon oder
   * keepalive), kaeme nach close() ohne Nummer an und ginge mit Anmeldung und neuer Marke hinaus. Darum wird sie erst
   * durch eine leere Seite abgeloest, solange der Filter die Ansicht noch kennt.
   */
  _schliessen(v) {
    this.v = null;
    v.zu = true;
    v.bereit = false;
    this._fristAus(v);
    if (!v.view) return;
    this._haengen(v, false);
    const { wc, session, nummer } = v;
    if (!wc) return;
    setImmediate(async () => {
      const austragen = () => sperrenAb(session, nummer);
      wc.once('destroyed', austragen);
      await this._entladen(v);
      try { if (!wc.isDestroyed()) wc.close(); } catch { /* schon zu */ }
      if (wc.isDestroyed()) austragen();
    });
  }

  /**
   * Loest die Seite durch eine leere ab und wartet, bis diese wirklich da ist, hoechstens ENTLADE_FRIST_MS. Dass loadURL
   * scheitert, heisst nichts: war gerade ein anderer Sprung unterwegs, lehnt Electron ab, und die leere Seite kommt
   * trotzdem noch. Ebenso kann loadURL schon mit dem Laden der alten Seite fertig werden; darum zaehlt die Adresse im
   * Hauptrahmen. Ist der Renderer oder der webContents weg, gibt es nichts zu entladen.
   * Grenze, zwei Faelle, in denen dieses Warten nicht reicht: Schickt Sales einmal Cross-Origin-Opener-Policy (heute
   * nicht), wechselt Chromium dafuer den Prozess, und die alte Seite entlaedt erst nach der leeren. Und bricht einem Sprung
   * die Verbindung ab, tragen die Anfragen der Seite, die dabei entlaedt, keine Nummer der Ansicht mehr; der Filter
   * erkennt sie dann nicht.
   */
  async _entladen(v) {
    const { wc } = v;
    if (v.abgestuerzt || wc.isDestroyed()) return;
    let wecker = null;
    try {
      await new Promise((fertig) => {
        wecker = this.uhr.setTimeout(fertig, ENTLADE_FRIST_MS);
        wc.on('did-navigate', (_event, url) => { if (url === LEERE_SEITE) fertig(); });
        wc.once('destroyed', fertig);
        wc.once('render-process-gone', fertig);
        wc.loadURL(LEERE_SEITE).then(() => { if (!wc.mainFrame || wc.mainFrame.url === LEERE_SEITE) fertig(); }).catch(() => {});
      });
    } catch { /* loadURL wirft sofort: gleich schliessen */ }
    this.uhr.clearTimeout(wecker);
  }
}

module.exports = {
  GRUENDE, KALENDER_ARG, KALENDER_SCHALTER, KALENDER_STAENDE, KODIERTER_PFAD, KalenderAnsicht, LADE_FRIST_MS,
  eigeneAdresse, grundAus, kalenderAdresse, kalenderAn, salesBlattAn, schriftErlaubt, seiteErlaubt, standAusAntwort, standAusZiel, teilErlaubt,
};
