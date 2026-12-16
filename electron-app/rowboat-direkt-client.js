/**
 * Direkt-Fassade: dieselbe Oberflaeche wie RowboatEmbedClient (rowboat-embed-client.js), aber gegen den
 * entfernten, kopflosen Rowboat-Kern statt gegen eine laufende Rowboat-App
 * (Plan 2026-12-04-rowboat-ohne-eigene-app, Abschnitte 3.1 und 3.3, Paket P4).
 *
 * Was RowboatManager und attachEmbedIpc davon benutzen:
 *   connected            true zwischen welcome und Trennung der Verbindung (rowboat-direkt-verbindung.js)
 *   info                 { preloadPath, rendererDist, zusatzArgumente } solange verbunden, sonst null.
 *                        Anders als beim Embed-Client steht hier KEIN Token drin.
 *   reason               Satz fuer die Statuskarte: keine Fern-Datei, Fern-Datei unbrauchbar, kein
 *                        Renderer-Build, Anmeldung abgelehnt, nicht erreichbar, gestoppt.
 *   invokeChannels       die invoke-Liste aus rowboat-kanal-manifest.json
 *   invoke(kanal, args)  ueber einen Router (kanal, args, ctx) => Promise. Vorgabe ist die Tabelle aus
 *                        rowboat-direkt-router.js (kern, turns, stummel, voice, abgelehnt), erzeugt mit
 *                        deps.routerOptionen; deps.router ersetzt sie ganz. standardRouter bleibt die
 *                        schmale P4-Fassung (nur kern und turns). P6 uebergibt die Datei-Kanaele als
 *                        routerOptionen = { ...erzeugeDateiKanaele(deps) } (rowboat-direkt-dateien.js); stop()
 *                        ruft dann router.stop() und raeumt den Temp-Ordner ab.
 *   Ereignisse           'connected' ({ invokeChannels, preloadPath }), 'disconnected' (reason), 'push' (kanal, payload)
 *   showApp()            false (es gibt kein eigenes Rowboat-Fenster)
 *   deps.faehigkeiten    (verbindung, { sendePush }) => { stop() }: richtet die Rueckrufe des Kerns ein, vor
 *                        verbindung.start(); P6 uebergibt registriereFaehigkeiten mit den Electron-Teilen.
 *   deps.organisation    () => Kurzname der aktiven Marke; geht unveraendert an die Verbindung (Kopf
 *                        x-vibemind-organisation je rpc, rowboat-direkt-verbindung.js).
 *   kanalListe()         Freigabeliste { invoke, push, send } fuer den Preload (P5a)
 *   ansichtAnmelden(wc)  meldet den sendSync-Zuhoerer fuer diese Liste auf wc.ipc an (vor dem Laden!), dazu den
 *                        privaten Kanal PFAD_KANAL: der Preload meldet dort jeden Pfad aus getPathForFile (P6).
 *                        Main fuehrt je Ansicht eine Liste (Obergrenze, Ablauf); nur diese Pfade darf die Ansicht
 *                        lokal lesen lassen (ctx.lokalFreigegeben im Router, rowboat-direkt-dateien.js).
 *   invoke(k, a, wc)     wc = absendende Ansicht (attachEmbedIpc gibt sie mit); ohne wc ist nichts lokal freigegeben.
 *   setzeHaken(haken)    neuer Space-Haken fuer die naechste Ansicht (P6, Space-Wechsel = Ansicht neu bauen)
 *   gesundheit()         GET /health des Kerns, wirft nie: { ok, ... } oder { ok:false, ohneVerbindung:true }
 *   workspaceZugang()    { baseUrl, token } fuer den app://workspace-Proxy (rowboat-direkt-protokoll.js);
 *                        nur im Hauptprozess benutzen, nie an eine Ansicht geben.
 *   Pfadschutz           (rowboat-direkt-pfadschutz.js) nach jedem Verbinden einmal workspace:getRoot
 *                        (deps.holeWurzel ersetzt das), danach: Fehler aus invoke (Kern, voice, abgelehnt),
 *                        error-Felder in Antworten und Pushes sowie Fehler der Faehigkeiten ohne absoluten Pfad
 *                        des Kerns oder eines Heimordners. Erfolgsdaten (auch getRoot selbst) bleiben unveraendert.
 */
const { EventEmitter } = require('node:events');
const path = require('node:path');

const manifest = require('./rowboat-kanal-manifest.json');
const { ladeFernKonfig, RowboatFernKonfigFehler } = require('./rowboat-direkt-konfig');
const { createRowboatDirektVerbindung } = require('./rowboat-direkt-verbindung');
const { rendererDistPfad, rendererDistPruefen } = require('./rowboat-direkt-protokoll');
const { erzeugeRouter } = require('./rowboat-direkt-router');
const { erzeugePfadSchutz } = require('./rowboat-direkt-pfadschutz');

/** Vorgabe fuer deps.holeWurzel: workspace:getRoot am Kern (Antwort { root }). */
async function standardWurzel(verbindung) {
  const antwort = await verbindung.rpc('workspace:getRoot', null);
  return antwort && typeof antwort.root === 'string' ? antwort.root : null;
}

const GRUND = Object.freeze({
  NICHT_GESTARTET: 'Rowboat-Direktverbindung nicht gestartet',
  VERBINDE: 'Verbinde mit dem Rowboat-Kern …',
  KEINE_FERN_DATEI: 'Keine Fern-Datei fuer den Rowboat-Kern (rowboat-fern.json)',
  FERN_DATEI_UNBRAUCHBAR: 'Fern-Datei fuer den Rowboat-Kern ist unbrauchbar',
  KEIN_RENDERER: 'Kein Renderer-Build (VIBEMIND_ROWBOAT_RENDERER_DIST ohne index.html)',
  AUTH: 'Anmeldung beim Rowboat-Kern abgelehnt (Token pruefen)',
  UNERREICHBAR: 'Rowboat-Kern nicht erreichbar',
  GESTOPPT: 'Rowboat-Direktverbindung gestoppt',
});

const PRELOAD_PFAD = path.join(__dirname, 'rowboat-direkt-preload.js');
/** Synchroner Kanal, ueber den der Preload seine Freigabeliste holt (gleicher Text in rowboat-direkt-preload.js). */
const KANAL_LISTE_KANAL = 'rowboat-direkt:kanaele';
const HAKEN_ARG = '--vibemind-haken=';
const KANAL_ANZEIGE_MAX = 80;
/** Privater Kanal: der Preload meldet Pfade aus getPathForFile (gleicher Text in rowboat-direkt-preload.js). */
const PFAD_KANAL = 'rowboat-direkt:pfad';
const PFAD_MAX_JE_ANSICHT = 200;
const PFAD_TTL_MS = 30 * 60_000;
const PFAD_LAENGE_MAX = 4096;
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;

/** Gleiche Fehlerform wie der Embed-Weg (embed-bridge.ts: code + Meldung mit Praefix). */
function nichtVerfuegbarFehler(kanal) {
  const name = String(kanal).slice(0, KANAL_ANZEIGE_MAX);
  const err = new Error(`embed_unsupported: ${name} ist in VibeMind nicht verfuegbar`);
  err.code = 'embed_unsupported';
  return err;
}

function turnId(kanal, args) {
  const id = args && typeof args === 'object' ? args.turnId : undefined;
  if (typeof id !== 'string' || !id) {
    const err = new Error(`${kanal} braucht turnId`);
    err.code = 'invalid_args';
    throw err;
  }
  return id;
}

/** Vorgabe bis P5: Server-Kanaele, Turn-Abo, sonst abgelehnt. */
async function standardRouter(kanal, args, ctx) {
  if (kanal === 'turns:subscribe') {
    ctx.verbindung.abonniereTurn(turnId(kanal, args));
    return { success: true };
  }
  if (kanal === 'turns:unsubscribe') {
    ctx.verbindung.kuendigeTurn(turnId(kanal, args));
    return { success: true };
  }
  if (ctx.serverKanaele.has(kanal)) return ctx.verbindung.rpc(kanal, args === undefined ? null : args);
  throw ctx.nichtVerfuegbar(kanal);
}

/** `--vibemind-haken=<base64url JSON>` fuer webPreferences.additionalArguments; null ohne Inhalt. */
function hakenArgument(haken) {
  if (!haken || typeof haken !== 'object') return null;
  const aus = {};
  for (const name of ['produkt', 'agentId', 'begruessung']) {
    if (typeof haken[name] === 'string' && haken[name].trim()) aus[name] = haken[name];
  }
  const space = haken.space;
  if (space && typeof space === 'object' && typeof space.id === 'string' && typeof space.name === 'string') {
    aus.space = { id: space.id, name: space.name };
  }
  if (Object.keys(aus).length === 0) return null;
  return `${HAKEN_ARG}${Buffer.from(JSON.stringify(aus), 'utf8').toString('base64url')}`;
}

class RowboatDirektClient extends EventEmitter {
  #konfig = null;
  #verbindung = null;
  #ladeKonfig;
  #erzeugeVerbindung;
  #router;
  #faehigkeiten;
  #faehigkeitenGriff = null;
  #serverKanaele = new Set(manifest.server);
  #ctx;
  /** Ansicht (webContents) -> Map(pfad -> Ablaufzeit); WeakMap, damit eine geschlossene Ansicht nichts festhaelt. */
  #pfade = new WeakMap();
  #pfadMax;
  #pfadTtlMs;
  #jetzt;
  /** Pfadschutz: Fehlertexte ohne absoluten Pfad des Kerns (rowboat-direkt-pfadschutz.js). */
  #schutz = erzeugePfadSchutz();
  #holeWurzel;
  #organisation;

  constructor(deps = {}) {
    super();
    this.#holeWurzel = typeof deps.holeWurzel === 'function' ? deps.holeWurzel : standardWurzel;
    this.#organisation = deps.organisation;
    this.#ladeKonfig = deps.ladeKonfig || (() => ladeFernKonfig());
    this.#erzeugeVerbindung = deps.erzeugeVerbindung || createRowboatDirektVerbindung;
    this.#router = deps.router || erzeugeRouter(deps.routerOptionen || {});
    this.#faehigkeiten = deps.faehigkeiten || null;
    this.rendererDist = deps.rendererDist !== undefined ? deps.rendererDist : rendererDistPfad();
    this.preloadPath = deps.preloadPath || PRELOAD_PFAD;
    this.clientVersion = deps.clientVersion;
    this.logger = deps.logger || console;
    this.#pfadMax = Number.isInteger(deps.pfadMax) && deps.pfadMax > 0 ? deps.pfadMax : PFAD_MAX_JE_ANSICHT;
    this.#pfadTtlMs = Number.isInteger(deps.pfadTtlMs) && deps.pfadTtlMs > 0 ? deps.pfadTtlMs : PFAD_TTL_MS;
    this.#jetzt = typeof deps.jetzt === 'function' ? deps.jetzt : Date.now;
    const arg = hakenArgument(deps.haken);
    this.zusatzArgumente = arg ? [arg] : [];
    this.state = 'disconnected';
    this.reason = GRUND.NICHT_GESTARTET;
    this.info = null;
    this.invokeChannels = [...manifest.invoke];
    this._gestartet = false;
  }

  get connected() {
    return this.state === 'connected';
  }

  /** Nur fuer den app://workspace-Proxy im Hauptprozess. */
  workspaceZugang() {
    if (!this.#konfig) return null;
    return { baseUrl: this.#konfig.baseUrl, token: this.#konfig.token };
  }

  start() {
    if (this._gestartet) return;
    this._gestartet = true;
    this.#konfig = null;
    let konfig;
    try {
      konfig = this.#ladeKonfig();
    } catch (err) {
      this.reason = err instanceof RowboatFernKonfigFehler ? err.message : GRUND.FERN_DATEI_UNBRAUCHBAR;
      this._warn(this.reason);
      return;
    }
    if (!konfig) {
      this.reason = GRUND.KEINE_FERN_DATEI;
      this._warn(this.reason);
      return;
    }
    if (!rendererDistPruefen(this.rendererDist)) {
      this.reason = GRUND.KEIN_RENDERER;
      this._warn(this.reason);
      return;
    }
    let verbindung;
    try {
      verbindung = this.#erzeugeVerbindung({
        baseUrl: konfig.baseUrl,
        token: konfig.token,
        clientName: 'vibemind',
        clientVersion: this.clientVersion,
        logger: this.logger,
        // Fehler der Faehigkeiten (Antwort an den Kern) ohne absolute Pfade
        entschaerfe: (text) => this.#schutz.text(text),
        // aktive Marke als Kopf je rpc (die Verbindung prueft den Kurznamen selbst)
        organisation: this.#organisation,
      });
    } catch {
      this.reason = GRUND.FERN_DATEI_UNBRAUCHBAR;
      this._warn(this.reason);
      return;
    }
    this.#konfig = { baseUrl: konfig.baseUrl, token: konfig.token };
    this.#verbindung = verbindung;
    this.#faehigkeitenEinrichten(verbindung);
    this.#ctx = Object.freeze({
      verbindung,
      serverKanaele: this.#serverKanaele,
      nichtVerfuegbar: nichtVerfuegbarFehler,
    });
    verbindung.on('verbunden', () => this._oben());
    verbindung.on('getrennt', ({ grund } = {}) => {
      this._unten(grund === 'auth' ? GRUND.AUTH : grund === 'gestoppt' ? GRUND.GESTOPPT : GRUND.UNERREICHBAR);
    });
    verbindung.on('fehler', (err) => {
      if (this.connected) return;
      this.reason = err && err.art === 'auth' ? GRUND.AUTH : GRUND.UNERREICHBAR;
    });
    // Pushes: nur error-Felder entschaerft, Daten bleiben unveraendert
    verbindung.on('ereignis', (kanal, payload) => this.emit('push', kanal, this.#schutz.felder(payload)));
    this.reason = GRUND.VERBINDE;
    verbindung.start();
  }

  stop() {
    const verbindung = this.#verbindung;
    this._gestartet = false;
    const griff = this.#faehigkeitenGriff;
    this.#faehigkeitenGriff = null;
    if (griff && typeof griff.stop === 'function') {
      try {
        griff.stop();
      } catch {
        // Aufraeumen darf stop() nicht verhindern
      }
    }
    if (verbindung) verbindung.stop();
    this.#routerAufraeumen();
    this._unten(GRUND.GESTOPPT);
  }

  /** router.stop() (P5b: Temp-Ordner der Datei-Kanaele); Fehler darin halten stop() nicht auf. */
  #routerAufraeumen() {
    const stopp = this.#router && this.#router.stop;
    if (typeof stopp !== 'function') return;
    try {
      Promise.resolve(stopp.call(this.#router)).catch(() => this._warn('Aufraeumen der Datei-Kanaele gescheitert'));
    } catch {
      this._warn('Aufraeumen der Datei-Kanaele gescheitert');
    }
  }

  /** Rueckrufe des Kerns (rowboat-direkt-faehigkeiten.js) vor verbindung.start(), damit sie im hello stehen. */
  #faehigkeitenEinrichten(verbindung) {
    if (typeof this.#faehigkeiten !== 'function') return;
    try {
      this.#faehigkeitenGriff = this.#faehigkeiten(verbindung, {
        sendePush: (kanal, payload) => this.emit('push', kanal, payload),
      }) || null;
    } catch {
      this.#faehigkeitenGriff = null;
      this._warn('Faehigkeiten nicht eingerichtet; der Kern sieht VibeMind ohne Rueckrufe');
    }
  }

  invoke(kanal, args, absender) {
    if (!this.connected || !this.#ctx) return Promise.reject(new Error('Rowboat-Kern nicht verbunden'));
    const ctx = Object.freeze({ ...this.#ctx, lokalFreigegeben: (pfad) => this.#pfadFreigegeben(absender, pfad) });
    let laeuft;
    try {
      laeuft = Promise.resolve(this.#router(kanal, args, ctx));
    } catch (err) {
      laeuft = Promise.reject(err);
    }
    // Pfadschutz: Fehler (Kern, voice, abgelehnt) und error-Felder ohne absolute Pfade; Erfolgsdaten unveraendert.
    return laeuft.then(
      (ergebnis) => {
        if (kanal === 'workspace:getRoot' && ergebnis && typeof ergebnis.root === 'string') this.#schutz.setzeWurzel(ergebnis.root);
        return this.#schutz.felder(ergebnis);
      },
      (err) => { throw this.#schutz.fehler(err); },
    );
  }

  showApp() {
    return false;
  }

  /** Neuer Space-Haken; gilt fuer die naechste Ansicht (additionalArguments stehen beim Erzeugen fest). */
  setzeHaken(haken) {
    const arg = hakenArgument(haken);
    this.zusatzArgumente = arg ? [arg] : [];
    if (this.info) this.info = Object.freeze({ ...this.info, zusatzArgumente: [...this.zusatzArgumente] });
  }

  /** Zuletzt bekannte Versionen des Kerns ({ serverVersion, apiVersion }), sonst null-Werte. */
  versionen() {
    const v = this.#verbindung;
    return v && typeof v.versionen === 'function' ? v.versionen() : { serverVersion: null, apiVersion: null };
  }

  /** GET /health des Kerns (ohne Token). Wirft nie. */
  async gesundheit(opts) {
    const v = this.#verbindung;
    if (!v || typeof v.gesundheit !== 'function') return { ok: false, ohneVerbindung: true };
    try {
      const antwort = await v.gesundheit(opts);
      return antwort && typeof antwort === 'object' ? antwort : { ok: false };
    } catch (err) {
      return { ok: false, art: err && typeof err.art === 'string' ? err.art : 'netz' };
    }
  }

  #pfadMerken(webContents, pfad) {
    if (typeof pfad !== 'string' || !pfad || pfad.length > PFAD_LAENGE_MAX || STEUERZEICHEN.test(pfad)) return false;
    let liste = this.#pfade.get(webContents);
    if (!liste) {
      liste = new Map();
      this.#pfade.set(webContents, liste);
    }
    liste.delete(pfad);
    liste.set(pfad, this.#jetzt() + this.#pfadTtlMs);
    while (liste.size > this.#pfadMax) liste.delete(liste.keys().next().value);
    return true;
  }

  #pfadFreigegeben(webContents, pfad) {
    if (!webContents || typeof pfad !== 'string') return false;
    const liste = this.#pfade.get(webContents);
    const ablauf = liste ? liste.get(pfad) : undefined;
    if (ablauf === undefined) return false;
    if (this.#jetzt() > ablauf) {
      liste.delete(pfad);
      return false;
    }
    return true;
  }

  /**
   * Freigabeliste fuer den Preload: invoke = Manifest-invoke, push = Manifest-push plus die Pushes, die
   * VibeMind selbst schickt (router.pushKanaele), send = leer (Rowboats Oberflaeche sendet nie).
   */
  kanalListe() {
    const eigene = Array.isArray(this.#router.pushKanaele) ? this.#router.pushKanaele : [];
    return {
      invoke: [...this.invokeChannels],
      push: [...new Set([...manifest.push, ...eigene])],
      send: [],
    };
  }

  /**
   * Meldet den synchronen Zuhoerer fuer die Freigabeliste auf genau dieser Ansicht an (webContents.ipc, nicht
   * global). Muss vor dem Laden der Seite stehen, sonst bekommt der Preload keine Liste und sperrt alles.
   * Unterrahmen bekommen leere Listen. Liefert die Abmeldung.
   */
  ansichtAnmelden(webContents) {
    const zuhoerer = (event) => {
      event.returnValue = event && event.senderFrame === webContents.mainFrame
        ? this.kanalListe()
        : { invoke: [], push: [], send: [] };
    };
    // P6: Pfade aus getPathForFile, nur vom Hauptrahmen dieser Ansicht. returnValue immer setzen (sendSync wartet).
    const pfadZuhoerer = (event, pfad) => {
      event.returnValue = event && event.senderFrame === webContents.mainFrame
        ? this.#pfadMerken(webContents, pfad)
        : false;
    };
    webContents.ipc.on(KANAL_LISTE_KANAL, zuhoerer);
    webContents.ipc.on(PFAD_KANAL, pfadZuhoerer);
    return () => {
      webContents.ipc.removeListener(KANAL_LISTE_KANAL, zuhoerer);
      webContents.ipc.removeListener(PFAD_KANAL, pfadZuhoerer);
      this.#pfade.delete(webContents);
    };
  }

  /** Wurzel des Kerns einmal je Verbindung holen und fuer den Pfadschutz merken; Fehler sind still. */
  #wurzelHolen() {
    const verbindung = this.#verbindung;
    if (!verbindung) return;
    Promise.resolve()
      .then(() => this.#holeWurzel(verbindung))
      .then((root) => this.#schutz.setzeWurzel(root))
      .catch(() => {});
  }

  _oben() {
    this.#wurzelHolen();
    this.state = 'connected';
    this.reason = '';
    this.info = Object.freeze({
      preloadPath: this.preloadPath,
      rendererDist: this.rendererDist,
      zusatzArgumente: [...this.zusatzArgumente],
    });
    this.emit('connected', { invokeChannels: this.invokeChannels, preloadPath: this.preloadPath });
  }

  _unten(reason) {
    const war = this.connected;
    this.state = 'disconnected';
    this.reason = reason;
    this.info = null;
    if (war) {
      this._warn(`getrennt – ${reason}`);
      this.emit('disconnected', reason);
    }
  }

  _warn(text) {
    const fn = this.logger && typeof this.logger.warn === 'function' ? this.logger.warn : null;
    if (fn) fn.call(this.logger, `[RowboatDirekt] ${text}`);
  }
}

module.exports = {
  GRUND, KANAL_LISTE_KANAL, PFAD_KANAL, PRELOAD_PFAD, RowboatDirektClient, hakenArgument, nichtVerfuegbarFehler, standardRouter,
};
