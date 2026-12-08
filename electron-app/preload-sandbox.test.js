const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CONFIG = { url: 'http://example.test:54321', anonKey: 'anon-key-xyz' };

// Sandbox-like require: only 'electron' is resolvable, relative paths throw
// exactly like Electron's sandboxed preload ("module not found").
function runInSandbox(file, electron) {
  const code = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const sandboxRequire = (request) => {
    if (request === 'electron') return electron;
    throw new Error(`module not found: ${request}`);
  };
  const context = vm.createContext({
    require: sandboxRequire,
    process: { env: {} },
    module: { exports: {} },
    console,
  });
  vm.runInContext(code, context, { filename: file });
}

function fakeElectron(exposed, sent) {
  return {
    contextBridge: { exposeInMainWorld: (name, api) => exposed.push({ name, api }) },
    ipcRenderer: {
      send: () => {},
      on: () => {},
      invoke: async () => undefined,
      sendSync: (channel) => {
        sent.push(channel);
        return channel === 'vibemind:supabase-config' ? CONFIG : undefined;
      },
    },
  };
}

test('preload.js loads in a sandbox without local requires and exposes vibemind', () => {
  const exposed = [];
  const sent = [];
  assert.doesNotThrow(() => runInSandbox('preload.js', fakeElectron(exposed, sent)));
  assert.equal(exposed.length, 1);
  assert.equal(exposed[0].name, 'vibemind');
  assert.deepEqual(sent, ['vibemind:supabase-config']);
  assert.equal(exposed[0].api.supabase.url, CONFIG.url);
  assert.equal(exposed[0].api.supabase.anonKey, CONFIG.anonKey);
});

test('main-side handler returns the config shape synchronously', () => {
  const { registerSupabaseConfigHandler } = require('./supabase-config-ipc');
  const handlers = {};
  const ipcMain = { on: (ch, fn) => { handlers[ch] = fn; } };
  registerSupabaseConfigHandler(ipcMain, { SUPABASE_URL: 'u', SUPABASE_ANON_KEY: 'k' });
  const event = {};
  handlers['vibemind:supabase-config'](event);
  assert.deepEqual(event.returnValue, { url: 'u', anonKey: 'k' });
});

test('rowboat-direkt-preload.js loads in a sandbox without local requires (Direkt-Modus)', () => {
  const exposed = [];
  const sent = [];
  assert.doesNotThrow(() => runInSandbox('rowboat-direkt-preload.js', fakeElectron(exposed, sent)));
  assert.deepEqual(exposed.map((e) => e.name), ['ipc', 'featureFlags', 'electronUtils']);
  // Seit P5a holt der Preload beim Laden genau einmal seine Freigabeliste; sonst kein sendSync (der Pfad-Kanal aus P6
  // meldet sich erst bei getPathForFile).
  assert.deepEqual(sent, ['rowboat-direkt:kanaele'], 'beim Laden nur die Freigabeliste');
});

test('abrechnung-chat-preload.js loads in a sandbox and exposes exactly abrechnungChat with stand and senden', async () => {
  const exposed = [];
  const sent = [];
  const invoked = [];
  const electron = fakeElectron(exposed, sent);
  electron.ipcRenderer.invoke = async (channel, ...args) => { invoked.push([channel, ...args]); return { ok: true }; };
  assert.doesNotThrow(() => runInSandbox('abrechnung-chat-preload.js', electron));
  assert.deepEqual(exposed.map((e) => e.name), ['abrechnungChat']);
  assert.deepEqual(Object.keys(exposed[0].api).sort(), ['senden', 'stand']);
  assert.deepEqual(sent, [], 'nothing is asked while loading');
  await exposed[0].api.stand();
  await exposed[0].api.senden({ toString: () => 'Satz' });
  assert.deepEqual(invoked, [['abrechnung:chat-state'], ['abrechnung:chat-send', 'Satz']]);
});
