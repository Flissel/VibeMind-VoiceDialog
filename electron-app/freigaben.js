/**
 * Freigaben aus Sales in Rowboats Seite „Todos“: was das Freigabe-Blatt darf (dieselbe Ansicht wie der Kalender,
 * kalender-ansicht.js, mit eigenen Regeln) und die Liste der wartenden Freigaben.
 *
 * Wie die Liste geholt und gemerkt wird, steht in sales-liste.js. Rowboat bekommt nur Kennung, Art, Titel und Zeit.
 *
 * Entschieden wird nur im Blatt, mit den Knoepfen von Sales. Lehnt Sales eine Entscheidung ab (4xx mit Text) oder
 * ist ihr Ergebnis unklar (5xx mit eigener Seite), bleibt die Antwort stehen und lesbar; nur ohne Anmeldung, bei bekanntem
 * Grund oder bei einem Ausfall geht das Blatt zu.
 */
'use strict';

const { GRUENDE, KODIERTER_PFAD, KalenderAnsicht, eigeneAdresse, salesBlattAn } = require('./kalender-ansicht');
const { SalesListe, anzeigeText, istZeitpunkt, leereListe, zielPruefen } = require('./sales-liste');

const FREIGABEN_ARG = '--vibemind-freigaben';
const FREIGABEN_SCHALTER = 'ROWBOAT_FREIGABEN';
/** Daran erkennt Sales, dass die Seite ohne Menue und Leisten kommen soll; das aendert nur das Aussehen, nie Rechte. */
const OHNE_RAHMEN_ZUSATZ = 'VibeMind-Ohne-Rahmen';
const LISTE_PFAD = '/freigaben/offen.json';
const AUFRAEUMEN_PFAD = '/posteingang/aufraeumen';
// Entscheidungen ueber Eintraege der Liste. Nicht dabei ist eingang-stufe2: es schaltet eine Sperre um.
const AKTIONEN = new Set([
  'freigeben', 'freigeben-auswahl', 'ablehnen', 'bearbeiten', 'erneut-freigeben', 'verwerfen', 'verwerfen-bestaetigen',
  'eingang-label', 'eingang-kurs', 'eingang-verwerfen',
].map((aktion) => `/aktion/${aktion}`));
/** Die Kennung einer Freigabe: zugleich die id ihrer Karte in Sales. */
const KENNUNG = /^[A-Za-z0-9_-]{1,80}$/;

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

/** Links nach aussen (ein Pull Request, ein Profil) wie im Sales-Reiter in den System-Browser, hier nur https. */
function nachAussen(url, origins) {
  let ziel;
  try { ziel = new URL(url); } catch { return false; }
  return ziel.protocol === 'https:' && !ziel.username && !ziel.password && !origins.includes(ziel.origin);
}

/**
 * Zustand zu einer Antwort; null = zeigen, auch eine Absage mit Text und einen Fehler auf einer eigenen Seite von Sales.
 * Ein bekannter Grund geht vor.
 */
function standAusAntwort({ code, grund, eigeneSeite = false }) {
  if (code >= 200 && code < 300) return null;
  if (GRUENDE.has(grund)) return GRUENDE.get(grund);
  if (code === 401) return 'anmelden';
  return code >= 400 && (code < 500 || eigeneSeite) ? null : 'nicht-erreichbar';
}

/**
 * Rollt zum Anker der Adresse (die Karte). Das tut sonst der Browser, aber nur einmal, beim Laden: Da haengt die Ansicht
 * noch nicht am Fenster und ist 0 mal 0 gross, und mit `overflow-x: hidden` auf html und body, wie in Sales, bleibt sein
 * Sprung dann bei 0. Nichts zu tun ist, wenn die Seite schon gerollt ist, die Karte ganz im Bild liegt oder der Browser
 * beim Neuladen und Zurueckgehen selbst den alten Stand herstellt.
 */
const ZUR_KARTE = `(() => {
  const ziel = document.querySelector(':target');
  if (!ziel || performance.getEntriesByType('navigation')[0]?.type !== 'navigate') return;
  const rollen = () => {
    const { top, bottom } = ziel.getBoundingClientRect();
    if (scrollY === 0 && (top < 0 || bottom > innerHeight)) ziel.scrollIntoView();
  };
  if (innerHeight > 0) rollen();
  else addEventListener('resize', rollen, { once: true });
})()`;

const FREIGABE_REGELN = Object.freeze({
  adresse: (url, ziel) => new URL(ziel, url).href,
  seiteErlaubt,
  teilErlaubt,
  mitRahmen: () => null,
  unterrahmen: true,
  standAusAntwort,
  userAgent: OHNE_RAHMEN_ZUSATZ,
  nachAussen,
  nachAnhaengen: ZUR_KARTE,
});

/** Die Ansicht des Freigabe-Blatts; `teile` wie bei KalenderAnsicht. */
function freigabeAnsicht(teile) {
  return new KalenderAnsicht({ ...teile, regeln: FREIGABE_REGELN, name: 'FreigabeAnsicht' });
}

/** Ein Eintrag der Liste: { eintrag fuer Rowboat, ziel fuer die App } oder null, wenn ein Feld nicht stimmt. */
function eintragPruefen(roh, dienst) {
  if (!roh || typeof roh !== 'object') return null;
  const { kennung, seit, gescheitert } = roh;
  const art = anzeigeText(roh.art);
  const titel = anzeigeText(roh.titel);
  const ziel = zielPruefen(roh.ziel, dienst, seiteErlaubt);
  const zeit = seit === null || istZeitpunkt(seit);
  if (typeof kennung !== 'string' || !KENNUNG.test(kennung) || !art || !titel || !zeit || typeof gescheitert !== 'boolean' || ziel === null) return null;
  return { eintrag: { kennung, art, titel, seit, gescheitert }, ziel };
}

/** Die wartenden Freigaben: SalesListe mit ihrem Pfad und ihrer Eintragspruefung. */
class FreigabenListe extends SalesListe {
  constructor({ lesen, logger }) {
    super({ lesen, logger, pfad: LISTE_PFAD, eintragPruefen, name: 'Freigaben' });
  }
}

module.exports = {
  FREIGABEN_ARG, FREIGABE_REGELN, FreigabenListe, KENNUNG, freigabeAnsicht, freigabenAn, leereListe,
};
