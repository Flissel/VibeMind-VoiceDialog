/**
 * Rueckrufe des Rowboat-Kerns, die VibeMind als Client bedient (Plan 2026-12-04-rowboat-ohne-eigene-app,
 * 3.2, 3.3 A und 12.6, Paket P5a). Vorbild: createDesktopEventsClient in apps/main/src/server-host.ts des Forks.
 *
 *   registriereFaehigkeiten(verbindung, deps) -> { stop(), bindungen() }
 *     verbindung   P3-Verbindung (rowboat-direkt-verbindung.js); aufrufen VOR verbindung.start(), denn nur
 *                  vorher gesetzte Faehigkeiten stehen im hello.
 *     deps         shell { openExternal }, Notification (Electron-Klasse), fokus(), istFokussiert(),
 *                  sendePush(kanal, payload), spaceName(), produkt, http (node:http), timers, jetzt(),
 *                  loopbackTimeoutMs, logger. Alles einspritzbar, damit Tests nichts Echtes oeffnen.
 *
 * Angeboten: open-url, notifications, focus-client, loopback-bind, loopback-close.
 * loopback-bind lauscht auf 127.0.0.1 (danach richtet sich die Portwahl) und zusaetzlich auf ::1 desselben
 * Ports, wenn das geht (P5b, wie loopback-server.ts des Forks).
 * Absichtlich NICHT angeboten: browser-control, screen-pointer, text-insert. So sieht der Kern VibeMind als
 * nicht faehig und nimmt seinen eigenen Rueckweg (bzw. meldet „nicht verfuegbar“).
 */
const ANGEBOTEN = Object.freeze(['open-url', 'notifications', 'focus-client', 'loopback-bind', 'loopback-close']);
const NICHT_ANGEBOTEN = Object.freeze(['browser-control', 'screen-pointer', 'text-insert']);

const ERLAUBTE_SCHEMAS = new Set(['https:', 'http:', 'mailto:']);
const URL_MAX = 4096;
const TITEL_MAX = 120;
const KOPF_MAX = 60;
const TEXT_MAX = 500;
const STARTFRIST_MS = 60_000; // wie STARTUP_GRACE_MS in core/application/notification/service.ts
const ROWBOAT_URL = /^rowboat:\/\//i;

const LOOPBACK_HOST = '127.0.0.1';
// Wie loopback-server.ts: der Browser waehlt fuer localhost die Familie selbst (Happy Eyeballs). ::1 ist ein
// Zusatz auf dem schon gewaehlten Port; scheitert er (IPv6 aus, Port dort belegt), bleibt es bei IPv4.
const LOOPBACK_HOST_V6 = '::1';
const LOOPBACK_TIMEOUT_MS = 10 * 60_000;
const PORT_BEREICH = 10; // wie PORT_RANGE_SIZE in core/auth/loopback-server.ts
const BINDUNG_RE = /^[A-Za-z0-9_-]{1,128}$/;
const PFAD_RE = /^\/[A-Za-z0-9/_.~-]{0,199}$/;
const NACHLAUF_MS = 5000;

function kuerze(text, max) {
  const t = String(text);
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

/** Nur https/http/mailto, ohne Zugangsdaten; liefert die normalisierte Adresse. Meldungen ohne Adresse. */
function pruefeOeffnenUrl(roh) {
  if (typeof roh !== 'string' || !roh.trim() || roh.length > URL_MAX) throw new Error('open-url: keine gueltige Adresse');
  let url;
  try {
    url = new URL(roh.trim());
  } catch {
    throw new Error('open-url: keine gueltige Adresse');
  }
  if (!ERLAUBTE_SCHEMAS.has(url.protocol)) {
    throw new Error(`open-url: Schema ${kuerze(url.protocol, 24)} nicht erlaubt (nur https, http, mailto)`);
  }
  if (url.username || url.password) throw new Error('open-url: Zugangsdaten in der Adresse sind nicht erlaubt');
  return url.href;
}

function seite(titel, satz) {
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
    + `<title>${titel}</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:48px;color:#222}</style>`
    + `</head><body><h1>${titel}</h1><p>${satz}</p></body></html>`;
}
const SEITE_OK = seite('Anmeldung abgeschlossen', 'Dieses Fenster kann jetzt geschlossen werden.');
const SEITE_FEHLER = seite('Anmeldung nicht abgeschlossen', 'Bitte dieses Fenster schliessen und die Anmeldung in VibeMind erneut starten.');

function antworteSeite(res, ok) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    'x-content-type-options': 'nosniff',
  });
  res.end(ok ? SEITE_OK : SEITE_FEHLER);
}

function registriereFaehigkeiten(verbindung, deps = {}) {
  const shell = deps.shell;
  const NotificationKlasse = deps.Notification;
  const fokus = typeof deps.fokus === 'function' ? deps.fokus : () => {};
  const istFokussiert = typeof deps.istFokussiert === 'function' ? deps.istFokussiert : () => false;
  const sendePush = typeof deps.sendePush === 'function' ? deps.sendePush : () => {};
  const spaceName = typeof deps.spaceName === 'function' ? deps.spaceName : () => null;
  const produkt = typeof deps.produkt === 'string' && deps.produkt.trim() ? deps.produkt.trim() : 'VibeMind';
  const http = deps.http || require('node:http');
  const timers = deps.timers || { setTimeout, clearTimeout };
  const jetzt = typeof deps.jetzt === 'function' ? deps.jetzt : Date.now;
  const loopbackTimeoutMs = deps.loopbackTimeoutMs || LOOPBACK_TIMEOUT_MS;
  const logger = deps.logger || console;
  const gestartetUm = jetzt();

  const warn = (text) => {
    if (logger && typeof logger.warn === 'function') logger.warn(`[RowboatDirekt] ${text}`);
  };

  // ---------- open-url ----------

  async function oeffneUrl(payload) {
    const url = pruefeOeffnenUrl(payload && typeof payload === 'object' ? payload.url : undefined);
    if (!shell || typeof shell.openExternal !== 'function') throw new Error('open-url: nicht verfuegbar');
    await shell.openExternal(url);
    return { ok: true };
  }

  // ---------- notifications ----------

  const aktive = new Set(); // starke Verweise, sonst sammelt der GC die Benachrichtigung samt Klick-Handler ein

  async function benachrichtige(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const text = typeof p.message === 'string' ? p.message.trim() : '';
    if (!text) throw new Error('notifications: message fehlt');
    if (p.suppressDuringStartupGrace === true && jetzt() - gestartetUm < STARTFRIST_MS) return { ok: true };
    if (p.onlyWhenBackground === true && istFokussiert()) return { ok: true };
    if (!NotificationKlasse) return { ok: true };
    if (typeof NotificationKlasse.isSupported === 'function' && !NotificationKlasse.isSupported()) return { ok: true };

    let name = null;
    try {
      name = spaceName();
    } catch {
      name = null;
    }
    const kopf = kuerze(typeof name === 'string' && name.trim() ? name.trim() : produkt, KOPF_MAX);
    const titel = typeof p.title === 'string' && p.title.trim() ? `${kopf}: ${p.title.trim()}` : kopf;
    const link = typeof p.link === 'string' && p.link.length <= URL_MAX && ROWBOAT_URL.test(p.link) ? p.link : null;

    const n = new NotificationKlasse({ title: kuerze(titel, TITEL_MAX), body: kuerze(text, TEXT_MAX) });
    aktive.add(n);
    const frei = () => aktive.delete(n);
    n.on('click', () => {
      if (link) sendePush('app:openUrl', { url: link });
      fokus();
      frei();
    });
    n.on('close', frei);
    n.on('failed', frei);
    n.show();
    return { ok: true };
  }

  // ---------- focus-client ----------

  async function fokussiere() {
    fokus();
    return { ok: true };
  }

  // ---------- loopback-bind / loopback-close ----------

  const bindungen = new Map(); // bindingId -> { server, zwilling (::1 oder null), timer }

  function schliesseServer(server) {
    try {
      server.close();
    } catch {
      // schon zu
    }
    try {
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    } catch {
      // egal
    }
    // Vorverbindungen des Browsers ohne Anfrage spaeter kappen, wenn die letzte Seite raus ist
    const t = setTimeout(() => {
      try {
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      } catch {
        // egal
      }
    }, NACHLAUF_MS);
    if (t && typeof t.unref === 'function') t.unref();
  }

  function schliesse(bindingId) {
    const eintrag = bindungen.get(bindingId);
    if (!eintrag) return;
    bindungen.delete(bindingId);
    timers.clearTimeout(eintrag.timer);
    schliesseServer(eintrag.server);
    if (eintrag.zwilling) schliesseServer(eintrag.zwilling);
  }

  function handlerFuer(bindingId, port, callbackPath) {
    return (req, res) => {
      // Kein keep-alive: der Browser darf einen Socket dieser Bindung nicht fuer die naechste Anmeldung benutzen.
      res.setHeader('Connection', 'close');
      let url;
      try {
        url = new URL(req.url || '', `http://localhost:${port}`);
      } catch {
        url = null;
      }
      if (!req.url || !url) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }
      if (url.pathname !== callbackPath) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      Promise.resolve()
        .then(() => verbindung.rpc('oauth:deliverLoopbackCallback', { bindingId, url: url.toString() }))
        .then(
          (r) => antworteSeite(res, Boolean(r && typeof r === 'object' && r.accepted === true)),
          (err) => {
            warn(`Anmelde-Rueckkehr nicht zugestellt (${(err && (err.code || err.art)) || 'Fehler'})`);
            antworteSeite(res, false);
          },
        );
    };
  }

  function lausche(port, handler, host = LOOPBACK_HOST) {
    return new Promise((resolve, reject) => {
      const server = http.createServer(handler);
      const beiFehler = (err) => {
        server.removeListener('listening', beiBereit);
        try {
          server.close();
        } catch {
          // nie gelauscht
        }
        reject(err);
      };
      const beiBereit = () => {
        server.removeListener('error', beiFehler);
        server.on('error', (err) => warn(`Anmelde-Rueckkehrport ${host} ${port}: ${(err && err.code) || 'Fehler'}`));
        resolve(server);
      };
      server.once('error', beiFehler);
      server.once('listening', beiBereit);
      server.listen(port, host);
    });
  }

  /** ::1 auf demselben Port, nach bestem Bemuehen: null, wenn es nicht geht (kein Fehler). */
  async function lauscheV6(port, handler) {
    try {
      return await lausche(port, handler, LOOPBACK_HOST_V6);
    } catch (err) {
      warn(`Anmelde-Rueckkehrport ::1 ${port} nicht gebunden (${(err && err.code) || 'Fehler'}); weiter nur mit IPv4`);
      return null;
    }
  }

  async function binde(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const { bindingId, port, callbackPath } = p;
    const fallback = p.fallback === true;
    if (typeof bindingId !== 'string' || !BINDUNG_RE.test(bindingId)) throw new Error('loopback-bind: bindingId ungueltig');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('loopback-bind: port ungueltig');
    if (typeof callbackPath !== 'string' || !PFAD_RE.test(callbackPath)) throw new Error('loopback-bind: callbackPath ungueltig');

    schliesse(bindingId);
    const grenze = fallback ? Math.min(65535, port + PORT_BEREICH - 1) : port;
    for (let versuch = port; versuch <= grenze; versuch += 1) {
      let server;
      const handler = handlerFuer(bindingId, versuch, callbackPath);
      try {
        server = await lausche(versuch, handler);
      } catch (err) {
        const code = err && err.code;
        const belegt = code === 'EADDRINUSE' || code === 'EACCES';
        if (!fallback) throw new Error(`loopback-bind: Port ${port} ist nicht frei (${code || 'Fehler'})`);
        if (belegt && versuch < grenze) continue;
        throw new Error(`loopback-bind: kein freier Port von ${port} bis ${grenze}`);
      }
      const zwilling = await lauscheV6(versuch, handler);
      schliesse(bindingId); // falls waehrend des Wartens dieselbe Kennung neu gebunden wurde
      const timer = timers.setTimeout(() => schliesse(bindingId), loopbackTimeoutMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
      bindungen.set(bindingId, { server, zwilling, timer });
      return { port: versuch };
    }
    throw new Error(`loopback-bind: kein freier Port von ${port} bis ${grenze}`);
  }

  async function loese(payload) {
    const bindingId = payload && typeof payload === 'object' ? payload.bindingId : undefined;
    if (typeof bindingId !== 'string' || !BINDUNG_RE.test(bindingId)) throw new Error('loopback-close: bindingId ungueltig');
    schliesse(bindingId);
    return { ok: true };
  }

  verbindung.setzeFaehigkeit('open-url', oeffneUrl);
  verbindung.setzeFaehigkeit('notifications', benachrichtige);
  verbindung.setzeFaehigkeit('focus-client', fokussiere);
  verbindung.setzeFaehigkeit('loopback-bind', binde);
  verbindung.setzeFaehigkeit('loopback-close', loese);

  return {
    stop() {
      for (const id of [...bindungen.keys()]) schliesse(id);
      aktive.clear();
    },
    bindungen: () => [...bindungen.keys()],
  };
}

module.exports = { ANGEBOTEN, NICHT_ANGEBOTEN, pruefeOeffnenUrl, registriereFaehigkeiten };
