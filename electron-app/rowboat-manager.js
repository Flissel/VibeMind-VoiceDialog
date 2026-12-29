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
 *
 * dependencies.kalender (beide Modi) = { ansicht: KalenderAnsicht, zugang() -> Zugang | { stand }, reiter() -> boolean, link }:
 * das Kalenderblatt von Sales in Rowboats Bereich „Kalender“ (kalender-ansicht.js). Rowboat meldet, wo es liegen soll,
 * und bekommt den Zustand als Push kalender:stand. link wie spaceLink, mit eigener Pruefung fuer die Spruenge des
 * Kalenders (ohne: spaceLink). Ohne kalender: kein Startargument, keine Ansicht.
 *
 * dependencies.freigaben (beide Modi) = dasselbe mit { ansicht: freigabeAnsicht(), liste: FreigabenListe } (freigaben.js):
 * die Liste der wartenden Freigaben fuer Rowboats Seite „Todos“ und das Freigabe-Blatt dazu. Rowboat nennt nur eine
 * Kennung, das Ziel kommt aus der Liste; der Zustand geht als Push freigaben:stand. `aussen(url)` oeffnet einen Link
 * des Blatts im System-Browser (AnsichtBereich); der Kalender hat keines.
 *
 * dependencies.meetings (beide Modi) = dasselbe mit { ansicht: meetingsAnsicht(), termine: TermineListe } (meetings-blatt.js,
 * meetings-termine.js): Bericht und Handbuch einer Mitschrift, die Liste der kommenden Termine und die Seiten eines Termins.
 * Rowboat nennt Seite und Kennung; der Zustand geht als Push meetings:stand. `reiter(ziel, seite)` bekommt Weg und Seite des
 * offenen Blatts; `ziel` ist null, wenn der Weg nicht mehr gilt.
 */
const { loadOverlay, loadStatus, resolveElectronParts } = require('./overlay-status');
const {
  APP_PARTITION, BROWSER_PANE_NOTE, FREIGABEN_STAND_KANAL, KALENDER_STAND_KANAL, MEETINGS_STAND_KANAL, attachEmbedIpc,
} = require('./rowboat-embed-view');
const { anhaengenVerweigern, ohneGastbereich, rahmenGesperrt, rahmenNavigation, rahmenVerfolgen } = require('./konzept-rahmen');
const { AnsichtBereich } = require('./ansicht-bereich');
const { ansichtLegen } = require('./ansicht-lage');
const { FREIGABEN_ARG } = require('./freigaben');
const { KALENDER_ARG } = require('./kalender-ansicht');
const { MEETINGS_ARG, TERMIN, blattZiel } = require('./meetings-blatt');
const { leereListe } = require('./sales-liste');
const { LEISTE_HOEHE, MAX_ZEICHEN, notizPfadPruefen, verweisPfadPruefen, videoAusNotiz } = require('./konzept-ansicht');
const { wissenPfadPruefen } = require('./ergebnis-oeffnen');

const APP_URL = 'app://-/index.html';
const PENDING_URL_TTL_MS = 30000;
/** So lange darf wissenOeffnen insgesamt brauchen: auf die Oberflaeche warten und nach der Datei fragen. */
const WISSEN_FRIST_MS = 15000;
// Die Video-Notiz hat neun Zeilen; alles Groessere ist nicht mehr die Notiz des Werkbank-Boten.
const VIDEO_NOTIZ_MAX = 64 * 1024;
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
    // Hoert Rowboats App schon auf Ereignisse? null = neue Seite unterwegs, 'seite' = da, 'hoert' = App eingehaengt.
    this._oberflaeche = null;
    this._wissenLauf = null;     // laufendes wissenOeffnen: { weiter(), abbrechen(grund), vorbei }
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
    // Das zuletzt verlangte Konzept: { pfad, verdeckt, flaeche, meldet, fertig }. null = keines (mehr) gewollt.
    // meldet: die Seite sagt, wo es liegt und wann es weg ist (eine alte tut das nicht). fertig: es war gezeichnet.
    this._konzeptLauf = null;
    // Gewollt, aber der Reiter ist gerade nicht vorn: kommt mit show().
    this._konzeptWieder = null;
    if (this.konzept) this.konzept.onAktion = (aktion, pfad, ziel) => this._konzeptAktion(aktion, pfad, ziel);

    // Blaetter aus Sales ueber einem Bereich von Rowboats Seite (ansicht-bereich.js)
    this._bereiche = [];
    this.kalender = dependencies.kalender || null;
    this._kalenderBereich = this.kalender ? this._bereichBauen(this.kalender, KALENDER_STAND_KANAL, {
      saetze: { zugang: 'Zugang zum Kalender nicht geprueft', sprung: 'Sprung aus dem Kalender verworfen' },
    }) : null;
    this.freigaben = dependencies.freigaben || null;
    this._freigabenBereich = this.freigaben ? this._bereichBauen(this.freigaben, FREIGABEN_STAND_KANAL, {
      bleibt: true,
      saetze: { zugang: 'Zugang zu den Freigaben nicht geprueft', sprung: 'Sprung aus den Freigaben verworfen' },
    }) : null;
    this.meetings = dependencies.meetings || null;
    this._meetingsBereich = this.meetings ? this._bereichBauen(this.meetings, MEETINGS_STAND_KANAL, {
      bleibt: true, // ein Bericht ist lang: wer kurz den Reiter wechselt, liest an derselben Stelle weiter
      reiter: (ziel, schluessel = '') => this.meetings.reiter(ziel, schluessel.split(' ')[0]), // Schluessel aus meetingsLage
      saetze: { zugang: 'Zugang zu den Meetings nicht geprueft', sprung: 'Sprung aus dem Blatt der Meetings verworfen' },
    }) : null;

    // Titlebar (32px) + space-nav tab bar (42px + 1px border)
    this.topOffset = 32 + 43;

    this.client.on('connected', () => this._onConnected());
    // Verbindung weg: erst Konzept und Blaetter schliessen, sonst laege die Statuskarte darunter und „Im Graphen“ ginge ins Leere.
    this.client.on('disconnected', () => {
      this._pendingUrl = null;
      this._konzeptVergessen();
      this._bereicheVergessen();
      if (this.rowboatView) this._load();
    });
    this.client.on('push', (channel, payload) => this._onPush(channel, payload));

    if (this.mainWindow) {
      this.mainWindow.on('resize', () => {
        if (this.isVisible && this.rowboatView) this.updateBounds();
      });
    }
  }

  /**
   * Space-Haken der Direkt-Fassade (client.info.zusatzArgumente) oder null (Embed, nicht verbunden). Mit Kalender,
   * Freigaben oder Meetings kommt in beiden Modi deren Startargument dazu.
   */
  _zusatzArgumente() {
    const info = this.client.connected ? this.client.info : null;
    const haken = info && Array.isArray(info.zusatzArgumente) ? [...info.zusatzArgumente] : null;
    const blaetter = [
      ...(this.kalender ? [KALENDER_ARG] : []), ...(this.freigaben ? [FREIGABEN_ARG] : []), ...(this.meetings ? [MEETINGS_ARG] : []),
    ];
    return info && blaetter.length ? [...(haken || []), ...blaetter] : haken;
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
    // Neues Dokument im Hauptrahmen, auch wenn die Seite sich selbst neu laedt. Nicht did-start-navigation: das kommt
    // auch bei einem Link, den will-navigate verhindert, und dann bleibt die alte Seite stehen.
    view.webContents.on('did-navigate', () => {
      if (this.rowboatView !== view) return;
      this._oberflaeche = 'seite';
      // Die neue Seite weiss nichts vom alten Konzept und koennte es nie mehr wegnehmen; ist eines vorn, verlangt sie es neu.
      // Ebenso bei den Blaettern: ist ihr Bereich in der neuen Seite vorn, meldet sie ihn wieder.
      this._konzeptVergessen();
      this._bereicheVergessen();
    });
    view.webContents.on('did-finish-load', () => {
      this._pageLoaded = true;
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('python-message', { type: 'rowboat_view_status', ...loadStatus(this.overlayResult) });
      }
      _rbLog('Renderer loaded');
      this._wissenWeiter();
    });
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
      // Eine Fehlerseite ersetzt die Oberflaeche (ohne did-navigate); -3 = abgebrochen, die alte Seite bleibt.
      if (isMainFrame && errorCode !== -3 && this.rowboatView === view) this._oberflaeche = null;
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
    this._konzeptVergessen();
    this._bereicheVergessen();
    this._pageLoaded = false;
    this._oberflaeche = null;
    if (this._detachIpc) { this._detachIpc(); this._detachIpc = null; }
    this._ansichtAbmelden();
    if (this.client.connected && this._viewPreload) {
      // Direkt-Fassade: Freigabeliste und Pfad-Freigaben auf genau dieser Ansicht, VOR dem Laden
      if (typeof this.client.ansichtAnmelden === 'function') this._abmelden = this.client.ansichtAnmelden(view.webContents);
      this._detachIpc = attachEmbedIpc(view.webContents, this.client, this.client.invokeChannels, {
        onBrowserPane: () => this._browserPaneNote(),
        // Rowboats App holt den gemerkten Link beim Einhaengen; im selben Zug meldet sie ihre Hoerer an.
        consumePendingUrl: () => { this._appEingehaengt(view); return this.consumePendingUrl(); },
        onKonzeptZeigen: (pfad, flaeche) => this.konzeptZeigen(pfad, flaeche),
        onKonzeptLage: (pfad, lage, flaeche) => this.konzeptLage(pfad, lage, flaeche),
        onKalenderLage: (lage, flaeche) => this.kalenderLage(lage, flaeche),
        onKalenderAktion: (aktion) => this.kalenderAktion(aktion),
        onFreigabenListe: () => this.freigabenListe(),
        onFreigabenLage: (kennung, lage, flaeche) => this.freigabenLage(kennung, lage, flaeche),
        onFreigabenAktion: (aktion) => this.freigabenAktion(aktion),
        onMeetingsTermine: () => this.meetingsTermine(),
        onMeetingsLage: (seite, kennung, lage, flaeche) => this.meetingsLage(seite, kennung, lage, flaeche),
        onMeetingsAktion: (aktion) => this.meetingsAktion(aktion),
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
   * `nurReiter` laesst nur diesen einen Reiter zu, `link` prueft und oeffnet statt spaceLink (Kalender).
   * Das Log nennt nur den Reiter, nie die Adresse.
   */
  _zumSpaceReiter(url, nurReiter = null, link = this._spaceLink) {
    if (!link) return false;
    let ziel = null;
    try { ziel = link.finden(url); } catch (err) { _rbLog(`Space-Link nicht geprueft – ${err.message}`); return false; }
    if (!ziel || typeof ziel.id !== 'string' || typeof ziel.pfad !== 'string') return false;
    if (nurReiter !== null && ziel.id !== nurReiter) return false;
    try {
      if (link.oeffnen(ziel.id, ziel.pfad) === false) return false;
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
    this._konzeptVergessen();
    this._bereicheVergessen();
    this._oberflaeche = null;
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
  async konzeptZeigen(pfad, flaeche = null, verdeckt = false) {
    if (!this.konzept) return { gezeigt: false };
    const lauf = { pfad, verdeckt, flaeche, meldet: flaeche !== null, fertig: false };
    if (!this.isVisible || !this.mainWindow) {
      this._konzeptWieder = lauf;
      return { gezeigt: false };
    }
    this._konzeptLauf = lauf;
    this._konzeptWieder = null;
    try {
      return await this._konzeptZeichnen(lauf);
    } catch (err) {
      // Inzwischen woanders hin geklickt oder anderer Reiter: kein Fehler, es ist nur gerade nichts zu zeigen.
      if (this._konzeptLauf !== lauf) return { gezeigt: false };
      this._konzeptLauf = null;
      throw err;
    }
  }

  async _konzeptZeichnen(lauf) {
    const { pfad } = lauf;
    // Erst fragen, dann lesen: keine Verknuepfung, nur eine Datei, nicht zu gross (sonst gar nicht erst holen).
    const stat = await this.client.invoke('workspace:stat', { path: pfad });
    if (!stat || stat.kind !== 'file' || stat.isSymlink === true) throw new Error('Keine Datei');
    if (typeof stat.size !== 'number' || stat.size > MAX_ZEICHEN) throw new Error('Datei zu gross');
    const datei = await this.client.invoke('workspace:readFile', { path: pfad, encoding: 'utf8' });
    const html = datei && typeof datei.data === 'string' ? datei.data : null;
    if (html === null) throw new Error('Datei nicht gelesen');
    // Ein anderer Reiter oder ein anderes Konzept nimmt den Lauf zurueck: gilt() verhindert dann schon das Oeffnen.
    await this.konzept.zeigen({
      mainWindow: this.mainWindow, pfad, html, gilt: () => this._konzeptLauf === lauf, legen: () => this._konzeptLegen(),
    });
    lauf.fertig = true;
    this.updateBounds();
    _rbLog('Konzept gezeichnet');
    // Nebenher: das Konzept steht schon, „Video ansehen“ kommt dazu, sobald die Notiz gelesen ist.
    this._videoSuchen().catch((err) => _rbLog(`Seite des Videos nicht ermittelt – ${err.message}`));
    return { gezeigt: true };
  }

  /**
   * „Video ansehen“ in der Konzept-Leiste: die Seite des Videos steht in der Video-Notiz des offenen Konzepts. Nur
   * eine Adresse, die die Weiche der App in den Marketing-Reiter schickt, gibt einen Knopf – nie der System-Browser.
   */
  async _videoSuchen() {
    const notiz = this.konzept ? notizPfadPruefen(this.konzept.notiz) : null;
    if (notiz === null || !this._spaceLink) return;
    const stat = await this.client.invoke('workspace:stat', { path: notiz });
    if (!stat || stat.kind !== 'file' || stat.isSymlink === true) return;
    if (typeof stat.size !== 'number' || stat.size > VIDEO_NOTIZ_MAX) return;
    const datei = await this.client.invoke('workspace:readFile', { path: notiz, encoding: 'utf8' });
    const url = videoAusNotiz(datei && datei.data);
    if (url === null) return;
    const ziel = this._spaceLink.finden(url);
    if (!ziel || ziel.id !== 'marketing') return;
    this.konzept.videoSetzen(notiz, url);
  }

  /**
   * Rowboats Oberflaeche meldet, wo das Konzept liegen soll. Nur fuer das zuletzt verlangte; eine spaete Meldung zu
   * einem anderen aendert nichts. „weg“ gilt auch, waehrend es noch laedt.
   */
  konzeptLage(pfad, lage, flaeche) {
    const lauf = [this._konzeptLauf, this._konzeptWieder].find((l) => l && l.pfad === pfad);
    if (!lauf) return false;
    if (lage === 'weg') {
      if (lauf === this._konzeptWieder) this._konzeptWieder = null;
      else this._konzeptSchliessen();
      return true;
    }
    Object.assign(lauf, { verdeckt: lage === 'verdeckt', meldet: true, ...(flaeche ? { flaeche } : {}) });
    this._konzeptLegen();
    return true;
  }

  /** Legt das offene Konzept auf Rowboats Inhaltsbereich, begrenzt auf den Reiter; ohne gemeldete Flaeche auf alles. */
  _konzeptLegen() {
    if (!this.konzept || !this.konzept.offen()) return;
    const { flaeche = null, verdeckt = false } = this._konzeptLauf || {};
    ansichtLegen(this.konzept, { reiter: this._reiterFlaeche(), flaeche, verdeckt, mindestHoehe: LEISTE_HOEHE });
  }

  /**
   * Vor dem Abnehmen: ist ein Konzept gezeichnet oder noch am Laden, zeichnet show() es wieder. Nicht eines, das sich
   * selbst geschlossen hat (fremde Adresse, abgestuerzt).
   */
  _konzeptMerken() {
    const lauf = this._konzeptLauf;
    if (lauf && this.konzept && (!lauf.fertig || this.konzept.offen())) this._konzeptWieder = lauf;
  }

  /** Rowboats Oberflaeche beginnt neu: dort ist kein Konzept mehr offen, also auch keines wieder zeichnen. */
  _konzeptVergessen() {
    this._konzeptWieder = null;
    this._konzeptSchliessen();
  }

  _konzeptSchliessen() {
    this._konzeptLauf = null;
    if (this.konzept && this.konzept.offen()) {
      this.konzept.schliessen().catch((err) => _rbLog(`Konzept nicht geschlossen – ${err.message}`));
    }
  }

  /**
   * Knoepfe der Konzept-Leiste: zur Lesefassung (schliessen), in Rowboats Graphen, zur Notiz zum Video oder zum Video.
   * „verweis“: Klick auf eine Notiz im Bild selbst.
   */
  _konzeptAktion(aktion, pfad, ziel) {
    if (aktion === 'verweis') return this._verweisOeffnen(ziel);
    const lauf = this._konzeptLauf;
    this._konzeptSchliessen();
    if (aktion === 'video') {
      if (this._zumSpaceReiter(ziel)) this._konzeptWieder = lauf;
      else _rbLog('Video nicht geoeffnet – Marketing-Reiter nicht da');
      return;
    }
    if (aktion === 'notiz') {
      this._notizOeffnen(ziel).catch((err) => _rbLog(`Notiz zum Video nicht geoeffnet – ${err.message}`));
      return;
    }
    if (aktion !== 'graph' || !pfad || !this.rowboatView) return;
    // Dasselbe Ereignis wie Rowboats Knopf „Im Graphen zeigen“; geht in Rowboats Oberflaeche, nie ins Konzept.
    const skript = `window.dispatchEvent(new CustomEvent('rowboat:show-in-graph', { detail: { path: ${JSON.stringify(pfad)} } }))`;
    Promise.resolve(this.rowboatView.webContents.executeJavaScript(skript))
      .catch((err) => _rbLog(`Im Graphen zeigen fehlgeschlagen – ${err.message}`));
  }

  /** Notiz (oder Konzept) aus den Verweisen oeffnen. Das Bild geht erst weg, wenn Rowboat sie zeigt; fehlt sie, bleibt es. */
  async _verweisOeffnen(ziel) {
    const lauf = this._konzeptLauf;
    const pfad = verweisPfadPruefen(ziel);
    if (pfad === null || !lauf || !this.rowboatView) return;
    try {
      const ergebnis = await this._dateiOeffnen(pfad, () => this._ansichtGeladen() && this._konzeptLauf === lauf);
      if (ergebnis !== 'offen') _rbLog('Verweis aus dem Konzept nicht geoeffnet');
      // Zeigt Rowboat inzwischen ein anderes Konzept, gehoert das Bild schon dem.
      else if (this._konzeptLauf === lauf) this._konzeptSchliessen();
    } catch (err) {
      const fehlt = err && (err.code === 'ENOENT' || /\bENOENT\b/.test(String(err.message)));
      _rbLog(`Verweis aus dem Konzept nicht geoeffnet – ${fehlt ? 'Datei fehlt' : 'Fehler in Rowboat'}`);
    }
  }

  /**
   * Notiz zum Video (Pfad aus dem Kasten, vom Hauptprozess gelesen): noch einmal pruefen, dann fragen, ob es genau
   * eine Datei ist (keine Verknuepfung), und sie mit Rowboats eigenem Ereignis „Notiz oeffnen“ in seiner Oberflaeche
   * zeigen. Geht nie ins Konzept; ohne Datei bleibt es bei der Lesefassung.
   */
  async _notizOeffnen(notiz) {
    const pfad = notizPfadPruefen(notiz);
    if (pfad === null || !this.rowboatView) return;
    const ergebnis = await this._dateiOeffnen(pfad, () => this._ansichtGeladen());
    if (ergebnis === 'fehlt') _rbLog('Notiz zum Video fehlt – nicht geoeffnet');
    else if (ergebnis === 'ueberholt') _rbLog('Notiz zum Video nicht geoeffnet – Rowboat-Ansicht inzwischen neu');
  }

  /** Haengt ein Blatt aus Sales an diesen Reiter; der Zustand geht als Push `kanal` an Rowboats Oberflaeche. */
  _bereichBauen(anschluss, kanal, { bleibt, saetze, reiter = (ziel) => anschluss.reiter(ziel) }) {
    const bereich = new AnsichtBereich({
      ansicht: anschluss.ansicht,
      zugang: () => anschluss.zugang(),
      reiter,
      sprung: (url) => this._zumSpaceReiter(url, 'sales', anschluss.link),
      aussen: (url) => (anschluss.aussen ? anschluss.aussen(url) : false),
      melden: (stand) => {
        if (this.rowboatView && !this.rowboatView.webContents.isDestroyed()) this.rowboatView.webContents.send(kanal, { stand });
      },
      fenster: () => this.mainWindow,
      reiterFlaeche: () => this._reiterFlaeche(),
      sichtbar: () => this.isVisible,
      bleibt,
      saetze,
      log: _rbLog,
    });
    this._bereiche.push(bereich);
    return bereich;
  }

  /** Rowboats Oberflaeche beginnt neu oder geht: kein Blatt bleibt offen. */
  _bereicheVergessen() {
    for (const bereich of this._bereiche) bereich.vergessen();
  }

  /** Rowboats Bereich „Kalender“ meldet, wo das Kalenderblatt liegen soll (AnsichtBereich.lage). */
  kalenderLage(lage, flaeche) {
    return this._kalenderBereich ? this._kalenderBereich.lage(lage, flaeche) : false;
  }

  /** Knoepfe im Hinweis des Kalenders (AnsichtBereich.aktion). */
  async kalenderAktion(aktion) {
    return this._kalenderBereich ? this._kalenderBereich.aktion(aktion) : false;
  }

  /** Anmeldung oder Marke hat sich geaendert (AnsichtBereich.neuPruefen). */
  kalenderNeuPruefen(wie) {
    if (this._kalenderBereich) this._kalenderBereich.neuPruefen(wie);
  }

  /** Was in Sales auf Freigabe wartet (FreigabenListe.holen); geht nur an Rowboats Oberflaeche, nie an den Kern. */
  async freigabenListe() {
    return this.freigaben ? this.freigaben.liste.holen() : leereListe('kein-zugang');
  }

  /**
   * Rowboat meldet, wo das Blatt zur Freigabe `kennung` liegen soll (AnsichtBereich.lageZu). Eine Kennung, die nicht in
   * der zuletzt geholten Liste stand, oeffnet nichts (false).
   */
  freigabenLage(kennung, lage, flaeche) {
    if (!this.freigaben) return false;
    return this._freigabenBereich.lageZu(kennung, () => this.freigaben.liste.ziel(kennung), lage, flaeche);
  }

  /** Knoepfe im Hinweis des Freigabe-Blatts (AnsichtBereich.aktion). */
  async freigabenAktion(aktion) {
    return this._freigabenBereich ? this._freigabenBereich.aktion(aktion) : false;
  }

  /**
   * Anmeldung oder Marke hat sich geaendert (AnsichtBereich.wahlNeuPruefen). Die Liste gilt dann nicht mehr, und Rowboat
   * bekommt immer zuerst „laedt“, auch ohne Blatt; darauf leert es seine Liste und holt sie neu.
   */
  _mitListeNeuPruefen(bereich, liste, wie) {
    bereich.wahlNeuPruefen(wie, () => {
      liste.leeren();
      bereich.melden('laedt');
    });
  }

  freigabenNeuPruefen(wie) {
    if (this.freigaben) this._mitListeNeuPruefen(this._freigabenBereich, this.freigaben.liste, wie);
  }

  /** Die kommenden Termine aus Sales (TermineListe.holen); geht nur an Rowboats Oberflaeche, nie an den Kern. */
  async meetingsTermine() {
    return this.meetings ? this.meetings.termine.holen() : leereListe('kein-zugang');
  }

  /**
   * Rowboat meldet, wo die Seite `seite` der Mitschrift oder des Termins `kennung` liegen soll (AnsichtBereich.lageZu).
   * Ein Termin, der nicht in der zuletzt geholten Liste stand, oeffnet nichts (false).
   */
  meetingsLage(seite, kennung, lage, flaeche) {
    if (!this.meetings) return false;
    const finden = () => (seite === TERMIN ? this.meetings.termine.ziel(kennung) : blattZiel(seite, kennung));
    return this._meetingsBereich.lageZu(`${seite} ${kennung}`, finden, lage, flaeche);
  }

  /** Knoepfe im Hinweis des Blatts der Meetings (AnsichtBereich.aktion). */
  async meetingsAktion(aktion) {
    return this._meetingsBereich ? this._meetingsBereich.aktion(aktion) : false;
  }

  meetingsNeuPruefen(wie) {
    if (this.meetings) this._mitListeNeuPruefen(this._meetingsBereich, this.meetings.termine, wie);
  }

  /** Rowboats Seite (nicht die Statuskarte) ist fertig geladen und verbunden. */
  _ansichtGeladen() {
    return Boolean(this.rowboatView && this._pageLoaded && this._detachIpc && this.client.connected);
  }

  /**
   * Geladen, und Rowboats App hoert auf Ereignisse. did-finish-load reicht dafuer nicht: Die Seite wartet erst auf
   * eine Antwort des Hauptprozesses und haengt die App danach ein; ein Ereignis davor geht ohne Fehler verloren.
   */
  _oberflaecheBereit() {
    return this._oberflaeche === 'hoert' && this._ansichtGeladen();
  }

  /** app:consumePendingDeepLink aus dieser Ansicht. Solange eine neue Seite unterwegs ist, war es noch die alte. */
  _appEingehaengt(view) {
    if (this.rowboatView !== view || this._oberflaeche === null) return;
    this._oberflaeche = 'hoert';
    this._wissenWeiter();
  }

  _wissenWeiter() {
    if (this._wissenLauf && this._oberflaecheBereit()) this._wissenLauf.weiter();
  }

  /**
   * Gemeinsam fuer _notizOeffnen und wissenOeffnen (Pfad schon geprueft): genau eine Datei, keine Verknuepfung, dann
   * Rowboats Ereignis „Notiz oeffnen“ – nur in dieselbe Ansicht und nur, wenn darf() es nach der Antwort noch erlaubt.
   * Gibt 'offen', 'fehlt' oder 'ueberholt' zurueck; Fehler der Verbindung gehen an den Aufrufer.
   */
  async _dateiOeffnen(pfad, darf) {
    const view = this.rowboatView;
    const stat = await this.client.invoke('workspace:stat', { path: pfad });
    if (!stat || stat.kind !== 'file' || stat.isSymlink === true) return 'fehlt';
    if (this.rowboatView !== view || !darf()) return 'ueberholt';
    const skript = `window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(pfad)} } }))`;
    await view.webContents.executeJavaScript(skript);
    return 'offen';
  }

  /**
   * HTML-Datei aus dem Wissen oeffnen (Karte im Ideen-Bereich, ergebnis-oeffnen.js). Der Reiter kommt erst nach dem
   * Flug und laedt vielleicht noch. Nach WISSEN_FRIST_MS steht die Antwort fest, auch wenn Rowboat auf die Frage nach
   * der Datei nie antwortet; danach oeffnet sich nichts mehr. Ein neuer Aufruf loest den vorigen ab.
   * true = offen, false = diese Datei gibt es dort nicht. Alles andere (Rowboat nicht da, Frist, Ansicht neu gebaut,
   * abgeloest) wirft, damit niemand liest, die Datei fehle. Das Log nennt keinen Pfad.
   */
  async wissenOeffnen(pfad) {
    if (wissenPfadPruefen(pfad) === null) return false;
    if (this._wissenLauf) this._wissenLauf.abbrechen('Von einem neuen Aufruf abgeloest');
    const lauf = { vorbei: false };
    const bereit = new Promise((resolve) => { lauf.weiter = resolve; });
    const abbruch = new Promise((_resolve, reject) => {
      lauf.abbrechen = (grund) => { lauf.vorbei = true; reject(new Error(grund)); };
    });
    const uhr = setTimeout(() => lauf.abbrechen('Rowboat hat nicht rechtzeitig geantwortet'), WISSEN_FRIST_MS);
    this._wissenLauf = lauf;
    try {
      const offen = await Promise.race([abbruch, this._wissenFragen(pfad, lauf, bereit)]);
      _rbLog(offen ? 'Ergebnis geoeffnet' : 'Ergebnis fehlt – nicht geoeffnet');
      return offen;
    } catch (err) {
      if (lauf.vorbei) _rbLog(`Ergebnis nicht geoeffnet – ${err.message}`);
      throw err;
    } finally {
      clearTimeout(uhr);
      if (this._wissenLauf === lauf) this._wissenLauf = null;
    }
  }

  async _wissenFragen(pfad, lauf, bereit) {
    if (!this._oberflaecheBereit()) await bereit;
    let ergebnis;
    try {
      ergebnis = await this._dateiOeffnen(pfad, () => !lauf.vorbei && this._oberflaecheBereit());
    } catch (err) {
      // Eine fehlende Datei kommt als Fehler von workspace:stat, ENOENT steht im Code oder nur im Text.
      if (err && (err.code === 'ENOENT' || /\bENOENT\b/.test(String(err.message)))) return false;
      throw err;
    }
    if (ergebnis === 'ueberholt') throw new Error('Rowboat-Ansicht inzwischen neu');
    return ergebnis === 'offen';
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
    this._konzeptMerken();
    this._konzeptSchliessen();
    // Ebenso die Blaetter aus Sales, nach ihrer eigenen Regel.
    for (const bereich of this._bereiche) bereich.verlassen();
    if (!this.rowboatView) this._createView();
    else if (this.overlayResult && !this.overlayResult.ok) this._onConnectedOrCard();
    this.mainWindow.setBrowserView(this.rowboatView);
    this.updateBounds();
    this.isVisible = true;
    this._hinweiseMelden();
    _rbLog('Rowboat shown');
    const wieder = this._konzeptWieder;
    this._konzeptWieder = null;
    // Eine alte Seite meldet nie „weg“: dort koennte laengst etwas anderes vorn sein.
    if (wieder && wieder.meldet && this.client.connected) {
      this.konzeptZeigen(wieder.pfad, wieder.flaeche, wieder.verdeckt).catch((err) => _rbLog(`Konzept nicht wieder gezeichnet – ${err.message}`));
    }
    // Ein Fehler gilt nicht mehr, vielleicht hat sich die Person inzwischen in Sales angemeldet.
    for (const bereich of this._bereiche) bereich.erneut();
  }

  /** show() nach einer Statuskarte: verbunden → Rowboat laden, sonst Karte mit aktuellem Grund. */
  _onConnectedOrCard() {
    if (this.client.connected) this._onConnected();
    else this._load();
  }

  hide() {
    if (!this.mainWindow || !this.rowboatView) return;
    this._konzeptMerken();
    this._konzeptSchliessen();
    for (const bereich of this._bereiche) bereich.verlassen();
    this.mainWindow.setBrowserView(null);
    this.isVisible = false;
    _rbLog('Rowboat hidden');
  }

  toggle() {
    if (this.isVisible) this.hide();
    else this.show();
  }

  _reiterFlaeche() {
    const bounds = this.mainWindow.getContentBounds();
    return { x: 0, y: this.topOffset, width: bounds.width, height: bounds.height - this.topOffset };
  }

  updateBounds() {
    if (!this.mainWindow || !this.rowboatView) return;
    this.rowboatView.setBounds(this._reiterFlaeche());
    this._konzeptLegen();
    for (const bereich of this._bereiche) bereich.legen();
  }

  getIsVisible() {
    return this.isVisible;
  }

  reload() {
    if (this.rowboatView) this._load();
  }

  destroy() {
    this._pendingUrl = null;
    if (this._wissenLauf) this._wissenLauf.abbrechen('Rowboat-Reiter geschlossen');
    this._disposeView();
    if (this.konzept) this.konzept.destroy().catch(() => {});
    this.isVisible = false;
  }
}

// Herkunft der Oberflaeche, in beiden Modi gleich (rowboat-modus.js, Rueckweg-Test)
RowboatManager.APP_URL = APP_URL;
RowboatManager.NEU_VERBINDEN_URL = NEU_VERBINDEN_URL;

module.exports = RowboatManager;
