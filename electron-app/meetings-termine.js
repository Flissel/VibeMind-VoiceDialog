/**
 * Die kommenden Termine aus Sales fuer Rowboats Seite „Meetings“: eine Liste wie die der Freigaben (sales-liste.js).
 * Rowboat bekommt Kennung, Titel, Zeiten und Stand; den Weg zur Akte oder Steuerseite merkt sich nur die App. Was das
 * Blatt damit oeffnen darf, steht in meetings-blatt.js.
 */
'use strict';

const { KENNUNG, terminErlaubt } = require('./meetings-blatt');
const { SalesListe, anzeigeText, istZeitpunkt, zielPruefen } = require('./sales-liste');

const LISTE_PFAD = '/termine/kommende.json';
/** Der Stand eines Termins, wie Sales ihn nennt und Rowboat ihn beschriftet. */
const TERMIN_STAENDE = Object.freeze([
  'laeuft', 'pausiert', 'wartet', 'kommt', 'ohne-bot', 'kein-link', 'ohne-aufnahme', 'beendet', 'pruefen',
]);

/** Ein Eintrag der Liste: { eintrag fuer Rowboat, ziel fuer die App } oder null, wenn ein Feld nicht stimmt. */
function eintragPruefen(roh, dienst) {
  if (!roh || typeof roh !== 'object') return null;
  const { kennung, beginn, ende, stand } = roh;
  const titel = anzeigeText(roh.titel);
  const ziel = zielPruefen(roh.ziel, dienst, terminErlaubt);
  if (typeof kennung !== 'string' || !KENNUNG.test(kennung) || !titel || !istZeitpunkt(beginn) || !istZeitpunkt(ende)
    || !TERMIN_STAENDE.includes(stand) || ziel === null) return null;
  return { eintrag: { kennung, titel, beginn, ende, stand }, ziel };
}

/** Die kommenden Termine: SalesListe mit ihrem Pfad und ihrer Eintragspruefung. */
class TermineListe extends SalesListe {
  constructor({ lesen, logger }) {
    super({ lesen, logger, pfad: LISTE_PFAD, eintragPruefen, name: 'Termine' });
  }
}

module.exports = { TERMIN_STAENDE, TermineListe };
