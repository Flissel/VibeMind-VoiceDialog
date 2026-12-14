/**
 * Beweis fuer die Anmeldung beim Start (anmeldung-start.js) in der echten App.
 *
 * Startet das echte main.js im abgeschirmten Start (VIBEMIND_E2E_ISOLATED_STARTUP: kein Python, kein
 * Docker, keine Dienste) mit eigenem Profil und eigenem Temp-Ordner, gegen den Zugangsdienst mit
 * nachgestellten Daten (vibemind-os: spaces/zugang/tests/vorschau.py, nur 127.0.0.1). Eine laufende
 * VibeMind-App wird nicht beruehrt: anderes Profil, kein Debug-Port, keine .env.
 *
 * Dazu der Probedienst (vibemind-os: spaces/zugang/tests/probedienst.py, Stufe melden, Bereich marketing, Titel
 * "Marketing Probedienst") als Marketing-Dienst der App: MARKETING_UI_URL zeigt auf ihn, MARKETING_UI_KEY ist sein
 * alter Schluessel (zufaellig je Lauf, nur in einer Datei des Lauf-Ordners). Je Anfrage schreibt er
 * "probe <status> <ueber>". Damit der Reiter sich oeffnen kann, laesst der abgeschirmte Start nur den Block
 * "External spaces" zu (VIBEMIND_E2E_ISOLATED_BLOCKS); die eigenen Spaces kommen aus dem Lauf-Ordner
 * (CUSTOM_SPACES_DATEI), nie aus der Datei des Nutzers.
 *
 * Dazu ein nachgestellter LearnHouse (hier im Lauf, nur 127.0.0.1) als Lernen-Dienst der App: LEARNING_UI_URL zeigt
 * auf seine Web-Oberflaeche (/web/, Titel "Lernen Beweis"), LEARNING_EINSTIEG_URL auf seinen Einstieg
 * (/api/v1/auth/vibemind/einstieg). Der Einstieg laesst die Anmeldung von der Auskunft der Vorschau bestaetigen (wie
 * der echte), setzt das Cookie lh_probe=1 und leitet mit 302 auf /web/ weiter. Er druckt nichts; der Lauf druckt nur
 * Zaehler. Damit ada den Bereich learning hat, startet die Vorschau mit einem Befehl mehr ("org-bereiche", nur in
 * diesem Lauf, vibemind-os bleibt unveraendert); er erweitert die Bereiche von acme erst vor Punkt 10, nach allen
 * Starts als ben.
 *
 * Prueft und druckt je Punkt eine Zeile (ok / FEHLER); Punkte 10 bis 12 laufen zwischen 7 und 8, solange die Vorschau lebt:
 *   0 Schalter aus (die Vorgabe): Hauptfenster sofort, kein Anmeldefenster, kein Konto-Knopf, kein Marken-Knopf,
 *     nichts gespeichert; der Marketing-Reiter oeffnet sich mit dem Schluessel (probe 200 alt), nie mit einer Anmeldung;
 *     kein Reiter Verwaltung
 *   1 Start ohne Anmeldung: genau ein Fenster, das Anmeldefenster
 *   2 falsches Passwort: Meldung, weiter nur das Anmeldefenster, Passwortfeld leer
 *   3 richtiges Passwort: Hauptfenster da, Anmeldefenster zu, sichtbar nur die erlaubten Reiter; ben ist nur
 *     Mitglied, also kein Reiter Verwaltung
 *   4 beenden und neu starten: kein Anmeldefenster
 *   5 gespeicherter Rechnerstart eine Stunde verstellt: Anmeldefenster mit der Neustart-Meldung
 *   6 ein Bereich wird entzogen: der Reiter verschwindet, die App laeuft weiter
 *   7 gesperrt: die App startet neu ins Anmeldefenster; entsperrt geht es mit "Erneut versuchen" weiter
 *   8 Zugangsdienst weg: die App startet mit den letzten Bereichen
 *   9 das Passwort steht in keiner Ausgabe und in keiner Datei des Profils, die Anmeldung nicht im Klartext;
 *     die Ausgabe des Probedienstes hat nur Zeilen "probe <status> <ueber>" (stdout) und die gebuendelte Zeile
 *     des Einlasses "zugang-einlass ..." (stderr), ohne Wert und ohne Adresse
 *  10 angemeldet als ada: der Marketing-Reiter zeigt den Probedienst (Titel "Marketing Probedienst"; die
 *     Titelpruefung der App vor dem Laden besteht also), der ueber die Anmeldung einliess (zugang),
 *     nicht ueber den Schluessel (alt)
 *  11 ada ist Admin von acme: der Reiter Verwaltung ist sichtbar und zeigt die Verwaltung der Vorschau, eingetreten
 *     ueber die App ("Angemeldet über die App", ohne Formular und ohne Abmelden), mit den Mitgliedern; die Seite
 *     liegt am Ursprung des Dienstes (VIBEMIND_ZUGANG_URL traegt hier einen Pfad, der wegfaellt) mit ?app=1&org=acme
 *     (die aktive Marke ist vorgewaehlt)
 *  12 Lernen oeffnet sich ueber den Einstieg: die Ansicht zeigt "Lernen Beweis"; der Einstieg wurde im ganzen Lauf
 *     genau einmal gerufen, mit dem Ausweis der Anmeldung (die Pruefung vor dem Laden fragt /web/, nie den Einstieg);
 *     /web/ sah nie einen Authorization-Kopf; das Cookie lh_probe liegt in der Partition persist:space-learning
 *  13 Marken (Welle 0), als vorschau@example.invalid (Admin der uebergeordneten plattform und von vibemind, markeb
 *     ueber plattform), eigenes Profil; laeuft vor 8, solange die Vorschau lebt:
 *     a der Knopf der Titelleiste zeigt "VibeMind" (im Anmeldefenster aus "Marke B" und "VibeMind" gewaehlt);
 *       danach wird der Reiter Verwaltung geoeffnet (vibemind vorgewaehlt)
 *     b Wechsel auf markeb ueber das Marken-Menue: der Knopf zeigt "Marke B", ohne Neustart (gleiche Prozess-ID)
 *     v der offene Reiter Verwaltung folgt dem Wechsel: seine Adresse endet auf ?app=1&org=markeb, die Seite hat
 *       markeb vorgewaehlt
 *     c die Reiter folgen den Bereichen von markeb (ideas, sales, Verwaltung; Marketing weg); ueber der offenen
 *       Verwaltung (sie folgt der Marke) traegt #titlebar-space keinen Hinweis; nach dem Wechsel auf ideas traegt
 *       es den Hinweis "Daten hier gelten noch für alle Marken"
 *     d "+ Neue Marke…" oeffnet das Anmeldefenster in der Stufe neue-marke: der Kurzname folgt dem Namen,
 *       "marke-b" sperrt "Anlegen"; angelegt wird markec, das Fenster schliesst, die App ist auf "Marke C",
 *       gleiche Prozess-ID, Marketing ist wieder da (breiter als markeb)
 *     Das native Menue laesst sich nicht per Skript klicken: der Beweis haelt die Vorlage fest, die der Klick auf den
 *     Knopf bauen liess, und ruft die click-Funktion der Zeile, dieselbe, die die native Zeile ruft.
 *  14 Custom Spaces je Marke (Welle 1a), wieder als vorschau@example.invalid, eigenes Profil und eine eigene
 *     custom-spaces.json im Lauf-Ordner (CUSTOM_SPACES_DATEI): custom-probea (org vibemind, Port 6201) und custom-probeb
 *     (org markeb, Port 6202); dort laeuft nichts, der Reiter zeigt die Statuskarte. Die Vorschau traegt beide in die
 *     Bereiche ihrer Marke ein (org-bereiche, nur in diesem Lauf). Laeuft nach 13 und vor 8, solange die Vorschau lebt:
 *     a auf vibemind ist von beiden nur custom-probea als Reiter da; er wird geoeffnet (seine Ansicht liegt am Fenster)
 *     b Wechsel auf markeb: die offene Ansicht von custom-probea schliesst, sein Reiter und sein Bild in der Szene sind
 *       weg, nur custom-probeb ist als Reiter da; gleiche Prozess-ID
 *
 * Braucht:
 *   ZUGANG_VORSCHAU_ORDNER   Checkout von vibemind-os (Wurzel, darin spaces/zugang)
 *   ZUGANG_VORSCHAU_PYTHON   Python mit den Paketen aus spaces/zugang/requirements.txt
 *   ELECTRON_BIN             (wenn hier kein node_modules liegt) das Electron-Programm
 *   BEWEIS_PAKETE            (wenn hier kein node_modules liegt) ein node_modules mit den Paketen der App
 *   BEWEIS_BILDER            (optional) Ordner fuer die Bildschirmfotos
 *
 * Exit 0 bei Erfolg, 1 bei einem FEHLER, 2 Zeitlimit, 3 falsche Laufumgebung.
 * Start: `npm run test:anmeldung-beweis` oder `node tests-electron/anmeldung-beweis.js`.
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const LAUFPRUEFUNG = require(path.join(APP, 'rowboat-direkt-laufpruefung'));

if (process.versions.electron) imElectron();
else lauf().then((code) => process.exit(code), (err) => {
  console.error('ABBRUCH:', err && err.message);
  process.exit(err && err.zeitlimit ? 2 : 1);
});

// ── Im Electron: das echte main.js, dazu eine Steuerung nur fuer diesen Beweis ──────────────────

function imElectron() {
  const pruefung = LAUFPRUEFUNG.pruefeElectronImKind({ appOrdner: APP, versions: process.versions });
  const { BEWEIS_USERDATA: userData, BEWEIS_PORT: port, BEWEIS_SCHLUESSEL: schluessel, BEWEIS_LOG: log } = process.env;
  if (!pruefung.ok || !userData || !port || !schluessel || !log) {
    LAUFPRUEFUNG.schreibeAbbruch(pruefung.ok ? 'nur ueber den Lauf starten (node tests-electron/anmeldung-beweis.js)' : pruefung.meldung);
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
  const { app, BrowserWindow, Menu, safeStorage, session, webContents } = require('electron');
  app.setPath('userData', userData); // vor allem anderen: das echte Profil bleibt unberuehrt
  app.setAppPath(APP);               // main.js laedt seine Seiten relativ zum App-Ordner
  process.chdir(APP);

  // Alles, was der Hauptprozess schreibt, auch in die Datei: ein neu gestarteter Prozess hat keine Pipe zum Lauf.
  for (const strom of [process.stdout, process.stderr]) {
    const alt = strom.write.bind(strom);
    strom.write = (stueck, ...rest) => {
      try { fs.appendFileSync(log, stueck); } catch { /* der Lauf merkt eine fehlende Datei */ }
      return alt(stueck, ...rest);
    };
  }
  if (process.env.BEWEIS_PAKETE) {
    // Electrons Hauptprozess wertet NODE_PATH beim Start nicht aus; hier wird es nachgetragen.
    process.env.NODE_PATH = process.env.BEWEIS_PAKETE;
    require('node:module').Module._initPaths();
  }

  // Punkt 13: die Vorlage des zuletzt gebauten Menues (Marken-Menue), ohne es nativ aufzuklappen
  let letzteVorlage = null;
  const menueBauen = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (vorlage) => {
    const menue = menueBauen(vorlage);
    letzteVorlage = vorlage;
    menue.popup = () => {};
    return menue;
  };

  const gesehen = [];
  const art = (url) => {
    if (/\/renderer\/anmeldung\.html$/.test(url)) return 'anmeldung';
    return /\/renderer\/index\.html$/.test(url) ? 'haupt' : 'sonst';
  };
  const artVon = (win) => art(win.webContents.getURL());
  app.on('browser-window-created', (_e, win) => {
    win.webContents.on('devtools-opened', () => win.webContents.closeDevTools());
    // every page a window of this start has shown, noted before any of its scripts ran
    win.webContents.on('did-navigate', (_event, url) => gesehen.push(art(url)));
  });
  const fenster = (art) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && artVon(w) === art);
  const inhaltMitTitel = (titel) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getTitle() === titel);

  const wege = {
    '/stand': async () => ({
      pid: process.pid,
      gesehen,
      fenster: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => ({ art: artVon(w), sichtbar: w.isVisible() })),
      // jeder Web-Inhalt (auch die Ansicht eines Reiters): Adresse und Titel; der Lauf druckt nie eine Adresse
      inhalte: webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map((w) => ({ adresse: w.getURL(), titel: w.getTitle() })),
    }),
    '/js': async ({ art, code }) => {
      const win = fenster(art);
      if (!win) return { fehlt: true };
      return { wert: await win.webContents.executeJavaScript(code, true) };
    },
    // im Web-Inhalt mit diesem Titel (die Ansicht eines Reiters ist kein eigenes Fenster)
    '/inhalt-js': async ({ titel, code }) => {
      const inhalt = inhaltMitTitel(titel);
      if (!inhalt) return { fehlt: true };
      return { wert: await inhalt.executeJavaScript(code, true) };
    },
    '/bild': async ({ art, titel, datei }) => {
      const quelle = titel ? inhaltMitTitel(titel) : (fenster(art) || {}).webContents;
      if (!quelle) return { fehlt: true };
      // eine Ansicht, die gerade nicht malt, liefert kein Bild: nach 10 s aufgeben statt den Lauf zu halten
      const fangen = (opts) => Promise.race([quelle.capturePage(undefined, opts), new Promise((resolve) => setTimeout(() => resolve(null), 10_000))]);
      let bild = null;
      const versuche = [];
      for (const opts of [undefined, { stayHidden: true }, undefined, { stayHidden: true }]) {
        try {
          bild = await fangen(opts);
          versuche.push(bild ? 'ok' : 'zeit');
          if (bild && !bild.isEmpty()) break;
        } catch (err) {
          versuche.push(String(err && err.message).slice(0, 40));
          bild = null;
        }
        if (titel) { try { quelle.invalidate(); } catch { /* egal */ } }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      if (!bild && titel) {
        const haupt = fenster('haupt');
        const ansicht = haupt ? haupt.getBrowserViews().find((v) => v.webContents === quelle) : null;
        return { fehler: `${versuche.join('|')}; Fenster sichtbar=${haupt && haupt.isVisible()} min=${haupt && haupt.isMinimized()} fokus=${haupt && haupt.isFocused()}; `
          + `Ansicht ${ansicht ? JSON.stringify(ansicht.getBounds()) : 'nicht am Fenster'}` };
      }
      if (!bild) return { zeitlimit: true };
      if (bild.isEmpty()) return { leer: true };
      fs.writeFileSync(datei, bild.toPNG());
      return { breite: bild.getSize().width };
    },
    // Hilfsschalter nur im Beweis: den gespeicherten Rechnerstart verstellen (die Datei ist verschluesselt)
    '/rechnerstart': async ({ sekunden }) => {
      const datei = path.join(userData, 'zugang', 'anmeldung.bin');
      const anmeldung = JSON.parse(safeStorage.decryptString(fs.readFileSync(datei)));
      anmeldung.rechnerstart += sekunden;
      fs.writeFileSync(datei, safeStorage.encryptString(JSON.stringify(anmeldung)));
      return { ok: true };
    },
    // die Cookies einer Partition fuer eine Adresse (Name und Wert); der Lauf druckt nur Namen
    '/kekse': async ({ partition, url }) => ({
      liste: (await session.fromPartition(partition).cookies.get({ url })).map((k) => ({ name: k.name, wert: k.value })),
    }),
    // Punkt 13: die Zeilen des zuletzt gebauten Menues, und der Klick auf eine Zeile
    '/menue': async () => ({
      zeilen: letzteVorlage ? letzteVorlage.map((z) => ({ label: z.label || '', type: z.type || '', checked: z.checked === true, enabled: z.enabled !== false })) : null,
    }),
    // vor dem Klick auf den Knopf: ein anderes Menue (etwa das der Taskleiste) zaehlt nicht
    '/menue-vergessen': async () => {
      letzteVorlage = null;
      return { ok: true };
    },
    // Punkt 14: wie viele Ansichten am Hauptfenster liegen (die Ansicht eines Reiters); keine Adresse
    '/ansichten': async () => {
      const haupt = fenster('haupt');
      return { anzahl: haupt ? haupt.getBrowserViews().length : -1 };
    },
    '/menue-klick': async ({ label }) => {
      const zeile = (letzteVorlage || []).find((z) => z.label === label && typeof z.click === 'function');
      if (!zeile) return { ok: false };
      letzteVorlage = null; // ein Menue wird einmal benutzt
      zeile.click();
      return { ok: true };
    },
    '/ende': async () => {
      setImmediate(() => app.quit());
      return { ok: true };
    },
  };
  const server = http.createServer((req, res) => {
    const weg = wege[req.url];
    if (!weg || req.headers['x-beweis'] !== schluessel) {
      res.writeHead(404).end();
      return;
    }
    let text = '';
    req.on('data', (stueck) => { text += stueck; });
    req.on('end', () => {
      Promise.resolve().then(() => weg(text ? JSON.parse(text) : {})).then(
        (antwort) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(antwort)),
        (err) => res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ fehler: String(err && err.message) })),
      );
    });
  });
  // nach einem Neustart der App haelt der alte Prozess den Port noch kurz
  let versuche = 0;
  server.on('error', () => { if (++versuche < 100) setTimeout(() => server.listen(Number(port), '127.0.0.1'), 200); });
  server.listen(Number(port), '127.0.0.1');
  app.on('will-quit', () => server.close());

  require(path.join(APP, 'main.js'));
}

// ── Der Lauf (Node) ─────────────────────────────────────────────────────────────────────────────

async function lauf() {
  const { spawn } = require('node:child_process');
  const crypto = require('node:crypto');
  const net = require('node:net');

  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: APP, env: process.env });
  const zugangOrdner = process.env.ZUGANG_VORSCHAU_ORDNER || '';
  const python = process.env.ZUGANG_VORSCHAU_PYTHON || '';
  if (!wahl.ok || !zugangOrdner || !python || !fs.existsSync(path.join(zugangOrdner, 'spaces', 'zugang', 'tests', 'vorschau.py'))) {
    LAUFPRUEFUNG.schreibeAbbruch(!wahl.ok ? wahl.meldung
      : 'ZUGANG_VORSCHAU_ORDNER (Checkout von vibemind-os mit spaces/zugang/tests/vorschau.py) und ZUGANG_VORSCHAU_PYTHON setzen');
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }

  // Erfundene Werte der Vorschau (tests/hilfen.py); das Passwort darf nirgends auftauchen (Punkt 9).
  const ADA = 'ada@example.invalid'; // nur in acme, mit dem Bereich marketing
  const BEN = 'ben@example.invalid';
  const DAN = 'dan@example.invalid';
  const VORSCHAU = 'vorschau@example.invalid'; // plattform (Admin), vibemind (Admin), markeb ueber plattform
  const PASSWORT = 'ein-langes-passwort';
  const FALSCH = 'falsch-falsch-falsch-7731';
  const ERNEUERN = 'erneuern-'; // so beginnt der Erneuerungswert der Vorschau
  const ZEITLIMIT_MS = 10 * 60_000;

  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-anmeldung-beweis-'));
  const userData = path.join(ordner, 'profil');
  const temp = path.join(ordner, 'temp');
  const log = path.join(ordner, 'hauptprozess.log');
  const bilder = process.env.BEWEIS_BILDER || path.join(os.tmpdir(), 'vm-anmeldung-beweis-bilder');
  for (const d of [userData, temp, bilder]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(log, '');
  const leereEnv = path.join(ordner, 'leer.env');
  fs.writeFileSync(leereEnv, '');

  const freierPort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const zugangPort = await freierPort();
  const steuerPort = await freierPort();
  const probePort = await freierPort();
  const lernenPort = await freierPort();
  const schluessel = crypto.randomBytes(24).toString('hex');
  // Der alte Schluessel des Probedienstes: nur in dieser Datei und in der Umgebung der App, nie gedruckt
  const altSchluessel = crypto.randomBytes(24).toString('hex');
  const altDatei = path.join(ordner, 'alt-schluessel');
  fs.writeFileSync(altDatei, altSchluessel);
  const profilAda = path.join(ordner, 'profil-ada');
  const profilVorschau = path.join(ordner, 'profil-vorschau');
  const profilCustom = path.join(ordner, 'profil-custom');
  const schlaf = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const beginn = Date.now();
  let fehler = 0;
  let abbruch = null;
  const pids = new Set();

  function punkt(nr, text, ok, mehr = '') {
    if (!ok) fehler += 1;
    console.log(`${ok ? 'ok    ' : 'FEHLER'} ${nr} ${text}${mehr ? ' – ' + mehr : ''}`);
  }

  async function steuerung(weg, daten) {
    try {
      const antwort = await fetch(`http://127.0.0.1:${steuerPort}${weg}`, {
        method: 'POST', headers: { 'x-beweis': schluessel, 'content-type': 'application/json' },
        body: JSON.stringify(daten || {}), signal: AbortSignal.timeout(20_000),
      });
      return antwort.ok ? await antwort.json() : null;
    } catch {
      return null;
    }
  }
  async function stand() {
    const s = await steuerung('/stand');
    if (s) pids.add(s.pid);
    return s;
  }
  const arten = (s) => (s ? s.fenster.map((f) => f.art).sort() : []);
  async function js(art, code) {
    const antwort = await steuerung('/js', { art, code });
    return antwort && !antwort.fehlt ? antwort.wert : undefined;
  }
  async function warteAuf(was, pruefen, ms = 40_000) {
    const ende = Date.now() + ms;
    for (;;) {
      const wert = await pruefen();
      if (wert) return wert;
      if (Date.now() > ende || Date.now() - beginn > ZEITLIMIT_MS) {
        throw Object.assign(new Error('Zeitlimit: ' + was), { zeitlimit: true });
      }
      await schlaf(300);
    }
  }
  const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  // Nur was die App zum Starten braucht: nichts aus der Umgebung des Laufs erreicht sie sonst.
  const umgebung = {};
  for (const name of ['SystemRoot', 'windir', 'ComSpec', 'PATH', 'Path', 'PATHEXT', 'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME',
    'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
    'DISPLAY', 'XAUTHORITY', 'LANG']) {
    if (process.env[name] !== undefined) umgebung[name] = process.env[name];
  }
  Object.assign(umgebung, {
    TEMP: temp, TMP: temp, TMPDIR: temp,
    VIBEMIND_E2E_ISOLATED_STARTUP: 'true',
    // nur dieser Block, damit sich der Marketing-Reiter oeffnen kann (startup-policy.js)
    VIBEMIND_E2E_ISOLATED_BLOCKS: 'External spaces',
    // die eigenen Spaces aus dem Lauf-Ordner (es gibt sie nicht), nie die Datei des Nutzers
    CUSTOM_SPACES_DATEI: path.join(ordner, 'custom-spaces.json'),
    VIBEMIND_ENV_FILE: leereEnv,
    VIBEMIND_ANMELDUNG: 'an',
    // mit einem Pfad, den der Dienst nicht hat: es zaehlt nur der Ursprung (Anmeldung wie Reiter Verwaltung, Punkt 11)
    VIBEMIND_ZUGANG_URL: `http://127.0.0.1:${zugangPort}/zugang/`,
    MARKETING_UI_URL: `http://127.0.0.1:${probePort}/`,
    MARKETING_UI_KEY: altSchluessel,
    // der nachgestellte LearnHouse (Punkt 12): die Web-Oberflaeche und sein Einstieg
    LEARNING_UI_URL: `http://127.0.0.1:${lernenPort}/web/`,
    LEARNING_EINSTIEG_URL: `http://127.0.0.1:${lernenPort}/api/v1/auth/vibemind/einstieg`,
    // die Schluesseldatei der Lern-Huelle aus dem Lauf-Ordner (es gibt sie nicht), nie die des Nutzers
    LEARNING_HUELLE_ENV: path.join(ordner, 'huelle.env'),
    BEWEIS_USERDATA: userData, BEWEIS_PORT: String(steuerPort), BEWEIS_SCHLUESSEL: schluessel, BEWEIS_LOG: log,
    ...(process.env.BEWEIS_PAKETE ? { BEWEIS_PAKETE: process.env.BEWEIS_PAKETE } : {}),
  });

  function appStarten(mehr = {}) {
    // ohne Pipe: ein von der App neu gestarteter Prozess wuerde sie erben und den Lauf offen halten
    spawn(wahl.programm, [__filename], { cwd: APP, env: { ...umgebung, ...mehr }, stdio: 'ignore', windowsHide: false }).unref();
  }
  async function appBeenden() {
    const s = await stand();
    if (!s) return;
    await steuerung('/ende');
    const ende = Date.now() + 20_000;
    while (lebt(s.pid) && Date.now() < ende) await schlaf(200);
    if (lebt(s.pid)) { try { process.kill(s.pid); } catch { /* schon weg */ } }
    await warteAuf('Steuerung frei', async () => !(await stand()), 10_000);
  }

  // Der Zugangsdienst mit nachgestellten Daten. Ein Befehl mehr nur in diesem Lauf: "org-bereiche <organisation>
  // <bereich,bereich>" setzt die Bereiche der Organisation (die Vorschau kennt nur die Ebene des Mitglieds, die
  // einschraenkt, nie erweitert). Punkt 12 braucht learning fuer ada; vibemind-os bleibt unveraendert.
  const VORSCHAU_MIT_ORG_BEREICHEN = [
    'import sys',
    'from spaces.zugang.regeln import bereich_gueltig',
    'from spaces.zugang.tests import vorschau',
    '_befehl = vorschau.befehl',
    'def befehl(welt, zeile):',
    '    teile = zeile.split()',
    '    if teile[:1] != ["org-bereiche"]:',
    '        return _befehl(welt, zeile)',
    '    org = welt.speicher.organisation(teile[1]) if len(teile) == 3 else None',
    '    bereiche = [b for b in teile[2].split(",") if b] if org is not None else []',
    '    if org is None or not bereiche or not all(bereich_gueltig(b) for b in bereiche):',
    '        return "fehler org-bereiche <organisation> <bereich,bereich>"',
    '    alt = welt.speicher.regel(org.id, "organization", org.id)',
    '    welt.speicher.regel_setzen(org.id, "organization", org.id, alt.gesperrt, bereiche, alt.meldung)',
    '    return "ok org-bereiche " + ",".join(sorted(bereiche))',
    'vorschau.befehl = befehl',
    'vorschau.main(sys.argv[1:])',
  ].join('\n');
  const vorschau = spawn(python, ['-c', VORSCHAU_MIT_ORG_BEREICHEN, '--port', String(zugangPort), '--ende-bei-eof'],
    { cwd: zugangOrdner, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const zeilen = [];
  let rest = '';
  vorschau.stdout.on('data', (stueck) => {
    rest += stueck;
    const teile = rest.split(/\r?\n/);
    rest = teile.pop();
    zeilen.push(...teile);
  });
  let vorschauFehler = '';
  vorschau.stderr.on('data', (stueck) => { vorschauFehler += stueck; });
  async function befehl(zeile) {
    const vorher = zeilen.length;
    vorschau.stdin.write(zeile + '\n');
    const antwort = await warteAuf('Antwort der Vorschau', async () => zeilen[vorher], 10_000);
    if (!antwort.startsWith('ok ')) throw new Error('Vorschau: ' + antwort);
  }
  async function vorschauBeenden() {
    if (vorschau.exitCode !== null) return;
    vorschau.stdin.end('ende\n');
    const ende = Date.now() + 10_000;
    while (vorschau.exitCode === null && Date.now() < ende) await schlaf(100);
    if (vorschau.exitCode === null) vorschau.kill();
  }

  // Der Probedienst hinter dem Einlass, als Marketing-Dienst der App; er endet, wenn seine Standardeingabe schliesst.
  // Sein Titel enthaelt "Marketing": die App prueft ihn vor dem Laden (expectTitle in external-spaces.js).
  const PROBE_TITEL = 'Marketing Probedienst';
  let probe = null;
  const probeZeilen = [];
  let probeRest = '';
  let probeFehler = '';
  function probeStarten() {
    probe = spawn(python, ['-m', 'spaces.zugang.tests.probedienst', '--port', String(probePort), '--bereich', 'marketing',
      '--alt-schluessel-datei', altDatei, '--ende-bei-eof', '--titel', PROBE_TITEL], {
      cwd: zugangOrdner, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, VIBEMIND_ZUGANG_URL: `http://127.0.0.1:${zugangPort}`, VIBEMIND_ZUGANG_ORGANISATION: 'acme',
        VIBEMIND_ZUGANG_STUFE_PROBE: 'melden' },
    });
    probe.stdout.on('data', (stueck) => {
      probeRest += stueck;
      const teile = probeRest.split(/\r?\n/);
      probeRest = teile.pop();
      probeZeilen.push(...teile);
    });
    probe.stderr.on('data', (stueck) => { probeFehler += stueck; });
  }
  async function probeBeenden() {
    if (!probe || probe.exitCode !== null) return;
    probe.stdin.end();
    const ende = Date.now() + 10_000;
    while (probe.exitCode === null && Date.now() < ende) await schlaf(100);
    if (probe.exitCode === null) probe.kill();
  }
  const probeSeit = (vorher) => probeZeilen.slice(vorher);
  const PROBE_ZEILE = /^probe \d{3} (zugang|alt|-)$/;
  const EINLASS_ZEILE = /^zugang-einlass dienst=probe stufe=melden art=[a-z_]+ ueber=(alt|-) anzahl=\d+$/;
  // fuer die Ausgabe des Laufs: nur Zeilen in der erwarteten Form, alles andere nur gezaehlt
  const probeKurz = (zeilen) => {
    const fremd = zeilen.filter((z) => !PROBE_ZEILE.test(z)).length;
    const gut = zeilen.filter((z) => PROBE_ZEILE.test(z));
    return (gut.length ? gut.join(', ') : 'keine Anfrage') + (fremd ? `, ${fremd} andere Zeilen` : '');
  };
  // Der nachgestellte LearnHouse (Punkt 12). Er zaehlt nur; kein Wert und keine Adresse verlaesst ihn.
  const LERNEN_TITEL = 'Lernen Beweis';
  const EINSTIEG_PFAD = '/api/v1/auth/vibemind/einstieg';
  // einstieg: alle Anfragen an den Einstieg; mitKopf: davon mit "Bearer <nicht leer>"; ausweisGilt: davon von der
  // Auskunft der Vorschau bestaetigt (Mitglied von acme mit learning); weiter: wohin die App zurueck wollte;
  // web / webMitKopf: Anfragen an /web/ und davon mit einem Authorization-Kopf
  const lernen = { einstieg: 0, mitKopf: 0, ausweisGilt: 0, weiter: [], web: 0, webMitKopf: 0 };
  const lernenDienst = http.createServer((req, res) => {
    const adresse = new URL(req.url || '/', 'http://lernen.invalid');
    const kopf = req.headers.authorization;
    const seite = (status, titel) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      .end(`<!doctype html><html><head><title>${titel}</title></head><body><h1>${titel}</h1></body></html>`);
    if (adresse.pathname === EINSTIEG_PFAD) {
      lernen.einstieg += 1;
      lernen.weiter.push(adresse.searchParams.get('weiter'));
      const wert = typeof kopf === 'string' && kopf.startsWith('Bearer ') ? kopf.slice('Bearer '.length).trim() : '';
      if (!wert) { seite(401, 'Kein Ausweis'); return; }
      lernen.mitKopf += 1;
      // wie der echte Einstieg: die Auskunft des Zugangsdienstes bestaetigt den Ausweis
      fetch(`http://127.0.0.1:${zugangPort}/v1/zugang?organization=acme`, {
        headers: { Authorization: `Bearer ${wert}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000),
      }).then(async (antwort) => {
        const a = antwort.ok ? await antwort.json() : null;
        return Boolean(a && a.subject && a.subject.kind === 'member' && a.access && !a.access.blocked
          && Array.isArray(a.access.spaces) && a.access.spaces.includes('learning'));
      }).catch(() => false).then((gilt) => {
        if (!gilt) { seite(403, 'Ausweis abgelehnt'); return; }
        lernen.ausweisGilt += 1;
        res.writeHead(302, { location: '/web/', 'set-cookie': 'lh_probe=1; Path=/; HttpOnly; SameSite=Lax',
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
      });
      return;
    }
    if (adresse.pathname === '/web/') {
      lernen.web += 1;
      if (kopf !== undefined) lernen.webMitKopf += 1;
      seite(200, LERNEN_TITEL);
      return;
    }
    res.writeHead(404).end();
  });

  // Den Marketing-Reiter oeffnen, wie eine Person es tut: auf den Reiter klicken
  const marketingOeffnen = () => js('haupt', `(() => {
    const reiter = document.getElementById('tab-marketing');
    if (reiter) reiter.click();
    return Boolean(reiter);
  })()`);
  // Wartet, bis `pruefen` wahr ist; nach der Frist falsch statt Abbruch, damit der Punkt als FEHLER zaehlt
  const wartenOderNicht = (was, pruefen, ms) => warteAuf(was, pruefen, ms).catch((err) => {
    if (Date.now() - beginn > ZEITLIMIT_MS) throw err;
    return null;
  });

  // Was im Anmeldefenster steht, und was eine Person dort tut
  const LESEN = `(() => {
    const text = (id) => (document.getElementById(id) || {}).textContent || '';
    const feld = document.getElementById('feld-passwort');
    return { titel: text('titel'), meldung: text('meldung'), passwort: feld ? feld.value : '',
      knoepfe: [...document.querySelectorAll('#knoepfe button')].map((b) => b.textContent),
      liste: [...document.querySelectorAll('#liste button')].map((b) => b.textContent) };
  })()`;
  const lesen = () => js('anmeldung', LESEN);
  const anmeldenAls = (mail, passwort) => js('anmeldung', `(() => {
    document.getElementById('feld-mail').value = ${JSON.stringify(mail)};
    document.getElementById('feld-passwort').value = ${JSON.stringify(passwort)};
    document.getElementById('formular').requestSubmit();
    return true;
  })()`);
  const druecke = (label) => js('anmeldung', `(() => {
    const knopf = [...document.querySelectorAll('#knoepfe button, #liste button')].find((b) => b.textContent === ${JSON.stringify(label)});
    if (knopf) knopf.click();
    return Boolean(knopf);
  })()`);
  const REITER = `(() => {
    const alle = [...document.querySelectorAll('.space-tab')];
    const name = (t) => t.id.replace(/^tab-/, '');
    return { alle: alle.map(name), sichtbar: alle.filter((t) => !t.hidden && getComputedStyle(t).display !== 'none').map(name),
      szene: Boolean(window.multiverseApp && window.multiverseApp.scene), konto: !document.getElementById('konto-btn').hidden };
  })()`;
  const reiter = () => js('haupt', REITER);
  const nurErlaubt = (r, erlaubt) => Boolean(r) && r.sichtbar.length > 0 && r.sichtbar.every((id) => erlaubt.includes(id))
    && erlaubt.every((id) => !r.alle.includes(id) || r.sichtbar.includes(id));
  const bild = (art, name) => steuerung('/bild', { art, datei: path.join(bilder, name) });
  // Bild der Ansicht eines Reiters (kein eigenes Fenster); liefert, wie es ging: ja, fehlt, zeitlimit, leer, NEIN
  const bildInhalt = async (titel, name) => {
    let a = null;
    try {
      const antwort = await fetch(`http://127.0.0.1:${steuerPort}/bild`, {
        method: 'POST', headers: { 'x-beweis': schluessel, 'content-type': 'application/json' },
        body: JSON.stringify({ titel, datei: path.join(bilder, name) }), signal: AbortSignal.timeout(20_000),
      });
      a = await antwort.json();
    } catch (err) {
      return 'NEIN (' + (err && err.name) + ')';
    }
    if (a && a.breite > 0 && fs.existsSync(path.join(bilder, name))) return 'ja';
    return a ? 'NEIN (' + (a.fehler || Object.keys(a).join(',')) + ')' : 'NEIN';
  };
  const anmeldefensterDa = () => warteAuf('Anmeldefenster', async () => {
    const s = await stand();
    return s && arten(s).join() === 'anmeldung' && (await lesen()) && s;
  });
  const hauptfensterDa = (erlaubt) => warteAuf('Hauptfenster mit Reitern', async () => {
    const s = await stand();
    if (!s || arten(s).join() !== 'haupt') return null;
    const r = await reiter();
    return r && r.szene && nurErlaubt(r, erlaubt) ? { s, r } : null;
  }, 60_000);

  try {
    await warteAuf('Vorschau des Zugangsdienstes', async () => {
      if (vorschau.exitCode !== null) throw new Error('Vorschau beendet: ' + vorschauFehler.slice(-400));
      try { return (await fetch(`http://127.0.0.1:${zugangPort}/gesund`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
    }, 30_000);
    probeStarten();
    await warteAuf('Probedienst', async () => {
      if (probe.exitCode !== null) throw new Error('Probedienst beendet: ' + probeFehler.slice(-400));
      try { return (await fetch(`http://127.0.0.1:${probePort}/gesund`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
    }, 30_000);
    await new Promise((resolve, reject) => { lernenDienst.once('error', reject); lernenDienst.listen(lernenPort, '127.0.0.1', resolve); });

    // 0 ─ Schalter aus: die App wie vor der Anmeldung
    const vor0 = probeZeilen.length;
    appStarten({ VIBEMIND_ANMELDUNG: 'aus' });
    const ohne = await warteAuf('Hauptfenster ohne Anmeldung', async () => {
      const s = await stand();
      if (!s || arten(s).join() !== 'haupt') return null;
      const r = await reiter();
      return r && r.szene && !r.sichtbar.includes('clawport') ? { s, r } : null;
    }, 60_000);
    const fehlen = ohne.r.alle.filter((id) => !ohne.r.sichtbar.includes(id));
    const reiter0 = await marketingOeffnen();
    const alt0 = await wartenOderNicht('Probedienst: Schluessel', async () => probeSeit(vor0).includes('probe 200 alt'), 30_000);
    await schlaf(1000); // was nach dem Einlass noch kommt, zaehlt mit
    const seit0 = probeSeit(vor0);
    const zugang0 = seit0.filter((z) => / zugang$/.test(z)).length;
    const verwaltung0 = ohne.r.alle.includes('verwaltung');
    // der Marken-Knopf: es gibt ihn in der Seite, aber er bleibt verborgen (gelesen nach dem Laden des Reiters)
    const marke0 = await js('haupt', `(() => {
      const k = document.getElementById('marke-btn');
      return k ? k.hidden && getComputedStyle(k).display === 'none' : null;
    })()`);
    punkt(0, 'Schalter aus: Hauptfenster sofort, kein Anmeldefenster, kein Konto-Knopf, kein Marken-Knopf, nichts gespeichert; Marketing mit dem Schluessel; kein Reiter Verwaltung',
      !ohne.s.gesehen.includes('anmeldung') && !ohne.r.konto && marke0 === true && fehlen.join() === 'clawport'
        && !fs.existsSync(path.join(userData, 'zugang')) && reiter0 === true && Boolean(alt0) && zugang0 === 0 && !verwaltung0,
      `${ohne.r.sichtbar.length} von ${ohne.r.alle.length} Reitern, verborgen nur ${fehlen.join(',')}; `
        + `Marken-Knopf ${marke0 === true ? 'verborgen' : marke0 === null ? 'FEHLT in der Seite' : 'SICHTBAR'}; `
        + `Reiter Verwaltung ${verwaltung0 ? 'DA' : 'keiner'}; Probedienst: ${probeKurz(seit0)}`);
    await appBeenden();

    // 1 ─ Start ohne Anmeldung
    appStarten();
    await anmeldefensterDa();
    let fenster = await lesen();
    punkt(1, 'Start ohne Anmeldung: genau ein Fenster, das Anmeldefenster', fenster.titel === 'Anmelden' && fenster.knoepfe.join() === 'Anmelden', fenster.titel);
    await schlaf(500);
    await bild('anmeldung', '1-anmeldefenster.png');

    // 2 ─ falsches Passwort
    await anmeldenAls(BEN, FALSCH);
    fenster = await warteAuf('Meldung nach falschem Passwort', async () => { const f = await lesen(); return f && f.meldung ? f : null; });
    punkt(2, 'falsches Passwort: Meldung, weiter nur das Anmeldefenster, Passwortfeld leer',
      /stimmt nicht/.test(fenster.meldung) && fenster.passwort === '' && arten(await stand()).join() === 'anmeldung', fenster.meldung);

    // ein Konto in zwei Organisationen: die Wahl (nur fuer das Bild), dann wieder abmelden
    await anmeldenAls(DAN, PASSWORT);
    fenster = await warteAuf('Organisationswahl', async () => { const f = await lesen(); return f && f.liste.length ? f : null; });
    await schlaf(300);
    await bild('anmeldung', '2-organisationswahl.png');
    const wahlGezeigt = fenster.titel === 'Organisation wählen' && fenster.liste.join() === 'Acme,Andere';
    await druecke('Abmelden');
    await warteAuf('wieder die Anmeldung', async () => { const f = await lesen(); return f && f.titel === 'Anmelden'; });

    // 3 ─ richtiges Passwort
    await anmeldenAls(BEN, PASSWORT);
    const alle3 = ['ideas', 'marketing', 'sales'];
    let haupt = await hauptfensterDa(alle3);
    // ben ist nur Mitglied von acme: der Reiter Verwaltung ist nicht einmal verborgen da
    const verwaltung3 = haupt.r.alle.includes('verwaltung');
    punkt(3, 'richtiges Passwort: Hauptfenster da, Anmeldefenster zu, sichtbar nur die erlaubten Reiter; ben (nur Mitglied) ohne Reiter Verwaltung',
      wahlGezeigt && haupt.r.konto && haupt.r.alle.length > haupt.r.sichtbar.length && !verwaltung3,
      `sichtbar ${haupt.r.sichtbar.join(',')} von ${haupt.r.alle.length}; Organisationswahl ${wahlGezeigt ? 'gezeigt' : 'FEHLT'}; `
        + `Konto-Knopf ${haupt.r.konto ? 'da' : 'FEHLT'}; Reiter Verwaltung ${verwaltung3 ? 'DA' : 'keiner'}`);
    await schlaf(1500);
    await bild('haupt', '3-hauptfenster-erlaubte-reiter.png');

    // 4 ─ beenden und neu starten: angemeldet bleiben
    await appBeenden();
    appStarten();
    haupt = await hauptfensterDa(alle3);
    punkt(4, 'beenden und neu starten: kein Anmeldefenster',
      haupt.s.gesehen.includes('haupt') && !haupt.s.gesehen.includes('anmeldung'), 'Fenster dieses Starts: ' + haupt.s.gesehen.join(','));

    // 5 ─ der Rechner wurde neu gestartet (gespeicherter Rechnerstart verstellt)
    const verstellt = await steuerung('/rechnerstart', { sekunden: -3600 });
    await appBeenden();
    appStarten();
    await anmeldefensterDa();
    fenster = await lesen();
    punkt(5, 'Rechnerstart verstellt: Anmeldefenster mit der Neustart-Meldung',
      Boolean(verstellt && verstellt.ok) && fenster.titel === 'Anmelden' && /neu gestartet/.test(fenster.meldung), fenster.meldung);

    // 6 ─ ein Bereich wird entzogen, waehrend die App laeuft
    await anmeldenAls(BEN, PASSWORT);
    haupt = await hauptfensterDa(alle3);
    const pidVorher = haupt.s.pid;
    await befehl(`bereiche acme ${BEN} ideas,sales`);
    const t6 = Date.now();
    const danach = await warteAuf('Reiter Marketing weg', async () => { const r = await reiter(); return r && !r.sichtbar.includes('marketing') ? r : null; }, 80_000);
    const s6 = await stand();
    punkt(6, 'Bereich entzogen: der Reiter verschwindet, die App laeuft weiter',
      nurErlaubt(danach, ['ideas', 'sales']) && s6.pid === pidVorher && Date.now() - t6 <= 70_000,
      `nach ${Math.round((Date.now() - t6) / 1000)} s sichtbar ${danach.sichtbar.join(',')}`);

    // 7 ─ gesperrt: die App startet neu ins Anmeldefenster
    await befehl(`sperren acme ${BEN} Testsperre`);
    const t7 = Date.now();
    const gesperrt = await warteAuf('Neustart ins Anmeldefenster', async () => {
      const s = await stand();
      if (!s || s.pid === pidVorher || arten(s).join() !== 'anmeldung') return null;
      const f = await lesen();
      return f && f.titel ? { s, f } : null;
    }, 90_000);
    const sperreGezeigt = gesperrt.f.titel === 'Zugang gesperrt' && gesperrt.f.meldung === 'Testsperre' && !lebt(pidVorher);
    await befehl(`entsperren acme ${BEN}`);
    await befehl(`bereiche acme ${BEN} -`);
    await druecke('Erneut versuchen');
    haupt = await hauptfensterDa(alle3);
    punkt(7, 'gesperrt: Neustart ins Anmeldefenster; entsperrt geht es mit "Erneut versuchen" weiter',
      sperreGezeigt && haupt.s.pid === gesperrt.s.pid, `nach ${Math.round((Date.now() - t7) / 1000)} s: ${gesperrt.f.titel} / ${gesperrt.f.meldung}`);

    // 10 ─ angemeldet als ada (eigenes Profil): der Marketing-Reiter oeffnet sich mit der Anmeldung.
    //      Laeuft vor 8, weil der Probedienst die Vorschau fragt und Punkt 8 sie beendet.
    await appBeenden();
    // acme bekommt dazu learning (Punkt 12); erst jetzt, nach allen Starts als ben, dessen Bereiche bleiben, wie sie waren
    await befehl('org-bereiche acme ideas,learning,marketing,sales');
    const vor10 = probeZeilen.length;
    appStarten({ BEWEIS_USERDATA: profilAda });
    await anmeldefensterDa();
    await anmeldenAls(ADA, PASSWORT);
    // ada ist Admin von acme: zu den Bereichen der Organisation kommt der Reiter Verwaltung (Punkt 11)
    const haupt10 = await hauptfensterDa([...alle3, 'learning', 'verwaltung']);
    const reiter10 = await marketingOeffnen();
    const offen10 = await wartenOderNicht('Probedienst im Marketing-Reiter', async () => {
      const s = await stand();
      return s && s.inhalte.some((i) => i.titel === PROBE_TITEL) ? s : null;
    }, 30_000);
    await schlaf(1000); // was nach dem Laden noch kommt, zaehlt mit
    const seit10 = probeSeit(vor10);
    const s10 = offen10 || (await stand());
    // ein Inhalt ohne Titel nennt seine Adresse als Titel: die wird nicht gedruckt
    const titel10 = s10 ? s10.inhalte.map((i) => (/:\/\/|^[a-z-]+:|127\.0\.0\.1|localhost/i.test(i.titel) ? '(ohne Titel)' : i.titel)).filter(Boolean) : [];
    punkt(10, 'angemeldet als ada: der Marketing-Reiter zeigt den Probedienst, eingelassen ueber die Anmeldung, nicht ueber den Schluessel',
      reiter10 === true && Boolean(offen10) && seit10.includes('probe 200 zugang') && !seit10.includes('probe 200 alt'),
      `Titel: ${titel10.join(' | ') || 'keiner'}; Probedienst: ${probeKurz(seit10)}`);

    // 11 ─ ada ist Admin von acme: der Reiter Verwaltung zeigt die Verwaltung der Vorschau, eingetreten ueber die App.
    //      Gleiche App wie in Punkt 10; laeuft vor 8, weil die Seite die Vorschau fragt.
    const VERWALTUNG_TITEL = 'Zugang verwalten'; // Titel der Seite; die App prueft ihn vor dem Laden (expectTitle)
    const VERWALTUNG_LESEN = `(() => {
      const $ = (id) => document.getElementById(id);
      const weg = (id) => Boolean($(id)) && $(id).hidden && getComputedStyle($(id)).display === 'none';
      const gewaehlt = document.querySelector('#org-liste .org-eintrag[aria-current="true"]');
      return { pfad: location.pathname, frage: location.search, port: location.port, wer: ($('wer') || {}).textContent || '',
        vorgewaehlt: gewaehlt ? gewaehlt.title : '',
        anmeldenWeg: weg('anmelden'), abmeldenWeg: weg('abmelden'),
        zeilen: document.querySelectorAll('#mitglieder tr').length,
        meldung: $('meldung') && !$('meldung').hidden ? $('meldung').textContent : '' };
    })()`;
    const sichtbar11 = haupt10.r.sichtbar.includes('verwaltung');
    const reiter11 = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-verwaltung');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const seite11 = await wartenOderNicht('Verwaltung im Reiter', async () => {
      const antwort = await steuerung('/inhalt-js', { titel: VERWALTUNG_TITEL, code: VERWALTUNG_LESEN });
      const w = antwort && !antwort.fehlt ? antwort.wert : null;
      return w && w.wer.startsWith('Angemeldet') && w.zeilen > 0 ? w : null;
    }, 30_000);
    const w11 = seite11 || ((await steuerung('/inhalt-js', { titel: VERWALTUNG_TITEL, code: VERWALTUNG_LESEN })) || {}).wert || null;
    let bild11 = 'keins';
    if (w11) { await schlaf(500); bild11 = await bildInhalt(VERWALTUNG_TITEL, '11-verwaltung.png'); }
    // die Verwaltung der Vorschau: ihre Seite am Ursprung (der Pfad /zugang/ aus VIBEMIND_ZUGANG_URL faellt weg),
    // an ihrem Port, mit dem Zeichen app=1 (gedruckt wird nur ja/nein, nie die Adresse)
    const vonVorschau11 = Boolean(w11) && w11.pfad === '/verwaltung' && w11.frage === '?app=1&org=acme' && w11.port === String(zugangPort);
    punkt(11, 'ada ist Admin von acme: Reiter Verwaltung sichtbar, zeigt die Verwaltung der Vorschau, eingetreten ueber die App, mit Mitgliedern',
      sichtbar11 && reiter11 === true && vonVorschau11 && w11.wer.startsWith('Angemeldet über die App')
        && w11.anmeldenWeg && w11.abmeldenWeg && w11.zeilen >= 1,
      w11 ? `Reiter ${sichtbar11 ? 'sichtbar' : 'FEHLT'}; Seite der Vorschau ${vonVorschau11 ? 'ja' : 'NEIN'}; wer: ${w11.wer}; `
        + `Anmelden ${w11.anmeldenWeg ? 'verborgen' : 'SICHTBAR'}, Abmelden ${w11.abmeldenWeg ? 'verborgen' : 'SICHTBAR'}; `
        + `${w11.zeilen} Mitglieder-Zeilen${w11.meldung ? '; Meldung: ' + w11.meldung : ''}; Bild ${bild11}`
        : `Reiter ${sichtbar11 ? 'sichtbar' : 'FEHLT'}; keine Seite mit dem Titel "${VERWALTUNG_TITEL}"`);

    // 12 ─ Lernen oeffnet sich ueber den Einstieg: gleiche App wie in 10 und 11 (ada); laeuft vor 8, weil der
    //      Einstieg den Ausweis bei der Vorschau pruefen laesst
    const sichtbar12 = haupt10.r.sichtbar.includes('learning');
    const reiter12 = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-learning');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const offen12 = await wartenOderNicht('Lernen im Reiter', async () => {
      const s = await stand();
      return s && s.inhalte.some((i) => i.titel === LERNEN_TITEL) ? s : null;
    }, 30_000);
    await schlaf(1000); // was nach dem Laden noch kommt, zaehlt mit
    const kekse12 = await steuerung('/kekse', { partition: 'persist:space-learning', url: `http://127.0.0.1:${lernenPort}/web/` });
    const namen12 = kekse12 && Array.isArray(kekse12.liste) ? kekse12.liste.map((k) => k.name) : [];
    const keks12 = Boolean(kekse12 && Array.isArray(kekse12.liste) && kekse12.liste.some((k) => k.name === 'lh_probe' && k.wert === '1'));
    const bild12 = offen12 ? await bildInhalt(LERNEN_TITEL, '12-lernen.png') : 'keins';
    const weiter12 = lernen.weiter.length === 1 && lernen.weiter[0] === '/web/';
    punkt(12, 'Lernen oeffnet sich ueber den Einstieg: Titel "Lernen Beweis", Einstieg genau einmal mit dem Ausweis und weiter=/web/, /web/ nie mit Kopf, Cookie in persist:space-learning',
      sichtbar12 && reiter12 === true && Boolean(offen12) && lernen.einstieg === 1 && lernen.mitKopf === 1 && lernen.ausweisGilt === 1
        && weiter12 && lernen.web >= 1 && lernen.webMitKopf === 0 && keks12,
      `Reiter ${sichtbar12 ? 'sichtbar' : 'FEHLT'}; Titel ${offen12 ? LERNEN_TITEL : 'FEHLT'}; Einstieg ${lernen.einstieg}x, mit Kopf ${lernen.mitKopf}x, `
        + `Ausweis bestaetigt ${lernen.ausweisGilt}x, weiter /web/ ${weiter12 ? 'ja' : 'NEIN'}; /web/ ${lernen.web}x, mit Kopf ${lernen.webMitKopf}x; `
        + `Cookies der Partition: ${namen12.join(',') || 'keine'}; Bild ${bild12}`);

    // 13 ─ Marken: Umschalter in der Titelleiste, Wechsel ohne Neustart, neue Marke. Eigenes Profil, vor 8 (Vorschau lebt).
    await appBeenden();
    const KNOPF = `(() => {
      const k = document.getElementById('marke-btn');
      const a = document.getElementById('titlebar-space');
      return k ? { text: k.textContent, hidden: k.hidden, disabled: k.disabled, menue: k.dataset.menue || '',
        hinweis: a ? a.dataset.markeHinweis || '' : '' } : null;
    })()`;
    const knopf = () => js('haupt', KNOPF);
    const markeMenue = async () => {
      await steuerung('/menue-vergessen');
      await js('haupt', `(() => { document.getElementById('marke-btn').click(); return true; })()`);
      return wartenOderNicht('Marken-Menue', async () => { const m = await steuerung('/menue'); return m && m.zeilen ? m.zeilen : null; }, 15_000);
    };
    const zeilenText = (zeilen) => (zeilen || []).map((z) => (z.type === 'separator' ? '|' : z.label + (z.checked ? '*' : ''))).join(',');
    appStarten({ BEWEIS_USERDATA: profilVorschau });
    await anmeldefensterDa();
    await anmeldenAls(VORSCHAU, PASSWORT);
    const wahl13 = await warteAuf('Markenwahl', async () => { const f = await lesen(); return f && f.liste.length ? f : null; });
    await druecke('VibeMind');
    const vibemind13 = ['ideas', 'marketing', 'sales', 'verwaltung'];
    const haupt13 = await hauptfensterDa(vibemind13);
    const pid13 = haupt13.s.pid;
    const k13a = await wartenOderNicht('Knopf VibeMind', async () => { const k = await knopf(); return k && k.text === 'VibeMind' && !k.hidden ? k : null; }, 15_000);
    await schlaf(800);
    await bild('haupt', '13a-knopf-vibemind.png');
    punkt('13a', 'Marken-Knopf zeigt "VibeMind"',
      Boolean(k13a) && k13a.menue === 'an' && !k13a.hinweis && wahl13.liste.join() === 'Marke B,VibeMind',
      `Knopf: ${k13a ? k13a.text : 'FEHLT'}; Wahl im Anmeldefenster: ${wahl13.liste.join(',')}; Hinweis: ${k13a && k13a.hinweis ? k13a.hinweis : 'keiner'}`);

    // vor dem Wechsel: der Reiter Verwaltung ist offen, auf vibemind (13v prueft, dass er dem Wechsel folgt)
    const verwaltungLesen = async () => {
      const antwort = await steuerung('/inhalt-js', { titel: VERWALTUNG_TITEL, code: VERWALTUNG_LESEN });
      return antwort && !antwort.fehlt ? antwort.wert : null;
    };
    const verwaltungAuf = (slug) => wartenOderNicht(`Verwaltung auf ${slug}`, async () => {
      const w = await verwaltungLesen();
      return w && w.wer.startsWith('Angemeldet') && w.frage === `?app=1&org=${slug}` && w.vorgewaehlt === slug ? w : null;
    }, 30_000);
    const reiter13v = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-verwaltung');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const vorher13v = await verwaltungAuf('vibemind');
    let bild13vVorher = 'keins';
    if (vorher13v) { await schlaf(500); bild13vVorher = await bildInhalt(VERWALTUNG_TITEL, '13a-verwaltung-vibemind.png'); }

    // b ─ Wechsel auf markeb ueber das Menue, ohne Neustart
    const menue13b = await markeMenue();
    await steuerung('/menue-klick', { label: 'Marke B' });
    let wechsle13 = false;
    const k13b = await wartenOderNicht('Knopf Marke B', async () => {
      const k = await knopf();
      if (k && k.text === 'Wechsle…') wechsle13 = true;
      return k && k.text === 'Marke B' && !k.disabled ? k : null;
    }, 30_000);
    const s13b = await stand();
    await schlaf(800);
    await bild('haupt', '13b-knopf-markeb.png');
    punkt('13b', 'Wechsel auf markeb ohne Neustart: Knopf "Marke B", gleiche Prozess-ID',
      zeilenText(menue13b) === 'Marke B,VibeMind*,|,+ Neue Marke…' && Boolean(k13b) && Boolean(s13b) && s13b.pid === pid13 && lebt(pid13),
      `Menue: ${zeilenText(menue13b) || 'keins'}; Knopf: ${k13b ? k13b.text : 'FEHLT'}${wechsle13 ? ' (davor "Wechsle…")' : ''}; `
        + `Prozess ${s13b && s13b.pid === pid13 ? 'derselbe' : 'ANDERER'}`);

    // v ─ der offene Reiter Verwaltung folgt dem Wechsel (gedruckt wird nur die Frage der Adresse, nie die Adresse)
    const nachher13v = await verwaltungAuf('markeb');
    const w13v = nachher13v || (await verwaltungLesen());
    let bild13vNachher = 'keins';
    if (nachher13v) { await schlaf(500); bild13vNachher = await bildInhalt(VERWALTUNG_TITEL, '13b-verwaltung-markeb.png'); }
    punkt('13v', 'offener Reiter Verwaltung folgt dem Wechsel: vorher ?app=1&org=vibemind mit vibemind vorgewaehlt, danach ?app=1&org=markeb mit markeb vorgewaehlt',
      reiter13v === true && Boolean(vorher13v) && Boolean(nachher13v) && nachher13v.pfad === '/verwaltung' && nachher13v.port === String(zugangPort),
      `vorher ${vorher13v ? `${vorher13v.frage}, vorgewaehlt ${vorher13v.vorgewaehlt}` : 'FEHLT'}; `
        + `danach ${w13v ? `${w13v.frage}, vorgewaehlt ${w13v.vorgewaehlt || 'keine'}` : 'keine Seite'}; `
        + `Bilder vorher ${bild13vVorher}, danach ${bild13vNachher}`);

    // c ─ die Reiter folgen den Bereichen von markeb; der Hinweis fehlt ueber der Verwaltung (sie folgt der Marke)
    //     und steht da, sobald ein Bereich offen ist, der der Marke noch nicht folgt (ideas)
    const HINWEIS13 = 'Daten hier gelten noch für alle Marken';
    const raum = () => js('haupt', `(() => (window.multiverseApp && window.multiverseApp.currentSpace) || '')()`);
    const markeb13 = ['ideas', 'sales', 'verwaltung'];
    const r13c = await wartenOderNicht('Reiter von markeb', async () => { const r = await reiter(); return r && nurErlaubt(r, markeb13) ? r : null; }, 30_000);
    const raum13cVerwaltung = await raum();
    const k13cVerwaltung = await knopf();
    await schlaf(800);
    await bild('haupt', '13c2-verwaltung-ohne-hinweis.png');
    const reiter13cIdeas = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-ideas');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const k13c = await wartenOderNicht('Hinweis ueber ideas', async () => {
      const k = await knopf();
      return (await raum()) === 'ideas' && k && k.hinweis === HINWEIS13 ? k : null;
    }, 30_000);
    const raum13cIdeas = await raum();
    await schlaf(800);
    await bild('haupt', '13c-reiter-markeb.png');
    punkt('13c', 'Reiter nach den Bereichen von markeb (Marketing weg); ueber der Verwaltung kein Hinweis, ueber ideas der Hinweis "Daten hier gelten noch für alle Marken" in der Titelleiste',
      Boolean(r13c) && !r13c.sichtbar.includes('marketing')
        && raum13cVerwaltung === 'verwaltung' && Boolean(k13cVerwaltung) && !k13cVerwaltung.hinweis
        && reiter13cIdeas === true && Boolean(k13c) && raum13cIdeas === 'ideas' && k13c.hinweis === HINWEIS13,
      `sichtbar ${r13c ? r13c.sichtbar.join(',') : ((await reiter()) || { sichtbar: [] }).sichtbar.join(',')}; `
        + `offen ${raum13cVerwaltung || 'keiner'}: Hinweis ${k13cVerwaltung && k13cVerwaltung.hinweis ? k13cVerwaltung.hinweis : 'keiner'}; `
        + `danach offen ${raum13cIdeas || 'keiner'}: Hinweis ${k13c && k13c.hinweis ? k13c.hinweis : 'keiner'}`);

    // d ─ "+ Neue Marke…" legt markec an und wechselt dorthin
    const menue13d = await markeMenue();
    await steuerung('/menue-klick', { label: '+ Neue Marke…' });
    await warteAuf('Anmeldefenster neue-marke', async () => {
      const s = await stand();
      if (!s || arten(s).join() !== 'anmeldung,haupt') return null;
      const f = await lesen();
      return f && f.titel === 'Neue Marke' ? f : null;
    }, 20_000);
    const FELDER = `(() => {
      const wert = (id) => (document.getElementById(id) || {}).value || '';
      const k = [...document.querySelectorAll('#knoepfe button')].find((b) => b.dataset.knopf === 'anlegen');
      return { name: wert('feld-markenname'), kurz: wert('feld-kurzname'), gesperrt: k ? k.disabled : null };
    })()`;
    const tippe = (id, wert) => js('anmeldung', `(() => {
      const feld = document.getElementById(${JSON.stringify(id)});
      feld.value = ${JSON.stringify(wert)};
      feld.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await tippe('feld-markenname', 'Marke C');
    const vorschlag13 = await js('anmeldung', FELDER);
    await tippe('feld-kurzname', 'marke-b');
    const falsch13 = await js('anmeldung', FELDER);
    await tippe('feld-kurzname', 'markec');
    const richtig13 = await js('anmeldung', FELDER);
    await schlaf(300);
    await bild('anmeldung', '13d-neue-marke.png');
    await druecke('Anlegen');
    const k13d = await wartenOderNicht('Knopf Marke C', async () => {
      const s = await stand();
      if (!s || arten(s).join() !== 'haupt') return null;
      const k = await knopf();
      return k && k.text === 'Marke C' && !k.disabled ? { s, k } : null;
    }, 30_000);
    const markec13 = ['ideas', 'marketing', 'sales', 'verwaltung'];
    const r13d = await wartenOderNicht('Reiter von markec', async () => { const r = await reiter(); return r && nurErlaubt(r, markec13) ? r : null; }, 30_000);
    await schlaf(800);
    await bild('haupt', '13e-knopf-markec.png');
    punkt('13d', '"+ Neue Marke…": Kurzname folgt dem Namen, "marke-b" sperrt "Anlegen"; markec angelegt, Fenster zu, App auf "Marke C", gleiche Prozess-ID, Marketing wieder da',
      zeilenText(menue13d) === 'Marke B*,VibeMind,|,+ Neue Marke…' && Boolean(vorschlag13) && vorschlag13.kurz === 'markec' && vorschlag13.gesperrt === false
        && Boolean(falsch13) && falsch13.gesperrt === true && Boolean(richtig13) && richtig13.gesperrt === false
        && Boolean(k13d) && k13d.s.pid === pid13 && Boolean(r13d) && r13d.sichtbar.includes('marketing'),
      `Vorschlag ${vorschlag13 ? vorschlag13.kurz : '?'}; marke-b ${falsch13 && falsch13.gesperrt ? 'gesperrt' : 'NICHT gesperrt'}; `
        + `Knopf: ${k13d ? k13d.k.text : 'FEHLT'}; Prozess ${k13d && k13d.s.pid === pid13 ? 'derselbe' : 'ANDERER'}; `
        + `sichtbar ${r13d ? r13d.sichtbar.join(',') : 'FEHLT'}`);

    // 14 ─ Custom Spaces je Marke: auf vibemind nur custom-probea, auf markeb nur custom-probeb; ein Wechsel schliesst
    //      die offene Ansicht der alten Marke. Eigenes Profil und eigene custom-spaces.json, vor 8 (Vorschau lebt).
    await appBeenden();
    const datei14 = path.join(ordner, 'custom-spaces-14.json');
    const probe14 = (id, port, org) => ({ id, label: id === 'custom-probea' ? 'Probe A' : 'Probe B', icon: '\u{1F9EA}',
      color: id === 'custom-probea' ? '#7c3aed' : '#0ea5e9', url: `http://127.0.0.1:${port}/`, org });
    fs.writeFileSync(datei14, JSON.stringify({ app: [probe14('custom-probea', 6201, 'vibemind'), probe14('custom-probeb', 6202, 'markeb')] }));
    await befehl('org-bereiche vibemind ideas,marketing,sales,custom-probea');
    await befehl('org-bereiche markeb ideas,sales,custom-probeb');
    const customReiter = (r) => (r ? r.sichtbar.filter((id) => id.startsWith('custom-')).sort().join(',') : '');
    const szene14 = (id) => js('haupt', `(() => {
      const app = window.multiverseApp;
      const s = app && app.spaces && app.spaces[${JSON.stringify(id)}];
      if (!s) return { da: false, offen: (app && app.currentSpace) || '' };
      const teile = s.group ? [s.group] : (s.objects || []);
      return { da: true, verborgen: s.hidden === true, inSzene: teile.some((o) => o && o.parent), offen: app.currentSpace || '' };
    })()`);
    const ansichten = async () => { const a = await steuerung('/ansichten'); return a ? a.anzahl : -1; };
    appStarten({ BEWEIS_USERDATA: profilCustom, CUSTOM_SPACES_DATEI: datei14 });
    await anmeldefensterDa();
    await anmeldenAls(VORSCHAU, PASSWORT);
    await warteAuf('Markenwahl', async () => { const f = await lesen(); return f && f.liste.length ? f : null; });
    await druecke('VibeMind');
    const vibemind14 = ['ideas', 'marketing', 'sales', 'verwaltung', 'custom-probea'];
    const haupt14 = await hauptfensterDa(vibemind14);
    const pid14 = haupt14.s.pid;
    const r14a = await wartenOderNicht('Reiter custom-probea', async () => {
      const r = await reiter();
      return r && customReiter(r) === 'custom-probea' ? r : null;
    }, 30_000);
    const reiter14a = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-custom-probea');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const offen14a = await wartenOderNicht('custom-probea offen', async () => {
      const sz = await szene14('custom-probea');
      const anzahl = await ansichten();
      return sz && sz.offen === 'custom-probea' && anzahl > 0 ? { sz, anzahl } : null;
    }, 30_000);
    await schlaf(800);
    await bild('haupt', '14a-vibemind-custom-probea.png');
    punkt('14a', 'auf vibemind ist von den Custom Spaces nur custom-probea als Reiter da; geoeffnet liegt seine Ansicht am Fenster',
      Boolean(r14a) && !r14a.alle.includes('custom-probeb') && reiter14a === true && Boolean(offen14a),
      `Custom-Reiter sichtbar: ${customReiter(r14a || (await reiter())) || 'keiner'}; custom-probeb ${r14a && r14a.alle.includes('custom-probeb') ? 'DA' : 'nicht da'}; `
        + `offen ${offen14a ? `${offen14a.sz.offen}, ${offen14a.anzahl} Ansicht(en) am Fenster` : 'NEIN'}`);

    // b ─ Wechsel auf markeb, waehrend custom-probea offen ist (Review Focus 3)
    await markeMenue();
    await steuerung('/menue-klick', { label: 'Marke B' });
    const k14b = await wartenOderNicht('Knopf Marke B', async () => { const k = await knopf(); return k && k.text === 'Marke B' && !k.disabled ? k : null; }, 30_000);
    const markeb14 = ['ideas', 'sales', 'verwaltung', 'custom-probeb'];
    const r14b = await wartenOderNicht('Reiter von markeb', async () => {
      const r = await reiter();
      return r && nurErlaubt(r, markeb14) && customReiter(r) === 'custom-probeb' ? r : null;
    }, 30_000);
    const weg14b = await wartenOderNicht('custom-probea zu', async () => {
      const sz = await szene14('custom-probea');
      const anzahl = await ansichten();
      return sz && (!sz.da || (sz.verborgen && !sz.inSzene)) && sz.offen !== 'custom-probea' && anzahl === 0 ? { sz, anzahl } : null;
    }, 30_000);
    const s14b = await stand();
    await schlaf(800);
    await bild('haupt', '14b-markeb-custom-probeb.png');
    const sz14b = weg14b ? weg14b.sz : await szene14('custom-probea');
    punkt('14b', 'Wechsel auf markeb: die offene Ansicht von custom-probea schliesst, sein Reiter und sein Bild sind weg, nur custom-probeb ist da; gleiche Prozess-ID',
      Boolean(k14b) && Boolean(r14b) && Boolean(weg14b) && Boolean(s14b) && s14b.pid === pid14 && lebt(pid14),
      `Knopf ${k14b ? k14b.text : 'FEHLT'}; Custom-Reiter sichtbar: ${customReiter(r14b || (await reiter())) || 'keiner'}; `
        + `custom-probea: ${sz14b ? (sz14b.da ? `verborgen ${sz14b.verborgen}, in der Szene ${sz14b.inSzene}` : 'nicht mehr da') : '?'}, `
        + `offen ${sz14b ? sz14b.offen || 'keiner' : '?'}, Ansichten am Fenster ${weg14b ? weg14b.anzahl : await ansichten()}; `
        + `Prozess ${s14b && s14b.pid === pid14 ? 'derselbe' : 'ANDERER'}`);

    // 8 ─ der Zugangsdienst ist weg
    await appBeenden();
    await vorschauBeenden();
    appStarten();
    haupt = await hauptfensterDa(alle3);
    punkt(8, 'Zugangsdienst weg: die App startet mit den letzten Bereichen',
      haupt.s.gesehen.includes('haupt') && !haupt.s.gesehen.includes('anmeldung'), 'sichtbar ' + haupt.r.sichtbar.join(','));
    await appBeenden();

    // 9 ─ das Passwort steht nirgends
    const funde = [];
    let dateien = 0;
    const suche = [PASSWORT, FALSCH].flatMap((w) => [Buffer.from(w, 'utf8'), Buffer.from(w, 'utf16le')]);
    const klartext = [Buffer.from(ERNEUERN, 'utf8'), Buffer.from(ERNEUERN, 'utf16le')];
    const durchsuche = (pfad, muster, was) => {
      for (const eintrag of fs.readdirSync(pfad, { withFileTypes: true })) {
        const voll = path.join(pfad, eintrag.name);
        if (eintrag.isDirectory()) { durchsuche(voll, muster, was); continue; }
        let inhalt;
        try { inhalt = fs.readFileSync(voll); } catch { continue; }
        dateien += 1;
        if (muster.some((m) => inhalt.includes(m))) funde.push(`${was} in ${path.relative(ordner, voll)}`);
      }
    };
    durchsuche(ordner, suche, 'Passwort');
    durchsuche(userData, klartext, 'Anmeldung im Klartext');
    if (fs.existsSync(profilAda)) durchsuche(profilAda, klartext, 'Anmeldung im Klartext');
    if (fs.existsSync(profilVorschau)) durchsuche(profilVorschau, klartext, 'Anmeldung im Klartext');
    if (fs.existsSync(profilCustom)) durchsuche(profilCustom, klartext, 'Anmeldung im Klartext');
    // Die Ausgabe des Probedienstes (stdout und stderr): nur "probe <status> <ueber>", kein Passwort, kein
    // Schluessel, keine Anmeldung, keine Adresse
    await probeBeenden();
    const probeAusgabe = probeZeilen.concat(probeRest ? [probeRest] : []);
    const probeText = Buffer.from(probeAusgabe.join('\n') + '\n' + probeFehler, 'utf8');
    const geheim = [PASSWORT, FALSCH, altSchluessel, ERNEUERN, 'Bearer', 'eyJ', '127.0.0.1', 'localhost', String(probePort), String(zugangPort)];
    for (const wert of geheim) if (probeText.includes(Buffer.from(wert, 'utf8'))) funde.push('ein geheimer Wert oder eine Adresse in der Ausgabe des Probedienstes');
    // stderr: nur die gebuendelte Zeile des Einlasses (einlass.py, Stufe melden), auch sie ohne Wert und Adresse
    const einlassZeilen = probeFehler.split(/\r?\n/).filter((z) => z.trim());
    const probeFremd = probeAusgabe.filter((z) => !PROBE_ZEILE.test(z)).length + einlassZeilen.filter((z) => !EINLASS_ZEILE.test(z)).length;
    if (probeFremd) funde.push(`${probeFremd} Zeilen anderer Form in der Ausgabe des Probedienstes`);
    // Der alte Schluessel steht nur in seiner eigenen Datei, sonst nirgends im Ordner des Laufs
    const vorher9 = funde.length;
    durchsuche(ordner, [Buffer.from(altSchluessel, 'utf8'), Buffer.from(altSchluessel, 'utf16le')], 'Schluessel');
    for (let i = funde.length - 1; i >= vorher9; i--) if (funde[i] === `Schluessel in ${path.relative(ordner, altDatei)}`) funde.splice(i, 1);
    const gespeichert = fs.existsSync(path.join(userData, 'zugang', 'anmeldung.bin'));
    punkt(9, 'Passwort und Schluessel in keiner Ausgabe und keiner Datei; die Anmeldung liegt nur verschluesselt im Profil; der Probedienst druckt keinen Wert',
      funde.length === 0 && gespeichert && fs.statSync(log).size > 0 && probeAusgabe.length > 0,
      funde.length ? [...new Set(funde)].join('; ')
        : `${dateien} Dateien und ${probeAusgabe.length + einlassZeilen.length} Zeilen des Probedienstes durchsucht; Einlass meldete: `
          + `${einlassZeilen.map((z) => z.replace(/^zugang-einlass /, '')).join(', ') || 'nichts'}`);
  } catch (err) {
    abbruch = err;
  } finally {
    await appBeenden().catch(() => {});
    for (const pid of pids) if (lebt(pid)) { try { process.kill(pid); } catch { /* schon weg */ } }
    await vorschauBeenden().catch(() => {});
    await probeBeenden().catch(() => {});
    lernenDienst.closeAllConnections();
    lernenDienst.close();
    if (fehler === 0 && !abbruch && !process.env.BEWEIS_BEHALTEN) {
      try { fs.rmSync(ordner, { recursive: true, force: true }); } catch { /* noch belegt */ }
    } else {
      console.log('Ordner des Laufs bleibt liegen: ' + ordner);
    }
  }
  if (abbruch) {
    console.log('ABBRUCH: ' + (abbruch && abbruch.message));
    return abbruch.zeitlimit ? 2 : 1;
  }
  console.log(`${fehler === 0 ? 'BEWEIS OK' : 'BEWEIS FEHLGESCHLAGEN'} – Bilder: ${bilder}`);
  return fehler === 0 ? 0 : 1;
}
