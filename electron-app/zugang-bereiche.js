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
 *
 * A custom space (id custom-...) belongs to one brand, its org (custom-spaces.js; none means vibemind). It is
 * shown only while that brand is active, whatever the areas say; with no active brand (`marke` '', also with
 * the sign-in off) the app goes by vibemind. A custom id the file does not name is hidden.
 *
 * The spaces of NUR_HEIMMARKE (Auftraege) belong to the home brand (HEIM_MARKE): with the sign-in on they show
 * only while it is active, and with no active brand they are hidden. With the sign-in off they show like every other space.
 */
const { hiddenSpaces } = require('./space-switches');
const { HEIM_MARKE } = require('./custom-spaces');

/** Spaces given by the role of the person, never by the areas of the organisation. */
const ROLLEN_BEREICHE = Object.freeze(['verwaltung']);

/** Spaces that show, with the sign-in on, only while the home brand is active. */
const NUR_HEIMMARKE = Object.freeze(['orders']);

const istRolle = (id) => ROLLEN_BEREICHE.includes(id);
const ohneAnmeldung = (erlaubt) => erlaubt === null || erlaubt === undefined;
const istCustom = (id) => typeof id === 'string' && id.startsWith('custom-');
/** The brand the app goes by: the active one, or vibemind while there is none. */
const aktiveMarke = (marke) => (typeof marke === 'string' && marke ? marke : HEIM_MARKE);

/**
 * True when the sign-in is on and the space belongs to the home brand alone, but `marke` is not that brand.
 * No active brand ('') counts as another one here, unlike in aktiveMarke. Says nothing about `erlaubt` itself.
 */
function heimGesperrt(id, erlaubt, marke) {
  return !ohneAnmeldung(erlaubt) && NUR_HEIMMARKE.includes(id) && marke !== HEIM_MARKE;
}

/** True when the space may show on the brand: every space of the app, a custom one only on its own org. */
function zurMarke(space, marke) {
  if (!istCustom(space.id)) return true;
  const org = space.org === undefined ? HEIM_MARKE : space.org;
  return org === aktiveMarke(marke);
}

/** The custom ids of `alle` that belong to another brand, by the custom spaces file of `env`; an unknown one too. */
function markenfremd(env, alle, marke) {
  const ids = alle.filter(istCustom);
  if (!ids.length) return [];
  const { resolveSpaces } = require('./external-spaces'); // late: external-spaces requires this module
  const bekannt = new Map(resolveSpaces(env).filter((space) => istCustom(space.id)).map((space) => [space.id, space]));
  return ids.filter((id) => !bekannt.has(id) || !zurMarke(bekannt.get(id), marke));
}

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

/**
 * Of the external spaces only the allowed ones, and of the custom ones only those of the brand `marke` (the
 * active short name, '' while there is none), those of NUR_HEIMMARKE only on the home brand. With the sign-in
 * off all but the role spaces.
 */
function erlaubteExterne(spaces, erlaubt, marke = '') {
  const passend = spaces.filter((space) => zurMarke(space, marke));
  if (ohneAnmeldung(erlaubt)) return passend.filter((space) => !istRolle(space.id));
  const darf = new Set(erlaubt);
  return passend.filter((space) => darf.has(space.id) && !heimGesperrt(space.id, erlaubt, marke));
}

/** Everything hidden: switched off by the environment, not allowed, or not of the active brand (custom, NUR_HEIMMARKE). Each id once. */
function verborgeneBereiche(env, erlaubt, alle, marke = '') {
  const gesperrt = alle.filter((id) => heimGesperrt(id, erlaubt, marke));
  return [...new Set([...hiddenSpaces(env), ...verborgen(alle, erlaubt), ...gesperrt, ...markenfremd(env, alle, marke)])];
}

/** Where the app opens: `wunsch` when it is shown, else the first shown space, else ''. */
function startBereich(reihenfolge, verborgene, wunsch = 'ideas') {
  const weg = new Set(verborgene);
  return [wunsch, ...reihenfolge].find((id) => !weg.has(id)) || '';
}

module.exports = { ROLLEN_BEREICHE, NUR_HEIMMARKE, heimGesperrt, mitRolle, verborgen, erlaubteExterne, verborgeneBereiche, startBereich };
