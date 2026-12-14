/**
 * Custom spaces: up to three extra spaces named in a file that another service writes.
 *
 * The file is read at start and again whenever it changes (custom-spaces-watch.js, reloadCustomSpaces in
 * external-spaces.js), and its content is not trusted: every entry is checked and the space object is
 * built field by field from exactly seven values (id, label, icon, color, url, the optional fassung, a
 * version text, and the optional org, the short name of the brand the space belongs to; both stay in the
 * main process). Nothing else of the entry is looked at, so a page of a
 * custom space can never get a preload, a key, a local page or a place of its own choosing.
 * A custom space is shown like an external one, with the same limits: its own partition, no
 * preload, no node, and its view stays on its own origin (ExternalSpaceManager).
 */
const fs = require('node:fs');
const path = require('node:path');
const { KURZNAME } = require('./marken');

/** A file larger than this (256 KB; the writer stays below 200 KB) is rejected as a whole. */
const MAX_BYTES = 262144;
const MAX_SPACES = 3;
const PORTS = Object.freeze([6201, 6202, 6203]);

/**
 * One fixed place per port. Each is at least 8 units from every built-in and external space
 * and from the other two (custom-spaces.test.js checks it against renderer/multiverse.js).
 */
const CUSTOM_PLACES = Object.freeze({
  6201: Object.freeze([-30, 0, -3]),
  6202: Object.freeze([31, 0, -8]),
  6203: Object.freeze([2, 0, -30]),
});

const HINT = 'Dieser Space läuft gerade nicht.';
const ID = /^custom-[a-z0-9]+(-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-f]{6}$/;
const FASSUNG = /^[A-Za-z0-9._-]{1,32}$/;
/** An entry without org belongs to this brand: every custom space of today is one of vibemind. */
const HEIM_MARKE = 'vibemind';
// control characters, bidi controls (U+200E, U+200F, U+202A-U+202E, U+2066-U+2069) and invisible fillers
// (U+200B, U+200C, U+00AD, U+2060, U+FEFF, U+2800, U+3164, U+115F, U+1160); the joiner U+200D stays allowed
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\u200b\u200c\u00ad\u2060\ufeff\u2800\u3164\u115f\u1160]/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const wellFormed = (text) => (typeof text.isWellFormed === 'function' ? text.isWellFormed() : !LONE_SURROGATE.test(text));
/** How many dropped entries are logged one by one; further ones are counted in one line. */
const MAX_LOGGED = 10;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
// scheme, authority, at most one slash; no query, no fragment, no credentials, no second slash;
// a backslash anywhere in the address does not match (the URL parser would read it as a slash)
const PLAIN_ADDRESS = /^https?:\/\/[^\/?#\\@]+\/?$/i;

/** Where the file is: CUSTOM_SPACES_DATEI, else the local app data folder, else nowhere (''). */
function customSpacesFile(env = process.env) {
  const named = typeof env.CUSTOM_SPACES_DATEI === 'string' ? env.CUSTOM_SPACES_DATEI.trim() : '';
  if (named) return named;
  const base = typeof env.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : '';
  return base ? path.join(base, 'VibeMind', 'custom-spaces.json') : '';
}

/** Reads at most MAX_BYTES + 1 bytes, so an oversized file is noticed without being read in full. */
function readLimited(file) {
  const fd = fs.openSync(file, 'r');
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('not a file');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const got = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

const own = (object, name) => Object.prototype.hasOwnProperty.call(object, name);

function checkLabel(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const length = [...text].length;
  return length >= 1 && length <= 40 && wellFormed(text) && !CONTROL.test(text) ? text : '';
}

function checkIcon(value) {
  if (typeof value !== 'string' || !value || value.length > 8 || !wellFormed(value) || CONTROL.test(value) || !value.trim()) return false;
  const segments = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)];
  return segments.length === 1;
}

/** The checked address (href) and its port, or null. */
function checkUrl(value, env) {
  if (typeof value !== 'string' || !PLAIN_ADDRESS.test(value.trim())) return null;
  const { cleanUrl } = require('./external-spaces'); // late: external-spaces requires this module
  const href = cleanUrl(value);
  if (!href) return null;
  const url = new URL(href);
  const port = Number(url.port);
  if (!url.port || !PORTS.includes(port) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
  const extra = typeof env.CUSTOM_SPACES_HOST === 'string' ? env.CUSTOM_SPACES_HOST.trim().toLowerCase() : '';
  const hosts = extra ? [...LOCAL_HOSTS, extra] : LOCAL_HOSTS;
  return hosts.includes(url.hostname) ? { href, port } : null;
}

/**
 * The custom spaces of the file, at most three, as space objects like those of EXTERNAL_SPACES.
 * existingIds: ids already taken (built-in and external spaces). Never throws: a file that is
 * missing, too large or broken gives []; an entry that breaks a rule is dropped alone and one
 * line names the rule and its index (never the label or the address).
 */
function readCustomSpaces(filePath, existingIds = [], options = {}) {
  const result = readCustomSpacesState(filePath, existingIds, options);
  if (result.status === 'too-large') (options.logger || console).log('[CustomSpaces] Datei zu gross, ignoriert');
  return result.spaces;
}

/**
 * Like readCustomSpaces, but says why there are no spaces: { status, spaces } with status
 * 'ok' (a readable file with an `app` array, possibly empty), 'missing' (no path, or no file),
 * 'too-large', or 'unreadable' (cannot be read, not JSON, no `app` array). Only 'ok' carries spaces.
 * Never throws and logs nothing but the dropped entries.
 */
function readCustomSpacesState(filePath, existingIds = [], { env = process.env, logger = console, readFile = readLimited } = {}) {
  if (!filePath) return { status: 'missing', spaces: [] };
  let raw;
  try {
    raw = readFile(filePath);
  } catch (error) {
    return { status: error && error.code === 'ENOENT' ? 'missing' : 'unreadable', spaces: [] };
  }
  if (Buffer.byteLength(raw) > MAX_BYTES) return { status: 'too-large', spaces: [] };
  let data;
  try {
    data = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
  } catch (_) {
    return { status: 'unreadable', spaces: [] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !own(data, 'app') || !Array.isArray(data.app)) {
    return { status: 'unreadable', spaces: [] };
  }

  const taken = new Set(existingIds);
  const ports = new Set();
  const spaces = [];
  let dropped = 0;
  const drop = (index, rule) => {
    dropped++;
    if (dropped <= MAX_LOGGED) logger.log(`[CustomSpaces] Eintrag ${index} verworfen: ${rule}`);
  };
  data.app.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return drop(index, 'eintrag');
    const id = own(item, 'id') ? item.id : undefined;
    if (typeof id !== 'string' || id.length > 40 || !ID.test(id)) return drop(index, 'id');
    const label = checkLabel(own(item, 'label') ? item.label : undefined);
    if (!label) return drop(index, 'label');
    const icon = own(item, 'icon') ? item.icon : undefined;
    if (!checkIcon(icon)) return drop(index, 'icon');
    const color = own(item, 'color') ? item.color : undefined;
    if (typeof color !== 'string' || !COLOR.test(color)) return drop(index, 'color');
    const address = checkUrl(own(item, 'url') ? item.url : undefined, env);
    if (!address) return drop(index, 'url');
    // optional; a new version of a space keeps its address and changes only this text
    const fassung = own(item, 'fassung') ? item.fassung : '';
    if (own(item, 'fassung') && (typeof fassung !== 'string' || !FASSUNG.test(fassung))) return drop(index, 'fassung');
    // optional; the brand the space belongs to (zugang-bereiche.js shows it only there). The field marke of the
    // file is something else and never stands in for it.
    const org = own(item, 'org') ? item.org : HEIM_MARKE;
    if (typeof org !== 'string' || !KURZNAME.test(org)) return drop(index, 'org');
    if (taken.has(id)) return drop(index, 'id-vergeben');
    if (ports.has(address.port)) return drop(index, 'port-vergeben');
    // cannot trigger today (three ports, one place each); kept as a guard should the places grow
    if (spaces.length >= MAX_SPACES) return drop(index, 'mehr-als-drei');
    taken.add(id);
    ports.add(address.port);
    spaces.push({
      id, label, icon, color: parseInt(color.slice(1), 16), position: [...CUSTOM_PLACES[address.port]],
      url: address.href, fassung, org, file: '', paths: [], custom: true, hint: HINT,
      agent: { name: label, slug: id, role: 'Custom Space' },
    });
  });
  if (dropped > MAX_LOGGED) logger.log(`[CustomSpaces] ${dropped - MAX_LOGGED} weitere Eintraege verworfen`);
  return { status: 'ok', spaces };
}

module.exports = { readCustomSpaces, readCustomSpacesState, customSpacesFile, CUSTOM_PLACES, MAX_BYTES, MAX_SPACES, HEIM_MARKE };
