const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  ANHANG_MAX, GESPERRTE_ENDUNGEN, KERN_VORSTUFE_HANDLER, VOICE_HANDLER,
  bereinigeName, erzeugeDateiKanaele, istGesperrt, markdownZuHtml, ordnePfadEin,
} = require('./rowboat-direkt-dateien');

const T = { timeout: 8000 };
const stillerLogger = { info() {}, warn() {}, error() {}, log() {} };
const WURZEL = '/srv/kern/arbeit';
const PLATTFORM = process.platform;

// ---------- Hilfen ----------

const basis = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-dateien-test-'));
test.after(() => fs.rmSync(basis, { recursive: true, force: true }));

let zaehler = 0;
function lokaleDatei(name, inhalt) {
  const ordner = path.join(basis, `quelle-${(zaehler += 1)}`);
  fs.mkdirSync(ordner, { recursive: true });
  const p = path.join(ordner, name);
  fs.writeFileSync(p, inhalt);
  return p;
}

function zielPfad(name) {
  const ordner = path.join(basis, `ziel-${(zaehler += 1)}`);
  fs.mkdirSync(ordner, { recursive: true });
  return path.join(ordner, name);
}

/** Falscher Kern: Workspace als Map relPfad -> Buffer, dazu Sitzungen und Turns; freigabe = ctx.lokalFreigegeben (P6). */
function falscherKern({ dateien = {}, ordner = [], fehler = {}, sitzungen = {}, turns = {}, freigabe = () => true } = {}) {
  const aufrufe = [];
  const daten = new Map(Object.entries(dateien).map(([k, v]) => [k, Buffer.from(v)]));
  const stat = (b) => ({ kind: 'file', size: b.length, mtimeMs: 1_700_000_000_000, ctimeMs: 1_700_000_000_000 });
  const rpc = async (kanal, args) => {
    aufrufe.push([kanal, args]);
    if (fehler[kanal]) throw fehler[kanal];
    switch (kanal) {
      case 'workspace:getRoot':
        return { root: WURZEL };
      case 'workspace:stat': {
        if (ordner.includes(args.path)) return { kind: 'dir', size: 0, mtimeMs: 1, ctimeMs: 1 };
        const b = daten.get(args.path);
        if (!b) throw Object.assign(new Error(`ENOENT ${args.path}`), { code: 'ENOENT' });
        return stat(b);
      }
      case 'workspace:readFile': {
        const b = daten.get(args.path);
        if (!b) throw Object.assign(new Error(`ENOENT ${args.path}`), { code: 'ENOENT' });
        const encoding = args.encoding || 'utf8';
        return { path: args.path, encoding, data: b.toString(encoding === 'base64' ? 'base64' : 'utf8'), stat: stat(b), etag: 'e1' };
      }
      case 'workspace:writeFile': {
        const b = Buffer.from(args.data, args.opts && args.opts.encoding === 'base64' ? 'base64' : 'utf8');
        daten.set(args.path, b);
        return { path: args.path, stat: stat(b), etag: 'e2' };
      }
      case 'sessions:get': {
        const s = sitzungen[args.sessionId];
        if (!s) throw new Error('Session not found');
        return s;
      }
      case 'sessions:getTurn':
        return { turnId: args.turnId, events: turns[args.turnId] || [] };
      default:
        throw new Error(`unerwarteter Kanal ${kanal}`);
    }
  };
  return { aufrufe, daten, ctx: Object.freeze({ verbindung: { rpc }, lokalFreigegeben: freigabe }), kanaele: () => aufrufe.map(([k]) => k) };
}

function falscherDialog(antworten = []) {
  const aufrufe = [];
  const naechste = () => (antworten.length ? antworten.shift() : { canceled: true, filePaths: [], filePath: undefined });
  return {
    aufrufe,
    showSaveDialog: async (...a) => { aufrufe.push(['save', ...a]); return naechste(); },
    showOpenDialog: async (...a) => { aufrufe.push(['open', ...a]); return naechste(); },
  };
}

function neu(extra = {}) {
  const geoeffnet = [];
  const dialog = extra.dialog || falscherDialog();
  const tempWurzel = path.join(basis, `temp-${(zaehler += 1)}`);
  let n = 0;
  const kanaele = erzeugeDateiKanaele({
    dialog,
    shell: { openPath: async (p) => { geoeffnet.push(p); return ''; } },
    tempVerzeichnis: () => tempWurzel,
    fenster: () => null,
    plattform: PLATTFORM,
    zufall: () => `id${(n += 1)}`,
    logger: stillerLogger,
    ...extra,
  });
  return { ...kanaele, dialog, geoeffnet, tempWurzel };
}

const fehlerVon = (p) => p.then(() => null, (e) => e);

// ---------- Aufbau ----------

test('Handler: genau die voice-Kanaele und die Kern-Vorstufe fuer beide Sende-Kanaele', T, () => {
  const k = neu();
  assert.deepEqual(Object.keys(k.voice).sort(), [...VOICE_HANDLER].sort());
  assert.deepEqual([...VOICE_HANDLER].sort(), [
    'dialog:openDirectory', 'export:note', 'runs:downloadLog', 'sessions:downloadLog', 'shell:openPath',
    'shell:previewFile', 'shell:readFileBase64', 'shell:releaseFilePreview', 'shell:showItemInFolder',
    'workspace:exportCopy', 'workspace:pickImage',
  ]);
  assert.deepEqual(Object.keys(k.kernVorstufe).sort(), ['sessions:sendMessage', 'sessions:sendOrQueueMessage']);
  assert.deepEqual([...KERN_VORSTUFE_HANDLER].sort(), ['sessions:sendMessage', 'sessions:sendOrQueueMessage']);
  assert.equal(typeof k.aufraeumen, 'function');
  assert.equal(ANHANG_MAX, 10 * 1024 * 1024, 'wie MAX_ATTACHMENT_SIZE im Renderer');
});

// ---------- Namen und Endungen ----------

test('bereinigeName: keine Trenner, kein .., keine Steuer- und Sonderzeichen, Laenge gedeckelt', T, () => {
  assert.equal(bereinigeName('bericht.pdf'), 'bericht.pdf');
  for (const roh of ['a/b.txt', 'a\\b.txt', '../../geheim.txt', '..\\..\\x.txt', 'a..b.txt', '..', '.', '...', 'x:y.txt',
    'a<b>c|d?e*"f.txt', 'zeile\nneu.txt', 'nul\u0000.txt', 'rechts\u202Efdp.exe', ' leer . ', '.versteckt']) {
    const n = bereinigeName(roh);
    assert.ok(n.length > 0 && n.length <= 120, `${JSON.stringify(roh)} -> ${n}`);
    assert.ok(!/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(n), `${JSON.stringify(roh)} -> ${n}`);
    assert.ok(!n.includes('..'), `${JSON.stringify(roh)} -> ${n}`);
    assert.ok(!n.startsWith('.') && !/[. ]$/.test(n), `${JSON.stringify(roh)} -> ${n}`);
  }
  assert.equal(bereinigeName(''), 'datei');
  assert.equal(bereinigeName('..'), 'datei');
  assert.equal(bereinigeName(42), 'datei');
  assert.equal(bereinigeName('CON.txt'), '_CON.txt', 'Windows-Geraetename');
  assert.equal(bereinigeName('lpt1'), '_lpt1');
  const lang = bereinigeName(`${'n'.repeat(500)}.xlsx`);
  assert.ok(lang.length <= 120 && lang.endsWith('.xlsx'), lang);
});

test('istGesperrt: jede geforderte Endung, gross/klein, mit Punkt oder Leerzeichen am Ende; Dokumente nicht', T, () => {
  const pflicht = ['exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'scr',
    'hta', 'lnk', 'url', 'reg', 'cpl', 'jar', 'appref-ms', 'application', 'gadget', 'pif', 'dll', 'sys', 'inf', 'scf'];
  for (const e of pflicht) {
    assert.ok(GESPERRTE_ENDUNGEN.includes(e), e);
    assert.equal(istGesperrt(`werkzeug.${e}`), true, e);
    assert.equal(istGesperrt(`WERKZEUG.${e.toUpperCase()}`), true, e);
    assert.equal(istGesperrt(`werkzeug.${e}.`), true, `${e} mit Punkt`);
    assert.equal(istGesperrt(`werkzeug.${e}  `), true, `${e} mit Leerzeichen`);
  }
  assert.equal(istGesperrt('rechnung.pdf.exe'), true);
  for (const ok of ['bericht.pdf', 'notiz.md', 'bild.PNG', 'tabelle.xlsx', 'ohne', 'daten.json', 'seite.html', 'x.exe.txt']) {
    assert.equal(istGesperrt(ok), false, ok);
  }
});

// ---------- Pfade einordnen ----------

test('ordnePfadEin (win32): Laufwerk = lokal, relativ und unter der Kernwurzel = Kern, sonst Fehler', T, async () => {
  const wurzel = async () => WURZEL;
  const o = (p) => ordnePfadEin(p, { plattform: 'win32', wurzel });
  assert.deepEqual(await o('C:\\Daten\\foto.png'), { art: 'lokal', pfad: 'C:\\Daten\\foto.png' });
  assert.deepEqual(await o('d:/Ablage/notiz.txt'), { art: 'lokal', pfad: 'd:/Ablage/notiz.txt' });
  assert.deepEqual(await o('uploads/abc/foto.png'), { art: 'kern', rel: 'uploads/abc/foto.png' });
  assert.deepEqual(await o('knowledge/Ideen/Plan.md'), { art: 'kern', rel: 'knowledge/Ideen/Plan.md' });
  assert.deepEqual(await o(`${WURZEL}/knowledge/Plan.md`), { art: 'kern', rel: 'knowledge/Plan.md' });
  const schlecht = ['', '   x\u0000', '/etc/passwd', `${WURZEL}`, '~/geheim.txt', '~', '\\\\server\\freigabe\\a.txt',
    '//server/freigabe/a.txt', '\\\\?\\C:\\a.txt', '\\\\.\\PhysicalDrive0', 'knowledge/../../x', '../x', 'C:relativ.txt',
    'C:\\ordner\\CON', 'C:\\ordner\\nul.txt', 'C:\\ordner\\a.txt:strom', 'https://example.invalid/a.pdf', 'file:///C:/a.txt',
    '\\nurwurzel.txt', 'x'.repeat(5000), null, 42, undefined];
  for (const p of schlecht) {
    const err = await fehlerVon(o(p));
    assert.ok(err instanceof Error, String(p).slice(0, 40));
    assert.equal(err.code, 'pfad_ungueltig', String(p).slice(0, 40));
  }
});

test('ordnePfadEin (linux/mac): absoluter Pfad ausserhalb der Kernwurzel = lokal, darunter = Kern; Geraete nein', T, async () => {
  const o = (p) => ordnePfadEin(p, { plattform: 'linux', wurzel: async () => WURZEL });
  assert.deepEqual(await o('/home/nutzer/foto.png'), { art: 'lokal', pfad: '/home/nutzer/foto.png' });
  assert.deepEqual(await o(`${WURZEL}/uploads/a/b.png`), { art: 'kern', rel: 'uploads/a/b.png' });
  for (const p of ['/dev/zero', '/proc/self/environ', '/sys/kernel/x']) {
    assert.equal((await fehlerVon(o(p))).code, 'pfad_ungueltig', p);
  }
  // ohne bekannte Wurzel bleibt ein absoluter Pfad lokal
  assert.deepEqual(await ordnePfadEin('/srv/x.txt', { plattform: 'darwin', wurzel: async () => null }), { art: 'lokal', pfad: '/srv/x.txt' });
});

// ---------- shell:readFileBase64 ----------

test('readFileBase64 lokal: Daten, MIME und Groesse wie im Original; kein rpc', T, async () => {
  const k = neu();
  const kern = falscherKern();
  const p = lokaleDatei('bild.png', Buffer.from([1, 2, 3, 4]));
  assert.deepEqual(await k.voice['shell:readFileBase64']({ path: p }, kern.ctx), {
    data: Buffer.from([1, 2, 3, 4]).toString('base64'), mimeType: 'image/png', size: 4,
  });
  const t = lokaleDatei('notiz.unbekannt', 'x');
  assert.equal((await k.voice['shell:readFileBase64']({ path: t }, kern.ctx)).mimeType, 'application/octet-stream');
  assert.deepEqual(kern.kanaele().filter((x) => x !== 'workspace:getRoot'), []);
});

test('readFileBase64 lokal: zu gross, Ordner, fehlend -> Fehler', T, async () => {
  const k = neu({ anhangMax: 8 });
  const kern = falscherKern();
  const gross = lokaleDatei('gross.txt', '123456789');
  assert.match((await fehlerVon(k.voice['shell:readFileBase64']({ path: gross }, kern.ctx))).message, /zu gro/i);
  const ordner = path.join(basis, `ordner-${(zaehler += 1)}`);
  fs.mkdirSync(ordner);
  assert.equal((await fehlerVon(k.voice['shell:readFileBase64']({ path: ordner }, kern.ctx))).code, 'keine_datei');
  assert.ok(await fehlerVon(k.voice['shell:readFileBase64']({ path: path.join(basis, 'gibt-es-nicht.png') }, kern.ctx)));
});

test('readFileBase64 Kern: workspace:stat plus workspace:readFile base64, Form wie im Original', T, async () => {
  const k = neu();
  const kern = falscherKern({ dateien: { 'uploads/a1/bild.jpg': Buffer.from('JPEGDATEN') }, ordner: ['uploads'] });
  assert.deepEqual(await k.voice['shell:readFileBase64']({ path: 'uploads/a1/bild.jpg' }, kern.ctx), {
    data: Buffer.from('JPEGDATEN').toString('base64'), mimeType: 'image/jpeg', size: 9,
  });
  assert.deepEqual(kern.aufrufe, [
    ['workspace:stat', { path: 'uploads/a1/bild.jpg' }],
    ['workspace:readFile', { path: 'uploads/a1/bild.jpg', encoding: 'base64' }],
  ]);
  // absoluter Kernpfad -> relativ
  const r = await k.voice['shell:readFileBase64']({ path: `${WURZEL}/uploads/a1/bild.jpg` }, kern.ctx);
  assert.equal(r.size, 9);
  assert.equal((await fehlerVon(k.voice['shell:readFileBase64']({ path: 'uploads' }, kern.ctx))).code, 'keine_datei');
  const klein = neu({ anhangMax: 4 });
  const zuGross = await fehlerVon(klein.voice['shell:readFileBase64']({ path: 'uploads/a1/bild.jpg' }, kern.ctx));
  assert.match(zuGross.message, /zu gro/i);
  assert.equal(kern.aufrufe.filter(([x]) => x === 'workspace:readFile').length, 2, 'zu gross: kein readFile');
});

// ---------- Anhaenge (sessions:sendMessage / sendOrQueueMessage) ----------

function nachricht(content) {
  return {
    sessionId: 'sitzung-1',
    input: { role: 'user', content, userMessageContext: { currentDateTime: '2026-01-02T03:04:05Z' } },
    config: { agent: { id: 'copilot' } },
  };
}

for (const kanal of ['sessions:sendMessage', 'sessions:sendOrQueueMessage']) {
  test(`${kanal}: lokaler Anhang wird hochgeladen und umgeschrieben, Kernpfade bleiben`, T, async () => {
    const k = neu();
    const kern = falscherKern();
    const lokal = lokaleDatei('Foto Urlaub.png', Buffer.from('PNGDATEN'));
    const args = nachricht([
      { type: 'attachment', path: 'knowledge/Plan.md', filename: 'Plan.md', mimeType: 'text/markdown' },
      { type: 'attachment', path: lokal, filename: 'Foto Urlaub.png', mimeType: 'image/png', size: 999 },
      { type: 'text', text: 'Schau mal' },
    ]);
    const vorher = JSON.stringify(args);
    const neuArgs = await k.kernVorstufe[kanal](args, kern.ctx);
    assert.equal(JSON.stringify(args), vorher, 'Eingabe nicht veraendert');
    const ziel = 'uploads/id1/Foto Urlaub.png';
    assert.deepEqual(kern.aufrufe.filter(([x]) => x === 'workspace:writeFile'), [[
      'workspace:writeFile',
      { path: ziel, data: Buffer.from('PNGDATEN').toString('base64'), opts: { encoding: 'base64', mkdirp: true } },
    ]]);
    assert.deepEqual(neuArgs.input.content, [
      { type: 'attachment', path: 'knowledge/Plan.md', filename: 'Plan.md', mimeType: 'text/markdown' },
      { type: 'attachment', path: ziel, filename: 'Foto Urlaub.png', mimeType: 'image/png', size: 8 },
      { type: 'text', text: 'Schau mal' },
    ]);
    assert.equal(neuArgs.sessionId, 'sitzung-1');
    assert.deepEqual(neuArgs.config, args.config);
    assert.deepEqual(neuArgs.input.userMessageContext, args.input.userMessageContext);
    assert.equal(kern.daten.get(ziel).toString(), 'PNGDATEN');
  });
}

test('Anhaenge: gleicher lokaler Pfad zweimal -> ein Upload; Text-Nachricht unveraendert; Name bereinigt', T, async () => {
  const k = neu();
  const kern = falscherKern();
  const lokal = lokaleDatei('a..b.txt', 'x');
  const r = await k.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: lokal, filename: 'a', mimeType: 'text/plain' },
    { type: 'attachment', path: lokal, filename: 'a', mimeType: 'text/plain' },
  ]), kern.ctx);
  assert.equal(kern.aufrufe.filter(([x]) => x === 'workspace:writeFile').length, 1);
  assert.equal(r.input.content[0].path, r.input.content[1].path);
  assert.ok(!r.input.content[0].path.slice('uploads/'.length).includes('..'), r.input.content[0].path);
  assert.match(r.input.content[0].path, /^uploads\/id1\/[^/\\]+$/);

  const text = nachricht('nur Text');
  assert.equal(await k.kernVorstufe['sessions:sendMessage'](text, kern.ctx), text);
  const ohne = nachricht([{ type: 'text', text: 'hallo' }]);
  assert.equal(await k.kernVorstufe['sessions:sendMessage'](ohne, kern.ctx), ohne);
  for (const kaputt of [undefined, null, {}, { input: null }]) {
    assert.equal(await k.kernVorstufe['sessions:sendMessage'](kaputt, kern.ctx), kaputt);
  }
});

test('Anhaenge: Upload scheitert -> klarer Fehler, kein lokaler Pfad in der Meldung, nichts gesendet', T, async () => {
  const k = neu();
  const kern = falscherKern({ fehler: { 'workspace:writeFile': Object.assign(new Error('Kern meldet Platte voll'), { code: 'server' }) } });
  const lokal = lokaleDatei('vertrag.pdf', 'PDF');
  const err = await fehlerVon(k.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: lokal, filename: 'vertrag.pdf', mimeType: 'application/pdf' },
  ]), kern.ctx));
  assert.ok(err instanceof Error);
  assert.equal(err.code, 'anhang_upload');
  assert.match(err.message, /vertrag\.pdf/);
  assert.match(err.message, /Platte voll/);
  assert.ok(!err.message.includes(basis), err.message);
  assert.ok(!kern.kanaele().some((x) => x.startsWith('sessions:')));
});

test('Anhaenge: zu gross oder unlesbar -> Fehler ohne Upload; Netzwerkpfad (win32) -> Fehler', T, async () => {
  const k = neu({ anhangMax: 3 });
  const kern = falscherKern();
  const gross = lokaleDatei('gross.bin', '12345');
  const e1 = await fehlerVon(k.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: gross, filename: 'gross.bin', mimeType: 'application/octet-stream' },
  ]), kern.ctx));
  assert.equal(e1.code, 'anhang_upload');
  assert.match(e1.message, /zu gro/i);
  const e2 = await fehlerVon(k.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: path.join(basis, 'fehlt.txt'), filename: 'fehlt.txt', mimeType: 'text/plain' },
  ]), kern.ctx));
  assert.equal(e2.code, 'anhang_upload');
  assert.equal(kern.aufrufe.filter(([x]) => x === 'workspace:writeFile').length, 0);

  const w = neu({ plattform: 'win32' });
  const e3 = await fehlerVon(w.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: '\\\\server\\freigabe\\a.txt', filename: 'a.txt', mimeType: 'text/plain' },
  ]), kern.ctx));
  assert.equal(e3.code, 'anhang_upload');
  // Kernpfade, die der Kern selbst pruefen soll (z. B. ~), gehen unveraendert durch
  const tilde = nachricht([{ type: 'attachment', path: '~/x.md', filename: 'x.md', mimeType: 'text/markdown' }]);
  assert.equal(await w.kernVorstufe['sessions:sendMessage'](tilde, kern.ctx), tilde);
});

// ---------- shell:openPath ----------

test('openPath: Kerndatei -> Download in <temp>/vibemind-rowboat/<sitzung>/<id>/, dann shell.openPath', T, async () => {
  const k = neu();
  const kern = falscherKern({ dateien: { 'berichte/Quartal 3.pdf': Buffer.from('%PDF-1.7') } });
  assert.deepEqual(await k.voice['shell:openPath']({ path: 'berichte/Quartal 3.pdf' }, kern.ctx), {});
  assert.equal(k.geoeffnet.length, 1);
  const datei = k.geoeffnet[0];
  assert.equal(datei, path.join(k.tempWurzel, 'vibemind-rowboat', 'id1', 'id2', 'Quartal 3.pdf'));
  assert.equal(fs.readFileSync(datei, 'utf8'), '%PDF-1.7');
  assert.equal(k.tempOrdner(), path.join(k.tempWurzel, 'vibemind-rowboat', 'id1'));
  // zweites Oeffnen: gleicher Sitzungsordner, eigener Unterordner
  await k.voice['shell:openPath']({ path: `${WURZEL}/berichte/Quartal 3.pdf` }, kern.ctx);
  assert.equal(k.geoeffnet[1], path.join(k.tempWurzel, 'vibemind-rowboat', 'id1', 'id3', 'Quartal 3.pdf'));
  // Aufraeumen beim Stopp
  await k.aufraeumen();
  assert.equal(fs.existsSync(path.join(k.tempWurzel, 'vibemind-rowboat', 'id1')), false);
  assert.equal(k.tempOrdner(), null);
});

test('openPath: ausfuehrbare und Skript-Typen werden nie geoeffnet und nicht einmal geladen', T, async () => {
  const dateien = {};
  for (const e of GESPERRTE_ENDUNGEN) dateien[`werkzeuge/setup.${e}`] = 'MZ';
  dateien['werkzeuge/Setup.EXE'] = 'MZ';
  dateien['werkzeuge/rechnung.pdf.exe'] = 'MZ';
  dateien['werkzeuge/punkt.exe.'] = 'MZ';
  dateien['werkzeuge/strom.txt:x.exe'] = 'MZ';
  const kern = falscherKern({ dateien });
  const k = neu();
  for (const rel of Object.keys(dateien)) {
    const err = await fehlerVon(k.voice['shell:openPath']({ path: rel }, kern.ctx));
    assert.ok(err instanceof Error, rel);
    assert.equal(err.code, 'typ_gesperrt', rel);
    assert.match(err.message, /nicht ge(ö|oe)ffnet/, rel);
  }
  assert.deepEqual(k.geoeffnet, []);
  assert.deepEqual(kern.kanaele(), [], 'gesperrt: kein stat, kein readFile');
  assert.equal(k.tempOrdner(), null, 'kein Temp-Ordner angelegt');
});

test('openPath: Ordner, lokale Pfade, Adressen, zu gross -> Fehler; Fehlertext von shell.openPath -> { error }', T, async () => {
  const kern = falscherKern({ dateien: { 'a/gross.pdf': '123456', 'a/b.txt': 'x' }, ordner: ['a'] });
  const k = neu({ downloadMax: 5 });
  assert.equal((await fehlerVon(k.voice['shell:openPath']({ path: 'a' }, kern.ctx))).code, 'keine_datei');
  assert.match((await fehlerVon(k.voice['shell:openPath']({ path: 'a/gross.pdf' }, kern.ctx))).message, /zu gro/i);
  const lokal = lokaleDatei('lokal.txt', 'x');
  assert.equal((await fehlerVon(k.voice['shell:openPath']({ path: lokal }, kern.ctx))).code, 'fern_lokal');
  for (const url of ['https://example.invalid/a.pdf', 'mailto:jemand@example.invalid', 'file:///C:/a.txt']) {
    assert.equal((await fehlerVon(k.voice['shell:openPath']({ path: url }, kern.ctx))).code, 'pfad_ungueltig', url);
  }
  assert.deepEqual(k.geoeffnet, []);
  const m = neu({ shell: { openPath: async () => 'Kein Programm fuer diesen Typ' } });
  assert.deepEqual(await m.voice['shell:openPath']({ path: 'a/b.txt' }, kern.ctx), { error: 'Kein Programm fuer diesen Typ' });
});

// ---------- shell:previewFile / releaseFilePreview ----------

test('previewFile: Kerndatei -> app://workspace-Adresse mit Form wie im Original, ohne Download', T, async () => {
  const k = neu();
  const kern = falscherKern({ dateien: { 'notizen/Mein Bericht ä.pdf': '%PDF' }, ordner: ['notizen'] });
  assert.deepEqual(await k.voice['shell:previewFile']({ path: 'notizen/Mein Bericht ä.pdf' }, kern.ctx), {
    url: 'app://workspace/notizen/Mein%20Bericht%20%C3%A4.pdf',
    path: 'notizen/Mein Bericht ä.pdf',
    name: 'Mein Bericht ä.pdf',
    size: 4,
    mtimeMs: 1_700_000_000_000,
  });
  const abs = await k.voice['shell:previewFile']({ path: `${WURZEL}/notizen/Mein Bericht ä.pdf` }, kern.ctx);
  assert.equal(abs.path, 'notizen/Mein Bericht ä.pdf');
  assert.ok(!kern.kanaele().includes('workspace:readFile'));
  assert.equal(k.tempOrdner(), null);
  assert.equal((await fehlerVon(k.voice['shell:previewFile']({ path: 'notizen' }, kern.ctx))).code, 'keine_datei');
  const lokal = lokaleDatei('x.txt', 'x');
  assert.equal((await fehlerVon(k.voice['shell:previewFile']({ path: lokal }, kern.ctx))).code, 'fern_lokal');
  assert.deepEqual(await k.voice['shell:releaseFilePreview']({ url: abs.url }, kern.ctx), { success: true });
  await assert.rejects(k.voice['shell:releaseFilePreview']({}, kern.ctx));
});

// ---------- showItemInFolder / openDirectory ----------

test('showItemInFolder und dialog:openDirectory: klarer Fehler „im Fern-Modus nicht verfuegbar“, kein Dialog', T, async () => {
  const k = neu();
  const kern = falscherKern();
  for (const [kanal, args] of [['shell:showItemInFolder', { path: 'a/b.pdf' }], ['dialog:openDirectory', { title: 'Ordner' }]]) {
    const err = await fehlerVon(k.voice[kanal](args, kern.ctx));
    assert.ok(err instanceof Error, kanal);
    assert.equal(err.code, 'fern_nicht_verfuegbar', kanal);
    assert.match(err.message, /im Fern-Modus nicht verfügbar/, kanal);
  }
  assert.deepEqual(k.dialog.aufrufe, []);
  assert.deepEqual(kern.aufrufe, []);
});

// ---------- sessions:downloadLog / runs:downloadLog ----------

test('sessions:downloadLog: Sitzung und Turns per RPC, Speichern-Dialog wie im Original, JSONL lokal', T, async () => {
  const ziel = zielPfad('log.jsonl.log');
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePath: ziel }]) });
  const kern = falscherKern({
    sitzungen: { 'sitzung-1': { sessionId: 'sitzung-1', turns: [{ turnId: 't1' }, { turnId: 't2' }] } },
    turns: { t1: [{ type: 'a', n: 1 }, { type: 'b' }], t2: [{ type: 'c' }] },
  });
  assert.deepEqual(await k.voice['sessions:downloadLog']({ sessionId: 'sitzung-1' }, kern.ctx), { success: true });
  assert.equal(fs.readFileSync(ziel, 'utf8'), '{"type":"a","n":1}\n{"type":"b"}\n{"type":"c"}\n');
  assert.deepEqual(k.dialog.aufrufe, [['save', {
    defaultPath: 'sitzung-1.jsonl.log',
    filters: [
      { name: 'Chat Log', extensions: ['log'] },
      { name: 'JSONL', extensions: ['jsonl'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  }]]);
  assert.deepEqual(kern.kanaele(), ['sessions:get', 'sessions:getTurn', 'sessions:getTurn']);
});

test('sessions:downloadLog: Abbruch -> { success:false }; Turn-Fehler -> { success:false, error }; unbekannte Sitzung wirft', T, async () => {
  const kern = falscherKern({ sitzungen: { s: { turns: [{ turnId: 't1' }] } } });
  const a = neu();
  assert.deepEqual(await a.voice['sessions:downloadLog']({ sessionId: 's' }, kern.ctx), { success: false });
  assert.ok(!kern.kanaele().includes('sessions:getTurn'));
  const kaputt = falscherKern({ sitzungen: { s: { turns: [{ turnId: 't1' }] } }, fehler: { 'sessions:getTurn': new Error('Turn weg') } });
  const b = neu({ dialog: falscherDialog([{ canceled: false, filePath: zielPfad('x.log') }]) });
  assert.deepEqual(await b.voice['sessions:downloadLog']({ sessionId: 's' }, kaputt.ctx), { success: false, error: 'Turn weg' });
  await assert.rejects(neu().voice['sessions:downloadLog']({ sessionId: 'gibt-es-nicht' }, kern.ctx), /Session not found/);
  await assert.rejects(neu().voice['sessions:downloadLog']({}, kern.ctx));
});

test('runs:downloadLog: runs/<id>.jsonl vom Kern; ungueltige Kennung ohne Dialog; Abbruch', T, async () => {
  const ziel = zielPfad('lauf.log');
  const kern = falscherKern({ dateien: { 'runs/lauf-7.jsonl': '{"x":1}\n' } });
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePath: ziel }]) });
  assert.deepEqual(await k.voice['runs:downloadLog']({ runId: 'lauf-7' }, kern.ctx), { success: true });
  assert.equal(fs.readFileSync(ziel, 'utf8'), '{"x":1}\n');
  assert.equal(k.dialog.aufrufe[0][1].defaultPath, 'lauf-7.jsonl.log');
  for (const runId of ['../x', 'a/b', 'a\\b', '..']) {
    const n = neu();
    assert.deepEqual(await n.voice['runs:downloadLog']({ runId }, kern.ctx), { success: false, error: 'Invalid run id' }, runId);
    assert.deepEqual(n.dialog.aufrufe, []);
  }
  assert.deepEqual(await neu().voice['runs:downloadLog']({ runId: 'lauf-7' }, kern.ctx), { success: false });
  const f = neu({ dialog: falscherDialog([{ canceled: false, filePath: zielPfad('y.log') }]) });
  const r = await f.voice['runs:downloadLog']({ runId: 'fehlt' }, kern.ctx);
  assert.equal(r.success, false);
  assert.match(r.error, /ENOENT/);
});

// ---------- export:note ----------

test('export:note md: Titel bereinigt wie im Original, Markdown aus den Argumenten lokal geschrieben', T, async () => {
  const ziel = zielPfad('notiz.md');
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePath: ziel }]) });
  const kern = falscherKern();
  assert.deepEqual(await k.voice['export:note']({ markdown: '# Titel\n\nText ä', format: 'md', title: 'a/b:c' }, kern.ctx), { success: true });
  assert.equal(fs.readFileSync(ziel, 'utf8'), '# Titel\n\nText ä');
  assert.deepEqual(k.dialog.aufrufe, [['save', { defaultPath: 'a-b-c.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }]]);
  assert.deepEqual(kern.aufrufe, []);
  assert.deepEqual(await neu().voice['export:note']({ markdown: 'x', format: 'md', title: '  ' }, kern.ctx), { success: false });
});

test('export:note pdf mit druckePdf; ohne druckePdf und docx -> { success:false, error } ohne Dialog', T, async () => {
  const ziel = zielPfad('notiz.pdf');
  const html = [];
  const k = neu({
    dialog: falscherDialog([{ canceled: false, filePath: ziel }]),
    druckePdf: async (h) => { html.push(h); return Buffer.from('%PDF-falsch'); },
  });
  assert.deepEqual(await k.voice['export:note']({ markdown: '# Kopf\n**fett**', format: 'pdf', title: 'Notiz' }, falscherKern().ctx), { success: true });
  assert.equal(fs.readFileSync(ziel, 'utf8'), '%PDF-falsch');
  assert.match(html[0], /<h1>Kopf<\/h1>/);
  assert.match(html[0], /<strong>fett<\/strong>/);
  assert.equal(k.dialog.aufrufe[0][1].defaultPath, 'Notiz.pdf');

  for (const [format, extra] of [['pdf', {}], ['docx', { druckePdf: async () => Buffer.from('x') }], ['odt', {}]]) {
    const n = neu(extra);
    const r = await n.voice['export:note']({ markdown: 'x', format, title: 't' }, falscherKern().ctx);
    assert.equal(r.success, false, format);
    assert.equal(typeof r.error, 'string', format);
    assert.deepEqual(n.dialog.aufrufe, [], format);
  }
});

test('markdownZuHtml: wie markdownToHtml im Original, Titel maskiert', T, () => {
  const h = markdownZuHtml('## Zwei\n- a\n- b\n[[Ordner/Notiz]] und [[x|Anzeige]] <b>', 'T<i>');
  assert.match(h, /<h2>Zwei<\/h2>/);
  assert.match(h, /<ul><li>a<\/li>\n<li>b<\/li>\n<\/ul>/);
  assert.match(h, /Notiz und Anzeige &lt;b&gt;/);
  assert.match(h, /<title>T&lt;i&gt;<\/title>/);
});

// ---------- workspace:exportCopy ----------

test('workspace:exportCopy: Speichern-Dialog mit Dateinamen, Inhalt vom Kern, lokal geschrieben', T, async () => {
  const ziel = zielPfad('kopie.pdf');
  const kern = falscherKern({ dateien: { 'berichte/q3.pdf': Buffer.from([0, 1, 2, 250]) } });
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePath: ziel }]) });
  assert.deepEqual(await k.voice['workspace:exportCopy']({ path: 'berichte/q3.pdf' }, kern.ctx), { saved: true, dest: ziel });
  assert.deepEqual([...fs.readFileSync(ziel)], [0, 1, 2, 250]);
  assert.deepEqual(k.dialog.aufrufe, [['save', { defaultPath: 'q3.pdf' }]]);
  assert.deepEqual(await neu().voice['workspace:exportCopy']({ path: 'berichte/q3.pdf' }, kern.ctx), { saved: false });
  const f = neu({ dialog: falscherDialog([{ canceled: false, filePath: zielPfad('z.pdf') }]) });
  const r = await f.voice['workspace:exportCopy']({ path: 'berichte/fehlt.pdf' }, kern.ctx);
  assert.equal(r.saved, false);
  assert.match(r.error, /ENOENT/);
  await assert.rejects(neu().voice['workspace:exportCopy']({ path: '../x' }, kern.ctx), (e) => e.code === 'pfad_ungueltig');
  await assert.rejects(neu().voice['workspace:exportCopy']({ path: lokaleDatei('l.txt', 'x') }, kern.ctx), (e) => e.code === 'fern_lokal');
});

// ---------- workspace:pickImage ----------

test('workspace:pickImage: Bilddialog wie im Original, lokal gelesen mit Grenze, Bytes zurueck, kein Upload', T, async () => {
  const bild = lokaleDatei('Skizze.PNG', Buffer.from([9, 8, 7]));
  const kern = falscherKern();
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePaths: [bild] }]) });
  assert.deepEqual(await k.voice['workspace:pickImage']({}, kern.ctx), {
    picked: true, name: 'Skizze.PNG', ext: 'png', dataBase64: Buffer.from([9, 8, 7]).toString('base64'),
  });
  assert.deepEqual(k.dialog.aufrufe, [['open', {
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tiff'] }],
  }]]);
  assert.deepEqual(kern.aufrufe, []);
  assert.deepEqual(await neu().voice['workspace:pickImage']({}, kern.ctx), { picked: false });
  const ohne = lokaleDatei('ohneendung', 'x');
  assert.deepEqual(await neu({ dialog: falscherDialog([{ canceled: false, filePaths: [ohne] }]) }).voice['workspace:pickImage']({}, kern.ctx),
    { picked: false, error: 'That file has no extension' });
  const gross = lokaleDatei('gross.png', '12345');
  const r = await neu({ anhangMax: 3, dialog: falscherDialog([{ canceled: false, filePaths: [gross] }]) }).voice['workspace:pickImage']({}, kern.ctx);
  assert.equal(r.picked, false);
  assert.match(r.error, /zu gro/i);
});

test('Dialoge haengen am Fenster, wenn es eins gibt', T, async () => {
  const fenster = { id: 1 };
  const ziel = zielPfad('f.md');
  const k = neu({ fenster: () => fenster, dialog: falscherDialog([{ canceled: false, filePath: ziel }]) });
  await k.voice['export:note']({ markdown: 'x', format: 'md', title: 't' }, falscherKern().ctx);
  assert.equal(k.dialog.aufrufe[0][1], fenster);
  assert.equal(k.dialog.aufrufe[0].length, 3);
});

// ---------- P6: lokale Pfade nur nach Freigabe (getPathForFile) ----------

test('readFileBase64 lokal: nicht ueber getPathForFile uebergebener Pfad wird mit klarem Fehler abgelehnt, nichts gelesen', T, async () => {
  const k = neu();
  const p = lokaleDatei('geheim.txt', 'NICHT LESEN');
  const gefragt = [];
  const nein = falscherKern({ freigabe: (x) => { gefragt.push(x); return false; } });
  const err = await fehlerVon(k.voice['shell:readFileBase64']({ path: p }, nein.ctx));
  assert.equal(err.code, 'lokal_nicht_freigegeben');
  assert.match(err.message, /nicht freigegeben/);
  assert.match(err.message, /geheim\.txt/);
  assert.ok(!err.message.includes(path.dirname(p)), 'Meldung nennt nur den Namen, nicht den Ordner');
  assert.deepEqual(gefragt, [p]);
  // ohne Freigabe-Funktion im ctx: ebenfalls abgelehnt (fail closed)
  const ohne = { verbindung: falscherKern().ctx.verbindung };
  assert.equal((await fehlerVon(k.voice['shell:readFileBase64']({ path: p }, ohne))).code, 'lokal_nicht_freigegeben');
  // nur true zaehlt
  const halb = falscherKern({ freigabe: () => 'ja' });
  assert.equal((await fehlerVon(k.voice['shell:readFileBase64']({ path: p }, halb.ctx))).code, 'lokal_nicht_freigegeben');
  // freigegeben: liest
  const ja = falscherKern({ freigabe: (x) => x === p });
  assert.equal((await k.voice['shell:readFileBase64']({ path: p }, ja.ctx)).size, 11);
});

test('readFileBase64 Kern: Kernpfade brauchen keine lokale Freigabe', T, async () => {
  const k = neu();
  const kern = falscherKern({ dateien: { 'notizen/a.md': 'x' }, freigabe: () => false });
  assert.equal((await k.voice['shell:readFileBase64']({ path: 'notizen/a.md' }, kern.ctx)).size, 1);
});

test('Anhang: nicht freigegebener lokaler Pfad -> Senden scheitert mit klarem Fehler, kein Upload, kein Senden', T, async () => {
  const k = neu();
  const p = lokaleDatei('fremd.png', 'PNG');
  const kern = falscherKern({ freigabe: () => false });
  const err = await fehlerVon(k.kernVorstufe['sessions:sendMessage'](nachricht([
    { type: 'attachment', path: p, filename: 'fremd.png', mimeType: 'image/png' },
  ]), kern.ctx));
  assert.equal(err.code, 'anhang_upload');
  assert.match(err.message, /nicht freigegeben/);
  assert.deepEqual(kern.aufrufe.filter(([x]) => x === 'workspace:writeFile'), []);
});

test('workspace:pickImage: Pfad aus dem eigenen Dialog des Hauptprozesses ist ohne Meldung erlaubt', T, async () => {
  const bild = lokaleDatei('Dialog.png', Buffer.from([1]));
  const kern = falscherKern({ freigabe: () => false });
  const k = neu({ dialog: falscherDialog([{ canceled: false, filePaths: [bild] }]) });
  assert.equal((await k.voice['workspace:pickImage']({}, kern.ctx)).picked, true);
});
