/**
 * Anliegen: items that wait for the user (an approval, a question, a hint from an agent).
 *
 * The Brain keeps the list. This module reads it (GET /api/anliegen?zustand=offen), follows
 * changes on a Server-Sent Events stream, checks every item and sends the checked list to the
 * renderer as `anliegen_stand`. The only thing written back is "gesehen".
 *
 * An item comes out of an agent's text, so it is not trusted: ids are plain, the reason is
 * plain text of limited length, a path is only taken when the space lists that page.
 */
const fs = require('node:fs');
const http = require('node:http');
const { appKeyForSpace, parseSse } = require('./task-navigation');

/** Stream of the Brain; the Brain session may change it. */
const STREAM_PATH = '/api/anliegen/stream';
const LIST_PATH = '/api/anliegen?zustand=offen';
const ITEMS_MAX = 50;
const REASON_MAX = 140;
const AGENT_MAX = 64;
const KINDS = Object.freeze(['freigabe', 'pruefen', 'frage', 'hinweis']);
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const CONTROL = /[\x00-\x1f\x7f-\x9f]+/g;

const plainText = (value, max) => (typeof value === 'string'
  ? value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim()
  : '');
const idOf = (value) => (typeof value === 'string' && ID_PATTERN.test(value) ? value : '');

/** Where in the app the item points: { pfad }, { bubble_id, node_id? } or null. */
function stelleOf(raw, appKey, pathAllowed) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.pfad === 'string') {
    let allowed = false;
    try { allowed = Boolean(pathAllowed && pathAllowed(appKey, raw.pfad)); } catch (_) { allowed = false; }
    if (allowed) return { pfad: raw.pfad };
  }
  if (appKey === 'ideas' && idOf(raw.bubble_id)) {
    const stelle = { bubble_id: raw.bubble_id };
    if (idOf(raw.node_id)) stelle.node_id = raw.node_id;
    return stelle;
  }
  return null;
}

/** A checked item, or null when the raw one is not usable. */
function anliegenOf(raw, { pathAllowed } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = idOf(raw.id);
  const appKey = appKeyForSpace(raw.space);
  const grund = plainText(raw.grund, REASON_MAX);
  if (!id || !appKey || !grund) return null;
  if (raw.zustand !== undefined && raw.zustand !== null && raw.zustand !== 'offen') return null;
  const time = typeof raw.erstellt === 'string' ? Date.parse(raw.erstellt) : NaN;
  return {
    id,
    agent: plainText(raw.agent, AGENT_MAX),
    space: appKey,
    registry_space: raw.space.trim().toLowerCase(),
    stelle: stelleOf(raw.stelle, appKey, pathAllowed),
    grund,
    art: KINDS.includes(raw.art) ? raw.art : 'hinweis',
    erstellt: Number.isNaN(time) ? '' : new Date(time).toISOString(),
  };
}

const byAge = (a, b) => (a.erstellt < b.erstellt ? -1 : a.erstellt > b.erstellt ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * The list in memory. Every change calls send({ type: 'anliegen_stand', anliegen }).
 * post(path) writes to the Brain (only "gesehen").
 */
function createAnliegenStore(send, { pathAllowed, post } = {}) {
  let items = new Map();
  const reported = new Set();
  const sorted = () => [...items.values()].sort(byAge).slice(0, ITEMS_MAX);
  const publish = () => {
    items = new Map(sorted().map((item) => [item.id, item]));
    send({ type: 'anliegen_stand', anliegen: sorted() });
  };
  return {
    replace(rawList) {
      const list = Array.isArray(rawList) ? rawList
        : (rawList && typeof rawList === 'object' && Array.isArray(rawList.anliegen) ? rawList.anliegen : []);
      items = new Map();
      for (const entry of list) {
        const item = anliegenOf(entry, { pathAllowed });
        if (item && !items.has(item.id)) items.set(item.id, item);
      }
      publish();
    },
    handle(kind, payload) {
      if (kind === 'anliegen.neu') {
        const item = anliegenOf(payload, { pathAllowed });
        if (!item || items.has(item.id)) return;
        items.set(item.id, item);
        publish();
      } else if (kind === 'anliegen.geschlossen') {
        const id = payload && typeof payload === 'object' ? payload.id : undefined;
        if (typeof id === 'string' && items.delete(id)) publish();
      }
    },
    seen(id) {
      if (typeof id !== 'string' || !items.has(id) || reported.has(id)) return;
      reported.add(id);
      if (post) post(`/api/anliegen/${encodeURIComponent(id)}/gesehen`);
    },
    list: sorted,
  };
}

let _store = null;
let _stream = null;
let _listRequest = null;
let _timer = null;
let _closed = false;
let _handled = false;

function initAnliegen(mainWindow, options = {}) {
  const env = options.env || process.env;
  const host = options.host || env.BRAIN_HOST || '127.0.0.1';
  const port = parseInt(options.port || env.BRAIN_PORT || '5000', 10);
  const log = options.logger || console;
  const probe = env.VIBEMIND_ANLIEGEN_PROBE;
  const spaces = () => (typeof options.externalSpaces === 'function' ? options.externalSpaces() : options.externalSpaces);
  const pathAllowed = (key, pfad) => {
    const space = spaces() && spaces().spaces && spaces().spaces.get(key);
    return Boolean(space && require('./external-spaces').pathTarget(space.url, pfad, space.paths));
  };

  const post = probe ? null : (path) => {
    const req = http.request({ host, port, path, method: 'POST', timeout: 4000 }, (res) => res.resume());
    req.on('timeout', () => req.destroy());
    req.on('error', (err) => log.log(`[Anliegen] gesehen not sent: ${err.code || err.message}`));
    req.end();
  };
  _store = createAnliegenStore((message) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('python-message', message);
    log.log(`[Anliegen] ${message.anliegen.length} open`);
  }, { pathAllowed, post });
  const store = _store;
  _closed = false;

  if (options.ipcMain && !_handled) {
    _handled = true;
    options.ipcMain.handle('anliegen:stand', () => (_store ? _store.list() : []));
    options.ipcMain.on('anliegen:gesehen', (_event, id) => { if (_store) _store.seen(id); });
  }

  if (probe) {
    // Acceptance without a Brain: one list from a file, no stream, nothing written back.
    try {
      store.replace(JSON.parse(fs.readFileSync(probe, 'utf8')));
    } catch (err) {
      log.log(`[Anliegen] probe file not usable: ${err.message}`);
      store.replace([]);
    }
    return;
  }

  const reconnect = (ms) => {
    if (_closed || _timer) return;
    _timer = setTimeout(() => { _timer = null; connect(); }, ms);
  };

  function loadList() {
    let body = '';
    _listRequest = http.get({ host, port, path: LIST_PATH, timeout: 4000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return; }
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { store.replace(JSON.parse(body)); } catch (_) { store.replace([]); }
      });
    });
    _listRequest.on('timeout', () => _listRequest.destroy());
    _listRequest.on('error', () => {});
  }

  function connect() {
    if (_closed) return;
    let buffer = '';
    const fail = () => { if (_stream === req) store.replace([]); reconnect(5000); };
    const req = _stream = http.get({ host, port, path: STREAM_PATH, headers: { Accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        fail();
        return;
      }
      log.log('[Anliegen] Connected');
      loadList();
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        const parsed = parseSse(buffer + chunk);
        buffer = parsed.rest;
        for (const event of parsed.events) store.handle(event.kind, event.payload);
      });
      res.on('end', () => reconnect(2000));
      res.on('error', () => reconnect(3000));
    });
    req.on('error', fail);
  }

  connect();
}

function closeAnliegen() {
  _closed = true;
  if (_timer) { clearTimeout(_timer); _timer = null; }
  if (_stream) { _stream.destroy(); _stream = null; }
  if (_listRequest) { _listRequest.destroy(); _listRequest = null; }
}

module.exports = { STREAM_PATH, anliegenOf, createAnliegenStore, initAnliegen, closeAnliegen };
