const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const {
  ABBRUCH_CODE, erwarteteElectronHauptversion, hauptversion, leseElectronVersionNeben, pruefeElectronImKind,
  pruefeElectronVersion, pruefeLaufUmgebung, waehleElectron,
} = require('./rowboat-direkt-laufpruefung');

/** Erfundenes Dateisystem: { pfad: text }; fehlt ein Pfad, wirft lesen wie fs (ENOENT). */
function dateien(inhalt) {
  const normal = new Map(Object.entries(inhalt).map(([p, t]) => [path.normalize(p), t]));
  return (p) => {
    const t = normal.get(path.normalize(p));
    if (t === undefined) {
      const err = new Error(`ENOENT: ${path.basename(p)}`);
      err.code = 'ENOENT';
      throw err;
    }
    return t;
  };
}

const APP = path.join(path.sep, 'erfunden', 'app');
const PKG = path.join(APP, 'package.json');
const PAKET_33 = JSON.stringify({ name: 'vibemind', devDependencies: { electron: '33.3.1' } });
const BIN_33 = path.join(path.sep, 'erfunden', 'nm', 'electron', 'dist', 'electron.exe');
const BIN_28 = path.join(path.sep, 'erfunden', 'alt', 'node_modules', 'electron', 'dist', 'electron.exe');
const neben = (bin, text) => ({ [path.join(path.dirname(bin), 'version')]: text });

// ---------- hauptversion ----------

test('hauptversion: feste Versionen und einfache Praefixe', () => {
  for (const [wert, soll] of [
    ['33.3.1', 33], ['^33.0.0', 33], ['~33.3', 33], ['v33', 33], ['33', 33], ['33.x', 33], ['=33.1.0', 33],
    ['33.3.1-beta.2', 33], [' 28.3.3\n', 28], ['22.11.0', 22],
  ]) {
    assert.equal(hauptversion(wert), soll, wert);
  }
});

test('hauptversion: Bereiche, Platzhalter und Unsinn ergeben null', () => {
  for (const wert of ['*', 'latest', '>=33', '33 || 34', '33.0.0 - 34', 'x', '', undefined, null, 33, {}]) {
    assert.equal(hauptversion(wert), null, String(wert));
  }
});

// ---------- erwartete Version ----------

test('erwarteteElectronHauptversion: devDependencies vor dependencies', () => {
  assert.deepEqual(erwarteteElectronHauptversion({ devDependencies: { electron: '33.3.1' }, dependencies: { electron: '30.0.0' } }),
    { ok: true, hauptversion: 33, angabe: '33.3.1', feld: 'devDependencies' });
  assert.deepEqual(erwarteteElectronHauptversion({ dependencies: { electron: '^31.2.0' } }),
    { ok: true, hauptversion: 31, angabe: '^31.2.0', feld: 'dependencies' });
});

test('erwarteteElectronHauptversion: fehlt oder unklar -> Fehlschlag mit Meldung', () => {
  for (const pkg of [null, 'text', {}, { devDependencies: { 'electron-builder': '24' } }, { devDependencies: { electron: '*' } },
    { devDependencies: { electron: 'latest' } }, { dependencies: { electron: '>=30' } }]) {
    const r = erwarteteElectronHauptversion(pkg);
    assert.equal(r.ok, false, JSON.stringify(pkg));
    assert.match(r.meldung, /package\.json/);
  }
});

// ---------- Versionsvergleich ----------

test('pruefeElectronVersion: gleiche Hauptversion ok, andere nicht', () => {
  assert.equal(pruefeElectronVersion({ erwartet: 33, gefunden: '33.3.1' }).ok, true);
  assert.equal(pruefeElectronVersion({ erwartet: 33, gefunden: '33.0.0-beta.1' }).ok, true);
  const falsch = pruefeElectronVersion({ erwartet: 33, gefunden: '28.3.3', wo: "require('electron')" });
  assert.equal(falsch.ok, false);
  assert.match(falsch.meldung, /falsches Electron 28\.3\.3 \(require\('electron'\)\), erwartet 33\.x/);
  assert.match(falsch.meldung, /ELECTRON_BIN/);
  assert.equal(pruefeElectronVersion({ erwartet: 33, gefunden: undefined }).ok, false);
  assert.equal(pruefeElectronVersion({ erwartet: 33, gefunden: 'kaputt' }).ok, false);
  assert.equal(pruefeElectronVersion({ erwartet: null, gefunden: '33.3.1' }).ok, false);
});

// ---------- Laufumgebung ----------

test('pruefeLaufUmgebung: Node >= 22 ok, aelteres Node und Electron nicht', () => {
  assert.equal(pruefeLaufUmgebung({ node: '24.1.0' }).ok, true);
  assert.equal(pruefeLaufUmgebung({ node: '22.0.0' }).ok, true);
  const alt = pruefeLaufUmgebung({ node: '20.18.1' });
  assert.equal(alt.ok, false);
  assert.match(alt.meldung, /Node 20\.18\.1 ist zu alt.*>= 22/);
  const unterElectron = pruefeLaufUmgebung({ node: '20.18.1', electron: '33.3.1' });
  assert.equal(unterElectron.ok, false);
  assert.match(unterElectron.meldung, /unter Electron 33\.3\.1 statt unter Node/);
  assert.equal(pruefeLaufUmgebung({ node: '24.1.0', electron: '33.3.1' }).ok, false, 'auch ELECTRON_RUN_AS_NODE gilt als Electron');
  assert.equal(pruefeLaufUmgebung({}).ok, false);
  assert.equal(pruefeLaufUmgebung(null).ok, false);
  assert.equal(pruefeLaufUmgebung({ node: '21.9.0' }, { minNode: 20 }).ok, true);
});

// ---------- Version neben dem Programm ----------

test('leseElectronVersionNeben: dist/version, sonst package.json des Pakets electron, sonst null', () => {
  assert.equal(leseElectronVersionNeben(BIN_33, dateien(neben(BIN_33, '33.3.1\n'))), '33.3.1');
  const ueberPaket = { [path.join(path.dirname(BIN_33), '..', 'package.json')]: JSON.stringify({ name: 'electron', version: '33.2.0' }) };
  assert.equal(leseElectronVersionNeben(BIN_33, dateien(ueberPaket)), '33.2.0');
  const fremdesPaket = { [path.join(path.dirname(BIN_33), '..', 'package.json')]: JSON.stringify({ name: 'anderes', version: '1.0.0' }) };
  assert.equal(leseElectronVersionNeben(BIN_33, dateien(fremdesPaket)), null);
  assert.equal(leseElectronVersionNeben(BIN_33, dateien({})), null);
  assert.equal(leseElectronVersionNeben('', dateien({})), null);
});

// ---------- Auswahl vor dem Start ----------

test('waehleElectron: ELECTRON_BIN mit passender Version', () => {
  const r = waehleElectron({
    appOrdner: APP,
    env: { ELECTRON_BIN: BIN_33 },
    aufloesen: () => { throw new Error('darf nicht aufgeloest werden'); },
    lesen: dateien({ [PKG]: PAKET_33, ...neben(BIN_33, '33.3.1') }),
  });
  assert.equal(r.ok, true);
  assert.equal(r.programm, BIN_33);
  assert.equal(r.quelle, 'ELECTRON_BIN');
  assert.equal(r.version, '33.3.1');
  assert.equal(r.erwartet, 33);
});

test("waehleElectron: require('electron') findet ein altes Electron -> Abbruch", () => {
  const r = waehleElectron({
    appOrdner: APP,
    env: {},
    aufloesen: () => BIN_28,
    lesen: dateien({ [PKG]: PAKET_33, ...neben(BIN_28, '28.3.3') }),
  });
  assert.equal(r.ok, false);
  assert.match(r.meldung, /falsches Electron 28\.3\.3 \(require\('electron'\)\), erwartet 33\.x/);
});

test('waehleElectron: falsches ELECTRON_BIN -> Abbruch', () => {
  const r = waehleElectron({
    appOrdner: APP,
    env: { ELECTRON_BIN: BIN_28 },
    lesen: dateien({ [PKG]: PAKET_33, ...neben(BIN_28, '28.3.3') }),
  });
  assert.equal(r.ok, false);
  assert.match(r.meldung, /\(ELECTRON_BIN\)/);
});

test('waehleElectron: Electron nicht aufloesbar oder kein Pfad -> Abbruch mit Hinweis', () => {
  const nichtDa = waehleElectron({
    appOrdner: APP, env: {}, aufloesen: () => { throw new Error("Cannot find module 'electron'"); }, lesen: dateien({ [PKG]: PAKET_33 }),
  });
  assert.equal(nichtDa.ok, false);
  assert.match(nichtDa.meldung, /Electron nicht gefunden.*ELECTRON_BIN setzen/);
  // Unter Electron liefert require('electron') die API statt eines Pfads
  const api = waehleElectron({ appOrdner: APP, env: {}, aufloesen: () => ({ app: {} }), lesen: dateien({ [PKG]: PAKET_33 }) });
  assert.equal(api.ok, false);
  assert.match(api.meldung, /keinen Programmpfad/);
});

test('waehleElectron: Version vorab nicht lesbar -> ok, das Kind prueft', () => {
  const r = waehleElectron({ appOrdner: APP, env: { ELECTRON_BIN: BIN_33 }, lesen: dateien({ [PKG]: PAKET_33 }) });
  assert.equal(r.ok, true);
  assert.equal(r.version, null);
  assert.match(r.meldung, /process\.versions\.electron/);
});

test('waehleElectron: package.json ohne feste Electron-Version -> Abbruch', () => {
  const ohne = waehleElectron({ appOrdner: APP, env: { ELECTRON_BIN: BIN_33 }, lesen: dateien({ [PKG]: JSON.stringify({ name: 'x' }) }) });
  assert.equal(ohne.ok, false);
  assert.match(ohne.meldung, /weder in devDependencies noch in dependencies/);
  const kaputt = waehleElectron({ appOrdner: APP, env: { ELECTRON_BIN: BIN_33 }, lesen: dateien({ [PKG]: '{kein json' }) });
  assert.equal(kaputt.ok, false);
  assert.match(kaputt.meldung, /nicht lesbar/);
  const fehlt = waehleElectron({ appOrdner: APP, env: { ELECTRON_BIN: BIN_33 }, lesen: dateien({}) });
  assert.equal(fehlt.ok, false);
});

// ---------- im Kind ----------

test('pruefeElectronImKind: process.versions.electron gegen package.json', () => {
  const lesen = dateien({ [PKG]: PAKET_33 });
  assert.equal(pruefeElectronImKind({ appOrdner: APP, versions: { electron: '33.3.1' }, lesen }).ok, true);
  const alt = pruefeElectronImKind({ appOrdner: APP, versions: { electron: '28.3.3' }, lesen });
  assert.equal(alt.ok, false);
  assert.match(alt.meldung, /falsches Electron 28\.3\.3 \(process\.versions\.electron\), erwartet 33\.x/);
  assert.equal(pruefeElectronImKind({ appOrdner: APP, versions: { node: '20.0.0' }, lesen }).ok, false);
});

test('echte package.json der App nennt eine feste Electron-Version', () => {
  const pkg = require('./package.json');
  const r = erwarteteElectronHauptversion(pkg);
  assert.equal(r.ok, true, r.meldung);
  assert.ok(r.hauptversion >= 28);
});

test('ABBRUCH_CODE ist ungleich 0, 1 und 2', () => {
  assert.ok(![0, 1, 2].includes(ABBRUCH_CODE));
});
