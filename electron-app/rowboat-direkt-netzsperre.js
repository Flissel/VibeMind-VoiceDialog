/**
 * Netzsperre der Rowboat-Sitzung im Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, Haertung nach P7).
 *
 * Im Direkt-Modus darf keine Anfrage aus der Rowboat-Ansicht (Partition persist:rowboat-embed) den Rechner
 * verlassen. Der Renderer holt sonst z. B. Roboto von fonts.googleapis.com. Erlaubt sind nur Schemas, die nie ins
 * Netz gehen:
 *   app:        Renderer-Build und app://workspace; den Workspace holt der HAUPTPROZESS mit Node-fetch beim Kern
 *               (rowboat-direkt-protokoll.js), nicht die Sitzung – die Sperre trifft ihn also nicht.
 *   data:, blob:, about:, devtools:
 *   chrome-extension://<PDF-Betrachter>  und  chrome://resources   nur, was Electrons eingebauter PDF-Betrachter
 *               (plugins: true) intern laedt; jede andere Erweiterung und jede andere chrome://-Seite bleibt gesperrt.
 * Alles andere wird abgebrochen: http, https, ws, wss, file, ftp und jedes unbekannte Schema (auch Loopback).
 *
 * Links, die der Nutzer anklickt, gehen weiter auf: setWindowOpenHandler und will-navigate (rowboat-manager.js)
 * reichen sie per shell.openExternal an den System-Browser, bevor eine Anfrage in dieser Sitzung entsteht.
 *
 * Log: eine kurze Zeile je gesperrter Herkunft (Schema://Host[:Port], bei anderen Schemas nur das Schema), nie Pfad
 * oder Query; hoechstens maxZeilenJeFenster Zeilen je Zeitfenster, Verschwiegenes wird spaeter als Zahl vermerkt.
 *
 * Eingehaengt wird die Sperre als Vorfilter des Rueckhalts (konzept-rahmen.js), weil eine Sitzung nur EINEN
 * onBeforeRequest-Hoerer hat. Nur registriereDirektProtokoll benutzt sie; der Embed-Weg bleibt unveraendert.
 */
const PDF_ERWEITERUNG = 'mhjfbmdgcfjbbpaeojofohoefgiehjai';
const ERLAUBTE_SCHEMAS = new Set(['app:', 'data:', 'blob:', 'about:', 'devtools:']);
const NETZ_SCHEMAS = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:']);
const HERKUNFT_MAX = 100;
const FENSTER_MS = 60_000;
const ZEILEN_JE_FENSTER = 5;
const HERKUENFTE_MAX = 200;
const WEITERE = 'weitere';
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/g;

function zerlege(url) {
  if (typeof url !== 'string' || !url) return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** true nur fuer Adressen, die nie ins Netz gehen (siehe oben). */
function anfrageErlaubt(url) {
  const u = zerlege(url);
  if (!u) return false;
  if (ERLAUBTE_SCHEMAS.has(u.protocol)) return true;
  if (u.protocol === 'chrome-extension:') return u.hostname === PDF_ERWEITERUNG;
  if (u.protocol === 'chrome:') return u.hostname === 'resources';
  return false;
}

/** Schema://Host[:Port] fuer Netz-Schemas, sonst nur das Schema; nie Pfad, Query, Fragment, Zugangsdaten. */
function herkunftFuerLog(url) {
  const u = zerlege(url);
  if (!u) return 'unlesbar';
  const roh = NETZ_SCHEMAS.has(u.protocol) ? `${u.protocol}//${u.host}` : u.protocol;
  return roh.replace(STEUERZEICHEN, '').slice(0, HERKUNFT_MAX);
}

/**
 * erzeugeNetzSperre({ logger, jetzt, fensterMs, maxZeilenJeFenster, maxHerkuenfte })
 *   sperren(details) -> true = abbrechen (details.url wie in webRequest.onBeforeRequest)
 *   gesperrt()       -> [{ herkunft, anzahl }] in der Reihenfolge des ersten Auftretens (Diagnose, Test)
 */
function erzeugeNetzSperre(opts = {}) {
  const logger = opts.logger || console;
  const jetzt = typeof opts.jetzt === 'function' ? opts.jetzt : Date.now;
  const fensterMs = Number.isInteger(opts.fensterMs) && opts.fensterMs > 0 ? opts.fensterMs : FENSTER_MS;
  const maxZeilen = Number.isInteger(opts.maxZeilenJeFenster) && opts.maxZeilenJeFenster > 0 ? opts.maxZeilenJeFenster : ZEILEN_JE_FENSTER;
  const maxHerkuenfte = Number.isInteger(opts.maxHerkuenfte) && opts.maxHerkuenfte > 0 ? opts.maxHerkuenfte : HERKUENFTE_MAX;
  const zaehler = new Map();
  let fensterStart = -Infinity;
  let zeilenImFenster = 0;
  let verschwiegen = 0;

  function melde(herkunft) {
    const t = jetzt();
    if (t - fensterStart >= fensterMs) {
      fensterStart = t;
      zeilenImFenster = 0;
    }
    if (zeilenImFenster >= maxZeilen) {
      verschwiegen += 1;
      return;
    }
    zeilenImFenster += 1;
    const zusatz = verschwiegen > 0 ? ` (dazu ${verschwiegen} weitere Herkuenfte ohne eigene Zeile)` : '';
    verschwiegen = 0;
    const fn = logger && typeof logger.warn === 'function' ? logger.warn : null;
    if (!fn) return;
    try {
      fn.call(logger, `[RowboatDirekt] Netzsperre: Anfrage nach ${herkunft} abgebrochen${zusatz}`);
    } catch {
      // ein kaputter Logger darf die Sperre nicht aufhalten
    }
  }

  function zaehle(herkunft) {
    if (zaehler.has(herkunft)) {
      zaehler.set(herkunft, zaehler.get(herkunft) + 1);
      return;
    }
    const eigene = [...zaehler.keys()].filter((k) => k !== WEITERE).length;
    if (eigene >= maxHerkuenfte) {
      zaehler.set(WEITERE, (zaehler.get(WEITERE) || 0) + 1);
      return;
    }
    zaehler.set(herkunft, 1);
    melde(herkunft);
  }

  return {
    sperren(details) {
      const url = details && typeof details === 'object' ? details.url : undefined;
      if (anfrageErlaubt(url)) return false;
      zaehle(herkunftFuerLog(url));
      return true;
    },
    gesperrt() {
      const liste = [...zaehler].filter(([k]) => k !== WEITERE).map(([herkunft, anzahl]) => ({ herkunft, anzahl }));
      if (zaehler.has(WEITERE)) liste.push({ herkunft: WEITERE, anzahl: zaehler.get(WEITERE) });
      return liste;
    },
  };
}

module.exports = { PDF_ERWEITERUNG, anfrageErlaubt, erzeugeNetzSperre, herkunftFuerLog };
