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
 *
 * Switched off (VIBEMIND_ANMELDUNG, the default) nothing is built and every answer is the one the app
 * gave before the sign-in existed: `erlaubt()` is null, which hides nothing but the role spaces
 * (Verwaltung, zugang-bereiche.js), which exist only with the sign-in.
 */
const path = require('node:path');
const einstellungenLesen = require('./zugang-einstellungen').lesen;
const { verborgeneBereiche, startBereich, mitRolle } = require('./zugang-bereiche');

const KEIN_KONTO = Object.freeze({ an: false, mail: '', organisation: '' });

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

/** Follows the session while the app runs. Returns the function that stops following. */
function beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster = () => null, externe = () => null, env = process.env, alle = () => [] }) {
  return sitzung.beobachten((bild) => {
    if (bild.stufe !== 'angemeldet') {
      neuStarten(app);
      return;
    }
    if (!grenze.einschraenken(mitRolle(bild.bereiche, bild.verwalten))) return;
    const ids = alle();
    const hidden = verborgeneBereiche(env, grenze.liste(), ids);
    const fenster = hauptfenster();
    if (fenster && !fenster.isDestroyed()) {
      fenster.webContents.send('python-message', { type: 'space_switches_changed', hidden, start: startBereich(ids, hidden) });
    }
    const manager = externe();
    if (manager) manager.closeDisallowed();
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

/** Switched on without an access service: there is nothing to sign in to, the window only says so. */
function ruhendeSitzung() {
  const leer = () => ({ stufe: 'offen', mail: '', organisation: null, organisationen: [], bereiche: [], meldung: '', verwalten: false });
  const nichts = async () => leer();
  return {
    starten: nichts, erneutVersuchen: nichts, anmelden: nichts, organisationWaehlen: nichts, andereOrganisation: nichts,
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
    folgen({ hauptfenster, externe, alle } = {}) {
      if (!mitDienst) return () => {};
      return beiAenderung({ sitzung, app, erlaubnis: grenze, hauptfenster, externe, env, alle });
    },
    /** For the account button of the main window: names only. */
    konto() {
      if (!mitDienst) return { ...KEIN_KONTO };
      const z = sitzung.zustand();
      return { an: true, mail: z.mail, organisation: z.organisation ? z.organisation.name : '' };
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
    /** For section 3 (services): the valid sign-in of this run, or ''. */
    bearer: () => (mitDienst ? sitzung.bearer() : ''),
    stoppen() {
      if (sitzung) sitzung.stoppen();
    },
  };
}

module.exports = { KEIN_KONTO, erlaubnis, vorDemStart, nachDemFenster, neuStarten, beiAenderung, menue, einrichten };
