const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { FERN_DATEI_ENV, RowboatFernKonfigFehler, fernDateiPfad, ladeFernKonfig } = require('./rowboat-direkt-konfig');

// Erfundene Werte. Kein echter Kern, kein echtes Token.
const TOKEN = 'tok_TEST_GEHEIM_123';
const URL_OK = 'http://kern.beispiel.test:4711';

function tempDatei(inhalt) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-fern-test-'));
  const datei = path.join(dir, 'rowboat-fern.json');
  fs.writeFileSync(datei, inhalt);
  return datei;
}

function fehlerVon(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  assert.fail('kein Fehler geworfen');
}

function pruefeFehler(err) {
  assert.ok(err instanceof RowboatFernKonfigFehler, `falscher Fehlertyp: ${err && err.name}`);
  assert.ok(!String(err.message).includes(TOKEN), `Token in Meldung: ${err.message}`);
  assert.ok(!String(err.stack).includes(TOKEN), 'Token im Stack');
  assert.ok(!String(err).includes(TOKEN), 'Token in toString');
  assert.equal(err.cause, undefined, 'keine Ursache mit Rohinhalt');
}

test('Pfad: VIBEMIND_ROWBOAT_FERN_DATEI gewinnt', () => {
  assert.equal(FERN_DATEI_ENV, 'VIBEMIND_ROWBOAT_FERN_DATEI');
  const pfad = fernDateiPfad({ VIBEMIND_ROWBOAT_FERN_DATEI: path.join('X:', 'beispiel', 'a.json'), ROWBOAT_FERN_DATEI: path.join('X:', 'beispiel', 'b.json'), LOCALAPPDATA: path.join('X:', 'lokal') });
  assert.equal(pfad, path.join('X:', 'beispiel', 'a.json'));
});

test('Pfad: ohne eigene Variable gilt ROWBOAT_FERN_DATEI wie in start_desktop.py', () => {
  const pfad = fernDateiPfad({ ROWBOAT_FERN_DATEI: path.join('X:', 'beispiel', 'b.json'), LOCALAPPDATA: path.join('X:', 'lokal') });
  assert.equal(pfad, path.join('X:', 'beispiel', 'b.json'));
});

test('Pfad: Standard ist LOCALAPPDATA/VibeMind/rowboat-fern.json', () => {
  assert.equal(fernDateiPfad({ LOCALAPPDATA: path.join('X:', 'lokal') }), path.join('X:', 'lokal', 'VibeMind', 'rowboat-fern.json'));
});

test('Pfad: ohne LOCALAPPDATA gilt <home>/AppData/Local', () => {
  assert.equal(fernDateiPfad({}, () => path.join('X:', 'heim')), path.join('X:', 'heim', 'AppData', 'Local', 'VibeMind', 'rowboat-fern.json'));
});

test('fehlende Datei ergibt null (kein Fern-Ziel), wie start_desktop.py', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-fern-test-'));
  assert.equal(ladeFernKonfig({ datei: path.join(dir, 'gibt-es-nicht.json') }), null);
});

test('gueltige Datei: url und token, getrimmt, ohne Schraegstrich am Ende', () => {
  const datei = tempDatei(JSON.stringify({ url: `  ${URL_OK}/ `, token: `  ${TOKEN}\n` }));
  assert.deepEqual(ladeFernKonfig({ datei }), { baseUrl: URL_OK, token: TOKEN });
});

test('Datei wird ueber die Umgebungsvariable gefunden', () => {
  const datei = tempDatei(JSON.stringify({ url: URL_OK, token: TOKEN }));
  assert.deepEqual(ladeFernKonfig({ env: { VIBEMIND_ROWBOAT_FERN_DATEI: datei } }), { baseUrl: URL_OK, token: TOKEN });
});

test('UTF-8 mit BOM wird gelesen, https geht auch', () => {
  const datei = tempDatei(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ url: 'https://kern.beispiel.test', token: TOKEN }))]));
  assert.deepEqual(ladeFernKonfig({ datei }), { baseUrl: 'https://kern.beispiel.test', token: TOKEN });
});

test('UTF-16 (PowerShell 5) ergibt einen klaren Hinweis', () => {
  const text = JSON.stringify({ url: URL_OK, token: TOKEN });
  const datei = tempDatei(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  const err = fehlerVon(() => ladeFernKonfig({ datei }));
  pruefeFehler(err);
  assert.match(err.message, /UTF-8/);
});

test('kaputtes JSON: Meldung ohne Dateiinhalt (JSON.parse wuerde ihn zitieren)', () => {
  const datei = tempDatei(`{"url": "${URL_OK}", "token": "${TOKEN}" kaputt`);
  const err = fehlerVon(() => ladeFernKonfig({ datei }));
  pruefeFehler(err);
  assert.match(err.message, /kein gueltiges JSON/);
});

for (const [name, inhalt] of [
  ['url fehlt', { token: TOKEN }],
  ['token fehlt', { url: URL_OK }],
  ['token leer', { url: URL_OK, token: '   ' }],
  ['token keine Zeichenkette', { url: URL_OK, token: 123 }],
  ['url keine Zeichenkette', { url: ['x'], token: TOKEN }],
  ['kein Objekt', [URL_OK, TOKEN]],
]) {
  test(`fehlende oder falsche Werte (${name}) -> klarer Fehler ohne Token`, () => {
    const datei = tempDatei(JSON.stringify(inhalt));
    const err = fehlerVon(() => ladeFernKonfig({ datei }));
    pruefeFehler(err);
    assert.match(err.message, /"url" und "token"/);
  });
}

for (const [name, url, muster] of [
  ['kein http(s)', 'ftp://kern.beispiel.test', /http:\/\/ oder https:\/\//],
  ['ws statt http', 'ws://kern.beispiel.test', /http:\/\/ oder https:\/\//],
  ['Leerzeichen', 'http://kern beispiel.test', /Leerzeichen/],
  ['ungueltiger Port', 'http://kern.beispiel.test:99999', /ungueltig/],
  ['kein Host', 'http://', /ungueltig|Host/],
  ['Zugangsdaten in der url', `http://nutzer:${TOKEN}@kern.beispiel.test`, /Zugangsdaten/],
]) {
  test(`url ${name} -> klarer Fehler ohne Token`, () => {
    const datei = tempDatei(JSON.stringify({ url, token: TOKEN }));
    const err = fehlerVon(() => ladeFernKonfig({ datei }));
    pruefeFehler(err);
    assert.match(err.message, muster);
  });
}

test('Lesefehler (z.B. Ordner statt Datei) -> klarer Fehler', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-fern-test-'));
  const err = fehlerVon(() => ladeFernKonfig({ datei: dir }));
  pruefeFehler(err);
  assert.match(err.message, /nicht lesbar/);
});
