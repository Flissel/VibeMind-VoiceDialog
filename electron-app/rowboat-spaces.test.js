const assert = require('node:assert/strict');
const test = require('node:test');

const {
  PRODUKT, SPACE_AGENTEN, ROWBOAT_SPACES, STANDARD_SPACE, hakenFuerSpace, naechsterSpace, spaceFuerVoiceSpace,
} = require('./rowboat-spaces');
const { SPACES: VOICE_NAMEN } = require('./blue-rose-data');
const { hakenArgument } = require('./rowboat-direkt-client');

test('Produktname VibeMind, Standard-Space rowboat, nur die drei Spaces aus Entscheidung 5', () => {
  assert.equal(PRODUKT, 'VibeMind');
  assert.equal(STANDARD_SPACE, 'rowboat');
  assert.deepEqual(Object.keys(ROWBOAT_SPACES).sort(), ['ideas', 'research', 'rowboat']);
});

test('Anzeigenamen kommen aus VibeMinds eigener Benennung (blue-rose-data SPACES)', () => {
  assert.equal(ROWBOAT_SPACES.rowboat.name, VOICE_NAMEN.roarboot);
  assert.equal(ROWBOAT_SPACES.ideas.name, VOICE_NAMEN.ideas);
  // research hat in voice keinen eigenen Reiter; voice nennt den Bereich „Recherche“ (orders-data.js)
  assert.equal(ROWBOAT_SPACES.research.name, 'Recherche');
});

test('agentId-Zuordnung ist leer voreingestellt: der Haken traegt keinen Agenten, der Renderer bleibt bei copilot', () => {
  assert.deepEqual(SPACE_AGENTEN, {});
  for (const id of Object.keys(ROWBOAT_SPACES)) {
    const haken = hakenFuerSpace(id);
    assert.equal(haken.produkt, 'VibeMind');
    assert.deepEqual(haken.space, { id, name: ROWBOAT_SPACES[id].name });
    assert.equal('agentId' in haken, false, id);
  }
});

test('agentId nur mit eingetragener Zuordnung', () => {
  const haken = hakenFuerSpace('ideas', { agenten: { ideas: 'ideen-test-agent' } });
  assert.equal(haken.agentId, 'ideen-test-agent');
  assert.equal('agentId' in hakenFuerSpace('rowboat', { agenten: { ideas: 'ideen-test-agent' } }), false);
});

test('unbekannter Space: kein Haken', () => {
  assert.equal(hakenFuerSpace('gibt-es-nicht'), null);
  assert.equal(hakenFuerSpace(undefined), null);
  assert.equal(hakenFuerSpace('__proto__'), null);
});

test('Haken passt durch hakenArgument der Fassade (nur erlaubte Felder)', () => {
  const arg = hakenArgument(hakenFuerSpace('ideas'));
  const json = JSON.parse(Buffer.from(arg.slice('--vibemind-haken='.length), 'base64url').toString('utf8'));
  assert.deepEqual(json, { produkt: 'VibeMind', space: { id: 'ideas', name: ROWBOAT_SPACES.ideas.name } });
});

test('Der Rowboat-Reiter von voice (roarboot) zeigt Space rowboat', () => {
  assert.equal(spaceFuerVoiceSpace('roarboot'), 'rowboat');
  assert.equal(spaceFuerVoiceSpace('ideas'), 'ideas');
  assert.equal(spaceFuerVoiceSpace('video'), null);
});

test('naechsterSpace: ohne Wunsch bleibt der aktuelle, bekannter anderer Space laedt neu, unbekannter wird abgelehnt', () => {
  assert.deepEqual(naechsterSpace('rowboat', undefined), { space: 'rowboat', neuLaden: false });
  assert.deepEqual(naechsterSpace('rowboat', null), { space: 'rowboat', neuLaden: false });
  assert.deepEqual(naechsterSpace('rowboat', ''), { space: 'rowboat', neuLaden: false });
  assert.deepEqual(naechsterSpace('rowboat', 'rowboat'), { space: 'rowboat', neuLaden: false });
  assert.deepEqual(naechsterSpace('rowboat', 'ideas'), { space: 'ideas', neuLaden: true });
  assert.deepEqual(naechsterSpace('ideas', 'research'), { space: 'research', neuLaden: true });
  // voice-Namen gehen auch (der Reiter heisst roarboot)
  assert.deepEqual(naechsterSpace('ideas', 'roarboot'), { space: 'rowboat', neuLaden: true });
  const fremd = naechsterSpace('ideas', 'video');
  assert.equal(fremd.space, 'ideas');
  assert.equal(fremd.neuLaden, false);
  assert.match(fremd.fehler, /unbekannt/i);
  assert.equal(naechsterSpace('ideas', { id: 'x' }).neuLaden, false);
  // ohne gueltigen aktuellen Space: Standard
  assert.deepEqual(naechsterSpace(undefined, undefined), { space: 'rowboat', neuLaden: false });
});
