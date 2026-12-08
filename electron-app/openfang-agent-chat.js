/**
 * A conversation with one OpenFang agent, through the main process (Pipeline Teil C, Entscheidung 12).
 *
 * The small general part of what vibecoder-chat.js does for brain-n8n, without its workflow lines:
 * - The agent is found by name (GET /api/agents). OpenFang renews ids on every restart, so a 404 on the
 *   message leads to one new lookup and one more try.
 * - A reset of the agent's session in OpenFang gives it a new session id (GET /api/agents/<id>). When the id
 *   changed since the last sentence, the answer says newSession and the caller starts a new history.
 * - Each sentence goes as POST /api/agents/<id>/message with { message: frame + sentence }; the answer is the
 *   field `response` or `text` of the reply (or the plain text of a non-JSON reply).
 * - The key of OpenFang (OPENFANG_API_KEY) goes only into the Authorization header of these requests. It is
 *   never in a URL, a body, the result, an error text or the log. A reason OpenFang gives on a 5xx is masked
 *   by reasonOf, and the key itself is cut out of it in addition.
 * - The log names the agent, the status and the duration only: never the sentence, the answer or a reason.
 *
 * vibecoder-chat.js stays as it is (the n8n tab carries no risk); merging the two comes later.
 */
const { openfangBaseUrl } = require('./openfang-access');
const { reasonOf } = require('./vibecoder-chat');

const ANSWER_MS = 180000;
const LIST_MS = 5000;
const TEXT_KEYS = ['keinOpenFang', 'keinAgent', 'fehlgeschlagen', 'neueSitzung'];
const MASK = '[…]';

function keyOf(env) {
  return typeof env.OPENFANG_API_KEY === 'string' ? env.OPENFANG_API_KEY.trim() : '';
}

function openfangHeaders(env) {
  const key = keyOf(env);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function withTimeout(fetchImpl, url, init, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** OpenFang's short reason of a 5xx, masked; the key itself never stays in it. Null when none. */
async function reasonOfResponse(res, env) {
  if (!res || res.status < 500 || typeof res.text !== 'function') return null;
  let reason;
  try {
    reason = reasonOf(await res.text());
  } catch (_) {
    return null;
  }
  if (!reason) return null;
  const key = keyOf(env);
  if (key) reason = reason.split(key).join(MASK);
  return reason;
}

function checkOptions(agent, frame, texte) {
  if (typeof agent !== 'string' || !agent.trim()) throw new TypeError('agent fehlt');
  if (typeof frame !== 'string') throw new TypeError('frame fehlt');
  if (!texte || typeof texte !== 'object') throw new TypeError('texte fehlen');
  for (const name of TEXT_KEYS) {
    if (typeof texte[name] !== 'string' || !texte[name]) throw new TypeError(`texte.${name} fehlt`);
  }
  if (typeof texte.fehlgeschlagenMitGrund !== 'function') throw new TypeError('texte.fehlgeschlagenMitGrund fehlt');
}

/**
 * @param {object} options
 * @param {string} options.agent    name of the agent in OpenFang
 * @param {string} options.frame    said in front of every sentence
 * @param {{ keinOpenFang: string, keinAgent: string, fehlgeschlagen: string,
 *           fehlgeschlagenMitGrund: (grund: string) => string, neueSitzung: string }} options.texte
 * @returns {{ send(text: string): Promise<{ ok: boolean, reply?: string, error?: string, newSession?: boolean }> }}
 */
function createOpenFangAgentChat({ agent, frame, texte, env = process.env, fetchImpl = globalThis.fetch, log = () => {}, now = Date.now } = {}) {
  checkOptions(agent, frame, texte);
  const tag = `[${agent}]`;
  let agentId = null;
  let lastSession = null;   // session id of the agent at the last sentence

  async function findAgent(force) {
    if (agentId && !force) return agentId;
    const res = await withTimeout(fetchImpl, `${openfangBaseUrl(env)}/api/agents`, { method: 'GET', headers: openfangHeaders(env) }, LIST_MS);
    if (!res || !res.ok) throw new Error('list');
    const body = await res.json();
    const list = Array.isArray(body) ? body : (body && Array.isArray(body.agents) ? body.agents : []);
    const found = list.find((entry) => entry && entry.name === agent);
    agentId = found && found.id != null && String(found.id) ? String(found.id) : null;
    return agentId;
  }

  /** The agent's current session id, or null when OpenFang does not say. Only that field is read. */
  async function sessionOf(id) {
    try {
      const res = await withTimeout(fetchImpl, `${openfangBaseUrl(env)}/api/agents/${encodeURIComponent(id)}`, { method: 'GET', headers: openfangHeaders(env) }, LIST_MS);
      if (!res || !res.ok) return null;
      const body = await res.json();
      return body && typeof body.session_id === 'string' && body.session_id ? body.session_id : null;
    } catch (_) {
      return null;
    }
  }

  /** Whether the session changed since the last sentence (a reset in OpenFang); remembers the new one. */
  async function sessionChanged(id) {
    const session = await sessionOf(id);
    if (!session) return false;
    const changed = lastSession !== null && session !== lastSession;
    lastSession = session;
    return changed;
  }

  async function post(id, sentence) {
    return withTimeout(fetchImpl, `${openfangBaseUrl(env)}/api/agents/${encodeURIComponent(id)}/message`, {
      method: 'POST', headers: openfangHeaders(env), body: JSON.stringify({ message: frame + sentence }),
    }, ANSWER_MS);
  }

  async function answerOf(res) {
    const type = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '';
    const raw = String(type).startsWith('application/json') ? await res.json() : { response: await res.text() };
    const value = raw && (raw.response || raw.text);
    return typeof value === 'string' ? value : '';
  }

  async function send(text) {
    const sentence = typeof text === 'string' ? text.trim() : '';
    if (!sentence) return { ok: false, error: texte.fehlgeschlagen };
    const start = now();
    const took = () => `${Math.max(0, Math.round(now() - start))} ms`;
    let id;
    try {
      id = await findAgent(false);
    } catch (_) {
      log(`${tag} OpenFang nicht erreichbar (Agentenliste) nach ${took()}`);
      return { ok: false, error: texte.keinOpenFang };
    }
    if (!id) {
      log(`${tag} Agent fehlt in OpenFang`);
      return { ok: false, error: texte.keinAgent };
    }
    let newSession = await sessionChanged(id);
    try {
      let res = await post(id, sentence);
      if (res && res.status === 404) {
        id = await findAgent(true);
        if (!id) {
          log(`${tag} Agent fehlt in OpenFang (nach 404)`);
          return { ok: false, error: texte.keinAgent, newSession };
        }
        newSession = (await sessionChanged(id)) || newSession;
        res = await post(id, sentence);
      }
      if (!res || !res.ok) {
        log(`${tag} OpenFang antwortet mit ${res ? res.status : 'nichts'} nach ${took()}`);
        const reason = await reasonOfResponse(res, env);
        return { ok: false, error: reason ? texte.fehlgeschlagenMitGrund(reason) : texte.fehlgeschlagen, newSession };
      }
      log(`${tag} OpenFang antwortet mit ${res.status} nach ${took()}`);
      return { ok: true, reply: await answerOf(res), newSession };
    } catch (err) {
      const why = err && err.name === 'AbortError' ? 'Zeitlimit' : 'Fehler';
      log(`${tag} keine Antwort von OpenFang (${why}) nach ${took()}`);
      return { ok: false, error: texte.fehlgeschlagen, newSession };
    }
  }

  return { send };
}

module.exports = { createOpenFangAgentChat, ANSWER_MS, LIST_MS };
