/**
 * Ende-zu-Ende-Beweis fuer die Mitschriften aus Sales in Rowboat (meetings-blatt.js): Notizen, Blatt, Anmerkungen.
 *
 * Was laeuft, wie es gestartet wird und was dabei echt ist, steht in blatt-beweis.js. Starten ueber den Lauf:
 *   node tests-electron/rowboat-direkt-e2e-lauf.js --beweis=meetings --server=… --dist=…
 * Zwei Teile, je mit eigenem frischem Profil:
 *   ohne       erst ohne ROWBOAT_MEETINGS, danach mit, im selben Prozess: der Sales-Reiter bleibt, wie er war
 *   meetings   alle anderen Pruefungen
 * Die Notizen liegen im Workdir des Wegwerf-Kerns, gebaut wie die des Laufs in vibemind-os
 * (spaces/rowboat/geschaeftsdaten/mitschriften.py) und geschrieben wie dort: Zwischendatei, dann umbenannt.
 * Die Attrappe von Sales haelt sich an ui_mitschriften.py: Kennzeichen nur mit dem Zusatz im User-Agent, dieselben Koepfe,
 * dieselbe Richtlinie fuer den Inhalt (CSP). Eine Seite kommt absichtlich ohne sie: dort schuetzt nur die App.
 * Alle Inhalte sind erfunden.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const { MEETINGS_ARG, meetingsAn, meetingsAnsicht } = require('../meetings-blatt');
const { beweis } = require('./blatt-beweis');

const BILD_LISTE = 'bild-liste.png';
const BILD_NOTIZ = 'bild-notiz.png';
const BILD_BERICHT = 'bild-bericht.png';

beweis({ datei: __filename, name: 'MEETINGS', teile: ['ohne', 'meetings'], pruefungen: 20, bilder: [BILD_LISTE, BILD_NOTIZ, BILD_BERICHT], lauf });

// ---------- Notizen ----------

const ORDNER = 'knowledge/Mitschriften';
const ANMERKUNGEN = `${ORDNER}/Anmerkungen`;

const KURS = { kennung: 'a1000000-0000-4000-8000-000000000001', art: 'Kurse', tag: '2026-12-28', titel: 'Kursstunde', name: 'Kursstunde', handbuch: true };
/** So steht ein Titel mit „...“, Anfuehrungszeichen, [[x]] und @rowboat in einer Notiz: der Lauf entschaerft die beiden letzten. */
const ANGEBOT = {
  kennung: 'b2000000-0000-4000-8000-000000000002', art: 'Kundentermine', tag: '2026-12-27',
  titel: 'Angebot ... "Rückfragen" ((x)) @ rowboat a/b: c', name: 'Angebot … Rückfragen ((x)) @ rowboat a b c',
};
/** Derselbe Fall, falls der Lauf einmal nicht entschaerft: Rowboat muss auch damit zurechtkommen. */
const ROH = {
  kennung: 'c3000000-0000-4000-8000-000000000003', art: 'Kundentermine', tag: '2026-12-26',
  titel: '... "Frage" [[x]] an @rowboat ...', name: 'Frage x an rowboat',
};
const PLANUNG = { kennung: 'd4000000-0000-4000-8000-000000000004', art: 'Kundentermine', tag: '2026-12-25', titel: 'Planung', name: 'Planung' };
const NOTIZEN = [KURS, ANGEBOT, ROH, PLANUNG];
const EIGENE = { pfad: 'knowledge/Meetings/rowboat/2026-12-24/Besprechung.md', name: 'Besprechung' };
/** Eine gewoehnliche Notiz in einer Schreibweise, die Rowboats Editor selbst nicht verwendet. */
const GEWOEHNLICH = { pfad: 'knowledge/Notes/Einkauf.md', text: '# Einkauf\n\nFür __Montag__ besorgen:\n\n* Papier\n* Stifte\n\nDas ist alles.\n' };

const pfadVon = (n) => `${ORDNER}/${n.art}/${n.tag} ${n.name}.md`;
const adresse = (n, seite) => `/mitschriften/blatt?kennung=${n.kennung}&seite=${seite}`;
const notizText = (n, kurzfassung = 'Es ging um die Planung.') => {
  const [jahr, monat, tag] = n.tag.split('-');
  return `---\nerzeugt_von: rowboat-mitschriften\nquelle: sales-claw\nschluessel: ${n.kennung}\nart: ${JSON.stringify(n.art)}\n`
    + `titel: ${JSON.stringify(n.titel)}\ndatum: ${n.tag}\nuhrzeit: "10:00"\n${n.handbuch ? 'handbuch: ja\n' : ''}---\n\n`
    + `# ${n.titel}\n\n${n.art} · ${tag}.${monat}.${jahr}, 10:00\n\n## Kurzfassung\n\n${kurzfassung}\n\n## Entscheidungen\n\n- Start im Januar\n\n`
    + '## Meine Zusagen\n\n- Schickt die Unterlagen (bis 05.01.2027)\n\n## Zusagen der Gegenseite\n\n- Prüft den Entwurf\n\n## Nächste Schritte\n\n- Termin finden\n\n'
    + '## Offene Fragen\n\n- Welcher Raum?\n\n## Themen\n\n### Planung\n\nDer Ablauf steht.\n\n## Ideen\n\n- Kurze Videos\n\n## Beteiligte\n\n- Gast - Leitung\n';
};

async function lauf(k) {
  const {
    TEIL, BILDER, DIST, ANMELDUNG, RAND, warte, js, gleich, warteBis, pruefe, fragen, klick, NAV,
    reiterSeite, salesAttrappe, zweiterDienst, kastenImBild, keiner, aufbauen,
    rechteFragen, herunterladen, reiterMessen, reiterVorbereiten, unterschiede, messungOk, einbettung,
  } = k;
  const { BrowserWindow } = k.electron;

  // ---------- Dateien im Workdir des Kerns ----------

  const WORKDIR = path.dirname(process.env.ROWBOAT_E2E_TOKEN_DATEI);
  if (!path.basename(WORKDIR).startsWith('vm-rowboat-e2e-kern-')) throw new Error('das Workdir gehoert nicht zu einem Wegwerf-Kern');
  const platte = (pfad) => path.join(WORKDIR, ...pfad.split('/'));
  const gibtEs = (pfad) => fs.existsSync(platte(pfad));
  const lesen = (pfad) => fs.readFileSync(platte(pfad), 'utf8');
  const schreiben = (pfad, text) => {
    const ziel = platte(pfad);
    fs.mkdirSync(path.dirname(ziel), { recursive: true });
    const zwischen = path.join(path.dirname(ziel), `.${process.pid}.tmp`);
    fs.writeFileSync(zwischen, text);
    fs.renameSync(zwischen, ziel);
  };
  const loeschen = (pfad) => fs.rmSync(platte(pfad));
  const anmerkungen = () => (gibtEs(ANMERKUNGEN) ? fs.readdirSync(platte(ANMERKUNGEN)).sort() : []);
  fs.rmSync(platte(ORDNER), { recursive: true, force: true });
  for (const n of NOTIZEN) schreiben(pfadVon(n), notizText(n));
  schreiben(EIGENE.pfad, '# Besprechung\n\nEine eigene Notiz.\n');
  schreiben(GEWOEHNLICH.pfad, GEWOEHNLICH.text);

  // ---------- Attrappe von Sales ----------

  const ZUSATZ = 'VibeMind-Ohne-Rahmen';
  // Wortgleich mit DATEI_CSP (ui_kurs.py) fuer die Datei und _CSP (ui.py) fuer eine eigene Seite
  const CSP_DATEI = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  const CSP_SEITE = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; media-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
  const CSS = `body { margin: 0; padding: 24px; font: 15px/1.55 sans-serif; color: #1d2430; background: #fff } figure { margin: 0 } img { width: 120px; height: 60px }
    body::after { content: ''; position: fixed; inset: 0; border: 3px solid rgb(${RAND}); pointer-events: none } ::-webkit-scrollbar { width: 3px; background: rgb(${RAND}) }`;
  const PUNKT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  /** Irgendeine echte Schrift, hier die kleinste aus Rowboats Bau. */
  const SCHRIFT = (() => {
    const ordner = path.join(DIST, 'assets');
    const [datei] = fs.readdirSync(ordner).filter((d) => d.endsWith('.woff2')).map((d) => path.join(ordner, d)).sort((a, b) => fs.statSync(a).size - fs.statSync(b).size);
    return `data:font/woff2;base64,${fs.readFileSync(datei).toString('base64')}`;
  })();
  const KEIN_BERICHT = 'Zu dieser Mitschrift gibt es keinen Bericht (mehr).';
  const fremd = await zweiterDienst();
  const FREMD = `http://127.0.0.1:${fremd.port}`;

  /** Im Rahmen: ein Satz, den ein Skript darin aendert; dazu ein Bild und ein Rahmen von fremd. */
  const RAHMEN_INHALT = `<!doctype html><p id=innen>nur Text</p><script>document.getElementById('innen').textContent='Skript lief'</script>`
    + `<img src=${FREMD}/rahmen-bild.png><iframe src=${FREMD}/rahmen-im-rahmen></iframe>`;
  /** Alles, was eine Datei nicht darf. Der Bericht von Sales enthaelt davon nichts. */
  const BOESES = `<link rel="stylesheet" href="${FREMD}/stil.css"><script>document.documentElement.dataset.skript = 'lief';
      for (const weg of ['${FREMD}/fetch', '/kontakte?fetch']) fetch(weg, { mode: 'no-cors' }).catch(() => {});
      navigator.sendBeacon('${FREMD}/beacon', 'x'); try { new WebSocket('${FREMD.replace('http', 'ws')}/ws'); } catch {}
      window.open('${FREMD}/fenster');</script>
    <script src="${FREMD}/skript.js"></script><script src="/static/kalender/skript.js"></script>
    <script src="data:text/javascript,document.documentElement.dataset.datenskript='lief'"></script>
    <img class="fremd" src="${FREMD}/bild.png"><img class="eigen" src="/kontakte/bild.png">
    <iframe name="fremd" src="${FREMD}/rahmen"></iframe><iframe name="eigen" src="/kontakte"></iframe>
    <iframe name="daten" src="data:text/html,${encodeURIComponent(RAHMEN_INHALT)}"></iframe>
    <iframe name="srcdoc" srcdoc="${RAHMEN_INHALT.replace(/"/g, '&quot;')}"></iframe>
    <object data="${FREMD}/objekt"></object><embed src="${FREMD}/embed">`;

  /**
   * `antwort`: was die Blatt-Route antwortet ('gut' oder ein Fehlerfall unten); 'halten' sammelt gute Antworten in `gehalten`.
   * `boese`: Kennung -> CSP der Seite, die BOESES enthaelt ('' = keine).
   */
  async function mitschriftenAttrappe() {
    const s = { antwort: 'gut', boese: new Map() };
    return salesAttrappe(s, ({ url, req, eintrag, html, antworten }) => {
      const ohneRahmen = String(req.headers['user-agent']).endsWith(` ${ZUSATZ}`);
      const eigeneSeite = (code, titel, text, koepfe = {}) => html(code, `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${titel}</title><style>${CSS}</style></head>`
        + `<body${ohneRahmen ? ' class="ohne-rahmen"' : ''}><h1>${titel}</h1><p class="fehler">${text}</p><p class="abbrechen"><a href="/freigaben">Zurück zur Freigabe-Inbox</a></p></body></html>`,
      { 'content-security-policy': CSP_SEITE, ...(ohneRahmen ? { 'x-vibemind-seite': 'ohne-rahmen' } : {}), ...koepfe });
      if (url.pathname === '/mitschriften') return html(200, reiterSeite('Mitschriften', eintrag.nr));
      if (url.pathname !== '/mitschriften/blatt') return false;
      const absage = (grund, text) => eigeneSeite(403, 'Kein Zugang', text, { 'x-vibemind-hinweis': '1', 'x-vibemind-grund': grund });
      if (s.antwort === '404') return eigeneSeite(404, 'Nicht gefunden', KEIN_BERICHT);
      if (s.antwort === 'andere-marke') return absage('andere-marke', 'Diese Anmeldung gehört zu einer anderen Marke.');
      if (s.antwort === 'kein-zugang') return absage('kein-zugang', 'Kein Zugang.');
      if (s.antwort === 'anmelden') return html(302, '', { location: '/login' });
      if (s.antwort === '502') return html(502, '<h1>Bad Gateway</h1>'); // die Fehlerseite eines Dienstes vor Sales
      if (s.antwort === 'veraltet') return antworten(404, 'text/plain; charset=utf-8', 'Not Found'); // ein Sales ohne diese Route
      const [kennung, seite] = [url.searchParams.get('kennung'), url.searchParams.get('seite')];
      const n = NOTIZEN.find((x) => x.kennung === kennung);
      if (!n) return eigeneSeite(404, 'Nicht gefunden', 'Diese Mitschrift gibt es nicht (mehr).');
      if (seite === 'handbuch' && !n.handbuch) return eigeneSeite(404, 'Nicht gefunden', 'Zu dieser Person gibt es kein Handbuch (mehr).');
      const csp = s.boese.has(kennung) ? s.boese.get(kennung) : CSP_DATEI;
      const ueberschrift = seite === 'handbuch' ? 'Handbuch' : `Bericht ${n.art}`;
      const datei = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${ueberschrift}</title><style>${CSS}
        @font-face { font-family: Probe; src: url(${SCHRIFT}) }</style></head><body><h1>${ueberschrift}</h1>
        <p><span class="intern">Intern</span> Nur für das Team.</p><h2>Verlauf</h2><p>Der Ablauf steht.</p>
        <figure><img class="daten" src="${PUNKT}" alt="Bildschirm"><figcaption>00:12</figcaption></figure>
        <p><a class="aussen" href="${FREMD}/link">Link nach außen</a> <a class="kontakt" href="/kontakte/1">Kontakt</a> <a class="blank" href="${FREMD}/neu" target="_blank">Neues Fenster</a></p>
        ${s.boese.has(kennung) ? BOESES : ''}</body></html>`;
      const senden = () => html(200, ohneRahmen ? datei.replace('<body>', '<body class="ohne-rahmen">') : datei,
        { ...(csp ? { 'content-security-policy': csp } : {}), 'cache-control': 'private, no-store', ...(ohneRahmen ? { 'x-vibemind-seite': 'ohne-rahmen' } : {}) });
      return s.antwort === 'halten' ? s.gehalten.push(senden) : senden();
    });
  }

  // ---------- App im Kleinen ----------

  const KNOPF = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${text}' && b.getBoundingClientRect().width > 0)`;
  const TAFEL = (pfad) => `[...document.querySelectorAll('[data-file-tab-panel]')].find((t) => t.dataset.fileTabPanel === ${JSON.stringify(pfad)} && t.getBoundingClientRect().width > 0)`;
  const EDITOR = (pfad) => `${TAFEL(pfad)}?.querySelector('.ProseMirror')`;
  const ZEILEN = "[...document.querySelectorAll('table tbody tr')].filter((z) => z.getBoundingClientRect().width > 0)";
  const PFEIL = "[...document.querySelectorAll('button[aria-label=\"Go back\"]')].find((b) => b.getBoundingClientRect().width > 0)";
  const HINWEIS = 'Mitschrift aus Sales, hier nur zum Lesen.';
  const KNOEPFE = ['Bericht öffnen', 'Handbuch öffnen', 'Anmerkung schreiben'];

  /** Das Blatt der Mitschriften an Rowboat, verdrahtet wie in main.js. */
  async function meetingsAufbauen(sales, env) {
    const p = await aufbauen(sales, { env: { SALES_UI_PATHS: '/kalender,/kontakte,/freigaben,/termine,/mitschriften', ...env }, flaeche: 'mitschrift-flaeche' });
    p.rowboatBauen = () => {
      p.ansicht = null;
      p.managerBauen(meetingsAn(p.env, { anmeldung: true }) ? { meetings: {
        ansicht: p.mitschreiben(meetingsAnsicht({ BrowserView: p.Mitschreiber, logger: p.blattLog })),
        zugang: () => p.externe.zweiteAnsicht('sales'),
        reiter: async () => p.nachVorn('sales', '/mitschriften') || p.zeigeSales(),
      } } : {});
    };
    p.meetings = () => klick(p.rb(), NAV('meetings'), 'Eintrag Meetings');
    /** Die Liste in Meetings: je Zeile die Texte ihrer Spalten. */
    p.liste = () => js(p.rb(), `${ZEILEN}.map((z) => [...z.cells].map((c) => c.textContent.trim()))`);
    /** Die offene Notiz: ihr Text, ob man darin schreiben kann, und was in der Zeile darueber steht. null = nicht zu sehen. */
    p.notiz = (pfad) => js(p.rb(), `(() => { const t = ${TAFEL(pfad)}; const e = t && t.querySelector('.ProseMirror'); if (!e) return null;
      return { text: e.innerText, schreibbar: e.isContentEditable, zuSehen: e.getBoundingClientRect().width > 0, hinweis: t.querySelector('[role=status]')?.textContent.trim() ?? null,
        knoepfe: [...t.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim()).filter((b) => ${JSON.stringify(KNOEPFE)}.includes(b)) }; })()`);
    p.notizMit = async (pfad, text) => {
      let n;
      try {
        return await warteBis('Notiz', async () => { n = await p.notiz(pfad); return n && n.zuSehen && n.text.includes(text) && n; });
      } catch (err) { throw new Error(`${err.message}; zu sehen: ${JSON.stringify(n)}`); }
    };
    /** Ueber die Liste zur Notiz, wie eine Person. */
    p.oeffne = async (n) => {
      await p.meetings();
      await klick(p.rb(), `${ZEILEN}.find((z) => z.cells[0].textContent.trim() === ${JSON.stringify(n.name)})?.querySelector('button')`, `Zeile ${n.name}`);
      return n.kennung ? p.notizMit(pfadVon(n), 'Kurzfassung') : null;
    };
    p.blattDa = (was = 'Blatt liegt in der Flaeche') => warteBis(was, async () => p.zweite() && p.ansicht.bereit() && (await p.satz()) === null
      && (await js(p.zweite().webContents, "performance.getEntriesByType('paint').length > 0")) && p.zweite().webContents);
    p.blatt = async (seite = 'Bericht') => { await klick(p.rb(), KNOPF(`${seite} öffnen`), `Knopf ${seite}`); return p.blattDa(`${seite} im Blatt`); };
    p.blattZu = (was = 'Blatt zu') => warteBis(was, () => !p.zweite() && !p.ansicht.offen());
    /** „‹ Mitschrift“; danach ist das Blatt weg und die Notiz wieder zu sehen. */
    p.zurueck = async (n) => {
      await klick(p.rb(), KNOPF('‹ Mitschrift'), 'Knopf ‹ Mitschrift');
      await p.blattZu();
      return p.notizMit(pfadVon(n), 'Kurzfassung');
    };
    /** Oeffnet eine Notiz, wie es RowboatManager._dateiOeffnen und Verweise in Rowboat tun. */
    p.oeffnePfad = (pfad) => js(p.rb(), `window.dispatchEvent(new CustomEvent('rowboat:open-note', { detail: { path: ${JSON.stringify(pfad)} } })), true`);
    /** Rowboats Pfeil zurueck. */
    p.pfeilZurueck = () => klick(p.rb(), PFEIL, 'Pfeil zurück in Rowboat');
    /** Tippt am Ende der Notiz, ueber die Seite: das Fenster der Probe bekommt keinen Fokus. true = die Seite hat es angenommen. */
    p.tippe = (pfad, text) => js(p.rb(), `(() => { const e = ${EDITOR(pfad)}; e.focus(); const s = getSelection(); s.selectAllChildren(e); s.collapseToEnd();
      return document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`);
    return p;
  }
  /** Was beim Blatt ankam; Anfragen fuer den Reiter zaehlen nicht. */
  const vomBlatt = (sales, ab = 0) => sales.anfragen.slice(ab).filter((a) => a.pfad === '/mitschriften/blatt');
  const angemeldet = (a, marke = 'markea') => a.koepfe.authorization === `Bearer ${ANMELDUNG}` && a.marke === marke;

  // ---------- Lauf „ohne“ ----------

  async function laufOhne(p) {
    const { sales } = p;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    await pruefe('1a', async () => {
      const f = fragen();
      for (const n of NOTIZEN) {
        const notiz = await p.oeffne(n);
        f.ist(`${n.name}: lesbar (${JSON.stringify(notiz)})`, notiz.text.includes('Es ging um die Planung.') && notiz.text.includes(n.art) && notiz.text.includes('Schickt die Unterlagen'));
        f.ist(`${n.name}: nur zum Lesen`, !notiz.schreibbar && notiz.hinweis === HINWEIS);
        f.ist(`${n.name}: Knoepfe ${notiz.knoepfe}`, notiz.knoepfe.length === 0);
      }
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindMeetings === true');
      const lage = await js(p.rb(), `window.ipc.invoke('meetings:lage', { seite: 'bericht', kennung: '${KURS.kennung}', lage: 'sichtbar', flaeche: { x: 300, y: 100, width: 500, height: 400 } })`);
      const aktion = await js(p.rb(), "window.ipc.invoke('meetings:aktion', { aktion: 'in-sales' })");
      f.ist('Schalter in Rowboat aus', schalter === false);
      f.ist(`Lage ${JSON.stringify(lage)}, Aktion ${JSON.stringify(aktion)}`, lage.ok === false && aktion.ok === false && !p.zweite());
      f.ist('nichts bei Sales angefragt', sales.anfragen.length === 0);
      return f.ergebnis(`ohne ROWBOAT_MEETINGS: ${NOTIZEN.length} Notizen lesbar, kein Knopf (auch nicht bei handbuch: ja), kein Blatt, keine Anfrage an Sales`);
    });
    await pruefe('1b', async () => {
      const f = fragen();
      await reiterVorbereiten(p);
      const vorher = await reiterMessen(p);
      f.ist('Messung vollstaendig', messungOk(vorher));
      p.rowboat.destroy();
      p.env.ROWBOAT_MEETINGS = 'an';
      p.rowboatBauen();
      p.zeigeRowboat();
      await p.rowboatBereit();
      const notiz = await p.oeffne(KURS);
      f.ist(`mit Schalter: ${notiz.knoepfe}`, gleich(notiz.knoepfe, KNOEPFE));
      const blatt = await p.blatt();
      f.ist('Blatt liegt da, waehrend es den Reiter gibt', p.session.listenerCount('will-download') === 2);
      await p.zurueck(KURS);
      await warteBis('Blatt entladen', () => blatt.isDestroyed());
      const nachher = await reiterMessen(p);
      f.ist(`vor und nach dem Blatt gleich (anders: ${unterschiede(vorher, nachher)})`, gleich(vorher, nachher));
      return f.ergebnis(`mit ROWBOAT_MEETINGS die Knoepfe; Sales-Reiter vor und nach dem Blatt gleich: Cookies, localStorage, ${Object.keys(vorher.koepfe).length} Kopfzeilen samt User-Agent, Rechte, Download, Proxy, Hoerer`);
    });
  }

  // ---------- Lauf „meetings“ ----------

  /** Schreibt ab jetzt mit, was der Hauptprozess ausgibt (auch Electron selbst, ueber console); ohne die Zeilen der Probe. */
  function ausgabeMitschreiben() {
    const zeilen = [];
    for (const strom of [process.stdout, process.stderr]) {
      const schreibenAlt = strom.write.bind(strom);
      strom.write = (stueck, ...rest) => {
        if (!/^(MEETINGS|TEIL) /.test(String(stueck))) zeilen.push(String(stueck));
        return schreibenAlt(stueck, ...rest);
      };
    }
    return () => zeilen.join('');
  }

  async function laufMeetings(p) {
    const { sales } = p;
    const ausgabe = ausgabeMitschreiben();
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();

    await pruefe('2a', async () => {
      const f = fragen();
      await p.meetings();
      const soll = [...NOTIZEN.map((n) => [n.name, n.art]), [EIGENE.name, '']];
      let liste;
      try { await warteBis('Liste', async () => { liste = (await p.liste()).map((z) => z.slice(0, 2)); return gleich(liste, soll); }); } catch { /* steht unten im Text */ }
      f.ist(`Liste ${JSON.stringify(liste)}`, gleich(liste, soll));
      f.ist('nichts bei Sales angefragt', sales.anfragen.length === 0);
      await warte(300);
      f.ist('kein Blatt im Bild', keiner(await kastenImBild(p, keiner, path.join(BILDER, BILD_LISTE))));
      return f.ergebnis(`Meetings fuehrt ${NOTIZEN.length} Mitschriften mit ihrer Art und die eigene Notiz auf, neueste oben`);
    });

    await pruefe('2b', async () => {
      const f = fragen();
      for (const n of [KURS, ANGEBOT]) {
        const pfad = pfadVon(n);
        const [vorher, zeit] = [lesen(pfad), fs.statSync(platte(pfad)).mtimeMs];
        const notiz = await p.oeffne(n);
        f.ist(`${n.name}: Zeile darueber „${notiz.hinweis}“`, notiz.hinweis === HINWEIS);
        f.ist(`${n.name}: Titel in der Notiz`, notiz.text.startsWith(n.titel));
        if (n === KURS) {
          await warte(300);
          await p.bild(path.join(BILDER, BILD_NOTIZ));
        }
        await klick(p.rb(), `[...${EDITOR(pfad)}.querySelectorAll('p')].find((a) => a.textContent.includes('Es ging um die Planung.'))`, 'Absatz der Notiz');
        const angenommen = await p.tippe(pfad, 'GETIPPT');
        p.rb().insertText('GETIPPT');
        const felder = await js(p.rb(), `[...${TAFEL(pfad)}.querySelectorAll('input, textarea, [contenteditable="true"]')].filter((x) => !x.disabled && !x.readOnly && x.getBoundingClientRect().width > 0).length`);
        await warte(1500); // Rowboat speichert 500 ms nach der letzten Taste
        const danach = await p.notiz(pfad);
        f.ist(`${n.name}: Tippen nicht angenommen`, !angenommen && !danach.schreibbar && danach.text === notiz.text);
        f.ist(`${n.name}: ${felder} Felder zum Schreiben`, felder === 0);
        f.ist(`${n.name}: Datei unveraendert`, lesen(pfad) === vorher && fs.statSync(platte(pfad)).mtimeMs === zeit);
      }
      return f.ergebnis('Klick in der Liste oeffnet die Notiz nur zum Lesen; Tippen aendert weder Text noch Datei im Kern (Gegenprobe mit derselben Eingabe in 6a)');
    });

    await pruefe('3a', async () => {
      const f = fragen();
      await p.oeffne(KURS);
      const ab = sales.anfragen.length;
      const wc = await p.blatt();
      const geholt = sales.anfragen.slice(ab);
      f.ist(`geholt wurde ${geholt.map((a) => `${a.methode} ${a.weg}`)}`, gleich(geholt.map((a) => `${a.methode} ${a.weg}`), [`GET ${adresse(KURS, 'bericht')}`]));
      f.ist('mit Zusatz, Anmeldung und Marke', geholt.every((a) => a.koepfe['user-agent'].endsWith(` ${ZUSATZ}`) && angemeldet(a)));
      f.ist('Bericht im Blatt', (await js(wc, 'document.body.innerText')).includes('Bericht Kurse'));
      f.ist('Notiz solange nicht zu sehen', !(await p.notiz(pfadVon(KURS))).zuSehen);
      const lagen = [];
      const kanten = (r) => [r.x, r.y, r.x + r.width, r.y + r.height];
      const daneben = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
      const messen = async (name) => {
        const soll = async () => {
          const m = await js(p.rb(), "(() => { const k = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, o: r.top, r: r.right, u: r.bottom, w: r.width, h: r.height } : null; }; return { f: k('[data-testid=\"mitschrift-flaeche\"]'), chat: k('[data-chat-sidebar-root]'), dock: k('[data-assistant-dock]') }; })()");
          const o = p.rowboat.rowboatView.getBounds();
          const rechts = m.chat && m.chat.w > 0 ? Math.min(m.f.r, m.chat.l) : m.f.r;
          const unten = m.dock && m.dock.h > 0 ? Math.min(m.f.u, m.dock.o) : m.f.u;
          return [o.x + m.f.l, o.y + m.f.o, o.x + rechts, o.y + unten];
        };
        await warteBis(`${name}: Lage`, async () => daneben(kanten(p.zweite().getBounds()), await soll()) <= 1, 4000);
        const ziel = await soll();
        const kasten = await kastenImBild(p, (b) => b && daneben(kanten(b), ziel) <= 1);
        f.ist(`${name}: im Fensterbild ${kasten ? kanten(kasten) : 'nicht zu sehen'} statt ${ziel}`, kasten && daneben(kanten(kasten), ziel) <= 1);
        lagen.push(`${name} ${ziel.map(Math.round)}`);
      };
      await messen('Anfang');
      const groesse = p.fenster.getSize();
      p.fenster.setSize(1180, 760);
      await messen('Fenster 1180x760');
      p.fenster.setSize(...groesse);
      await messen('wieder gross');
      await kastenImBild(p, (b) => b !== null, path.join(BILDER, BILD_BERICHT));
      f.ist('nur eine Ansicht des Blatts angehaengt', p.angehaengt.length === 1);
      const notiz = await p.zurueck(KURS);
      f.ist('zurueck bei der Notiz mit ihren Knoepfen', gleich(notiz.knoepfe, KNOEPFE) && notiz.zuSehen);
      return f.ergebnis(`Bericht: genau GET ${adresse(KURS, 'bericht')}, auf 1 Bildpunkt in der Flaeche (${lagen.join('; ')})`);
    });

    await pruefe('3b', async () => {
      const f = fragen();
      for (const n of NOTIZEN) {
        const { knoepfe } = await p.oeffne(n);
        f.ist(`${n.name}: ${knoepfe}`, gleich(knoepfe, n.handbuch ? KNOEPFE : KNOEPFE.filter((t) => !t.startsWith('Handbuch'))));
      }
      await p.oeffne(KURS);
      const ab = sales.anfragen.length;
      const wc = await p.blatt('Handbuch');
      const geholt = sales.anfragen.slice(ab).map((a) => `${a.methode} ${a.weg}`);
      f.ist(`geholt wurde ${geholt}`, gleich(geholt, [`GET ${adresse(KURS, 'handbuch')}`]));
      f.ist('Handbuch im Blatt', (await js(wc, 'document.querySelector("h1").textContent')) === 'Handbuch');
      await p.zurueck(KURS);
      const reiterAb = sales.anfragen.length;
      await p.blatt();
      await klick(p.rb(), KNOPF('In Sales öffnen'), 'In Sales öffnen');
      await warteBis('Reiter auf /mitschriften', () => js(p.reiter(), "location.pathname === '/mitschriften' && document.title === 'Mitschriften'"));
      f.ist('„In Sales öffnen“ holt den Reiter ohne Zusatz', sales.anfragen.slice(reiterAb).filter((a) => a.pfad === '/mitschriften').every((a) => !a.koepfe['user-agent'].includes(ZUSATZ)));
      p.zeigeRowboat();
      await p.blattDa('Blatt nach der Rueckkehr');
      await p.zurueck(KURS);
      return f.ergebnis('„Handbuch öffnen“ nur bei handbuch: ja und genau mit seite=handbuch; „In Sales öffnen“ fuehrt zu /mitschriften im Reiter');
    });

    // ---------- Was im Blatt laeuft ----------

    /** Jeder Unterrahmen: sein Name, seine Adresse und was in ihm steht. */
    const rahmenLesen = async (wc) => {
      const aus = [];
      for (const r of wc.mainFrame.framesInSubtree.slice(1)) {
        const text = await Promise.race([r.executeJavaScript("document.getElementById('innen')?.textContent ?? ''").catch(() => 'nicht lesbar'), warte(1500).then(() => 'keine Antwort')]);
        aus.push({ name: r.name, art: r.url.split(/[:,]/)[0] || 'leer', text });
      }
      return aus;
    };
    /** Oeffnet den Bericht mit BOESES und misst, was davon lief. */
    const boesesMessen = async (n, csp) => {
      sales.boese.set(n.kennung, csp);
      await p.oeffne(n);
      const [ab, abFremd] = [sales.anfragen.length, fremd.anfragen.length];
      const fenster = BrowserWindow.getAllWindows().length;
      p.geoeffnet.length = 0;
      const wc = await p.blatt();
      await warte(1200);
      const seite = await js(wc, `(async () => { const schrift = await document.fonts.load('16px Probe').then((l) => l.length === 1 && l[0].status, (e) => e.name);
        return { bild: document.querySelector('img.daten').naturalWidth, fremdesBild: document.querySelector('img.fremd').naturalWidth + document.querySelector('img.eigen').naturalWidth,
          schrift, skript: document.documentElement.dataset.skript ?? 'nein', datenskript: document.documentElement.dataset.datenskript ?? 'nein' }; })()`);
      const messung = {
        ...seite, rahmen: await rahmenLesen(wc), fremd: fremd.anfragen.slice(abFremd), sales: sales.anfragen.slice(ab).map((a) => a.weg),
        fenster: BrowserWindow.getAllWindows().length - fenster, geoeffnet: p.geoeffnet.length, blattSteht: p.zweite() && p.zweite().webContents === wc,
      };
      await p.zurueck(n);
      sales.boese.clear();
      return messung;
    };
    const nichtsHinaus = (f, m, n) => {
      f.ist(`fremder Dienst bekam ${m.fremd}`, m.fremd.length === 0);
      f.ist(`Sales bekam ${m.sales}`, gleich(m.sales, [adresse(n, 'bericht')]));
      f.ist('kein Fenster, nichts im Browser, Blatt steht', m.fenster === 0 && m.geoeffnet === 0 && m.blattSteht);
      f.ist(`fremde Bilder ${m.fremdesBild}`, m.fremdesBild === 0);
    };
    const rahmenText = (m) => m.rahmen.map((r) => `${r.name || 'ohne Namen'} ${r.art} „${r.text}“`).join(', ') || 'keine';

    await pruefe('4a', async () => {
      const f = fragen();
      const m = await boesesMessen(ANGEBOT, CSP_DATEI);
      nichtsHinaus(f, m, ANGEBOT);
      f.ist(`Bild als data: ${m.bild}`, m.bild === 1);
      f.ist(`Skripte: ${m.skript}, data: ${m.datenskript}`, m.skript === 'nein' && m.datenskript === 'nein');
      f.ist(`Rahmen: ${rahmenText(m)}`, !m.rahmen.some((r) => r.text === 'Skript lief') && !m.rahmen.some((r) => r.name === 'daten' && r.text));
      return f.ergebnis(`mit der Richtlinie von Sales: Bild als data: da, Schrift als data: ${m.schrift}, kein Skript, nichts nach fremd; Rahmen: ${rahmenText(m)}`);
    });

    await pruefe('4b', async () => {
      const f = fragen();
      const m = await boesesMessen(ROH, '');
      nichtsHinaus(f, m, ROH);
      f.ist(`Bild ${m.bild} und Schrift ${m.schrift} als data:`, m.bild === 1 && m.schrift === 'loaded');
      f.ist(`Rahmen: ${rahmenText(m)}`, !m.rahmen.some((r) => ['fremd', 'eigen', 'daten'].includes(r.name) && r.text));
      return f.ergebnis(`ohne jede Richtlinie, nur die App: Bild und Schrift als data: da, nichts nach fremd; Skript der Seite ${m.skript}, Skript als data: ${m.datenskript}; Rahmen: ${rahmenText(m)}`);
    });

    await pruefe('4c', async () => {
      const f = fragen();
      await p.oeffne(KURS);
      const wc = await p.blatt();
      const [ab, abFremd] = [sales.anfragen.length, fremd.anfragen.length];
      p.geoeffnet.length = 0;
      const fenster = BrowserWindow.getAllWindows().length;
      for (const link of ['aussen', 'blank']) await klick(wc, `document.querySelector('a.${link}')`, `Link ${link}`);
      await warte(500);
      f.ist('Links nach aussen oeffnen nichts', p.geoeffnet.length === 0 && fremd.anfragen.length === abFremd && BrowserWindow.getAllWindows().length === fenster);
      f.ist('Blatt bleibt stehen', p.zweite() && p.zweite().webContents === wc && sales.anfragen.length === ab);
      const rechte = await rechteFragen(wc);
      f.ist(`alle Rechte abgelehnt (${JSON.stringify(rechte)})`, Object.values(rechte).every((r) => r === 'denied'));
      const geladen = await herunterladen(p, wc, "'/kontakte/liste.csv'");
      f.ist(`Download ${JSON.stringify(geladen)}`, geladen.inhalt === null && geladen.stand !== 'completed');
      await klick(wc, "document.querySelector('a.kontakt')", 'Link zum Kontakt');
      await warteBis('Reiter auf /kontakte/1', () => js(p.reiter(), "location.pathname === '/kontakte/1' && document.title === 'Kontakt Eins'"));
      p.zeigeRowboat();
      f.ist('danach dasselbe Blatt', (await p.blattDa()) === wc);
      await p.zurueck(KURS);
      return f.ergebnis('Links nach aussen oeffnen nichts, ein Kontakt geht in den Sales-Reiter; Rechte und Downloads im Blatt abgelehnt');
    });

    await pruefe('5', async () => {
      const f = fragen();
      await p.oeffne(PLANUNG);
      const satzZu = async (antwort, soll, erneut) => {
        sales.antwort = antwort;
        await klick(p.rb(), KNOPF('Bericht öffnen'), 'Bericht öffnen');
        let satz;
        try { await warteBis(antwort, async () => { satz = await p.satz(); return satz === soll; }, 6000); } catch { /* steht im Text */ }
        f.ist(`${antwort}: „${satz}“`, satz === soll);
        f.ist(`${antwort}: kein Blatt im Bild`, !p.zweite() && keiner(await kastenImBild(p, keiner)));
        f.ist(`${antwort}: „Erneut versuchen“`, (await js(p.rb(), `Boolean(${KNOPF('Erneut versuchen')})`)) === erneut);
      };
      const zurNotiz = async (antwort) => {
        const notiz = await p.zurueck(PLANUNG);
        f.ist(`${antwort}: Schliessen fuehrt zur Notiz`, notiz.zuSehen && notiz.knoepfe.includes('Bericht öffnen') && (await p.satz()) === undefined);
      };
      // 404 auf einer eigenen Seite von Sales: ihr Satz ist im Blatt zu lesen
      sales.antwort = '404';
      const wc = await p.blatt();
      f.ist('404: Satz von Sales im Blatt', (await js(wc, 'document.body.innerText')).includes(KEIN_BERICHT) && (await kastenImBild(p, (b) => b !== null)) !== null);
      f.ist('war 404', p.ereignisse.some((e) => e.art === 'did-navigate /mitschriften/blatt 404'));
      await zurNotiz('404');
      for (const [antwort, satz, erneut] of [
        ['andere-marke', 'Diese Mitschrift gehört zu einer anderen Marke', false],
        ['kein-zugang', 'Kein Zugang zu Sales', false],
        ['anmelden', 'Bitte in Sales anmelden', false],
        ['veraltet', 'Dieses Sales kann Mitschriften hier noch nicht zeigen', true],
        ['502', 'Sales ist nicht erreichbar', true],
      ]) {
        await satzZu(antwort, satz, erneut);
        if (antwort !== '502') await zurNotiz(antwort);
      }
      sales.antwort = 'gut';
      await klick(p.rb(), KNOPF('Erneut versuchen'), 'Erneut versuchen');
      const nachher = await p.blattDa('Bericht nach „Erneut versuchen“');
      f.ist('danach der Bericht', (await js(nachher, 'document.body.innerText')).includes('Bericht Kundentermine'));
      await zurNotiz('502');
      return f.ergebnis('404: der Satz von Sales im Blatt; 403 mit Grund, Anmeldeseite, Sales ohne die Route und 502 ohne Kennzeichen: je der passende Satz in Rowboat, kein Blatt; „‹ Mitschrift“ fuehrt jedes Mal zur Notiz');
    });

    // ---------- Anmerkungen ----------

    /** „Anmerkung schreiben“ bei dieser Notiz; gibt den Pfad der Anmerkung, die danach offen ist. */
    const anmerkung = async (n) => {
      await p.oeffne(n);
      await klick(p.rb(), KNOPF('Anmerkung schreiben'), 'Anmerkung schreiben');
      const pfad = await warteBis('Anmerkung offen', () => js(p.rb(), `[...document.querySelectorAll('[data-file-tab-panel]')].find((t) => t.getBoundingClientRect().width > 0 && t.dataset.fileTabPanel.startsWith('${ANMERKUNGEN}/'))?.dataset.fileTabPanel`));
      await p.notizMit(pfad, 'Anmerkungen:');
      return pfad;
    };
    const eigene = new Map();
    const anmerkungAnlegen = async (f, n) => {
      const vorher = anmerkungen();
      const pfad = await anmerkung(n);
      eigene.set(n, pfad);
      const neu = anmerkungen().filter((a) => !vorher.includes(a));
      f.ist(`${n.name}: neu ${JSON.stringify(neu)}`, neu.length === 1 && pfad === `${ANMERKUNGEN}/${neu[0]}` && neu[0].startsWith(`${n.tag} `) && neu[0].endsWith(` (${n.kennung.slice(0, 8)}).md`));
      f.ist(`${n.name}: Inhalt ${JSON.stringify(lesen(pfad))}`, lesen(pfad) === `---\nmitschrift: ${n.kennung}\n---\n\n# Anmerkungen: ${n.titel}\n\n`);
      const notiz = await p.notiz(pfad);
      f.ist(`${n.name}: beschreibbar, ohne Zeile der Mitschrift`, notiz.schreibbar && notiz.hinweis !== HINWEIS && notiz.knoepfe.length === 0);
      const mitschrift = lesen(pfadVon(n));
      f.ist(`${n.name}: Tippen angenommen`, await p.tippe(pfad, ' Eigener Gedanke.'));
      await warteBis('Anmerkung gespeichert', () => lesen(pfad).includes('Eigener Gedanke.'));
      f.ist(`${n.name}: Kopf bleibt (${JSON.stringify(lesen(pfad))})`, lesen(pfad).startsWith(`---\nmitschrift: ${n.kennung}\n---\n`));
      f.ist(`${n.name}: Mitschrift unberuehrt`, lesen(pfadVon(n)) === mitschrift);
    };

    await pruefe('6a', async () => {
      const f = fragen();
      f.ist('vorher keine', anmerkungen().length === 0);
      await anmerkungAnlegen(f, ANGEBOT);
      const [pfad, stand] = [eigene.get(ANGEBOT), lesen(eigene.get(ANGEBOT))];
      f.ist('zweiter Klick: dieselbe', (await anmerkung(ANGEBOT)) === pfad && anmerkungen().length === 1);
      await p.notizMit(pfad, 'Eigener Gedanke.');
      await warte(1200);
      f.ist(`dabei nichts ueberschrieben (${JSON.stringify(stand)} -> ${JSON.stringify(lesen(pfad))})`, lesen(pfad) === stand);
      return f.ergebnis('Titel mit „...“ und Anfuehrungszeichen: eine Notiz unter Mitschriften/Anmerkungen/ mit mitschrift: im Kopf, beschreibbar und gespeichert, der zweite Klick oeffnet dieselbe');
    });

    await pruefe('6b', async () => {
      const f = fragen();
      await anmerkungAnlegen(f, ROH);
      const stand = lesen(eigene.get(ROH));
      f.ist('zweiter Klick: dieselbe', (await anmerkung(ROH)) === eigene.get(ROH) && anmerkungen().length === 2);
      await p.notizMit(eigene.get(ROH), 'Eigener Gedanke.');
      f.ist('nichts ueberschrieben', lesen(eigene.get(ROH)) === stand);
      await p.meetings();
      await warteBis('Liste', async () => (await p.liste()).length > 0);
      const namen = (await p.liste()).map((z) => z[0]);
      f.ist(`Meetings zaehlt sie nicht mit (${JSON.stringify(namen)})`, gleich(namen, [...NOTIZEN.map((n) => n.name), EIGENE.name]));
      return f.ergebnis('auch mit rohem [[x]] und @rowboat im Titel, mit „...“ am Anfang und Ende; Meetings fuehrt Anmerkungen nicht als Mitschrift');
    });

    // ---------- Wechsel ----------

    await pruefe('7a', async () => {
      const f = fragen();
      await p.oeffne(KURS);
      await p.blatt();
      let ab = sales.anfragen.length;
      await p.oeffnePfad(pfadVon(PLANUNG));
      await p.notizMit(pfadVon(PLANUNG), 'Kurzfassung');
      await p.blattZu('Notizwechsel schliesst das Blatt');
      f.ist('auch nicht im Bild', keiner(await kastenImBild(p, keiner)));
      await p.pfeilZurueck();
      await p.notizMit(pfadVon(KURS), 'Kurzfassung');
      await warte(500);
      f.ist('zurueck bei der Notiz geht das Blatt nicht von selbst auf', !p.zweite() && !p.ansicht.offen() && vomBlatt(sales, ab).length === 0);
      for (const bereich of ['home', 'meetings']) {
        await p.oeffne(KURS);
        await p.blatt();
        ab = sales.anfragen.length;
        await klick(p.rb(), NAV(bereich), `Bereich ${bereich}`);
        await p.blattZu(`Wechsel nach ${bereich} schliesst das Blatt`);
        f.ist(`${bereich}: nicht im Bild, nichts neu geladen`, keiner(await kastenImBild(p, keiner)) && vomBlatt(sales, ab).length === 0);
      }
      // Zum Sales-Reiter und zurueck: dieselbe Seite wartet, sie wird nicht neu geladen
      await p.oeffne(KURS);
      const wc = await p.blatt();
      ab = sales.anfragen.length;
      p.zeigeSales();
      f.ist('Blatt nicht ueber dem Sales-Reiter', !p.fenster.getBrowserViews().some((v) => v.webContents === wc) && keiner(await kastenImBild(p, keiner)));
      p.zeigeRowboat();
      f.ist('danach dieselbe Seite', (await p.blattDa()) === wc && vomBlatt(sales, ab).length === 0);
      await p.zurueck(KURS);
      return f.ergebnis('Notizwechsel und Wechsel des Bereichs schliessen das Blatt, es kommt nicht von selbst wieder; ueber den Sales-Reiter hinweg bleibt es geladen');
    });

    await pruefe('7b', async () => {
      const f = fragen();
      const FREMDE_MARKE = 'Diese Mitschrift gehört zu einer anderen Marke';
      await p.oeffne(KURS);
      const wc = await p.blatt();
      let ab = sales.anfragen.length;
      p.sitzung.wechseln('markeb');
      f.ist('Blatt im selben Moment abgenommen', !p.zweite());
      await warteBis('Satz zur anderen Marke', async () => (await p.satz()) === FREMDE_MARKE);
      const groesse = p.fenster.getSize();
      p.fenster.setSize(1180, 760);
      await warte(300);
      p.fenster.setSize(...groesse);
      p.zeigeSales();
      p.zeigeRowboat();
      await warte(500);
      f.ist(`Satz bleibt („${await p.satz()}“), Blatt bleibt zu`, (await p.satz()) === FREMDE_MARKE && !p.zweite() && !p.ansicht.offen());
      f.ist(`nichts geladen (${vomBlatt(sales, ab).map((a) => a.marke)})`, vomBlatt(sales, ab).length === 0);
      await warteBis('altes Blatt entladen', () => wc.isDestroyed());
      await p.zurueck(KURS);
      // Wer jetzt selbst noch einmal oeffnet, fragt mit der neuen Marke, und Sales sagt ab
      sales.antwort = 'andere-marke';
      await klick(p.rb(), KNOPF('Bericht öffnen'), 'Bericht öffnen');
      await warteBis('Absage von Sales', async () => (await p.satz()) === FREMDE_MARKE);
      f.ist('neue Frage nur mit der neuen Marke', gleich(vomBlatt(sales, ab).map((a) => a.marke), ['markeb']));
      await p.zurueck(KURS);
      // Wechsel, waehrend die Antwort fuer die alte Marke noch aussteht
      sales.antwort = 'halten';
      ab = sales.anfragen.length;
      await klick(p.rb(), KNOPF('Bericht öffnen'), 'Bericht öffnen');
      await warteBis('Anfrage von markeb', () => sales.gehalten.length === 1);
      p.sitzung.wechseln('markea');
      sales.antwort = 'gut';
      sales.freigeben();
      await warteBis('Satz zur anderen Marke', async () => (await p.satz()) === FREMDE_MARKE);
      await warte(700);
      f.ist('spaete Antwort zeigt nichts', !p.zweite() && !p.ansicht.offen() && keiner(await kastenImBild(p, keiner)) && (await p.satz()) === FREMDE_MARKE);
      f.ist('und nichts neu geladen', gleich(vomBlatt(sales, ab).map((a) => a.marke), ['markeb']));
      await p.zurueck(KURS);
      await p.blatt();
      f.ist('danach oeffnet der Knopf wieder, mit markea', vomBlatt(sales, ab).at(-1).marke === 'markea');
      await p.zurueck(KURS);
      return f.ergebnis('Markenwechsel: Blatt sofort weg, Satz zur anderen Marke, keine Anfrage; auch eine Antwort, die danach noch fuer die alte Marke kommt, zeigt nichts');
    });

    // ---------- Aenderungen auf der Platte ----------

    await pruefe('8a', async () => {
      const f = fragen();
      const pfad = pfadVon(PLANUNG);
      await p.oeffne(PLANUNG);
      schreiben(pfad, notizText(PLANUNG, 'Zweite Fassung der Planung.'));
      const zweite = await p.notizMit(pfad, 'Zweite Fassung der Planung.');
      f.ist('alte Fassung weg, weiter nur zum Lesen', !zweite.text.includes('Es ging um die Planung.') && !zweite.schreibbar && zweite.hinweis === HINWEIS);
      // Der Kopf aendert sich mit: jetzt gibt es ein Handbuch
      const mitHandbuch = { ...PLANUNG, handbuch: true };
      schreiben(pfad, notizText(mitHandbuch, 'Dritte Fassung der Planung.'));
      const dritte = await p.notizMit(pfad, 'Dritte Fassung der Planung.');
      f.ist(`Knoepfe nach dem neuen Kopf: ${dritte.knoepfe}`, gleich(dritte.knoepfe, KNOEPFE));
      // waehrend das Blatt offen ist
      const wc = await p.blatt();
      schreiben(pfad, notizText(PLANUNG, 'Vierte Fassung der Planung.'));
      await warte(1500);
      f.ist('Blatt bleibt dabei stehen', p.zweite() && p.zweite().webContents === wc);
      const vierte = await p.zurueck(PLANUNG);
      f.ist(`danach die vierte Fassung (${vierte.text.slice(0, 120)})`, vierte.text.includes('Vierte Fassung der Planung.') && !vierte.knoepfe.includes('Handbuch öffnen'));
      f.ist('Rowboat hat nichts zurueckgeschrieben', lesen(pfad) === notizText(PLANUNG, 'Vierte Fassung der Planung.'));
      return f.ergebnis('neue Fassung auf der Platte steht ohne Zutun in der offenen Notiz, auch ein neuer Kopf und auch hinter dem offenen Blatt');
    });

    await pruefe('8b', async () => {
      const f = fragen();
      const pfad = pfadVon(PLANUNG);
      const alterText = () => js(p.rb(), "document.body.innerText.includes('Fassung der Planung')");
      await p.oeffne(PLANUNG);
      loeschen(pfad);
      await warteBis('Notiz zu', async () => !(await p.notiz(pfad)));
      await warte(1500);
      f.ist('alter Text weg', !(await alterText()));
      f.ist('Datei bleibt weg', !gibtEs(pfad));
      await p.meetings();
      await warteBis('Zeile weg', async () => { const namen = (await p.liste()).map((z) => z[0]); return namen.length > 0 && !namen.includes(PLANUNG.name); });
      await p.pfeilZurueck();
      await warte(1500);
      f.ist('Pfeil zurueck bringt sie nicht wieder', !(await p.notiz(pfad)) && !(await alterText()));
      f.ist('Datei bleibt weg, auch danach', !gibtEs(pfad));
      return f.ergebnis('geloescht, waehrend sie offen ist: Rowboat schliesst sie und nimmt sie aus der Liste, der alte Text ist nirgends zu sehen, die Datei entsteht nicht neu');
    });

    await pruefe('8c', async () => {
      const f = fragen();
      const { pfad, text } = GEWOEHNLICH;
      const zeit = fs.statSync(platte(pfad)).mtimeMs;
      const unberuehrt = (wann) => f.ist(`${wann}: ${JSON.stringify(lesen(pfad))}`, lesen(pfad) === text && fs.statSync(platte(pfad)).mtimeMs === zeit);
      await p.oeffnePfad(pfad);
      const notiz = await p.notizMit(pfad, 'Das ist alles.');
      f.ist('gewoehnliche Notiz: beschreibbar, ohne Zeile der Mitschrift', notiz.schreibbar && notiz.hinweis === null);
      await warte(2000);
      unberuehrt('nach zwei Sekunden');
      await p.oeffnePfad(pfadVon(KURS));
      await p.notizMit(pfadVon(KURS), 'Kurzfassung');
      await warte(1000);
      unberuehrt('nach dem Wechsel zur Mitschrift');
      await p.oeffnePfad(pfad);
      await p.notizMit(pfad, 'Das ist alles.');
      await warte(2000);
      unberuehrt('nach der Rueckkehr');
      return f.ergebnis('eine gewoehnliche Notiz nur oeffnen, zur Mitschrift wechseln und zurueck: die Datei im Kern bleibt Byte fuer Byte gleich');
    });

    await pruefe('8d', async () => {
      const f = fragen();
      // Rowboats Pfeil fuehrt weiter zurueck, bis zu dem Mal davor, als die Mitschrift offen war
      let wieder = null;
      for (let i = 1; i <= 6 && !wieder && (await js(p.rb(), `Boolean(${PFEIL}) && !${PFEIL}.disabled`)); i += 1) {
        await p.pfeilZurueck();
        await warte(600);
        if (await p.notiz(pfadVon(PLANUNG))) wieder = i;
      }
      f.ist(`Pfeil zurueck zeigt die geloeschte Mitschrift nach ${wieder} Schritten wieder`, !wieder);
      // Ein Verweis, der stehen geblieben ist, fuehrt noch einmal zu einer Notiz, die beim Loeschen offen war
      const SATZ = 'Diese Notiz ließ sich nicht öffnen.';
      const faelle = [['Mitschrift', pfadVon(PLANUNG)], ['gewoehnliche Notiz', 'knowledge/Notes/Entwurf.md']];
      const [, gewoehnlich] = faelle[1];
      schreiben(gewoehnlich, '# Entwurf\n\nAlter Text.\n');
      await warte(800);
      await p.oeffnePfad(gewoehnlich);
      await p.notizMit(gewoehnlich, 'Alter Text.');
      loeschen(gewoehnlich);
      await warteBis('Notiz zu', async () => !(await p.notiz(gewoehnlich)));
      for (const [was, pfad] of faelle) {
        f.ist(`${was}: Datei ist weg`, !gibtEs(pfad));
        await p.oeffnePfad(pfad);
        await warte(1500);
        const notiz = await p.notiz(pfad);
        const satz = await js(p.rb(), `[...document.querySelectorAll('[role=status]')].some((s) => s.getBoundingClientRect().width > 0 && s.textContent.trim().startsWith('${SATZ}'))`);
        f.ist(`${was}: Satz ${satz}, Editor ${notiz ? `mit altem Text, schreibbar ${notiz.schreibbar}` : 'keiner'}`, satz && !notiz);
        if (notiz) await p.tippe(pfad, ' GETIPPT');
        await warte(1500);
        f.ist(`${was}: Datei nach dem Tippen ${gibtEs(pfad) ? 'neu entstanden' : 'weg'}`, !gibtEs(pfad));
        await p.meetings();
      }
      return f.ergebnis('Pfeil zurueck und ein alter Verweis zeigen eine geloeschte Notiz nicht mehr, sondern den Satz');
    });

    await pruefe('8e', async () => {
      const f = fragen();
      const pfad = pfadVon(PLANUNG);
      f.ist('Mitschrift ist geloescht', !gibtEs(pfad));
      const kern = () => lesen('kern-ausgabe.log');
      const [kernAb, ausgabeAb] = [kern().length, ausgabe().length];
      await p.oeffnePfad(pfad);
      // Beide muessen den gescheiterten Aufruf festgehalten haben; sonst sagt es nichts, dass kein Titel dasteht
      await warteBis('Fehler im Protokoll des Kerns', () => kern().slice(kernAb).includes('rpc workspace:readFile failed'));
      await warteBis('Fehler in der Ausgabe der App', () => ausgabe().slice(ausgabeAb).includes("handler for 'workspace:readFile'"));
      await warte(500);
      const verraet = (text) => text.split(/\r?\n/).filter((z) => /Mitschriften[\\/]/i.test(z) || NOTIZEN.some((n) => z.includes(n.name) || z.includes(n.titel) || z.includes(n.kennung)));
      // ueber den ganzen Teil, nicht nur dieses Oeffnen
      f.ist(`Kern: ${JSON.stringify(verraet(kern()))}`, verraet(kern()).length === 0);
      f.ist(`App: ${JSON.stringify(verraet(ausgabe()))}`, verraet(ausgabe()).length === 0);
      const zeile = (text, was) => text.split(/\r?\n/).find((z) => z.includes(was));
      return f.ergebnis(`geloeschte Mitschrift geoeffnet: weder der Kern („${zeile(kern().slice(kernAb), 'readFile failed')}“) noch die App („${zeile(ausgabe().slice(ausgabeAb), 'readFile')}“) nennt Titel, Pfad oder Kennung`);
    });

    await pruefe('9', async () => {
      const f = fragen();
      const [mit, ohne] = [await einbettung([MEETINGS_ARG], 'vibemindMeetings'), await einbettung([], 'vibemindMeetings')];
      f.ist(`Einbettung mit Startargument: ${mit}`, mit === true);
      f.ist(`Einbettung ohne: ${ohne}`, ohne !== true);
      f.ist('Direkt-Modus: Schalter an', await js(p.rb(), 'window.featureFlags.vibemindMeetings === true'));
      f.ist(`Protokoll nennt nichts (${p.protokoll.length} Zeilen)`, p.protokoll.length > 0 && !p.protokoll.some((z) => /127\.0\.0\.1|https?:|\/mitschriften|[0-9a-f]{8}-|Planung|Kurs|Angebot/.test(z)));
      const andere = sales.anfragen.filter((a) => a.pfad !== '/mitschriften/blatt');
      f.ist('jede Seite des Blatts mit Zusatz und Anmeldung', vomBlatt(sales).every((a) => a.koepfe['user-agent'].endsWith(` ${ZUSATZ}`) && angemeldet(a, a.marke)));
      f.ist('der Zusatz sonst nirgends', andere.length > 0 && !andere.some((a) => String(a.koepfe['user-agent']).includes(ZUSATZ) && a.pfad !== '/kontakte/liste.csv'));
      return f.ergebnis(`Schalter im Direkt-Modus und im Preload der Einbettung; Zusatz nur beim Blatt (${vomBlatt(sales).length} Anfragen), nie beim Reiter (${andere.length}); Protokoll nennt nur Zustaende`);
    });
  }

  const sales = await mitschriftenAttrappe();
  const p = await meetingsAufbauen(sales, TEIL === 'ohne' ? {} : { ROWBOAT_MEETINGS: 'an' });
  await (TEIL === 'ohne' ? laufOhne(p) : laufMeetings(p));
}
