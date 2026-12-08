/**
 * The project manager (pm-claw) in the entry "Auftraege", main-process side.
 *
 * Overview: two reading tools of the role `anzeige` at pm-mcp (digest, vorgaenge_lesen),
 *   PM_MCP_URL and PM_TOKEN_ANZEIGE. One POST per call, JSON-RPC tools/call; the answer is an
 *   event stream with one `data:` line whose result.content[0].text is JSON again.
 * Chat: one message of the person to the gateway of the bot (POST /v1/chat/completions) with the
 *   session key of the bot's own conversation; PM_CLAW_GATEWAY_URL, PM_CLAW_GATEWAY_TOKEN,
 *   PM_CLAW_SITZUNG. Exactly one `user` message with the typed text: no history, no system
 *   message, no tools. The app builds no commands and sends nothing by itself; a release of a
 *   mail stays with the words the agent asks for.
 *
 * Keys and addresses stay here: they never go to the page and never into the log. The page gets
 * sections and plain text; it shows the answers of the agent as text, never as HTML.
 */
const OVERVIEW_TIMEOUT_MS = 10000;
const CHAT_TIMEOUT_MS = 5 * 60 * 1000;
const CHAT_MAX_INPUT = 4000;
const CHAT_MAX_ANSWER = 20000;
const RECENT_MAILS = 8;

const NOT_REACHABLE = 'Projektmanager nicht erreichbar.';
const NOT_SET_UP = 'Projektmanager nicht eingerichtet.';
const CHAT_NOT_SET_UP = 'Chat nicht eingerichtet.';

function cleanUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

function secret(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** What is set up; the values stay in the main process. */
function pmConfig(env = process.env) {
  const overview = { url: cleanUrl(env.PM_MCP_URL), token: secret(env.PM_TOKEN_ANZEIGE) };
  const gateway = cleanUrl(env.PM_CLAW_GATEWAY_URL);
  const chat = {
    url: gateway ? new URL('v1/chat/completions', gateway.endsWith('/') ? gateway : `${gateway}/`).href : '',
    token: secret(env.PM_CLAW_GATEWAY_TOKEN),
    session: secret(env.PM_CLAW_SITZUNG),
  };
  return {
    overview,
    overviewReady: Boolean(overview.url && overview.token),
    chat,
    chatReady: Boolean(chat.url && chat.token && chat.session),
  };
}

function text(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function count(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** The JSON inside the answer of pm-mcp: an event stream (`data: {…}`) or plain JSON. */
function rpcPayload(body) {
  const raw = typeof body === 'string' ? body : '';
  const lines = raw.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
  for (const candidate of lines.length ? lines : [raw.trim()]) {
    try { return JSON.parse(candidate); } catch (_) { /* next */ }
  }
  return null;
}

/** result.content[0].text parsed; null when the answer is not readable. */
function toolResult(payload) {
  const content = payload && payload.result && Array.isArray(payload.result.content) ? payload.result.content : [];
  const first = content[0];
  if (!first || typeof first.text !== 'string') return null;
  try {
    const value = JSON.parse(first.text);
    return value && typeof value === 'object' ? value : null;
  } catch (_) {
    return null;
  }
}

async function defaultPost(url, { headers, body, timeoutMs }) {
  const response = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  return { status: response.status, headers: { 'retry-after': response.headers.get('retry-after') }, text: await response.text() };
}

/**
 * One tool of the role `anzeige`. Resolves { ok, value } or { ok: false, kind } where kind is
 * 'nicht_erreichbar', 'schluessel' (401) or 'fehler' (with the short text of the service).
 */
async function callTool(config, name, args, post = defaultPost) {
  let answer;
  try {
    answer = await post(config.url, {
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }),
      timeoutMs: OVERVIEW_TIMEOUT_MS,
    });
  } catch (_) {
    return { ok: false, kind: 'nicht_erreichbar' };
  }
  if (answer.status === 401) return { ok: false, kind: 'schluessel' };
  if (answer.status !== 200) return { ok: false, kind: 'nicht_erreichbar' };
  const value = toolResult(rpcPayload(answer.text));
  if (!value) return { ok: false, kind: 'nicht_erreichbar' };   // not readable: never show the raw text
  if (typeof value.fehler === 'string') {
    return /datenbank nicht erreichbar/i.test(value.fehler)
      ? { ok: false, kind: 'nicht_erreichbar' }
      : { ok: false, kind: 'fehler', text: text(value.fehler) };
  }
  return { ok: true, value };
}

function projectItem(project) {
  const parts = [`Phase ${text(project.phase, 40) || 'unbekannt'}`];
  const open = count(project.p1_offen);
  const drafts = count(project.entwuerfe_offen);
  const warnings = count(project.warnungen_offen);
  if (open) parts.push(`${open} Pflichtfeld${open === 1 ? '' : 'er'} offen`);
  if (drafts) parts.push(`${drafts} Entwurf${drafts === 1 ? '' : 'e'} wartet${drafts === 1 ? '' : 'n'}`);
  if (warnings) parts.push(`${warnings} Warnung${warnings === 1 ? '' : 'en'}`);
  if (text(project.phase_vorschlag, 40)) parts.push(`Vorschlag: ${text(project.phase_vorschlag, 40)}`);
  return { title: text(project.slug, 80) || 'Projekt', detail: parts.join(' · ') };
}

function draftItem(draft) {
  const kind = [text(draft.art, 40), text(draft.kanal, 40)].filter(Boolean).join(', ');
  return { title: `${text(draft.id_kurz, 16)} · ${text(draft.slug, 80)}`, detail: kind ? `${kind} · zum Freigeben im Chat: schick ${text(draft.id_kurz, 16)}` : '', zeit: text(draft.seit, 40) };
}

function warningItem(warning) {
  const field = text(warning.feld_id, 60);
  return { title: `${text(warning.typ, 40) || 'Warnung'} · ${text(warning.slug, 80)}`, detail: field ? `Feld ${field}` : '', zeit: text(warning.seit, 40) };
}

function mailItem(mail) {
  const way = mail.richtung === 'ein' ? 'Eingang' : 'Ausgang';
  return { title: `${way} · ${text(mail.slug, 80) || 'ohne Projekt'}`, detail: text(mail.art, 40), zeit: text(mail.zeit, 40) };
}

// The phases of pm-claw in their order (pdf.PHASEN_NAMEN there); the columns of the board.
const PHASES = [
  ['datenaufnahme', 'Aufnahme'], ['bestandsaufnahme', 'Bestandsaufnahme'], ['angebot', 'Angebot'], ['sicherung', 'Sicherung'],
  ['umsetzung', 'Umsetzung'], ['abnahme', 'Abnahme'], ['uebergabe', 'Übergabe'], ['rechnung', 'Rechnung'],
];
const PHASE_NAMES = new Map(PHASES);
const OTHER_PHASE = 'andere';
const QUIET_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

function phaseName(phase) {
  return PHASE_NAMES.get(phase) || text(phase, 40) || 'unbekannt';
}

function timeOf(value) {
  const ms = Date.parse(text(value, 40));
  return Number.isNaN(ms) ? null : ms;
}

function projectCard(project) {
  return {
    slug: text(project.slug, 80),
    offen: count(project.p1_offen),
    entwuerfe: count(project.entwuerfe_offen),
    warnungen: count(project.warnungen_offen),
    vorschlag: text(project.phase_vorschlag, 40) ? phaseName(text(project.phase_vorschlag, 40)) : '',
  };
}

/** The board: one column per phase in the order of pm-claw, a last one for a phase not known here. */
function boardOf(projects) {
  const columns = PHASES.map(([id, title]) => ({ id, title, cards: [] }));
  const other = { id: OTHER_PHASE, title: 'Andere', cards: [] };
  for (const project of projects) {
    const card = projectCard(project);
    if (!SLUG.test(card.slug)) continue;
    (columns.find((column) => column.id === project.phase) || other).cards.push(card);
  }
  return other.cards.length ? [...columns, other] : columns;
}

/**
 * What waits for the person, the most pressing first: drafts to release (oldest first), warnings,
 * signed contracts waiting for the phase change, questions from Sales (each at most 20, oldest first),
 * projects without an answer for QUIET_DAYS, proposed phase changes, mails without a project.
 * "Without an answer" is read from the last mails only: the newest mail of the project went out.
 */
function todayOf(projects, vorgaenge, nowMs) {
  const items = [];
  const active = new Set(projects.map((project) => text(project.slug, 80)));
  const byAge = (a, b) => (timeOf(a.seit) || 0) - (timeOf(b.seit) || 0);
  if (vorgaenge) {
    const drafts = Array.isArray(vorgaenge.entwuerfe_wartend) ? vorgaenge.entwuerfe_wartend.slice(0, 20) : [];
    for (const draft of [...drafts].sort(byAge)) {
      const kind = [text(draft.art, 40), text(draft.kanal, 40)].filter(Boolean).join(', ');
      items.push({ art: 'entwurf', slug: text(draft.slug, 80), title: `Entwurf freigeben · ${text(draft.slug, 80)}`,
        detail: `${kind ? `${kind} · ` : ''}im Chat: schick ${text(draft.id_kurz, 16)}`, zeit: text(draft.seit, 40) });
    }
    const warnings = Array.isArray(vorgaenge.warnungen) ? vorgaenge.warnungen.slice(0, 20) : [];
    for (const warning of [...warnings].sort(byAge)) {
      const field = text(warning.feld_id, 60);
      items.push({ art: 'warnung', slug: text(warning.slug, 80), title: `Warnung · ${text(warning.slug, 80)}`,
        detail: [text(warning.typ, 40), field ? `Feld ${field}` : ''].filter(Boolean).join(' · '), zeit: text(warning.seit, 40) });
    }
    // A signed contract that waits for the phase change (pm-claw: hinweise of art vertrag_gemeldet).
    // Other arts belong to later parts and are skipped here; a broken slug or a missing number too.
    // A question from Sales (pm-claw: hinweise of art frage_aus_sales). Only art, project and time
    // come along; the wording is read in Telegram.
    const contracts = [];
    const questions = [];
    for (const hint of Array.isArray(vorgaenge.hinweise) ? vorgaenge.hinweise : []) {
      if (!hint) continue;
      if (hint.art === 'vertrag_gemeldet') {
        const slug = text(hint.slug, 80);
        const number = text(hint.angebotsnummer, 40);
        if (!SLUG.test(slug) || !number) continue;
        contracts.push({ art: 'vertrag', slug, title: `Vertrag unterschrieben · ${slug}`,
          detail: `Angebot ${number} · nächste Phase: ${phaseName(text(hint.naechste_phase, 40))} · setzen im Chat`, zeit: text(hint.seit, 40) });
      } else if (hint.art === 'frage_aus_sales') {
        const slug = text(hint.slug, 80);
        if (!SLUG.test(slug)) continue;
        questions.push({ art: 'frage', slug, title: `Frage aus Sales · ${slug}`, detail: 'Wortlaut in Telegram', zeit: text(hint.seit, 40) });
      }
    }
    const byTime = (a, b) => (timeOf(a.zeit) || 0) - (timeOf(b.zeit) || 0);
    contracts.sort(byTime);
    items.push(...contracts.slice(0, 20));
    questions.sort(byTime);
    items.push(...questions.slice(0, 20));
    const newest = new Map();
    for (const mail of Array.isArray(vorgaenge.mails) ? vorgaenge.mails : []) {
      const slug = text(mail.slug, 80);
      const at = timeOf(mail.zeit);
      if (!active.has(slug) || at === null) continue;
      if (!newest.has(slug) || at > newest.get(slug).at) newest.set(slug, { at, out: mail.richtung !== 'ein', zeit: text(mail.zeit, 40) });
    }
    for (const [slug, mail] of newest) {
      const days = Math.floor((nowMs - mail.at) / DAY_MS);
      if (mail.out && days >= QUIET_DAYS) {
        items.push({ art: 'still', slug, title: `Keine Antwort seit ${days} Tagen · ${slug}`, detail: 'letzte Mail ging hinaus', zeit: mail.zeit });
      }
    }
  }
  for (const project of projects) {
    const next = text(project.phase_vorschlag, 40);
    if (next) items.push({ art: 'phase', slug: text(project.slug, 80), title: `Phase wechseln? · ${text(project.slug, 80)}`, detail: `Vorschlag: ${phaseName(next)}`, zeit: '' });
  }
  const unassigned = vorgaenge ? count(vorgaenge.mails_unzugeordnet) : 0;
  if (unassigned) items.push({ art: 'post', slug: '', title: `${unassigned} Mail${unassigned === 1 ? '' : 's'} ohne Projekt`, detail: '', zeit: '' });
  return items;
}

function errorText(kind, fallback) {
  if (kind === 'schluessel') return 'Schlüssel passt nicht.';
  if (kind === 'fehler') return fallback || NOT_REACHABLE;
  return NOT_REACHABLE;
}

/** The section of the overview from the two answers (callTool results). */
function pmSection(digest, vorgaenge, nowMs = Date.now()) {
  const base = { id: 'pm', title: 'Projektmanager', items: [], groups: [], board: [], heute: [] };
  if (!digest.ok) return { ...base, state: digest.kind === 'nicht_erreichbar' ? 'aus' : 'fehler', text: errorText(digest.kind, digest.text) };
  const projects = Array.isArray(digest.value.projekte) ? digest.value.projekte.slice(0, 50) : [];
  const groups = [{ title: 'Projekte', items: projects.map(projectItem) }];
  if (vorgaenge.ok) {
    const v = vorgaenge.value;
    const drafts = Array.isArray(v.entwuerfe_wartend) ? v.entwuerfe_wartend.slice(0, 20) : [];
    const warnings = Array.isArray(v.warnungen) ? v.warnungen.slice(0, 20) : [];
    const mails = Array.isArray(v.mails) ? v.mails.slice(0, RECENT_MAILS) : [];
    if (drafts.length) groups.push({ title: 'Wartende Entwürfe', items: drafts.map(draftItem) });
    if (warnings.length) groups.push({ title: 'Warnungen', items: warnings.map(warningItem) });
    const unassigned = count(v.mails_unzugeordnet);
    if (mails.length || unassigned) {
      groups.push({ title: 'Letzte Vorgänge', items: mails.map(mailItem), text: unassigned ? `${unassigned} Mail${unassigned === 1 ? '' : 's'} ohne Projekt.` : '' });
    }
  }
  const summary = projects.length ? `${projects.length} aktive${projects.length === 1 ? 's Projekt' : ' Projekte'}.` : 'Keine aktiven Projekte.';
  const note = vorgaenge.ok ? '' : ` Vorgänge: ${errorText(vorgaenge.kind, vorgaenge.text)}`;
  return {
    ...base, state: projects.length ? 'ok' : 'leer', text: summary + note, groups,
    board: boardOf(projects), heute: todayOf(projects, vorgaenge.ok ? vorgaenge.value : null, nowMs),
  };
}

function hours(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? `${String(value).replace('.', ',')} h` : '';
}

function euro(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? `${Math.round(value).toLocaleString('de-DE')} €` : '';
}

function day(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(value, 40));
  return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

/**
 * The record of one project for the page, from the answers of projekt_lesen, steckbrief_lesen and
 * vorgaenge_lesen: properties (left), timeline (middle), linked things (right). Numbers, phases
 * and dates only: no name of a customer, no title, no words of a mail or an answer.
 */
function projectRecord(slug, projekt, steckbrief, vorgaenge) {
  const zaehler = projekt.zaehler && typeof projekt.zaehler === 'object' ? projekt.zaehler : {};
  const eigenschaften = [
    { name: 'Kürzel', wert: text(projekt.kuerzel, 20) },
    { name: 'Phase', wert: phaseName(text(projekt.phase, 40)) },
    { name: 'Pflichtfelder offen', wert: String(count(zaehler.p1_offen)) },
    { name: 'Felder beantwortet', wert: String(count(zaehler.beantwortet)) },
    { name: 'Felder offen', wert: String(count(zaehler.offen) + count(zaehler.teilweise)) },
  ];
  const phasen = [];
  if (steckbrief) {
    const span = steckbrief.zeitraum && typeof steckbrief.zeitraum === 'object' ? steckbrief.zeitraum : {};
    const zeitraum = [day(span.start), day(span.ende)].filter(Boolean).join(' – ');
    eigenschaften.push(
      { name: 'Stunden', wert: hours(steckbrief.stunden) },
      { name: 'Budget', wert: euro(steckbrief.budget_eur) },
      { name: 'Zeitplan', wert: text(steckbrief.zeitplan_variante, 20) },
      { name: 'Zeitraum', wert: zeitraum },
    );
    for (const phase of Array.isArray(steckbrief.phasen) ? steckbrief.phasen.slice(0, PHASES.length) : []) {
      phasen.push({ name: phaseName(text(phase.phase, 40)), status: text(phase.status, 20), zeit: [day(phase.start), day(phase.ende)].filter(Boolean).join(' – ') });
    }
  }
  const own = (list) => (Array.isArray(list) ? list.filter((entry) => entry && entry.slug === slug) : []);
  const v = vorgaenge || {};
  const drafts = own(v.entwuerfe_wartend).slice(0, 20);
  const warnings = own(v.warnungen).slice(0, 20);
  const zeitleiste = [
    ...own(v.mails).slice(0, 30).map((mail) => ({ title: mail.richtung === 'ein' ? 'Mail kam an' : 'Mail ging hinaus', detail: text(mail.art, 40), zeit: text(mail.zeit, 40) })),
    ...drafts.map((draft) => ({ title: 'Entwurf wartet', detail: [text(draft.art, 40), text(draft.kanal, 40)].filter(Boolean).join(', '), zeit: text(draft.seit, 40) })),
    ...warnings.map((warning) => ({ title: 'Warnung', detail: text(warning.typ, 40), zeit: text(warning.seit, 40) })),
  ].sort((a, b) => (timeOf(b.zeit) || 0) - (timeOf(a.zeit) || 0));
  return {
    slug,
    eigenschaften: eigenschaften.filter((entry) => entry.wert),
    phasen,
    zeitleiste,
    verknuepft: [
      { title: 'Wartende Entwürfe', items: drafts.map(draftItem) },
      { title: 'Warnungen', items: warnings.map(warningItem) },
    ],
  };
}

/**
 * The reader of one project. read(slug) resolves { ok: true, projekt } or { ok: false, text }.
 * The slug is checked here: the page hands over text, and it goes into a call.
 */
function createPmProject({ env = process.env, post = defaultPost } = {}) {
  return async function readProject(input) {
    const config = pmConfig(env);
    if (!config.overviewReady) return { ok: false, text: NOT_SET_UP };
    const slug = typeof input === 'string' ? input.trim() : '';
    if (!SLUG.test(slug)) return { ok: false, text: 'Projekt nicht gefunden.' };
    const [projekt, steckbrief, vorgaenge] = await Promise.all([
      callTool(config.overview, 'projekt_lesen', { slug }, post),
      callTool(config.overview, 'steckbrief_lesen', { slug }, post),
      callTool(config.overview, 'vorgaenge_lesen', { limit: 50 }, post),
    ]);
    if (!projekt.ok) return { ok: false, text: projekt.kind === 'fehler' ? 'Projekt nicht gefunden.' : errorText(projekt.kind) };
    return { ok: true, projekt: projectRecord(slug, projekt.value, steckbrief.ok ? steckbrief.value : null, vorgaenge.ok ? vorgaenge.value : null) };
  };
}

/**
 * The overview reader. Keeps the last good section: when the service is not reachable the page
 * shows the last data with its time (`stand`) and the calm sentence.
 */
function createPmOverview({ env = process.env, post = defaultPost, now = () => new Date() } = {}) {
  let lastGood = null;
  return async function readPm() {
    const config = pmConfig(env);
    if (!config.overviewReady) return { id: 'pm', title: 'Projektmanager', state: 'aus', text: NOT_SET_UP, items: [], groups: [] };
    const [digest, vorgaenge] = await Promise.all([
      callTool(config.overview, 'digest', {}, post),
      callTool(config.overview, 'vorgaenge_lesen', { limit: 20 }, post),
    ]);
    const section = pmSection(digest, vorgaenge, now().getTime());
    if (digest.ok) {
      lastGood = { ...section, stand: now().toISOString() };
      return lastGood;
    }
    if (digest.kind === 'nicht_erreichbar' && lastGood) {
      return { ...lastGood, state: 'aus', text: `${NOT_REACHABLE} Letzter Stand bleibt stehen.` };
    }
    return section;
  };
}

/**
 * The chat. One message at a time; the answer comes in the same request.
 * send(text) resolves { ok: true, antwort } or { ok: false, text } (a sentence for the page).
 */
function createPmChat({ env = process.env, post = defaultPost, nowMs = () => Date.now(), log = () => {} } = {}) {
  let busy = false;
  let waitUntil = 0;

  function state() {
    const ready = pmConfig(env).chatReady;
    return { aktiv: ready, text: ready ? '' : CHAT_NOT_SET_UP };
  }

  async function send(input) {
    const config = pmConfig(env);
    if (!config.chatReady) return { ok: false, text: CHAT_NOT_SET_UP };
    const message = typeof input === 'string' ? input.trim() : '';
    if (!message) return { ok: false, text: 'Bitte zuerst etwas schreiben.' };
    if (message.length > CHAT_MAX_INPUT) return { ok: false, text: `Höchstens ${CHAT_MAX_INPUT} Zeichen.` };
    if (busy) return { ok: false, text: 'Die letzte Nachricht läuft noch.' };
    if (nowMs() < waitUntil) return { ok: false, text: `Zu viele Versuche. Bitte in ${Math.ceil((waitUntil - nowMs()) / 1000)} s wieder.` };
    busy = true;
    try {
      let answer;
      try {
        answer = await post(config.chat.url, {
          headers: {
            Authorization: `Bearer ${config.chat.token}`,
            'x-openclaw-session-key': config.chat.session,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model: 'openclaw/default', messages: [{ role: 'user', content: message }] }),
          timeoutMs: CHAT_TIMEOUT_MS,
        });
      } catch (_) {
        return { ok: false, text: NOT_REACHABLE };
      }
      if (answer.status === 401) return { ok: false, text: 'Schlüssel passt nicht.' };
      if (answer.status === 404 || answer.status === 405) return { ok: false, text: 'Chat ist auf dem Server ausgeschaltet.' };
      if (answer.status === 429) {
        const seconds = parseInt(answer.headers && answer.headers['retry-after'], 10);
        waitUntil = nowMs() + (Number.isInteger(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 60) * 1000;
        return { ok: false, text: `Zu viele Versuche. Bitte in ${Math.ceil((waitUntil - nowMs()) / 1000)} s wieder.` };
      }
      let body = null;
      try { body = JSON.parse(answer.text); } catch (_) { body = null; }
      if (answer.status === 400) {
        const reason = body && body.error && typeof body.error.message === 'string' ? body.error.message.slice(0, 200) : '';
        log(`[PM-Chat] Anfrage abgelehnt (400)${reason ? `: ${reason}` : ''}`);
        return { ok: false, text: 'Die Anfrage wurde abgelehnt.' };
      }
      if (answer.status !== 200) return { ok: false, text: NOT_REACHABLE };
      const content = body && Array.isArray(body.choices) && body.choices[0] && body.choices[0].message
        ? body.choices[0].message.content : undefined;
      if (typeof content !== 'string') return { ok: false, text: NOT_REACHABLE };   // not readable: no raw text
      return { ok: true, antwort: content.slice(0, CHAT_MAX_ANSWER) };
    } finally {
      busy = false;
    }
  }

  return { state, send };
}

module.exports = {
  pmConfig, rpcPayload, toolResult, callTool, pmSection, createPmOverview, createPmChat, createPmProject, PHASES,
  NOT_REACHABLE, NOT_SET_UP, CHAT_NOT_SET_UP, CHAT_TIMEOUT_MS, OVERVIEW_TIMEOUT_MS,
};
