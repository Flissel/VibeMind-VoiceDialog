/**
 * Schalter VIBEMIND_ROWBOAT_MODUS=embed|direkt und Aufbau des Rowboat-Stapels
 * (Plan 2026-12-04-rowboat-ohne-eigene-app, Stufen 1 bis 3 in Abschnitt 6, Paket P6).
 *
 *   waehleModus(env, pruefungen)  -> { modus, nutzbar, hinweise, partition, origin }
 *       Nur der Wert „direkt“ (ohne Gross/klein, ohne Leerraum) schaltet um; alles andere ist embed (Vorgabe).
 *       Im Direkt-Modus laufen die (billigen, synchronen) Pruefungen. Schlagen sie fehl, BLEIBT der Modus direkt
 *       (Rueckfall a): VibeMind zeigt den Grund als Hinweis in der Rowboat-Flaeche und startet die Embed-App nicht.
 *   baueRowboatStapel(wahl, deps) -> { modus, client, wissensHtml, space, wechsleSpace(), neuVerbinden(), stop() }
 *       embed:  RowboatEmbedClient + registerAppProtocol + start (wie bisher in main.js)
 *       direkt: RowboatDirektClient mit Datei-Kanaelen (dialog, shell, Temp, Fenster, PDF), Rueckrufen des Kerns,
 *               Space-Haken, registriereDirektProtokoll auf derselben Partition (mit Netzsperre: nichts aus der
 *               Ansicht verlaesst den Rechner, rowboat-direkt-netzsperre.js), start. Kein Embed-Teil.
 *               deps.organisation (() => Kurzname der aktiven Marke) geht an den Client und von dort an die Verbindung.
 *   starteDirektPruefungen(...)   Startpruefungen der Stufe 3: laufende Embed-App (nur melden, nichts beenden),
 *                                 Gesundheit beim Start und alle 30 s, Versionsvergleich (nur Warnung).
 *
 * Partition (persist:rowboat-embed) und Herkunft (app://-) sind in beiden Modi gleich: Entwuerfe, zuletzt offener
 * Chat und Einstellungen im Browser-Speicher ueberstehen den Wechsel in beide Richtungen.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { APP_PARTITION } = require('./rowboat-embed-view');
const { GRUND } = require('./rowboat-direkt-client');
const { fernDateiPfad } = require('./rowboat-direkt-konfig');
const { erzeugeNetzSperre } = require('./rowboat-direkt-netzsperre');
const { rendererDistPfad } = require('./rowboat-direkt-protokoll');
const {
  PRODUKT, ROWBOAT_SPACES, SPACE_AGENTEN, STANDARD_SPACE, hakenFuerSpace, istSpace, naechsterSpace,
} = require('./rowboat-spaces');

const MODUS_ENV = 'VIBEMIND_ROWBOAT_MODUS';
const MODUS = Object.freeze({ EMBED: 'embed', DIREKT: 'direkt' });
const ROWBOAT_PARTITION = APP_PARTITION;
const ROWBOAT_ORIGIN = 'app://-';
const GESUNDHEIT_INTERVALL_MS = 30_000;
const WISSENS_HTML_MAX = 500;
const PDF_PARTITION = 'vibemind-rowboat-pdf'; // ohne persist: -> nur im Speicher

// ---------- Schalter ----------

function leseModus(env = process.env) {
  const roh = env && typeof env[MODUS_ENV] === 'string' ? env[MODUS_ENV].trim().toLowerCase() : '';
  return roh === MODUS.DIREKT ? MODUS.DIREKT : MODUS.EMBED;
}

/** Billige Pruefungen fuer den Direkt-Modus: nur ob Fern-Datei und Renderer-Build da sind, ohne Inhalt zu lesen. */
function standardPruefungen({ env = process.env, existsSync = fs.existsSync } = {}) {
  return {
    fernDatei: () => (existsSync(fernDateiPfad(env)) ? null : GRUND.KEINE_FERN_DATEI),
    rendererBuild: () => {
      const dist = rendererDistPfad({ env });
      return dist && path.isAbsolute(dist) && existsSync(path.join(dist, 'index.html')) ? null : GRUND.KEIN_RENDERER;
    },
  };
}

function waehleModus(env = process.env, pruefungen = {}) {
  const roh = env && typeof env[MODUS_ENV] === 'string' ? env[MODUS_ENV].trim() : '';
  const modus = leseModus(env);
  const hinweise = [];
  if (roh && modus === MODUS.EMBED && roh.toLowerCase() !== MODUS.EMBED) {
    hinweise.push(`${MODUS_ENV}=${roh.slice(0, 20)} ist unbekannt; Rowboat laeuft im Modus embed`);
  }
  let nutzbar = null;
  if (modus === MODUS.DIREKT) {
    nutzbar = true;
    for (const pruefe of Object.values(pruefungen || {})) {
      if (typeof pruefe !== 'function') continue;
      let grund;
      try {
        grund = pruefe();
      } catch (err) {
        grund = (err && err.message) || 'Pruefung gescheitert';
      }
      if (grund) {
        nutzbar = false;
        hinweise.push(String(grund));
      }
    }
  }
  return { modus, nutzbar, hinweise, partition: ROWBOAT_PARTITION, origin: ROWBOAT_ORIGIN };
}

// ---------- Hilfen fuer den Direkt-Stapel ----------

/**
 * export:note als PDF: verstecktes Fenster ohne Preload, mit Sandbox, ohne JavaScript, in einer fluechtigen
 * Partition. Die Seite kommt als Temp-Datei (keine Laengengrenze wie bei data:-Adressen) und wird danach geloescht.
 */
function erzeugePdfDrucker({ BrowserWindow, tempVerzeichnis = () => os.tmpdir(), fsp = fs.promises } = {}) {
  return async function druckePdf(html) {
    const datei = path.join(tempVerzeichnis(), `vibemind-rowboat-pdf-${crypto.randomBytes(6).toString('hex')}.html`);
    await fsp.writeFile(datei, String(html), { encoding: 'utf8', flag: 'wx' });
    let fenster = null;
    try {
      fenster = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          webviewTag: false,
          partition: PDF_PARTITION,
        },
      });
      await fenster.loadFile(datei);
      return await fenster.webContents.printToPDF({ printBackground: true });
    } finally {
      if (fenster && !(typeof fenster.isDestroyed === 'function' && fenster.isDestroyed())) fenster.destroy();
      await fsp.rm(datei, { force: true }).catch(() => {});
    }
  };
}

/** Adressen, die der Kern als Wissens-HTML (CSP mit sandbox) ausgeliefert hat; fuer die Navigationssperre. */
function erzeugeWissensHtmlRegister({ max = WISSENS_HTML_MAX } = {}) {
  const gesehen = new Set();
  const schluessel = (url) => {
    if (typeof url !== 'string' || !url) return null;
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol !== 'app:' || u.host.toLowerCase() !== 'workspace') return null;
    return `app://workspace${u.pathname}`;
  };
  return {
    melden(url) {
      const k = schluessel(url);
      if (!k) return;
      gesehen.delete(k);
      gesehen.add(k);
      while (gesehen.size > max) gesehen.delete(gesehen.values().next().value);
    },
    enthaelt(url) {
      const k = schluessel(url);
      return k !== null && gesehen.has(k);
    },
  };
}

/** Version des Renderer-Builds: <dist>/version.json, sonst package.json neben dem Build; sonst null. */
function leseRendererVersion(dist, { readFileSync = fs.readFileSync } = {}) {
  if (typeof dist !== 'string' || !dist) return null;
  for (const datei of [path.join(dist, 'version.json'), path.join(dist, '..', 'package.json')]) {
    try {
      const v = JSON.parse(readFileSync(datei, 'utf8')).version;
      if (typeof v === 'string' && v.trim() && v.length <= 64) return v.trim();
    } catch {
      // naechste Quelle
    }
  }
  return null;
}

// ---------- Stapel ----------

function baueRowboatStapel(wahl, deps = {}) {
  const logger = deps.logger || console;
  const gemeinsam = { partition: ROWBOAT_PARTITION, origin: ROWBOAT_ORIGIN };

  if (!wahl || wahl.modus !== MODUS.DIREKT) {
    // Wie bisher in main.js: Verbindung zur laufenden Rowboat-App (start_desktop.py --embed); voice startet sie nicht.
    const Embed = deps.RowboatEmbedClient || require('./rowboat-embed-client').RowboatEmbedClient;
    const registrieren = deps.registerAppProtocol || require('./rowboat-embed-view').registerAppProtocol;
    const client = new Embed({ logger });
    registrieren(deps.session, client);
    client.start();
    return {
      modus: MODUS.EMBED,
      client,
      ...gemeinsam,
      wissensHtml: null,
      space: null,
      rendererVersion: null,
      wechsleSpace: (gewuenscht) => ({
        space: null,
        neuLaden: false,
        ...(gewuenscht ? { fehler: 'Die Space-Wahl gibt es nur im Direkt-Modus' } : {}),
      }),
      neuVerbinden() {},
      stop: () => client.stop(),
    };
  }

  const el = deps.electron || {};
  const Direkt = deps.RowboatDirektClient || require('./rowboat-direkt-client').RowboatDirektClient;
  const protokoll = deps.registriereDirektProtokoll || require('./rowboat-direkt-protokoll').registriereDirektProtokoll;
  const dateiKanaele = deps.erzeugeDateiKanaele || require('./rowboat-direkt-dateien').erzeugeDateiKanaele;
  const faehigkeiten = deps.registriereFaehigkeiten || require('./rowboat-direkt-faehigkeiten').registriereFaehigkeiten;
  const agenten = deps.agenten || SPACE_AGENTEN;

  const rendererDist = deps.rendererDist !== undefined ? deps.rendererDist : rendererDistPfad();
  const rendererVersion = deps.rendererVersion !== undefined ? deps.rendererVersion : leseRendererVersion(rendererDist);
  const wissensHtml = erzeugeWissensHtmlRegister();
  let space = istSpace(deps.startSpace) ? deps.startSpace : STANDARD_SPACE;

  const tempVerzeichnis = () => (el.app && typeof el.app.getPath === 'function' ? el.app.getPath('temp') : os.tmpdir());
  const druckePdf = deps.druckePdf || (el.BrowserWindow ? erzeugePdfDrucker({ BrowserWindow: el.BrowserWindow, tempVerzeichnis }) : undefined);
  const dateien = dateiKanaele({
    dialog: el.dialog,
    shell: el.shell,
    tempVerzeichnis,
    fenster: typeof deps.fenster === 'function' ? deps.fenster : () => null,
    druckePdf,
    logger,
  });

  const client = new Direkt({
    routerOptionen: { ...dateien, rendererVersion },
    faehigkeiten: (verbindung, haken) => faehigkeiten(verbindung, {
      shell: el.shell,
      Notification: el.Notification,
      fokus: deps.fokus,
      istFokussiert: deps.istFokussiert,
      spaceName: () => ROWBOAT_SPACES[space].name,
      produkt: PRODUKT,
      logger,
      ...haken,
    }),
    haken: hakenFuerSpace(space, { agenten }),
    rendererDist,
    clientVersion: el.app && typeof el.app.getVersion === 'function' ? el.app.getVersion() : undefined,
    // aktive Marke: Kopf x-vibemind-organisation je rpc an den Rowboat-Kern
    organisation: deps.organisation,
    logger,
  });

  // Nichts aus der Rowboat-Ansicht verlaesst den Rechner (nur Direkt-Modus; der Embed-Weg oben bleibt unveraendert).
  const netzSperre = (deps.erzeugeNetzSperre || erzeugeNetzSperre)({ logger });
  protokoll(deps.session, {
    rendererDist: client.rendererDist,
    zugang: () => client.workspaceZugang(),
    beiWissensHtml: (url) => wissensHtml.melden(url),
    netzSperre,
    logger,
  });
  client.start();

  return {
    modus: MODUS.DIREKT,
    client,
    ...gemeinsam,
    wissensHtml,
    netzSperre,
    rendererVersion,
    get space() {
      return space;
    },
    /** show-rowboat(spaceId?): neuer Haken nur bei anderem bekanntem Space; die Ansicht baut der Aufrufer neu. */
    wechsleSpace(gewuenscht) {
      const entscheidung = naechsterSpace(space, gewuenscht);
      if (entscheidung.neuLaden) {
        space = entscheidung.space;
        client.setzeHaken(hakenFuerSpace(space, { agenten }));
      }
      return entscheidung;
    },
    /** „Erneut verbinden“: Fassade stoppen und neu starten (liest die Fern-Datei neu). Startet keinen Prozess. */
    neuVerbinden() {
      client.stop();
      client.start();
    },
    stop: () => client.stop(),
  };
}

/**
 * show-rowboat(spaceId?) in main.js: ohne Id bleibt der Space; ein anderer bekannter Space setzt den Haken neu und
 * baut die Ansicht neu (der Renderer liest window.vibemind nur einmal). Unbekanntes und Embed: nur Log.
 */
function rowboatSpaceWaehlen({ stapel, manager, spaceId, logger = console } = {}) {
  if (!stapel || typeof stapel.wechsleSpace !== 'function') return null;
  const entscheidung = stapel.wechsleSpace(spaceId);
  if (entscheidung.fehler) {
    if (logger && typeof logger.warn === 'function') logger.warn(`[Rowboat] ${entscheidung.fehler}`);
  } else if (entscheidung.neuLaden && manager && typeof manager.neuAufbauen === 'function') {
    manager.neuAufbauen();
  }
  return entscheidung;
}

// ---------- Startpruefungen (Stufe 3) ----------

const EMBED_PROZESS = /^rowboat(\.exe)?$/i;

/** Namen aus `tasklist /FO CSV /NH` (Windows) oder `ps -A -o comm=` (sonst). */
function parseProzessListe(text) {
  const namen = [];
  for (const zeile of String(text || '').split(/\r?\n/)) {
    const z = zeile.trim();
    if (!z) continue;
    if (z.startsWith('"')) {
      const ende = z.indexOf('"', 1);
      if (ende > 1) namen.push(z.slice(1, ende));
    } else {
      const teile = z.split(/[\\/]/);
      namen.push(teile[teile.length - 1]);
    }
  }
  return namen;
}

function embedProzessGefunden(namen) {
  return Array.isArray(namen) && namen.some((n) => typeof n === 'string' && EMBED_PROZESS.test(n.trim()));
}

/** Billige Prozessliste (nur lesen, nie beenden). */
function standardProzessListe({ execFile = require('node:child_process').execFile, plattform = process.platform } = {}) {
  const [befehl, argumente] = plattform === 'win32' ? ['tasklist', ['/FO', 'CSV', '/NH']] : ['ps', ['-A', '-o', 'comm=']];
  return new Promise((resolve, reject) => {
    execFile(befehl, argumente, { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(parseProzessListe(stdout));
    });
  });
}

const TEXT = Object.freeze({
  EMBED_LAEUFT: 'Die Rowboat-Embed-App läuft noch. VibeMind nutzt im Direkt-Modus nur den Rowboat-Kern; '
    + 'bitte die Embed-App beenden, sonst arbeiten zwei Oberflächen womöglich auf verschiedenen Wissensständen.',
  UNERREICHBAR: 'Der Rowboat-Kern ist gerade nicht erreichbar.',
});

/**
 * starteDirektPruefungen({ client, prozessListe, rendererVersion, intervallMs, timers, logger, melde, aktiv })
 *   melde(art, text|null)  art 'embed-prozess' | 'gesundheit'; null nimmt den Hinweis zurueck
 *   aktiv()                nur solange es die Ansicht gibt, fragt der 30-s-Takt den Kern
 * Liefert { bereit (Promise der Startpruefung), pruefeGesundheit(), stop() }.
 */
function starteDirektPruefungen(opts = {}) {
  const client = opts.client;
  const prozessListe = typeof opts.prozessListe === 'function' ? opts.prozessListe : () => standardProzessListe();
  const rendererVersion = typeof opts.rendererVersion === 'string' && opts.rendererVersion ? opts.rendererVersion : null;
  const intervallMs = Number.isInteger(opts.intervallMs) && opts.intervallMs > 0 ? opts.intervallMs : GESUNDHEIT_INTERVALL_MS;
  const timers = opts.timers || { setInterval, clearInterval };
  const logger = opts.logger || console;
  const aktiv = typeof opts.aktiv === 'function' ? opts.aktiv : () => true;
  const meldeRoh = typeof opts.melde === 'function' ? opts.melde : () => {};
  let gestoppt = false;
  let versionGewarnt = false;
  let laufend = null;

  const melde = (art, text) => {
    if (gestoppt) return;
    try {
      meldeRoh(art, text);
    } catch {
      // ein Hinweis darf die Pruefung nicht abbrechen
    }
  };
  const warn = (text) => {
    if (logger && typeof logger.warn === 'function') logger.warn(`[RowboatDirekt] ${text}`);
  };

  function vergleicheVersion(serverVersion) {
    if (versionGewarnt || !rendererVersion || typeof serverVersion !== 'string' || !serverVersion) return;
    if (serverVersion === rendererVersion) return;
    versionGewarnt = true;
    warn(`Versionen verschieden: Renderer-Build ${rendererVersion}, Kern ${serverVersion.slice(0, 64)} (nur Hinweis)`);
  }

  async function einmalGesundheit() {
    let antwort;
    try {
      antwort = await client.gesundheit();
    } catch {
      antwort = { ok: false };
    }
    if (antwort && antwort.ok === true) {
      melde('gesundheit', null);
      vergleicheVersion(antwort.serverVersion);
      return;
    }
    if (antwort && antwort.ohneVerbindung) {
      // Fern-Datei oder Build fehlen: die Statuskarte zeigt schon den Grund der Fassade
      melde('gesundheit', null);
      return;
    }
    warn('Gesundheitspruefung: Rowboat-Kern nicht erreichbar');
    melde('gesundheit', TEXT.UNERREICHBAR);
  }

  function pruefeGesundheit() {
    if (gestoppt) return Promise.resolve();
    if (!laufend) laufend = einmalGesundheit().finally(() => { laufend = null; });
    return laufend;
  }

  async function pruefeEmbedProzess() {
    let namen;
    try {
      namen = await prozessListe();
    } catch {
      return; // ohne Prozessliste keine Aussage
    }
    if (embedProzessGefunden(namen)) {
      warn('Embed-App laeuft noch neben dem Direkt-Modus (nichts beendet)');
      melde('embed-prozess', TEXT.EMBED_LAEUFT);
    }
  }

  const takt = timers.setInterval(() => (aktiv() ? pruefeGesundheit() : Promise.resolve()), intervallMs);
  if (takt && typeof takt.unref === 'function') takt.unref();
  const bereit = Promise.all([pruefeEmbedProzess(), pruefeGesundheit()]).then(() => undefined);

  return {
    bereit,
    pruefeGesundheit,
    stop() {
      gestoppt = true;
      timers.clearInterval(takt);
    },
  };
}

module.exports = {
  GESUNDHEIT_INTERVALL_MS,
  MODUS,
  MODUS_ENV,
  ROWBOAT_ORIGIN,
  ROWBOAT_PARTITION,
  TEXT,
  baueRowboatStapel,
  embedProzessGefunden,
  erzeugePdfDrucker,
  erzeugeWissensHtmlRegister,
  leseModus,
  leseRendererVersion,
  parseProzessListe,
  rowboatSpaceWaehlen,
  standardProzessListe,
  standardPruefungen,
  starteDirektPruefungen,
  waehleModus,
};
