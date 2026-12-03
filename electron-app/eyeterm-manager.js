/**
 * eyeTerm Camera Preview Manager for VibeMind Desktop Space
 *
 * Embeds the eyeTerm MJPEG camera feed as a small BrowserView panel
 * in the bottom-right corner of the Desktop Space.
 *
 * Pattern: follows clawport-manager.js (BrowserView overlay).
 */

const { loadOverlay, resolveElectronParts } = require('./overlay-status');
const path = require('path');

const _ET_C = '\x1b[95m', _RST = '\x1b[0m'; // Magenta (Desktop)
function _etLog(...a) { process.stdout.write(`${_ET_C}[EyeTermManager] ${a.join(' ')}${_RST}\n`); }

class EyeTermManager {
  constructor(mainWindow, dependencies = {}) {
    const { BrowserView } = resolveElectronParts(dependencies, ['BrowserView']);
    this.BrowserView = BrowserView;
    this._env = dependencies.env || process.env;
    this._overlayDeps = dependencies.overlayDeps || {};
    this.overlayReady = null;
    // Wird beim Schliessen der Karte gerufen: main.js beendet damit eine laufende Kalibrierung.
    this._onHide = typeof dependencies.onHide === 'function' ? dependencies.onHide : null;
    this.mainWindow = mainWindow;
    this.eyetermView = null;
    this.isVisible = false;

    // Panel size and position
    this.panelWidth = 400;
    this.panelHeight = 300;
    this.margin = 12;

    // Kamerabild: die Adresse (Port und Zufalls-Schluessel) kennt erst Python nach dem Start.
    this.streamPort = parseInt(this._env.EYETERM_STREAM_PORT || '8099', 10);

    // Listen for window resize
    if (this.mainWindow) {
      this.mainWindow.on('resize', () => {
        if (this.isVisible && this.eyetermView) {
          this.updateBounds();
        }
      });
    }
  }

  /**
   * Ist EyeTerm eingeschaltet? Gleiche Regel wie in Python (EYETERM_ENABLED = 1, true, ja).
   */
  enabled() {
    return ['1', 'true', 'ja'].includes(String(this._env.EYETERM_ENABLED || '').trim().toLowerCase());
  }

  /**
   * Create the BrowserView for the eyeTerm camera preview
   */
  createView() {
    if (this.eyetermView) return this.eyetermView;

    this.eyetermView = new this.BrowserView({
      webPreferences: {
        preload: path.join(__dirname, 'eyeterm-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    if (!this.enabled()) {
      // Standardmaessig aus: Statuskarte, keine Kamera.
      this.overlayReady = loadOverlay(this.eyetermView.webContents, {
        space: 'eyeTerm',
        targets: [{ kind: 'unavailable', reason: 'aus (EYETERM_ENABLED nicht gesetzt)', target: 'EyeTerm' }],
      }, this._overlayDeps);
    } else {
      // Karte mit Knoepfen. Die Kamera oeffnet erst ueber "Start"; die Bild-Adresse (mit
      // Zufalls-Schluessel) kommt danach aus Python ueber den Status.
      this.overlayReady = this.eyetermView.webContents.loadURL(
        'data:text/html;charset=utf-8,' + encodeURIComponent(this._getHTML()));
    }

    this.eyetermView.webContents.on('did-finish-load', () => {
      _etLog('Camera preview loaded');
    });

    return this.eyetermView;
  }

  /**
   * HTML der Karte: Kamerabild mit Blickpunkt, Start/Stopp, Kalibrieren, Referenzpunkt.
   * Kein Klick, keine Mausbewegung: der Referenzpunkt ist nur ein Punkt zum Abgleichen.
   */
  _getHTML() {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src http://127.0.0.1:*; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #1a1a1e; overflow: hidden; color: #ccc;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 11px; }
    .header { position: absolute; top: 0; left: 0; right: 0; height: 24px; background: rgba(0,0,0,0.7);
      display: flex; align-items: center; justify-content: space-between; padding: 0 8px; z-index: 10;
      -webkit-app-region: drag; }
    .title { color: #00d4ff; font-weight: 600; letter-spacing: 0.5px; }
    .header button { background: none; border: none; color: #888; cursor: pointer; font-size: 14px;
      -webkit-app-region: no-drag; }
    img { position: absolute; top: 24px; left: 0; width: 100%; height: calc(100% - 64px); object-fit: cover; display: none; }
    .info { position: absolute; top: 24px; left: 0; right: 0; height: calc(100% - 64px); display: flex;
      align-items: center; justify-content: center; text-align: center; padding: 8px; color: #888; }
    .leiste { position: absolute; bottom: 0; left: 0; right: 0; height: 40px; display: flex; gap: 6px;
      align-items: center; padding: 0 8px; background: rgba(0,0,0,0.6); }
    .leiste button { background: #2a2a30; color: #ddd; border: 1px solid #444; border-radius: 4px;
      padding: 4px 8px; cursor: pointer; font-size: 11px; }
    .leiste button:disabled { opacity: 0.4; cursor: default; }
    .leiste button.an { border-color: #00c8ff; color: #00c8ff; }
  </style>
</head>
<body>
  <div class="header">
    <span class="title">eyeTerm</span>
    <button id="zu" title="Schliessen">✕</button>
  </div>
  <img id="bild" alt="">
  <div id="info" class="info">Kamera aus. „Start" oeffnet die Kamera; das Bild bleibt auf diesem Rechner.</div>
  <div class="leiste">
    <button id="start">Start</button>
    <button id="stopp" disabled>Stopp</button>
    <button id="kal" disabled>Kalibrieren</button>
    <button id="punkt" disabled>Punkt</button>
  </div>
  <script>
    const api = window.vibemindEyeterm;
    const el = (id) => document.getElementById(id);
    let strom = null;
    let kalibriert = false;
    function zeigen(s) {
      const laeuft = s && (s.status === 'running' || s.status === 'started' || s.status === 'already_running');
      el('start').disabled = !!laeuft;
      el('stopp').disabled = !laeuft;
      el('kal').disabled = !laeuft;
      kalibriert = !!(laeuft && s.kalibrierung_aktiv);
      el('kal').textContent = kalibriert ? 'Abbrechen' : 'Kalibrieren';
      el('punkt').disabled = !laeuft;
      el('punkt').classList.toggle('an', !!(s && s.punkt));
      const neu = laeuft ? (s.stream || strom) : null;
      if (neu !== strom) {
        strom = neu;
        if (strom) { el('bild').src = strom; el('bild').style.display = 'block'; }
        else { el('bild').removeAttribute('src'); el('bild').style.display = 'none'; }
      }
      let text = '';
      if (!laeuft) text = (s && s.message) ? String(s.message) : 'Kamera aus.';
      else if (s.kalibrierung_aktiv) text = String(s.anweisung || 'Kalibrierung …');
      else if (s.kamera_offen === false) text = 'Kamera wird geoeffnet …';
      else if (s.hinweis) text = String(s.hinweis);
      el('info').textContent = text;
      el('info').style.display = (text && (!(laeuft && strom) || s.kalibrierung_aktiv || s.hinweis)) ? 'flex' : 'none';
    }
    async function holen() {
      try { zeigen(await api.status()); } catch (e) { /* Python noch nicht bereit */ }
    }
    el('zu').onclick = () => api.toggle();
    el('start').onclick = async () => { el('start').disabled = true; zeigen(await api.start()); };
    el('stopp').onclick = async () => { zeigen(await api.stop()); };
    // Waehrend der Kalibrierung heisst der Knopf "Abbrechen" (sonst begann sie beim zweiten Druck von vorn).
    el('kal').onclick = async () => { await (kalibriert ? api.calibrateCancel() : api.calibrate()); holen(); };
    document.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape' && kalibriert) { await api.calibrateCancel(); holen(); }
    });
    el('punkt').onclick = async () => { await api.togglePunkt(); holen(); };
    holen();
    setInterval(holen, 2000);
  </script>
</body>
</html>`;
  }

  /**
   * Show the eyeTerm camera preview panel
   */
  show() {
    if (!this.mainWindow) {
      console.error('[EyeTermManager] No main window available');
      return;
    }

    if (!this.eyetermView) {
      this.createView();
    }

    this.mainWindow.addBrowserView(this.eyetermView);
    this.updateBounds();
    this.isVisible = true;
    _etLog('Camera preview shown');
  }

  /**
   * Hide the eyeTerm camera preview panel
   */
  hide() {
    if (!this.mainWindow || !this.eyetermView) return;

    this.mainWindow.removeBrowserView(this.eyetermView);
    this.isVisible = false;
    _etLog('Camera preview hidden');
    if (this._onHide) {
      try { this._onHide(); } catch (e) { _etLog('onHide:', e.message); }
    }
  }

  /**
   * Toggle visibility
   */
  toggle() {
    if (this.isVisible) {
      this.hide();
    } else {
      this.show();
    }
    return this.isVisible;
  }

  /**
   * Update panel bounds — bottom-right corner
   */
  updateBounds() {
    if (!this.mainWindow || !this.eyetermView) return;

    const bounds = this.mainWindow.getContentBounds();
    this.eyetermView.setBounds({
      x: bounds.width - this.panelWidth - this.margin,
      y: bounds.height - this.panelHeight - this.margin,
      width: this.panelWidth,
      height: this.panelHeight,
    });
  }

  /**
   * Check if eyeTerm is currently visible
   */
  getIsVisible() {
    return this.isVisible;
  }

  /**
   * Get the stream status
   */
  getStatus() {
    return {
      visible: this.isVisible,
      enabled: this.enabled(),
      port: this.streamPort,
    };
  }

  /**
   * Reload the camera feed
   */
  reload() {
    if (this.eyetermView) {
      this.eyetermView.webContents.reload();
    }
  }

  /**
   * Destroy the eyeTerm view
   */
  destroy() {
    if (this.eyetermView) {
      this.hide();
      this.eyetermView = null;
    }
  }
}

module.exports = EyeTermManager;
