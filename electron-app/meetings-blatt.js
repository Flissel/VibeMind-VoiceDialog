/**
 * Bericht und Handbuch einer Mitschrift aus Sales ueber Rowboat: dieselbe Ansicht wie der Kalender (kalender-ansicht.js)
 * mit den engsten Regeln. Die Seiten sind fertige Dateien, die alles in sich tragen; mehr als sie laedt das Blatt nicht.
 *
 * Eine Liste wie bei den Freigaben gibt es nicht: Rowboat nennt Seite und Kennung, daraus baut allein die App den Weg.
 */
'use strict';

const { FREIGABE_REGELN } = require('./freigaben');
const { KalenderAnsicht, eigeneAdresse, salesBlattAn } = require('./kalender-ansicht');

const MEETINGS_ARG = '--vibemind-meetings';
const MEETINGS_SCHALTER = 'ROWBOAT_MEETINGS';
/** Die Kennung einer Mitschrift in Sales, klein geschrieben. */
const KENNUNG = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Was das Blatt zeigen kann: Seite -> ihr Weg in Sales. Die Kennung steht dort immer unter `kennung`. */
const SEITEN = new Map([
  ['bericht', (kennung) => `/mitschriften/blatt?kennung=${kennung}&seite=bericht`],
  ['handbuch', (kennung) => `/mitschriften/blatt?kennung=${kennung}&seite=handbuch`],
]);

/** Gibt es das Blatt in Rowboat? Dieselben Voraussetzungen wie beim Kalender, eigene Einstellung. */
function meetingsAn(env, lage) {
  return salesBlattAn(env, MEETINGS_SCHALTER, lage);
}

/** Der Weg zu einer Seite einer Mitschrift; null, wenn Seite oder Kennung nicht stimmt. */
function blattZiel(seite, kennung) {
  return SEITEN.has(seite) && typeof kennung === 'string' && KENNUNG.test(kennung) ? SEITEN.get(seite)(kennung) : null;
}

/** Darf der Hauptrahmen diese Seite laden? Nur genau die Adressen, die blattZiel baut: nichts doppelt, nichts dazu. */
function seiteErlaubt(url, origins) {
  const ziel = eigeneAdresse(url, origins);
  if (!ziel) return false;
  const kennung = ziel.searchParams.get('kennung');
  return [...SEITEN.keys()].some((seite) => blattZiel(seite, kennung) === `${ziel.pathname}${ziel.search}`);
}

const MEETINGS_REGELN = Object.freeze({
  adresse: FREIGABE_REGELN.adresse,
  seiteErlaubt,
  teilErlaubt: (url) => typeof url === 'string' && /^data:/i.test(url),
  mitRahmen: () => null,
  unterrahmen: false,
  standAusAntwort: FREIGABE_REGELN.standAusAntwort,
  userAgent: FREIGABE_REGELN.userAgent,
});

/** Die Ansicht des Blatts; `teile` wie bei KalenderAnsicht. */
function meetingsAnsicht(teile) {
  return new KalenderAnsicht({ ...teile, regeln: MEETINGS_REGELN, name: 'MeetingsAnsicht' });
}

module.exports = { MEETINGS_ARG, MEETINGS_REGELN, MEETINGS_SCHALTER, blattZiel, meetingsAn, meetingsAnsicht };
