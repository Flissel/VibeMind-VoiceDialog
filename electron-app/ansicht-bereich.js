/**
 * Ein Bereich der Rowboat-Seite, ueber dem ein Blatt aus Sales liegt (KalenderAnsicht in kalender-ansicht.js): wann es
 * offen ist und wo es liegt. Rowboat meldet, wo sein Bereich ist, und bekommt den Zustand als ein Wort aus
 * KALENDER_STAENDE. Der RowboatManager hat davon je Blatt einen.
 */
'use strict';

const { ansichtLegen } = require('./ansicht-lage');

class AnsichtBereich {
  /**
   * `ansicht`: die KalenderAnsicht. `zugang()`: Zugang fuer oeffnen() oder { stand }.
   * `reiter(ziel, schluessel)`: holt den Sales-Reiter nach vorn, true = da; `ziel` und
   * `schluessel`: Weg (null, wenn er nicht mehr gilt) und Schluessel der offenen Wahl (lageZu), sonst nichts.
   * `sprung(url)`: true = der Reiter nimmt die Seite.
   * `aussen(url)`: oeffnet sie im System-Browser, true = offen; ohne geht nichts dorthin.
   * `melden(stand)`: das Wort an Rowboat. `fenster()`, `reiterFlaeche()`, `sichtbar()`: Fenster, Flaeche und
   * Sichtbarkeit des Rowboat-Reiters. `bleibt`: verlaesst die Person den Reiter, bleibt die Seite geladen (getippter
   * Text und Lesestelle), sonst schliesst sie. `saetze`: { zugang, sprung } fuers Protokoll (`log`), nie eine Adresse.
   */
  constructor({ ansicht, zugang, reiter, sprung, aussen = () => false, melden, fenster, reiterFlaeche, sichtbar, bleibt = false, saetze, log }) {
    Object.assign(this, { ansicht, zugang, reiter, sprung, aussen, melden, fenster, reiterFlaeche, sichtbar, bleibt, saetze, log });
    // Wo Rowboat das Blatt zuletzt haben wollte: { verdeckt, flaeche }. null = sein Bereich ist nicht vorn.
    this._lage = null;
    // Ein Fehler (oder kein Zugang) steht in Rowboats Bereich: nicht von selbst neu oeffnen.
    this._fehler = false;
    // Was die Person in Rowboat gewaehlt hat (lageZu): { schluessel, ziel }. null = nichts, oder das Blatt hat nur eine
    // Seite. ziel null = es gehoerte zu einer anderen Marke.
    this._wahl = null;
    this._ohneZugang = false; // beim letzten wahlNeuPruefen gab es keinen Zugang
    this._lauf = null; // das letzte Oeffnen; Meldungen eines frueheren bewirken nichts
  }

  /**
   * Rowboats Bereich meldet, wo das Blatt liegen soll, „weg“ heisst: der Bereich ist nicht mehr vorn.
   * true = angenommen, auch wenn gerade nichts zu zeigen ist (Reiter verborgen, Fehler, kein Zugang): Rowboat macht aus
   * false „nicht erreichbar“ und ueberschriebe damit den genaueren Zustand.
   */
  lage(lage, flaeche) {
    if (lage === 'weg') {
      this.vergessen();
      return true;
    }
    const bisher = this._lage ? this._lage.flaeche : null;
    this._lage = { verdeckt: lage === 'verdeckt', flaeche: flaeche || bisher };
    this.folgen();
    return true;
  }

  /**
   * lage() fuer ein Blatt mit mehreren Seiten: `schluessel` nennt die gewaehlte, `finden()` ihren Weg oder null. Ein
   * anderer Schluessel als bisher oeffnet neu; ohne Weg oeffnet nichts (false).
   */
  lageZu(schluessel, finden, lage, flaeche) {
    if (this._wahl === null || this._wahl.schluessel !== schluessel) {
      if (lage === 'weg') return false; // ein spaetes „weg“ der vorigen nimmt der neuen nichts weg
      this.vergessen();
      const ziel = finden();
      if (ziel === null) return false;
      this._wahl = { schluessel, ziel };
    }
    return this.lage(lage, flaeche);
  }

  /** Knoepfe im Hinweis: „In Sales oeffnen“ (der Reiter kommt nach vorn) oder „Erneut versuchen“. */
  async aktion(aktion) {
    if (aktion === 'erneut') {
      this.erneut();
      return true;
    }
    if (aktion !== 'in-sales') return false;
    try {
      const { ziel, schluessel } = this._wahl || {};
      return (await this.reiter(ziel, schluessel)) === true;
    } catch {
      this.log('Sales-Reiter nicht geoeffnet');
      return false;
    }
  }

  /**
   * Anmeldung oder Marke hat sich geaendert. Mit `marke` immer neu laden, auch nach einem Fehler: die offene Seite
   * gehoert zur alten Marke. Sonst nur schliessen, wenn der Zugang weg ist.
   */
  neuPruefen({ marke = false } = {}) {
    if (marke) {
      this.schliessen();
      this.erneut();
      return;
    }
    if (!this.ansicht.offen()) return;
    const { stand } = this.pruefen();
    if (!stand) return;
    this.schliessen();
    this._melden(stand);
  }

  /**
   * neuPruefen() fuer ein Blatt mit mehreren Seiten. Mit neuer Marke oder ohne Zugang schliesst es, und Rowboat bekommt
   * das Wort des Zugangs, sonst „andere-marke“: die Kennung gehoert zur alten Marke, auch wenn die neue dieselbe hat.
   * Kommt der Zugang mit derselben Marke zurueck, oeffnet ein Blatt, das Rowboat noch zeigen will, neu. `vorher()` laeuft
   * in jedem dieser Faelle vor der ersten Meldung.
   */
  wahlNeuPruefen({ marke = false } = {}, vorher = () => {}) {
    const ohneZugang = Boolean(this.pruefen().stand);
    if (!marke && !ohneZugang && !this._ohneZugang) return;
    this._ohneZugang = ohneZugang;
    if (marke && this._wahl) this._wahl.ziel = null;
    vorher();
    this.neuPruefen({ marke: true });
  }

  /** Ein Fehler gilt nicht mehr: neu oeffnen, wenn das Blatt zu sehen sein soll. */
  erneut() {
    this._fehler = false;
    this.folgen();
  }

  /** Oeffnet das Blatt, wenn es zu sehen sein soll und noch nicht offen ist, und legt es auf seinen Bereich. */
  folgen() {
    if (!this.sichtbar() || !this._lage || this._fehler) return;
    if (!this.ansicht.offen()) this._oeffnen();
    this.legen();
  }

  /**
   * Legt das offene Blatt auf Rowboats Bereich; ohne gemeldete Flaeche nie (es laege ueber dem ganzen Reiter), und nie,
   * solange der Reiter nicht vorn ist (es laege ueber einem anderen).
   */
  legen() {
    if (!this.sichtbar() || !this.ansicht.offen() || !this._lage) return;
    const { flaeche, verdeckt } = this._lage;
    if (flaeche) ansichtLegen(this.ansicht, { reiter: this.reiterFlaeche(), flaeche, verdeckt });
  }

  /**
   * Der Reiter geht oder wird neu gesetzt; vor setBrowserView rufen, das alle Ansichten vom Fenster nimmt. Die Lage
   * bleibt gemerkt, erneut() legt oder oeffnet das Blatt danach wieder.
   */
  verlassen() {
    if (this.bleibt) this.ansicht.verbergen(true);
    else this.schliessen();
  }

  /** Der Bereich ist nicht mehr vorn oder Rowboats Oberflaeche beginnt neu; sie meldet ihn dann selbst wieder. */
  vergessen() {
    this._lage = null;
    this._wahl = null;
    this._fehler = false;
    this.schliessen();
  }

  schliessen() {
    this._lauf = null;
    this.ansicht.schliessen();
  }

  /** zugang(), der nie wirft. */
  pruefen() {
    try {
      return this.zugang();
    } catch {
      this.log(this.saetze.zugang);
      return { stand: 'nicht-erreichbar' };
    }
  }

  _oeffnen() {
    const zugang = this.pruefen();
    if (zugang.stand) {
      this._melden(zugang.stand);
      return;
    }
    const ziel = this._wahl ? this._wahl.ziel : undefined;
    if (ziel === null) {
      this._melden('andere-marke');
      return;
    }
    const lauf = {};
    this._lauf = lauf;
    this.ansicht.oeffnen({
      fenster: this.fenster(),
      zugang,
      ziel,
      melden: (stand) => { if (this._lauf === lauf) this._melden(stand); },
      sprung: (url, hinaus) => this._springen(url, hinaus === true),
      legen: () => this.legen(),
    });
  }

  /** Eine bekannte Seite von Sales geht in ihren Reiter; alles andere nur mit `hinaus` nach aussen, sonst wird es verworfen. */
  async _springen(url, hinaus) {
    if (this.sprung(url)) return;
    let offen = false;
    try { offen = hinaus && (await this.aussen(url)) === true; } catch { /* der Fehler nennt vielleicht die Adresse */ }
    if (!offen) this.log(this.saetze.sprung);
  }

  /** Alles ausser laedt und da ist ein Fehler, der stehen bleibt. */
  _melden(stand) {
    this._fehler = stand !== 'laedt' && stand !== 'da';
    this.melden(stand);
  }
}

module.exports = { AnsichtBereich };
