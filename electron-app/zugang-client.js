/**
 * The one part of the app that talks to the access service.
 *
 * Everything else in the app knows only what this file returns; a later move to another sign-in
 * service replaces this file and nothing else.
 *
 * Runs in the main process. Password and sign-in go to the address given here and nowhere else:
 * no redirect is followed, the request carries no Origin header (it does not come from a web page),
 * and nothing of it is ever logged. Every method resolves; it never throws:
 *
 *   { ok: true, … }                                   the answer, checked for its shape
 *   { ok: false, art, text }                          art: 'abgelehnt' (401), 'kein-zugang' (403),
 *                                                     'ungueltig' (422; for a new brand also 409),
 *                                                     'gebremst' (429),
 *                                                     'nicht-erreichbar' (network, time, anything else)
 *
 * `text` is the sentence the service gave for the person in front of the app, or ''.
 */
const http = require('node:http');
const https = require('node:https');

const TIMEOUT_MS = 8000;
const BODY_MAX = 64 * 1024;
const TEXT_MAX = 300;
const TOKEN = /^[\x21-\x7e]{1,8192}$/;
const ARTEN = { 401: 'abgelehnt', 403: 'kein-zugang', 422: 'ungueltig', 429: 'gebremst' };

/** One request; resolves { status, text } or rejects. Never follows a redirect. */
function rufEinmal({ url, methode, bearer, koerper, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const body = koerper === undefined ? null : Buffer.from(JSON.stringify(koerper), 'utf8');
    const headers = { Accept: 'application/json', 'Content-Length': body ? String(body.length) : '0' };
    if (body) headers['Content-Type'] = 'application/json';
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || undefined,
      path: url.pathname + url.search,
      method: methode,
      headers,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > BODY_MAX) {
          req.destroy(new Error('too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const fehler = (art, text = '') => ({ ok: false, art, text });
const istText = (value) => typeof value === 'string' && value.length > 0;
const istToken = (value) => typeof value === 'string' && TOKEN.test(value);

function jsonVon(text) {
  if (typeof text !== 'string' || text.length > BODY_MAX) return undefined;
  try {
    return JSON.parse(text);
  } catch (_) {
    return undefined;
  }
}

/** The sentence of a refusal: FastAPI's `detail` when it is plain text. */
function textVon(text) {
  const data = jsonVon(text);
  const detail = data && typeof data === 'object' ? data.detail : undefined;
  return typeof detail === 'string' ? detail.slice(0, TEXT_MAX) : '';
}

function sitzungVon(data) {
  if (!data || typeof data !== 'object') return null;
  if (!istToken(data.access_token) || !istToken(data.refresh_token)) return null;
  if (!Number.isInteger(data.expires_at) || data.expires_at <= 0) return null;
  return { ok: true, access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at };
}

function organisationenVon(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.organizations)) return null;
  const liste = [];
  for (const o of data.organizations) {
    if (!o || typeof o !== 'object' || !istText(o.id) || !istText(o.slug) || !istText(o.name)) return null;
    liste.push({
      id: o.id, slug: o.slug, name: o.name, admin: o.admin === true,
      art: o.art === 'ueber' ? 'ueber' : 'marke',     // the umbrella above the brands, or a brand
      via: o.via === 'ueber' ? 'ueber' : 'mitglied',  // direct member, or through the umbrella
    });
  }
  return { ok: true, betreiber: data.betreiber === true, organisationen: liste };
}

function markeVon(data) {
  const org = data && typeof data === 'object' ? data.organization : null;
  if (!org || typeof org !== 'object' || !istText(org.slug) || !istText(org.name)) return null;
  return { ok: true, organisation: { slug: org.slug, name: org.name } };
}

function zugangVon(data) {
  const org = data && typeof data === 'object' ? data.organization : null;
  const access = data && typeof data === 'object' ? data.access : null;
  if (!org || typeof org !== 'object' || !istText(org.id) || !istText(org.slug)) return null;
  if (!access || typeof access !== 'object' || !Array.isArray(access.spaces)) return null;
  if (!access.spaces.every(istText)) return null;
  let gesperrt = null;
  if (access.blocked !== null && access.blocked !== undefined) {
    if (typeof access.blocked !== 'object') return null;
    gesperrt = {
      ebene: typeof access.blocked.level === 'string' ? access.blocked.level : '',
      meldung: typeof access.blocked.message === 'string' ? access.blocked.message.slice(0, TEXT_MAX) : '',
    };
  }
  return { ok: true, organisation: { id: org.id, slug: org.slug }, gesperrt, bereiche: [...new Set(access.spaces)] };
}

// marks a call that carries no sign-in (sign in, renew); every other call needs a usable one
const KEIN_BEARER = Symbol('kein-bearer');

function bauen({ adresse, ruf = rufEinmal, timeoutMs = TIMEOUT_MS }) {
  const basis = new URL(adresse.origin);

  /**
   * `lesen`: body -> result or null. Without it the call has no body to read (204).
   * `gut`: the status of a good answer with a body. `arten`: which refusals carry a sentence.
   */
  async function frage(methode, pfad, { bearer, koerper, lesen, gut = 200, arten = ARTEN }) {
    if (bearer !== KEIN_BEARER && !istToken(bearer)) return fehler('abgelehnt');
    if (bearer === KEIN_BEARER) bearer = undefined;
    let antwort;
    try {
      antwort = await ruf({ url: new URL(pfad, basis), methode, bearer, koerper, timeoutMs });
    } catch (_) {
      return fehler('nicht-erreichbar');
    }
    const status = antwort && antwort.status;
    if (arten[status]) return fehler(arten[status], textVon(antwort.text));
    if (!lesen) return status === 204 || status === 200 ? { ok: true } : fehler('nicht-erreichbar');
    if (status !== gut) return fehler('nicht-erreichbar');
    return lesen(jsonVon(antwort.text)) || fehler('nicht-erreichbar');
  }

  return {
    anmelden: (mail, passwort) => frage('POST', '/v1/anmelden', { bearer: KEIN_BEARER, koerper: { mail, passwort }, lesen: sitzungVon }),
    erneuern: (refresh_token) => frage('POST', '/v1/erneuern', { bearer: KEIN_BEARER, koerper: { refresh_token }, lesen: sitzungVon }),
    abmelden: (access_token) => frage('POST', '/v1/abmelden', { bearer: access_token }),
    passwort: (access_token, alt, neu) => frage('POST', '/v1/passwort', {
      bearer: access_token, koerper: { passwort_alt: alt, passwort_neu: neu },
    }),
    organisationen: (access_token) => frage('GET', '/v1/organisationen', { bearer: access_token, lesen: organisationenVon }),
    zugang: (access_token, slug) => frage('GET', `/v1/zugang?organization=${encodeURIComponent(slug)}`, {
      bearer: access_token, lesen: zugangVon,
    }),
    // 409 here is a sentence for the person (name taken, no umbrella), not a fault of the service
    markeAnlegen: (access_token, kurzname, name) => frage('POST', '/v1/ueber/marken', {
      bearer: access_token, koerper: { kurzname, name }, lesen: markeVon, gut: 201, arten: { ...ARTEN, 409: 'ungueltig' },
    }),
  };
}

module.exports = { TIMEOUT_MS, BODY_MAX, bauen, rufEinmal };
