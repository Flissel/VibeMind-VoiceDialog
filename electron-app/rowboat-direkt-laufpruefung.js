/**
 * Laufpruefung fuer die Electron-Beweise des Direkt-Modus (tests-electron/rowboat-direkt-beweis.js,
 * rowboat-direkt-e2e.js und der Lauf rowboat-direkt-e2e-lauf.js).
 *
 * Hintergrund: Ohne ELECTRON_BIN loeste require('electron') ein fremdes, aelteres Electron aus einem uebergeordneten
 * node_modules auf; der Beweis lief dann mit falscher Version, scheiterte teilweise und hing beim Beenden. Deshalb:
 *   - die erwartete Hauptversion kommt aus electron-app/package.json (devDependencies bzw. dependencies `electron`);
 *     fehlt sie oder ist sie keine feste Version (z. B. `*`, `latest`, Bereich), schlaegt die Pruefung fehl
 *   - vor dem Start: Version neben dem Programm lesen (dist/version bzw. ../package.json des Pakets `electron`)
 *   - im gestarteten Electron: process.versions.electron gegen die erwartete Hauptversion
 *   - der Lauf selbst muss unter Node >= 22 laufen (der Wegwerf-Kern braucht fs.glob), nicht unter Electron
 * Bei jedem Fehlschlag: Abbruch mit ABBRUCH_CODE, kein Lauf.
 *
 * Die Pruefungen sind reine Funktionen; Dateizugriff (lesen) und Paketaufloesung (aufloesen) sind einspritzbar.
 */
const fs = require('node:fs');
const path = require('node:path');

const MIN_NODE_HAUPTVERSION = 22;
/** Exit-Code fuer „falsche Laufumgebung“ (1 = Pruefung gescheitert, 2 = Zeitlimit bleiben bei den Beweisen). */
const ABBRUCH_CODE = 3;

const VERSION_RE = /^\s*(?:[=^~v]|==)?\s*v?(\d+)(?:\.(?:\d+|[xX*]))?(?:\.(?:\d+|[xX*]))?(?:[-+][0-9A-Za-z.+-]*)?\s*$/;

/** Hauptversion aus '33.3.1', '^33.0.0', '~33.3', 'v33', '33.x', '33.3.1-beta.2'; sonst null (auch fuer Bereiche). */
function hauptversion(wert) {
  if (typeof wert !== 'string') return null;
  const m = VERSION_RE.exec(wert);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) ? n : null;
}

/** { ok, hauptversion, angabe, feld } oder { ok: false, meldung } aus dem Inhalt von electron-app/package.json. */
function erwarteteElectronHauptversion(pkg) {
  if (!pkg || typeof pkg !== 'object') {
    return { ok: false, meldung: 'electron-app/package.json fehlt oder ist kein Objekt' };
  }
  let feld = null;
  let angabe;
  for (const name of ['devDependencies', 'dependencies']) {
    const abschnitt = pkg[name];
    if (abschnitt && typeof abschnitt === 'object' && Object.prototype.hasOwnProperty.call(abschnitt, 'electron')) {
      feld = name;
      angabe = abschnitt.electron;
      break;
    }
  }
  if (!feld) {
    return { ok: false, meldung: 'electron-app/package.json nennt `electron` weder in devDependencies noch in dependencies' };
  }
  const haupt = hauptversion(angabe);
  if (haupt === null) {
    return { ok: false, meldung: `electron-app/package.json ${feld}.electron = ${JSON.stringify(angabe)} ist keine feste Version` };
  }
  return { ok: true, hauptversion: haupt, angabe, feld };
}

/** Vergleicht eine gefundene Electron-Version mit der erwarteten Hauptversion. */
function pruefeElectronVersion({ erwartet, gefunden, wo }) {
  const ort = wo ? ` (${wo})` : '';
  if (!Number.isSafeInteger(erwartet)) return { ok: false, meldung: 'erwartete Electron-Hauptversion unbekannt' };
  const haupt = hauptversion(gefunden);
  if (haupt === null) {
    return { ok: false, meldung: `Electron-Version ${JSON.stringify(gefunden === undefined ? null : gefunden)} unlesbar${ort}, erwartet ${erwartet}.x` };
  }
  if (haupt !== erwartet) {
    return {
      ok: false,
      meldung: `falsches Electron ${gefunden}${ort}, erwartet ${erwartet}.x laut electron-app/package.json; `
        + 'ELECTRON_BIN auf das passende Programm setzen (node_modules/electron/dist/…)',
    };
  }
  return { ok: true, meldung: `Electron ${gefunden}${ort} passt zu ${erwartet}.x` };
}

/** Der Lauf muss unter Node >= minNode laufen, nicht unter Electron (auch nicht mit ELECTRON_RUN_AS_NODE). */
function pruefeLaufUmgebung(versions, { minNode = MIN_NODE_HAUPTVERSION } = {}) {
  const v = versions && typeof versions === 'object' ? versions : {};
  if (v.electron) {
    return {
      ok: false,
      meldung: `der Lauf laeuft unter Electron ${v.electron} statt unter Node; mit node (>= ${minNode}) starten`,
    };
  }
  const haupt = hauptversion(v.node);
  if (haupt === null) return { ok: false, meldung: `Node-Version ${JSON.stringify(v.node === undefined ? null : v.node)} unlesbar` };
  if (haupt < minNode) {
    return { ok: false, meldung: `Node ${v.node} ist zu alt; der Wegwerf-Kern braucht Node >= ${minNode} (fs.glob)` };
  }
  return { ok: true, meldung: `Node ${v.node}` };
}

const leseText = (p) => fs.readFileSync(p, 'utf8');

/** Version des Electron-Programms aus <dir>/version oder <dir>/../package.json (Paket `electron`); sonst null. */
function leseElectronVersionNeben(programm, lesen = leseText) {
  if (typeof programm !== 'string' || !programm) return null;
  const ordner = path.dirname(programm);
  try {
    const v = String(lesen(path.join(ordner, 'version'))).trim();
    if (hauptversion(v) !== null) return v;
  } catch {
    // keine version-Datei
  }
  try {
    const pkg = JSON.parse(String(lesen(path.join(ordner, '..', 'package.json'))));
    if (pkg && pkg.name === 'electron' && hauptversion(pkg.version) !== null) return pkg.version;
  } catch {
    // kein Paket daneben
  }
  return null;
}

function lesePaket(appOrdner, lesen) {
  try {
    return { ok: true, pkg: JSON.parse(String(lesen(path.join(appOrdner, 'package.json')))) };
  } catch (err) {
    return { ok: false, meldung: `electron-app/package.json nicht lesbar: ${err && err.message}` };
  }
}

/**
 * Vor dem Start: welches Electron-Programm, und passt es?
 *   { ok: true, programm, quelle, version|null, erwartet, meldung }  version null = vorab nicht lesbar (das Kind prueft)
 *   { ok: false, meldung, erwartet? }
 */
function waehleElectron({ appOrdner, env = process.env, aufloesen = () => require('electron'), lesen = leseText } = {}) {
  const paket = lesePaket(appOrdner, lesen);
  if (!paket.ok) return { ok: false, meldung: paket.meldung };
  const soll = erwarteteElectronHauptversion(paket.pkg);
  if (!soll.ok) return { ok: false, meldung: soll.meldung };
  const erwartet = soll.hauptversion;

  let programm;
  let quelle;
  const ausEnv = env && typeof env.ELECTRON_BIN === 'string' ? env.ELECTRON_BIN.trim() : '';
  if (ausEnv) {
    programm = ausEnv;
    quelle = 'ELECTRON_BIN';
  } else {
    quelle = "require('electron')";
    try {
      programm = aufloesen();
    } catch (err) {
      return { ok: false, erwartet, meldung: `Electron nicht gefunden (${quelle}: ${err && err.message}); ELECTRON_BIN setzen` };
    }
    if (typeof programm !== 'string' || !programm) {
      return { ok: false, erwartet, meldung: `${quelle} lieferte keinen Programmpfad (unter Electron gestartet?); ELECTRON_BIN setzen` };
    }
  }

  const version = leseElectronVersionNeben(programm, lesen);
  if (version === null) {
    return {
      ok: true, programm, quelle, version: null, erwartet,
      meldung: `Version neben dem Programm nicht lesbar (${quelle}); das gestartete Electron prueft process.versions.electron`,
    };
  }
  const p = pruefeElectronVersion({ erwartet, gefunden: version, wo: quelle });
  return p.ok ? { ok: true, programm, quelle, version, erwartet, meldung: p.meldung } : { ok: false, erwartet, meldung: p.meldung };
}

/** Im gestarteten Electron: process.versions.electron gegen electron-app/package.json. */
function pruefeElectronImKind({ appOrdner, versions = process.versions, lesen = leseText } = {}) {
  const paket = lesePaket(appOrdner, lesen);
  if (!paket.ok) return { ok: false, meldung: paket.meldung };
  const soll = erwarteteElectronHauptversion(paket.pkg);
  if (!soll.ok) return { ok: false, meldung: soll.meldung };
  return pruefeElectronVersion({ erwartet: soll.hauptversion, gefunden: versions && versions.electron, wo: 'process.versions.electron' });
}

/** Abbruchzeile synchron schreiben (geht auch vor process.exit an einer Pipe nicht verloren). */
function schreibeAbbruch(text, fd = 1) {
  try {
    fs.writeSync(fd, `ABBRUCH: ${text}\n`);
  } catch {
    // Ausgabe nicht moeglich; der Exit-Code reicht
  }
}

module.exports = {
  ABBRUCH_CODE,
  MIN_NODE_HAUPTVERSION,
  erwarteteElectronHauptversion,
  hauptversion,
  leseElectronVersionNeben,
  pruefeElectronImKind,
  pruefeElectronVersion,
  pruefeLaufUmgebung,
  schreibeAbbruch,
  waehleElectron,
};
