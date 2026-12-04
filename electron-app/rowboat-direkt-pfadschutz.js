/**
 * Pfadschutz der Direkt-Fassade (Plan 2026-12-04-rowboat-ohne-eigene-app, Haertung nach P7).
 *
 * Bei ENOENT und aehnlichen Fehlern liefert der Kern seinen absoluten Workdir-Pfad in der Meldung
 * (z. B. „ENOENT: no such file or directory, open '/home/beispiel/rowboat/knowledge/x.md'“). Die Oberflaeche zeigt
 * solche Meldungen als Toast oder in der Konsole. Hier wird jeder FEHLERTEXT entschaerft, der durch die Fassade geht:
 *   - die bekannte Wurzel des Kerns (workspace:getRoot, einmal nach dem Verbinden geholt)  -> <Arbeitsordner>
 *   - ein absoluter Pfad bis zu einem Segment „.rowboat“ (Vorgabe-Workdir des Kerns)        -> <Arbeitsordner>
 *   - ein Heimordner (/home/<name>, /Users/<name>, /root, <Laufwerk>:\Users\<name>)          -> <Heimordner>
 * Der Rest des Pfads bleibt (relativ zum Platzhalter lesbar). Nicht angefasst werden app://- und Netz-Adressen,
 * workspace-relative Pfade und vor allem ERFOLGREICHE Antworten: entschaerfeFehlerFelder aendert nur Felder namens
 * `error` (Text oder error.message), alles andere – getRoot, Dateiinhalte, Pfade fuer Anhaenge – bleibt unveraendert
 * (sogar dasselbe Objekt), weil der Renderer echte Pfade intern braucht.
 */
const ARBEITSORDNER = '<Arbeitsordner>';
const HEIMORDNER = '<Heimordner>';

const TIEFE_MAX = 12;
const KNOTEN_MAX = 20_000;

// Zeichen, die ein Pfadsegment fortsetzen; davor/danach darf keins stehen, sonst ist es nicht derselbe Pfad.
const SEG = 'A-Za-z0-9_~\\-';
const DAVOR = `(?<![${SEG}.])`;
// Danach: Ende, Trenner/Satzzeichen, oder ein Punkt, auf den nichts Pfadartiges mehr folgt (Satzende).
const DANACH = `(?=$|[^${SEG}.]|\\.(?:$|[^${SEG}.]))`;
// Ein Segment ohne Leerraum, Anfuehrung, Trenner.
const TEIL = "[^\\s'\"`<>|/\\\\:*?]+";

const MUSTER_ROWBOAT_POSIX = new RegExp(`(?<![${SEG}.:/])\\/(?:${TEIL}\\/)*?\\.rowboat${DANACH}`, 'g');
const MUSTER_ROWBOAT_WIN = new RegExp(`${DAVOR}[A-Za-z]:[\\\\/]+(?:${TEIL}[\\\\/]+)*?\\.rowboat${DANACH}`, 'g');
const MUSTER_HEIM_POSIX = new RegExp(`(?<![${SEG}.:/])\\/(?:(?:home|Users)\\/${TEIL}|root${DANACH})`, 'g');
const MUSTER_HEIM_WIN = new RegExp(`${DAVOR}[A-Za-z]:[\\\\/]+(?:Users|Documents and Settings)[\\\\/]+${TEIL}`, 'gi');

function regexText(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Brauchbare Wurzel ohne Trenner am Ende, oder null (leer, relativ, nur „/“ oder nur ein Laufwerk). */
function normWurzel(roh) {
  if (typeof roh !== 'string') return null;
  const w = roh.trim().replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(w) || w === '') return null;
  const absolut = w.startsWith('/') || /^[A-Za-z]:[\\/]/.test(w) || w.startsWith('\\\\');
  if (!absolut || w.length < 3) return null;
  return w;
}

/** Schreibweisen einer Wurzel: wie geliefert, mit / bzw. \, und mit verdoppeltem \ (JSON); laengste zuerst. */
function schreibweisen(wurzel) {
  const varianten = new Set([wurzel, wurzel.replace(/\\/g, '/')]);
  if (/^[A-Za-z]:/.test(wurzel) || wurzel.includes('\\')) {
    const rueck = wurzel.replace(/\//g, '\\');
    varianten.add(rueck);
    varianten.add(rueck.replace(/\\/g, '\\\\'));
  }
  return [...varianten].sort((a, b) => b.length - a.length);
}

function wurzelMuster(wurzeln) {
  const liste = [];
  for (const roh of Array.isArray(wurzeln) ? wurzeln : []) {
    const w = normWurzel(roh);
    if (!w) continue;
    const windows = /^[A-Za-z]:/.test(w) || w.startsWith('\\\\');
    for (const s of schreibweisen(w)) {
      liste.push(new RegExp(`(?<![${SEG}.])${regexText(s)}${DANACH}`, windows ? 'gi' : 'g'));
    }
  }
  return liste;
}

/** Fehlertext ohne absolute Pfade des Kerns oder eines Heimordners. Nicht-Text -> ''. */
function entschaerfeText(text, { wurzeln = [] } = {}) {
  if (typeof text !== 'string' || !text) return typeof text === 'string' ? text : '';
  let t = text;
  for (const muster of wurzelMuster(wurzeln)) t = t.replace(muster, ARBEITSORDNER);
  t = t.replace(MUSTER_ROWBOAT_POSIX, ARBEITSORDNER).replace(MUSTER_ROWBOAT_WIN, ARBEITSORDNER);
  t = t.replace(MUSTER_HEIM_POSIX, HEIMORDNER).replace(MUSTER_HEIM_WIN, HEIMORDNER);
  return t;
}

/**
 * Fehler mit entschaerfter Meldung (und Stapel). Wenn moeglich derselbe Fehler (Klasse, code, art, status bleiben);
 * ist er eingefroren, ein neuer Error mit denselben eigenen Feldern. Ein geworfener Text wird zum Error.
 */
function entschaerfeFehler(err, opts = {}) {
  if (!err || (typeof err !== 'object' && typeof err !== 'function')) {
    return new Error(entschaerfeText(String(err), opts));
  }
  const alt = typeof err.message === 'string' ? err.message : '';
  const neu = entschaerfeText(alt, opts);
  const stapelAlt = typeof err.stack === 'string' ? err.stack : null;
  const stapelNeu = stapelAlt === null ? null : entschaerfeText(stapelAlt.split(alt).join(neu), opts);
  if (neu === alt && stapelNeu === stapelAlt) return err;
  try {
    if (Object.isFrozen(err)) throw new TypeError('eingefroren');
    err.message = neu;
    if (stapelNeu !== null) err.stack = stapelNeu;
    if (err.message !== neu) throw new TypeError('nicht schreibbar');
    return err;
  } catch {
    const ersatz = new Error(neu);
    for (const name of Object.keys(err)) {
      if (name === 'message' || name === 'stack') continue;
      const wert = err[name];
      ersatz[name] = typeof wert === 'string' ? entschaerfeText(wert, opts) : wert;
    }
    if (typeof err.name === 'string' && err.name !== 'Error') ersatz.name = err.name;
    return ersatz;
  }
}

function istSchlicht(wert) {
  if (!wert || typeof wert !== 'object') return false;
  if (Array.isArray(wert)) return true;
  const proto = Object.getPrototypeOf(wert);
  return proto === Object.prototype || proto === null;
}

/**
 * Nur Felder namens `error` (Text, oder Objekt mit Text in message) werden entschaerft, auch verschachtelt in
 * schlichten Objekten und Listen. Kopie nur entlang geaenderter Wege; ohne Aenderung kommt derselbe Wert zurueck.
 * Grenzen fuer Tiefe und Knotenzahl (grosse Listen, Zyklen): dahinter bleibt alles, wie es ist.
 */
function entschaerfeFehlerFelder(wert, opts = {}) {
  let knoten = 0;
  const besucht = new Set();

  function errorFeld(feld) {
    if (typeof feld === 'string') return entschaerfeText(feld, opts);
    if (istSchlicht(feld) && !Array.isArray(feld) && typeof feld.message === 'string') {
      const m = entschaerfeText(feld.message, opts);
      return m === feld.message ? feld : { ...feld, message: m };
    }
    return feld;
  }

  function lauf(w, tiefe) {
    if (!istSchlicht(w) || tiefe > TIEFE_MAX || besucht.has(w)) return w;
    knoten += 1;
    if (knoten > KNOTEN_MAX) return w;
    besucht.add(w);
    let kopie = null;
    const setze = (schluessel, neu) => {
      if (!kopie) kopie = Array.isArray(w) ? [...w] : { ...w };
      kopie[schluessel] = neu;
    };
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; i += 1) {
        const neu = lauf(w[i], tiefe + 1);
        if (neu !== w[i]) setze(i, neu);
      }
    } else {
      for (const schluessel of Object.keys(w)) {
        const alt = w[schluessel];
        const neu = schluessel === 'error' ? lauf(errorFeld(alt), tiefe + 1) : lauf(alt, tiefe + 1);
        if (neu !== alt) setze(schluessel, neu);
      }
    }
    besucht.delete(w);
    return kopie || w;
  }

  return lauf(wert, 0);
}

/** Schutz mit gemerkter Wurzel des Kerns: setzeWurzel(root) nach workspace:getRoot; text/fehler/felder. */
function erzeugePfadSchutz() {
  let wurzel = null;
  const opts = () => ({ wurzeln: wurzel ? [wurzel] : [] });
  return {
    setzeWurzel(roh) {
      const w = normWurzel(roh);
      if (w) wurzel = w;
    },
    wurzel: () => wurzel,
    text: (t) => entschaerfeText(t, opts()),
    fehler: (err) => entschaerfeFehler(err, opts()),
    felder: (w) => entschaerfeFehlerFelder(w, opts()),
  };
}

module.exports = {
  ARBEITSORDNER, HEIMORDNER, entschaerfeFehler, entschaerfeFehlerFelder, entschaerfeText, erzeugePfadSchutz,
};
