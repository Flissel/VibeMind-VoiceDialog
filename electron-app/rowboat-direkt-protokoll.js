/**
 * app:// fuer den Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, Abschnitt 3.1, Paket P4).
 *
 * Im Embed-Modus leitet registerAppProtocol (rowboat-embed-view.js) jede app://-Anfrage an die laufende
 * Rowboat-App weiter. Im Direkt-Modus gibt es diese App nicht mehr; der Hauptprozess bedient app:// selbst:
 *
 *   app://-/<pfad>             Dateien aus dem gebauten Rowboat-Renderer (apps/renderer/dist). Pfade ohne Endung
 *                              bekommen index.html (SPA, wie Rowboats main.ts). Streng auf das Build-Verzeichnis
 *                              begrenzt: `..`, kodierte Ausbrueche, Backslash, Laufwerk, absolute Pfade, NUL und
 *                              Verbindungen/Symlinks nach aussen (realpath) -> 404.
 *   app://workspace/<segmente> GET {baseUrl}/workspace/<segmente neu kodiert> am Kern, Bearer nur hier im
 *                              Hauptprozess. Range und Status gehen durch, von den Koepfen nur content-type,
 *                              content-length, content-range, accept-ranges; dazu die Sicherheitskoepfe wie Rowboats
 *                              withWorkspaceHtmlHeaders (main.ts). Umleitungen werden nicht verfolgt (Token geht nie
 *                              an einen anderen Host). Query nur `v=` (Cache-Brecher), sonst weg.
 *   jeder andere Host          404 mit Kurztext (space-blob, space-document, file-preview, unbekannt).
 *
 * Der Renderer-Build kommt aus $VIBEMIND_ROWBOAT_RENDERER_DIST oder einem injizierten Pfad und muss index.html
 * enthalten; sonst meldet die Fassade (rowboat-direkt-client.js) „kein Renderer-Build“.
 */
const fs = require('node:fs');
const path = require('node:path');

const { configureEmbedSession } = require('./rowboat-embed-view');
const { rueckhaltAnmelden } = require('./konzept-rahmen');
const { erzeugeNetzSperre } = require('./rowboat-direkt-netzsperre');

const RENDERER_DIST_ENV = 'VIBEMIND_ROWBOAT_RENDERER_DIST';
const NICHT_VERFUEGBAR = 'Im Direkt-Modus nicht verfuegbar';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
};

const WORKSPACE_KOEPFE = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
const RANGE_RE = /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/;
const V_RE = /^[A-Za-z0-9._-]{1,32}$/;
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;

// ---------- Sicherheitskoepfe: Kopie aus dem Fork, packages/shared/src/konzept.ts ----------
// Muss mit workspaceResponseDecision / htmlResponseHeaders / WORKSPACE_HTML_CSP dort gleich bleiben
// (Rowboats main.ts withWorkspaceHtmlHeaders). Aenderung im Fork -> hier nachziehen.

const WORKSPACE_HTML_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; sandbox allow-scripts";

function segmente(relPath) {
  return relPath.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');
}

function segName(s) {
  return s.replace(/[. ]+$/, '').toLowerCase();
}

function isHtmlPath(relPath) {
  return /\.(html?|xhtml)$/i.test(relPath);
}

function isKnowledgeScopePath(relPath) {
  const segs = segmente(relPath);
  if (segs.includes('..')) return true;
  return segs.length >= 2 && segName(segs[0]) === 'knowledge';
}

function mimeOhneParameter(contentType) {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

function shouldApplyHtmlHeaders(plainPaths, contentType) {
  const mime = mimeOhneParameter(contentType);
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return true;
  return plainPaths.some((p) => {
    const segs = p.split(/[\\/]/);
    return isHtmlPath(segs[segs.length - 1].replace(/[. ]+$/, ''));
  });
}

function htmlResponseHeaders() {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': WORKSPACE_HTML_CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off',
  };
}

function needsNosniffOnly(contentType) {
  const mime = mimeOhneParameter(contentType);
  return mime === '' || mime === 'application/octet-stream' || mime === 'text/plain';
}

/** 'konzept' | 'nosniff' | 'unveraendert' – wie workspaceResponseDecision im Fork. */
function workspaceResponseDecision({ relPaths, contentType, ok, csp }) {
  if (csp === WORKSPACE_HTML_CSP) return 'konzept';
  if (!relPaths.some(isKnowledgeScopePath)) return 'unveraendert';
  const html = ok === false ? shouldApplyHtmlHeaders([], contentType) : shouldApplyHtmlHeaders(relPaths, contentType);
  if (html) return 'konzept';
  return needsNosniffOnly(contentType) ? 'nosniff' : 'unveraendert';
}

// ---------- Renderer-Build ----------

function rendererDistPfad({ env = process.env, pfad } = {}) {
  if (typeof pfad === 'string' && pfad.trim()) return pfad.trim();
  const ausEnv = env && env[RENDERER_DIST_ENV];
  return typeof ausEnv === 'string' && ausEnv.trim() ? ausEnv.trim() : null;
}

/** Brauchbar nur als absoluter Pfad mit index.html als Datei. */
function rendererDistPruefen(dir, { statSync = fs.statSync } = {}) {
  if (typeof dir !== 'string' || !dir || !path.isAbsolute(dir)) return false;
  try {
    return statSync(path.join(dir, 'index.html')).isFile();
  } catch {
    return false;
  }
}

function kurz(status, text) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' },
  });
}

/** Segmente eines dekodierten Pfads, oder null bei jedem Ausbruchsversuch. Leer = []. */
function sichereSegmente(rel, { leereErlaubt = false } = {}) {
  if (STEUERZEICHEN.test(rel) || rel.includes('\\')) return null;
  if (rel === '') return [];
  const segs = rel.split('/');
  for (const s of segs) {
    if (s === '') {
      if (leereErlaubt) continue;
      return null;
    }
    if (/^[. ]+$/.test(s)) return null; // ., .., ... und Varianten mit Leerzeichen
  }
  if (/^[A-Za-z]:/.test(segs[0])) return null; // Laufwerk
  return segs.filter((s) => s !== '');
}

function dekodiere(pfad) {
  try {
    return decodeURIComponent(pfad);
  } catch {
    return null;
  }
}

function innerhalb(wurzel, ziel) {
  return ziel === wurzel || ziel.startsWith(wurzel.endsWith(path.sep) ? wurzel : wurzel + path.sep);
}

async function liefereBuild(request, url, rendererDist, fsp) {
  if (!rendererDistPruefen(rendererDist)) return kurz(404, 'Kein Renderer-Build');
  const roh = url.pathname || '/';
  const dekodiert = dekodiere(roh);
  if (dekodiert === null) return kurz(404, 'Nicht gefunden');
  // Genau ein fuehrender Schraegstrich; '//x' waere ein absoluter Pfad.
  const rel = dekodiert.startsWith('/') ? dekodiert.slice(1) : dekodiert;
  if (rel.includes(':')) return kurz(404, 'Nicht gefunden'); // Laufwerk, Datenstrom (::$DATA)
  const segs = sichereSegmente(rel);
  if (segs === null) return kurz(404, 'Nicht gefunden');
  let teile = segs;
  if (teile.length === 0 || !path.extname(teile[teile.length - 1])) teile = ['index.html'];
  try {
    const wurzel = path.resolve(rendererDist);
    const ziel = path.resolve(wurzel, ...teile);
    if (!innerhalb(wurzel, ziel) || ziel === wurzel) return kurz(404, 'Nicht gefunden');
    const echteWurzel = await fsp.realpath(wurzel);
    const echtesZiel = await fsp.realpath(ziel);
    if (!innerhalb(echteWurzel, echtesZiel) || echtesZiel === echteWurzel) return kurz(404, 'Nicht gefunden');
    const st = await fsp.stat(echtesZiel);
    if (!st.isFile()) return kurz(404, 'Nicht gefunden');
    const typ = MIME[path.extname(echtesZiel).toLowerCase()] || 'application/octet-stream';
    const headers = { 'content-type': typ, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' };
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...headers, 'content-length': String(st.size) } });
    return new Response(await fsp.readFile(echtesZiel), { status: 200, headers });
  } catch {
    return kurz(404, 'Nicht gefunden');
  }
}

async function leiteWorkspaceWeiter(request, url, { zugang, fetchImpl, beiWissensHtml }) {
  const dekodiert = dekodiere(url.pathname || '');
  if (dekodiert === null) return kurz(404, 'Nicht gefunden');
  // Wie Rowboats main.ts: fuehrende Schraegstriche weg, Rest Segment fuer Segment neu kodiert.
  const rel = dekodiert.replace(/^\/+/, '');
  const segs = sichereSegmente(rel);
  if (segs === null || segs.length === 0) return kurz(404, 'Nicht gefunden');
  let ziel;
  try {
    ziel = typeof zugang === 'function' ? zugang() : null;
  } catch {
    ziel = null;
  }
  if (!ziel || typeof ziel.baseUrl !== 'string' || typeof ziel.token !== 'string' || !ziel.token) {
    return kurz(503, 'Rowboat-Kern nicht verbunden');
  }
  let adresse;
  let basis;
  try {
    basis = new URL(ziel.baseUrl);
    const praefix = basis.pathname.replace(/\/+$/, '');
    adresse = new URL(`${basis.origin}${praefix}/workspace/${segs.map(encodeURIComponent).join('/')}`);
    if (adresse.origin !== basis.origin || !adresse.pathname.startsWith(`${praefix}/workspace/`)) {
      return kurz(404, 'Nicht gefunden');
    }
  } catch {
    return kurz(503, 'Rowboat-Kern nicht verbunden');
  }
  const v = url.searchParams.get('v');
  if (v !== null && V_RE.test(v)) adresse.search = `?v=${v}`;

  const headers = { authorization: `Bearer ${ziel.token}` };
  const range = request.headers.get('range');
  if (range && range.length <= 200 && RANGE_RE.test(range)) headers.range = range;
  const methode = request.method === 'HEAD' ? 'HEAD' : 'GET';

  let res;
  try {
    res = await fetchImpl(adresse.href, { method: methode, headers, redirect: 'manual', signal: request.signal });
  } catch {
    return kurz(502, 'Rowboat-Kern nicht erreichbar');
  }
  const status = res.status;
  if (status < 200 || status >= 300) {
    try {
      if (res.body && typeof res.body.cancel === 'function') await res.body.cancel();
    } catch {
      // egal
    }
    if ((status >= 300 && status < 400) || status === 0) return kurz(502, 'Umleitung des Rowboat-Kerns abgelehnt');
    const antwort = kurz(status >= 400 && status <= 599 ? status : 502, status === 404 ? 'Nicht gefunden' : `Rowboat-Kern antwortet mit ${status}`);
    if (status === 416 && res.headers.get('content-range')) antwort.headers.set('content-range', res.headers.get('content-range'));
    return antwort;
  }
  const aus = new Headers();
  for (const name of WORKSPACE_KOEPFE) {
    const wert = res.headers.get(name);
    if (wert !== null) aus.set(name, wert);
  }
  // fetch() hat einen komprimierten Rumpf schon entpackt: Laenge passt nicht mehr.
  if (res.headers.has('content-encoding')) aus.delete('content-length');
  const entscheidung = workspaceResponseDecision({
    relPaths: [segs.join('/')],
    contentType: res.headers.get('content-type'),
    ok: true,
    csp: res.headers.get('content-security-policy'),
  });
  if (entscheidung !== 'unveraendert') {
    const extra = entscheidung === 'konzept' ? htmlResponseHeaders() : { 'X-Content-Type-Options': 'nosniff' };
    for (const [name, wert] of Object.entries(extra)) aus.set(name, wert);
    if (entscheidung === 'konzept' && typeof beiWissensHtml === 'function') {
      try {
        beiWissensHtml(request.url);
      } catch {
        // Register ist Zusatz, die Antwort geht trotzdem
      }
    }
  }
  const ohneRumpf = methode === 'HEAD' || status === 204 || status === 205;
  return new Response(ohneRumpf ? null : res.body, { status, headers: aus });
}

/**
 * Handler fuer session.protocol.handle('app', …).
 * @param {{ rendererDist: string|null, zugang: () => ({ baseUrl: string, token: string } | null),
 *           fetch?: Function, fsp?: object, beiWissensHtml?: (url: string) => void }} opts
 */
function erstelleDirektAppHandler(opts = {}) {
  const fetchImpl = opts.fetch || ((...a) => globalThis.fetch(...a));
  const fsp = opts.fsp || fs.promises;
  return async function direktAppAnfrage(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return kurz(404, 'Nicht gefunden');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return kurz(405, 'Nur GET und HEAD');
    const host = url.host.toLowerCase();
    if (host === '-') return liefereBuild(request, url, opts.rendererDist, fsp);
    if (host === 'workspace') return leiteWorkspaceWeiter(request, url, { zugang: opts.zugang, fetchImpl, beiWissensHtml: opts.beiWissensHtml });
    // TODO(P5+): space-blob, space-document, file-preview – siehe Bericht P4.
    return kurz(404, NICHT_VERFUEGBAR);
  };
}

/**
 * Wie registerAppProtocol (rowboat-embed-view.js): gleiche Rechte, gleicher Rueckhalt, eigener app-Handler.
 * Dazu immer die Netzsperre (rowboat-direkt-netzsperre.js) als Vorfilter des Rueckhalts: opts.netzSperre oder eine
 * eigene mit opts.logger. Der app://workspace-Proxy laeuft im Hauptprozess (Node-fetch) und ist davon nicht betroffen.
 */
function registriereDirektProtokoll(session, opts = {}) {
  configureEmbedSession(session);
  const sperre = opts.netzSperre && typeof opts.netzSperre.sperren === 'function'
    ? opts.netzSperre
    : erzeugeNetzSperre({ logger: opts.logger });
  rueckhaltAnmelden(session, { vorfilter: (details) => sperre.sperren(details) });
  const handler = erstelleDirektAppHandler(opts);
  session.protocol.handle('app', handler);
  return handler;
}

module.exports = {
  RENDERER_DIST_ENV, WORKSPACE_HTML_CSP, NICHT_VERFUEGBAR,
  erstelleDirektAppHandler, registriereDirektProtokoll, rendererDistPfad, rendererDistPruefen,
  workspaceResponseDecision, htmlResponseHeaders,
};
