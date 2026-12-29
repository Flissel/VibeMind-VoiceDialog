/**
 * Schliesst die Rowboat-Ansicht an den Einbettungszugang an
 * (Spec vibemind-os 2026-10-17-rowboat-einbettung, Abschnitte 3 und 4).
 *
 * - Rowboats eigener Preload ruft ipcRenderer.invoke(channel); die Handler sitzen nur auf dieser
 *   Ansicht (webContents.ipc), kollidieren also nie mit den Kanaelen der voice-App.
 * - app:// (Oberflaeche, Workspace-Dateien, Vorschauen) laeuft in der eigenen Sitzung
 *   APP_PARTITION und wird hier im Hauptprozess mit dem Token weitergeleitet.
 */
const { inspect } = require('node:util');

const { flaechePruefen, lagePruefen, nurHauptrahmen } = require('./ansicht-lage');
const { KENNUNG } = require('./freigaben');
const { konzeptOeffnenPfad, rueckhaltAnmelden } = require('./konzept-rahmen');
const { wahlGueltig } = require('./meetings-blatt');
const { leereListe } = require('./sales-liste');

/** „Gezeichnet“ aus Rowboats Lesefassung: beantwortet voice selbst, geht nie als invoke an Rowboat. */
const KONZEPT_ZEIGEN_KANAL = 'konzept:gezeichnetZeigen';
/** Wo es liegen soll (sichtbar mit Flaeche, verdeckt, weg): ebenfalls nur fuer voice. */
const KONZEPT_LAGE_KANAL = 'konzept:gezeichnetLage';
/** Wo das Kalenderblatt liegen soll und was die Person im Hinweis gewaehlt hat: ebenfalls nur fuer voice. */
const KALENDER_LAGE_KANAL = 'kalender:lage';
const KALENDER_AKTION_KANAL = 'kalender:aktion';
/** Push von voice an Rowboat: { stand }, ein Wort aus KALENDER_STAENDE (kalender-ansicht.js). */
const KALENDER_STAND_KANAL = 'kalender:stand';
/** Die wartenden Freigaben, wo ihr Blatt liegen soll und die Wahl im Hinweis: ebenfalls nur fuer voice. */
const FREIGABEN_LISTE_KANAL = 'freigaben:liste';
const FREIGABEN_LAGE_KANAL = 'freigaben:lage';
const FREIGABEN_AKTION_KANAL = 'freigaben:aktion';
/** Push von voice an Rowboat: { stand } wie beim Kalender. */
const FREIGABEN_STAND_KANAL = 'freigaben:stand';
/** Die kommenden Termine, wo das Blatt der Meetings liegen soll und die Wahl im Hinweis: ebenfalls nur fuer voice. */
const MEETINGS_TERMINE_KANAL = 'meetings:termine';
const MEETINGS_LAGE_KANAL = 'meetings:lage';
const MEETINGS_AKTION_KANAL = 'meetings:aktion';
/** Push von voice an Rowboat: { stand } wie beim Kalender. */
const MEETINGS_STAND_KANAL = 'meetings:stand';
const BLATT_AKTIONEN = ['in-sales', 'erneut'];

/**
 * Prueft den Pfad (nur Wissens-HTML, nie Kanal, kein Ausbruch) und laesst ihn gezeichnet zeigen
 * (konzept-ansicht.js). Abgelehnter Pfad: Fehler, die Lesefassung zeigt einen Satz. Ohne Ansicht: gezeigt false.
 */
async function konzeptGezeichnetZeigen(args, onKonzeptZeigen) {
  const pfad = konzeptOeffnenPfad(args && typeof args === 'object' ? args.path : undefined);
  if (pfad === null) throw new Error('Pfad abgelehnt: nur Konzepte im Wissensordner');
  if (typeof onKonzeptZeigen !== 'function') return { gezeigt: false };
  return onKonzeptZeigen(pfad, flaechePruefen(args.flaeche));
}

/** Lage-Meldung pruefen und weitergeben; Unbrauchbares aendert nichts (ok false). */
function konzeptGezeichnetLage(args, onKonzeptLage) {
  const pfad = konzeptOeffnenPfad(args && typeof args === 'object' ? args.path : undefined);
  if (pfad === null || typeof onKonzeptLage !== 'function') return { ok: false };
  const meldung = lagePruefen(args);
  return { ok: meldung !== null && onKonzeptLage(pfad, meldung.lage, meldung.flaeche) === true };
}

/**
 * Lage-Meldung eines Blatts aus Sales pruefen und weitergeben; Unbrauchbares aendert nichts (ok false). `wahl(args)`:
 * welche Seite gemeint ist, als Liste fuer die ersten Werte von onLage; null = nicht zu gebrauchen.
 */
function blattLage(args, onLage, wahl = () => []) {
  const meldung = lagePruefen(args);
  const gewaehlt = meldung === null ? null : wahl(args);
  if (gewaehlt === null || typeof onLage !== 'function') return { ok: false };
  return { ok: onLage(...gewaehlt, meldung.lage, meldung.flaeche) === true };
}

const freigabeWahl = ({ kennung }) => (typeof kennung === 'string' && KENNUNG.test(kennung) ? [kennung] : null);
const meetingsWahl = ({ seite, kennung }) => (wahlGueltig(seite, kennung) ? [seite, kennung] : null);

/** „In Sales oeffnen“ oder „Erneut versuchen“ (jedes Blatt aus Sales); nur diese zwei Woerter, nie eine Adresse. */
async function blattAktion(args, onAktion) {
  const aktion = args && typeof args === 'object' ? args.aktion : undefined;
  if (!BLATT_AKTIONEN.includes(aktion) || typeof onAktion !== 'function') return { ok: false };
  return { ok: (await onAktion(aktion)) === true };
}

/** Ein Pfad unter einem Ordner „Mitschriften“, in jeder Tiefe und Schreibung; dieselbe Regel wie im Protokoll von Rowboats Server. */
const MITSCHRIFT_PFAD = /(?:^|[^\p{L}\p{N}_.-])mitschriften[\\/]/iu;

/**
 * Electron schreibt jeden abgelehnten Aufruf samt Meldung und Stapel auf die Konsole der App. Nennt er den Pfad einer
 * Mitschrift und damit ihren Titel, steht dort nur Art und Fehlerwort. Die Meldung selbst bleibt: Rowboats Oberflaeche
 * bekommt sie als Text und liest daraus, was geschah.
 */
function ohneMitschriftImProtokoll(err) {
  if (err instanceof Error && MITSCHRIFT_PFAD.test(`${err.message}\n${err.stack}`)) {
    const wort = /^E[A-Z0-9]+(?=:)/.exec(err.message)?.[0] || err.code;
    Object.defineProperty(err, inspect.custom, { value: () => [err.name, wort].filter(Boolean).join(' '), configurable: true });
  }
  return err;
}

const APP_PARTITION = 'persist:rowboat-embed';
const APP_SCHEME_PRIVILEGES = {
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
};
const BROWSER_PANE_NOTE = 'Der Browser-Bereich laeuft nur im Rowboat-Fenster.';

function attachEmbedIpc(webContents, client, channels, {
  onBrowserPane, consumePendingUrl, onKonzeptZeigen, onKonzeptLage, onKalenderLage, onKalenderAktion,
  onFreigabenListe, onFreigabenLage, onFreigabenAktion, onMeetingsTermine, onMeetingsLage, onMeetingsAktion,
} = {}) {
  // Kanaele fuer Konzept, Kalender, Freigaben und Meetings sind immer da (auch wenn Rowboat sie nicht meldet) und werden nie weitergereicht.
  const eigene = [
    KONZEPT_ZEIGEN_KANAL, KONZEPT_LAGE_KANAL, KALENDER_LAGE_KANAL, KALENDER_AKTION_KANAL,
    FREIGABEN_LISTE_KANAL, FREIGABEN_LAGE_KANAL, FREIGABEN_AKTION_KANAL,
    MEETINGS_TERMINE_KANAL, MEETINGS_LAGE_KANAL, MEETINGS_AKTION_KANAL,
  ];
  webContents.ipc.handle(KONZEPT_ZEIGEN_KANAL, nurHauptrahmen(webContents, (args) => konzeptGezeichnetZeigen(args, onKonzeptZeigen)));
  webContents.ipc.handle(KONZEPT_LAGE_KANAL, nurHauptrahmen(webContents, (args) => konzeptGezeichnetLage(args, onKonzeptLage)));
  webContents.ipc.handle(KALENDER_LAGE_KANAL, nurHauptrahmen(webContents, (args) => blattLage(args, onKalenderLage)));
  webContents.ipc.handle(KALENDER_AKTION_KANAL, nurHauptrahmen(webContents, (args) => blattAktion(args, onKalenderAktion)));
  webContents.ipc.handle(FREIGABEN_LISTE_KANAL, nurHauptrahmen(webContents, () => (onFreigabenListe ? onFreigabenListe() : leereListe('kein-zugang'))));
  webContents.ipc.handle(FREIGABEN_LAGE_KANAL, nurHauptrahmen(webContents, (args) => blattLage(args, onFreigabenLage, freigabeWahl)));
  webContents.ipc.handle(FREIGABEN_AKTION_KANAL, nurHauptrahmen(webContents, (args) => blattAktion(args, onFreigabenAktion)));
  webContents.ipc.handle(MEETINGS_TERMINE_KANAL, nurHauptrahmen(webContents, () => (onMeetingsTermine ? onMeetingsTermine() : leereListe('kein-zugang'))));
  webContents.ipc.handle(MEETINGS_LAGE_KANAL, nurHauptrahmen(webContents, (args) => blattLage(args, onMeetingsLage, meetingsWahl)));
  webContents.ipc.handle(MEETINGS_AKTION_KANAL, nurHauptrahmen(webContents, (args) => blattAktion(args, onMeetingsAktion)));
  const weiter = channels.filter((channel) => !eigene.includes(channel));
  for (const channel of weiter) {
    webContents.ipc.handle(channel, async (_event, args) => {
      if (channel === 'app:consumePendingDeepLink' && consumePendingUrl) {
        // Link, der ankam, bevor die Ansicht Rowboats Push hoeren konnte: voice antwortet selbst, einmalig.
        const url = consumePendingUrl();
        if (url) return { url };
      }
      if (channel === 'browser:setVisible' && args && args.visible === true && onBrowserPane) onBrowserPane();
      // Dritter Wert: die absendende Ansicht. Der Embed-Client nimmt nur (channel, args); die Direkt-Fassade
      // prueft damit lokale Lesepfade je Ansicht (P6).
      try {
        return await client.invoke(channel, args, webContents);
      } catch (err) {
        throw ohneMitschriftImProtokoll(err);
      }
    });
  }
  const onPush = (channel, payload) => {
    if (!webContents.isDestroyed()) webContents.send(channel, payload);
  };
  client.on('push', onPush);
  return function detach() {
    for (const channel of [...eigene, ...weiter]) webContents.ipc.removeHandler(channel);
    client.removeListener('push', onPush);
  };
}

async function proxyAppRequest(request, client, fetchImpl = globalThis.fetch) {
  const info = client.connected ? client.info : null;
  if (!info) return new Response('Rowboat nicht verbunden', { status: 503 });
  const url = new URL(request.url);
  const headers = { authorization: `Bearer ${info.token}` };
  const range = request.headers.get('range');
  if (range) headers.range = range;
  try {
    return await fetchImpl(`http://127.0.0.1:${info.port}/app/${url.host}${url.pathname}${url.search}`, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      signal: request.signal,
    });
  } catch {
    // Rowboat kann nach der Verbindungspruefung weggestorben sein; Token und Ziel bleiben aussen vor.
    return new Response('Rowboat nicht erreichbar', { status: 502 });
  }
}

// Dieselbe Liste wie Rowboats ALLOWED_SESSION_PERMISSIONS (Fork apps/x/apps/main/src/main.ts):
// Electrons Vorgabe ohne Handler waere „alles erlaubt“.
const EMBED_ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write']);

function configureEmbedSession(session) {
  session.setPermissionCheckHandler((_webContents, permission) => EMBED_ALLOWED_PERMISSIONS.has(permission));
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(EMBED_ALLOWED_PERMISSIONS.has(permission));
  });
}

function registerAppProtocol(session, client, fetchImpl) {
  configureEmbedSession(session);
  // Konzept-Flaeche: Rahmen mit Wissens-HTML laden nichts aus dem Netz (Rueckhalt hinter Rowboats CSP).
  rueckhaltAnmelden(session);
  session.protocol.handle('app', (request) => proxyAppRequest(request, client, fetchImpl));
}

// rowboat_open (app:openUrl) soll das Fenster wirklich nach vorn holen: minimiert -> restore, dann show + focus.
function focusWindow(win) {
  if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return false;
  if (typeof win.isMinimized === 'function' && win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
}

module.exports = {
  FREIGABEN_STAND_KANAL,
  KALENDER_AKTION_KANAL, KALENDER_LAGE_KANAL, KALENDER_STAND_KANAL,
  KONZEPT_LAGE_KANAL, KONZEPT_ZEIGEN_KANAL,
  MEETINGS_STAND_KANAL,
  konzeptGezeichnetLage, konzeptGezeichnetZeigen,
  APP_PARTITION, APP_SCHEME_PRIVILEGES, BROWSER_PANE_NOTE, EMBED_ALLOWED_PERMISSIONS,
  attachEmbedIpc, configureEmbedSession, focusWindow, proxyAppRequest, registerAppProtocol,
};
