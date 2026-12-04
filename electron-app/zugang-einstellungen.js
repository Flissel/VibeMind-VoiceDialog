/**
 * Settings of the sign-in: a switch and the address of the access service.
 *
 * VIBEMIND_ANMELDUNG=an turns the sign-in on; anything else leaves the app as it was. The default is
 * off on purpose: an update of the app must not lock anybody out while no access service is running.
 *
 * VIBEMIND_ZUGANG_URL is the address of the access service. The sign-in goes there and nowhere else,
 * so the address has to be https, or plain http to this machine only (the rule of events-access.js).
 * Switched on without a usable address the app stays closed (fehler: 'kein-ziel'): it never falls
 * back to "no sign-in".
 */
const ON = /^(an|ein|on|true|1|ja)$/i;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The origin the sign-in may go to, or null. Path, query and fragment are dropped. */
function adresseVon(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let url;
  try {
    url = new URL(text.trim());
  } catch (_) {
    return null;
  }
  if (url.username || url.password) return null;
  const ok = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  return ok ? new URL(url.origin) : null;
}

function lesen(env = process.env) {
  const schalter = typeof env.VIBEMIND_ANMELDUNG === 'string' ? env.VIBEMIND_ANMELDUNG.trim() : '';
  if (!ON.test(schalter)) return { modus: 'aus', adresse: null, fehler: '' };
  const adresse = adresseVon(env.VIBEMIND_ZUGANG_URL);
  return { modus: 'an', adresse, fehler: adresse ? '' : 'kein-ziel' };
}

module.exports = { lesen, adresseVon };
