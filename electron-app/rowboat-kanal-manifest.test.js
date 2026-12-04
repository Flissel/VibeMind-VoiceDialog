const assert = require('node:assert/strict');
const test = require('node:test');

// Kopie von apps/x/kanal-manifest.json aus dem Rowboat-Fork (nur Kanalnamen). Grundlage fuer
// invokeChannels der Direkt-Fassade und fuer das Routing (server -> POST /rpc/<kanal>).
const manifest = require('./rowboat-kanal-manifest.json');

const KANAL_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]*$/;

test('Manifest: vier Listen, nicht leer, nur Kanalnamen ohne Doppel', () => {
  assert.deepEqual(Object.keys(manifest).sort(), ['invoke', 'push', 'server', 'serverPush']);
  for (const name of ['invoke', 'push', 'server', 'serverPush']) {
    const liste = manifest[name];
    assert.ok(Array.isArray(liste) && liste.length > 0, `${name} ist eine Liste`);
    for (const k of liste) assert.match(k, KANAL_RE, `${name}: ${k}`);
    assert.equal(new Set(liste).size, liste.length, `${name} ohne Doppel`);
  }
});

test('Manifest: server ist Teilmenge von invoke, serverPush Teilmenge von push, Turn-Abo nur invoke', () => {
  const invoke = new Set(manifest.invoke);
  const push = new Set(manifest.push);
  for (const k of manifest.server) assert.ok(invoke.has(k), `server ${k} fehlt in invoke`);
  for (const k of manifest.serverPush) assert.ok(push.has(k), `serverPush ${k} fehlt in push`);
  assert.ok(invoke.has('turns:subscribe') && invoke.has('turns:unsubscribe'));
  assert.ok(!manifest.server.includes('turns:subscribe'), 'Turn-Abo laeuft ueber WS, nicht rpc');
});
