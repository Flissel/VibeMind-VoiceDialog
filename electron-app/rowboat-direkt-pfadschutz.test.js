const assert = require('node:assert/strict');
const test = require('node:test');

const {
  ARBEITSORDNER, HEIMORDNER, entschaerfeFehler, entschaerfeFehlerFelder, entschaerfeText, erzeugePfadSchutz,
} = require('./rowboat-direkt-pfadschutz');

// Erfundene Pfade: kein echter Rechner, kein echter Name.
const POSIX_WURZEL = '/home/beispiel/rowboat';
const WIN_WURZEL = 'C:\\Users\\beispiel\\AppData\\Local\\Temp\\vm-rowboat-e2e-kern-abc123';

test('Marker sind neutrale Platzhalter', () => {
  assert.equal(ARBEITSORDNER, '<Arbeitsordner>');
  assert.equal(HEIMORDNER, '<Heimordner>');
});

// ---------- bekannte Wurzel ----------

test('POSIX: die bekannte Wurzel wird zu <Arbeitsordner>, der relative Rest bleibt', () => {
  const opts = { wurzeln: [POSIX_WURZEL] };
  assert.equal(
    entschaerfeText(`ENOENT: no such file or directory, open '${POSIX_WURZEL}/knowledge/fehlt.md'`, opts),
    "ENOENT: no such file or directory, open '<Arbeitsordner>/knowledge/fehlt.md'",
  );
  assert.equal(entschaerfeText(`scandir "${POSIX_WURZEL}/x" und ${POSIX_WURZEL}/y`, opts), 'scandir "<Arbeitsordner>/x" und <Arbeitsordner>/y');
  assert.equal(entschaerfeText(`file://${POSIX_WURZEL}/a.md`, opts), 'file://<Arbeitsordner>/a.md');
});

test('nur die Wurzel: ganze Meldung, Wurzel mit Schraegstrich am Ende, Wurzel am Satzende', () => {
  assert.equal(entschaerfeText(POSIX_WURZEL, { wurzeln: [POSIX_WURZEL] }), '<Arbeitsordner>');
  assert.equal(entschaerfeText(`Workdir: ${POSIX_WURZEL}.`, { wurzeln: [`${POSIX_WURZEL}/`] }), 'Workdir: <Arbeitsordner>.');
  assert.equal(entschaerfeText(`(${WIN_WURZEL})`, { wurzeln: [WIN_WURZEL] }), '(<Arbeitsordner>)');
});

test('Wurzel ausserhalb eines Heimordners wird nur ueber die bekannte Wurzel erkannt', () => {
  const text = "EACCES: permission denied, open '/srv/rowboat-daten/config/x.json'";
  assert.equal(entschaerfeText(text, { wurzeln: ['/srv/rowboat-daten'] }), "EACCES: permission denied, open '<Arbeitsordner>/config/x.json'");
  // Geschwister mit gleichem Anfang bleibt (keine halbe Ersetzung)
  assert.equal(entschaerfeText('/srv/rowboat-daten-alt/x', { wurzeln: ['/srv/rowboat-daten'] }), '/srv/rowboat-daten-alt/x');
});

test('Windows: bekannte Wurzel mit Backslash, Schraegstrich, JSON-Verdopplung und anderer Gross-/Kleinschreibung', () => {
  const opts = { wurzeln: [WIN_WURZEL] };
  assert.equal(
    entschaerfeText(`ENOENT: no such file or directory, open '${WIN_WURZEL}\\knowledge\\fehlt.md'`, opts),
    "ENOENT: no such file or directory, open '<Arbeitsordner>\\knowledge\\fehlt.md'",
  );
  assert.equal(entschaerfeText(`${WIN_WURZEL.replace(/\\/g, '/')}/a.md`, opts), '<Arbeitsordner>/a.md');
  assert.equal(entschaerfeText(JSON.stringify({ p: `${WIN_WURZEL}\\a.md` }), opts), '{"p":"<Arbeitsordner>\\\\a.md"}');
  assert.equal(entschaerfeText(`${WIN_WURZEL.toLowerCase()}\\a.md`, opts), '<Arbeitsordner>\\a.md');
});

test('Wurzeln, die alles treffen wuerden (/, C:\\, leer), werden nicht benutzt', () => {
  for (const w of ['/', 'C:\\', 'C:', '', '   ', null, 42]) {
    assert.equal(entschaerfeText('/var/log/x und C:\\Programme\\y', { wurzeln: [w] }), '/var/log/x und C:\\Programme\\y', String(w));
  }
});

// ---------- ohne bekannte Wurzel ----------

test('ohne bekannte Wurzel: Pfade bis .rowboat werden <Arbeitsordner>, Heimordner werden <Heimordner>', () => {
  assert.equal(entschaerfeText("open '/home/beispiel/.rowboat/knowledge/a.md'"), "open '<Arbeitsordner>/knowledge/a.md'");
  assert.equal(entschaerfeText("open '/root/.rowboat/config/x.json'"), "open '<Arbeitsordner>/config/x.json'");
  assert.equal(entschaerfeText('C:\\Users\\beispiel\\.rowboat\\knowledge\\a.md'), '<Arbeitsordner>\\knowledge\\a.md');
  assert.equal(entschaerfeText("open '/home/beispiel/projekte/x.txt'"), "open '<Heimordner>/projekte/x.txt'");
  assert.equal(entschaerfeText('stat /Users/beispiel/Desktop/x'), 'stat <Heimordner>/Desktop/x');
  assert.equal(entschaerfeText('cwd /root'), 'cwd <Heimordner>');
  assert.equal(entschaerfeText("mkdtemp 'C:\\Users\\beispiel\\AppData\\Local\\Temp\\vm-x'"), "mkdtemp '<Heimordner>\\AppData\\Local\\Temp\\vm-x'");
  assert.equal(entschaerfeText('c:/users/beispiel/a.txt'), '<Heimordner>/a.txt');
});

test('keine Fehltreffer: app://-Adressen, Netz-Adressen, workspace-relative Pfade, Woerter', () => {
  for (const text of [
    'app://workspace/knowledge/Notiz.md',
    'app://-/index.html',
    'app://home/beispiel/x',
    'https://beispiel.invalid/home/beispiel/x',
    'knowledge/home/beispiel.md',
    'knowledge/Users/beispiel/a.md',
    'home/beispiel/a.md',
    'Path outside workspace boundary',
    'Absolute paths are not allowed',
    'embed_unsupported: shell:openPath ist in VibeMind nicht verfuegbar',
    '/var/lib/x',
    '/tmp/x',
    '',
  ]) {
    assert.equal(entschaerfeText(text, { wurzeln: [POSIX_WURZEL] }), text, text);
  }
  assert.equal(entschaerfeText(undefined), '');
});

// ---------- Fehler ----------

test('entschaerfeFehler: Meldung und Stapel ohne Pfad; code, art, status und Klasse bleiben', () => {
  class EigenerFehler extends Error {}
  const err = new EigenerFehler(`ENOENT: no such file or directory, open '${POSIX_WURZEL}/knowledge/x.md'`);
  err.code = 'internal';
  err.art = 'server';
  err.status = 500;
  const aus = entschaerfeFehler(err, { wurzeln: [POSIX_WURZEL] });
  assert.ok(aus instanceof EigenerFehler);
  assert.equal(aus.message, "ENOENT: no such file or directory, open '<Arbeitsordner>/knowledge/x.md'");
  assert.ok(!String(aus.stack).includes(POSIX_WURZEL));
  assert.deepEqual([aus.code, aus.art, aus.status], ['internal', 'server', 500]);
  assert.equal(String(aus), "Error: ENOENT: no such file or directory, open '<Arbeitsordner>/knowledge/x.md'");
});

test('entschaerfeFehler: eingefrorener Fehler -> neuer Fehler mit denselben Feldern; Text -> Error; ohne Pfad unveraendert', () => {
  const kalt = Object.freeze(Object.assign(new Error(`open '${POSIX_WURZEL}/a'`), { code: 'x' }));
  const neu = entschaerfeFehler(kalt, { wurzeln: [POSIX_WURZEL] });
  assert.notEqual(neu, kalt);
  assert.equal(neu.message, "open '<Arbeitsordner>/a'");
  assert.equal(neu.code, 'x');
  const ausText = entschaerfeFehler(`kaputt in ${POSIX_WURZEL}/b`, { wurzeln: [POSIX_WURZEL] });
  assert.ok(ausText instanceof Error);
  assert.equal(ausText.message, 'kaputt in <Arbeitsordner>/b');
  const sauber = new Error('embed_unsupported: x');
  assert.equal(entschaerfeFehler(sauber, { wurzeln: [POSIX_WURZEL] }), sauber);
  assert.equal(sauber.message, 'embed_unsupported: x');
});

// ---------- error-Felder in Antworten und Ereignissen ----------

test('entschaerfeFehlerFelder: nur error-Felder (Text oder error.message), auch verschachtelt; Rest unberuehrt', () => {
  const opts = { wurzeln: [POSIX_WURZEL] };
  const antwort = { success: false, error: `EISDIR: ${POSIX_WURZEL}/knowledge`, pfad: `${POSIX_WURZEL}/knowledge` };
  assert.deepEqual(entschaerfeFehlerFelder(antwort, opts), {
    success: false, error: 'EISDIR: <Arbeitsordner>/knowledge', pfad: `${POSIX_WURZEL}/knowledge`,
  });
  assert.equal(antwort.error, `EISDIR: ${POSIX_WURZEL}/knowledge`, 'Eingabe nicht veraendert');
  const ereignis = { type: 'run-event', event: { type: 'error', error: { code: 'x', message: `open '${POSIX_WURZEL}/a'` } } };
  assert.deepEqual(entschaerfeFehlerFelder(ereignis, opts), {
    type: 'run-event', event: { type: 'error', error: { code: 'x', message: "open '<Arbeitsordner>/a'" } },
  });
  const liste = [{ path: 'a.md' }, { path: 'b.md', error: `stat ${POSIX_WURZEL}/b.md` }];
  assert.deepEqual(entschaerfeFehlerFelder(liste, opts), [{ path: 'a.md' }, { path: 'b.md', error: 'stat <Arbeitsordner>/b.md' }]);
});

test('entschaerfeFehlerFelder: Erfolgsantworten bleiben dasselbe Objekt (getRoot, Dateiinhalt, Listen, Werte)', () => {
  const opts = { wurzeln: [POSIX_WURZEL] };
  const faelle = [
    { root: POSIX_WURZEL },
    { data: `Inhalt mit ${POSIX_WURZEL}/a.md und "error": "${POSIX_WURZEL}"`, encoding: 'utf8' },
    [{ path: 'knowledge/a.md', kind: 'file' }, { path: 'knowledge/b', kind: 'dir' }],
    { success: true, filePath: `${POSIX_WURZEL}/x.png` },
    { error: null, ok: true },
    { error: 'kein Pfad drin' },
  ];
  for (const wert of faelle) assert.equal(entschaerfeFehlerFelder(wert, opts), wert);
  for (const wert of [null, undefined, 'text', 42, true]) assert.equal(entschaerfeFehlerFelder(wert, opts), wert);
  const buf = Buffer.from('x');
  assert.equal(entschaerfeFehlerFelder({ error: 'x', buf }, opts).buf, buf);
});

test('entschaerfeFehlerFelder: tiefe oder riesige Werte brechen nicht (Grenze)', () => {
  let tief = { error: `in ${POSIX_WURZEL}` };
  for (let i = 0; i < 200; i += 1) tief = { kind: tief };
  assert.doesNotThrow(() => entschaerfeFehlerFelder(tief, { wurzeln: [POSIX_WURZEL] }));
  const zyklisch = { a: 1 };
  zyklisch.selbst = zyklisch;
  assert.equal(entschaerfeFehlerFelder(zyklisch, { wurzeln: [POSIX_WURZEL] }), zyklisch);
});

// ---------- Schutz mit gemerkter Wurzel ----------

test('erzeugePfadSchutz: Wurzel einmal merken; text, fehler, felder benutzen sie; schlechte Wurzel wird ignoriert', () => {
  const schutz = erzeugePfadSchutz();
  assert.equal(schutz.wurzel(), null);
  assert.equal(schutz.text('/srv/kern/x'), '/srv/kern/x');
  schutz.setzeWurzel('/srv/kern');
  assert.equal(schutz.wurzel(), '/srv/kern');
  assert.equal(schutz.text("open '/srv/kern/x'"), "open '<Arbeitsordner>/x'");
  assert.equal(schutz.fehler(new Error('open /srv/kern/y')).message, 'open <Arbeitsordner>/y');
  assert.deepEqual(schutz.felder({ error: '/srv/kern/z' }), { error: '<Arbeitsordner>/z' });
  schutz.setzeWurzel('/');
  schutz.setzeWurzel(42);
  assert.equal(schutz.wurzel(), '/srv/kern', 'unbrauchbare Wurzel ersetzt die gute nicht');
});
