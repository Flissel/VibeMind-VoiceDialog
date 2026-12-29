/**
 * Eine Liste aus Sales fuer Rowboat, gemeinsam fuer die wartenden Freigaben (freigaben.js) und die kommenden Termine
 * (meetings-termine.js): holen, pruefen, sich die Wege merken.
 *
 * Die Liste holt die App selbst mit der Anmeldung des Sales-Reiters (external-spaces.js, jsonLesen). Rowboat bekommt nur
 * Kennungen und was es anzeigt; welche Seite zu einer Kennung gehoert, weiss allein die App. Nichts davon wird
 * gespeichert, und im Protokoll steht nur der Zustand.
 */
'use strict';

const { GRUENDE, grundAus, standAusAntwort, standAusZiel } = require('./kalender-ansicht');

const EINTRAEGE_MAX = 50;
const TEXT_MAX = 120;
const ZEITPUNKT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
// eslint-disable-next-line no-control-regex
const LEER_UND_STEUER = /[\s\u0000-\u001f\u007f-\u009f]+/g;
const BIDI_ZEICHEN = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Antwort an Rowboat ohne Liste; `stand` aus KALENDER_STAENDE. */
function leereListe(stand) {
  return { stand, eintraege: [], gesamt: 0, unvollstaendig: false };
}

/** Text zum Anzeigen: eine Zeile, ohne Steuer- und Bidi-Zeichen, hoechstens TEXT_MAX; '' ohne Brauchbares. */
function anzeigeText(wert) {
  if (typeof wert !== 'string') return '';
  const text = wert.replace(BIDI_ZEICHEN, '').replace(LEER_UND_STEUER, ' ').trim();
  return text.slice(0, TEXT_MAX).replace(/[\ud800-\udbff]$/, ''); // kein halbes Zeichen am Ende
}

/** Ein Zeitpunkt mit Zeitzone, den es gibt? */
function istZeitpunkt(wert) {
  return typeof wert === 'string' && ZEITPUNKT.test(wert) && !Number.isNaN(Date.parse(wert));
}

/** Das Ziel als Weg am Ursprung von Sales, wenn `seiteErlaubt(url, origins)` diese Seite zulaesst, sonst null. */
function zielPruefen(ziel, { url, origins }, seiteErlaubt) {
  if (typeof ziel !== 'string') return null;
  let seite;
  try { seite = new URL(ziel, url); } catch { return null; }
  return ziel.startsWith('/') && seiteErlaubt(seite.href, origins) ? `${seite.pathname}${seite.search}${seite.hash}` : null;
}

/**
 * Prueft die Antwort von Sales, jeden Eintrag mit `eintragPruefen`: { antwort fuer Rowboat, ziele: Kennung -> Weg }.
 * Was nicht stimmt, faellt weg, und die Liste gilt als unvollstaendig: es darf nie aussehen, als gaebe es nichts.
 */
function listePruefen(daten, dienst, eintragPruefen) {
  if (!daten || !Array.isArray(daten.eintraege)) return { antwort: leereListe('veraltet'), ziele: new Map() };
  const eintraege = [];
  const ziele = new Map();
  let unvollstaendig = daten.unvollstaendig !== false;
  for (const roh of daten.eintraege.slice(0, EINTRAEGE_MAX)) {
    const gut = eintragPruefen(roh, dienst);
    if (gut && !ziele.has(gut.eintrag.kennung)) {
      eintraege.push(gut.eintrag);
      ziele.set(gut.eintrag.kennung, gut.ziel);
    } else {
      unvollstaendig = true;
    }
  }
  let { gesamt } = daten;
  if (!Number.isSafeInteger(gesamt) || gesamt < eintraege.length) {
    gesamt = eintraege.length;
    unvollstaendig = true;
  }
  return { antwort: { stand: 'da', eintraege, gesamt, unvollstaendig }, ziele };
}

/** Zustand zu einer Antwort ohne Liste, null bei 2xx. 404: ein Sales, das die Liste noch nicht kennt. */
function standAusListe({ code, koepfe, url, origins }) {
  const grund = grundAus(koepfe);
  if (!GRUENDE.has(grund)) {
    if (code === 404) return 'veraltet';
    if (code >= 300 && code < 400) {
      try { return standAusZiel(new URL(koepfe.location, url).href, origins); } catch { return 'nicht-erreichbar'; }
    }
  }
  return standAusAntwort({ code, grund });
}

/** Holt eine Liste und merkt sich zu jeder Kennung ihr Ziel, bis zur naechsten Antwort. */
class SalesListe {
  /**
   * `lesen(pfad)`: jsonLesen fuer Sales. `pfad`: die Liste dort. `eintragPruefen(roh, dienst)`: { eintrag fuer Rowboat
   * mit kennung, ziel fuer die App } oder null, wenn ein Feld nicht stimmt. `name` steht im Protokoll.
   */
  constructor({ lesen, pfad, eintragPruefen, name, logger = console }) {
    Object.assign(this, { lesen, pfad, eintragPruefen, name, logger });
    this._ziele = new Map();
    this._runde = 0; // steigt mit jedem leeren(): was vorher losgeschickt wurde, gehoert zur alten Marke
    this._abruf = 0; // Nummer des letzten Abrufs
    this._gilt = 0; // Nummer des Abrufs, dessen Ziele gemerkt sind: ein aelterer ersetzt sie nicht mehr
    this._stand = 'da'; // zuletzt gemeldet: Rowboat fragt jede Minute, ins Protokoll gehoert nur der Wechsel
  }

  /** Die Antwort an Rowboat. Wechselt die Marke unterwegs, wird einmal neu geholt. */
  async holen() {
    for (let versuch = 0; versuch < 2; versuch += 1) {
      const runde = this._runde;
      this._abruf += 1;
      const abruf = this._abruf;
      // eslint-disable-next-line no-await-in-loop
      const { antwort, ziele } = await this._holen();
      if (runde === this._runde) {
        if (abruf > this._gilt) {
          this._gilt = abruf;
          this._ziele = ziele;
          this._protokoll(antwort.stand);
        }
        return antwort;
      }
    }
    return leereListe('nicht-erreichbar');
  }

  /** Der gemerkte Weg zu einer Kennung oder null. */
  ziel(kennung) {
    return this._ziele.get(kennung) || null;
  }

  /** Marke gewechselt oder Zugang verloren: nichts bleibt gemerkt, eine Antwort von unterwegs gilt nicht mehr. */
  leeren() {
    this._runde += 1;
    this._ziele = new Map();
  }

  async _holen() {
    let stand;
    try {
      const gelesen = await this.lesen(this.pfad);
      stand = gelesen.stand || standAusListe(gelesen);
      if (!stand) return listePruefen(gelesen.daten, gelesen, this.eintragPruefen);
    } catch {
      stand = 'nicht-erreichbar';
    }
    return { antwort: leereListe(stand), ziele: new Map() };
  }

  _protokoll(stand) {
    if (stand !== 'da' && stand !== this._stand) this.logger.warn(`[${this.name}] ${stand}`);
    this._stand = stand;
  }
}

module.exports = { SalesListe, anzeigeText, istZeitpunkt, leereListe, zielPruefen };
