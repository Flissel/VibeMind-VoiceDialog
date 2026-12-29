/**
 * Lauf fuer den Ende-zu-Ende-Beweis (rowboat-direkt-e2e.js, Paket P7): startet einen Wegwerf-Rowboat-Kern, laesst
 * den Beweis gegen ihn laufen und raeumt danach alles ab. Mit Node starten (nicht mit Electron).
 *
 * Eingaben (Umgebung oder --<name>=<wert>), keine festen Pfade:
 *   ROWBOAT_E2E_SERVER / --server=   Ordner apps/x/apps/server des Forks (mit gebautem dist/standalone.js)
 *   VIBEMIND_ROWBOAT_RENDERER_DIST / --dist=   absoluter Pfad zum Renderer-Build
 *   ROWBOAT_E2E_BILD / --bild=       Ziel des Bildschirmfotos (optional)
 *   ELECTRON_BIN, NODE_PATH          wie beim Beweis (Electron-Programm, Ort von `ws`)
 *   --beweis=kalender | freigaben | meetings    statt dessen kalender-beweis.js, freigaben-beweis.js oder
 *                                    meetings-beweis.js (Blaetter aus Sales in Rowboat). Nur dann gelten
 *     --bilder=<Ordner>              Ziel der Aufnahmen (Vorgabe: neuer Ordner unter os.tmpdir(), bleibt liegen)
 *     --preload=<Datei>              Preload der Einbettung (Vorgabe: ../preload/dist/preload.js neben dem Server)
 *     und vor dem Start muessen 6 GB frei sein
 *
 * Der Kern:
 *   - frisches Workdir unter os.tmpdir() (ROWBOAT_WORKDIR), nach dem Lauf geloescht
 *   - 127.0.0.1 auf einem freien Port (config/server.json lanEnabled:false, ROWBOAT_SERVER_PORT), Apps-Server auf einem
 *     zweiten freien Port (ROWBOAT_APPS_PORT), damit kein laufendes Rowboat gestoert wird
 *   - kein Modellanbieter, keine Schluessel: knappe Umgebung ohne die Variablen des Aufrufers
 *   - Telemetrie aus (ROWBOAT_TELEMETRY_DISABLED, DO_NOT_TRACK, ROWBOAT_CREDITS=0)
 *   - models.dev-Abruf beim Start entfaellt: config/models.dev.json ist vorbelegt und frisch
 *   - zur Sicherheit zeigt jeder Proxy-faehige Abruf nach aussen ins Leere (NODE_USE_ENV_PROXY, Proxy 127.0.0.1:9)
 *   - seine Ausgabe steht waehrend des Laufs auch in <workdir>/kern-ausgabe.log, damit ein Beweis sie pruefen kann
 *   - das Owner-Token erzeugt der Kern selbst in <workdir>/server-key; es wird nie ausgegeben
 * Vor dem Electron-Lauf muessen bei laufendem Kern mindestens 3,5 GB frei sein, sonst bricht der Lauf ab.
 *
 * Laufumgebung (rowboat-direkt-laufpruefung.js), geprueft BEVOR der Kern startet:
 *   - dieser Lauf selbst unter Node >= 22 (der Kern laeuft mit demselben Programm und braucht fs.glob), nicht unter
 *     Electron (auch nicht mit ELECTRON_RUN_AS_NODE)
 *   - das Electron-Programm (ELECTRON_BIN, sonst require('electron')) hat die Hauptversion aus electron-app/package.json;
 *     der Beweis bekommt genau dieses Programm als ELECTRON_BIN und prueft im Electron noch einmal
 * Exit-Code = Exit-Code des Beweises (oder 1, wenn der Kern nicht startet; 3 bei falscher Laufumgebung).
 */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const LAUFPRUEFUNG = require(path.join(__dirname, '..', 'rowboat-direkt-laufpruefung'));

const MIN_FREI_BYTES = 3.5 * 1024 ** 3;
/** Beweise fuer Blaetter aus Sales (blatt-beweis.js) */
const BLAETTER = ['kalender', 'freigaben', 'meetings'];
const MIN_FREI_BLATT_BYTES = 6 * 1024 ** 3;
const KERN_START_MS = 90_000;

function eingabe(name, envName) {
  const praefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(praefix));
  if (arg) return arg.slice(praefix.length);
  const wert = process.env[envName];
  return typeof wert === 'string' && wert.trim() ? wert.trim() : null;
}

const SERVER = eingabe('server', 'ROWBOAT_E2E_SERVER');
const DIST = eingabe('dist', 'VIBEMIND_ROWBOAT_RENDERER_DIST');
const BILD = eingabe('bild', 'ROWBOAT_E2E_BILD');
/** Nur als Argument: eine vergessene Umgebungsvariable soll den Lauf nicht umlenken. */
const argument = (name) => eingabe(name, '');
const BEWEIS = argument('beweis');

let token = null;
function zeile(text) {
  let t = String(text);
  if (token) t = t.split(token).join('[token]');
  process.stdout.write(`${t}\n`);
}

function freierPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const warte = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Knappe Umgebung fuer den Kern: nur was Windows/Node zum Laufen brauchen, keine Schluessel des Aufrufers. */
function kernUmgebung(extra) {
  const env = {};
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP',
    'USERPROFILE', 'HOME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return { ...env, ...extra };
}

function baumBeenden(kind) {
  if (!kind || kind.exitCode !== null || kind.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(kind.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      kind.kill('SIGTERM');
    }
  } catch {
    try { kind.kill(); } catch { /* schon weg */ }
  }
}

async function gesund(url) {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    const j = await res.json();
    return res.ok && j && j.ok === true ? j : null;
  } catch {
    return null;
  }
}

async function main() {
  const umgebung = LAUFPRUEFUNG.pruefeLaufUmgebung(process.versions);
  if (!umgebung.ok) {
    zeile(`ABBRUCH: ${umgebung.meldung}`);
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }
  const wahl = LAUFPRUEFUNG.waehleElectron({ appOrdner: path.join(__dirname, '..'), env: process.env });
  if (!wahl.ok) {
    zeile(`ABBRUCH: ${wahl.meldung}`);
    return LAUFPRUEFUNG.ABBRUCH_CODE;
  }
  zeile(`UMGEBUNG: ${umgebung.meldung}; Electron ${wahl.version || '(Version vorab nicht lesbar)'} ueber ${wahl.quelle}, `
    + `erwartet ${wahl.erwartet}.x`);
  if (!SERVER || !DIST) {
    zeile('FEHLER: es fehlen --server=<apps/x/apps/server> und --dist=<Renderer-Build> (oder die Umgebungsvariablen)');
    return 1;
  }
  const standalone = path.join(path.resolve(SERVER), 'dist', 'standalone.js');
  if (!fs.existsSync(standalone)) {
    zeile('FEHLER: dist/standalone.js fehlt (Server vorher mit tsc bauen)');
    return 1;
  }

  if (BEWEIS !== null && !BLAETTER.includes(BEWEIS)) {
    zeile(`FEHLER: --beweis=${BEWEIS} gibt es nicht (nur ${BLAETTER.join(', ')})`);
    return 1;
  }
  const freiVorher = os.freemem();
  if (BEWEIS !== null && freiVorher < MIN_FREI_BLATT_BYTES) {
    zeile(`ABBRUCH: ${(freiVorher / 1024 ** 3).toFixed(2)} GB frei, dieser Beweis braucht 6 GB`);
    return 1;
  }

  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-rowboat-e2e-kern-'));
  fs.mkdirSync(path.join(workdir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(workdir, 'config', 'server.json'), `${JSON.stringify({ lanEnabled: false })}\n`);
  fs.writeFileSync(path.join(workdir, 'config', 'models.dev.json'),
    `${JSON.stringify({ fetchedAt: new Date().toISOString(), data: {} })}\n`);
  const port = await freierPort();
  let appsPort = await freierPort();
  while (appsPort === port) appsPort = await freierPort();
  const url = `http://127.0.0.1:${port}`;

  const env = kernUmgebung({
    ROWBOAT_WORKDIR: workdir,
    ROWBOAT_SERVER_PORT: String(port),
    ROWBOAT_APPS_PORT: String(appsPort),
    ROWBOAT_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
    ROWBOAT_CREDITS: '0',
    NODE_USE_ENV_PROXY: '1',
    HTTP_PROXY: 'http://127.0.0.1:9',
    HTTPS_PROXY: 'http://127.0.0.1:9',
    NO_PROXY: '127.0.0.1,localhost,::1',
  });

  const kernLog = [];
  const startUm = Date.now();
  const kern = spawn(process.execPath, [standalone], { cwd: path.resolve(SERVER), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const mitschreiben = (quelle) => (chunk) => {
    fs.appendFileSync(path.join(workdir, 'kern-ausgabe.log'), chunk);
    for (const z of String(chunk).split(/\r?\n/)) if (z.trim()) kernLog.push(`[kern ${quelle}] ${z}`);
  };
  kern.stdout.on('data', mitschreiben('out'));
  kern.stderr.on('data', mitschreiben('err'));

  let code = 1;
  try {
    let antwort = null;
    const bis = Date.now() + KERN_START_MS;
    while (Date.now() < bis && kern.exitCode === null && !(antwort = await gesund(url))) await warte(500);
    if (!antwort) {
      zeile(`FEHLER: Kern nicht gesund nach ${Math.round((Date.now() - startUm) / 1000)} s (exit ${kern.exitCode})`);
      return 1;
    }
    const tokenDatei = path.join(workdir, 'server-key');
    token = fs.readFileSync(tokenDatei, 'utf8').trim();
    zeile(`KERN bereit: ${url} nach ${((Date.now() - startUm) / 1000).toFixed(1)} s (serverVersion ${antwort.serverVersion}); `
      + `Apps-Port ${appsPort}; Workdir ${workdir}; Token-Datei vorhanden: ${token ? 'ja' : 'nein'}`);

    const frei = os.freemem();
    zeile(`RAM frei bei laufendem Kern: ${(frei / 1024 ** 3).toFixed(2)} GB`);
    if (frei < MIN_FREI_BYTES) {
      zeile('ABBRUCH: weniger als 3,5 GB frei, Electron wird nicht gestartet');
      return 1;
    }

    const beweis = path.join(__dirname, BEWEIS === null ? 'rowboat-direkt-e2e.js' : `${BEWEIS}-beweis.js`);
    const kindEnv = {
      ...process.env,
      ELECTRON_BIN: wahl.programm,
      ROWBOAT_E2E_URL: url,
      ROWBOAT_E2E_TOKEN_DATEI: tokenDatei,
      VIBEMIND_ROWBOAT_RENDERER_DIST: path.resolve(DIST),
      ...(BILD ? { ROWBOAT_E2E_BILD: BILD } : {}),
      ...(BEWEIS !== null ? {
        BLATT_BEWEIS_BILDER: path.resolve(argument('bilder') || fs.mkdtempSync(path.join(os.tmpdir(), `vm-${BEWEIS}-bilder-`))),
        BLATT_BEWEIS_PRELOAD: path.resolve(argument('preload') || path.join(SERVER, '..', 'preload', 'dist', 'preload.js')),
      } : {}),
    };
    delete kindEnv.ELECTRON_RUN_AS_NODE;
    const kind = spawn(process.execPath, [beweis], { env: kindEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    kind.stdout.on('data', (c) => { for (const z of String(c).split(/\r?\n/)) if (z) zeile(z); });
    // Electron schreibt zu jedem abgelehnten invoke einen Stapel; nur die Kopfzeile kommt ins Log.
    kind.stderr.on('data', (c) => {
      for (const z of String(c).split(/\r?\n/)) {
        if (z.trim() && !/^\s+(at |code:|art:|status:|\}|\{)|^\s*\}$/.test(z)) kernLog.push(`[electron err] ${z}`);
      }
    });
    code = await new Promise((resolve) => kind.on('exit', (c) => resolve(c === null ? 1 : c)));
    return code;
  } finally {
    baumBeenden(kern);
    for (let i = 0; i < 20 && kern.exitCode === null && kern.signalCode === null; i += 1) await warte(250);
    zeile(`KERN gestoppt: ${kern.exitCode !== null || kern.signalCode !== null ? 'ja' : 'NEIN'}`);
    let geloescht = false;
    for (let i = 0; i < 10 && !geloescht; i += 1) {
      try {
        fs.rmSync(workdir, { recursive: true, force: true });
        geloescht = !fs.existsSync(workdir);
      } catch {
        await warte(500);
      }
    }
    zeile(`WORKDIR geloescht: ${geloescht ? 'ja' : 'NEIN'}`);
    zeile(`KERN-LOG (${kernLog.length} Zeilen):`);
    for (const z of kernLog) zeile(`  ${z.slice(0, 400)}`);
  }
}

main().then((c) => process.exit(c), (err) => { zeile(`FEHLER: ${err && err.message}`); process.exit(1); });
