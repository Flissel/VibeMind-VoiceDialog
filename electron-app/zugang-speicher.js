/**
 * Where the sign-in is kept between two starts of the app.
 *
 * `anmeldung.bin` holds the sign-in, encrypted by the operating system (Electron safeStorage; on
 * Windows only the same Windows user can read it). It is never written in plain text: without
 * encryption the sign-in is kept in memory only and ends when the app closes.
 *
 * `wahl.json` holds the short name of the organisation chosen last. It is no secret and outlives a
 * sign-out, so a person with several organisations is asked only once.
 *
 * Reading never throws: a missing, damaged or foreign file means "not signed in".
 */
const nodeFs = require('node:fs');
const path = require('node:path');

const DATEI = 'anmeldung.bin';
const WAHL = 'wahl.json';
const SLUG = /^[a-z][a-z0-9-]{1,62}$/;

const istText = (value) => typeof value === 'string' && value.length > 0;

/** The sign-in with exactly the known fields, or null when something is missing or of the wrong kind. */
function gueltig(a) {
  if (!a || typeof a !== 'object' || a.v !== 1) return null;
  if (!istText(a.access_token) || !istText(a.refresh_token)) return null;
  if (!Number.isInteger(a.expires_at) || !Number.isFinite(a.rechnerstart)) return null;
  if (typeof a.mail !== 'string') return null;
  if (!Array.isArray(a.bereiche) || !a.bereiche.every(istText)) return null;
  let organisation = null;
  if (a.organisation !== null && a.organisation !== undefined) {
    if (typeof a.organisation !== 'object' || !istText(a.organisation.slug) || typeof a.organisation.name !== 'string') return null;
    organisation = { slug: a.organisation.slug, name: a.organisation.name };
  }
  return {
    v: 1, mail: a.mail, access_token: a.access_token, refresh_token: a.refresh_token, expires_at: a.expires_at,
    rechnerstart: a.rechnerstart, organisation, bereiche: [...a.bereiche],
  };
}

function bauen({ safeStorage, fs = nodeFs, ordner }) {
  const datei = path.join(ordner, DATEI);
  const wahlDatei = path.join(ordner, WAHL);
  let imGedaechtnis = null; // used only while the operating system offers no encryption

  function verschluesselt() {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    } catch (_) {
      return false;
    }
  }

  /** Through a second file and a rename: a crash in between leaves the old sign-in, not half a new one. */
  function ersetzen(ziel, inhalt) {
    fs.mkdirSync(ordner, { recursive: true });
    const tmp = `${ziel}.tmp`;
    fs.writeFileSync(tmp, inhalt, { mode: 0o600 });
    fs.renameSync(tmp, ziel);
  }

  function lesen() {
    if (!verschluesselt()) return imGedaechtnis ? gueltig(imGedaechtnis) : null;
    try {
      return gueltig(JSON.parse(safeStorage.decryptString(fs.readFileSync(datei))));
    } catch (_) {
      return null;
    }
  }

  function schreiben(anmeldung) {
    const sauber = gueltig(anmeldung);
    if (!sauber) throw new Error('unvollstaendige Anmeldung');
    if (!verschluesselt()) {
      imGedaechtnis = sauber;
      return;
    }
    ersetzen(datei, safeStorage.encryptString(JSON.stringify(sauber)));
  }

  function verwerfen() {
    imGedaechtnis = null;
    for (const name of [datei, `${datei}.tmp`]) {
      try {
        fs.rmSync(name, { force: true });
      } catch (_) { /* a file that cannot be removed is rejected when it is read */ }
    }
  }

  function wahlLesen() {
    try {
      const slug = JSON.parse(fs.readFileSync(wahlDatei, 'utf8')).organisation;
      return typeof slug === 'string' && SLUG.test(slug) ? slug : '';
    } catch (_) {
      return '';
    }
  }

  function wahlSchreiben(slug) {
    try {
      if (typeof slug === 'string' && SLUG.test(slug)) ersetzen(wahlDatei, JSON.stringify({ organisation: slug }));
      else fs.rmSync(wahlDatei, { force: true });
    } catch (_) { /* without the note the app asks again; nothing is lost */ }
  }

  return { lesen, schreiben, verwerfen, wahlLesen, wahlSchreiben, verschluesselt };
}

module.exports = { DATEI, WAHL, bauen, gueltig };
