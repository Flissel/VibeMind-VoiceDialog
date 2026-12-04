/**
 * Which spaces a signed-in person does not get.
 *
 * The access service answers with the spaces a person may use (`erlaubt`). Everything else the app
 * knows is hidden, with the same switch that hides a space switched off (space-switches.js): no tab,
 * no model in the scene, no way in.
 *
 * `erlaubt === null` means the sign-in is switched off: nothing is hidden for that reason.
 *
 * The names are the ids of the app's own spaces (BUILT_IN_SPACE_IDS and the external and custom
 * spaces of external-spaces.js); these are the names an organisation's admin ticks.
 */
const { hiddenSpaces } = require('./space-switches');

/** The ids of `alle` that are not allowed. */
function verborgen(alle, erlaubt) {
  if (erlaubt === null || erlaubt === undefined) return [];
  const darf = new Set(erlaubt);
  return alle.filter((id) => !darf.has(id));
}

/** Of the external spaces only the allowed ones. */
function erlaubteExterne(spaces, erlaubt) {
  if (erlaubt === null || erlaubt === undefined) return spaces;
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

module.exports = { verborgen, erlaubteExterne, verborgeneBereiche, startBereich };
