// EyeTerm-Kalibrierung: die Ansicht "Punkt n/9" muss wieder weggehen (Lauf 44).
// Esc, Karte schliessen, Stopp und ein Status "laeuft nicht" beenden sie. Erfundene Werte.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const KA = require('./renderer/kalibrier-ansicht');
const EyeTermManager = require('./eyeterm-manager');

const read = (...teile) => fs.readFileSync(path.join(__dirname, ...teile), 'utf8');

/** Kleines Dokument: nur was die Ansicht braucht. */
function dokument() {
  const knoten = (tag) => ({
    tag, children: [], style: {}, className: '', textContent: '',
    _klassen: new Set(),
    get firstChild() { return this.children[0] || null; },
    appendChild(k) { this.children.push(k); return k; },
    removeChild(k) { this.children.splice(this.children.indexOf(k), 1); return k; },
    get classList() {
      const s = this._klassen;
      return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) };
    },
  });
  const ansicht = knoten('div');
  return { ansicht, getElementById: (id) => (id === KA.ID ? ansicht : null), createElement: knoten };
}

function taste(key) {
  return { key, verhindert: false, gestoppt: false,
    preventDefault() { this.verhindert = true; }, stopPropagation() { this.gestoppt = true; } };
}

const ZIEL = { type: 'calibration_target', x: 120, y: 80, index: 0, total: 9 };

test('Ziel zeigt nur Text: Punkt n/9, wohin schauen, Esc (kein Punkt an falscher Stelle)', () => {
  const doc = dokument();
  assert.equal(KA.zeige(doc, ZIEL), true);
  assert.equal(KA.aktiv(doc), true);
  assert.equal(doc.ansicht.children.length, 1);
  const [info] = doc.ansicht.children;
  assert.equal(info.className, 'calibration-info');
  assert.match(info.textContent, /Punkt 1\/9 – schau auf den orangen Punkt \(Esc bricht ab\)/);
});

test('Esc nimmt die Ansicht weg und bittet Python um Abbruch', () => {
  const doc = dokument();
  KA.zeige(doc, ZIEL);
  const gesendet = [];
  const e = taste('Escape');
  assert.equal(KA.escape(doc, e, (m) => gesendet.push(m)), true);
  assert.equal(KA.aktiv(doc), false);
  assert.equal(doc.ansicht.children.length, 0);
  assert.deepEqual(gesendet, [{ type: 'eyeterm_calibrate_cancel' }]);
  assert.ok(e.verhindert && e.gestoppt, 'Szene bekommt Esc nicht (verliesse sonst die Blase)');
});

test('Esc ohne Ansicht und andere Tasten tun nichts', () => {
  const doc = dokument();
  const gesendet = [];
  const e = taste('Escape');
  assert.equal(KA.escape(doc, e, (m) => gesendet.push(m)), false);
  assert.equal(e.verhindert, false);
  KA.zeige(doc, ZIEL);
  assert.equal(KA.escape(doc, taste('Enter'), (m) => gesendet.push(m)), false);
  assert.equal(KA.aktiv(doc), true);
  assert.deepEqual(gesendet, []);
});

test('Status "laeuft nicht" oder "kalibriert nicht" nimmt die Ansicht weg', () => {
  for (const status of ['stopped', 'not_running', 'error', 'disabled']) {
    const doc = dokument();
    KA.zeige(doc, ZIEL);
    assert.equal(KA.status(doc, { type: 'eyeterm_status', status }), true, status);
    assert.equal(KA.aktiv(doc), false, status);
  }
  const doc = dokument();
  KA.zeige(doc, ZIEL);
  KA.status(doc, { type: 'eyeterm_status', status: 'running', kalibrierung_aktiv: true });
  assert.equal(KA.aktiv(doc), true, 'laufende Kalibrierung bleibt');
  KA.status(doc, { type: 'eyeterm_status', status: 'started' });
  assert.equal(KA.aktiv(doc), true, 'Start ohne Angabe aendert nichts');
  KA.status(doc, { type: 'eyeterm_status', status: 'running', kalibrierung_aktiv: false });
  assert.equal(KA.aktiv(doc), false);
});

test('Karte schliessen ruft onHide (main.js beendet damit die Kalibrierung)', () => {
  const gerufen = [];
  class View { constructor() { this.webContents = { loadURL: async () => {}, on() {} }; } setBounds() {} }
  const fenster = { on() {}, addBrowserView() {}, removeBrowserView() {},
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }) };
  const e = new EyeTermManager(fenster, { BrowserView: View, env: { EYETERM_ENABLED: '1' },
    onHide: () => gerufen.push('zu') });
  e.toggle();
  assert.deepEqual(gerufen, []);
  e.toggle();
  assert.deepEqual(gerufen, ['zu']);
});

test('Karte: Knopf wird waehrend der Kalibrierung zu "Abbrechen", Esc bricht ab', () => {
  const html = new EyeTermManager(null, { BrowserView: class {}, env: { EYETERM_ENABLED: '1' } })._getHTML();
  assert.match(html, /kalibriert \? 'Abbrechen' : 'Kalibrieren'/);
  assert.match(html, /kalibriert \? api\.calibrateCancel\(\) : api\.calibrate\(\)/);
  assert.match(html, /e\.key === 'Escape' && kalibriert\) \{ await api\.calibrateCancel\(\)/);
  assert.match(html, /else if \(s\.hinweis\) text = String\(s\.hinweis\)/);
});

test('Kein globales Kuerzel startet die Kalibrierung (Strg+Umschalt+C gehoert wieder den Programmen)', () => {
  const main = read('main.js');
  assert.ok(!/globalShortcut\.register\('CommandOrControl\+Shift\+C'/.test(main));
  assert.equal((main.match(/type: 'eyeterm_calibrate' \}/g) || []).length, 1, 'nur die Karte (eyeterm:calibrate)');
});

test('Verdrahtung: Vorlader, main.js und Seite', () => {
  assert.match(read('eyeterm-preload.js'), /calibrateCancel: \(\) => ipcRenderer\.invoke\('eyeterm:calibrate-cancel'\)/);
  const main = read('main.js');
  assert.match(main, /onHide: \(\) => sendToPython\(\{ type: 'eyeterm_calibrate_cancel' \}\)/);
  assert.match(main, /'eyeterm:calibrate-cancel',\s*eyetermRpc\('eyeterm_calibrate_cancel', 'eyeterm_calibrate_cancel_result'/);
  const seite = read('renderer', 'index.html');
  assert.match(seite, /<script defer src="kalibrier-ansicht\.js"><\/script>/);
  assert.match(seite, /case 'eyeterm_status':\s*if \(window\.KalibrierAnsicht\) window\.KalibrierAnsicht\.status\(document, message\)/);
  assert.match(seite, /window\.KalibrierAnsicht\.escape\(document, e,/);
  assert.ok(!seite.includes("calOverlay"), 'alte doppelte Ansicht-Logik ist weg');
});
