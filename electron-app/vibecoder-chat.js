/**
 * VibeCoder steps 4 and 5: the field is a chat with the OpenFang agent brain-n8n, through the main process.
 *
 * - Each sentence of the field goes to OpenFang (POST /api/agents/<id>/message); the id is looked up by name
 *   (GET /api/agents) and looked up again once when OpenFang answers 404 (it renews ids on every restart).
 * - The key of OpenFang (OPENFANG_API_KEY) stays here; the renderer gets the answer text, nothing else.
 * - The field says nothing about the n8n tools: brain-n8n gets them from the subscription wrapper
 *   (claude_subscription_policy.py), not from OpenFang, and the app has no reliable way to read that.
 *   The old notice read OpenFang's config.toml and stayed after the tools came (Lauf 43e).
 * - A reset of the agent's session in OpenFang gives it a new session id (GET /api/agents/<id>). When the id
 *   changed since the last sentence, the answer says newSession and the field starts a new history; open
 *   proposals of the old one are dropped.
 * - Activating is never done by the agent. It writes a line "AKTIVIEREN: <id> | <name>"; the field shows a
 *   question with [Ja, aktivieren] [Nein]. Only a "Ja" for a proposal made in this chat activates, once,
 *   through the n8n REST interface (n8n-access.js n8nActivateRest).
 * - A line "WORKFLOW: <id>" names a workflow the agent made or changed; the editor on the right shows it.
 */
const { openfangBaseUrl } = require('./openfang-access');
const { n8nActivateRest, n8nWorkflowInfo, isWorkflowId } = require('./n8n-access');

const AGENT = 'brain-n8n';
const ANSWER_MS = 180000;
const LIST_MS = 5000;

/** Said in front of every sentence, so the agent knows the two lines the field reads. */
const FRAME = '[VibeCoder-Feld] Antworte auf Deutsch und knapp. Aktivieren oder ausführen darfst du nicht selbst. '
  + 'Willst du einen Workflow aktivieren, schreibe eine eigene Zeile "AKTIVIEREN: <workflow-id> | <name>"; '
  + 'die Person entscheidet mit einem Knopf. Hast du einen Workflow angelegt oder geändert, schreibe eine '
  + 'eigene Zeile "WORKFLOW: <workflow-id>". Zugangsdaten (Credentials) legst du nie an; dafür verweise auf den '
  + 'n8n-Editor rechts.\n---\n';

const TEXT = Object.freeze({
  noOpenFang: 'OpenFang antwortet nicht. Ohne OpenFang kann der VibeCoder nicht antworten; der n8n-Editor rechts geht weiter.',
  noAgent: `Der Agent ${AGENT} ist in OpenFang nicht eingerichtet.`,
  failed: 'Der VibeCoder hat nicht geantwortet. Bitte noch einmal versuchen.',
  failedWithReason: (reason) => `Der VibeCoder hat nicht geantwortet. OpenFang meldet: ${reason}`,
  newSession: 'Verlauf neu begonnen: Die Sitzung des VibeCoders wurde zurückgesetzt, frühere Antworten kennt er nicht mehr.',
  unknownProposal: 'Diesen Vorschlag gibt es nicht (mehr). Es wurde nichts aktiviert.',
  unknownWorkflow: (id) => `Der VibeCoder schlägt vor, den Workflow ${id} zu aktivieren; n8n kennt ihn nicht oder antwortet nicht. Darum gibt es keinen Knopf dafür.`,
  alreadyActive: (name) => `„${name}" ist schon aktiv.`,
});

function openfangHeaders(env) {
  const key = typeof env.OPENFANG_API_KEY === 'string' ? env.OPENFANG_API_KEY.trim() : '';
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

const REASON_MAX = 200;

/**
 * The short reason of a failed OpenFang answer (5xx), as OpenFang wrote it: a string field `error`, `message`
 * or `detail` (also `error.message`) of a JSON body, else a short plain-text body. One line, no control
 * characters, key-like runs masked, at most REASON_MAX characters; null when nothing usable comes along.
 */
function reasonOf(bodyText) {
  if (typeof bodyText !== 'string' || bodyText.trim() === '') return null;
  let found = null;
  try {
    const body = JSON.parse(bodyText);
    if (body && typeof body === 'object') {
      for (const value of [body.error, body.message, body.detail, body.error && body.error.message]) {
        if (typeof value === 'string' && value.trim()) { found = value; break; }
      }
    }
  } catch (_) {
    if (!/^\s*</.test(bodyText)) found = bodyText;   // an HTML error page is no reason
  }
  if (!found) return null;
  let reason = found
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\b(?:sk|pk|rk|key|tok|token)[-_][A-Za-z0-9_-]{8,}/gi, '[…]')
    .replace(/(Bearer\s+)\S+/gi, '$1[…]')
    .replace(/[A-Za-z0-9_\-+/=]{32,}/g, '[…]')
    .replace(/\s+/g, ' ')
    .trim();
  if (reason.length > REASON_MAX) reason = `${reason.slice(0, REASON_MAX - 1)}…`;
  return reason || null;
}

async function reasonOfResponse(res) {
  if (!res || res.status < 500 || typeof res.text !== 'function') return null;
  try {
    return reasonOf(await res.text());
  } catch (_) {
    return null;
  }
}

/** "AKTIVIEREN: <id> | <name>" lines and "WORKFLOW: <id>" lines of an answer; the text without them. */
function readAnswer(text) {
  const proposals = [];
  const changed = [];
  const kept = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const act = line.match(/^\s*AKTIVIEREN:\s*([^|\s]+)\s*(?:\|\s*(.*?))?\s*$/i);
    const wf = line.match(/^\s*WORKFLOW:\s*(\S+)\s*$/i);
    if (act && isWorkflowId(act[1])) {
      proposals.push({ workflowId: act[1], name: (act[2] || act[1]).slice(0, 120) });
    } else if (wf && isWorkflowId(wf[1])) {
      if (!changed.includes(wf[1])) changed.push(wf[1]);
    } else {
      kept.push(line);
    }
  }
  return { text: kept.join('\n').trim(), proposals, changed };
}

function createVibeCoderChat({ env = process.env, fetchImpl = globalThis.fetch, log = () => {}, now = Date.now } = {}) {
  let agentId = null;
  let lastSession = null;       // session id of brain-n8n at the last sentence
  let nextProposal = 1;
  const proposals = new Map();  // proposal id -> { workflowId, name }

  async function findAgent(force) {
    if (agentId && !force) return agentId;
    const res = await withTimeout(fetchImpl, `${openfangBaseUrl(env)}/api/agents`, { method: 'GET', headers: openfangHeaders(env) }, LIST_MS);
    if (!res || !res.ok) throw Object.assign(new Error('list'), { unreachable: true });
    const body = await res.json();
    const list = Array.isArray(body) ? body : (body && Array.isArray(body.agents) ? body.agents : []);
    const found = list.find((agent) => agent && agent.name === AGENT);
    agentId = found ? String(found.id) : null;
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
    if (changed) proposals.clear();
    return changed;
  }

  /** What the field shows above the chat. */
  function state() {
    return { agent: AGENT };
  }

  async function post(id, text) {
    return withTimeout(fetchImpl, `${openfangBaseUrl(env)}/api/agents/${encodeURIComponent(id)}/message`, {
      method: 'POST', headers: openfangHeaders(env), body: JSON.stringify({ message: FRAME + text }),
    }, ANSWER_MS);
  }

  async function send(text) {
    const sentence = typeof text === 'string' ? text.trim() : '';
    if (!sentence) return { ok: false, error: TEXT.failed, ...state() };
    // The log gets status and duration only, never the sentence, the answer or OpenFang's reason.
    const start = now();
    const took = () => `${Math.max(0, Math.round(now() - start))} ms`;
    let id;
    try {
      id = await findAgent(false);
    } catch (_) {
      log(`[VibeCoder] OpenFang nicht erreichbar (Agentenliste) nach ${took()}`);
      return { ok: false, error: TEXT.noOpenFang, ...state() };
    }
    if (!id) {
      log(`[VibeCoder] Agent ${AGENT} fehlt in OpenFang`);
      return { ok: false, error: TEXT.noAgent, ...state() };
    }
    let newSession = await sessionChanged(id);
    try {
      let res = await post(id, sentence);
      if (res && res.status === 404) {
        id = await findAgent(true);
        if (!id) {
          log(`[VibeCoder] Agent ${AGENT} fehlt in OpenFang (nach 404)`);
          return { ok: false, error: TEXT.noAgent, newSession, ...state() };
        }
        newSession = (await sessionChanged(id)) || newSession;
        res = await post(id, sentence);
      }
      if (!res || !res.ok) {
        log(`[VibeCoder] OpenFang antwortet mit ${res ? res.status : 'nichts'} nach ${took()}`);
        const reason = await reasonOfResponse(res);
        return { ok: false, error: reason ? TEXT.failedWithReason(reason) : TEXT.failed, newSession, ...state() };
      }
      log(`[VibeCoder] OpenFang antwortet mit ${res.status} nach ${took()}`);
      const type = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '';
      const raw = type.startsWith('application/json') ? await res.json() : { response: await res.text() };
      const answer = readAnswer(raw && (raw.response || raw.text) || '');
      // The question shows the workflow as n8n has it (name and id), never the name the agent wrote:
      // a wrong name must not make the person activate another workflow. Without that, no button.
      const shown = [];
      const notes = [];
      for (const p of answer.proposals) {
        const info = await n8nWorkflowInfo(env, p.workflowId, { fetchImpl });
        if (!info) { notes.push(TEXT.unknownWorkflow(p.workflowId)); continue; }
        if (info.active) { notes.push(TEXT.alreadyActive(info.name)); continue; }
        const proposalId = `p${nextProposal++}`;
        proposals.set(proposalId, { workflowId: info.id, name: info.name });
        shown.push({ id: proposalId, workflowId: info.id, name: info.name, claimedName: p.name !== info.name ? p.name : undefined });
      }
      const reply = [answer.text, ...notes].filter(Boolean).join('\n');
      return { ok: true, reply, proposals: shown, changed: answer.changed, newSession, ...state() };
    } catch (err) {
      const why = err && err.name === 'AbortError' ? 'Zeitlimit' : 'Fehler';
      log(`[VibeCoder] keine Antwort von OpenFang (${why}) nach ${took()}`);
      return { ok: false, error: TEXT.failed, newSession, ...state() };
    }
  }

  /** The person's answer to a proposal: only "Ja" to a proposal of this chat activates, once. */
  async function decide(proposalId, yes) {
    const proposal = proposals.get(proposalId);
    if (!proposal) return { success: false, error: TEXT.unknownProposal };
    proposals.delete(proposalId);
    if (!yes) return { success: true, activated: false, workflowId: proposal.workflowId };
    const result = await n8nActivateRest(env, proposal.workflowId, { fetchImpl });
    return { ...result, activated: !!result.success, workflowId: proposal.workflowId };
  }

  return { send, decide, state };
}

module.exports = { createVibeCoderChat, readAnswer, reasonOf, AGENT, FRAME, TEXT };
