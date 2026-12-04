/**
 * Fern-Einstellungen fuer den Direkt-Modus: wo der Rowboat-Kern laeuft und mit welchem Owner-Token.
 *
 * Gleiches Format und gleicher Ort wie die Fern-Datei von spaces/rowboat/scripts/start_desktop.py
 * (vibemind-os): eine UTF-8-JSON-Datei mit den Schluesseln "url" und "token".
 *   Ort: $VIBEMIND_ROWBOAT_FERN_DATEI, sonst $ROWBOAT_FERN_DATEI (wie start_desktop.py),
 *        sonst <LOCALAPPDATA | ~/AppData/Local>/VibeMind/rowboat-fern.json.
 * Fehlt die Datei, gibt es kein Fern-Ziel (null), wie in start_desktop.py.
 * Unbrauchbarer Inhalt wirft RowboatFernKonfigFehler. Die Meldung nennt nie den Token und nie den
 * Dateiinhalt (JSON.parse zitiert Inhalt in seiner Meldung, darum wird sie nicht weitergegeben).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FERN_DATEI_ENV = 'VIBEMIND_ROWBOAT_FERN_DATEI';
const FERN_DATEI_ENV_ROWBOAT = 'ROWBOAT_FERN_DATEI';

class RowboatFernKonfigFehler extends Error {
  constructor(message) {
    super(message);
    this.name = 'RowboatFernKonfigFehler';
  }
}

function fernDateiPfad(env = process.env, homedir = os.homedir) {
  if (env[FERN_DATEI_ENV]) return env[FERN_DATEI_ENV];
  if (env[FERN_DATEI_ENV_ROWBOAT]) return env[FERN_DATEI_ENV_ROWBOAT];
  const basis = env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  return path.join(basis, 'VibeMind', 'rowboat-fern.json');
}

function dekodiere(buf, datei) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    throw new RowboatFernKonfigFehler(`Die Fern-Datei ${datei} ist nicht als UTF-8 lesbar `
      + '(z.B. UTF-16 von PowerShell 5 Out-File; als UTF-8 speichern)');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new RowboatFernKonfigFehler(`Die Fern-Datei ${datei} ist nicht als UTF-8 lesbar (als UTF-8 speichern)`);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function pruefeUrl(roh, datei) {
  const url = roh.trim();
  if (!/^https?:\/\//.test(url)) {
    throw new RowboatFernKonfigFehler(`Fern-Datei ${datei}: url muss mit http:// oder https:// beginnen`);
  }
  if (/\s/.test(url)) throw new RowboatFernKonfigFehler(`Fern-Datei ${datei}: url darf keine Leerzeichen enthalten`);
  let teile;
  try {
    teile = new URL(url);
  } catch {
    throw new RowboatFernKonfigFehler(`Fern-Datei ${datei}: url ist ungueltig`);
  }
  if (!teile.hostname) throw new RowboatFernKonfigFehler(`Fern-Datei ${datei}: url braucht einen Host`);
  if (teile.username || teile.password) {
    throw new RowboatFernKonfigFehler(`Fern-Datei ${datei}: url darf keine Zugangsdaten enthalten (Token gehoert in token)`);
  }
  return url.replace(/\/+$/, '');
}

/**
 * Laedt { baseUrl, token } aus der Fern-Datei; null, wenn sie fehlt.
 * @param {{ datei?: string, env?: object, readFileSync?: Function }} [opts]
 */
function ladeFernKonfig({ datei, env = process.env, readFileSync = fs.readFileSync } = {}) {
  const pfad = datei || fernDateiPfad(env);
  let buf;
  try {
    buf = readFileSync(pfad);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw new RowboatFernKonfigFehler(`Fern-Datei ${pfad} nicht lesbar (${(err && err.code) || 'Fehler'})`);
  }
  const text = dekodiere(buf, pfad);
  let daten;
  try {
    daten = JSON.parse(text);
  } catch {
    throw new RowboatFernKonfigFehler(`Fern-Datei ${pfad} ist kein gueltiges JSON`);
  }
  const istObjekt = daten !== null && typeof daten === 'object' && !Array.isArray(daten);
  const url = istObjekt ? daten.url : undefined;
  const token = istObjekt ? daten.token : undefined;
  if (typeof url !== 'string' || typeof token !== 'string' || !url.trim() || !token.trim()) {
    throw new RowboatFernKonfigFehler(`Fern-Datei ${pfad} braucht die Schluessel "url" und "token" (Text)`);
  }
  return { baseUrl: pruefeUrl(url, pfad), token: token.trim() };
}

module.exports = { FERN_DATEI_ENV, RowboatFernKonfigFehler, fernDateiPfad, ladeFernKonfig };
