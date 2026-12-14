/**
 * Brands (Marken) under one umbrella organisation, as far as the app needs them.
 *
 * MARKENFAEHIG names the spaces whose service keeps its data per brand: only they get the active brand
 * as the header X-VibeMind-Organisation (external-spaces.js authFor) and are loaded again when the brand
 * changes. In Welle 0 the list is empty; tests hand in a list of their own as a parameter.
 * The Desktop space never depends on the brand.
 */

/** The spaces that follow the active brand. Empty in Welle 0. */
const MARKENFAEHIG = Object.freeze([]);

/** The short name of a brand: a letter first, then letters and digits, 2 to 31 characters, no - or _. */
const KURZNAME = /^[a-z][a-z0-9]{1,30}$/;

/** True when the space follows the active brand. `liste` defaults to MARKENFAEHIG. */
function markenfaehig(spaceId, liste = MARKENFAEHIG) {
  return typeof spaceId === 'string' && Array.isArray(liste) && liste.includes(spaceId);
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

module.exports = { MARKENFAEHIG, KURZNAME, markenfaehig, kurznameVorschlag };
