/**
 * Prototype cards: look up their state when the idea is opened, main-process side.
 *
 * Python answers every opened bubble with `entered_bubble` and its cards. For a prototype card among
 * them the Brain is asked once, in the background:
 *   POST /api/ideas/prototyp-stand  { karte }
 * It answers only callers without `Origin` and `Sec-Fetch-Site` (not a page), hence Node's http.
 * The Brain has the ideas service look up the state; that never orders a build. A new state is written
 * on the card and reaches the open canvas through the database (supabase-realtime.js), so the answer
 * here only goes to the log. Opening the idea never waits for it, and no failure is shown.
 */
const http = require('node:http');
const { brainPort, brainRequest } = require('./desktop-klicks');

const ROUTE = '/api/ideas/prototyp-stand';
const TIMEOUT_MS = 60000;      // the ideas service waits up to 15 s for the design service, twice
const PAUSE_MS = 15000;        // the same bubble can be entered several times in a row
const CARD_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/;   // as the Brain takes it

/** Database ids of the prototype cards of an `entered_bubble`; anything else gives none. */
function prototypeCards(message) {
  if (!message || message.type !== 'entered_bubble' || !Array.isArray(message.content)) return [];
  const ids = message.content
    .filter((card) => card && card.metadata && card.metadata.art === 'prototyp' && typeof card.db_id === 'string' && CARD_ID.test(card.db_id))
    .map((card) => card.db_id);
  return [...new Set(ids)];
}

function createPrototypStand(deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now || Date.now;
  const request = deps.request || http.request;
  const log = deps.log || ((text) => console.log(text));
  const asked = new Map();   // card -> time of the last question

  async function ask(karte) {
    const answer = await brainRequest({ port: brainPort(env), method: 'POST', path: ROUTE, body: { karte }, timeoutMs: TIMEOUT_MS }, request);
    const body = answer.body && typeof answer.body === 'object' ? answer.body : {};
    if (body.ok === true) return;
    log(`[Prototyp] Stand nicht geholt: ${body.grund || answer.grund || `http_${answer.status}`}`);
  }

  /** Call for every message of Python; never throws. Resolves when the questions are answered. */
  async function onMessage(message) {
    try {
      const time = now();
      const due = prototypeCards(message).filter((id) => !asked.has(id) || time - asked.get(id) >= PAUSE_MS);
      for (const id of due) asked.set(id, time);
      await Promise.all(due.map(ask));
    } catch (e) {
      log(`[Prototyp] Stand nicht geholt: ${e && e.name}`);
    }
  }

  return { onMessage };
}

module.exports = { createPrototypStand, prototypeCards, ROUTE, PAUSE_MS };
