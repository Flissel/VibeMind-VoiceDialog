/**
 * Space-Haken fuer Rowboats Oberflaeche im Direkt-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, 5.2 bis 5.4,
 * 12.2, Entscheidungen 5 und 7, Paket P6).
 *
 * Der Renderer liest `window.vibemind = { produkt, space:{id,name}, agentId? }` genau einmal beim Laden
 * (rowboat-direkt-preload.js). Ein anderer Space heisst darum: Ansicht mit neuen additionalArguments neu bauen.
 *
 *   ROWBOAT_SPACES   die drei Spaces aus Entscheidung 5 mit dem Namen, den VibeMind selbst fuer sie benutzt
 *                    (blue-rose-data.js SPACES; research hat keinen eigenen Reiter, voice nennt ihn „Recherche“
 *                    wie in orders-data.js)
 *   SPACE_AGENTEN    optionale Zuordnung Space -> agentId. Voreingestellt LEER: die Agenten-Dateien
 *                    agents/spaces/<id>.md gibt es auf dem Kern noch nicht (Stufe 4, eigenes Ja). Ohne agentId
 *                    bleibt der Renderer bei copilot.
 *   hakenFuerSpace(id)          -> { produkt, space:{id,name}, agentId? } oder null
 *   naechsterSpace(aktuell, w)  -> { space, neuLaden, fehler? } fuer show-rowboat mit optionaler Space-Id
 */
const { SPACES: VOICE_NAMEN } = require('./blue-rose-data');

const PRODUKT = 'VibeMind';
const STANDARD_SPACE = 'rowboat';

const ROWBOAT_SPACES = Object.freeze({
  rowboat: Object.freeze({ voiceSpace: 'roarboot', name: VOICE_NAMEN.roarboot }),
  ideas: Object.freeze({ voiceSpace: 'ideas', name: VOICE_NAMEN.ideas }),
  research: Object.freeze({ voiceSpace: null, name: 'Recherche' }),
});

const SPACE_AGENTEN = Object.freeze({});

function istSpace(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ROWBOAT_SPACES, id);
}

/** Rowboat-Space zu einem voice-Space (roarboot -> rowboat), sonst null. */
function spaceFuerVoiceSpace(voiceSpace) {
  for (const [id, eintrag] of Object.entries(ROWBOAT_SPACES)) {
    if (eintrag.voiceSpace && eintrag.voiceSpace === voiceSpace) return id;
  }
  return null;
}

function hakenFuerSpace(id, { agenten = SPACE_AGENTEN } = {}) {
  if (!istSpace(id)) return null;
  const haken = { produkt: PRODUKT, space: { id, name: ROWBOAT_SPACES[id].name } };
  const agent = agenten && Object.prototype.hasOwnProperty.call(agenten, id) ? agenten[id] : undefined;
  if (typeof agent === 'string' && agent.trim()) haken.agentId = agent.trim();
  return haken;
}

/** Entscheidung fuer show-rowboat(spaceId?): ohne Wunsch bleibt der Space, sonst neu laden, Unbekanntes ablehnen. */
function naechsterSpace(aktuell, gewuenscht) {
  const jetzt = istSpace(aktuell) ? aktuell : STANDARD_SPACE;
  if (gewuenscht === undefined || gewuenscht === null || gewuenscht === '') return { space: jetzt, neuLaden: false };
  const ziel = istSpace(gewuenscht) ? gewuenscht : spaceFuerVoiceSpace(gewuenscht);
  if (!ziel) {
    const name = typeof gewuenscht === 'string' ? gewuenscht.slice(0, 40) : `(${typeof gewuenscht})`;
    return { space: jetzt, neuLaden: false, fehler: `Unbekannter Space fuer Rowboat: ${name}` };
  }
  return { space: ziel, neuLaden: ziel !== jetzt };
}

module.exports = {
  PRODUKT, ROWBOAT_SPACES, SPACE_AGENTEN, STANDARD_SPACE, hakenFuerSpace, istSpace, naechsterSpace, spaceFuerVoiceSpace,
};
