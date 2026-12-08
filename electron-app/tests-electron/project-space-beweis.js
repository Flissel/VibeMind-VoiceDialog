/**
 * Beweis: der Reiter Project Space bekommt die Anmeldung der App (dashboard-manager.js), in der echten App
 * gegen den echten Coding-Dienst auf Stufe scharf.
 *
 * Startet das echte main.js im abgeschirmten Start (VIBEMIND_E2E_ISOLATED_STARTUP: kein Python-Backend,
 * kein Docker) mit eigenem Profil und eigenem Temp-Ordner, ohne Debug-Port und ohne .env. Dazu:
 *   - den Zugangsdienst mit nachgestellten Daten (vibemind-os: spaces/zugang/tests/vorschau.py, nur
 *     127.0.0.1). Die Organisation acme bekommt fuer diesen Lauf zusaetzlich den Bereich projects, den der
 *     Coding-Dienst verlangt; die Datei der Vorschau bleibt unveraendert.
 *   - den echten Coding-Dienst (vibemind-os: spaces/coding/dienst.py) auf freiem Port, nur mit einer
 *     Erlaubnisliste der Umgebung: Stufe scharf, Vorschau als Zugangsdienst, Organisation acme. Seine
 *     Ablage, sein LOCALAPPDATA und sein Arbeitsordner liegen im Ordner des Laufs, OpenFang zeigt auf
 *     einen leeren Port. Sein Schreibschluessel ist zufaellig je Lauf und steht nur in einer Datei des Laufs.
 * CODING_UI_URL der App zeigt auf den Dienst.
 *
 * Der Startblock "Dashboard manager" ist im abgeschirmten Start nicht zulassbar (startup-policy.js); dieser
 * Beweis laesst nur ihn zusaetzlich zu, im Prozess der App, ohne eine Datei der App zu aendern. Der Block
 * selbst ist der echte aus main.js (new DashboardManager mit der Anmeldung).
 *
 * Prueft und druckt je Punkt eine Zeile (ok / FEHLER):
 *   1 angemeldet als ada: Hauptfenster da, der Reiter Project Space ist sichtbar
 *   2 der Reiter zeigt die Seite des Dienstes (Titel "Project Space", Ursprung des Dienstes): Pruefung vor
 *     dem Laden und Seite gingen auf scharf durch, also mit Kopf
 *   3 die Seite fragt den Dienst (/api/liste) und bekommt 200: der Dienst sah eine Anfrage mit Kopf und nahm sie an
 *   4 eine Anfrage ohne Kopf aus dem Test bekommt 401 (anmeldung_fehlt); /health bleibt 200
 *   5 kein Wert einer Anmeldung, kein Passwort und kein Schluessel in einer Ausgabe (Lauf, Hauptprozess,
 *     Vorschau, Coding-Dienst); die Meldezeilen des Einlasses nennen nur Dienst, Stufe, Art und Anzahl
 *
 * Braucht:
 *   ZUGANG_VORSCHAU_ORDNER   Checkout von vibemind-os (Wurzel, darin spaces/zugang und spaces/coding)
 *   ZUGANG_VORSCHAU_PYTHON   Python mit den Paketen aus spaces/zugang/requirements.txt
 *   ELECTRON_BIN             (wenn hier kein node_modules liegt) das Electron-Programm
 *   BEWEIS_PAKETE            (wenn hier kein node_modules liegt) ein node_modules mit den Paketen der App
 *
 * Exit 0 bei Erfolg, 1 bei einem FEHLER, 2 Zeitlimit, 3 falsche Laufumgebung.
 * Start: `npm run test:project-space-beweis` oder `node tests-electron/project-space-beweis.js`.
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const LAUFPRUEFUNG = require(path.join(APP, 'rowboat-direkt-laufpruefung'));
const PROJECT_TITEL = 'Project Space'; // Titel der Seite des Coding-Dienstes (spaces/coding/seite/seite.html)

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
    LAUFPRUEFUNG.schreibeAbbruch(pruefung.ok ? 'nur ueber den Lauf starten (node tests-electron/project-space-beweis.js)' : pruefung.meldung);
    process.exit(LAUFPRUEFUNG.ABBRUCH_CODE);
  }
  const { app, BrowserWindow, webContents } = require('electron');
  app.setPath('userData', userData); // vor allem anderen: das echte Profil bleibt unberuehrt
  app.setAppPath(APP);
  process.chdir(APP);

  for (const strom of [process.stdout, process.stderr]) {
    const alt = strom.write.bind(strom);
    strom.write = (stueck, ...rest) => {
      try { fs.appendFileSync(log, stueck); } catch { /* der Lauf merkt eine fehlende Datei */ }
      return alt(stueck, ...rest);
    };
  }
  if (process.env.BEWEIS_PAKETE) {
    process.env.NODE_PATH = process.env.BEWEIS_PAKETE;
    require('node:module').Module._initPaths();
  }

  // Nur fuer diesen Beweis: der Startblock "Dashboard manager" laeuft auch im abgeschirmten Start. main.js
  // nimmt createStartupPolicy beim Laden aus diesem Modul; jeder andere Block bleibt, wie die Regel sagt.
  const politik = require(path.join(APP, 'startup-policy'));
  const echt = politik.createStartupPolicy;
  politik.createStartupPolicy = (...argumente) => {
    const regel = echt(...argumente);
    return Object.freeze({
      ...regel,
      async runExternalStartup(name, start) {
        if (name !== 'Dashboard manager' || regel.isShuttingDown()) return regel.runExternalStartup(name, start);
        await start();
        return true;
      },
    });
  };

  const art = (url) => {
    if (/\/renderer\/anmeldung\.html$/.test(url)) return 'anmeldung';
    return /\/renderer\/index\.html$/.test(url) ? 'haupt' : 'sonst';
  };
  const artVon = (win) => art(win.webContents.getURL());
  app.on('browser-window-created', (_e, win) => {
    win.webContents.on('devtools-opened', () => win.webContents.closeDevTools());
  });
  const fenster = (a) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && artVon(w) === a);
  const inhaltMitTitel = (titel) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getTitle() === titel);

  const wege = {
    '/stand': async () => ({
      pid: process.pid,
      fenster: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => ({ art: artVon(w), sichtbar: w.isVisible() })),
      inhalte: webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map((w) => ({ adresse: w.getURL(), titel: w.getTitle() })),
    }),
    '/js': async ({ art: a, code }) => {
      const win = fenster(a);
      if (!win) return { fehlt: true };
      return { wert: await win.webContents.executeJavaScript(code, true) };
    },
    '/inhalt-js': async ({ titel, code }) => {
      const inhalt = inhaltMitTitel(titel);
      if (!inhalt) return { fehlt: true };
      return { wert: await inhalt.executeJavaScript(code, true) };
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
  let versuche = 0;
  server.on('error', () => { if (++versuche < 100) setTimeout(() => server.listen(Number(port), '127.0.0.1'), 200); });
  server.listen(Number(port), '127.0.0.1');
  app.on('will-quit', () => server.close());

  require(path.join(APP, 'main.js'));
}

// ── Der Lauf (Node) ─────────────────────────────────────────────────────────────────────────────

async function lauf() {
  const { spawn, spawnSync } = require('node:child_process');
  const crypto = require('node:crypto');
  const net = require('node:net');

  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: APP, env: process.env });
  const osOrdner = process.env.ZUGANG_VORSCHAU_ORDNER || '';
  const python = process.env.ZUGANG_VORSCHAU_PYTHON || '';
  if (!wahl.ok || !osOrdner || !python || !fs.existsSync(path.join(osOrdner, 'spaces', 'zugang', 'tests', 'vorschau.py'))
    || !fs.existsSync(path.join(osOrdner, 'spaces', 'coding', 'dienst.py'))) {
    LAUFPRUEFUNG.schreibeAbbruch(!wahl.ok ? wahl.meldung
      : 'ZUGANG_VORSCHAU_ORDNER (Checkout von vibemind-os mit spaces/zugang/tests/vorschau.py und spaces/coding/dienst.py) und ZUGANG_VORSCHAU_PYTHON setzen');
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }

  // Erfundene Werte der Vorschau (tests/hilfen.py); das Passwort darf nirgends auftauchen (Punkt 5).
  const ADA = 'ada@example.invalid'; // Admin von acme
  const PASSWORT = 'ein-langes-passwort';
  const ERNEUERN = 'erneuern-'; // so beginnt der Erneuerungswert der Vorschau
  const ZEITLIMIT_MS = 5 * 60_000;

  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-project-space-beweis-'));
  const userData = path.join(ordner, 'profil');
  const temp = path.join(ordner, 'temp');
  const lokal = path.join(ordner, 'lokal');       // LOCALAPPDATA des Coding-Dienstes
  const ablage = path.join(ordner, 'auftraege');  // CODING_PIPELINE_DIR
  const arbeit = path.join(ordner, 'arbeit');     // CODING_WORKSPACE_ROOT
  const log = path.join(ordner, 'hauptprozess.log');
  for (const d of [userData, temp, lokal, ablage, arbeit]) fs.mkdirSync(d, { recursive: true });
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
  const codingPort = await freierPort();
  const leerPort = await freierPort(); // OpenFang des Coding-Dienstes: hier lauscht niemand
  const schluessel = crypto.randomBytes(24).toString('hex');
  // Der Schreibschluessel des Coding-Dienstes: nur in dieser Datei und in seiner Umgebung, nie gedruckt
  const codingSchluessel = crypto.randomBytes(24).toString('hex');
  const codingSchluesselDatei = path.join(ordner, 'coding-schluessel');
  fs.writeFileSync(codingSchluesselDatei, codingSchluessel);
  const codingUrl = `http://127.0.0.1:${codingPort}/`;
  const codingUrsprung = new URL(codingUrl).origin;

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
  const wartenOderNicht = (was, pruefen, ms) => warteAuf(was, pruefen, ms).catch((err) => {
    if (Date.now() - beginn > ZEITLIMIT_MS) throw err;
    return null;
  });
  const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // Beendet einen eigenen Kindprozess samt seinen Kindern (der venv-Starter von Python hat eines), nur ueber die PID.
  const baumBeenden = (pid) => {
    if (!pid || !lebt(pid)) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(pid); } catch { /* schon weg */ } }
  };

  // Was jeder Kindprozess zum Starten braucht: die Systemvariablen, sonst nichts aus der Umgebung des Laufs.
  const SYSTEM = ['SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATH', 'Path', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'];
  const systemUmgebung = () => {
    const umgebung = {};
    for (const name of SYSTEM) if (process.env[name] !== undefined) umgebung[name] = process.env[name];
    return { ...umgebung, TEMP: temp, TMP: temp };
  };

  // Die App: nur was sie zum Starten braucht
  const appUmgebung = {};
  for (const name of [...SYSTEM, 'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles',
    'HOMEDRIVE', 'HOMEPATH', 'HOME', 'DISPLAY', 'XAUTHORITY', 'LANG']) {
    if (process.env[name] !== undefined) appUmgebung[name] = process.env[name];
  }
  Object.assign(appUmgebung, {
    TEMP: temp, TMP: temp, TMPDIR: temp,
    VIBEMIND_E2E_ISOLATED_STARTUP: 'true',
    CUSTOM_SPACES_DATEI: path.join(ordner, 'custom-spaces.json'), // gibt es nicht; nie die Datei des Nutzers
    VIBEMIND_ENV_FILE: leereEnv,
    VIBEMIND_ANMELDUNG: 'an',
    VIBEMIND_ZUGANG_URL: `http://127.0.0.1:${zugangPort}`,
    CODING_UI_URL: codingUrl,
    BEWEIS_USERDATA: userData, BEWEIS_PORT: String(steuerPort), BEWEIS_SCHLUESSEL: schluessel, BEWEIS_LOG: log,
    ...(process.env.BEWEIS_PAKETE ? { BEWEIS_PAKETE: process.env.BEWEIS_PAKETE } : {}),
  });
  function appStarten() {
    // ohne Pipe: ein von der App neu gestarteter Prozess wuerde sie erben und den Lauf offen halten
    spawn(wahl.programm, [__filename], { cwd: APP, env: appUmgebung, stdio: 'ignore', windowsHide: false }).unref();
  }
  async function appBeenden() {
    const s = await stand();
    if (!s) return;
    await steuerung('/ende');
    const ende = Date.now() + 20_000;
    while (lebt(s.pid) && Date.now() < ende) await schlaf(200);
    if (lebt(s.pid)) { try { process.kill(s.pid); } catch { /* schon weg */ } }
    await warteAuf('Steuerung frei', async () => !(await stand()), 10_000).catch(() => {});
  }

  // Ausgabe eines Kindprozesses zeilenweise sammeln
  function sammler(strom) {
    const zeilen = [];
    let rest = '';
    strom.on('data', (stueck) => {
      rest += stueck;
      const teile = rest.split(/\r?\n/);
      rest = teile.pop();
      zeilen.push(...teile);
    });
    return { zeilen, alle: () => zeilen.concat(rest ? [rest] : []) };
  }

  // Der Zugangsdienst mit nachgestellten Daten; acme bekommt fuer diesen Lauf den Bereich projects dazu
  const VORSCHAU_START = [
    'import sys',
    'from spaces.zugang.tests import vorschau',
    'bauen = vorschau.welt_bauen',
    'def welt_bauen():',
    '    welt = bauen()',
    '    welt.speicher.regel_setzen(welt.acme.id, "organization", welt.acme.id, None, ["ideas", "marketing", "projects", "sales"], "")',
    '    return welt',
    'vorschau.welt_bauen = welt_bauen',
    'vorschau.main(sys.argv[1:])',
  ].join('\n');
  const vorschau = spawn(python, ['-c', VORSCHAU_START, '--port', String(zugangPort), '--ende-bei-eof'],
    { cwd: osOrdner, env: systemUmgebung(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const vorschauAus = sammler(vorschau.stdout);
  const vorschauErr = sammler(vorschau.stderr);
  async function vorschauBeenden() {
    if (vorschau.exitCode !== null) return;
    try { vorschau.stdin.end('ende\n'); } catch { /* schon zu */ }
    const ende = Date.now() + 10_000;
    while (vorschau.exitCode === null && Date.now() < ende) await schlaf(100);
    if (vorschau.exitCode === null) baumBeenden(vorschau.pid);
  }

  // Der echte Coding-Dienst, nur mit einer Erlaubnisliste der Umgebung
  let coding = null;
  let codingAus = null;
  let codingErr = null;
  function codingStarten() {
    coding = spawn(python, ['-m', 'spaces.coding.dienst', '--port', String(codingPort)], {
      cwd: osOrdner, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: {
        ...systemUmgebung(),
        LOCALAPPDATA: lokal, USERPROFILE: ordner,
        CODING_DIENST_PORT: String(codingPort),
        CODING_DIENST_SCHLUESSEL: codingSchluessel,
        CODING_PIPELINE_DIR: ablage,
        CODING_WORKSPACE_ROOT: arbeit,
        CODING_CUSTOM_DATEI: path.join(lokal, 'custom-spaces.json'),
        OPENFANG_URL: `http://127.0.0.1:${leerPort}`,
        VIBEMIND_ZUGANG_STUFE_CODING: 'scharf',
        VIBEMIND_ZUGANG_URL: `http://127.0.0.1:${zugangPort}`,
        VIBEMIND_ZUGANG_ORGANISATION: 'acme',
      },
    });
    codingAus = sammler(coding.stdout);
    codingErr = sammler(coding.stderr);
  }
  async function codingBeenden() {
    if (!coding || coding.exitCode !== null) return;
    baumBeenden(coding.pid);
    const ende = Date.now() + 10_000;
    while (coding.exitCode === null && Date.now() < ende) await schlaf(100);
  }

  const anmeldenAls = (mail, passwort) => js('anmeldung', `(() => {
    document.getElementById('feld-mail').value = ${JSON.stringify(mail)};
    document.getElementById('feld-passwort').value = ${JSON.stringify(passwort)};
    document.getElementById('formular').requestSubmit();
    return true;
  })()`);
  const REITER = `(() => {
    const alle = [...document.querySelectorAll('.space-tab')];
    const name = (t) => t.id.replace(/^tab-/, '');
    return { alle: alle.map(name), sichtbar: alle.filter((t) => !t.hidden && getComputedStyle(t).display !== 'none').map(name),
      szene: Boolean(window.multiverseApp && window.multiverseApp.scene) };
  })()`;
  const reiter = () => js('haupt', REITER);
  // ein Inhalt ohne Titel nennt seine Adresse als Titel: die wird nicht gedruckt
  const titelOhneAdresse = (s) => (s ? s.inhalte.map((i) => (/:\/\/|^[a-z-]+:|127\.0\.0\.1|localhost/i.test(i.titel) ? '(ohne Titel)' : i.titel)).filter(Boolean) : []);
  const vomDienst = (i) => {
    try { return new URL(i.adresse).origin === codingUrsprung; } catch { return false; }
  };

  let anfrageOhneKopf = null;
  let gesundheit = null;
  try {
    await warteAuf('Vorschau des Zugangsdienstes', async () => {
      if (vorschau.exitCode !== null) throw new Error('Vorschau beendet (Code ' + vorschau.exitCode + ')');
      try { return (await fetch(`http://127.0.0.1:${zugangPort}/gesund`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
    }, 30_000);
    codingStarten();
    await warteAuf('Coding-Dienst', async () => {
      if (coding.exitCode !== null) throw new Error('Coding-Dienst beendet (Code ' + coding.exitCode + ')');
      try { return (await fetch(`${codingUrl}health`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
    }, 30_000);

    // 1 ─ anmelden als ada: der Reiter Project Space ist sichtbar
    appStarten();
    await warteAuf('Anmeldefenster', async () => {
      const s = await stand();
      return s && arten(s).join() === 'anmeldung' && (await js('anmeldung', 'Boolean(document.getElementById("formular"))'));
    }, 60_000);
    await anmeldenAls(ADA, PASSWORT);
    const erlaubt = ['ideas', 'marketing', 'projects', 'sales', 'verwaltung'];
    const haupt = await warteAuf('Hauptfenster mit Reiter Project Space', async () => {
      const s = await stand();
      if (!s || arten(s).join() !== 'haupt') return null;
      const r = await reiter();
      return r && r.szene && r.sichtbar.includes('projects') ? { s, r } : null;
    }, 60_000);
    punkt(1, 'angemeldet als ada: Hauptfenster da, der Reiter Project Space ist sichtbar',
      haupt.r.sichtbar.includes('projects') && haupt.r.sichtbar.every((id) => erlaubt.includes(id)),
      `sichtbar ${haupt.r.sichtbar.join(',')}`);

    // 2 ─ den Reiter oeffnen, wie eine Person es tut: die Seite des Dienstes erscheint
    const geklickt = await js('haupt', `(() => {
      const reiter = document.getElementById('tab-projects');
      if (reiter) reiter.click();
      return Boolean(reiter);
    })()`);
    const offen = await wartenOderNicht('Seite des Coding-Dienstes im Reiter', async () => {
      const s = await stand();
      return s && s.inhalte.some((i) => i.titel === PROJECT_TITEL && vomDienst(i)) ? s : null;
    }, 40_000);
    const s2 = offen || (await stand());
    punkt(2, 'der Reiter Project Space zeigt die Seite des Dienstes (Titel und Ursprung des Dienstes; Pruefung und Seite gingen auf scharf durch)',
      geklickt === true && Boolean(offen), `Titel: ${titelOhneAdresse(s2).join(' | ') || 'keiner'}`);
    if (offen) await schlaf(2500); // die Seite fragt alle zwei Sekunden: wenigstens eine Runde abwarten

    // 3 ─ die Seite fragt den Dienst selbst: auf scharf kommt sie nur mit dem Kopf durch
    const LISTE = `fetch('/api/liste', { cache: 'no-store' }).then((r) => r.status, () => 0)`;
    const antwort3 = offen ? await steuerung('/inhalt-js', { titel: PROJECT_TITEL, code: LISTE }) : null;
    const status3 = antwort3 && !antwort3.fehlt ? antwort3.wert : null;
    punkt(3, 'die Seite fragt /api/liste und bekommt 200: der Dienst sah eine Anfrage mit Kopf und nahm sie an',
      status3 === 200, `Status ${status3 === null ? 'keiner' : status3}`);

    // 4 ─ eine Anfrage ohne Kopf aus dem Test: 401; /health geht nie durch den Einlass
    try {
      const r = await fetch(`${codingUrl}api/liste`, { signal: AbortSignal.timeout(10_000) });
      anfrageOhneKopf = { status: r.status, text: await r.text() };
    } catch (err) {
      anfrageOhneKopf = { status: 0, text: err && err.name };
    }
    try { gesundheit = (await fetch(`${codingUrl}health`, { signal: AbortSignal.timeout(5000) })).status; } catch { gesundheit = 0; }
    let fehlerArt = '';
    try { fehlerArt = JSON.parse(anfrageOhneKopf.text).error || ''; } catch { /* keine JSON */ }
    punkt(4, 'Anfrage ohne Kopf aus dem Test: 401 (anmeldung_fehlt); /health bleibt 200',
      anfrageOhneKopf.status === 401 && fehlerArt === 'anmeldung_fehlt' && gesundheit === 200,
      `ohne Kopf ${anfrageOhneKopf.status} ${fehlerArt || '-'}, /health ${gesundheit}`);

    await appBeenden();
  } catch (err) {
    abbruch = err;
  } finally {
    await appBeenden().catch(() => {});
    for (const pid of pids) if (lebt(pid)) { try { process.kill(pid); } catch { /* schon weg */ } }
    await codingBeenden().catch(() => {});
    await vorschauBeenden().catch(() => {});
  }

  // 5 ─ kein Wert in einer Ausgabe (auch nach einem Abbruch, solange es etwas zu pruefen gibt)
  if (!abbruch) {
    const funde = [];
    const codingStdout = codingAus ? codingAus.alle() : [];
    const codingStderr = codingErr ? codingErr.alle() : [];
    const quellen = [
      ['Hauptprozess', fs.readFileSync(log)],
      ['Vorschau', Buffer.from(vorschauAus.alle().join('\n') + '\n' + vorschauErr.alle().join('\n'), 'utf8')],
      ['Coding-Dienst', Buffer.from(codingStdout.join('\n') + '\n' + codingStderr.join('\n'), 'utf8')],
    ];
    // ein Wert der Anmeldung (Token "eyJ…", Erneuerungswert), das Passwort, der Schreibschluessel, der Kopf
    const geheim = [PASSWORT, ERNEUERN, codingSchluessel, 'eyJ', 'Bearer '];
    for (const [name, inhalt] of quellen) {
      for (const wert of geheim) {
        if (inhalt.includes(Buffer.from(wert, 'utf8')) || inhalt.includes(Buffer.from(wert, 'utf16le'))) funde.push(`ein geheimer Wert in der Ausgabe: ${name}`);
      }
    }
    // die Meldezeilen des Einlasses: nur Dienst, Stufe, Art und Anzahl, keine Adresse
    const EINLASS = /zugang-einlass dienst=coding stufe=scharf art=[a-z_]+ ueber=- anzahl=\d+$/;
    const einlass = codingStderr.filter((z) => z.includes('zugang-einlass'));
    const einlassFremd = einlass.filter((z) => !EINLASS.test(z) || /127\.0\.0\.1|localhost|:\/\//.test(z.replace(/^.*zugang-einlass/, '')));
    if (einlassFremd.length) funde.push(`${einlassFremd.length} Meldezeilen anderer Form`);
    // der Schreibschluessel steht nur in seiner Datei, sonst nirgends im Ordner des Laufs
    let dateien = 0;
    const durchsuche = (pfad) => {
      for (const eintrag of fs.readdirSync(pfad, { withFileTypes: true })) {
        const voll = path.join(pfad, eintrag.name);
        if (eintrag.isDirectory()) { durchsuche(voll); continue; }
        let inhalt;
        try { inhalt = fs.readFileSync(voll); } catch { continue; }
        dateien += 1;
        if (voll !== codingSchluesselDatei && [codingSchluessel, PASSWORT].some((w) => inhalt.includes(Buffer.from(w, 'utf8')) || inhalt.includes(Buffer.from(w, 'utf16le')))) {
          funde.push(`Passwort oder Schluessel in ${path.relative(ordner, voll)}`);
        }
      }
    };
    durchsuche(ordner);
    const meldeArten = einlass.map((z) => (z.match(/art=([a-z_]+) ueber=- anzahl=(\d+)/) || []).slice(1).join(' x')).filter(Boolean);
    punkt(5, 'kein Wert der Anmeldung, kein Passwort, kein Schluessel in einer Ausgabe; Meldezeilen nur mit Dienst, Stufe, Art und Anzahl',
      funde.length === 0 && fs.statSync(log).size > 0 && einlass.length > 0,
      funde.length ? [...new Set(funde)].join('; ')
        : `${dateien} Dateien, ${codingStdout.length + codingStderr.length} Zeilen des Coding-Dienstes durchsucht; Einlass meldete: ${meldeArten.join(', ') || 'nichts'}`);
  }

  // alle Kinder sind beendet: die Ports sind frei
  const frei = async (port) => {
    try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }); return false; } catch { return true; }
  };
  const alleWeg = (await frei(codingPort)) && (await frei(zugangPort)) && (await frei(steuerPort));
  if (!alleWeg) console.log('WARNUNG: ein Kindprozess des Laufs antwortet noch');

  if (fehler === 0 && !abbruch && alleWeg && !process.env.BEWEIS_BEHALTEN) {
    try { fs.rmSync(ordner, { recursive: true, force: true }); } catch { /* noch belegt */ }
  } else {
    console.log('Ordner des Laufs bleibt liegen: ' + ordner);
  }
  if (abbruch) {
    console.log('ABBRUCH: ' + (abbruch && abbruch.message));
    return abbruch.zeitlimit ? 2 : 1;
  }
  console.log(`${fehler === 0 && alleWeg ? 'BEWEIS OK' : 'BEWEIS FEHLGESCHLAGEN'}`);
  return fehler === 0 && alleWeg ? 0 : 1;
}
