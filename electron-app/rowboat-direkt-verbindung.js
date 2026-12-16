/**
 * Direkte Verbindung des Electron-Hauptprozesses zu einem entfernten, kopflosen rowboat-server
 * (Fern-Modus, Plan 2026-12-04-rowboat-ohne-eigene-app, Abschnitte 3.1 und 12.5).
 *
 * CommonJS-Nachbau von packages/client (rpc.ts, events.ts) des Rowboat-Forks mit dem Paket `ws`.
 * Reine Verbindungslogik: keine Ansicht, kein Kanal-Routing, keine Verdrahtung in main.js.
 *
 * Protokoll (apps/server/src: server.ts, router.ts, ws-hub.ts):
 *   POST {base}/rpc/{kanal}   JSON, Kopf `authorization: Bearer <Owner-Token>`.
 *                             Fehler kommen als { error: { code, message } } mit HTTP-Status.
 *   GET  {base}/health        ohne Anmeldung: { ok, name:'rowboat-server', apiVersion, serverVersion }.
 *   WS   {base}/events        Token im Kopf `authorization`, nie in der URL. Erst `hello`
 *                             (sonst schliesst der Kern nach 5 s mit 4400), dann `welcome`,
 *                             danach `event`, `capability-request` und `error`. 4401 = Token falsch.
 *
 * API:
 *   const v = createRowboatDirektVerbindung({ baseUrl, token, clientName, clientVersion,
 *     fetch?, WebSocket?, timers?, logger?, zufall?, backoffMinMs?, backoffMaxMs?, welcomeTimeoutMs?,
 *     entschaerfe?, organisation? })   entschaerfe(text): Pfadschutz fuer Fehlertexte der Faehigkeiten (rowboat-direkt-pfadschutz.js)
 *                                      organisation(): Kurzname der aktiven Marke; bei jedem rpc neu gefragt und als
 *                                      Kopf `x-vibemind-organisation` mitgeschickt. Wirft der Rueckruf oder liefert er
 *                                      keinen Kurznamen (KURZNAME aus marken.js), fehlt der Kopf still (kein Log je
 *                                      Anfrage). /health und der WebSocket-Aufbau bekommen ihn nie.
 *   v.rpc(kanal, args, { timeoutMs })  -> Promise<Ergebnis>; Fehler: RowboatDirektFehler mit
 *        err.art in netz | zeit | auth | verboten | unbekannt | server, dazu err.status und err.code.
 *        `server` umfasst jede andere Nicht-OK-Antwort (5xx, aber auch 400/415); err.status trennt sie.
 *   v.gesundheit({ timeoutMs })        -> { ok, name, apiVersion, serverVersion }
 *   v.versionen()                      -> { serverVersion, apiVersion } (zuletzt bekannt, sonst null)
 *   v.setzeFaehigkeit(name, handler)   vor start(); nur so registrierte Faehigkeiten stehen im hello.
 *   v.start() / v.stop()               WS mit Wiederverbindung (exponentiell, gedeckelt, Zufallsanteil).
 *                                      Keine Wiederverbindung nach stop(), 4401 oder einem
 *                                      per HTTP 401/403 abgelehnten Upgrade (art auth).
 *   v.abonniereTurn(id) / v.kuendigeTurn(id)  Turn-Deltas; nach Wiederverbindung neu gesendet.
 *   v.verbunden                        true zwischen welcome und Trennung.
 *   Ereignisse: 'verbunden' ({ serverVersion, apiVersion, capabilities, wiederverbunden }),
 *               'getrennt' ({ grund: auth|gestoppt|server|protokoll|zeit|netz, code }),
 *               'ereignis' (kanal, payload), 'fehler' (RowboatDirektFehler).
 *
 * Das Token lebt nur in dieser Closure. Es steht in keiner Meldung, keinem Ereignis, keinem Log.
 */
const { EventEmitter } = require('node:events');

const { KURZNAME } = require('./marken');

const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
const WELCOME_TIMEOUT_MS = 10_000;
const RPC_TIMEOUT_MS = 15_000;
const HEALTH_TIMEOUT_MS = 3000;
const WS_OPEN = 1;
const KANAL_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]*$/;
const MELDUNG_MAX = 200;
const ORGANISATION_KOPF = 'x-vibemind-organisation';

class RowboatDirektFehler extends Error {
  constructor(art, message, { status = 0, code = art } = {}) {
    super(message);
    this.name = 'RowboatDirektFehler';
    this.art = art;
    this.status = status;
    this.code = code;
  }
}

/** Wartezeit vor Versuch `versuch` (0-basiert): min*2^versuch, gedeckelt, davon 50-100 %. */
function wartezeit(versuch, { minMs = BACKOFF_MIN_MS, maxMs = BACKOFF_MAX_MS, zufall = Math.random } = {}) {
  const basis = Math.min(maxMs, minMs * 2 ** Math.min(versuch, 30));
  return Math.round(basis * (0.5 + 0.5 * zufall()));
}

function artFuerStatus(status) {
  if (status === 401) return 'auth';
  if (status === 403) return 'verboten';
  if (status === 404) return 'unbekannt';
  return 'server';
}

function grundFuerClose(code) {
  if (code === 4401) return 'auth';
  if (code === 4400) return 'protokoll';
  if (code === 1001) return 'server';
  return 'netz';
}

function pruefeBasis(baseUrl) {
  if (typeof baseUrl !== 'string' || !/^https?:\/\//.test(baseUrl.trim())) {
    throw new Error('Rowboat-Direkt: baseUrl muss mit http:// oder https:// beginnen');
  }
  let teile;
  try {
    teile = new URL(baseUrl.trim());
  } catch {
    throw new Error('Rowboat-Direkt: baseUrl ist ungueltig');
  }
  if (teile.username || teile.password) throw new Error('Rowboat-Direkt: baseUrl darf keine Zugangsdaten enthalten');
  return baseUrl.trim().replace(/\/+$/, '');
}

function createRowboatDirektVerbindung(opts = {}) {
  const baseUrl = pruefeBasis(opts.baseUrl);
  if (typeof opts.token !== 'string' || !opts.token.trim()) throw new Error('Rowboat-Direkt: Token fehlt');
  const token = opts.token.trim();
  const clientName = opts.clientName || 'vibemind';
  const clientVersion = opts.clientVersion;
  const holeFetch = () => opts.fetch || globalThis.fetch;
  const timers = opts.timers || { setTimeout, clearTimeout };
  const logger = opts.logger || console;
  const zufall = opts.zufall || Math.random;
  const backoffMinMs = opts.backoffMinMs || BACKOFF_MIN_MS;
  const backoffMaxMs = opts.backoffMaxMs || BACKOFF_MAX_MS;
  const welcomeTimeoutMs = opts.welcomeTimeoutMs || WELCOME_TIMEOUT_MS;
  // Pfadschutz fuer Fehlertexte der Faehigkeiten (Antwort an den Kern); Vorgabe: unveraendert
  const entschaerfe = typeof opts.entschaerfe === 'function' ? opts.entschaerfe : (text) => text;
  // Aktive Marke fuer den Lauf des Agenten; nur rpc, je Anfrage neu gefragt
  const organisation = typeof opts.organisation === 'function' ? opts.organisation : null;
  const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/events`;
  const anzeige = new URL(baseUrl).origin;

  const v = new EventEmitter();
  const faehigkeiten = new Map();
  const abos = new Set();
  const laufendeRpc = new Set();
  let versionen = { serverVersion: null, apiVersion: null };
  let ws = null;
  let laeuft = false;
  let gesperrt = false; // nach 4401: kein Versuch mehr bis zum naechsten start()
  let verbunden = false;
  let jeVerbunden = false;
  let versuch = 0;
  let retryTimer = null;
  let welcomeTimer = null;

  const schwaerze = (text) => String(text).split(token).join('***');
  const log = (stufe, text) => {
    const fn = typeof logger[stufe] === 'function' ? logger[stufe] : logger.log;
    if (typeof fn === 'function') fn.call(logger, `[RowboatDirekt] ${schwaerze(text)}`);
  };
  const kurz = (text) => schwaerze(String(text).split('\n')[0]).slice(0, MELDUNG_MAX);
  const fehler = (art, text, extra) => new RowboatDirektFehler(art, kurz(text), extra);

  /** { 'x-vibemind-organisation': kurzname } oder {}; wirft nie und loggt nicht (sonst eine Zeile je Anfrage). */
  const organisationsKopf = () => {
    if (!organisation) return {};
    let kurzname;
    try {
      kurzname = organisation();
    } catch {
      return {};
    }
    return typeof kurzname === 'string' && KURZNAME.test(kurzname) ? { [ORGANISATION_KOPF]: kurzname } : {};
  };

  // ---------- HTTP ----------

  async function anfrage(pfad, init, timeoutMs) {
    const controller = new AbortController();
    const eintrag = { controller, gestoppt: false };
    laufendeRpc.add(eintrag);
    let abgelaufen = false;
    const timer = timers.setTimeout(() => {
      abgelaufen = true;
      controller.abort();
    }, timeoutMs);
    try {
      let res;
      let text;
      try {
        res = await holeFetch()(`${baseUrl}${pfad}`, { ...init, signal: controller.signal });
        text = await res.text();
      } catch (err) {
        if (eintrag.gestoppt) throw fehler('netz', 'Verbindung gestoppt', { code: 'gestoppt' });
        if (abgelaufen) throw fehler('zeit', `keine Antwort von ${anzeige} in ${timeoutMs} ms`);
        const ursache = (err && err.cause && err.cause.code) || (err && err.code) || (err && err.message) || 'Fehler';
        throw fehler('netz', `${anzeige} nicht erreichbar (${ursache})`);
      }
      let body = null;
      let istJson = true;
      if (text.length > 0) {
        try {
          body = JSON.parse(text);
        } catch {
          istJson = false;
        }
      }
      return { res, body, istJson };
    } finally {
      timers.clearTimeout(timer);
      laufendeRpc.delete(eintrag);
    }
  }

  v.rpc = async function rpc(kanal, args, { timeoutMs = RPC_TIMEOUT_MS } = {}) {
    if (typeof kanal !== 'string' || !KANAL_RE.test(kanal)) {
      throw fehler('unbekannt', `ungueltiger Kanalname ${JSON.stringify(String(kanal)).slice(0, 80)}`, { code: 'invalid_channel' });
    }
    const { res, body, istJson } = await anfrage(`/rpc/${kanal}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...organisationsKopf() },
      body: JSON.stringify(args === undefined ? null : args),
    }, timeoutMs);
    if (!res.ok) {
      const serverFehler = body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error : {};
      const art = artFuerStatus(res.status);
      const code = typeof serverFehler.code === 'string' ? serverFehler.code : art;
      const text = typeof serverFehler.message === 'string' ? serverFehler.message : `rpc ${kanal} mit Status ${res.status}`;
      throw fehler(art, text, { status: res.status, code });
    }
    if (!istJson) throw fehler('server', `rpc ${kanal}: Antwort ist kein JSON`, { status: res.status, code: 'bad_response' });
    return body;
  };

  v.gesundheit = async function gesundheit({ timeoutMs = HEALTH_TIMEOUT_MS } = {}) {
    // /health ist im Kern absichtlich ohne Anmeldung; das Token geht hier gar nicht erst mit.
    const { res, body } = await anfrage('/health', { method: 'GET' }, timeoutMs);
    if (!res.ok || !body || body.name !== 'rowboat-server') {
      throw fehler('server', `${anzeige} antwortet nicht als rowboat-server (Status ${res.status})`, { status: res.status, code: 'not_rowboat' });
    }
    versionen = { serverVersion: body.serverVersion ?? null, apiVersion: body.apiVersion ?? null };
    return { ok: body.ok === true, name: body.name, apiVersion: body.apiVersion, serverVersion: body.serverVersion };
  };

  v.versionen = () => ({ ...versionen });

  // ---------- WebSocket ----------

  const sende = (sock, nachricht) => {
    if (!sock || sock.readyState !== WS_OPEN) return false;
    try {
      sock.send(JSON.stringify(nachricht));
      return true;
    } catch (err) {
      log('warn', `Senden fehlgeschlagen (${(err && err.message) || 'Fehler'})`);
      return false;
    }
  };

  const raeumeTimerAb = () => {
    if (retryTimer) timers.clearTimeout(retryTimer);
    if (welcomeTimer) timers.clearTimeout(welcomeTimer);
    retryTimer = null;
    welcomeTimer = null;
  };

  const plane = () => {
    if (!laeuft || gesperrt || retryTimer) return;
    const ms = wartezeit(versuch, { minMs: backoffMinMs, maxMs: backoffMaxMs, zufall });
    versuch += 1;
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      verbinde();
    }, ms);
    return ms;
  };

  async function beantworte(sock, msg) {
    const handler = faehigkeiten.get(msg.capability);
    const antworte = (ok, result, error) => {
      if (msg.fireAndForget) return;
      const nachricht = { type: 'capability-response', id: msg.id, ok };
      if (ok && result !== undefined) nachricht.result = result;
      if (!ok) nachricht.error = error;
      if (!sende(sock, nachricht) && ok) {
        // z.B. Ergebnis nicht als JSON darstellbar: dem Kern trotzdem antworten
        sende(sock, { type: 'capability-response', id: msg.id, ok: false, error: 'Ergebnis nicht sendbar' });
      }
    };
    if (!handler) {
      antworte(false, undefined, kurz(`Faehigkeit '${msg.capability}' nicht vorhanden`));
      return;
    }
    try {
      antworte(true, await handler(msg.payload));
    } catch (err) {
      let text = kurz((err && err.message) || err || 'Fehler');
      try {
        text = String(entschaerfe(text));
      } catch {
        text = 'Fehler';
      }
      log('warn', `Faehigkeit ${msg.capability} fehlgeschlagen: ${text}`);
      antworte(false, undefined, text || 'Fehler');
    }
  }

  function verbinde() {
    if (!laeuft || gesperrt) return;
    const WebSocketKlasse = opts.WebSocket || require('ws');
    let sock;
    try {
      sock = new WebSocketKlasse(wsUrl, { headers: { authorization: `Bearer ${token}` } });
    } catch (err) {
      log('warn', `WebSocket nicht anlegbar (${(err && err.message) || 'Fehler'})`);
      plane();
      return;
    }
    ws = sock;

    sock.on('open', () => {
      if (ws !== sock) return;
      sende(sock, {
        type: 'hello',
        v: 1,
        client: clientVersion === undefined ? { name: clientName } : { name: clientName, version: clientVersion },
        capabilities: [...faehigkeiten.keys()],
      });
      welcomeTimer = timers.setTimeout(() => {
        welcomeTimer = null;
        if (ws !== sock || verbunden) return;
        log('warn', `kein welcome von ${anzeige} in ${welcomeTimeoutMs} ms`);
        sock.zeitUeberschritten = true;
        sock.terminate();
      }, welcomeTimeoutMs);
    });

    sock.on('message', (data) => {
      if (ws !== sock) return;
      let msg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'welcome') {
        if (welcomeTimer) timers.clearTimeout(welcomeTimer);
        welcomeTimer = null;
        versionen = { serverVersion: msg.serverVersion ?? null, apiVersion: msg.apiVersion ?? null };
        versuch = 0;
        verbunden = true;
        for (const turnId of abos) sende(sock, { type: 'subscribe', topic: 'turn-deltas', turnId });
        const info = {
          serverVersion: versionen.serverVersion,
          apiVersion: versionen.apiVersion,
          capabilities: Array.isArray(msg.capabilities) ? msg.capabilities : [],
          wiederverbunden: jeVerbunden,
        };
        jeVerbunden = true;
        log('info', `verbunden mit ${anzeige} (Kern ${info.serverVersion}, API ${info.apiVersion})`);
        v.emit('verbunden', info);
      } else if (msg.type === 'event' && typeof msg.channel === 'string') {
        v.emit('ereignis', msg.channel, msg.payload);
      } else if (msg.type === 'capability-request' && typeof msg.id === 'string' && typeof msg.capability === 'string') {
        void beantworte(sock, msg);
      } else if (msg.type === 'error') {
        const err = fehler('server', `Kern meldet ${msg.code || 'Fehler'}: ${msg.message || ''}`, { code: typeof msg.code === 'string' ? msg.code : 'server' });
        log('warn', err.message);
        v.emit('fehler', err);
      }
    });

    // Upgrade schon per HTTP abgelehnt (Kern oder Proxy davor). Mit diesem Zuhoerer bricht `ws` den
    // Handschlag nicht selbst ab, darum terminate(); danach kommt close (1006). 401/403 = wie 4401.
    sock.on('unexpected-response', (_req, res) => {
      const status = res && res.statusCode;
      if (res && typeof res.resume === 'function') res.resume();
      if (ws === sock && (status === 401 || status === 403)) sock.authStatus = status;
      else if (ws === sock) log('warn', `WebSocket-Upgrade abgelehnt (HTTP ${status})`);
      try {
        sock.terminate();
      } catch {
        // schon zu
      }
    });

    sock.on('error', (err) => {
      if (ws !== sock) return;
      if (sock.authStatus) return; // Folge des Abbruchs oben, kein eigener Fehler
      log('warn', `WebSocket-Fehler (${(err && (err.code || err.message)) || 'Fehler'})`);
    });

    sock.on('close', (code) => {
      if (ws !== sock) return; // veralteter Socket nach stop()/start()
      ws = null;
      if (welcomeTimer) timers.clearTimeout(welcomeTimer);
      welcomeTimer = null;
      const war = verbunden;
      verbunden = false;
      const grund = sock.authStatus ? 'auth' : sock.zeitUeberschritten ? 'zeit' : grundFuerClose(code);
      if (grund === 'auth') {
        gesperrt = true;
        raeumeTimerAb();
        const status = sock.authStatus || 401;
        log('warn', `${anzeige} lehnt das Token ab (${sock.authStatus ? `HTTP ${status}` : code}); keine Wiederverbindung`);
        v.emit('getrennt', { grund, code });
        v.emit('fehler', fehler('auth', `Anmeldung bei ${anzeige} abgelehnt`, { status, code: status === 403 ? 'forbidden' : 'unauthorized' }));
        return;
      }
      const ms = plane();
      if (war) {
        log('warn', `getrennt von ${anzeige} (${grund}, ${code})`);
        v.emit('getrennt', { grund, code });
      } else {
        v.emit('fehler', fehler(grund === 'netz' ? 'netz' : 'server', `Verbindung zu ${anzeige} fehlgeschlagen (${grund}, ${code}); naechster Versuch in ${ms} ms`, { code: grund }));
      }
    });
  }

  v.start = function start() {
    if (laeuft) return;
    laeuft = true;
    gesperrt = false;
    versuch = 0;
    verbinde();
  };

  v.stop = function stop() {
    const war = verbunden;
    laeuft = false;
    raeumeTimerAb();
    const sock = ws;
    ws = null;
    verbunden = false;
    if (sock) {
      try {
        sock.terminate();
      } catch {
        // schon zu
      }
    }
    for (const eintrag of laufendeRpc) {
      eintrag.gestoppt = true;
      eintrag.controller.abort();
    }
    if (war) {
      log('info', `Verbindung zu ${anzeige} gestoppt`);
      v.emit('getrennt', { grund: 'gestoppt', code: null });
    }
  };

  v.abonniereTurn = function abonniereTurn(turnId) {
    if (typeof turnId !== 'string' || !turnId || abos.has(turnId)) return;
    abos.add(turnId);
    if (verbunden) sende(ws, { type: 'subscribe', topic: 'turn-deltas', turnId });
  };

  v.kuendigeTurn = function kuendigeTurn(turnId) {
    if (!abos.delete(turnId)) return;
    if (verbunden) sende(ws, { type: 'unsubscribe', topic: 'turn-deltas', turnId });
  };

  v.setzeFaehigkeit = function setzeFaehigkeit(name, handler) {
    if (laeuft) throw new Error('Rowboat-Direkt: Faehigkeiten nur vor start() setzen (sie stehen im hello)');
    if (typeof name !== 'string' || !name) throw new Error('Rowboat-Direkt: Faehigkeit braucht einen Namen');
    if (handler == null) faehigkeiten.delete(name);
    else if (typeof handler === 'function') faehigkeiten.set(name, handler);
    else throw new Error('Rowboat-Direkt: Handler muss eine Funktion sein');
  };

  Object.defineProperty(v, 'verbunden', { get: () => verbunden, enumerable: true });
  return v;
}

module.exports = { RowboatDirektFehler, createRowboatDirektVerbindung, wartezeit };
