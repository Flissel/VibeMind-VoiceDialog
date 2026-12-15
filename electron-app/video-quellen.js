/**
 * The Video space shows two sources: Laura (the editor) and "Aus dem Marketing", the reels the
 * marketing service built or was handed (its page /oberflaeche/reels: tabs Fertig, In Arbeit,
 * Fehlgeschlagen, Archiv; finished reels play in the card).
 *
 * The marketing page is the one the Marketing space already embeds (external-spaces.js): same
 * address (MARKETING_UI_URL), same key (MARKETING_UI_KEY as Bearer) or, with the sign-in of the app
 * on, that sign-in instead, added here in the main process and only to requests of that page itself;
 * the page never sees the value. With the sign-in on it also carries the active brand as
 * X-VibeMind-Organisation (marken.js: Marketing follows the brand), set as for the Marketing space
 * (headersFor): a header the page sends itself is replaced, a foreign page gets none; a brand switch
 * loads it again (neuLadenMarke). It runs in its own session (one request listener per session),
 * stays on its own origin and opens anything else in the browser. No new interface of the service is used.
 *
 * A bar of 28 px above the page (video-quellen.html, a file of the app) switches between the two.
 * Only the bar may switch (its webContents is checked); it gets yes/no, never an address.
 */
'use strict';

const path = require('node:path');
const { resolveSpaces, authFor, headersFor, KOPF_ORGANISATION } = require('./external-spaces');
const { loadOverlay } = require('./overlay-status');

const BAR_HEIGHT = 28;
const QUELLEN = Object.freeze(['laura', 'marketing']);
const MARKETING_PARTITION = 'persist:video-marketing';
const MARKETING_PFAD = '/oberflaeche/reels';
const HINT = 'Die Videos kommen vom Marketing-Dienst, der außerhalb der App läuft. Sobald er gestartet ist, „Aus dem Marketing" erneut wählen.';

/**
 * Where the reels of the marketing service are, with its key or the sign-in of the app (bearer, see
 * authFor in external-spaces.js) and, with the sign-in, the active brand (marke: () => slug, or null);
 * null when no address is known.
 */
function marketingTarget(env = process.env, bearer = null, logger = console, marke = null) {
  const space = resolveSpaces(env).find((s) => s.id === 'marketing');
  if (!space || !space.url) return null;
  let url;
  try { url = new URL(MARKETING_PFAD, space.url); } catch (_) { return null; }
  return { url: url.href, origin: url.origin, auth: authFor(space, env, bearer, logger, { marke }) };
}

function quelleOf(value) {
  return QUELLEN.includes(value) ? value : 'laura';
}

class VideoQuellen {
  constructor({ mainWindow, BrowserView, shell, env = process.env, logger = console, overlayDeps = {}, topOffset = 75, bearer = null, marke = null } = {}) {
    this.mainWindow = mainWindow;
    this.BrowserView = BrowserView;
    this.shell = shell;
    this.env = env;
    // () => the sign-in of this run ('' while there is none), or null when the sign-in is off
    this.bearer = typeof bearer === 'function' ? bearer : null;
    // () => the slug of the active brand ('' while there is none), or null when the sign-in is off
    this.marke = typeof marke === 'function' ? marke : null;
    this.logger = logger;
    // authFor writes with log(); the logger of the Video manager has info and warn
    this._authLog = { log: (message) => this.logger.warn(message) };
    this.overlayDeps = overlayDeps;
    this.topOffset = topOffset;
    this.quelle = 'laura';
    this.barView = null;
    this.marketingView = null;
    this.marketingResult = null;
    this.lauraView = null;
    this.visible = false;
  }

  /** Whether this window can show two views at once (a test window without it keeps the old way). */
  static supported(mainWindow) {
    return Boolean(mainWindow) && typeof mainWindow.addBrowserView === 'function' && typeof mainWindow.removeBrowserView === 'function';
  }

  _bar() {
    if (this.barView) return this.barView;
    this.barView = new this.BrowserView({
      webPreferences: {
        preload: path.join(__dirname, 'video-quellen-preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
      },
    });
    this.barView.webContents.on('did-finish-load', () => this._sendState());
    this.barView.webContents.on('will-navigate', (event) => event.preventDefault());
    this.barView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    Promise.resolve(this.barView.webContents.loadFile(path.join(__dirname, 'video-quellen.html')))
      .catch(() => this.logger.warn('[VideoQuellen] Leiste nicht geladen'));
    return this.barView;
  }

  _marketing() {
    if (this.marketingView) return this.marketingView;
    const target = this._target();
    const view = new this.BrowserView({
      webPreferences: { partition: MARKETING_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.marketingView = view;
    const auth = target && target.auth;
    if (auth) {
      // header() and the brand on every request: a renewed sign-in or another brand goes at once; '' (none right
      // now) sets no header. As for the Marketing space (headersFor): a brand header of the page is replaced.
      view.webContents.session.webRequest.onBeforeSendHeaders({ urls: auth.urls }, (details, callback) => {
        callback({ requestHeaders: headersFor(details, auth) });
      });
    }
    const origins = auth ? auth.origins : (target ? [target.origin] : []);
    view.webContents.on('will-navigate', (event, url) => {
      let to;
      try { to = new URL(url); } catch (_) { event.preventDefault(); return; }
      if (origins.includes(to.origin)) return;
      event.preventDefault();
      if (to.protocol === 'http:' || to.protocol === 'https:') this.shell.openExternal(url);
    });
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(String(url))) this.shell.openExternal(url);
      return { action: 'deny' };
    });
    this._loadMarketing();
    return view;
  }

  _loadMarketing() {
    const target = this._target();
    const auth = target && target.auth;
    // the check before loading sends what the view sends: the sign-in or key, and the brand whenever one is active
    const headers = {};
    const header = auth ? auth.header() : '';
    if (header) headers.Authorization = header;
    const slug = auth && auth.kopfOrganisation ? auth.kopfOrganisation() : '';
    if (slug) headers[KOPF_ORGANISATION] = slug;
    const targets = target ? [{ kind: 'url', url: target.url, ...(Object.keys(headers).length ? { headers } : {}) }] : [];
    this.marketingResult = null;
    this.marketingReady = loadOverlay(this.marketingView.webContents, { space: 'Aus dem Marketing', targets, hint: HINT },
      { ...this.overlayDeps, onResult: (result) => { this.marketingResult = result; } });
  }

  _target() {
    return marketingTarget(this.env, this.bearer, this._authLog, this.marke);
  }

  /**
   * The active brand changed (anmeldung-start.js beiAenderung): an open "Aus dem Marketing" loads afresh, so the
   * page asks again with the new brand, shown or not. Its history is forgotten before the load and once more
   * after it (clearing keeps the current entry): no way back leads into a page of the old brand. A view that
   * was never opened stays unopened.
   */
  neuLadenMarke() {
    const view = this.marketingView;
    if (!view) return;
    this._verlaufVergessen(view);
    this._loadMarketing();
    const geladen = this.marketingReady;
    Promise.resolve(geladen).then(() => { if (this.marketingView === view) this._verlaufVergessen(view); }, () => {});
    this.logger.info('[VideoQuellen] Marke gewechselt, Aus dem Marketing neu geladen');
  }

  _verlaufVergessen(view) {
    const wc = view.webContents;
    if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
    if (wc.navigationHistory && typeof wc.navigationHistory.clear === 'function') wc.navigationHistory.clear();
    else if (typeof wc.clearHistory === 'function') wc.clearHistory();
  }

  _content() {
    return this.quelle === 'marketing' ? this._marketing() : this.lauraView;
  }

  /** Shows the bar and the chosen source; lauraView is the view of the Video manager. */
  show(lauraView) {
    this.lauraView = lauraView;
    this.mainWindow.setBrowserView(this._bar());
    if (this.quelle === 'marketing' && this.marketingResult && !this.marketingResult.ok) this._loadMarketing();
    const content = this._content();
    if (content) this.mainWindow.addBrowserView(content);
    this.visible = true;
    this.updateBounds();
    this._sendState();
  }

  hide() {
    this.visible = false;
  }

  /** Switch the source; only the bar of this manager may ask. Returns whether it switched. */
  choose(sender, wanted) {
    if (!this.barView || sender !== this.barView.webContents) return false;
    const next = quelleOf(wanted);
    if (next === this.quelle) { this._sendState(); return false; }
    const before = this.visible ? this._content() : null;
    this.quelle = next;
    if (this.visible) {
      if (before) this.mainWindow.removeBrowserView(before);
      if (next === 'marketing' && this.marketingView && this.marketingResult && !this.marketingResult.ok) this._loadMarketing();
      const content = this._content();
      if (content) this.mainWindow.addBrowserView(content);
      this.updateBounds();
    }
    this._sendState();
    this.logger.info(`[VideoQuellen] ${next === 'marketing' ? 'Aus dem Marketing' : 'Laura'} gezeigt`);
    return true;
  }

  updateBounds() {
    if (!this.visible || !this.mainWindow) return;
    const b = this.mainWindow.getContentBounds();
    if (this.barView) this.barView.setBounds({ x: 0, y: this.topOffset, width: b.width, height: BAR_HEIGHT });
    const content = this._content();
    const top = this.topOffset + BAR_HEIGHT;
    if (content) content.setBounds({ x: 0, y: top, width: b.width, height: Math.max(0, b.height - top) });
  }

  _sendState() {
    if (!this.barView || (this.barView.webContents.isDestroyed && this.barView.webContents.isDestroyed())) return;
    this.barView.webContents.send('video-quelle-stand', { quelle: this.quelle, marketing: Boolean(marketingTarget(this.env)) });
  }

  destroy() {
    for (const view of [this.barView, this.marketingView]) {
      if (view && view.webContents && typeof view.webContents.destroy === 'function') view.webContents.destroy();
    }
    this.barView = null;
    this.marketingView = null;
    this.visible = false;
  }
}

module.exports = { VideoQuellen, marketingTarget, quelleOf, BAR_HEIGHT, MARKETING_PARTITION, MARKETING_PFAD, QUELLEN };
