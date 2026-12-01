/**
 * The work list of the entry "Auftraege", main-process side: the Auftragsbuch (M8, auftrag.auftraege)
 * and the K1 orders of the brain (brain_agent_auftraege), both read from the Auftragsbuch service
 * (vibemind-os spaces/auftragsbuch/tafel.py, GET /tafel). Projects and their sub-orders are written
 * by hand only (POST /tafel/projekt, /tafel/aufgabe, /tafel/stand); they lie at von = an = 'hand',
 * where no agent picks them up. Nothing here releases, sends or gives work to an agent.
 *
 * AUFTRAGSBUCH_TAFEL_URL (base address of the service) and AUFTRAGSBUCH_TAFEL_SCHLUESSEL (its own key
 * for the board, not the key of the MCP). Both stay here: never to the page, never into the log.
 * The page gets plain cards; it shows everything as text.
 */
const TIMEOUT_MS = 15000;
const NOT_SET_UP = 'Auftragsbuch nicht eingerichtet.';
const NOT_REACHABLE = 'Auftragsbuch nicht erreichbar.';

// The five columns of the board, in order.
const SPALTEN = [
  ['offen', 'Offen'],
  ['arbeit', 'In Arbeit'],
  ['wartet', 'Wartet auf dich'],
  ['fertig', 'Fertig'],
  ['fehler', 'Fehler'],
];
const SPALTE_BUCH = {
  offen: 'offen', in_arbeit: 'arbeit', erzeugt: 'arbeit', werkbank: 'arbeit', wartet_freigabe: 'wartet',
  fertig: 'fertig', fehler: 'fehler', abgelaufen: 'fehler', abgebrochen: 'fehler',
};
const SPALTE_K1 = { offen: 'offen', laeuft: 'arbeit', fertig: 'fertig', fehler: 'fehler', abgelehnt: 'fehler', abgelaufen: 'fehler' };
const STAND_WORT = {
  offen: 'offen', in_arbeit: 'in Arbeit', erzeugt: 'erzeugt', werkbank: 'auf der Werkbank', wartet_freigabe: 'wartet auf Freigabe',
  fertig: 'fertig', fehler: 'Fehler', abgelaufen: 'abgelaufen', abgebrochen: 'abgebrochen', laeuft: 'läuft', abgelehnt: 'abgelehnt',
};
const BEREICHE = ['sales', 'marketing', 'brain'];
const ART_WORT = { reel: 'Reel', video: 'Video', probe: 'Probe', projekt: 'Projekt', aufgabe: 'Teilauftrag' };
const TAETIGKEIT = { idea_expand: 'Idee ausbauen', idea_group: 'Ideen ordnen', idea_whitepaper: 'White Paper',
  'idea.bewerten': 'Bewertung', 'idea.todo_erledigen': 'To-do erledigen' };

function text(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function zeit(value) {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime()) ? value : '';
}

function cleanUrl(value) {
  const roh = typeof value === 'string' ? value.trim() : '';
  if (!roh) return '';
  try {
    const url = new URL(roh);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.href.endsWith('/') ? url.href : `${url.href}/`;
  } catch (_) {
    return '';
  }
}

function tafelConfig(env = process.env) {
  const url = cleanUrl(env.AUFTRAGSBUCH_TAFEL_URL);
  const token = typeof env.AUFTRAGSBUCH_TAFEL_SCHLUESSEL === 'string' ? env.AUFTRAGSBUCH_TAFEL_SCHLUESSEL.trim() : '';
  return { url, token, ready: Boolean(url && token) };
}

/** One card of the Auftragsbuch. */
function karteAusBuch(z) {
  const eingabe = z && typeof z.eingabe === 'object' && z.eingabe ? z.eingabe : {};
  const projekt = z && typeof z.projekt === 'object' && z.projekt ? z.projekt : null;
  const art = text(z.art, 40);
  const stand = text(z.stand, 40);
  const bereich = BEREICHE.filter((b) => b === z.von || b === z.an || b === eingabe.bereich);
  const titel = text(projekt && projekt.titel) || text(eingabe.titel) || ART_WORT[art] || art || 'Auftrag';
  const verlauf = Array.isArray(z.verlauf) ? z.verlauf.slice(-30).filter((v) => v && typeof v === 'object').map((v) => ({
    stand: text(v.stand, 40), zeit: zeit(v.zeit), was: text(v.was) || text(v.fehler),
  })) : [];
  return {
    quelle: 'buch',
    id: text(z.id, 40),
    titel,
    art,
    artWort: ART_WORT[art] || art,
    von: text(z.von, 20),
    an: text(z.an, 20),
    bereich,
    firma: text(z.laden, 80),
    stand,
    standWort: STAND_WORT[stand] || stand,
    spalte: SPALTE_BUCH[stand] || 'fehler',
    hand: z.von === 'hand',
    frist: zeit(z.frist_bis),
    angelegt: zeit(z.angelegt),
    geaendert: zeit(z.geaendert),
    eltern: text(z.eltern_id, 40),
    wurzel: text(z.wurzel_id, 40),
    tiefe: Number.isInteger(z.tiefe) ? z.tiefe : 0,
    ergebnis: text(z.ergebnis, 600),
    fehler: text(z.fehler, 300),
    projekt: projekt ? { titel: text(projekt.titel, 120), ziel: text(projekt.ziel, 1000) } : null,
    kontakt: text(z.lead_ref, 200),
    verlauf,
  };
}

/** One card of the K1 orders of the brain (a source of its own: no chain in the book, a plan instead). */
function karteAusK1(z) {
  const stand = text(z.status, 40);
  const faehigkeit = text(z.capability, 80);
  const agent = text(z.agent, 80);
  const beendet = zeit(z.beendet);
  return {
    quelle: 'k1',
    id: text(z.id, 40),
    titel: (TAETIGKEIT[faehigkeit] || faehigkeit || 'Auftrag an einen Agenten') + (agent ? ` · ${agent}` : ''),
    art: faehigkeit,
    artWort: 'K1',
    von: 'brain',
    an: agent,
    bereich: ['brain'],
    firma: '',
    stand,
    standWort: STAND_WORT[stand] || stand,
    spalte: SPALTE_K1[stand] || 'fehler',
    hand: false,
    frist: zeit(z.frist),
    angelegt: zeit(z.angelegt),
    geaendert: beendet || zeit(z.begonnen) || zeit(z.angelegt),
    eltern: '',
    wurzel: '',
    tiefe: 0,
    plan: text(z.trace_id, 80) || text(z.plan_id, 80),
    auftrag: text(z.auftrag, 500),
    ergebnis: text(z.ergebnis, 600),
    fehler: text(z.fehler, 300) || text(z.grund, 300),
    projekt: null,
    kontakt: '',
    verlauf: [],
  };
}

/** What the page gets from one answer of GET /tafel. */
function tafelAusAntwort(antwort) {
  const buch = Array.isArray(antwort && antwort.auftraege) ? antwort.auftraege : [];
  const k1 = Array.isArray(antwort && antwort.k1) ? antwort.k1 : [];
  const karten = [
    ...buch.filter((z) => z && typeof z === 'object' && z.id).map(karteAusBuch),
    ...k1.filter((z) => z && typeof z === 'object' && z.id).map(karteAusK1),
  ];
  return { ok: true, laden: text(antwort && antwort.laden, 80), spalten: SPALTEN.map(([id, title]) => ({ id, title })), karten };
}

async function defaultRequest(url, { method, headers, body }) {
  const response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let data = null;
  try { data = await response.json(); } catch (_) { data = null; }
  return { status: response.status, data };
}

/** A client over the service; never throws, answers { ok, ... } or { ok: false, text }. */
function createTafel({ env = process.env, request = defaultRequest } = {}) {
  const config = tafelConfig(env);

  async function call(method, pfad, body) {
    if (!config.ready) return { ok: false, text: NOT_SET_UP };
    let antwort;
    try {
      antwort = await request(new URL(pfad, config.url).href, {
        method,
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (_) {
      return { ok: false, text: NOT_REACHABLE };
    }
    if (antwort && antwort.status === 200 && antwort.data && typeof antwort.data === 'object') return { ok: true, data: antwort.data };
    // A refusal of the service (400) comes with a fixed sentence; anything else stays calm and short.
    const fehler = antwort && antwort.status === 400 && antwort.data ? text(antwort.data.fehler) : '';
    if (fehler) return { ok: false, text: fehler };
    if (antwort && antwort.status === 401) return { ok: false, text: 'Der Schlüssel für das Auftragsbuch passt nicht.' };
    return { ok: false, text: NOT_REACHABLE };
  }

  return {
    async lesen(tage) {
      const zahl = Number.isInteger(tage) && tage > 0 && tage <= 365 ? tage : 30;
      const antwort = await call('GET', `tafel?tage=${zahl}`);
      return antwort.ok ? tafelAusAntwort(antwort.data) : antwort;
    },
    async projektAnlegen(daten) {
      const d = daten && typeof daten === 'object' ? daten : {};
      const antwort = await call('POST', 'tafel/projekt', {
        titel: text(d.titel, 120), ziel: text(d.ziel, 1000), frist: text(d.frist, 10), kontakt: text(d.kontakt, 200),
      });
      return antwort.ok ? { ok: true, id: text(antwort.data.id, 40) } : antwort;
    },
    async aufgabeAnlegen(daten) {
      const d = daten && typeof daten === 'object' ? daten : {};
      const body = { eltern: text(d.eltern, 40), titel: text(d.titel, 120) };
      if (BEREICHE.includes(d.bereich)) body.bereich = d.bereich;
      if (text(d.frist, 10)) body.frist = text(d.frist, 10);
      const antwort = await call('POST', 'tafel/aufgabe', body);
      return antwort.ok ? { ok: true, id: text(antwort.data.id, 40) } : antwort;
    },
    async standSetzen(daten) {
      const d = daten && typeof daten === 'object' ? daten : {};
      const antwort = await call('POST', 'tafel/stand', { id: text(d.id, 40), von: text(d.von, 20), nach: text(d.nach, 20) });
      if (!antwort.ok) return antwort;
      return antwort.data.geaendert === true
        ? { ok: true }
        : { ok: false, text: 'Der Stand hat sich inzwischen geändert. Bitte neu laden.' };
    },
  };
}

module.exports = { createTafel, tafelConfig, tafelAusAntwort, karteAusBuch, karteAusK1, SPALTEN, NOT_SET_UP, NOT_REACHABLE };
