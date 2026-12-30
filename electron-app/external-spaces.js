/**
 * External spaces: one manager for every space that is simply another web UI.
 *
 * A space listed in EXTERNAL_SPACES gets a nav entry, a place in the 3D scene and an
 * overlay that loads its address, with the usual status card when the service is not
 * there (overlay-status.js). Adding a space means adding one entry to the list below;
 * no further handler, preload line or hide list is needed.
 *
 * Addresses come from the environment, so nothing about a private network is written
 * into this repository. Without an address the entry shows the card
 * "kein Ziel konfiguriert".
 *
 * Keys stay in the main process: a space may name an environment variable (earerEnv) whose value
 * is added as `Authorization: Bearer …` to requests to that space's own address, and
 * only there. The page never sees the value.
 */
const path = require('node:path');
const { cancelBody, loadOverlay, loadStatus, resolveElectronParts } = require('./overlay-status');
const { applyVibeMindLook, rgbOf, ORDERS_LOOK } = require('./vibemind-look');
const { readCustomSpaces, readCustomSpacesState, customSpacesFile, HEIM_MARKE } = require('./custom-spaces');
const { adresseVon } = require('./zugang-einstellungen');
const { NUR_HEIMMARKE, erlaubteExterne } = require('./zugang-bereiche');
const { hiddenSpaces } = require('./space-switches');
const { SALES_SCHALTER, markenfaehig, markenfaehigeListe, schalterAn } = require('./marken');
const { KODIERTER_PFAD } = require('./kalender-ansicht');
const { gruppeVon, LEISTE_HOEHE } = require('./verwaltung-gruppe');

// env object -> custom spaces read from the file: read once per env, so the manager, the renderer
// list and every other caller see the same spaces (process.env is one object for the whole process).
// Only reloadCustomSpaces replaces the list, when the file has changed (custom-spaces-watch.js).
const customCache = new WeakMap();

// Keys of the spaces the scene builds itself (renderer/multiverse.js); a custom space may not reuse them.
// external-spaces.test.js checks this list against the scene.
const BUILT_IN_SPACE_IDS = Object.freeze([
  'ideas', 'projects', 'desktop', 'roarboot', 'swedesign', 'clawport', 'agentfarm', 'thebrain', 'video', 'flowzen', 'mirofish',
]);

const EXTERNAL_SPACES = Object.freeze([
  // OpenFang has no entry here: its dashboard is a tab of the Agent Farm; its key (OPENFANG_API_KEY)
  // goes only to the OpenFang page in that tab (openfang-access.js, agentfarm-manager.js).
  {
    id: 'sales', label: 'Sales', icon: '\u{1F91D}', color: 0x4fc3f7, position: [26, 0, 2],
    urlEnv: 'SALES_UI_URL',
    // Pages a finished task may send this space to (goTo): a comma-separated list in the
    // environment, like the address. The pages of a space are its own business and are not
    // written into this repository. Without the list no path is taken.
    pathsEnv: 'SALES_UI_PATHS',
    // SALES_ANMELDUNG=an: the service takes the sign-in of the app (resolveSpaces makes it `anmeldung: true`)
    // and follows the active brand (marken.js). Any other value: the tab keeps the sign-in of its own page.
    anmeldungEnv: SALES_SCHALTER,
    // The documents and pictures its pages link to in a new window (inDerAnsicht). They only read. A fixed
    // list in the code, not a setting: it decides what a new window may load with the sign-in of the app.
    fensterPfade: new RegExp('^/(?:medien/datei/[^/]+'
      + '|termine/[^/]+/bild/[0-9a-f-]{36}\\.jpg'
      + '|marketing/entwurf/[^/]+/vorschau'
      + '|freigaben/bewerbung/[^/]+/(?:anschreiben|portal/bewerbung)\\.pdf)$'),
    agent: { name: 'Sales', slug: 'sales', role: 'Kontakte, Post, Termine' },
  },
  {
    id: 'marketing', label: 'Marketing', icon: '\u{1F4E3}', color: 0xff7eb6, position: [24, 0, 20],
    urlEnv: 'MARKETING_UI_URL', defaultUrl: 'http://127.0.0.1:5510/mockup/', expectTitle: /Marketing/i,
    bearerEnv: 'MARKETING_UI_KEY', // the service answers 401 without it
    pathsEnv: 'MARKETING_UI_PATHS', // pages a link from Rowboat may open here (like SALES_UI_PATHS)
    anmeldung: true, // the service takes the sign-in of the app; with the sign-in on, it goes instead of the key
    hint: 'Die Seite kommt vom Marketing-Dienst, der außerhalb der App läuft. Sobald er gestartet ist, den Reiter erneut öffnen.',
    agent: { name: 'Marketing', slug: 'marketing', role: 'Kampagnen und Inhalte' },
  },
  {
    id: 'learning', label: 'Lernen', icon: '\u{1F393}', color: 0x9ccc65, position: [8, 0, 26],
    urlEnv: 'LEARNING_UI_URL',
    access: 'learning-huelle', // the page wants an access cookie; the app issues it (learning-access.js)
    // With the sign-in on, the first load goes through this address of LearnHouse: it takes the sign-in
    // of the app once and sends the page on to the web address, signed in (einstiegFor).
    einstiegEnv: 'LEARNING_EINSTIEG_URL',
    agent: { name: 'Lernen', slug: 'learning', role: 'Kurse und Aufgaben' },
  },
  {
    id: 'events', label: 'Events', icon: '\u{1F3AA}', color: 0xffb74d, position: [-22, 0, 6],
    urlEnv: 'EVENT_UI_URL', expectTitle: /Events/i,
    access: 'events-dienst', // the app signs in through the service route (events-access.js), cookie 12 h
    agent: { name: 'Events', slug: 'events', role: 'Veranstaltungen' },
  },
  {
    // Schedule, Research and Minibook have no page of their own; this local page shows all three.
    // Placed clear of Video (-10, 0, 24): at least 8 units from every space (space-models.test.js).
    id: 'orders', label: 'Aufträge', icon: '\u{1F4CB}', color: 0xb39ddb, position: [-3, 0, 29],
    localPage: 'auftraege/index.html', preload: 'auftraege-preload.js',
    look: ORDERS_LOOK, // H3: the VibeMind look, accent of its colour above (vibemind-look.js)
    agent: { name: 'Aufträge', slug: 'orders', role: 'Projektmanager, Termine, Recherche, Minibook' },
  },
  {
    // Price list and offers. The service runs nowhere yet, so there is no default address.
    // Placed between Sales and Marketing: at least 8 units from every space (space-models.test.js).
    id: 'abrechnung', label: 'Abrechnung', icon: '\u{1F9FE}', color: 0x4db6ac, position: [30, 0, 11],
    urlEnv: 'ABRECHNUNG_UI_URL', expectTitle: /Abrechnung/i,
    // No bearerEnv: the service key stays on the service machine and is never set in the app or in an
    // environment other programs read. The tab works only with the sign-in of the app; with it off, nothing goes.
    anmeldung: true, // the service takes the sign-in of the app
    hint: 'Die Seite kommt vom Abrechnungs-Dienst, der außerhalb der App läuft. Ist keine Adresse eingetragen, ist er noch nicht eingerichtet; sobald er läuft, den Reiter erneut öffnen.',
    agent: { name: 'Abrechnung', slug: 'abrechnung', role: 'Preise und Angebote' },
    // A column on the right with the agent "abrechnung" (Pipeline Teil C): a page shipped with the app in a
    // view of its own, with its own bridge. The page of the service stays without one. Only a listed space
    // has this; a custom space is built from its own allow list (custom-spaces.js) and never gets it.
    // nurHeimMarke: the agent knows no brand yet and works on the data of vibemind, so the column is there
    // only while no other brand is active (_chatOf); a switch takes it off screen (_spaltenNachWechsel).
    chat: { seite: 'abrechnung-chat/index.html', preload: 'abrechnung-chat-preload.js', breite: 380, nurHeimMarke: true },
  },
  {
    // The admin page of the access service. A role space (zugang-bereiche.js): only for the operator and
    // the admins of the signed-in organisation, never with the sign-in off.
    // Placed west of Events: at least 8 units from every space (space-models.test.js).
    id: 'verwaltung', label: 'Verwaltung', icon: '\u{1F511}', color: 0x90a4ae, position: [-26, 0, 18],
    // The page sits on the origin of the service (it loads /web/... and /v1/... from there); app=1 is a
    // plain marker, no secret: the page then never shows its own password form.
    urlEnv: 'VIBEMIND_ZUGANG_URL', urlPfad: '/verwaltung?app=1', expectTitle: /verwalten/i,
    // No bearerEnv: the page goes only with the sign-in of the app.
    anmeldung: true,
    hint: 'Die Seite kommt vom Zugangsdienst. Ist er nicht erreichbar, den Reiter später erneut öffnen.',
    agent: { name: 'Verwaltung', slug: 'verwaltung', role: 'Organisationen, Mitglieder, Schlüssel' },
  },
  {
    // Projects of the portfolio: intake, questions, notes, ranking. The service has no default address.
    // Placed between Marketing and Lernen: at least 8 units from every space (space-models.test.js).
    id: 'portfolio', label: 'Portfolio', icon: '\u{1F4BC}', color: 0xa1887f, position: [18, 0, 28],
    // The title is checked at the start address only (overlay-status.js, before the first load); its
    // own pages (Eingang, Fragen, Hinweise, ...) are reached from there without a check.
    urlEnv: 'PORTFOLIO_UI_URL', expectTitle: /Portfolio/i,
    // No bearerEnv: the service gives programs no key (403); the tab works only with the sign-in of the app.
    anmeldung: true,
    hint: 'Die Seite kommt vom Portfolio-Dienst, der außerhalb der App läuft. Ist keine Adresse eingetragen, ist er noch nicht eingerichtet; sobald er läuft, den Reiter erneut öffnen.',
    // Shown as the name of the tab in the scene and the console only (as Verwaltung); the agent of the
    // portfolio lives in the service itself, no chat goes to an agent of this name.
    agent: { name: 'Portfolio', slug: 'portfolio', role: 'Projekte bewerten und ordnen' },
  },
]);

function cleanUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

const PAGE = /^\/[A-Za-z0-9_\-.~\/]*$/;

/** The listed pages of a space from its environment value: "/, /seite, /liste/alt". */
function parsePaths(value) {
  if (typeof value !== 'string') return [];
  return value.split(',').map((entry) => entry.trim())
    .filter((entry) => PAGE.test(entry) && !entry.startsWith('//') && !entry.split('/').includes('..'));
}

/**
 * A page on the origin of a service address, by the rule of the sign-in (zugang-einstellungen.js
 * adresseVon: only the origin counts, https or plain http to this machine): "https://h/zugang/" +
 * "/verwaltung?app=1" -> "https://h/verwaltung?app=1". '' when the address does not count.
 */
function onOrigin(value, urlPfad) {
  const origin = adresseVon(value);
  return origin ? new URL(urlPfad, origin).href : '';
}

/** The address of a listed space from the environment, '' when none is configured. */
function addressOf(space, env) {
  if (!space.urlEnv) return '';
  if (space.urlPfad) return onOrigin(env[space.urlEnv], space.urlPfad);
  return cleanUrl(env[space.urlEnv]) || cleanUrl(space.defaultUrl);
}

/**
 * The spaces with their resolved address ('' when none is configured). A space with `urlPfad` gets
 * that page on the origin of its urlEnv (the address names a service, not the page). A space with
 * `anmeldungEnv` is marked `anmeldung` only while that switch says `an`. The custom
 * spaces of the extra file (custom-spaces.js) follow the listed ones; without the file nothing is added.
 */
function resolveSpaces(env = process.env, logger = console) {
  const listed = EXTERNAL_SPACES.map((space) => ({
    ...space,
    url: addressOf(space, env),
    file: space.localPage ? path.join(__dirname, space.localPage) : '', // a page shipped with the app
    paths: space.pathsEnv ? parsePaths(env[space.pathsEnv]) : [],
    ...(space.anmeldungEnv && schalterAn(env, space.anmeldungEnv) ? { anmeldung: true } : {}),
  }));
  if (!customCache.has(env)) customCache.set(env, readCustom(env, logger));
  return [...listed, ...structuredClone(customCache.get(env))];
}

const takenIds = () => [...BUILT_IN_SPACE_IDS, ...EXTERNAL_SPACES.map((space) => space.id)];

/** Every space the app knows right now: the scene's own, the listed and the custom ones. */
const allSpaceIds = (env = process.env) => [...BUILT_IN_SPACE_IDS, ...resolveSpaces(env).map((space) => space.id)];

function readCustom(env, logger) {
  return readCustomSpaces(customSpacesFile(env), takenIds(), { env, logger });
}

/** The fields whose change makes a custom space "changed" (see reloadCustomSpaces). */
const CUSTOM_FIELDS = ['url', 'fassung', 'label', 'icon', 'color', 'org'];

/**
 * Reads the custom spaces file again and makes it the list of this env object (resolveSpaces then
 * gives the new list). Returns the ids added, removed and changed (same id, another url, fassung,
 * label, icon, color or org) and a status. When nothing differs all three lists are empty.
 * - A readable file with an `app` array is the new list (`"app": []` removes all): status 'ok'.
 * - A file that cannot be read, is no JSON, too large or has no `app` array keeps the last list,
 *   with one log line: status 'kept'. A writer that is half-way does not empty the list.
 * - No file: whenMissing 'empty' (default) counts as an empty list, like a start without the file;
 *   'keep' keeps the last list for now (status 'missing'), so the caller can look once more later.
 */
function reloadCustomSpaces(env = process.env, logger = console, { whenMissing = 'empty' } = {}) {
  const none = (status) => ({ added: [], removed: [], changed: [], status });
  const result = readCustomSpacesState(customSpacesFile(env), takenIds(), { env, logger });
  if (result.status === 'unreadable' || result.status === 'too-large') {
    logger.log('[CustomSpaces] Datei nicht lesbar, letzte Liste bleibt');
    return none('kept');
  }
  if (result.status === 'missing' && whenMissing === 'keep') return none('missing');
  const before = new Map((customCache.get(env) || []).map((space) => [space.id, space]));
  const after = result.spaces;
  const now = new Set(after.map((space) => space.id));
  const added = [];
  const changed = [];
  for (const space of after) {
    const old = before.get(space.id);
    if (!old) added.push(space.id);
    else if (CUSTOM_FIELDS.some((name) => old[name] !== space[name])) changed.push(space.id);
  }
  const removed = [...before.keys()].filter((id) => !now.has(id));
  customCache.set(env, after);
  return { added, removed, changed, status: 'ok' };
}

/**
 * What main.js does when the custom spaces file changed: read it again, let the manager take the
 * new list and send the renderer the new list (describeForRenderer, nothing more). When nothing
 * differs nothing happens. The renderer is told even when the manager fails, so both sides show the
 * current list. Returns the diff of reloadCustomSpaces. `erlaubt` (optional) gives the spaces the
 * signed-in person may use, or null when the sign-in is off (zugang-bereiche.js); `marke` (optional)
 * the short name of the active brand ('' while there is none): only its custom spaces are named.
 */
function applyCustomSpacesChange({ env = process.env, logger = console, manager = null, mainWindow = null, whenMissing = 'empty', erlaubt = null, marke = null } = {}) {
  const diff = reloadCustomSpaces(env, logger, { whenMissing });
  if (!diff.added.length && !diff.removed.length && !diff.changed.length) return diff;
  try {
    if (manager) manager.refreshCustom(diff);
  } finally {
    if (mainWindow && !mainWindow.isDestroyed()) {
      // with the sign-in on, a custom space the person does not get is not even named to the page
      mainWindow.webContents.send('python-message', { type: 'external_spaces_changed', spaces: describeForRenderer(env, erlaubt ? erlaubt() : null, marke ? marke() : '') });
    }
  }
  return diff;
}

/** How long a file that is gone is given to come back before its spaces go (a writer replacing it). */
const MISSING_RECHECK_MS = 1000;

/**
 * The onChange of the watch (custom-spaces-watch.js): applies a change of the file. A file that is
 * gone keeps the list for now and is looked at once more after recheckMs; still gone, its spaces go.
 * Every new change cancels a waiting look; close() stops it. onChange never throws.
 */
function followCustomSpaces({ env = process.env, logger = console, manager = null, mainWindow = null, recheckMs = MISSING_RECHECK_MS,
  setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout, erlaubt = null, marke = null } = {}) {
  let recheck = null;
  let closed = false;
  const run = (whenMissing) => {
    try {
      return applyCustomSpacesChange({ env, logger, manager, mainWindow, whenMissing, erlaubt, marke });
    } catch (error) {
      logger.log(`[CustomSpaces] Aenderung nicht uebernommen (${(error && error.name) || 'Fehler'})`);
      return null;
    }
  };
  return {
    onChange() {
      if (closed) return;
      if (recheck) cancel(recheck);
      recheck = null;
      const diff = run('keep');
      if (diff && diff.status === 'missing') {
        recheck = later(() => { recheck = null; if (!closed) run('empty'); }, recheckMs);
      }
    },
    close() {
      closed = true;
      if (recheck) cancel(recheck);
      recheck = null;
    },
  };
}

// Messages only the main process sends; a line of the Python backend must not pass for one.
const MAIN_OWNED_TYPES = new Set(['external_spaces_changed', 'external_space_nav', 'external_space_status', 'space_switches_changed', 'marke_geaendert', 'marke_stand']);

/** False for a message of the Python backend that claims a type only the main process may send. */
function pythonMayForward(message) {
  return !(message && MAIN_OWNED_TYPES.has(message.type));
}

/**
 * What the renderer needs to draw the entry; no addresses, no key names, no org. With the sign-in on
 * (`erlaubt` is a list) only the spaces the person may use are named; of the custom spaces only those of
 * the brand `marke` (the active short name, '' while there is none: vibemind, but a space of NUR_HEIMMARKE is
 * hidden then with the sign-in on). A space of the group Verwaltung also carries `gruppe`
 * (verwaltung-gruppe.js); no other space has this field.
 */
function describeForRenderer(env = process.env, erlaubt = null, marke = '') {
  return erlaubteExterne(resolveSpaces(env), erlaubt, marke).map(({ id, label, icon, color, position, agent, url, file }) => {
    const gruppe = gruppeVon(id);
    return { id, label, icon, color, position, agent, configured: Boolean(url || file), ...(gruppe && { gruppe }) };
  });
}

/** The two local names and the local IPv6 address: the sign-in may go there over plain http. */
const OWN_MACHINE = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * URL patterns and header for the key of a space, or null when it has none.
 * The patterns cover only the origin of the space's own address (http and websocket).
 * header() gives the value for one request, '' when there is nothing to send (then no header is set).
 *
 * bearer: null while the sign-in is off, else () => the sign-in of this run ('' while there is none).
 * A space marked `anmeldung` then gets the sign-in (art 'anmeldung'), read anew on every call, so a
 * renewed one goes at once; its key is not sent, not even in place of a missing sign-in. The sign-in
 * goes only over https or to this machine; another address gets nothing (one log line, no address).
 * Every other space keeps its key as before (art 'schluessel').
 *
 * marke: () => the slug of the active brand ('' while there is none), or null. A space with the sign-in
 * that is brand-aware (marken.js, `markenfaehig` defaults to markenfaehigeListe(env): Abrechnung, Portfolio, Coding,
 * Marketing, and Sales with its switch) also gets
 * kopfOrganisation(): the slug for X-VibeMind-Organisation, read anew on every call. Never any other space.
 */
function authFor(space, env = process.env, bearer = null, logger = console, { marke = null, markenfaehig: liste = markenfaehigeListe(env) } = {}) {
  if (!space.url) return null;
  if (typeof bearer === 'function' && space.anmeldung) {
    const address = new URL(space.url);
    if (address.protocol !== 'https:' && !OWN_MACHINE.includes(address.hostname)) {
      logger.log(`[ExternalSpaces] ${space.label || space.id}: Anmeldung geht nur verschluesselt oder an diesen Rechner, wird nicht mitgegeben`);
      return null;
    }
    const header = () => {
      const value = bearer();
      return typeof value === 'string' && value ? `Bearer ${value}` : '';
    };
    const auth = { ...ownOrigins(space.url), header, art: 'anmeldung' };
    if (typeof marke === 'function' && !space.custom && markenfaehig(space.id, liste)) {
      auth.kopfOrganisation = () => {
        const slug = marke();
        return typeof slug === 'string' ? slug : '';
      };
    }
    return auth;
  }
  if (!space.bearerEnv) return null;
  const key = typeof env[space.bearerEnv] === 'string' ? env[space.bearerEnv].trim() : '';
  if (!key) return null;
  const value = `Bearer ${key}`;
  return { ...ownOrigins(space.url), header: () => value, art: 'schluessel' };
}

/** True for an IPv4 address in the shared range of the tailnet (RFC 6598: first byte 100, second 64-127). */
function inTailnet(hostname) {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  return Boolean(parts) && Number(parts[1]) === 100 && Number(parts[2]) >= 64 && Number(parts[2]) <= 127;
}

/** The host of an address, '' when it is none. */
function hostOf(text) {
  try { return new URL(text).hostname; } catch (_) { return ''; }
}

/**
 * The entry address of a space (space.einstiegEnv), through which its first load goes with the sign-in
 * of the app, or null. LearnHouse turns the sign-in into a session of its own there and sends the page
 * on to its web address; that redirect is not under the pattern and gets no header.
 *
 * { url: the address without query and fragment, pattern: url + '*' for webRequest,
 *   header: () => 'Bearer …', read anew on every call ('' while there is no sign-in) }.
 * null: no einstiegEnv, an empty value, the sign-in off (bearer no function), no http(s) address, or a
 * way the sign-in may not travel. It goes over https, to this machine, or over plain http only to a
 * tailnet address that is the machine of the space's own web address; anything else gets one log line
 * without the address.
 */
function einstiegFor(space, env = process.env, bearer = null, logger = console) {
  if (!space || !space.einstiegEnv) return null;
  const text = typeof env[space.einstiegEnv] === 'string' ? env[space.einstiegEnv].trim() : '';
  if (!text || typeof bearer !== 'function') return null;
  let address;
  try { address = new URL(text); } catch (_) { return null; }
  if (address.protocol !== 'http:' && address.protocol !== 'https:') return null;
  const allowed = address.protocol === 'https:' || OWN_MACHINE.includes(address.hostname)
    || (inTailnet(address.hostname) && address.hostname === hostOf(space.url));
  if (!allowed) {
    logger.log(`[ExternalSpaces] ${space.label || space.id}: Einstieg geht nur verschluesselt, an diesen Rechner oder im Tailnet an den Rechner des Space, wird nicht genutzt`);
    return null;
  }
  const url = `${address.origin}${address.pathname}`;
  const header = () => {
    const value = bearer();
    return typeof value === 'string' && value ? `Bearer ${value}` : '';
  };
  return { url, pattern: `${url}*`, header };
}

/** Path and query of an address ("/kurs/7?teil=2"), '/' when it is none: where the entry sends the page on. */
function pathAndQuery(text) {
  try {
    const url = new URL(text);
    return `${url.pathname}${url.search}`;
  } catch (_) {
    return '/';
  }
}

/** The address of a request without query and fragment; '' when it is none. */
function withoutQuery(text) {
  try {
    const url = new URL(text);
    return `${url.origin}${url.pathname}`;
  } catch (_) {
    return '';
  }
}

/** The patterns and origins of an address; the two local names count as one place. */
function ownOrigins(address) {
  const origin = new URL(address);
  const hosts = origin.hostname === '127.0.0.1' || origin.hostname === 'localhost'
    ? ['127.0.0.1', 'localhost'] : [origin.hostname];
  const port = origin.port ? `:${origin.port}` : '';
  const ws = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  const urls = hosts.flatMap((host) => [`${origin.protocol}//${host}${port}/*`, `${ws}//${host}${port}/*`]);
  const origins = hosts.map((host) => `${origin.protocol}//${host}${port}`);
  return { urls, origins };
}

/**
 * The request comes from the space's own page, so its key may go with it. A page of another
 * origin (a site the view was led to, a foreign iframe inside the space) must not use the key:
 * the header is added by the main process, the page would get the user's access for free.
 * Navigations of the whole view count from the page being left; the first load (no page yet,
 * or the status card) is the app's own.
 */
function fromOwnPage(details, origins) {
  const contents = details && details.webContents;
  const current = contents && typeof contents.getURL === 'function' ? contents.getURL() : '';
  const page = details && details.resourceType !== 'mainFrame' && details.frame && details.frame.url
    ? details.frame.url : current;
  if (!page || page === 'about:blank' || page.startsWith('data:')) return Boolean(details) && details.resourceType === 'mainFrame';
  try {
    return origins.includes(new URL(page).origin);
  } catch (_) {
    return false;
  }
}

/**
 * The address of a path inside a space, or '' when the text is not a plain path of that space.
 * A task result names only the path ("/seite/7#anker"); the base address stays in the environment.
 * Anything that could leave the space (a scheme, "//host", a backslash) is refused.
 *
 * The path comes out of a task result, which an agent wrote: it is not trusted. The page is
 * signed in, so loading an arbitrary address of it could act in the user's name. Therefore only
 * the pages listed for the space (allowed: a page or anything below it) are taken, without a
 * query, without ".." and without escapes; a fragment ("#anker") may follow.
 */
function pathTarget(spaceUrl, pathText, allowed, { query: mitQuery = false } = {}) {
  let text = typeof pathText === 'string' ? pathText.trim() : '';
  if (!spaceUrl || !Array.isArray(allowed) || !allowed.length) return '';
  // Only the way of a clicked link (reiterFuerLink, { query: true }) may carry a query, and only one
  // that queryErlaubt takes. A task result never does: its paths stay as before.
  let query = '';
  if (mitQuery) {
    const hash = text.indexOf('#');
    const beforeHash = hash < 0 ? text : text.slice(0, hash);
    const mark = beforeHash.indexOf('?');
    if (mark >= 0) {
      query = beforeHash.slice(mark + 1);
      if (!queryErlaubt(query)) return '';
      text = beforeHash.slice(0, mark) + (hash < 0 ? '' : text.slice(hash));
    }
  }
  if (!/^\/(?![\/\\])[A-Za-z0-9_\-.~\/]*(#[A-Za-z0-9_\-]*)?$/.test(text) || text.length > 256) return '';
  const page = text.split('#')[0];
  if (page.split('/').includes('..')) return '';
  if (!allowed.some((entry) => page === entry || (entry !== '/' && page.startsWith(entry + '/')))) return '';
  try {
    const base = new URL(spaceUrl);
    const target = new URL(text, base);
    if (target.origin !== base.origin || target.pathname !== page) return '';
    if (query) target.search = `?${query}`;
    return target.href;
  } catch (_) {
    return '';
  }
}

const QUERY_ZEICHEN = /^[A-Za-z0-9\-_.=&%]{1,256}$/;
// decoded: control characters (C0, DEL, C1) and what could leave the page or break out of an attribute
const QUERY_VERBOTEN = /[\u0000-\u001f\u007f-\u009f\/\\?#<>"']/;

/**
 * A query (the text after "?", before "#") a link may take into a tab: 1 to 256 characters of
 * A-Z a-z 0-9 - _ . = & %, every "%" followed by exactly two hex digits, and once decoded no control
 * character and none of / \ ? # < > " '. An empty query is refused (the link stays with the browser).
 */
function queryErlaubt(query) {
  if (typeof query !== 'string' || !QUERY_ZEICHEN.test(query)) return false;
  if (/%(?![0-9A-Fa-f]{2})/.test(query)) return false;
  let decoded;
  try { decoded = decodeURIComponent(query); } catch (_) { return false; } // not UTF-8
  return !QUERY_VERBOTEN.test(decoded);
}

/** An encoded ".", "/" or "\" in a path: a service that decodes it sees another path than the one checked here. */
const KODIERTE_TRENNER = /%2e|%2f|%5c/i;

/**
 * The tab a link belongs to: { id, pfad } when `text` is a full address of a page listed for one of
 * `spaces` (each { id, url, paths }), else null. A link clicked in the embedded Rowboat view then opens
 * that tab (its own session, the sign-in stays) instead of the system browser.
 *
 * The link was written by an agent: it is not trusted. Only http(s), no user or password in it, at most
 * one query and only one queryErlaubt takes (else the link stays with the browser), and no "." / ".." or
 * escapes in its path; the URL parser would resolve those away, so the raw text is checked. The origin
 * must be exactly the origin of the space's own address (the two local names count as one place, as in
 * ownOrigins); the path with its query and fragment must pass pathTarget (with { query: true }) against
 * the pages listed for the space. `pfad` is path + "?query" + "#fragment", as goTo(id, pfad, { query: true })
 * loads it.
 */
function reiterFuerLink(text, spaces) {
  if (typeof text !== 'string' || !text || text.length > 2048 || !Array.isArray(spaces)) return null;
  let link;
  try { link = new URL(text); } catch (_) { return null; }
  if (link.protocol !== 'http:' && link.protocol !== 'https:') return null;
  if (link.username || link.password) return null;
  const raw = text.split('#')[0];
  // At most one "?"; the query is checked by queryErlaubt (in pathTarget), the path stays strict.
  const parts = raw.split('?');
  if (parts.length > 2) return null;
  const [rawUrl, query = null] = parts;
  if (query !== null && !queryErlaubt(query)) return null;
  if (rawUrl.includes('\\') || KODIERTE_TRENNER.test(rawUrl)) return null;
  const rawPath = rawUrl.replace(/^[a-z]+:\/\/[^/]*/i, '');
  if (rawPath.split('/').some((part) => part === '.' || part === '..')) return null;
  const pfad = `${link.pathname}${query !== null ? `?${query}` : ''}${link.hash}`;
  for (const space of spaces) {
    if (!space || typeof space.id !== 'string' || !space.url || !Array.isArray(space.paths) || !space.paths.length) continue;
    let origins;
    try { origins = ownOrigins(space.url).origins; } catch (_) { continue; }
    if (!origins.includes(link.origin)) continue;
    if (pathTarget(space.url, pfad, space.paths, { query: true })) return { id: space.id, pfad };
  }
  return null;
}

/** The space whose calendar shows as a second view (kalender-ansicht.js); its jumps go to the tab of this space only. */
const KALENDER_SPACE = 'sales';
// what encodeURIComponent leaves as it is, "/" between the parts and whole escapes; no "?" and no "#"
const KALENDER_PFAD = /^\/(?!\/)(?:[A-Za-z0-9\-_.!~*'()\/]|%[0-9A-Fa-f]{2})+$/;

/**
 * The address of a jump from the calendar inside its space, or ''. Unlike pathTarget (links and paths an agent
 * wrote) the path may carry escapes: the page of an appointment is /termine/<encodeURIComponent(uid)>, and a uid
 * has an "@", often a "#" or ":". Refused stay an encoded ".", "/", "\" or "%" (KODIERTER_PFAD: the service would
 * read another path than the one checked here), control characters and escapes that are no UTF-8. Only the pages
 * listed for the space. No query and no fragment: the links of the calendar (contact, approvals, appointment)
 * have none.
 */
function kalenderZiel(spaceUrl, pfad, allowed) {
  if (!spaceUrl || !Array.isArray(allowed) || typeof pfad !== 'string' || pfad.length > 2048) return '';
  if (!KALENDER_PFAD.test(pfad) || KODIERTER_PFAD.test(pfad)) return '';
  if (!allowed.some((entry) => pfad === entry || (entry !== '/' && pfad.startsWith(`${entry}/`)))) return '';
  try {
    if (/[\u0000-\u001f\u007f-\u009f]/.test(decodeURIComponent(pfad))) return '';
    const base = new URL(spaceUrl);
    const target = new URL(pfad, base);
    // the parser resolves "." and "..": what is loaded has to be the path that was checked
    return target.origin === base.origin && target.pathname === pfad ? target.href : '';
  } catch (_) {
    return '';
  }
}

/**
 * { id, pfad } when `text` is the full address of a page of `space` its calendar may jump to (kalenderZiel), else
 * null. Only in the form the browser itself gives it, on the origin of the space as in reiterFuerLink; an address
 * with a user in it or another scheme (blob:) does not begin with that origin.
 */
function reiterFuerKalender(text, space) {
  if (typeof text !== 'string' || !space || !space.url) return null;
  let link;
  let origins;
  try {
    link = new URL(text);
    origins = ownOrigins(space.url).origins;
  } catch (_) {
    return null;
  }
  if (link.href !== text || !origins.includes(link.origin) || !text.startsWith(`${link.origin}/`)) return null;
  const pfad = text.slice(link.origin.length);
  return kalenderZiel(space.url, pfad, space.paths) ? { id: space.id, pfad } : null;
}

/** Height of the bar with "Zurück" and "Start" above an embedded page (renderer/space-bar.js). */
const BAR_HEIGHT = 28;

/** Where an address points, without query and fragment: "https://host:port/pfad" (no trailing slash). */
function placeOf(text) {
  try {
    const url = new URL(text);
    if (!['http:', 'https:', 'file:'].includes(url.protocol)) return '';
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch (_) {
    return '';
  }
}

/**
 * The bar of the space on screen: shown once the page has left its start address, with "Zurück"
 * when its history allows it. At the start address there is no bar: going back from there only
 * leads into the sign-in detour the page came through. A status card (service not there) gets
 * none either. Only yes/no reach the renderer, never an address.
 * landed: the places the page went to on its own right after loading (e.g. "/" -> "/anmelden");
 * they count as the start as well.
 */
function barState(startUrl, currentUrl, canGoBack, card, landed = []) {
  const here = placeOf(currentUrl);
  const start = placeOf(startUrl);
  const verlassen = Boolean(!card && here && start && here !== start && !landed.includes(here));
  return { verlassen, zurueck: verlassen && Boolean(canGoBack) };
}

/** How long after a load a navigation still counts as the page landing by itself (a redirect). */
const LANDING_MS = 5000;

/**
 * Where "Zurück" leads: the nearest earlier history entry that shows a different page. Entries
 * with the same address (a sign-in detour, a redirect, a reload) are skipped, so one press always
 * changes what is on screen. An entry whose address is not known counts as different.
 * places: index -> place (see placeOf), active: the index on screen. Returns the index, or -1.
 */
function backTarget(places, active) {
  const here = places[active];
  for (let i = active - 1; i >= 0; i--) {
    if (!places[i] || places[i] !== here) return i;
  }
  return -1;
}

/** Adds the header (key or sign-in) unless the page already sent its own Authorization header. */
function withAuthorization(requestHeaders, header) {
  const has = Object.keys(requestHeaders || {}).some((name) => name.toLowerCase() === 'authorization');
  return has ? requestHeaders : { ...requestHeaders, Authorization: header };
}

/** The name of the header that carries the active brand (marken.js). */
const KOPF_ORGANISATION = 'X-VibeMind-Organisation';

/** The headers without any X-VibeMind-Organisation (any case). */
function withoutOrganisation(requestHeaders) {
  return Object.fromEntries(Object.entries(requestHeaders || {}).filter(([name]) => name.toLowerCase() !== KOPF_ORGANISATION.toLowerCase()));
}

/** Sets the active brand; one the page sent itself (any case) is replaced, so the page cannot pick another. */
function withOrganisation(requestHeaders, slug) {
  return { ...withoutOrganisation(requestHeaders), [KOPF_ORGANISATION]: slug };
}

/**
 * The headers a request of a space's own page gets from the main process: the sign-in or key, and the brand.
 * A space with the sign-in never passes on an X-VibeMind-Organisation of its page: only the app sets one,
 * and only for a brand-aware space with an active brand.
 */
function mainHeaders(requestHeaders, auth) {
  const eigene = auth.art === 'anmeldung' ? withoutOrganisation(requestHeaders) : requestHeaders;
  const header = auth.header();
  const withAuth = header ? withAuthorization(eigene, header) : eigene;
  // The brand goes whenever one is active, also without a sign-in value (expired, Zugang unreachable):
  // else the service would fall back to its home brand and serve that brand's data under another.
  const slug = auth.kopfOrganisation ? auth.kopfOrganisation() : '';
  return slug ? withOrganisation(withAuth, slug) : withAuth;
}

/** The headers of any request to a space's origin: its own page gets mainHeaders, another page nothing added. */
function headersFor(details, auth) {
  if (fromOwnPage(details, auth.origins)) return mainHeaders(details.requestHeaders, auth);
  return auth.art === 'anmeldung' ? withoutOrganisation(details.requestHeaders) : details.requestHeaders;
}

/** The address of Verwaltung with the active brand preselected (`org=`); without a brand the plain address. */
function mitOrganisation(address, slug) {
  if (!address || typeof slug !== 'string' || !slug) return address;
  const url = new URL(address);
  url.searchParams.set('org', slug);
  return url.href;
}

/**
 * How long the check before loading waits for a space switched to the sign-in of the app (mitAppAnmeldung):
 * its answer is a whole page, or a notice after its own wait for the access service. Others keep the 2 s.
 */
const PRUEFUNG_MIT_ANMELDUNG_MS = 15000;

/** jsonLesen: how long one answer may take, and how big it may be. */
const LESEN_FRIST_MS = 15000;
const LESEN_MAX_BYTES = 256 * 1024;

/** The body of a response as text; throws as soon as it is longer than `max` bytes. */
async function begrenztLesen(response, max) {
  const parts = [];
  let size = 0;
  for await (const part of response.body || []) { // leaving the loop ends the download
    size += part.byteLength;
    if (size > max) throw new Error('Antwort zu gross');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** True for a space with a switch of its own (anmeldungEnv) that really gets the sign-in of the app (`auth` of authFor). */
function mitAppAnmeldung(space, auth) {
  return Boolean(space.anmeldungEnv && auth && auth.art === 'anmeldung');
}

/** An encoded control character, or an encoded "%" (a second decoding would give yet another path). */
const KODIERTE_STEUERZEICHEN = /%[01]|%7f|%25/i;

/**
 * True when a new window (`details` of setWindowOpenHandler) opens in the view itself, with the sign-in of the
 * app: a document or picture of the space (fensterPfade) on its own origin, asked for by a plain link. Electron
 * does not say which frame asked. A foreign frame inside the page could ask too, so a referrer that is there
 * must be the space's own. Sales sends none (Referrer-Policy: no-referrer), and neither does a sandboxed frame:
 * then only the list decides, so nothing may stand there that does more than read.
 */
function inDerAnsicht({ url, referrer, postBody }, space, auth) {
  if (!space.fensterPfade || postBody) return false;
  try {
    const target = new URL(url);
    if (!/^https?:$/.test(target.protocol) || !auth.origins.includes(target.origin)) return false;
    if (referrer && referrer.url && !auth.origins.includes(new URL(referrer.url).origin)) return false;
    // The service decodes the path before it picks the page. A name that needs one of these goes to the browser.
    if (KODIERTE_TRENNER.test(target.pathname) || KODIERTE_STEUERZEICHEN.test(target.pathname)) return false;
    return space.fensterPfade.test(target.pathname);
  } catch (_) {
    return false;
  }
}

class ExternalSpaceManager {
  constructor(mainWindow, dependencies = {}) {
    const { BrowserView, shell } = resolveElectronParts(dependencies, ['BrowserView', 'shell']);
    this.BrowserView = BrowserView;
    this.shell = shell;
    this.mainWindow = mainWindow;
    this._env = dependencies.env || process.env;
    this._overlayDeps = dependencies.overlayDeps || {};
    this._log = dependencies.logger || console;
    // access kind -> (spaceUrl, env) => cookie for session.cookies.set, or null (or a promise of it)
    this._accessCookies = dependencies.accessCookies || {
      'learning-huelle': require('./learning-access').learningAccessCookie,
      'events-dienst': require('./events-access').eventsAccessCookie,
    };
    this._ready = new Map();  // id -> promise that settles once the first load was started
    this._issued = new Map(); // id -> access cookie set for this space (main process only)
    this._pathOnOpen = new Map(); // id -> address inside the space to go to when it is opened next (goTo)
    this._wanted = new Map();     // id -> { target, detour } a path on its way, see _navigated
    this._places = new Map();     // id -> [place per history index], see _remember and backTarget
    this._landing = new Map();    // id -> { until, places } where the page went by itself after a load
    this._now = dependencies.now || Date.now;
    // () => the spaces the signed-in person may use, or null when the sign-in is off
    this._erlaubt = dependencies.erlaubt || (() => null);
    // () => the sign-in of this run ('' while there is none), or null when the sign-in is off (authFor)
    this._bearer = typeof dependencies.bearer === 'function' ? dependencies.bearer : null;
    // () => the slug of the active brand ('' while there is none), or null when the sign-in is off
    this._marke = typeof dependencies.marke === 'function' ? dependencies.marke : null;
    // the brand-aware spaces (marken.js); a list of its own only in tests
    this._markenfaehig = Array.isArray(dependencies.markenfaehig) ? dependencies.markenfaehig : markenfaehigeListe(this._env);
    this.spaces = new Map(resolveSpaces(this._env, this._log).map((space) => [space.id, space]));
    this.views = new Map();   // id -> { view, result }
    this.visibleId = null;
    this.column = null;       // the chat view on screen beside the page of the visible space, or null
    this.topOffset = 32 + 43; // titlebar + tab bar, as for the other overlays
    if (mainWindow) mainWindow.on('resize', () => this._updateBounds());
  }

  /** True when the space exists and the signed-in person may use it. Every way in asks this. */
  has(id) { return this.spaces.has(id) && this._allowed(id); }

  /** has(), and the space has a page to show: an address or a page of the app. Without one its tab shows a card only. */
  eingerichtet(id) {
    const space = this.has(id) ? this.spaces.get(id) : null;
    return Boolean(space && (space.url || space.file));
  }

  _allowed(id) {
    // the same rule as for the page: with the sign-in off everything but the role spaces, and a custom space
    // only on its own brand, Aufträge only on the home brand (zugang-bereiche.js)
    return erlaubteExterne([this.spaces.get(id) || { id }], this._erlaubt(), this._slug()).length === 1;
  }

  /**
   * A space taken away while it is on screen, or a space of another brand, leaves the screen. Returns its id or
   * null. An open view of a space of the home brand (NUR_HEIMMARKE) that is no longer allowed is also closed and
   * forgotten, on screen or not; the return value names only the space that was on screen.
   */
  closeDisallowed() {
    const sichtbar = this.visibleId;
    const weg = sichtbar && !this._allowed(sichtbar) ? sichtbar : null;
    if (weg) this._takeOff(weg);
    for (const id of NUR_HEIMMARKE) {
      if (this.views.has(id) && !this._allowed(id)) this._forgetView(id); // off screen by now
    }
    return weg;
  }

  /** True when `sender` is the page the app ships for this space (its own view, a local file). */
  ownsPage(id, sender) {
    const space = this.spaces.get(id);
    const entry = this.views.get(id);
    if (!space || !space.file || !entry || !sender || entry.view.webContents !== sender) return false;
    const url = typeof sender.getURL === 'function' ? sender.getURL() : '';
    return typeof url === 'string' && url.startsWith('file:');
  }

  /**
   * True when `sender` is the chat column of this space (its own view, a local file). Only a listed space
   * has a column (_chatOf); the page of the service, another space and a column led elsewhere never count.
   */
  ownsChat(id, sender) {
    const space = this.spaces.get(id);
    const entry = this.views.get(id);
    if (!space || !this._chatOf(space) || !entry || !entry.chat || !sender || entry.chat.webContents !== sender) return false;
    const url = typeof sender.getURL === 'function' ? sender.getURL() : '';
    return typeof url === 'string' && url.startsWith('file:');
  }

  /**
   * The chat column of a space ({ seite, preload, breite }), or null. Never for a custom space, and a column
   * bound to the home brand (nurHeimMarke) never while another brand is active. ownsChat asks this, so the
   * chat of such a column is refused then (main.js abrechnung:chat-send).
   */
  _chatOf(space) {
    const chat = space && !space.custom ? space.chat : null;
    if (chat && chat.nurHeimMarke === true && this._slug() && this._slug() !== HEIM_MARKE) return null;
    return chat && typeof chat.seite === 'string' && typeof chat.preload === 'string' && Number.isInteger(chat.breite) && chat.breite > 0
      ? chat : null;
  }

  /**
   * The active brand changed: every column bound to the home brand is taken off screen, closed and forgotten,
   * so no conversation of before stays. The space on screen gets a fresh column when the new brand allows one.
   */
  _spaltenNachWechsel() {
    const fenster = this.mainWindow;
    for (const [id, entry] of this.views) {
      const space = this.spaces.get(id);
      const chat = space && !space.custom ? space.chat : null;
      if (!chat || chat.nurHeimMarke !== true) continue;
      const alt = entry.chat;
      if (alt) {
        if (this.column === alt) {
          if (fenster && typeof fenster.removeBrowserView === 'function') fenster.removeBrowserView(alt);
          this.column = null;
        }
        entry.chat = null;
        try {
          if (typeof alt.webContents.close === 'function' && !(typeof alt.webContents.isDestroyed === 'function' && alt.webContents.isDestroyed())) alt.webContents.close();
        } catch (error) {
          this._log.log(`[ExternalSpaces] ${id}: Spalte nicht geschlossen (${error && error.name})`);
        }
      }
      if (this.visibleId === id && this._chatOf(space) && fenster && typeof fenster.addBrowserView === 'function') {
        entry.chat = this._createChat(id);
        fenster.addBrowserView(entry.chat);
        this.column = entry.chat;
      }
    }
    this._updateBounds();
  }

  /**
   * The view of the chat column: a page shipped with the app with its own bridge, in a session of its own.
   * It stays on its file and opens no window; it gets the VibeMind look with the colour of the tab.
   */
  _createChat(id) {
    const space = this.spaces.get(id);
    const chat = this._chatOf(space);
    const file = path.join(__dirname, chat.seite);
    const view = new this.BrowserView({ webPreferences: {
      partition: `persist:space-${id}-chat`,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, chat.preload),
    } });
    applyVibeMindLook(view.webContents, id, { extraCss: ORDERS_LOOK, accentRgb: rgbOf(space.color),
      logger: { warn: (m) => this._log.log(m) } });
    const own = require('node:url').pathToFileURL(file).href;
    const stay = (event, url) => { if (url !== own) event.preventDefault(); };
    view.webContents.on('will-navigate', stay);
    view.webContents.on('will-redirect', stay);
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.loadFile(file);
    return view;
  }

  /** Loads the start of a space; what the page does by itself in the next moments is its landing. */
  _startLoad(id) {
    const entry = this.views.get(id);
    if (entry) entry.broken = false; // a fresh load mends a broken page
    this._landing.set(id, { until: this._now() + LANDING_MS, places: [] });
    return this._load(id);
  }

  _load(id) {
    const space = this.spaces.get(id);
    const entry = this.views.get(id);
    entry.result = null;
    // An older check may end after a newer load (a brand switch, "Start"): it finds its view gone, so it
    // neither reports a result nor puts its page or status card over the newer one.
    const lauf = entry.lauf = (entry.lauf || 0) + 1;
    const contents = entry.view.webContents;
    const ansicht = {
      isDestroyed: () => entry.lauf !== lauf || Boolean(contents.isDestroyed && contents.isDestroyed()),
      loadURL: (url) => contents.loadURL(url),
      loadFile: (file) => contents.loadFile(file),
    };
    return loadOverlay(ansicht, { space: space.label, targets: this._targets(space), logName: space.custom ? space.id : undefined, hint: space.hint },
      { ...this._overlayDeps, onResult: (result) => { entry.result = result; } });
  }

  _targets(space) {
    if (space.file) return [{ kind: 'file', path: space.file }];
    if (!space.url) return [];
    const onOpen = this._pathOnOpen.get(space.id);
    this._pathOnOpen.delete(space.id);
    const goal = onOpen || this._startGoal(space);
    const einstieg = this._einstieg(space);
    // With an entry address the view loads it, and LearnHouse sends the page on to `weiter`. The check
    // before loading stays on the web address (checkUrl): if the check called the entry, it would
    // issue a second session.
    const target = einstieg
      ? { kind: 'url', url: `${einstieg.url}?weiter=${encodeURIComponent(pathAndQuery(goal))}`, checkUrl: goal, expectTitle: space.expectTitle }
      : { kind: 'url', url: goal, expectTitle: space.expectTitle };
    // The check before loading runs in the main process, outside the view's session: without
    // the access cookie it would see the refusal (403) that the signed-in page never gets.
    const cookie = this._issued.get(space.id);
    if (cookie) target.headers = { Cookie: `${cookie.name}=${cookie.value}` };
    // The same for a key or the sign-in: the view sends it (onBeforeSendHeaders), so the check sends
    // it too. The target is the space's own address or a page of it, never another origin.
    // A space with an entry address has no key and no sign-in of authFor (see _einstieg); the check never
    // carries the sign-in there.
    const auth = einstieg ? null : this._auth(space);
    const ownOrigin = !!auth && new URL(goal).origin === new URL(space.url).origin;
    const header = ownOrigin ? auth.header() : '';
    if (header) target.headers = { ...(target.headers || {}), Authorization: header };
    // The brand goes as the view sends it (mainHeaders): whenever one is active, with or without a sign-in value.
    const slug = ownOrigin && auth.kopfOrganisation ? auth.kopfOrganisation() : '';
    if (slug) target.headers = { ...(target.headers || {}), [KOPF_ORGANISATION]: slug };
    // A space switched to the sign-in of the app explains a refusal on a page of its own (checkOverlayTarget).
    if (space.anmeldungEnv && space.anmeldung) target.hinweisErlaubt = true;
    // With the sign-in the check builds the whole start page there and asks the access service: give it longer.
    if (mitAppAnmeldung(space, auth)) {
      target.timeoutMs = PRUEFUNG_MIT_ANMELDUNG_MS;
      const landing = this._landing.get(space.id);
      if (landing) landing.wartet = true; // counts from the first page that arrives (_remember), not from here
    }
    return [target];
  }

  /** The key or sign-in of a space for this run (authFor), with the active brand where the space follows it. */
  _auth(space) {
    return authFor(space, this._env, this._bearer, this._log, { marke: this._marke, markenfaehig: this._markenfaehig });
  }

  /** The session of a space: each space keeps its own sign-in. */
  _partition(id) { return `persist:space-${id}`; }

  /**
   * Sets the header hook of a space (`auth` of authFor) on its session. A session has one such hook: a later
   * call replaces the earlier one, with the same rule.
   */
  _koepfeSetzen(session, auth) {
    // header() on every request: a renewed sign-in goes at once; '' (none right now) sets no header.
    // A brand-aware space also gets the active brand (X-VibeMind-Organisation), read anew as well.
    session.webRequest.onBeforeSendHeaders({ urls: auth.urls }, (details, callback) => {
      callback({ requestHeaders: headersFor(details, auth) });
    });
  }

  /**
   * What a second view of a space needs to run in the session of its tab, also while there is no tab yet:
   * { url, origins, partition, koepfe(session) }; koepfe sets the same header hook as the tab.
   * Else { stand }: 'kein-zugang' (no such space, or not for this person), 'nicht-erreichbar' (the space does
   * not get the sign-in of the app, see mitAppAnmeldung), 'andere-marke' (no active brand would go along: the
   * service would fall back to its home brand).
   */
  zweiteAnsicht(id) {
    const { stand, space, auth } = this._zugang(id);
    if (stand) return { stand };
    return { url: space.url, origins: auth.origins, partition: this._partition(id), koepfe: (session) => this._koepfeSetzen(session, auth) };
  }

  /** { space, auth } when the person may use the space with the sign-in and brand of the app, else { stand } (zweiteAnsicht). */
  _zugang(id) {
    if (!this.has(id)) return { stand: 'kein-zugang' };
    const space = this.spaces.get(id);
    const auth = this._auth(space);
    if (!mitAppAnmeldung(space, auth)) return { stand: 'nicht-erreichbar' };
    if (!auth.kopfOrganisation || !auth.kopfOrganisation()) return { stand: 'andere-marke' };
    return { space, auth };
  }

  /**
   * Reads one fixed page of a space (`pfad` comes from the app, never from a page) in the main process, with the
   * headers its tab sends (mainHeaders). Returns { stand } as zweiteAnsicht, else { url, origins, code, koepfe, daten }:
   * no redirect is followed, and `daten` is the JSON of a 2xx answer only. Throws when no such answer comes: the
   * service gone or too slow, another type than JSON, too big.
   */
  async jsonLesen(id, pfad) {
    const { stand, space, auth } = this._zugang(id);
    if (stand) return { stand };
    const target = new URL(pfad, space.url);
    if (!auth.origins.includes(target.origin)) throw new Error('fremde Adresse');
    const response = await (this._overlayDeps.fetchImpl || globalThis.fetch)(target.href, {
      headers: mainHeaders({ Accept: 'application/json' }, auth), redirect: 'manual', signal: AbortSignal.timeout(LESEN_FRIST_MS),
    });
    const antwort = { url: space.url, origins: auth.origins, code: response.status, koepfe: Object.fromEntries(response.headers) };
    if (!response.ok) {
      await cancelBody(response);
      return antwort;
    }
    if (!/^application\/json\s*(?:;|$)/i.test(antwort.koepfe['content-type'] || '')) {
      await cancelBody(response);
      throw new Error('kein JSON');
    }
    return { ...antwort, daten: JSON.parse(await begrenztLesen(response, LESEN_MAX_BYTES)) };
  }

  /** The slug of the active brand, '' when there is none (or the sign-in is off). */
  _slug() {
    const slug = this._marke ? this._marke() : '';
    return typeof slug === 'string' ? slug : '';
  }

  /** Where a fresh load of a space starts: its address; Verwaltung with the active brand preselected. */
  _startGoal(space) {
    return space.id === 'verwaltung' && !space.custom ? mitOrganisation(space.url, this._slug()) : space.url;
  }

  /**
   * The active brand changed (anmeldung-start.js beiAenderung): every open view of a brand-aware space
   * the person may still use, and the Verwaltung tab, load afresh from their start, so the page asks
   * again with the new brand (Verwaltung with org=<slug>). What the old page went through (its places for
   * the way back, its landing) is forgotten: no way back leads into a page of the old brand. A chat column
   * bound to the home brand goes off screen first (_spaltenNachWechsel). A view that is not open stays
   * unopened. Returns the ids loaded again.
   */
  neuLadenMarkenfaehig() {
    this._spaltenNachWechsel();
    const geladen = [];
    for (const id of [...this.views.keys()]) {
      const space = this.spaces.get(id);
      if (!space || space.custom || !this._allowed(id)) continue;
      if (id !== 'verwaltung' && !markenfaehig(id, this._markenfaehig)) continue;
      for (const map of [this._pathOnOpen, this._wanted, this._places, this._landing]) map.delete(id);
      this._startLoad(id);
      geladen.push(id);
    }
    if (geladen.length) this._log.log(`[ExternalSpaces] Marke gewechselt, neu geladen: ${geladen.join(', ')}`);
    return geladen;
  }

  /**
   * The entry address of a listed space for this run, or null (einstiegFor). Not together with a key or
   * the sign-in of authFor: a session has one header hook, and that combination is not supported.
   */
  _einstieg(space) {
    if (!space || space.custom || space.file || !space.url || space.anmeldung || space.bearerEnv) return null;
    return einstiegFor(space, this._env, this._bearer, this._log);
  }

  _create(id) {
    const space = this.spaces.get(id);
    const auth = this._auth(space);
    const appAnmeldung = mitAppAnmeldung(space, auth);
    const webPreferences = {
      partition: this._partition(id),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // its new windows open in this view (setWindowOpenHandler below): a PDF needs the viewer of the browser
      ...(appAnmeldung ? { plugins: true } : {}),
    };
    // Only a page shipped with the app gets a bridge; a remote page never does.
    if (space.file && space.preload) webPreferences.preload = path.join(__dirname, space.preload);
    const view = new this.BrowserView({ webPreferences });
    // A generated page often sets no background of its own; the view would then be see-through and the
    // 3D scene would show behind the form. A custom space gets the white of a plain browser page.
    if (space.custom) view.setBackgroundColor('#ffffff');
    // H3: a space with a look block gets the VibeMind look after every load, accent = its scene colour.
    // Only our own pages have one so far; a service of another session is left as it is.
    if (space.look) {
      applyVibeMindLook(view.webContents, space.id, { extraCss: space.look, accentRgb: rgbOf(space.color),
        logger: { warn: (m) => this._log.log(m) } });
    }
    if (auth) {
      this._koepfeSetzen(view.webContents.session, auth);
      this._log.log(`[ExternalSpaces] ${space.label}: ${auth.art === 'anmeldung' ? 'Anmeldung' : `Schluessel aus ${space.bearerEnv}`} wird mitgegeben`);
    }
    // The entry address gets the sign-in, and only the page load to exactly that address (no query
    // compared); header() on every request, '' sets nothing. The redirect to the web address is not
    // under the pattern. Never together with auth (_einstieg), so this is the session's only hook.
    const einstieg = auth ? null : this._einstieg(space);
    if (einstieg) {
      view.webContents.session.webRequest.onBeforeSendHeaders({ urls: [einstieg.pattern] }, (details, callback) => {
        const header = details.resourceType === 'mainFrame' && withoutQuery(details.url) === einstieg.url ? einstieg.header() : '';
        callback({ requestHeaders: header ? withAuthorization(details.requestHeaders, header) : details.requestHeaders });
      });
      this._log.log(`[ExternalSpaces] ${space.label}: Anmeldung ueber den Einstieg`);
    }
    // A view that carries a key or the sign-in, and the view of a custom space (generated code), stays
    // on its own origin; another address opens in the browser. No header is added for a custom space.
    const stayOn = auth ? auth.origins : (space.custom && space.url ? ownOrigins(space.url).origins : null);
    if (stayOn) {
      const stay = (event, url) => {
        let target;
        try { target = new URL(url); } catch (_) { event.preventDefault(); return; }
        if (stayOn.includes(target.origin)) return;
        event.preventDefault();
        if (target.protocol === 'http:' || target.protocol === 'https:') this.shell.openExternal(url);
        // a mail link of a space switched to the sign-in of the app: to the mail program, as without the switch
        else if (appAnmeldung && target.protocol === 'mailto:') Promise.resolve(this.shell.openExternal(url)).catch(() => {});
      };
      view.webContents.on('will-navigate', stay);
      view.webContents.on('will-redirect', stay); // a server redirect is a navigation too
    }
    view.webContents.setWindowOpenHandler((details) => {
      const { url, referrer } = details;
      // only a web address goes to the browser; file:, javascript:, protocol handlers are denied unopened
      let target = null;
      try { target = new URL(url); } catch (_) { /* not an address */ }
      // A PDF or picture of its own needs the sign-in of the app, which the browser does not have. It opens in
      // this view; "Zurück" in the bar leads back. A download ends the load with an error.
      if (appAnmeldung && inDerAnsicht(details, space, auth)) {
        const options = referrer && referrer.url ? { httpReferrer: referrer } : undefined;
        // The person asked for it: no landing of the page by itself, so the bar with "Zurück" shows at once.
        const landing = this._landing.get(id);
        if (landing) Object.assign(landing, { until: -Infinity, wartet: false });
        Promise.resolve(view.webContents.loadURL(url, options)).catch(() => {});
        return { action: 'deny' };
      }
      if (target && (target.protocol === 'http:' || target.protocol === 'https:')) this.shell.openExternal(url);
      return { action: 'deny' };
    });
    // A view closed by refreshCustom may still send late events; they must not touch its successor.
    const current = () => { const entry = this.views.get(id); return Boolean(entry && entry.view === view); };
    view.webContents.on('did-finish-load', () => {
      if (!current()) return;
      const entry = this.views.get(id);
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('python-message', {
          type: 'external_space_status', space: id, ...loadStatus(entry && entry.result),
        });
      }
    });
    view.webContents.on('did-navigate', (_event, url, code) => {
      if (!current()) return;
      const entry = this.views.get(id);
      // after a notice the page itself came through (Ctrl+R, a link in the notice): no longer a notice
      if (entry.result && entry.result.hinweis && code >= 200 && code < 400) entry.result = { ok: true, target: entry.result.target };
      this._remember(id);
      this._navigated(id, url);
      this._reportBar(id);
    });
    view.webContents.on('did-navigate-in-page', () => { if (!current()) return; this._remember(id); this._reportBar(id); });
    // A page that broke after it had loaded (its process gone, or a later main-frame load failed)
    // is loaded afresh on the next show or reload (entry.broken; entry.result stays what the last
    // load reported, so the bar and goTo work as before). -3 (ERR_ABORTED) is a load replaced by
    // another; during the first load the overlay check decides.
    const broken = () => {
      const entry = this.views.get(id);
      if (current() && entry.result && entry.result.ok) entry.broken = true;
    };
    view.webContents.on('render-process-gone', () => broken());
    view.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) broken();
    });
    this.views.set(id, { view, result: null });
    if (space.access && space.url) {
      this._ready.set(id, this._signIn(space, view).then(() => { this._startLoad(id); }));
    } else {
      this._startLoad(id); // nothing to wait for
    }
    return view;
  }

  /** Resolves once the first load of this space was started (after its sign-in, if it has one). */
  ready(id) { return this._ready.get(id) || Promise.resolve(); }

  /** Sets the access cookie of a space that wants one. Never throws: without it the page shows its own refusal. */
  async _signIn(space, view) {
    const make = space.access && this._accessCookies[space.access];
    if (!make || !space.url) return;
    try {
      const cookie = await make(space.url, this._env);
      if (!cookie) {
        this._log.log(`[ExternalSpaces] ${space.label}: kein Zugang ausgestellt (Schluessel oder https fehlt)`);
        return;
      }
      await view.webContents.session.cookies.set(cookie);
      this._issued.set(space.id, cookie);
      this._log.log(`[ExternalSpaces] ${space.label}: Zugang ausgestellt`);
    } catch (error) {
      this._log.log(`[ExternalSpaces] ${space.label}: Zugang nicht gesetzt (${error && error.name})`);
    }
  }

  /** True when the access cookie set for this space has run out (or runs out within a minute). */
  _accessExpired(id) {
    const cookie = this._issued.get(id);
    return Boolean(cookie && cookie.expirationDate && cookie.expirationDate * 1000 <= this._now() + 60 * 1000);
  }

  show(id) {
    if (!this.mainWindow || !this.has(id)) return false;
    let entry = this.views.get(id);
    const space = this.spaces.get(id);
    if (!entry) {
      this._create(id);
      entry = this.views.get(id);
    } else if (space.access && space.url && this._accessExpired(id)) {
      // The Events cookie lasts 12 hours: on opening after that, sign in again, then load.
      this._issued.delete(id);
      this._ready.set(id, this._signIn(space, entry.view).then(() => { this._startLoad(id); }));
    } else if ((entry.result && (!entry.result.ok || entry.result.hinweis)) || entry.broken || this._pathOnOpen.has(id)) {
      this._startLoad(id); // a status card or a notice of the service: look again, it may be up now; or a path is waiting
    }
    this.mainWindow.setBrowserView(entry.view);
    // The chat column goes on top of the page, on the right (a window that holds one view only gets none).
    this.column = null;
    if (this._chatOf(space) && typeof this.mainWindow.addBrowserView === 'function') {
      if (!entry.chat) entry.chat = this._createChat(id);
      this.mainWindow.addBrowserView(entry.chat);
      this.column = entry.chat;
    }
    this.visibleId = id;
    this._reportBar(id);
    this._log.log(`[ExternalSpaces] ${space.custom ? id : space.label} shown`);
    return true;
  }

  /** The start address of a space: its configured address, or its page shipped with the app. */
  _startUrl(space) {
    if (space.url) return space.url;
    return space.file ? require('node:url').pathToFileURL(space.file).href : '';
  }

  /** Works out the bar for the space on screen, moves the page below it and tells the renderer. */
  _reportBar(id) {
    if (id !== this.visibleId) return;
    const entry = this.views.get(id);
    const space = this.spaces.get(id);
    const contents = entry && entry.view.webContents;
    const state = contents && typeof contents.getURL === 'function'
      ? barState(this._startUrl(space), contents.getURL(), this._backIndex(id) >= 0, Boolean(entry.result && !entry.result.ok),
        (this._landing.get(id) || { places: [] }).places)
      : { verlassen: false, zurueck: false };
    this.barShown = state.verlassen;
    this._updateBounds();
    this._sendBar({ space: id, ...state });
  }

  _sendBar(state) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('python-message', { type: 'external_space_nav', ...state });
    }
  }

  /** Notes the address of the history entry now on screen (Electron 28 cannot list them). */
  _remember(id) {
    const entry = this.views.get(id);
    const contents = entry && entry.view.webContents;
    const landing = this._landing.get(id);
    if (landing && landing.wartet && entry && entry.result) { // the check is over: this page is its first
      landing.wartet = false;
      landing.until = this._now() + LANDING_MS;
    }
    if (landing && contents && typeof contents.getURL === 'function' && this._now() <= landing.until) {
      const place = placeOf(contents.getURL());
      if (place && !landing.places.includes(place)) landing.places.push(place);
    }
    if (!contents || typeof contents.getActiveIndex !== 'function') return;
    if (!this._places.has(id)) this._places.set(id, []);
    this._places.get(id)[contents.getActiveIndex()] = placeOf(contents.getURL());
  }

  /** The history index "Zurück" goes to, or -1 (see backTarget); plain canGoBack where indexes are missing. */
  _backIndex(id) {
    const entry = this.views.get(id);
    const contents = entry && entry.view.webContents;
    if (!contents || !contents.canGoBack || !contents.canGoBack()) return -1;
    if (typeof contents.getActiveIndex !== 'function' || typeof contents.goToIndex !== 'function') {
      return Number.MAX_SAFE_INTEGER;    // unknown: one plain step back
    }
    return backTarget(this._places.get(id) || [], contents.getActiveIndex());
  }

  /** "Zurück": to the previous page that looks different, skipping entries with the same address. */
  back(id) {
    const entry = id === this.visibleId && this.views.get(id);
    const contents = entry && entry.view.webContents;
    const target = entry ? this._backIndex(id) : -1;
    if (target < 0) return false;
    if (target === Number.MAX_SAFE_INTEGER) contents.goBack();
    else contents.goToIndex(target);
    return true;
  }

  /** True when `view` is the view of the space on screen (space-reload.js). */
  ownsView(view) {
    const entry = this.visibleId && this.views.get(this.visibleId);
    // The column counts too: Ctrl+R in the scene finds it in front and reloads the tab. Typed inside the
    // column, space-reload.js asks ownsColumn first and reloads the column only.
    return Boolean(view && entry && (entry.view === view || (this.column && this.column === view)));
  }

  /** True when `view` is the chat column on screen beside the page of the visible space. */
  ownsColumn(view) {
    return Boolean(view && this.visibleId && this.column && this.column === view);
  }

  /**
   * Ctrl+R / F5 on the space on screen. A page that shows (last load ok, no status card) with
   * valid access is reloaded where it is: the person stays on their page; the key header is added
   * again by onBeforeSendHeaders and the access cookie is in the view's session. A status card, a
   * failed load or a run-out access takes the path of a fresh load (check, headers, status card;
   * sign-in again first, as in show()). Returns false when no space is on screen.
   */
  reloadVisible() {
    const id = this.visibleId;
    const entry = id && this.views.get(id);
    const space = id && this.spaces.get(id);
    if (!entry || !space) return false;
    const expired = Boolean(space.access && space.url && this._accessExpired(id));
    const contents = entry.view.webContents;
    if (entry.result && entry.result.ok && !entry.broken && !expired && contents && typeof contents.reload === 'function'
      && !(typeof contents.isDestroyed === 'function' && contents.isDestroyed())) {
      contents.reload();
      this._log.log(`[ExternalSpaces] ${space.custom ? id : space.label} Seite neu geladen`);
      return true;
    }
    this._wanted.delete(id);
    if (expired) {
      this._issued.delete(id);
      this._ready.set(id, this._signIn(space, entry.view).then(() => { this._startLoad(id); }));
    } else {
      this._startLoad(id);
    }
    this._log.log(`[ExternalSpaces] ${space.custom ? id : space.label} neu geladen`);
    return true;
  }

  /** "Start": the start address of the space again, with its check and sign-in as on first opening. */
  home(id) {
    if (id !== this.visibleId || !this.views.has(id)) return false;
    this._pathOnOpen.delete(id);
    this._wanted.delete(id);
    this._startLoad(id);
    return true;
  }

  /**
   * Sends the page of a space to one of its own paths, in the same session (the sign-in stays).
   * A space that is not open yet goes there when it is opened next. Returns whether the path was taken.
   * { query: true } only for a clicked link (reiterFuerLink): then a narrowly checked query may come along.
   * { kalender: true } only for a jump from the calendar (reiterFuerKalender): checked by kalenderZiel instead.
   */
  goTo(id, pathText, { query = false, kalender = false } = {}) {
    const space = this.spaces.get(id);
    let target = '';
    if (space && kalender === true) target = id === KALENDER_SPACE ? kalenderZiel(space.url, pathText, space.paths) : '';
    else if (space) target = pathTarget(space.url, pathText, space.paths, { query: query === true });
    if (!target) return false;
    const entry = this.views.get(id);
    if (!entry) {
      this._pathOnOpen.set(id, target);
      return true;
    }
    // A status card means the service is not there, a notice that it refuses; the next opening tries the path again.
    if (entry.result && (!entry.result.ok || entry.result.hinweis)) {
      this._pathOnOpen.set(id, target);
    } else {
      this._pathOnOpen.delete(id); // an older path that waited must not replace this one on the next opening
      this._wanted.set(id, { target, detour: '' });
      entry.broken = false; // a new load of the page; if it fails, did-fail-load marks it again
      entry.view.webContents.loadURL(target);
    }
    return true;
  }

  /**
   * The tab a link from another view belongs to (reiterFuerLink), among the spaces the signed-in person
   * may use and that are not switched off (space-switches.js); null for any other link.
   */
  reiterFuerLink(url) {
    const off = new Set(hiddenSpaces(this._env));
    return reiterFuerLink(url, [...this.spaces.values()].filter((space) => !off.has(space.id) && this._allowed(space.id)));
  }

  /** The page of the Sales tab a jump from the calendar goes to; the same rights as for reiterFuerLink, null for any other. */
  reiterFuerKalender(url) {
    if (!this.has(KALENDER_SPACE) || hiddenSpaces(this._env).includes(KALENDER_SPACE)) return null;
    return reiterFuerKalender(url, this.spaces.get(KALENDER_SPACE));
  }

  /**
   * The page of a space arrived somewhere. A sign-in that ran out sends a wanted path to the
   * sign-in page instead; the page does not come back by itself afterwards. So the path is
   * remembered and loaded once more as soon as the page leaves that detour (the user signed in).
   */
  _navigated(id, url) {
    const wanted = this._wanted.get(id);
    const entry = this.views.get(id);
    if (!wanted || !entry) return;
    let here;
    try { here = new URL(url); } catch (_) { return; }
    const goal = new URL(wanted.target);
    if (here.origin !== goal.origin) return;
    if (here.pathname === goal.pathname) {
      this._wanted.delete(id); // arrived
    } else if (!wanted.detour) {
      wanted.detour = here.pathname; // sent elsewhere: wait there
    } else if (here.pathname !== wanted.detour) {
      this._wanted.delete(id); // left the detour: try the path once more, and only once
      entry.view.webContents.loadURL(wanted.target);
    }
  }

  hideAll() {
    if (!this.visibleId) return;
    if (this.mainWindow) {
      if (this.column && typeof this.mainWindow.removeBrowserView === 'function') this.mainWindow.removeBrowserView(this.column);
      this.mainWindow.setBrowserView(null);
    }
    this.column = null;
    this.visibleId = null;
    this.barShown = false;
    this._sendBar({ space: null, verlassen: false, zurueck: false });
  }

  getIsVisible() { return Boolean(this.visibleId); }

  /**
   * The custom spaces file changed (reloadCustomSpaces gave `diff`): takes the new list for the
   * custom spaces only. A removed space is hidden if on screen, its view closed and forgotten; a
   * space with another address or fassung gets a new view (at once if it is on screen); a new
   * label, icon or colour changes nothing on screen; an added space gets its view on first show; a space
   * on screen that now belongs to another brand (org) leaves the screen (closeDisallowed).
   * The listed spaces (EXTERNAL_SPACES) never change. The log names ids only. Each id is its own
   * step: an error in one is logged (id and error name) and the others are still applied.
   */
  refreshCustom(diff) {
    const fresh = new Map(resolveSpaces(this._env, this._log).filter((space) => space.custom).map((space) => [space.id, space]));
    const ids = (name) => (diff && Array.isArray(diff[name]) ? diff[name].filter((id) => typeof id === 'string') : []);
    const customNow = (id) => Boolean(this.spaces.has(id) && this.spaces.get(id).custom);
    const step = (id, work) => {
      try {
        work();
      } catch (error) {
        this._log.log(`[ExternalSpaces] ${id}: Aenderung nicht uebernommen (${(error && error.name) || 'Fehler'})`);
      }
    };

    for (const id of ids('removed')) {
      if (!customNow(id) || fresh.has(id)) continue;
      step(id, () => {
        this._takeOff(id);
        this._forgetView(id);
        this.spaces.delete(id);
        this._log.log(`[ExternalSpaces] ${id} entfernt`);
      });
    }
    for (const id of ids('changed')) {
      const space = fresh.get(id);
      if (!customNow(id) || !space) continue;
      step(id, () => {
        const old = this.spaces.get(id);
        if (old.url === space.url && old.fassung === space.fassung) {
          this.spaces.set(id, space);
          this._log.log(`[ExternalSpaces] ${id} geaendert`);
          return;
        }
        // the view step first: only when the old view is gone does the new version count
        const shown = this._takeOff(id);
        this._forgetView(id);
        this.spaces.set(id, space);
        if (shown) this.show(id); // the person sees the new version at once
        this._log.log(`[ExternalSpaces] ${id} neu geladen`);
      });
    }
    for (const id of ids('added')) {
      const space = fresh.get(id);
      if (!space || this.spaces.has(id)) continue;
      step(id, () => {
        this.spaces.set(id, space);
        this._log.log(`[ExternalSpaces] ${id} hinzugefuegt`);
      });
    }
    if (this.visibleId) step(this.visibleId, () => this.closeDisallowed());
  }

  /**
   * Takes a space off this manager's screen. The window is cleared only when the space's view is
   * what it shows (another overlay may have taken the window without clearing visibleId).
   * Returns whether the view was really on screen.
   */
  _takeOff(id) {
    if (this.visibleId !== id) return false;
    const entry = this.views.get(id);
    const onScreen = Boolean(entry && this._onWindow(entry.view));
    if (onScreen) {
      this.hideAll();
    } else {
      this.column = null;
      this.visibleId = null;
      this.barShown = false;
      this._sendBar({ space: null, verlassen: false, zurueck: false });
    }
    return onScreen;
  }

  /**
   * True when `view` is attached to the main window. Asks the list of views first: with several
   * attached (the eyeTerm camera preview), getBrowserView() throws. Never throws.
   */
  _onWindow(view) {
    const win = this.mainWindow;
    if (!view || !win) return false;
    try {
      if (typeof win.getBrowserViews === 'function') return (win.getBrowserViews() || []).includes(view);
      if (typeof win.getBrowserView === 'function') return win.getBrowserView() === view;
      return true; // a window that cannot tell: as before, the view on record counts as shown
    } catch (_) {
      return false;
    }
  }

  /** Closes the view of a space (if it has one) and forgets everything kept for it. */
  _forgetView(id) {
    const entry = this.views.get(id);
    this.views.delete(id);
    for (const map of [this._ready, this._issued, this._pathOnOpen, this._wanted, this._places, this._landing]) map.delete(id);
    for (const view of [entry && entry.view, entry && entry.chat]) {
      const contents = view && view.webContents;
      try {
        if (contents && typeof contents.close === 'function' && !(typeof contents.isDestroyed === 'function' && contents.isDestroyed())) contents.close();
      } catch (error) {
        this._log.log(`[ExternalSpaces] ${id}: Ansicht nicht geschlossen (${error && error.name})`);
      }
    }
  }

  _updateBounds() {
    const entry = this.visibleId && this.views.get(this.visibleId);
    if (!entry || !this.mainWindow) return;
    const bounds = this.mainWindow.getContentBounds();
    // a sub-page of the group Verwaltung leaves room for the bar of the group, also when it is the only one allowed
    const top = this.topOffset + (gruppeVon(this.visibleId) ? LEISTE_HOEHE : 0) + (this.barShown ? BAR_HEIGHT : 0);
    const height = bounds.height - top;
    const chat = this.column && entry.chat === this.column ? this._chatOf(this.spaces.get(this.visibleId)) : null;
    if (!chat) {
      entry.view.setBounds({ x: 0, y: top, width: bounds.width, height });
      return;
    }
    // the page of the service on the left, the column on the right; both below the bar
    const width = Math.max(0, bounds.width - chat.breite);
    entry.view.setBounds({ x: 0, y: top, width, height });
    this.column.setBounds({ x: width, y: top, width: bounds.width - width, height });
  }

  destroy() {
    this.hideAll();
    this.views.clear();
  }
}

module.exports = {
  EXTERNAL_SPACES, BUILT_IN_SPACE_IDS, allSpaceIds, cleanUrl, resolveSpaces, reloadCustomSpaces, applyCustomSpacesChange, followCustomSpaces, pythonMayForward, describeForRenderer, authFor, einstiegFor, fromOwnPage, withAuthorization, headersFor, KOPF_ORGANISATION, pathTarget, reiterFuerLink, parsePaths, ExternalSpaceManager,
  barState, backTarget, BAR_HEIGHT, LANDING_MS,
};
