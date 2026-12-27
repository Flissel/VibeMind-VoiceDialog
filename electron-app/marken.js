/**
 * Brands (Marken) under one umbrella organisation, as far as the app needs them.
 *
 * MARKENFAEHIG names the spaces whose service keeps its data per brand: only they get the active brand
 * as the header X-VibeMind-Organisation (external-spaces.js authFor, dashboard-manager.js for the Coding
 * page 'projects', video-quellen.js for "Aus dem Marketing" in the Video Studio) and are loaded again
 * when the brand changes. Sales joins them only with SALES_ANMELDUNG=an (markenfaehigeListe), the list
 * the app goes by. Tests may hand in a list of their own.
 * The Desktop space never depends on the brand. Verwaltung follows it by its address (org=), a custom
 * space by its org (zugang-bereiche.js); neither is in this list.
 */

/** The spaces that always follow the active brand: Abrechnung, Portfolio, the Coding page and Marketing. */
const MARKENFAEHIG = Object.freeze(['abrechnung', 'portfolio', 'projects', 'marketing']);

/** The switch that hands Sales the sign-in of the app and the active brand; the value `an` turns it on. */
const SALES_SCHALTER = 'SALES_ANMELDUNG';

/** The short name of a brand: a letter first, then letters and digits, 2 to 31 characters, no - or _. */
const KURZNAME = /^[a-z][a-z0-9]{1,30}$/;

/** True when the space follows the active brand. `liste` defaults to MARKENFAEHIG. */
function markenfaehig(spaceId, liste = MARKENFAEHIG) {
  return typeof spaceId === 'string' && Array.isArray(liste) && liste.includes(spaceId);
}

/** True when the switch `name` of the environment says `an` (spaces and case do not count); no other value does. */
function schalterAn(env, name) {
  const wert = env[name];
  return typeof wert === 'string' && wert.trim().toLowerCase() === 'an';
}

/** The spaces that follow the active brand in this environment: MARKENFAEHIG, and Sales with SALES_ANMELDUNG=an. */
function markenfaehigeListe(env = process.env) {
  return schalterAn(env, SALES_SCHALTER) ? [...MARKENFAEHIG, 'sales'] : MARKENFAEHIG;
}

/**
 * A suggestion for the short name of a new brand from its name: lower case, umlauts written out,
 * everything but a-z and 0-9 dropped, leading digits dropped, at most 31 characters.
 * Always a valid short name (KURZNAME) or ''.
 */
function kurznameVorschlag(name) {
  if (typeof name !== 'string') return '';
  const vorschlag = name.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '')
    .replace(/^[0-9]+/, '')
    .slice(0, 31);
  return KURZNAME.test(vorschlag) ? vorschlag : '';
}

module.exports = { MARKENFAEHIG, SALES_SCHALTER, KURZNAME, markenfaehig, markenfaehigeListe, schalterAn, kurznameVorschlag };
