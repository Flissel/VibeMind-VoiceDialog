/**
 * When this machine was started, as a number to compare.
 *
 * A sign-in is kept until the machine restarts. The app stores the start of the machine with the
 * sign-in and throws the sign-in away when the machine has been started again since.
 *
 * The start is "now minus the time the machine has been up". Both are read at different moments and
 * the clock gets corrected now and then, so two readings of the same start differ by a little:
 * TOLERANZ seconds count as the same start. A clock set by more than that asks for a new sign-in,
 * which is the safe side.
 *
 * Known limit: with Windows "fast startup" a shutdown keeps the uptime running; only "Restart"
 * counts as a restart there.
 */
const os = require('node:os');

const TOLERANZ = 120;

/** The start of the machine in whole seconds since 1970. */
function kennung(uptime = os.uptime, jetzt = Date.now) {
  return Math.round(jetzt() / 1000 - uptime());
}

function gleich(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= TOLERANZ;
}

module.exports = { TOLERANZ, kennung, gleich };
