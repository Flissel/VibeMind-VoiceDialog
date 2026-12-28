/**
 * Freigaben aus Sales in Rowboats Seite „Todos“: was das Freigabe-Blatt darf (dieselbe Ansicht wie der Kalender,
 * kalender-ansicht.js, mit eigenen Regeln).
 *
 * Entschieden wird nur im Blatt, mit den Knoepfen von Sales. Lehnt Sales eine Entscheidung ab (4xx mit Text), bleibt die
 * Antwort stehen und lesbar; nur ohne Anmeldung, bei bekanntem Grund oder bei einem Ausfall geht das Blatt zu.
 */
'use strict';

const {
  GRUENDE, KODIERTER_PFAD, KalenderAnsicht, eigeneAdresse, salesBlattAn,
} = require('./kalender-ansicht');

const FREIGABEN_ARG = '--vibemind-freigaben';
const FREIGABEN_SCHALTER = 'ROWBOAT_FREIGABEN';
/** Daran erkennt Sales, dass die Seite ohne Menue und Leisten kommen soll; das aendert nur das Aussehen, nie Rechte. */
const OHNE_RAHMEN_ZUSATZ = 'VibeMind-Ohne-Rahmen';
const LISTE_PFAD = '/freigaben/offen.json';
const AUFRAEUMEN_PFAD = '/posteingang/aufraeumen';
const AKTIONEN = new Set([
  'freigeben', 'freigeben-auswahl', 'ablehnen', 'bearbeiten', 'erneut-freigeben', 'verwerfen', 'verwerfen-bestaetigen',
].map((aktion) => `/aktion/${aktion}`));

/** Gibt es die Freigaben in Rowboat? Dieselben Voraussetzungen wie beim Kalender, eigene Einstellung. */
function freigabenAn(env, lage) {
  return salesBlattAn(env, FREIGABEN_SCHALTER, lage);
}

/**
 * Darf der Hauptrahmen diese Seite laden? Die Freigaben (nicht ihre Liste fuer die App, kein PDF) und die Wege ihrer
 * Knoepfe. Ob ein Weg gelesen oder abgeschickt wird, entscheidet Sales: hinter keinem davon reicht ein Aufruf zum Lesen.
 */
function seiteErlaubt(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  if (!ziel || KODIERTER_PFAD.test(ziel.pathname)) return false;
  if (AKTIONEN.has(ziel.pathname) || ziel.pathname === AUFRAEUMEN_PFAD) return true;
  let pfad;
  try { pfad = decodeURIComponent(ziel.pathname); } catch { return false; }
  return (pfad === '/freigaben' || pfad.startsWith('/freigaben/')) && pfad !== LISTE_PFAD && !/\.pdf$/i.test(pfad);
}

/** Bilder, Schriften und die abgeschotteten Vorschauen: nur von Sales oder data:, nur lesen. */
function teilErlaubt(url, origins, methode) {
  if (methode !== 'GET' && methode !== 'HEAD') return false;
  if (typeof url === 'string' && /^data:/i.test(url)) return true;
  const ziel = eigeneAdresse(url, origins);
  return Boolean(ziel) && !KODIERTER_PFAD.test(ziel.pathname);
}

/** Zustand zu einer Antwort; null = zeigen, auch eine Absage mit Text. Ein bekannter Grund geht vor. */
function standAusAntwort({ code, grund }) {
  if (code >= 200 && code < 300) return null;
  if (GRUENDE.has(grund)) return GRUENDE.get(grund);
  if (code === 401) return 'anmelden';
  return code >= 400 && code < 500 ? null : 'nicht-erreichbar';
}

const FREIGABE_REGELN = Object.freeze({
  adresse: (url, ziel) => new URL(ziel, url).href,
  seiteErlaubt,
  teilErlaubt,
  mitRahmen: () => null,
  unterrahmen: true,
  standAusAntwort,
  userAgent: OHNE_RAHMEN_ZUSATZ,
});

/** Die Ansicht des Freigabe-Blatts; `teile` wie bei KalenderAnsicht. */
function freigabeAnsicht(teile) {
  return new KalenderAnsicht({ ...teile, regeln: FREIGABE_REGELN, name: 'FreigabeAnsicht' });
}

module.exports = { FREIGABEN_ARG, FREIGABE_REGELN, freigabeAnsicht, freigabenAn };
