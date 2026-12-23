/**
 * Rowboat Manager for VibeMind (Spec vibemind-os 2026-10-17-rowboat-einbettung, Abschnitt 4).
 *
 * Zeigt die echte Rowboat-Oberflaeche als BrowserView im Roarboot-Space. Rowboat laeuft als eigener
 * Prozess (start_desktop.py --embed); diese Ansicht laedt Rowboats eigenen Preload, ihre Aufrufe
 * beantwortet Rowboats Hauptprozess ueber RowboatEmbedClient. Ohne Verbindung: Statuskarte.
 *
 * Direkt-Modus (P6, rowboat-modus.js): client ist die Direkt-Fassade (rowboat-direkt-client.js) und
 * dependencies.direkt = { wissensHtml?, neuVerbinden? }. Dann zusaetzlich:
 *   - webPreferences.additionalArguments = client.info.zusatzArgumente (Space-Haken window.vibemind)
 *   - client.ansichtAnmelden(webContents) vor jedem loadURL (Freigabeliste und Pfad-Freigaben des Preloads)
 *   - Navigationssperre auch fuer Adressen, die der Kern als Wissens-HTML ausgeliefert hat (wissensHtml)
 *   - Statuskarte mit Hinweisen (setzeHinweis) und „Erneut verbinden“ (NEU_VERBINDEN_URL -> neuVerbinden)
 *   - openInRowboat und der Browser-Bereich sind No-ops (es gibt kein eigenes Rowboat-Fenster)
 *   - ueberZeigen(): Push menu:command {command:'open-about'} (Ueber-Dialog mit Lizenzhinweis)
 * Ohne dependencies.direkt verhaelt sich alles wie vorher (Embed-Weg).
 *
 * dependencies.spaceLink (beide Modi): ein Link auf eine erlaubte Seite eines Spaces mit eigenem Reiter
 * oeffnet diesen Reiter statt des System-Browsers (_zumSpaceReiter).
 */
const { loadOverlay, loadStatus, resolveElectronParts } = require('./overlay-status');
const { APP_PARTITION, BROWSER_PANE_NOTE, attachEmbedIpc } = require('./rowboat-embed-view');
const { anhaengenVerweigern, ohneGastbereich, rahmenGesperrt, rahmenNavigation, rahmenVerfolgen } = require('./konzept-rahmen');
const { MAX_ZEICHEN, notizPfadPruefen } = require('./konzept-ansicht');
const { wissenPfadPruefen } = require('./ergebnis-oeffnen');

const APP_URL = 'app://-/index.html';
const PENDING_URL_TTL_MS = 30000;
/** So lange wartet wissenOeffnen auf die fertig geladene Oberflaeche. */
const WISSEN_FRIST_MS = 15000;
/** Link der Statuskarte fuer „Erneut verbinden“ (.invalid loest nie auf); faengt will-navigate im Direkt-Modus ab. */
const NEU_VERBINDEN_URL = 'https://vibemind-rowboat.invalid/erneut-verbinden';
const _RB_C = '\x1b[94m', _RST = '\x1b[0m'; // Blue (Rowboat)
function _rbLog(...args) { process.stdout.write(`${_RB_C}[RowboatManager] ${args.join(' ')}${_RST}\n`); }

class RowboatManager {
  constructor(mainWindow, dependencies = {}) {
    const { BrowserView, shell, dialog } = resolveElectronParts(dependencies, ['BrowserView', 'shell', 'dialog']);
    if (!dependencies.client) throw new TypeError('RowboatManager braucht dependencies.client (RowboatEmbedClient)');
    this.BrowserView = BrowserView;
    this.shell = shell;
    this.dialog = dialog;
    this.client = dependencies.client;
    this._onNavigate = dependencies.onNavigate || null;
    // Links in einen Space-Reiter: { finden(url) -> { id, pfad } | null, oeffnen(id, pfad) -> false = abgelehnt }.
    // Ohne (oder unvollstaendig) geht jeder fremde Link wie bisher in den System-Browser.
    const link = dependencies.spaceLink;
    this._spaceLink = link && typeof link.finden === 'function' && typeof link.oeffnen === 'function' ? link : null;
    this._pendingUrl = null; // { url, at }
    this._now = dependencies.now || Date.now;
    this._pageLoaded = false;
    this._wissenAufruf = 0;      // Nummer des letzten wissenOeffnen; nur der letzte Aufruf oeffnet
    this._wissenWartet = null;   // (err?) => void, solange einer auf die Oberflaeche wartet
    this._overlayDeps = dependencies.overlayDeps || {};
    this.mainWindow = mainWindow;
    this.rowboatView = null;
    this.isVisible = false;
    this.overlayReady = null;
    this.overlayResult = null;
    this._viewPreload = null;
    this._detachIpc = null;
    this._browserNoteShown = false;
    // Direkt-Modus (P6); null = Embed-Weg wie bisher
    this._direkt = dependencies.direkt || null;
    this._abmelden = null;
    this._viewZusatz = null;
    this._hinweise = new Map();
    this._hinweisGemeldet = new Set();
    // Gezeichnete Konzepte (konzept-ansicht.js): abgeschottete Ansicht ueber diesem Reiter, nur solange er sichtbar ist.
    this.konzept = dependencies.konzeptAnsicht || null;
    if (this.konzept) this.konzept.onAktion = (aktion, pfad, notiz) => this._konzeptAktion(aktion, pfad, notiz);

    // Titlebar (32px) + space-nav tab bar (42px + 1px border)
    this.topOffset = 32 + 43;

    this.client.on('connected', () => this._onConnected());
    // Verbindung weg: erst das Konzept schliessen, sonst laege die Statuskarte darunter und „Im Graphen“ ginge ins Leere.
    this.client.on('disconnected', () => { this._pendingUrl = null; this._konzeptSchliessen(); if (this.rowboatView) this._load(); });
    this.client.on('push', (channel, payload) => this._onPush(channel, payload));

    if (this.mainWindow) {
      this.mainWindow.on('resize', () => {
        if (this.isVisible && this.rowboatView) this.updateBounds();
      });
    }
  }

  /** Space-Haken der Direkt-Fassade (client.info.zusatzArgumente) oder null (Embed, nicht verbunden). */
  _zusatzArgumente() {
    const info = this.client.connected ? this.client.info : null;
    return info && Array.isArray(info.zusatzArgumente) ? [...info.zusatzArgumente] : null;
  }

  _createView() {
    const preload = this.client.connected && this.client.info ? this.client.info.preloadPath : null;
    const zusatz = preload ? this._zusatzArgumente() : null;
    const view = new this.BrowserView({
      // Konzept-Flaeche: kein Gastbereich (<webview partition="konzept">) in der eingebetteten Ansicht – kein
      // webviewTag, kein Kennzeichen; Rowboats Oberflaeche zeigt statt des Konzepts einen Hinweis.
      webPreferences: ohneGastbereich({
        ...(preload ? { preload } : {}),
        ...(zusatz ? { additionalArguments: zusatz } : {}),
        partition: APP_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // PDFs in <iframe> wie in Rowboats eigenem Fenster
        plugins: true,
      }),
    });
    this.rowboatView = view;
    this._viewPreload = preload;
    this._viewZusatz = zusatz ? zusatz.join('\n') : null;
    anhaengenVerweigern(view.webContents);

    view.webContents.setWindowOpenHandler(({ url }) => {
      if (!this._zumSpaceReiter(url)) this.shell.openExternal(url);
      return { action: 'deny' };
    });
    // Wie in Rowboats Fenster: was nicht app:// ist, geht in den System-Browser – ausser einer erlaubten
    // Seite eines Spaces mit eigenem Reiter (_zumSpaceReiter).
    view.webContents.on('will-navigate', (event, url) => {
      if (this._direkt && url === NEU_VERBINDEN_URL) {
        event.preventDefault();
        this._neuVerbinden();
        return;
      }
      if (url.startsWith('app://')) return;
      event.preventDefault();
      if (!this._zumSpaceReiter(url)) this.shell.openExternal(url);
    });
    // Konzept-Flaeche: ein Rahmen mit Wissens-HTML (app://workspace/knowledge/...html) darf nicht
    // wegnavigieren (location.href, meta refresh, Link, Formular) – wie in Rowboats eigenem Fenster.
    // Andere Rahmen (Einbettungen, Hintergrund-Berichte) bleiben wie bisher.
    view.webContents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame) return;
      // R47: auch gesperrt, wenn der Rueckhalt-Zustand den Rahmen (oder einen Vorfahren) einsperrt –
      // ein Konzept, das sich selbst weggeschickt hat, bleibt eingesperrt. Neu laden = neuer Rahmen.
      let rahmenUrl = '';
      try { rahmenUrl = event.frame ? event.frame.url : ''; } catch { rahmenUrl = ''; }
      const gesperrt = rahmenGesperrt(view.webContents, event.frame) || this._alsWissensHtmlGemeldet(rahmenUrl);
      if (rahmenNavigation(rahmenUrl, gesperrt) === 'block') event.preventDefault();
    });
    // Eingesperrte Rahmen beim Navigieren festhalten (R45): der Rueckhalt der Sitzung bricht danach auch
    // Anfragen eines Rahmens ab, der gerade abgebaut wird (Konzept geschlossen oder neu geladen).
    rahmenVerfolgen(view.webContents);
    // Rowboats macOS-Titelleisten-Reservierung entfernen (VibeMind hat eine eigene Titelleiste)
    view.webContents.on('dom-ready', () => {
      view.webContents.insertCSS('.titlebar-drag-region { -webkit-app-region: no-drag !important; }');
    });
    view.webContents.on('did-finish-load', () => {
      this._pageLoaded = true;
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('python-message', { type: 'rowboat_view_status', ...loadStatus(this.overlayResult) });
      }
      _rbLog('Renderer loaded');
      if (this._wissenWartet && this._oberflaecheBereit()) this._wissenWartet();
    });
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('python-message', {
          type: 'rowboat_view_status', status: 'error', message: `Load failed: ${errorDescription} (${errorCode})`,
        });
      }
      console.error('[RowboatManager] Load failed:', errorCode, errorDescription);
    });

    this._load();
    return view;
  }

  /** Laedt Rowboat (verbunden + Preload passt) oder die Statuskarte. */
  _load() {
    const view = this.rowboatView;
    this._pageLoaded = false;
    if (this._detachIpc) { this._detachIpc(); this._detachIpc = null; }
    this._ansichtAbmelden();
    if (this.client.connected && this._viewPreload) {
      // Direkt-Fassade: Freigabeliste und Pfad-Freigaben auf genau dieser Ansicht, VOR dem Laden
      if (typeof this.client.ansichtAnmelden === 'function') this._abmelden = this.client.ansichtAnmelden(view.webContents);
      this._detachIpc = attachEmbedIpc(view.webContents, this.client, this.client.invokeChannels, {
        onBrowserPane: () => this._browserPaneNote(),
        consumePendingUrl: () => this.consumePendingUrl(),
        onKonzeptZeigen: (pfad) => this.konzeptZeigen(pfad),
      });
      this.overlayResult = { ok: true, target: APP_URL };
      this.overlayReady = view.webContents.loadURL(APP_URL).then(
        () => this.overlayResult,
        (err) => {
          _rbLog(`Laden fehlgeschlagen – ${err.message}`);
          return this.overlayResult;
        },
      );
      return this.overlayReady;
    }
    const reason = this.client.reason || 'Rowboat nicht verbunden';
    const karte = { space: 'Rowboat', targets: [{ kind: 'unavailable', reason, target: 'Rowboat-Einbettung' }] };
    if (this._direkt) {
      karte.targets[0].target = 'Rowboat-Kern';
      const hinweis = [...this._hinweise.values()].join(' ');
      if (hinweis) karte.hint = hinweis;
      karte.aktion = { text: 'Erneut verbinden', href: NEU_VERBINDEN_URL };
    }
    this.overlayReady = loadOverlay(view.webContents, karte,
      { ...this._overlayDeps, onResult: (r) => { this.overlayResult = r; } });
    return this.overlayReady;
  }

  _ansichtAbmelden() {
    if (!this._abmelden) return;
    const ab = this._abmelden;
    this._abmelden = null;
    try { ab(); } catch (err) { _rbLog(`Abmelden der Ansicht fehlgeschlagen – ${err.message}`); }
  }

  /**
   * Link auf eine erlaubte Seite eines Spaces mit eigenem Reiter (spaceLink.finden, z. B. die Werkbank von
   * Sales): ueber spaceLink.oeffnen in diesen Reiter statt in den System-Browser. true = erledigt; false
   * (kein spaceLink, kein Treffer, Rueckruf lehnt ab oder wirft) = der Aufrufer macht weiter wie bisher.
   * Das Log nennt nur den Reiter, nie die Adresse.
   */
  _zumSpaceReiter(url) {
    if (!this._spaceLink) return false;
    let ziel = null;
    try { ziel = this._spaceLink.finden(url); } catch (err) { _rbLog(`Space-Link nicht geprueft – ${err.message}`); return false; }
    if (!ziel || typeof ziel.id !== 'string' || typeof ziel.pfad !== 'string') return false;
    try {
      if (this._spaceLink.oeffnen(ziel.id, ziel.pfad) === false) return false;
    } catch (err) {
      _rbLog(`Reiter ${ziel.id} nicht geoeffnet – ${err.message}`);
      return false;
    }
    _rbLog(`Link geht in den Reiter ${ziel.id}`);
    return true;
  }

  /** Direkt: Adresse hat der Kern als Wissens-HTML (CSP mit sandbox) ausgeliefert (rowboat-direkt-protokoll.js). */
  _alsWissensHtmlGemeldet(url) {
    const register = this._direkt && this._direkt.wissensHtml;
    if (!register || typeof register.enthaelt !== 'function' || !url) return false;
    try { return register.enthaelt(url) === true; } catch { return false; }
  }

  /** „Erneut verbinden“ auf der Statuskarte: Fassade neu starten (kein Prozess-Neustart), Karte neu laden. */
  _neuVerbinden() {
    _rbLog('Erneut verbinden');
    try {
      if (this._direkt && typeof this._direkt.neuVerbinden === 'function') this._direkt.neuVerbinden();
    } catch (err) {
      _rbLog(`Erneut verbinden fehlgeschlagen – ${err.message}`);
    }
    if (this.rowboatView && !this.client.connected) this._load();
  }

  /**
   * Hinweis in der Rowboat-Flaeche (nur Direkt-Modus): art 'gesundheit' | 'embed-prozess' | …, text null nimmt ihn
   * zurueck. Steht die Statuskarte, wird sie mit dem Hinweis neu geladen. Laeuft die Embed-App noch, kommt bei
   * verbundener, sichtbarer Ansicht einmal eine Meldung (die Karte sieht man dann nicht).
   */
  setzeHinweis(art, text) {
    if (!this._direkt || typeof art !== 'string') return;
    const neu = typeof text === 'string' && text.trim() ? text.trim() : null;
    const alt = this._hinweise.has(art) ? this._hinweise.get(art) : null;
    if (neu === alt) return;
    if (neu) this._hinweise.set(art, neu);
    else this._hinweise.delete(art);
    if (neu) _rbLog(`Hinweis (${art}): ${neu}`);
    this._hinweiseMelden();
    if (this.rowboatView && !this.client.connected && this.overlayResult && !this.overlayResult.ok) this._load();
  }

  _hinweiseMelden() {
    if (!this._direkt || !this.isVisible || !this.client.connected || !this.mainWindow) return;
    const text = this._hinweise.get('embed-prozess');
    if (!text || this._hinweisGemeldet.has('embed-prozess')) return;
    this._hinweisGemeldet.add('embed-prozess');
    Promise.resolve(this.dialog.showMessageBox(this.mainWindow, { type: 'warning', message: text, buttons: ['OK'] }))
      .catch(() => {});
  }

  /** Space-Wechsel (P6): additionalArguments stehen beim Erzeugen fest, darum Ansicht neu bauen. */
  neuAufbauen() {
    if (!this.rowboatView) return false;
    this._rebuildView();
    return true;
  }

  /** „Ueber“ mit Rowboats Lizenzhinweis (Plan 12.7): nur Direkt-Modus, nur in die fertig geladene Oberflaeche. */
  ueberZeigen() {
    if (!this._direkt || !this.rowboatView || !this.client.connected || !this._detachIpc || !this._pageLoaded) return false;
    this.rowboatView.webContents.send('menu:command', { command: 'open-about' });
    return true;
  }

  /**
   * Rowboat-Navigation (rowboat://open?...) kommt als Push app:openUrl. Ist die Ansicht geladen, hoert sie
   * den Push selbst (attachEmbedIpc); sonst merken wir die URL, bis die Oberflaeche sie abholt.
   */
  _onPush(channel, payload) {
    if (channel !== 'app:openUrl') return;
    const url = payload && typeof payload.url === 'string' ? payload.url : null;
    if (!url) return;
    if (!(this._detachIpc && this._pageLoaded)) this._pendingUrl = { url, at: this._now() };
    if (this._onNavigate) {
      try { this._onNavigate(url); } catch (err) { _rbLog(`onNavigate fehlgeschlagen – ${err.message}`); }
    }
  }

  /** Gibt die gemerkte Navigations-URL genau einmal zurueck, nur wenn juenger als 30 s. */
  consumePendingUrl() {
    const pending = this._pendingUrl;
    this._pendingUrl = null;
    return pending && this._now() - pending.at <= PENDING_URL_TTL_MS ? pending.url : null;
  }

  _onConnected() {
    if (!this.rowboatView) return;
    const zusatz = this._zusatzArgumente();
    if (this._viewPreload === this.client.info.preloadPath && this._viewZusatz === (zusatz ? zusatz.join('\n') : null)) this._load();
    else this._rebuildView();
  }

  /** Der Preload steht beim Erzeugen fest: Ansicht ohne (oder mit anderem) Preload neu bauen. */
  _rebuildView() {
    const wasVisible = this.isVisible;
    this._disposeView();
    this._createView();
    if (wasVisible) {
      this.mainWindow.setBrowserView(this.rowboatView);
      this.updateBounds();
    }
  }

  _disposeView() {
    this._konzeptSchliessen();
    if (this._detachIpc) { this._detachIpc(); this._detachIpc = null; }
    this._ansichtAbmelden();
    if (!this.rowboatView) return;
    if (this.isVisible && this.mainWindow) this.mainWindow.setBrowserView(null);
    try { this.rowboatView.webContents.close(); } catch { /* schon zu */ }
    this.rowboatView = null;
  }

  _browserPaneNote() {
    if (this._browserNoteShown) return;
    this._browserNoteShown = true;
    if (this._direkt) {
      _rbLog('Browser-Bereich gibt es im Direkt-Modus nicht (kein eigenes Rowboat-Fenster)');
      return;
    }
    this.dialog.showMessageBox(this.mainWindow, {
      type: 'info', message: BROWSER_PANE_NOTE, buttons: ['In Rowboat öffnen', 'Abbrechen'], defaultId: 0, cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) this.openInRowboat();
    }).catch(() => {});
  }

  /**
   * „Gezeichnet“ aus der Lesefassung (Pfad schon geprueft): Datei ueber den Einbettungszugang lesen und in der
   * abgeschotteten Ansicht ueber dem Reiter zeichnen. Fehler gehen an die Lesefassung zurueck (ein Satz dort).
   */
  async konzeptZeigen(pfad) {
    if (!this.konzept) return { gezeigt: false };
    if (!this.isVisible || !this.mainWindow) throw new Error('Rowboat-Reiter nicht sichtbar');
    // Erst fragen, dann lesen: keine Verknuepfung, nur eine Datei, nicht zu gross (sonst gar nicht erst holen).
    const stat = await this.client.invoke('workspace:stat', { path: pfad });
    if (!stat || stat.kind !== 'file' || stat.isSymlink === true) throw new Error('Keine Datei');
    if (typeof stat.size !== 'number' || stat.size > MAX_ZEICHEN) throw new Error('Datei zu gross');
    const datei = await this.client.invoke('workspace:readFile', { path: pfad, encoding: 'utf8' });
    const html = datei && typeof datei.data === 'string' ? datei.data : null;
    if (html === null) throw new Error('Datei nicht gelesen');
    if (!this.isVisible) throw new Error('Rowboat-Reiter nicht sichtbar');
    await this.konzept.zeigen({ mainWindow: this.mainWindow, pfad, html });
    if (!this.isVisible) {
      this._konzeptSchliessen();
      throw new Error('Rowboat-Reiter nicht sichtbar');
    }
    this.updateBounds();
    _rbLog('Konzept gezeichnet');
    return { gezeigt: true };
  }

  _konzeptSchliessen() {
    if (this.konzept && this.konzept.offen()) {
      this.konzept.schliessen().catch((err) => _rbLog(`Konzept nicht geschlossen – ${err.message}`));
    }
  }

  /** Knoepfe der Konzept-Leiste: zur Lesefassung (schliessen), in Rowboats Graphen oder zur Notiz zum Video. */
  _konzeptAktion(aktion, pfad, notiz) {
    this._konzeptSchliessen();
    if (aktion === 'notiz') {
      this._notizOeffnen(notiz).catch((err) => _rbLog(`Notiz zum Video nicht geoeffnet – ${err.message}`));
      return;
    }
    if (aktion !== 'graph' || !pfad || !this.rowboatView) return;
    // Dasselbe Ereignis wie Rowboats Knopf „Im Graphen zeigen“; geht in Rowboats Oberflaeche, nie ins Konzept.
    const skript = `window.dispatchEvent(new CustomEvent('rowboat:show-in-graph', { detail: { path: ${JSON.stringify(pfad)} } }))`;
    Promise.resolve(this.rowboatView.webContents.executeJavaScript(skript))
      .catch((err) => _rbLog(`Im Graphen zeigen fehlgeschlagen – ${err.message}`));
  }

  /**
   * Notiz zum Video (Pfad aus dem Kasten, vom Hauptprozess gelesen): noch einmal pruefen, dann fragen, ob es genau
   * eine Datei ist (keine Verknuepfung), und sie mit Rowboats eigenem Ereignis „Notiz oeffnen“ in seiner Oberflaeche
   * zeigen. Geht nie ins Konzept; ohne Datei bleibt es bei der Lesefassung.
   */
  async _notizOeffnen(notiz) {
    const pfad = notizPfadPruefen(notiz);
    if (pfad === null || !this.rowboatView) return;
    const ergebnis = await this._dateiOeffnen(pfad);
    if (ergebnis === 'fehlt') _rbLog('Notiz zum Video fehlt – nicht geoeffnet');
    else if (ergebnis === 'ueberholt') _rbLog('Notiz zum Video nicht geoeffnet – Rowboat-Ansicht inzwischen neu');
  }

  /** Rowboats Oberflaeche (nicht die Statuskarte) ist fertig geladen und verbunden. */
  _oberflaecheBereit() {
    return Boolean(this.rowboatView && this._pageLoaded && this._detachIpc && this.client.connected);
  }

  /**
   * Gemeinsam fuer _notizOeffnen und wissenOeffnen (Pfad schon geprueft): genau eine Datei, keine Verknuepfung, dann
   * Rowboats Ereignis „Notiz oeffnen“ – nur in dieselbe, fertig geladene Oberflaeche und nur, solange gilt() es
   * erlaubt. Gibt 'offen', 'fehlt' oder 'ueberholt' zurueck; Fehler der Verbindung gehen an den Aufrufer.
   */
  async _dateiOeffnen(pfad, gilt = () => true) {
    const view = this.rowboatView;
    const stat = await this.client.invoke('workspace:stat', { path: pfad });
    if (!stat || stat.kind !== 'file' || stat.isSymlink === true) return 'fehlt';
    if (this.rowboatView !== view || !this._oberflaecheBereit() || !gilt()) return 'ueberholt';
    const skript = `window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(pfad)} } }))`;
    await view.webContents.executeJavaScript(skript);
    return 'offen';
  }

  /**
   * HTML-Datei aus dem Wissen oeffnen (Karte im Ideen-Bereich, ergebnis-oeffnen.js). Der Reiter kommt erst nach dem
   * Flug und laedt vielleicht noch: hoechstens WISSEN_FRIST_MS warten. Ein neuer Aufruf loest den vorigen ab.
   * true = offen, false = diese Datei gibt es dort nicht. Alles andere (Rowboat nicht da, Ansicht neu gebaut,
   * abgeloest) wirft, damit niemand liest, die Datei fehle. Das Log nennt keinen Pfad.
   */
  async wissenOeffnen(pfad) {
    if (wissenPfadPruefen(pfad) === null) return false;
    this._wissenAufruf += 1;
    const aufruf = this._wissenAufruf;
    if (this._wissenWartet) this._wissenWartet(new Error('Von einem neuen Aufruf abgeloest'));
    if (!this._oberflaecheBereit()) await this._aufOberflaecheWarten();
    let ergebnis;
    try {
      ergebnis = await this._dateiOeffnen(pfad, () => aufruf === this._wissenAufruf);
    } catch (err) {
      // Eine fehlende Datei kommt als Fehler von workspace:stat, ENOENT steht im Code oder nur im Text.
      if (!err || (err.code !== 'ENOENT' && !/\bENOENT\b/.test(String(err.message)))) throw err;
      ergebnis = 'fehlt';
    }
    if (ergebnis === 'ueberholt') throw new Error('Rowboat-Ansicht inzwischen neu oder Aufruf abgeloest');
    _rbLog(ergebnis === 'offen' ? 'Ergebnis geoeffnet' : 'Ergebnis fehlt – nicht geoeffnet');
    return ergebnis === 'offen';
  }

  _aufOberflaecheWarten() {
    return new Promise((resolve, reject) => {
      const fertig = (err) => {
        clearTimeout(uhr);
        this._wissenWartet = null;
        if (err) reject(err);
        else resolve();
      };
      const uhr = setTimeout(() => {
        _rbLog('Ergebnis nicht geoeffnet – Rowboat-Oberflaeche nicht geladen');
        fertig(new Error('Rowboat-Oberflaeche nicht geladen'));
      }, WISSEN_FRIST_MS);
      this._wissenWartet = fertig;
    });
  }

  /** Holt Rowboats eigenes (verstecktes) Fenster nach vorn. */
  openInRowboat() {
    if (this._direkt) {
      _rbLog('Direkt-Modus: es gibt kein eigenes Rowboat-Fenster');
      return false;
    }
    return this.client.showApp();
  }

  show() {
    if (!this.mainWindow) {
      console.error('[RowboatManager] No main window available');
      return;
    }
    // setBrowserView nimmt alle anderen Ansichten ab: ein offenes Konzept erst richtig schliessen (Renderer zu).
    this._konzeptSchliessen();
    if (!this.rowboatView) this._createView();
    else if (this.overlayResult && !this.overlayResult.ok) this._onConnectedOrCard();
    this.mainWindow.setBrowserView(this.rowboatView);
    this.updateBounds();
    this.isVisible = true;
    this._hinweiseMelden();
    _rbLog('Rowboat shown');
  }

  /** show() nach einer Statuskarte: verbunden → Rowboat laden, sonst Karte mit aktuellem Grund. */
  _onConnectedOrCard() {
    if (this.client.connected) this._onConnected();
    else this._load();
  }

  hide() {
    if (!this.mainWindow || !this.rowboatView) return;
    this._konzeptSchliessen();
    this.mainWindow.setBrowserView(null);
    this.isVisible = false;
    _rbLog('Rowboat hidden');
  }

  toggle() {
    if (this.isVisible) this.hide();
    else this.show();
  }

  updateBounds() {
    if (!this.mainWindow || !this.rowboatView) return;
    const bounds = this.mainWindow.getContentBounds();
    const rect = { x: 0, y: this.topOffset, width: bounds.width, height: bounds.height - this.topOffset };
    this.rowboatView.setBounds(rect);
    if (this.konzept && this.konzept.offen()) this.konzept.setBounds(rect);
  }

  getIsVisible() {
    return this.isVisible;
  }

  reload() {
    if (this.rowboatView) this._load();
  }

  destroy() {
    this._pendingUrl = null;
    if (this._wissenWartet) this._wissenWartet(new Error('Rowboat-Reiter geschlossen'));
    this._disposeView();
    if (this.konzept) this.konzept.destroy().catch(() => {});
    this.isVisible = false;
  }
}

// Herkunft der Oberflaeche, in beiden Modi gleich (rowboat-modus.js, Rueckweg-Test)
RowboatManager.APP_URL = APP_URL;
RowboatManager.NEU_VERBINDEN_URL = NEU_VERBINDEN_URL;

module.exports = RowboatManager;
