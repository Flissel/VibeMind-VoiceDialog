/**
 * Which spaces a signed-in person does not get.
 *
 * The access service answers with the spaces a person may use (`erlaubt`). Everything else the app
 * knows is hidden, with the same switch that hides a space switched off (space-switches.js): no tab,
 * no model in the scene, no way in.
 *
 * `erlaubt === null` means the sign-in is switched off: nothing is hidden for that reason, except the
 * role spaces (ROLLEN_BEREICHE). They come only with a role in the signed-in organisation, so without
 * the sign-in nobody gets them.
 *
 * The names are the ids of the app's own spaces (BUILT_IN_SPACE_IDS and the external and custom
 * spaces of external-spaces.js); these are the names an organisation's admin ticks. A role space is not
 * one of them: a "verwaltung" in the areas of an organisation gives nothing (mitRolle).
 */
const { hiddenSpaces } = require('./space-switches');

/** Spaces given by the role of the person, never by the areas of the organisation. */
const ROLLEN_BEREICHE = Object.freeze(['verwaltung']);

const istRolle = (id) => ROLLEN_BEREICHE.includes(id);
const ohneAnmeldung = (erlaubt) => erlaubt === null || erlaubt === undefined;

/**
 * The spaces of the organisation (`bereiche`) without the role spaces, and with 'verwaltung' when the
 * person may administer the organisation (operator or its admin: zugang-sitzung.js, `verwalten`).
 */
function mitRolle(bereiche, verwalten) {
  const liste = (bereiche || []).filter((id) => !istRolle(id));
  return verwalten === true ? [...liste, 'verwaltung'] : liste;
}

/** The ids of `alle` that are not allowed. With the sign-in off only the role spaces. */
function verborgen(alle, erlaubt) {
  if (ohneAnmeldung(erlaubt)) return alle.filter(istRolle);
  const darf = new Set(erlaubt);
  return alle.filter((id) => !darf.has(id));
}

/** Of the external spaces only the allowed ones. With the sign-in off all but the role spaces. */
function erlaubteExterne(spaces, erlaubt) {
  if (ohneAnmeldung(erlaubt)) return spaces.filter((space) => !istRolle(space.id));
  const darf = new Set(erlaubt);
  return spaces.filter((space) => darf.has(space.id));
}

/** Everything hidden: switched off by the environment, or not allowed. Each id once. */
function verborgeneBereiche(env, erlaubt, alle) {
  return [...new Set([...hiddenSpaces(env), ...verborgen(alle, erlaubt)])];
}

/** Where the app opens: `wunsch` when it is shown, else the first shown space, else ''. */
function startBereich(reihenfolge, verborgene, wunsch = 'ideas') {
  const weg = new Set(verborgene);
  return [wunsch, ...reihenfolge].find((id) => !weg.has(id)) || '';
}

module.exports = { ROLLEN_BEREICHE, mitRolle, verborgen, erlaubteExterne, verborgeneBereiche, startBereich };
