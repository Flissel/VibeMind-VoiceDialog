/**
 * Freigaben aus Sales in Rowboats Seite „Todos“: was das Freigabe-Blatt darf (dieselbe Ansicht wie der Kalender,
 * kalender-ansicht.js, mit eigenen Regeln) und die Liste der wartenden Freigaben.
 *
 * Die Liste holt die App selbst mit der Anmeldung des Sales-Reiters (external-spaces.js, jsonLesen). Rowboat bekommt nur
 * Kennung, Art, Titel und Zeit; welche Seite zu einer Kennung gehoert, weiss allein die App. Nichts davon wird
 * gespeichert, und im Protokoll steht nur der Zustand.
 *
 * Entschieden wird nur im Blatt, mit den Knoepfen von Sales. Lehnt Sales eine Entscheidung ab (4xx mit Text) oder
 * ist ihr Ergebnis unklar (5xx mit eigener Seite), bleibt die Antwort stehen und lesbar; nur ohne Anmeldung, bei bekanntem
 * Grund oder bei einem Ausfall geht das Blatt zu.
 */
'use strict';

const {
  GRUENDE, KODIERTER_PFAD, KalenderAnsicht, eigeneAdresse, grundAus, salesBlattAn, standAusZiel,
  standAusAntwort: standOhneBlatt,
} = require('./kalender-ansicht');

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
const EINTRAEGE_MAX = 50;
const TEXT_MAX = 120;
/** Die Kennung einer Freigabe: zugleich die id ihrer Karte in Sales. */
const KENNUNG = /^[A-Za-z0-9_-]{1,80}$/;
const ZEITPUNKT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
// eslint-disable-next-line no-control-regex
const LEER_UND_STEUER = /[\s\u0000-\u001f\u007f-\u009f]+/g;
const BIDI_ZEICHEN = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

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

/** Das Ziel als Weg am Ursprung von Sales, wenn das Blatt diese Seite zeigen darf, sonst null. */
function zielPruefen(ziel, { url, origins }) {
  if (typeof ziel !== 'string') return null;
  let seite;
  try { seite = new URL(ziel, url); } catch { return null; }
  return ziel.startsWith('/') && seiteErlaubt(seite.href, origins) ? `${seite.pathname}${seite.search}${seite.hash}` : null;
}

/** Ein Eintrag der Liste: { eintrag fuer Rowboat, ziel fuer die App } oder null, wenn ein Feld nicht stimmt. */
function eintragPruefen(roh, dienst) {
  if (!roh || typeof roh !== 'object') return null;
  const { kennung, seit, gescheitert } = roh;
  const art = anzeigeText(roh.art);
  const titel = anzeigeText(roh.titel);
  const ziel = zielPruefen(roh.ziel, dienst);
  const zeit = seit === null || (typeof seit === 'string' && ZEITPUNKT.test(seit) && !Number.isNaN(Date.parse(seit)));
  if (typeof kennung !== 'string' || !KENNUNG.test(kennung) || !art || !titel || !zeit || typeof gescheitert !== 'boolean' || ziel === null) return null;
  return { eintrag: { kennung, art, titel, seit, gescheitert }, ziel };
}

/**
 * Prueft die Antwort von Sales: { antwort fuer Rowboat, ziele: Kennung -> Weg }. Was nicht stimmt, faellt weg, und die
 * Liste gilt als unvollstaendig: es darf nie aussehen, als warte nichts.
 */
function listePruefen(daten, dienst) {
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
  return standOhneBlatt({ code, grund });
}

/** Holt die wartenden Freigaben und merkt sich zu jeder Kennung ihr Ziel, bis zur naechsten Antwort. */
class FreigabenListe {
  /** `lesen(pfad)`: jsonLesen fuer Sales. */
  constructor({ lesen, logger = console }) {
    this.lesen = lesen;
    this.logger = logger;
    this._ziele = new Map();
    this._runde = 0; // steigt mit jedem leeren(): was vorher losgeschickt wurde, gehoert zur alten Marke
    this._abruf = 0; // Nummer des letzten Abrufs
    this._gilt = 0; // Nummer des Abrufs, dessen Ziele gemerkt sind: ein aelterer ersetzt sie nicht mehr
    this._stand = 'da'; // zuletzt gemeldet: Rowboat fragt jede Minute, ins Protokoll gehoert nur der Wechsel
  }

  /** Die Antwort auf `freigaben:liste`. Wechselt die Marke unterwegs, wird einmal neu geholt. */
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
      const gelesen = await this.lesen(LISTE_PFAD);
      stand = gelesen.stand || standAusListe(gelesen);
      if (!stand) return listePruefen(gelesen.daten, gelesen);
    } catch {
      stand = 'nicht-erreichbar';
    }
    return { antwort: leereListe(stand), ziele: new Map() };
  }

  _protokoll(stand) {
    if (stand !== 'da' && stand !== this._stand) this.logger.warn(`[Freigaben] ${stand}`);
    this._stand = stand;
  }
}

module.exports = {
  FREIGABEN_ARG, FREIGABE_REGELN, FreigabenListe, KENNUNG, freigabeAnsicht, freigabenAn, leereListe,
};
