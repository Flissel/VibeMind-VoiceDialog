/**
 * The group Verwaltung: four spaces that share one tab and show as its sub-pages, in this order.
 *
 * Each of them stays a space of its own, with its id, its view, its session and its entry in
 * external-spaces.js; the group only says which tab it belongs to and what its sub-page is called.
 * Who may see which of them is decided elsewhere (zugang-bereiche.js).
 */

/** Height of the bar with the sub-pages, below the tab bar. */
const LEISTE_HOEHE = 34;

const GRUPPE = Object.freeze({ id: 'verwaltung', label: 'Verwaltung', icon: '\u{1F511}' });

/** [id of the space, name of its sub-page], in the order of the bar. */
const SEITEN = Object.freeze([
  ['verwaltung', 'Organisation'],
  ['orders', 'Aufträge'],
  ['abrechnung', 'Angebote und Verträge'],
  ['portfolio', 'Portfolio'],
]);

const JE_SPACE = new Map(SEITEN.map(([space, seite], platz) => [space, Object.freeze({ ...GRUPPE, seite, platz })]));

/** The group of a space: { id, label, icon, seite, platz } (id, label and icon of the group), or null when it has none. */
function gruppeVon(id) {
  return JE_SPACE.get(id) || null;
}

module.exports = { gruppeVon, LEISTE_HOEHE };
