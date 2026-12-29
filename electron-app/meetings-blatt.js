/**
 * Das Blatt der Meetings aus Sales ueber Rowboat: dieselbe Ansicht wie der Kalender (kalender-ansicht.js) mit eigenen
 * Regeln. Rowboat nennt nur Seite und Kennung; den Weg kennt allein die App.
 *
 * - Bericht und Handbuch einer Mitschrift sind fertige Dateien, die alles in sich tragen. Ihren Weg baut blattZiel.
 * - Akte und Steuerseite eines Termins haben Knoepfe, zwei Skripte, Bilder und die Schrift von Sales. Ihr Weg kommt aus
 *   der Liste der Termine (meetings-termine.js). Gehandelt wird nur hier, mit den Knoepfen von Sales. Nur von ihnen geht
 *   ein neues Fenster nach aussen („Beitreten“).
 */
'use strict';

const { FREIGABE_REGELN } = require('./freigaben');
const { KODIERTER_PFAD, KalenderAnsicht, eigeneAdresse, salesBlattAn, schriftErlaubt } = require('./kalender-ansicht');

const MEETINGS_ARG = '--vibemind-meetings';
const MEETINGS_SCHALTER = 'ROWBOAT_MEETINGS';
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** Die Kennung einer Mitschrift oder eines Termins, klein geschrieben. */
const KENNUNG = new RegExp(`^${UUID}$`);
/** Was das Blatt von einer Mitschrift zeigt: Seite -> ihr Weg in Sales. Die Kennung steht dort immer unter `kennung`. */
const SEITEN = new Map([
  ['bericht', (kennung) => `/mitschriften/blatt?kennung=${kennung}&seite=bericht`],
  ['handbuch', (kennung) => `/mitschriften/blatt?kennung=${kennung}&seite=handbuch`],
]);
const TERMIN = 'termin';
/** Akte und Steuerseite eines Termins: /termine/<Name in Sales, kodiert>, mit /live. */
const TERMIN_SEITE = /^\/termine\/([^/]+)(?:\/live)?$/;
/** Womit Sales nach einem Knopf auf dieselbe Seite zurueckleitet. */
const TERMIN_SUCHTEILE = new Set(['reiter', 'm']);
const TERMIN_SKRIPTE = new Set(['/termine/live.js', '/static/termin_bilder/bilder.js']);
const TERMIN_TEIL = new RegExp(`^/termine/([^/]+)/(?:live\\.json|bilder\\.json|bild/${UUID}\\.jpg)$`);

/** Gibt es das Blatt in Rowboat? Dieselben Voraussetzungen wie beim Kalender, eigene Einstellung. */
function meetingsAn(env, lage) {
  return salesBlattAn(env, MEETINGS_SCHALTER, lage);
}

/** Der Weg zu einer Seite einer Mitschrift; null, wenn Seite oder Kennung nicht stimmt. */
function blattZiel(seite, kennung) {
  return SEITEN.has(seite) && typeof kennung === 'string' && KENNUNG.test(kennung) ? SEITEN.get(seite)(kennung) : null;
}

/** Kann Rowboat diese Seite zu dieser Kennung meinen? Ob es den Termin gibt, weiss erst die Liste. */
function wahlGueltig(seite, kennung) {
  return (seite === TERMIN || SEITEN.has(seite)) && typeof kennung === 'string' && KENNUNG.test(kennung);
}

/** Ein Abschnitt hinter /termine/, der ein Termin sein kann: keine Datei, und Sales liest daraus denselben Pfad. */
function terminName(abschnitt) {
  if (KODIERTER_PFAD.test(abschnitt)) return false;
  try { return !/\.(?:json|js|jpg)$/i.test(decodeURIComponent(abschnitt)); } catch { return false; }
}

/** Akte oder Steuerseite eines Termins, ohne Suchteile oder mit reiter und m, je hoechstens einmal. */
function terminErlaubt(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  const treffer = ziel && TERMIN_SEITE.exec(ziel.pathname);
  if (!treffer || !terminName(treffer[1])) return false;
  const teile = [...ziel.searchParams.keys()];
  return teile.every((teil) => TERMIN_SUCHTEILE.has(teil)) && new Set(teile).size === teile.length;
}

/** Genau die Adressen, die blattZiel baut: nichts doppelt, nichts dazu. */
function mitschriftErlaubt(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  if (!ziel) return false;
  const kennung = ziel.searchParams.get('kennung');
  return [...SEITEN.keys()].some((seite) => blattZiel(seite, kennung) === `${ziel.pathname}${ziel.search}`);
}

/**
 * Was in data: steckt. Auf der Seite eines Termins dazu, nur lesen: die Schrift wie im Kalender, die Skripte, Daten und
 * Bilder der Termine. Von diesen hat nur die Bildersuche einen Suchteil.
 */
function teilErlaubt(url, origins, methode, seite) {
  if (typeof url === 'string' && /^data:/i.test(url)) return true;
  if (methode !== 'GET' || !terminErlaubt(seite, origins)) return false;
  if (schriftErlaubt(url, origins)) return true;
  const ziel = eigeneAdresse(url, origins);
  if (!ziel) return false;
  const { pathname, search, searchParams } = ziel;
  if (search && !(pathname.endsWith('/bilder.json') && [...searchParams.keys()].join() === 'q')) return false;
  const treffer = TERMIN_TEIL.exec(pathname);
  return TERMIN_SKRIPTE.has(pathname) || Boolean(treffer && terminName(treffer[1]));
}

const MEETINGS_REGELN = Object.freeze({
  adresse: FREIGABE_REGELN.adresse,
  seiteErlaubt: (url, origins) => mitschriftErlaubt(url, origins) || terminErlaubt(url, origins),
  teilErlaubt,
  mitRahmen: () => null,
  unterrahmen: false,
  standAusAntwort: FREIGABE_REGELN.standAusAntwort,
  userAgent: FREIGABE_REGELN.userAgent,
  nachAussen: (url, origins, seite) => terminErlaubt(seite, origins) && FREIGABE_REGELN.nachAussen(url, origins),
});

/** Die Ansicht des Blatts; `teile` wie bei KalenderAnsicht. */
function meetingsAnsicht(teile) {
  return new KalenderAnsicht({ ...teile, regeln: MEETINGS_REGELN, name: 'MeetingsAnsicht' });
}

module.exports = {
  KENNUNG, MEETINGS_ARG, MEETINGS_REGELN, MEETINGS_SCHALTER, TERMIN, blattZiel, meetingsAn, meetingsAnsicht, terminErlaubt,
  wahlGueltig,
};
