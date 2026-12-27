/**
 * Schliesst die Rowboat-Ansicht an den Einbettungszugang an
 * (Spec vibemind-os 2026-10-17-rowboat-einbettung, Abschnitte 3 und 4).
 *
 * - Rowboats eigener Preload ruft ipcRenderer.invoke(channel); die Handler sitzen nur auf dieser
 *   Ansicht (webContents.ipc), kollidieren also nie mit den Kanaelen der voice-App.
 * - app:// (Oberflaeche, Workspace-Dateien, Vorschauen) laeuft in der eigenen Sitzung
 *   APP_PARTITION und wird hier im Hauptprozess mit dem Token weitergeleitet.
 */
const { konzeptOeffnenPfad, rueckhaltAnmelden } = require('./konzept-rahmen');

/** „Gezeichnet“ aus Rowboats Lesefassung: beantwortet voice selbst, geht nie als invoke an Rowboat. */
const KONZEPT_ZEIGEN_KANAL = 'konzept:gezeichnetZeigen';
/** Wo es liegen soll (sichtbar mit Flaeche, verdeckt, weg): ebenfalls nur fuer voice. */
const KONZEPT_LAGE_KANAL = 'konzept:gezeichnetLage';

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

/** Flaeche aus Rowboats Oberflaeche: vier endliche Zahlen mit echter Groesse, sonst null. */
function flaechePruefen(wert) {
  if (!wert || typeof wert !== 'object') return null;
  const { x, y, width, height } = wert;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/** Lage-Meldung pruefen und weitergeben; Unbrauchbares aendert nichts (ok false). */
function konzeptGezeichnetLage(args, onKonzeptLage) {
  const pfad = konzeptOeffnenPfad(args && typeof args === 'object' ? args.path : undefined);
  if (pfad === null || typeof onKonzeptLage !== 'function') return { ok: false };
  if (args.lage === 'weg' || args.lage === 'verdeckt') return { ok: onKonzeptLage(pfad, args.lage, null) === true };
  const flaeche = args.lage === 'sichtbar' ? flaechePruefen(args.flaeche) : null;
  return { ok: flaeche !== null && onKonzeptLage(pfad, 'sichtbar', flaeche) === true };
}

const APP_PARTITION = 'persist:rowboat-embed';
const APP_SCHEME_PRIVILEGES = {
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
};
const BROWSER_PANE_NOTE = 'Der Browser-Bereich laeuft nur im Rowboat-Fenster.';

function attachEmbedIpc(webContents, client, channels, { onBrowserPane, consumePendingUrl, onKonzeptZeigen, onKonzeptLage } = {}) {
  // Die Konzept-Kanaele sind immer da (auch wenn Rowboat sie nicht meldet) und werden nie weitergereicht.
  const eigene = [KONZEPT_ZEIGEN_KANAL, KONZEPT_LAGE_KANAL];
  webContents.ipc.handle(KONZEPT_ZEIGEN_KANAL, (event, args) => {
    // Zweites Schloss: nur Rowboats Hauptrahmen (Unterrahmen haben heute ohnehin kein Preload).
    if (!event || event.senderFrame !== webContents.mainFrame) throw new Error('Nur aus Rowboats Oberflaeche');
    return konzeptGezeichnetZeigen(args, onKonzeptZeigen);
  });
  webContents.ipc.handle(KONZEPT_LAGE_KANAL, (event, args) => {
    if (!event || event.senderFrame !== webContents.mainFrame) throw new Error('Nur aus Rowboats Oberflaeche');
    return konzeptGezeichnetLage(args, onKonzeptLage);
  });
  const weiter = channels.filter((channel) => !eigene.includes(channel));
  for (const channel of weiter) {
    webContents.ipc.handle(channel, (_event, args) => {
      if (channel === 'app:consumePendingDeepLink' && consumePendingUrl) {
        // Link, der ankam, bevor die Ansicht Rowboats Push hoeren konnte: voice antwortet selbst, einmalig.
        const url = consumePendingUrl();
        if (url) return { url };
      }
      if (channel === 'browser:setVisible' && args && args.visible === true && onBrowserPane) onBrowserPane();
      // Dritter Wert: die absendende Ansicht. Der Embed-Client nimmt nur (channel, args); die Direkt-Fassade
      // prueft damit lokale Lesepfade je Ansicht (P6).
      return client.invoke(channel, args, webContents);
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
  KONZEPT_LAGE_KANAL, KONZEPT_ZEIGEN_KANAL,
  konzeptGezeichnetLage, konzeptGezeichnetZeigen,
  APP_PARTITION, APP_SCHEME_PRIVILEGES, BROWSER_PANE_NOTE, EMBED_ALLOWED_PERMISSIONS,
  attachEmbedIpc, configureEmbedSession, focusWindow, proxyAppRequest, registerAppProtocol,
};
