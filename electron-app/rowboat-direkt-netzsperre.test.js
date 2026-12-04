const assert = require('node:assert/strict');
const test = require('node:test');

const {
  PDF_ERWEITERUNG, anfrageErlaubt, erzeugeNetzSperre, herkunftFuerLog,
} = require('./rowboat-direkt-netzsperre');

function sammler() {
  const zeilen = [];
  return {
    zeilen,
    logger: { info: (z) => zeilen.push(z), warn: (z) => zeilen.push(z), error() {}, log: (z) => zeilen.push(z) },
  };
}

function uhr(start = 1_000_000) {
  let jetzt = start;
  return { jetzt: () => jetzt, vor: (ms) => { jetzt += ms; } };
}

// ---------- Entscheidung ----------

test('anfrageErlaubt: app, data, blob, about, devtools und die internen Seiten des PDF-Betrachters', () => {
  for (const url of [
    'app://-/index.html',
    'app://-/assets/index-abc.js',
    'app://workspace/knowledge/Notiz.md?v=3',
    'APP://-/index.html',
    'data:text/html;charset=utf-8,%3Cp%3Ex',
    'data:image/png;base64,AA',
    'blob:app://-/0b0c5e2a-1111-2222-3333-444455556666',
    'about:blank',
    'about:srcdoc',
    'devtools://devtools/bundled/inspector.html',
    `chrome-extension://${PDF_ERWEITERUNG}/index.html`,
    'chrome://resources/js/load_time_data.js',
  ]) {
    assert.equal(anfrageErlaubt(url), true, url);
  }
});

test('anfrageErlaubt: alles andere ist gesperrt – http(s), ws(s), file, ftp, unbekannte Schemas, Unlesbares', () => {
  for (const url of [
    'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500&display=swap',
    'https://fonts.gstatic.com/s/roboto/v30/x.woff2',
    'http://127.0.0.1:47111/rpc/workspace:stat',
    'http://localhost/',
    'ws://127.0.0.1:47111/events',
    'wss://beispiel.invalid/socket',
    'file:///C:/erfunden/geheim.txt',
    'file:///home/beispiel/rowboat/notiz.md',
    'ftp://beispiel.invalid/datei',
    'gopher://beispiel.invalid/',
    'filesystem:app://-/temporary/x',
    'javascript:alert(1)',
    'chrome-extension://andereerweiterungabcdefghijklmnop/x.js',
    'chrome://settings/',
    'chrome-untrusted://irgendwas/',
    'rowboat://open?x=1',
    'nicht eine adresse',
    '',
    undefined,
    null,
    42,
  ]) {
    assert.equal(anfrageErlaubt(url), false, String(url));
  }
});

test('herkunftFuerLog: nur Schema und Host (mit Port), nie Pfad, Query, Fragment oder Zugangsdaten', () => {
  assert.equal(herkunftFuerLog('https://fonts.googleapis.com/css2?family=Roboto&text=geheim#x'), 'https://fonts.googleapis.com');
  assert.equal(herkunftFuerLog('http://nutzer:passwort@beispiel.invalid:8080/a/b?c=d'), 'http://beispiel.invalid:8080');
  assert.equal(herkunftFuerLog('wss://beispiel.invalid/socket?token=abc'), 'wss://beispiel.invalid');
  assert.equal(herkunftFuerLog('file:///home/beispiel/rowboat/notiz.md'), 'file:');
  assert.equal(herkunftFuerLog('gopher://beispiel.invalid/1/geheim'), 'gopher:');
  assert.equal(herkunftFuerLog('nicht eine adresse'), 'unlesbar');
  assert.equal(herkunftFuerLog(undefined), 'unlesbar');
  assert.ok(herkunftFuerLog(`https://${'a'.repeat(300)}.invalid/`).length <= 100);
});

// ---------- Sperre mit Log ----------

test('Netzsperre: sperren() true fuer Fremdes, false fuer Erlaubtes; Erlaubtes wird nie geloggt', () => {
  const { zeilen, logger } = sammler();
  const sperre = erzeugeNetzSperre({ logger });
  assert.equal(sperre.sperren({ url: 'app://-/index.html', resourceType: 'mainFrame' }), false);
  assert.equal(sperre.sperren({ url: 'data:text/html,x', resourceType: 'mainFrame' }), false);
  assert.equal(sperre.sperren({ url: 'https://fonts.googleapis.com/css2?family=Roboto', resourceType: 'stylesheet' }), true);
  assert.equal(sperre.sperren({}), true, 'ohne Adresse: sperren');
  assert.equal(sperre.sperren(null), true);
  assert.equal(zeilen.length, 2);
});

test('Netzsperre: eine Zeile je Herkunft, nicht je Anfrage; ohne Query, ohne Pfad', () => {
  const { zeilen, logger } = sammler();
  const sperre = erzeugeNetzSperre({ logger });
  sperre.sperren({ url: 'https://fonts.googleapis.com/css2?family=Roboto:wght@400&display=swap' });
  sperre.sperren({ url: 'https://fonts.googleapis.com/css2?family=Roboto:wght@700&text=Geheimer%20Text' });
  sperre.sperren({ url: 'https://fonts.googleapis.com/icon?family=Material' });
  sperre.sperren({ url: 'https://fonts.gstatic.com/s/roboto/v30/geheim.woff2' });
  assert.equal(zeilen.length, 2, zeilen.join(' | '));
  assert.match(zeilen[0], /https:\/\/fonts\.googleapis\.com/);
  assert.match(zeilen[1], /https:\/\/fonts\.gstatic\.com/);
  for (const z of zeilen) {
    assert.ok(!z.includes('?'), z);
    assert.ok(!/family|Geheim|geheim|css2|woff2|roboto\//i.test(z), z);
    assert.ok(z.length < 200, z);
  }
  assert.deepEqual(sperre.gesperrt(), [
    { herkunft: 'https://fonts.googleapis.com', anzahl: 3 },
    { herkunft: 'https://fonts.gstatic.com', anzahl: 1 },
  ]);
});

test('Netzsperre: Ratenbegrenzung – hoechstens N Zeilen je Fenster, danach Sammelvermerk im naechsten Fenster', () => {
  const { zeilen, logger } = sammler();
  const u = uhr();
  const sperre = erzeugeNetzSperre({ logger, jetzt: u.jetzt, fensterMs: 60_000, maxZeilenJeFenster: 2 });
  for (const host of ['a', 'b', 'c', 'd', 'e']) sperre.sperren({ url: `https://${host}.beispiel.invalid/x?q=1` });
  assert.equal(zeilen.length, 2, 'nur zwei Zeilen im ersten Fenster');
  // gleiche Herkunft im neuen Fenster: keine neue Zeile
  u.vor(61_000);
  sperre.sperren({ url: 'https://a.beispiel.invalid/y' });
  assert.equal(zeilen.length, 2);
  // neue Herkunft im neuen Fenster: eine Zeile mit Vermerk der drei verschwiegenen
  sperre.sperren({ url: 'https://f.beispiel.invalid/z' });
  assert.equal(zeilen.length, 3);
  assert.match(zeilen[2], /f\.beispiel\.invalid/);
  assert.match(zeilen[2], /3 weitere/);
  // alle Herkuenfte sind trotzdem gezaehlt
  assert.equal(sperre.gesperrt().length, 6);
  assert.equal(sperre.gesperrt().find((x) => x.herkunft === 'https://a.beispiel.invalid').anzahl, 2);
});

test('Netzsperre: Obergrenze der gemerkten Herkuenfte; der Rest landet in einem Sammeleintrag', () => {
  const { logger } = sammler();
  const sperre = erzeugeNetzSperre({ logger, maxHerkuenfte: 3, maxZeilenJeFenster: 100 });
  for (let i = 0; i < 10; i += 1) sperre.sperren({ url: `https://h${i}.beispiel.invalid/` });
  const liste = sperre.gesperrt();
  assert.equal(liste.length, 4);
  assert.deepEqual(liste.at(-1), { herkunft: 'weitere', anzahl: 7 });
});

test('Netzsperre: ein kaputter Logger haelt die Sperre nicht auf', () => {
  const sperre = erzeugeNetzSperre({ logger: { warn() { throw new Error('kaputt'); } } });
  assert.equal(sperre.sperren({ url: 'https://beispiel.invalid/' }), true);
  assert.equal(sperre.sperren({ url: 'app://-/index.html' }), false);
});
