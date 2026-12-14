/**
 * Dashboard Manager for VibeMind
 *
 * Manages the Coding Engine Dashboard as a BrowserView overlay.
 * Shows the React-based dashboard when user navigates to Project Space.
 */

const { loadOverlay, resolveElectronParts } = require('./overlay-status');
const { authFor, headersFor, KOPF_ORGANISATION } = require('./external-spaces');
const path = require('path');

const _DM_C = '\x1b[97m', _RST = '\x1b[0m'; // White Bold (Dashboard)
function _dmLog(...a) { process.stdout.write(`${_DM_C}[DashboardManager] ${a.join(' ')}${_RST}\n`); }

// Quelle: DASHBOARD_DEV_URL (muss die Coding-Engine-App "DaveLovable" sein) oder der
// gebaute Stand im Coding_engine-Submodul. Ohne beides: Statuskarte. Die fruehere
// Vorgabe :5173 entfaellt - dort laeuft inzwischen der Rowboat-Vite-Server.

/** CODING_UI_URL when it is a valid http(s) address, else '' (the tab stays as before). */
function codingUiUrl(env = process.env) {
  const text = typeof env.CODING_UI_URL === 'string' ? env.CODING_UI_URL.trim() : '';
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

// Sessions of the Project Space that already deny every permission (set up once per session).
const sessionsDenied = new WeakSet();

/** True only when DASHBOARD_DEVTOOLS is "1" or "true" (default off). */
function dashboardDevTools(env = process.env) {
  const text = typeof env.DASHBOARD_DEVTOOLS === 'string' ? env.DASHBOARD_DEVTOOLS.trim().toLowerCase() : '';
  return text === '1' || text === 'true';
}

/** What the status card of the Project Space tells the person to do. */
const CODING_HINT = 'Die Seite kommt künftig vom Dienst der Coding-Sitzung. Läuft er, seine Adresse als '
  + 'CODING_UI_URL in die .env eintragen und die App neu starten.';

class DashboardManager {
  constructor(mainWindow, dependencies = {}) {
    const { BrowserView } = resolveElectronParts(dependencies, ['BrowserView']);
    this.BrowserView = BrowserView;
    // shell only for a web address the page wants to open in a window (setWindowOpenHandler); read late
    this._shell = dependencies.shell || null;
    this._env = dependencies.env || process.env;
    this._overlayDeps = dependencies.overlayDeps || {};
    this.overlayReady = null;
    this.mainWindow = mainWindow;
    this.dashboardView = null;
    this.isVisible = false;

    // Dashboard source: DASHBOARD_DEV_URL (explizit) sonst gebauter Stand im Submodul;
    // ohne beides zeigt createView() die Statuskarte.
    this.dashboardUrl = this._env.DASHBOARD_DEV_URL || '';
    // The page of the Coding service (its own service, not running all the time yet). When
    // CODING_UI_URL holds a valid http(s) address, the tab shows that page first; without it
    // everything stays as before (like SALES_UI_URL for the Sales space).
    this.codingUrl = codingUiUrl(this._env);
    this._log = dependencies.logger || console;
    // The sign-in of the app for the Coding service: bearer is () => the sign-in of this run ('' while
    // there is none), or null while the sign-in is off. Only with a function and CODING_UI_URL is there
    // an auth (https or this machine only, see authFor); without it everything stays as before.
    // marke is () => the short name of the active brand ('' while there is none), or null: the Coding page
    // is brand-aware (marken.js), so with the sign-in it also sends X-VibeMind-Organisation.
    const bearer = typeof dependencies.bearer === 'function' ? dependencies.bearer : null;
    const marke = typeof dependencies.marke === 'function' ? dependencies.marke : null;
    this._auth = bearer && this.codingUrl
      ? authFor({ id: 'projects', label: 'Project Space', url: this.codingUrl, anmeldung: true }, this._env, bearer, this._log, { marke })
      : null;
    this.dashboardPath = dependencies.dashboardPath || path.join(__dirname, '..', 'python', 'spaces',
      'coding', 'Coding_engine', 'web-app', 'front', 'dist', 'index.html');

    this.isDev = !!this.dashboardUrl;

    // Titlebar (32px) + Space Nav Bar (42px) to offset the view
    this.titlebarHeight = 74;

    // Listen for window resize
    if (this.mainWindow) {
      this.mainWindow.on('resize', () => {
        if (this.isVisible && this.dashboardView) {
          this.updateBounds();
        }
      });
    }
  }

  /**
   * Prueft das Ziel und laedt es bzw. die Statuskarte. Wird beim Erzeugen der Ansicht,
   * bei reload() und bei show() nach einer Statuskarte erneut aufgerufen.
   */
  _startOverlay() {
    this.overlayResult = null;
    const targets = [];
    if (this.codingUrl) {
      // The check runs in the main process, outside the view's session: it sends the sign-in the
      // page will send (as external-spaces.js does), else it would see the 401 the page never gets.
      const target = { kind: 'url', url: this.codingUrl };
      const header = this._auth ? this._auth.header() : '';
      if (header) {
        target.headers = { Authorization: header };
        // With a sign-in the service first asks the Zugangsdienst (up to 3 s on a cold cache), so the
        // check waits longer than the default 2 s; without one the target stays as before.
        target.timeoutMs = 5000;
      }
      // The brand goes as the page sends it (headersFor): whenever one is active, also without a sign-in value.
      const slug = this._auth && this._auth.kopfOrganisation ? this._auth.kopfOrganisation() : '';
      if (slug) target.headers = { ...(target.headers || {}), [KOPF_ORGANISATION]: slug };
      targets.push(target);
    }
    if (this.dashboardUrl) targets.push({ kind: 'url', url: this.dashboardUrl, expectTitle: /DaveLovable/i });
    targets.push({ kind: 'file', path: this.dashboardPath });
    _dmLog('Pruefe und lade:', targets.map((t) => t.url || t.path).join(' | '));
    this.overlayReady = loadOverlay(this.dashboardView.webContents, { space: 'Dashboard (Coding Engine)', targets, hint: CODING_HINT }, { ...this._overlayDeps, onResult: (r) => { this.overlayResult = r; } });
    return this.overlayReady;
  }

  _recheckOverlay() {
    if (this.overlayResult && !this.overlayResult.ok && this.dashboardView) this._startOverlay();
  }

  /**
   * Create the BrowserView for the dashboard
   */
  createView() {
    if (this.dashboardView) {
      return this.dashboardView;
    }

    const webPreferences = {
      preload: path.join(__dirname, 'dashboard-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    };
    // With the sign-in the view gets a session of its own: a hook on the app's default session would
    // replace another hook of that session.
    if (this._auth) webPreferences.partition = 'persist:space-projects';
    this.dashboardView = new this.BrowserView({ webPreferences });

    const auth = this._auth;
    if (auth) {
      // The own session has no permission rule of main.js (that sits on the default session): without
      // one, Electron would grant every permission. The Project Space needs none, so all are denied,
      // once per session and before the first load.
      const ses = this.dashboardView.webContents.session;
      if (!sessionsDenied.has(ses)) {
        ses.setPermissionCheckHandler(() => false);
        ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
        sessionsDenied.add(ses);
      }
      // header() on every request: a renewed sign-in goes at once; '' (none right now) sets no header.
      // Only the service's own page gets it, never another origin inside or behind the view.
      // The same for the active brand; an X-VibeMind-Organisation of a page is never passed on (headersFor).
      this.dashboardView.webContents.session.webRequest.onBeforeSendHeaders({ urls: auth.urls }, (details, callback) => {
        callback({ requestHeaders: headersFor(details, auth) });
      });
      this._log.log('[DashboardManager] Project Space: Anmeldung wird mitgegeben');
    }

    // The page opens no window of its own: a web address goes to the browser, anything else (file:,
    // javascript:, protocol handlers) nowhere, as for the external spaces (external-spaces.js).
    this.dashboardView.webContents.setWindowOpenHandler(({ url }) => {
      let target = null;
      try { target = new URL(url); } catch (_) { /* not an address */ }
      if (target && (target.protocol === 'http:' || target.protocol === 'https:')) (this._shell || require('electron').shell).openExternal(url);
      return { action: 'deny' };
    });

    this._startOverlay();

    // DevTools of the embed only when asked for (DASHBOARD_DEVTOOLS=1); before, they opened every time
    if (dashboardDevTools(this._env)) this.dashboardView.webContents.openDevTools({ mode: 'detach' });

    // A page that broke after it had loaded is checked and loaded afresh on the next show()
    // (_recheckOverlay); -3 (ERR_ABORTED) is a load replaced by another, and during the first
    // load the overlay check decides.
    const view = this.dashboardView;
    const broken = () => {
      if (this.dashboardView === view && this.overlayResult && this.overlayResult.ok) this.overlayResult = { ok: false };
    };
    this.dashboardView.webContents.on('render-process-gone', () => broken());
    // Log load failures explicitly
    this.dashboardView.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      _dmLog('did-fail-load', code, desc, url);
      if (isMainFrame && code !== -3) broken();
    });
    this.dashboardView.webContents.on('console-message', (_e, level, message, line, source) => {
      _dmLog(`[renderer:${level}] ${source}:${line} ${message}`);
    });

    return this.dashboardView;
  }

  /**
   * Show the dashboard overlay
   */
  show() {
    if (!this.mainWindow) {
      console.error('[DashboardManager] No main window available');
      return;
    }

    // Create view if not exists
    if (!this.dashboardView) {
      this.createView();
    } else {
      this._recheckOverlay();
    }

    // Add view to window
    this.mainWindow.setBrowserView(this.dashboardView);

    // Position the view
    this.updateBounds();

    this.isVisible = true;
    _dmLog('Dashboard shown');
  }

  /**
   * Hide the dashboard overlay
   */
  hide() {
    if (!this.mainWindow || !this.dashboardView) {
      return;
    }

    // Remove view from window
    this.mainWindow.setBrowserView(null);

    this.isVisible = false;
    _dmLog('Dashboard hidden');
  }

  /**
   * Toggle dashboard visibility
   */
  toggle() {
    if (this.isVisible) {
      this.hide();
    } else {
      this.show();
    }
  }

  /**
   * Update BrowserView bounds to match window size
   */
  updateBounds() {
    if (!this.mainWindow || !this.dashboardView) {
      return;
    }

    const bounds = this.mainWindow.getContentBounds();

    this.dashboardView.setBounds({
      x: 0,
      y: this.titlebarHeight,
      width: bounds.width,
      height: bounds.height - this.titlebarHeight,
    });
  }

  /**
   * Check if dashboard is currently visible
   */
  getIsVisible() {
    return this.isVisible;
  }

  /**
   * Reload the dashboard
   */
  reload() {
    if (this.dashboardView) {
      this._startOverlay();
    }
  }

  /**
   * The active brand changed (anmeldung-start.js beiAenderung): an open Coding page is checked and loaded
   * afresh, so it asks again with the new brand. Only with the sign-in (then the page follows the brand);
   * a view not made yet stays unmade. Returns whether it loaded again.
   */
  neuLadenMarke() {
    if (!this.dashboardView || !this._auth || !this._auth.kopfOrganisation) return false;
    this._startOverlay();
    _dmLog('Marke gewechselt, neu geladen');
    return true;
  }

  /**
   * Send message to dashboard
   */
  sendMessage(channel, data) {
    if (this.dashboardView) {
      this.dashboardView.webContents.send(channel, data);
    }
  }

  /**
   * Destroy the dashboard view
   */
  destroy() {
    if (this.dashboardView) {
      this.hide();
      // Note: BrowserView doesn't have a destroy method in newer Electron
      // Just remove reference
      this.dashboardView = null;
    }
  }
}

module.exports = DashboardManager;
module.exports.codingUiUrl = codingUiUrl;
module.exports.CODING_HINT = CODING_HINT;
module.exports.dashboardDevTools = dashboardDevTools;
