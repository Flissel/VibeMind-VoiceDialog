/**
 * The sign-in at the start of the app, in an order that can be checked without Electron.
 *
 * main.js calls, in this order:
 *   einrichten(...)        builds the parts (or nothing, while the sign-in is switched off)
 *   await vorDemStart()    before anything else of the app starts: nobody signed in -> the sign-in
 *                          window; closed without a sign-in -> the app ends
 *   nachDemFenster()       directly after the main window exists: only now the sign-in window closes
 *                          (closing it earlier would leave the app without a window, and it would quit)
 *   folgen(...)            from then on: no longer signed in -> the app starts again; a space taken
 *                          away -> it disappears at once. A space added shows after the next start.
 *                          Another brand -> its spaces at once, without a start (beiAenderung).
 *
 * Switched off (VIBEMIND_ANMELDUNG, the default) nothing is built and every answer is the one the app
 * gave before the sign-in existed: `erlaubt()` is null, which hides nothing but the role spaces
 * (Verwaltung, zugang-bereiche.js), which exist only with the sign-in.
 */
const path = require('node:path');
const einstellungenLesen = require('./zugang-einstellungen').lesen;
const { verborgeneBereiche, startBereich, mitRolle } = require('./zugang-bereiche');
const { markenfaehigeListe } = require('./marken');

const KEIN_KONTO = Object.freeze({ an: false, mail: '', organisation: '' });
const KEINE_MARKE = Object.freeze({ an: false, slug: '', name: '', liste: Object.freeze([]), anlegen: false });

/**
 * The spaces the app goes by: the ones granted at the start, and of those only what is still granted.
 * `null` while the sign-in is switched off.
 */
function erlaubnis() {
  let liste = null;
  return {
    liste: () => liste,
    setzen(neu) {
      liste = neu === null || neu === undefined ? null : [...neu];
    },
    /** Takes away what `neu` no longer holds. True when something was taken away. */
    einschraenken(neu) {
      if (liste === null) return false;
      const darf = new Set(neu);
      const bleibt = liste.filter((id) => darf.has(id));
      const kleiner = bleibt.length !== liste.length;
      liste = bleibt;
      return kleiner;
    },
    /**
     * Another brand: its spaces replace the list, wider ones too. True when the spaces changed.
     * With the sign-in off the list stays null.
     */
    wechseln(neu) {
      if (liste === null) return false;
      const vorher = new Set(liste);
      const jetzt = [...neu];
      const anders = jetzt.length !== liste.length || jetzt.some((id) => !vorher.has(id));
      liste = jetzt;
      return anders;
    },
  };
}

/** `{ erlaubt, beenden }`: the granted spaces (null: sign-in off), and whether the app is to end. */
async function vorDemStart({ einstellungen, sitzung, fenster, logger = console }) {
  if (einstellungen.modus !== 'an') return { erlaubt: null, beenden: false };
  if (einstellungen.fehler) {
    logger.warn('[Anmeldung] eingeschaltet, aber kein Zugangsdienst eingestellt (VIBEMIND_ZUGANG_URL)');
    await fenster.zeigen('kein-ziel');
    return { erlaubt: [], beenden: true };
  }
  let bild;
  try {
    bild = await sitzung.starten();
  } catch (err) {
    logger.warn('[Anmeldung] gespeicherte Anmeldung nicht lesbar:', err && err.message);
    bild = sitzung.zustand();
  }
  if (bild.stufe !== 'angemeldet') bild = await fenster.zeigen('anmelden');
  if (!bild || bild.stufe !== 'angemeldet') return { erlaubt: [], beenden: true };
  // the areas of the organisation, and Verwaltung only by the role (never from those areas)
  return { erlaubt: mitRolle(bild.bereiche, bild.verwalten), beenden: false };
}

function nachDemFenster({ fenster }) {
  if (fenster) fenster.schliessen();
}

const gestartet = new WeakSet();

/** Ends the app and starts it again; the new start decides what the person sees. */
function neuStarten(app) {
  if (gestartet.has(app)) return;
  gestartet.add(app);
  app.relaunch();
  app.quit();
}

/** The slug of the brand in a picture of the session, '' when it names none. */
function markeVon(bild) {
  const o = bild && bild.organisation;
  return o && typeof o.slug === 'string' ? o.slug : '';
}

/**
 * Follows the session while the app runs. Returns the function that stops following.
 *
 * The same brand: spaces only ever shrink (a new one shows after the next start). Another brand
 * (organisationWechseln): its spaces replace the list, wider ones too, an open custom space of the old
 * brand closes, Aufträge closes when the new brand is not the home brand, the brand-aware
 * pages, the Verwaltung tab, the Coding page (`coding`, dashboard-manager.js) and
 * "Aus dem Marketing" of the Video Studio (`video`, video-quellen.js) load again, and the main window is told;
 * the app does not start again. The calendar in Rowboat (`rowboat`, rowboat-manager.js) loads again with the
 * brand; when only spaces fell away or a picture names no brand, it checks whether it may stay. The approvals
 * and the meeting notes there follow the same pictures, but what they showed of the old brand is forgotten; they also
 * check again when the same brand is back after a picture without one. The hidden
 * spaces go by the brand of the picture (zugang-bereiche.js: a custom space only on its own). A failed switch
 * keeps the old brand in the picture (zugang-sitzung.js), so nothing happens here.
 */
function beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster = () => null, externe = () => null, coding = () => null, video = () => null, rowboat = () => null, env = process.env, alle = () => [] }) {
  // the brand of the last picture; null until one is known (the first picture only notes it)
  const anfang = typeof sitzung.zustand === 'function' ? sitzung.zustand() : null;
  let letzteMarke = anfang && anfang.stufe === 'angemeldet' ? markeVon(anfang) : null;
  let ohneMarke = false; // the last picture named no brand
  const senden = (nachricht) => {
    const fenster = hauptfenster();
    if (fenster && !fenster.isDestroyed()) fenster.webContents.send('python-message', nachricht);
  };
  const schalterMelden = (marke) => {
    const ids = alle();
    const hidden = verborgeneBereiche(env, grenze.liste(), ids, marke);
    senden({ type: 'space_switches_changed', hidden, start: startBereich(ids, hidden) });
  };
  // after the new spaces are set: the calendar, the approvals and the meeting notes ask for their access anew
  const wahlPruefen = (wie) => {
    const ansicht = rowboat();
    if (!ansicht) return;
    if (typeof ansicht.freigabenNeuPruefen === 'function') ansicht.freigabenNeuPruefen(wie);
    if (typeof ansicht.meetingsNeuPruefen === 'function') ansicht.meetingsNeuPruefen(wie);
  };
  const blaetterPruefen = (wie) => {
    const ansicht = rowboat();
    if (!ansicht) return;
    ansicht.kalenderNeuPruefen(wie);
    wahlPruefen(wie);
  };
  return sitzung.beobachten((bild) => {
    if (bild.stufe !== 'angemeldet') {
      neuStarten(app);
      return;
    }
    const marke = markeVon(bild);
    const erlaubt = mitRolle(bild.bereiche, bild.verwalten);
    const zurueck = ohneMarke && Boolean(marke);
    ohneMarke = !marke;
    // a picture without a slug names no brand: never a switch, only narrower (fail closed)
    if (!marke) {
      if (grenze.einschraenken(erlaubt)) {
        schalterMelden(marke);
        const manager = externe();
        if (manager) manager.closeDisallowed();
      }
      blaetterPruefen(); // also with the same spaces: without a brand the calendar has no access (zweiteAnsicht)
      return;
    }
    if (letzteMarke === null || marke === letzteMarke) {
      letzteMarke = marke;
      if (!grenze.einschraenken(erlaubt)) {
        if (zurueck) wahlPruefen();
        return;
      }
      schalterMelden(marke);
      const manager = externe();
      if (manager) manager.closeDisallowed();
      blaetterPruefen();
      return;
    }
    letzteMarke = marke;
    grenze.wechseln(erlaubt);
    schalterMelden(marke);
    const manager = externe();
    if (manager) {
      manager.closeDisallowed();
      manager.neuLadenMarkenfaehig();
    }
    blaetterPruefen({ marke: true });
    const seite = coding();
    if (seite) seite.neuLadenMarke();
    const quellen = video();
    if (quellen) quellen.neuLadenMarke();
    const name = bild.organisation && typeof bild.organisation.name === 'string' ? bild.organisation.name : '';
    senden({ type: 'marke_geaendert', marke: { slug: marke, name } });
  });
}

/** The account menu as a template for Menu.buildFromTemplate. Names only, never a token. */
function menue({ zustand, mehrereOrganisationen, tun = {} }) {
  const zeilen = [{ label: zustand.mail || 'Angemeldet', enabled: false }];
  if (zustand.organisation && zustand.organisation.name) zeilen.push({ label: zustand.organisation.name, enabled: false });
  zeilen.push({ type: 'separator' });
  if (mehrereOrganisationen) zeilen.push({ label: 'Organisation wechseln…', click: tun.wechseln });
  zeilen.push({ label: 'Passwort ändern…', click: tun.passwort }, { label: 'Abmelden', click: tun.abmelden });
  return zeilen;
}

/**
 * The brand menu of the title bar (renderer/marke.js) as a template for Menu.buildFromTemplate: one radio
 * row per brand (the active one checked), with the right to make one a separator and "+ Neue Marke…", and
 * a sentence of the session (a switch that did not work) as a grey row. Names only, never a token.
 */
function markeMenueVorlage({ zustand, tun = {} }) {
  const aktiv = markeVon(zustand);
  const zeilen = (Array.isArray(zustand.organisationen) ? zustand.organisationen : []).map(({ slug, name }) => ({
    label: name || slug, type: 'radio', checked: slug === aktiv, click: () => tun.wechseln(slug),
  }));
  if (zustand.markeAnlegen === true) zeilen.push({ type: 'separator' }, { label: '+ Neue Marke…', click: () => tun.anlegen() });
  if (zustand.meldung) {
    if (zeilen.length) zeilen.push({ type: 'separator' });
    zeilen.push({ label: zustand.meldung, enabled: false });
  }
  return zeilen;
}

/**
 * What the main window learns about the brand (marke:zustand): einrichten().marke() and the brand-aware spaces
 * (marken.js markenfaehigeListe, the same list the spaces go by).
 */
function markeFuerSeite(marke, markenfaehig = markenfaehigeListe()) {
  const m = marke && marke.an ? marke : KEINE_MARKE;
  return {
    an: m.an === true,
    slug: typeof m.slug === 'string' ? m.slug : '',
    name: typeof m.name === 'string' ? m.name : '',
    liste: (Array.isArray(m.liste) ? m.liste : []).map(({ slug, name }) => ({ slug, name })),
    anlegen: m.anlegen === true,
    markenfaehig: [...markenfaehig],
  };
}

/** Switched on without an access service: there is nothing to sign in to, the window only says so. */
function ruhendeSitzung() {
  const leer = () => ({ stufe: 'offen', mail: '', organisation: null, organisationen: [], bereiche: [], meldung: '', verwalten: false, markeAnlegen: false });
  const nichts = async () => leer();
  return {
    starten: nichts, erneutVersuchen: nichts, anmelden: nichts, organisationWaehlen: nichts, andereOrganisation: nichts,
    organisationWechseln: nichts, markeAnlegen: async () => ({ ok: false, text: '' }),
    abmelden: async () => {}, passwortAendern: async () => ({ ok: false, art: 'nicht-erreichbar', text: '' }),
    bearer: () => '', zustand: leer, beobachten: () => () => {}, stoppen() {},
  };
}

/**
 * Builds the sign-in for main.js. `teile` replaces built parts in tests.
 * Call after the app is ready: the store needs safeStorage.
 */
function einrichten({ env = process.env, app, BrowserWindow, ipcMain, safeStorage, Menu, logger = console, teile = {} }) {
  const einstellungen = einstellungenLesen(env);
  const an = einstellungen.modus === 'an';
  const mitDienst = an && !einstellungen.fehler;
  const grenze = erlaubnis();
  let speicher = null;
  let sitzung = null;
  let fenster = null;
  let wechselLaeuft = false;
  if (an) {
    if (mitDienst) {
      speicher = teile.speicher || require('./zugang-speicher').bauen({ safeStorage, ordner: path.join(app.getPath('userData'), 'zugang') });
      sitzung = teile.sitzung || require('./zugang-sitzung').bauen({
        client: require('./zugang-client').bauen({ adresse: einstellungen.adresse }),
        speicher,
        rechnerstart: require('./rechnerstart'),
      });
    } else {
      sitzung = ruhendeSitzung();
    }
    fenster = teile.fenster || require('./anmeldefenster').bauen({ BrowserWindow, ipcMain, sitzung });
  }

  return {
    an,
    async vorDemStart() {
      const start = await vorDemStart({ einstellungen, sitzung, fenster, logger });
      grenze.setzen(start.erlaubt);
      return start;
    },
    nachDemFenster: () => nachDemFenster({ fenster }),
    /** The spaces the signed-in person may use right now, or null while the sign-in is off. */
    erlaubt: () => grenze.liste(),
    folgen({ hauptfenster, externe, coding, video, rowboat, alle } = {}) {
      if (!mitDienst) return () => {};
      return beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster, externe, coding, video, rowboat, env, alle });
    },
    /** For the account button of the main window: names only. */
    konto() {
      if (!mitDienst) return { ...KEIN_KONTO };
      const z = sitzung.zustand();
      return { an: true, mail: z.mail, organisation: z.organisation ? z.organisation.name : '' };
    },
    /** The active brand, the brands to choose and whether a new one may be made: names and slugs only. */
    marke() {
      if (!mitDienst) return { ...KEINE_MARKE, liste: [] };
      const z = sitzung.zustand();
      const o = z.organisation;
      return {
        an: true,
        slug: o && typeof o.slug === 'string' ? o.slug : '',
        name: o && typeof o.name === 'string' ? o.name : '',
        liste: (Array.isArray(z.organisationen) ? z.organisationen : []).map(({ slug, name }) => ({ slug, name })),
        anlegen: z.markeAnlegen === true,
      };
    },
    kontoMenue(hauptfenster) {
      if (!mitDienst || !hauptfenster || hauptfenster.isDestroyed()) return;
      const zustand = sitzung.zustand();
      const vorlage = menue({
        zustand,
        mehrereOrganisationen: zustand.organisationen.length > 1,
        tun: {
          // the choice is forgotten; the new start asks for the organisation
          wechseln: () => {
            speicher.wahlSchreiben('');
            neuStarten(app);
          },
          passwort: () => {
            fenster.zeigen('passwort', hauptfenster);
          },
          // signed out, the session reports 'offen' and beiAenderung starts the app again
          abmelden: () => {
            sitzung.abmelden().catch(() => {});
          },
        },
      });
      Menu.buildFromTemplate(vorlage).popup({ window: hauptfenster });
    },
    /**
     * The brand menu at the button of the title bar. A switch tells the main window first that it runs
     * (marke_stand, the button says "Wechsle…") and afterwards how it went; the new brand itself comes
     * with marke_geaendert (beiAenderung). One switch at a time. "+ Neue Marke…" opens the sign-in
     * window in the stage neue-marke.
     */
    markeMenue(hauptfenster) {
      if (!mitDienst || !hauptfenster || hauptfenster.isDestroyed()) return;
      const zustand = sitzung.zustand();
      if (zustand.stufe !== 'angemeldet') return;
      const senden = (nachricht) => {
        if (!hauptfenster.isDestroyed()) hauptfenster.webContents.send('python-message', nachricht);
      };
      const vorlage = markeMenueVorlage({
        zustand,
        tun: {
          wechseln: (slug) => {
            if (wechselLaeuft || slug === markeVon(sitzung.zustand())) return;
            wechselLaeuft = true;
            senden({ type: 'marke_stand', wechselt: true, meldung: '' });
            let lauf;
            try {
              lauf = Promise.resolve(sitzung.organisationWechseln(slug));
            } catch (_) {
              lauf = Promise.resolve(sitzung.zustand());
            }
            lauf.catch(() => sitzung.zustand())
              .then((bild) => {
                wechselLaeuft = false;
                senden({ type: 'marke_stand', wechselt: false, meldung: bild && typeof bild.meldung === 'string' ? bild.meldung : '' });
              });
          },
          anlegen: () => {
            fenster.zeigen('neue-marke', hauptfenster);
          },
        },
      });
      Menu.buildFromTemplate(vorlage).popup({ window: hauptfenster });
    },
    /** For section 3 (services): the valid sign-in of this run, or ''. */
    bearer: () => (mitDienst ? sitzung.bearer() : ''),
    stoppen() {
      if (sitzung) sitzung.stoppen();
    },
  };
}

module.exports = { KEIN_KONTO, KEINE_MARKE, erlaubnis, vorDemStart, nachDemFenster, neuStarten, beiAenderung, menue, markeMenueVorlage, markeFuerSeite, ruhendeSitzung, einrichten };
