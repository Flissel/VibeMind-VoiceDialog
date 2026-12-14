/**
 * The sign-in window: the only thing the app shows while nobody is signed in.
 *
 * A small window of its own with its own preload (anmeldefenster-preload.js). Its page is a local
 * file, sandboxed, and cannot navigate or open windows. Mail and password come from that page over
 * channels only this window may use and go straight into the session (zugang-sitzung.js); no other
 * page of the app, the Python backend or a log ever sees them.
 *
 * Modes: 'anmelden' (follows the stages of the session), 'passwort' (change the password, opened
 * from the menu while signed in), 'neue-marke' (make a new brand, opened from the brand menu while
 * signed in; closes after success, the app is then on the new brand) and 'kein-ziel' (the sign-in is
 * switched on, but no access service is configured: the app stays closed and says so).
 * A new brand can also be made in 'anmelden' at the choice, by an account that may make one.
 */
const path = require('node:path');
const { KURZNAME } = require('./marken');

const MAIL_MAX = 320;
const PASSWORT_MAX = 1024;
const MARKENNAME_MAX = 200;
const OPTIONEN = Object.freeze({ width: 420, height: 560, resizable: false, maximizable: false, fullscreenable: false,
  frame: false, show: false, backgroundColor: '#050510' });

const istText = (wert, max) => typeof wert === 'string' && wert.length >= 1 && wert.length <= max;

function bauen({ BrowserWindow, ipcMain, sitzung, pfad = __dirname }) {
  let fenster = null;
  let modus = 'anmelden';
  let fertig = null; // resolves the promise of zeigen()

  const bild = (zustand = sitzung.zustand(), mehr = {}) => ({ modus, zustand, ...mehr });
  const offen = () => Boolean(fenster && !fenster.isDestroyed());

  function melde(zustand) {
    if (offen()) fenster.webContents.send('anmeldung:geaendert', bild(zustand));
    if (modus === 'anmelden' && zustand.stufe === 'angemeldet' && fertig) {
      const erledigt = fertig;
      fertig = null;
      erledigt(zustand); // the window stays open until the main window exists (schliessen)
    }
  }
  sitzung.beobachten(melde);

  /** Only the sign-in window itself may use these channels. */
  const nurFenster = (tun) => async (event, daten) => {
    if (!offen() || event.sender !== fenster.webContents) throw new Error('nicht erlaubt');
    return tun(daten && typeof daten === 'object' ? daten : {});
  };

  ipcMain.handle('anmeldung:zustand', nurFenster(() => bild()));
  ipcMain.handle('anmeldung:anmelden', nurFenster(async ({ mail, passwort }) => {
    if (modus !== 'anmelden') return bild();
    if (!istText(mail, MAIL_MAX) || mail.trim().length < 3 || !istText(passwort, PASSWORT_MAX)) {
      return bild(sitzung.zustand(), { hinweis: 'Bitte Mail-Adresse und Passwort eingeben.' });
    }
    return bild(await sitzung.anmelden(mail, passwort));
  }));
  ipcMain.handle('anmeldung:organisation', nurFenster(async ({ slug }) => {
    if (modus !== 'anmelden' || !istText(slug, 63)) return bild();
    return bild(await sitzung.organisationWaehlen(slug));
  }));
  ipcMain.handle('anmeldung:andere', nurFenster(async () => (modus === 'anmelden' ? bild(await sitzung.andereOrganisation()) : bild())));
  ipcMain.handle('anmeldung:erneut', nurFenster(async () => (modus === 'anmelden' ? bild(await sitzung.erneutVersuchen()) : bild())));
  ipcMain.handle('anmeldung:abmelden', nurFenster(async () => {
    if (modus !== 'anmelden') return bild();
    await sitzung.abmelden();
    return bild();
  }));
  ipcMain.handle('anmeldung:passwort', nurFenster(async ({ alt, neu }) => {
    if (modus !== 'passwort') return bild();
    if (!istText(alt, PASSWORT_MAX) || !istText(neu, PASSWORT_MAX)) {
      return bild(sitzung.zustand(), { hinweis: 'Bitte beide Passwörter eingeben.' });
    }
    const ergebnis = await sitzung.passwortAendern(alt, neu);
    if (ergebnis.ok) return bild(sitzung.zustand(), { geaendert: true });
    return bild(sitzung.zustand(), { hinweis: ergebnis.text || 'Das Passwort wurde nicht geändert.' });
  }));
  ipcMain.handle('anmeldung:marke', nurFenster(async ({ name, kurzname }) => {
    const z = sitzung.zustand();
    const hier = modus === 'neue-marke' || (modus === 'anmelden' && z.stufe === 'wahl');
    if (!hier || z.markeAnlegen !== true) return bild();
    if (!istText(name, MARKENNAME_MAX) || !name.trim() || typeof kurzname !== 'string' || !KURZNAME.test(kurzname)) {
      return bild(z, { hinweis: 'Bitte einen Namen und einen gültigen Kurznamen eingeben.' });
    }
    const dieses = fenster;
    const ergebnis = await sitzung.markeAnlegen(name.trim(), kurzname);
    if (!ergebnis || !ergebnis.ok) {
      return bild(sitzung.zustand(), { hinweis: (ergebnis && ergebnis.text) || 'Die Marke konnte nicht angelegt werden.' });
    }
    // made, but not switched to or not in the list: the window stays and says so, never closes silently
    if (ergebnis.text) return bild(sitzung.zustand(), { angelegt: true, hinweis: ergebnis.text });
    // from the menu: done, the window closes once the answer is on its way (the app is on the new brand)
    if (modus === 'neue-marke') {
      setImmediate(() => {
        if (fenster === dieses && offen()) fenster.close();
      });
    }
    return bild(sitzung.zustand(), { angelegt: true });
  }));
  ipcMain.on('anmeldung:schliessen', (event) => {
    if (offen() && event.sender === fenster.webContents) fenster.close();
  });

  /**
   * Opens the window. Resolves with the state of the session: in mode 'anmelden' as soon as somebody
   * is signed in (the window stays open, see schliessen) or when the person closes the window; in the
   * other modes when the window closes.
   */
  function zeigen(neuerModus = 'anmelden', eltern = null) {
    modus = neuerModus;
    if (offen()) fenster.destroy();
    fenster = new BrowserWindow({
      ...OPTIONEN,
      ...(eltern ? { parent: eltern, modal: true } : {}),
      webPreferences: {
        preload: path.join(pfad, 'anmeldefenster-preload.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
      },
    });
    const dieses = fenster;
    dieses.webContents.on('will-navigate', (event) => event.preventDefault());
    dieses.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    dieses.once('ready-to-show', () => dieses.show());
    const ergebnis = new Promise((resolve) => {
      fertig = resolve;
      dieses.on('closed', () => {
        if (fenster === dieses) fenster = null;
        if (fertig === resolve) fertig = null;
        resolve(sitzung.zustand());
      });
    });
    dieses.loadFile(path.join(pfad, 'renderer', 'anmeldung.html'));
    if (modus === 'anmelden' && sitzung.zustand().stufe === 'angemeldet') melde(sitzung.zustand());
    return ergebnis;
  }

  function schliessen() {
    if (offen()) fenster.destroy();
    fenster = null;
  }

  return { zeigen, schliessen, offen };
}

module.exports = { OPTIONEN, MAIL_MAX, PASSWORT_MAX, MARKENNAME_MAX, bauen };
