/**
 * Ende-zu-Ende-Beweis fuer das Kalenderblatt aus Sales in Rowboats Bereich „Kalender“ (kalender-ansicht.js).
 *
 * Was laeuft, wie es gestartet wird und was dabei echt ist, steht in blatt-beweis.js. Starten ueber den Lauf:
 *   node tests-electron/rowboat-direkt-e2e-lauf.js --beweis=kalender --server=… --dist=…
 * Zwei Teile, je mit eigenem frischem Profil:
 *   vergleich  erst ganz ohne Kalender (Schalter aus, der Sales-Reiter wie immer), danach mit Kalender im selben Prozess
 *   kalender   alle anderen Pruefungen; der Kalender ist dort die erste Sales-Seite
 * Jede Pruefung druckt eine Zeile; Exit 0 nur, wenn alle gelingen.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const { KALENDER_ARG, KalenderAnsicht, kalenderAn } = require('../kalender-ansicht');
const { beweis } = require('./blatt-beweis');

const BILD_KALENDER = 'kalender-in-der-flaeche.png';
const BILD_FEHLER = 'fehlertext.png';

beweis({ datei: __filename, name: 'KALENDER', teile: ['vergleich', 'kalender'], pruefungen: 15, bilder: [BILD_KALENDER, BILD_FEHLER], lauf });

async function lauf(k) {
  const {
    TEIL, BASIS, BILDER, DIST, ANMELDUNG, RAND, RECHTE, warte, js, gleich, warteBis, pruefe, fragen, klick, NAV, taste,
    reiterSeite, salesAttrappe, zweiterDienst, kastenImBild, keiner, blattImBild, aufbauen,
    rechteFragen, herunterladen, reiterMessen, reiterVorbereiten, unterschiede, messungOk, einbettung,
  } = k;
  const { BrowserWindow, nativeImage } = k.electron;

  // ---------- Attrappe von Sales ----------

  const KALENDER_JS = `(() => {
    const probe = window.probe = { schrift: null, daten: null, klicks: 0 };
    document.addEventListener('click', () => { probe.klicks += 1; });
    document.fonts.load('16px Probeschrift').then((f) => { probe.schrift = f.length; }, () => { probe.schrift = 0; });
    fetch('/kalender/termine.json').then((r) => r.json()).then((d) => {
      for (const t of d.termine) {
        const a = document.createElement('a');
        a.href = t.kontakt;
        a.className = 'termin';
        a.textContent = t.zeit + ' ' + t.titel;
        document.getElementById('tag-' + t.tag).append(a);
      }
      probe.daten = d.termine.length;
    }, () => { probe.daten = 0; });
  })();`;
  const KALENDER_CSS = `@font-face { font-family: Probeschrift; src: url(/marketing/schrift/probe.woff2) format('woff2'); }
    * { box-sizing: border-box } html, body { margin: 0; height: 100% }
    body { font: 14px Probeschrift, sans-serif; color: #1d2430; border: 3px solid rgb(${RAND}); display: flex; flex-direction: column; overflow: hidden }
    h1 { font-size: 18px; margin: 14px 18px } nav { margin: 0 18px 10px } nav a { color: #3a7bd5; margin-right: 10px } .woche { flex: 1; display: grid; grid-template-columns: repeat(5, 1fr); border-top: 1px solid #dfe3ea }
    .tag { border-right: 1px solid #dfe3ea; padding: 8px } .tag b { display: block; margin-bottom: 8px; color: #5b6474 }
    .termin { display: block; background: #e4f0ff; border-left: 3px solid #3a7bd5; border-radius: 4px; padding: 6px 8px; margin-bottom: 6px; color: inherit; text-decoration: none }`;
  const TERMINE = { termine: [
    { tag: 0, zeit: '09:00', titel: 'Erstgespräch Kontakt Eins', kontakt: '/kontakte/1' },
    { tag: 2, zeit: '14:30', titel: 'Vorführung', kontakt: '/kontakte/1' },
    { tag: 3, zeit: '11:00', titel: 'Rückruf', kontakt: '/kontakte/1' },
  ] };
  // Die Links des Kalenderblatts, gebaut wie dort: encodeURIComponent um die Kennung (hier erfunden)
  const GELISTET = [
    `/termine/${encodeURIComponent('0b7f3c52-6d1e-4a8b-9c40-2f5e8d7a6b19@example.test')}`,
    `/termine/${encodeURIComponent('serie#2026-12-28T09:00:00+01:00@example.test')}`,
    '/freigaben',
  ];
  const NICHT_GELISTET = '/einstellungen';
  const LINKS = [...GELISTET.map((href) => ({ href })), { href: NICHT_GELISTET }, { href: NICHT_GELISTET, ziel: '_blank' }];
  // Schalterstellung -> [Code, Grund] der Ablehnung; andere-marke mit 403 heisst ohne die Kopfzeile „kein Zugang“
  const ABLEHNUNGEN = {
    'andere-marke': [403, 'andere-marke'], 'kein-zugang': [403, 'kein-zugang'],
    'nicht-angemeldet': [401, 'nicht-angemeldet'], 'nicht-pruefbar': [503, 'nicht-pruefbar'],
  };

  /** `modus` schaltet /kalender um, `gehalten` sammelt offene Antworten. */
  async function kalenderAttrappe() {
    const schriften = fs.readdirSync(path.join(DIST, 'assets')).filter((n) => /\.woff2$/.test(n)).sort();
    const schrift = fs.readFileSync(path.join(DIST, 'assets', schriften.find((n) => /^Assistant-Regular/.test(n)) || schriften[0]));
    const s = { modus: 'gut' };
    const seite = (marke, klasse) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Kalender ${marke}</title>`
      + `<link rel="stylesheet" href="/static/kalender/kalender.css"></head><body class="${klasse}"><h1>Woche 1 · ${marke}</h1><nav>${LINKS.map(({ href, ziel }, i) => `<a id="link-${i}" href="${href}"${ziel ? ` target="${ziel}"` : ''}>Link ${i + 1}</a>`).join(' ')}</nav><div class="woche">`
      + `${['Mo', 'Di', 'Mi', 'Do', 'Fr'].map((t, i) => `<div class="tag" id="tag-${i}"><b>${t}</b></div>`).join('')}</div>`
      + '<script src="/static/kalender/kalender.js"></script></body></html>';
    return salesAttrappe(s, ({ url, req, eintrag, marke, html, antworten }) => {
      if (url.pathname === '/kalender') {
        const klasse = url.searchParams.get('rahmen') === 'ohne' ? 'ohne-rahmen' : '';
        const ablehnung = ABLEHNUNGEN[s.modus];
        if (ablehnung) return html(ablehnung[0], '<!doctype html><title>Hinweis</title><p>Hinweis von Sales</p>', { 'X-VibeMind-Hinweis': '1', 'X-VibeMind-Grund': ablehnung[1] });
        if (s.modus === 'umleitung') return html(303, '', { location: '/login' });
        if (s.modus === 'alt') return html(200, seite(marke, 'volle-seite'));
        if (s.modus === 'halten') return s.gehalten.push(() => html(200, seite(marke, klasse)));
        return html(200, seite(marke, klasse));
      }
      if (url.pathname === '/kalender/termine.json') return antworten(200, 'application/json', JSON.stringify(TERMINE));
      if (url.pathname === '/static/kalender/kalender.js') return antworten(200, 'text/javascript', KALENDER_JS);
      if (url.pathname === '/static/kalender/kalender.css') return antworten(200, 'text/css', KALENDER_CSS);
      if (url.pathname === '/marketing/schrift/probe.woff2') return antworten(200, 'font/woff2', schrift);
      if (GELISTET.includes(req.url)) return html(200, reiterSeite(`Seite ${GELISTET.indexOf(req.url) + 1}`, eintrag.nr));
      return false;
    });
  }

  /** Der Kalender an Rowboat, verdrahtet wie in main.js. */
  async function kalenderAufbauen(sales) {
    const p = await aufbauen(sales, { env: { ROWBOAT_KALENDER: 'an' }, flaeche: 'kalender-flaeche' });
    p.rowboatBauen = () => {
      p.ansicht = null;
      p.managerBauen(kalenderAn(p.env, { anmeldung: true }) ? { kalender: {
        ansicht: p.mitschreiben(new KalenderAnsicht({ BrowserView: p.Mitschreiber, logger: p.blattLog })),
        zugang: () => p.externe.zweiteAnsicht('sales'), reiter: async () => p.nachVorn('sales', '/kalender') || p.zeigeSales(),
        link: { finden: (url) => p.externe.reiterFuerKalender(url), oeffnen: (id, pfad) => p.nachVorn(id, pfad, { kalender: true }) },
      } } : {});
    };
    p.kalenderDa = (was = 'Kalender liegt in der Flaeche') => warteBis(was, async () => p.zweite() && p.ansicht.bereit() && (await p.satz()) === null
      && (await js(p.zweite().webContents, 'Boolean(window.probe && window.probe.schrift !== null && window.probe.daten !== null)')) && p.zweite().webContents);
    p.kalenderWeg = (was) => warteBis(was, () => !p.zweite());
    return p;
  }

  // ---------- Lauf „vergleich“ ----------

  const VERGLEICH = path.join(BASIS, 'vergleich.json');

  async function laufVergleich(p) {
    delete p.env.ROWBOAT_KALENDER;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    await pruefe('11a', async () => {
      const f = fragen();
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindKalender');
      const eintrag = await js(p.rb(), `Boolean(${NAV('kalender')}) || [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Kalender')`);
      p.stapel.client.emit('push', 'app:openUrl', { url: 'rowboat://open?type=kalender' });
      await warte(500);
      f.ist('Schalter in Rowboat aus', schalter === false);
      f.ist('kein Eintrag „Kalender“', eintrag === false);
      f.ist('der Link rowboat://open?type=kalender fuehrt nirgends hin', (await p.satz()) === undefined && !p.zweite());
      f.ist('nichts bei Sales angefragt', p.sales.anfragen.length === 0);
      return f.ergebnis(`ohne ROWBOAT_KALENDER: vibemindKalender ${schalter}, Eintrag ${eintrag ? 'da' : 'nicht da'}, Link ohne Wirkung`);
    });
    let ohne;
    await pruefe('9a', async () => {
      const f = fragen();
      await reiterVorbereiten(p);
      ohne = await reiterMessen(p);
      const nochmal = await reiterMessen(p);
      fs.writeFileSync(VERGLEICH, JSON.stringify(ohne));
      f.ist('Messung vollstaendig', messungOk(ohne));
      f.ist(`zweimal dasselbe (anders: ${unterschiede(ohne, nochmal)})`, gleich(ohne, nochmal));
      return f.ergebnis(`Sales-Reiter ganz ohne Kalender gemessen: Cookie ${ohne.cookies.map((c) => c.value)}, ${Object.keys(ohne.koepfe).length} Kopfzeilen, `
        + `Rechte ${[...new Set(Object.values(ohne.rechte))]}, Download ${ohne.download.stand}`);
    });
    await pruefe('9b', async () => {
      const f = fragen();
      p.rowboat.destroy();
      p.env.ROWBOAT_KALENDER = 'an';
      p.rowboatBauen();
      p.zeigeRowboat();
      await p.rowboatBereit();
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      const kalender = await p.kalenderDa();
      f.ist('Kalender liegt da, waehrend es den Reiter gibt', p.session.listenerCount('will-download') === 2);
      await klick(p.rb(), NAV('home'), 'Eintrag Todo');
      await warteBis('Kalender geschlossen', () => kalender.isDestroyed());
      const danach = await reiterMessen(p);
      f.ist(`vor und nach dem Kalender gleich (anders: ${unterschiede(ohne, danach)})`, gleich(ohne, danach));
      return f.ergebnis('derselbe Reiter, danach Kalender geoeffnet und geschlossen: Cookies, localStorage, Kopfzeilen, Rechte, Download, Proxy, Hoerer wie davor');
    });
  }

  // ---------- Lauf „kalender“ ----------

  async function laufKalender(p) {
    const { sales } = p;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    const kopfFalsch = (a, marke) => a.koepfe.authorization !== `Bearer ${ANMELDUNG}` || a.marke !== marke;

    await pruefe('1', async () => {
      const f = fragen();
      f.ist('vorher keine Anfrage an Sales', sales.anfragen.length === 0);
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      await p.kalenderDa();
      const erste = sales.anfragen[0];
      f.ist(`erste Anfrage ist das Kalenderblatt (${erste.weg})`, erste.weg === '/kalender?rahmen=ohne');
      f.ist('sie traegt Anmeldung und Marke', !kopfFalsch(erste, 'markea'));
      f.ist('alle weiteren auch', !sales.anfragen.some((a) => kopfFalsch(a, 'markea')));
      f.ist('nur eine Ansicht des Kalenders angehaengt', p.angehaengt.length === 1);
      return f.ergebnis(`Klick auf „Kalender“: erste Sales-Seite ${erste.weg} mit Anmeldung und Marke, ${sales.anfragen.length} Anfragen (${[...new Set(sales.anfragen.map((a) => a.pfad))].join(', ')})`);
    });

    await pruefe('2', async () => {
      const f = fragen();
      const wc = p.rb();
      const groesse = p.fenster.getSize();
      let grund = null;
      const faelle = [];
      const kanten = (r) => [r.x, r.y, r.x + r.width, r.y + r.height];
      /** Soll aus der Seite (unabhaengig von Rowboats Meldung), Ist aus der Ansicht, dem Fensterbild und der Kalenderseite. */
      const messen = async (name) => {
        await p.kalenderDa(`Kalender bei ${name}`);
        const soll = async () => {
          const m = await js(wc, `(() => { const k = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, o: r.top, r: r.right, u: r.bottom, w: r.width, h: r.height } : null; };
            return { f: k('[data-testid="kalender-flaeche"]'), chat: k('[data-chat-sidebar-root]'), dock: k('[data-assistant-dock]') }; })()`);
          const z = wc.getZoomFactor();
          const rechts = m.chat && m.chat.w > 0 ? Math.min(m.f.r, m.chat.l) : m.f.r;
          const unten = m.dock && m.dock.h > 0 ? Math.min(m.f.u, m.dock.o) : m.f.u;
          const versatz = p.rowboat.rowboatView.getBounds();
          return [versatz.x + m.f.l * z, versatz.y + m.f.o * z, versatz.x + rechts * z, versatz.y + unten * z];
        };
        const daneben = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
        let ist; let ziel; let ruhig = 0;
        const bis = Date.now() + 4000;
        while (Date.now() < bis && ruhig < 6) { // Uebergaenge der Seite abwarten: sechsmal nacheinander unveraendert
          const vorher = [ist, ziel];
          ziel = await soll();
          ist = kanten(p.zweite().getBounds());
          ruhig = gleich(vorher, [ist, ziel]) && daneben(ist, ziel) <= 1 ? ruhig + 1 : 0;
          await warte(50);
        }
        const kasten = await kastenImBild(p, (k) => k && daneben(kanten(k), ziel) <= 1);
        const innen = await js(p.zweite().webContents, '[innerWidth, innerHeight]');
        const b = p.zweite().getBounds();
        f.ist(`${name}: Ansicht ${ist} statt ${ziel.map((x) => x.toFixed(1))}`, daneben(ist, ziel) <= 1);
        f.ist(`${name}: im Fensterbild ${kasten ? kanten(kasten) : 'nicht zu sehen'}`, kasten && daneben(kanten(kasten), ziel) <= 1);
        f.ist(`${name}: Seite ist ${innen} gross`, Math.abs(innen[0] - b.width) <= 1 && Math.abs(innen[1] - b.height) <= 1);
        if (!grund) grund = ist;
        else f.ist(`${name} aendert die Lage`, daneben(ist, grund) > 5);
        faelle.push(`${name} ${b.width}x${b.height}+${b.x}+${b.y}`);
        return ist;
      };
      await messen('Anfang');
      wc.setZoomFactor(1.25);
      await messen('Zoom 1,25');
      wc.setZoomFactor(1);
      p.fenster.setSize(1180, 760);
      await messen('Fenster 1180x760');
      p.fenster.setSize(...groesse);
      await klick(wc, 'document.querySelector(\'button[aria-label="Collapse sidebar"]\')', 'Knopf zum Einklappen');
      await warteBis('Seitenleiste eingeklappt', () => js(wc, 'Boolean(document.querySelector(\'button[aria-label="Expand sidebar"]\'))'));
      await messen('Seitenleiste eingeklappt');
      await klick(wc, 'document.querySelector(\'button[aria-label="Expand sidebar"]\')', 'Knopf zum Ausklappen');
      await klick(wc, 'document.querySelector(\'button[aria-label="Open chat sidebar"]\')', 'Knopf fuer den Chat');
      await warteBis('Chat offen', () => js(wc, '!document.querySelector(\'button[aria-label="Open chat sidebar"]\') && Boolean(document.querySelector(\'button[aria-label="Chat history"]\'))'));
      await messen('Chat offen');
      await taste(wc, 'l', ', ctrlKey: true');
      await warteBis('Chat zu', () => js(wc, 'Boolean(document.querySelector(\'button[aria-label="Open chat sidebar"]\'))'));
      await warteBis('Lage wieder wie am Anfang', () => gleich(kanten(p.zweite().getBounds()), grund), 4000);
      return f.ergebnis(`auf 1 Bildpunkt, in der Ansicht und im Fensterbild: ${faelle.join(', ')}`);
    });

    await pruefe('3', async () => {
      const f = fragen();
      const wc = p.rb();
      const kalender = (await p.kalenderDa()).id;
      const auf = (slot) => `[...document.querySelectorAll('[data-slot="${slot}"][data-state="open"]')].some((e) => e.getBoundingClientRect().width > 0)`;
      /** Ueberdeckung oeffnen, Kalender ab (aber nicht geschlossen), schliessen, derselbe Kalender wieder da. */
      const drueber = async (name, slot, oeffnen) => {
        await oeffnen();
        await warteBis(`${name} offen`, () => js(wc, auf(slot)));
        await p.kalenderWeg(`${name}: Kalender abgenommen`);
        f.ist(`${name}: Kalender noch im Bild`, keiner(await kastenImBild(p, keiner)));
        f.ist(`${name}: Kalender bleibt offen`, p.ansicht.offen() && p.ansicht.bereit());
        await taste(wc, 'Escape');
        await warteBis(`${name} zu`, async () => !(await js(wc, auf(slot))));
        f.ist(`${name}: danach dieselbe Ansicht`, (await p.kalenderDa(`${name}: Kalender wieder da`)).id === kalender);
      };
      await drueber('Befehlsleiste', 'dialog-content', () => klick(wc, 'document.querySelector(\'button[aria-label="Search"]\')', 'Knopf Search'));
      await drueber('Dialog', 'dialog-content', async () => {
        await klick(wc, 'document.querySelector(\'button[aria-label$="account and settings"]\')', 'Kontoknopf');
        await klick(wc, "[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.trim().startsWith('Settings'))", 'Eintrag Settings');
      });
      await klick(wc, 'document.querySelector(\'button[aria-label="Collapse sidebar"]\')', 'Knopf zum Einklappen');
      await drueber('Menue', 'dropdown-menu-content', () => klick(wc, 'document.querySelector(\'button[aria-label$="account and settings"]\')', 'Kontoknopf im Dock'));
      await klick(wc, 'document.querySelector(\'button[aria-label="Expand sidebar"]\')', 'Knopf zum Ausklappen');
      await warteBis('Seitenleiste wieder da', () => js(wc, `Boolean(${NAV('home')})`));
      await warte(400); // Uebergang der Seitenleiste
      // Ein echter Klick trifft die oberste Ansicht: kein Eintrag der Seitenleiste darf unter dem Kalender liegen.
      const b = p.zweite().getBounds();
      const o = p.rowboat.rowboatView.getBounds();
      const mitten = await js(wc, "[...document.querySelectorAll('[data-tour-id^=nav-]')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top + r.height / 2]; })");
      f.ist('Seitenleiste liegt frei', mitten.length > 4 && mitten.every(([l, r]) => l >= 0 && r + o.x <= b.x));
      await klick(wc, NAV('home'), 'Eintrag Todo');
      await p.kalenderWeg('Kalender weg nach Klick auf Todo');
      await warteBis('Kalender geschlossen', () => !p.ansicht.offen());
      await klick(wc, NAV('kalender'), 'Eintrag Kalender');
      await p.kalenderDa('Kalender nach erneutem Klick');
      return f.ergebnis(`Befehlsleiste, Einstellungen und Konto-Menue nehmen ihn ab, danach liegt dieselbe Ansicht wieder da; Seitenleiste (${mitten.length} Eintraege) frei und klickbar`);
    });

    const zweit = await zweiterDienst();
    await pruefe('4', async () => {
      const f = fragen();
      // Dieselben Versuche in beiden Ansichten; im Reiter kommen sie an, sonst bewiese das Ausbleiben im Kalender nichts.
      const versuche = (wc) => js(wc, `(async () => {
        const f = (u, o) => fetch(u, o).then(() => 'da', () => 'abgelehnt');
        const aus = { eigen: await f('/kontakte'), fremd: await f('http://127.0.0.1:${zweit.port}/fremd', { mode: 'no-cors' }) };
        aus.beacon = navigator.sendBeacon('/kontakte', 'x');
        aus.ws = await new Promise((r) => { const w = new WebSocket('ws://127.0.0.1:${zweit.port}/ws'); w.onclose = w.onerror = () => r('zu'); });
        const rahmen = document.createElement('iframe'); rahmen.src = '/kontakte'; document.body.append(rahmen);
        const bild = new Image(); bild.src = 'http://127.0.0.1:${zweit.port}/bild'; document.body.append(bild);
        await new Promise((r) => setTimeout(r, 400)); rahmen.remove(); bild.remove();
        return aus; })()`);
      const wc = await p.kalenderDa();
      const probe = await js(wc, 'window.probe');
      f.ist(`Schrift, Skript und Daten geladen (${JSON.stringify(probe)})`, probe.schrift === 1 && probe.daten === TERMINE.termine.length);
      f.ist('die Seite benutzt die Schrift', await js(wc, "document.fonts.check('16px Probeschrift')"));
      let ab = sales.anfragen.length;
      const kalender = await versuche(wc);
      const amKalender = [sales.anfragen.length - ab, zweit.anfragen.length];
      f.ist(`aus dem Kalender kam etwas an: Sales ${amKalender[0]}, zweiter Dienst ${amKalender[1]}`, amKalender[0] === 0 && amKalender[1] === 0);
      f.ist('fetch im Kalender abgelehnt', kalender.eigen === 'abgelehnt' && kalender.fremd === 'abgelehnt');
      p.zeigeSales();
      await warteBis('Sales-Reiter', () => js(p.reiter(), "document.title === 'Sales' && document.readyState === 'complete'"));
      ab = sales.anfragen.length;
      await versuche(p.reiter());
      const amReiter = [sales.anfragen.slice(ab).filter((a) => a.pfad === '/kontakte').length, [...new Set(zweit.anfragen)].sort()];
      f.ist(`Gegenprobe im Reiter: ${JSON.stringify(amReiter)}`, amReiter[0] === 3 && gleich(amReiter[1], ['/bild', '/fremd', '/ws']));
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach dem Reiter');
      return f.ergebnis('Schrift, Skript und Daten geladen; fetch, sendBeacon und Unterrahmen auf /kontakte sowie fetch, WebSocket und Bild an einen zweiten Port kamen aus dem Kalender nicht an, dieselben aus dem Reiter alle');
    });

    await pruefe('5', async () => {
      const f = fragen();
      const wc = await p.kalenderDa();
      await klick(wc, "document.querySelector('.termin')", 'Kontakt im Kalender');
      await warteBis('Reiter auf /kontakte/1', () => js(p.reiter(), "location.pathname === '/kontakte/1' && document.title === 'Kontakt Eins'"));
      await warteBis('Kalender geschlossen', () => wc.isDestroyed());
      const amFenster = p.fenster.getBrowserViews();
      f.ist('nur der Sales-Reiter am Fenster', amFenster.length === 1 && amFenster[0].webContents === p.reiter());
      f.ist('Kalender zu', !p.ansicht.offen());
      f.ist('nichts ging in den Browser', p.geoeffnet.length === 0);
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach der Rueckkehr');
      await klick(p.rb(), "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'In Sales öffnen')", 'Knopf In Sales oeffnen');
      await warteBis('Reiter auf /kalender', () => js(p.reiter(), "location.pathname === '/kalender'"));
      f.ist('dort die volle Seite', await js(p.reiter(), "location.search === '' && !document.body.classList.contains('ohne-rahmen')"));
      p.zeigeRowboat();
      await p.kalenderDa('Kalender nach „In Sales öffnen“');
      // Gelistete Seiten: der Reiter oeffnet genau diese Adresse, auch mit kodierten Zeichen
      for (const [i, href] of GELISTET.entries()) {
        const da = await p.kalenderDa(`Kalender vor ${href}`);
        const ab = sales.anfragen.length;
        p.spruenge.length = 0;
        await klick(da, `document.getElementById('link-${i}')`, `Link ${href}`);
        await warteBis(`Reiter auf ${href}`, () => js(p.reiter(), `location.href === '${sales.url}${href}' && document.title === 'Seite ${i + 1}'`));
        await warteBis('Kalender geschlossen', () => da.isDestroyed());
        f.ist(`${href}: Chromium meldet ${p.spruenge}`, gleich(p.spruenge, [`${sales.url}${href}`]));
        f.ist(`${href}: genau einmal und mit Anmeldung geholt`, gleich(sales.anfragen.slice(ab).filter((a) => a.weg === href).map((a) => kopfFalsch(a, 'markea')), [false]));
        const jetzt = p.fenster.getBrowserViews();
        f.ist(`${href}: nur der Sales-Reiter am Fenster`, jetzt.length === 1 && jetzt[0].webContents === p.reiter());
        p.zeigeRowboat();
      }
      // Eine Seite, die nicht gelistet ist, im selben und in einem neuen Fenster: der Klick kommt an, und nichts geht auf
      const liegt = await p.kalenderDa('Kalender vor der nicht gelisteten Seite');
      const [vorher, reiterVorher, fensterVorher] = [sales.anfragen.length, p.reiter().getURL(), BrowserWindow.getAllWindows().length];
      for (const [i, { href, ziel }] of LINKS.entries()) {
        if (href !== NICHT_GELISTET) continue;
        const name = `${href}${ziel ? ` in ${ziel}` : ''}`;
        const klicks = await js(liegt, 'window.probe.klicks');
        await klick(liegt, `document.getElementById('link-${i}')`, `Link ${name}`);
        await warteBis(`${name}: Klick angekommen`, async () => (await js(liegt, 'window.probe.klicks')) === klicks + 1);
        await warte(600);
        f.ist(`${name}: Kalender bleibt liegen`, !liegt.isDestroyed() && p.zweite() && p.zweite().webContents === liegt && p.rowboat.getIsVisible());
        f.ist(`${name}: Reiter unberuehrt`, p.reiter().getURL() === reiterVorher && p.fenster.getBrowserViews().length === 2);
        f.ist(`${name}: kein neues Fenster`, BrowserWindow.getAllWindows().length === fensterVorher);
      }
      f.ist('nicht gelistet: nichts angefragt', sales.anfragen.length === vorher);
      f.ist(`nichts ging in den Browser (${p.geoeffnet.length})`, p.geoeffnet.length === 0);
      return f.ergebnis(`Klick auf den Kontakt: Reiter auf /kontakte/1, Kalender zu; zurueck in Rowboat wieder da; „In Sales öffnen“ zeigt /kalender im Reiter; Klicks auf ${GELISTET.join(', ')} oeffnen im Reiter genau diese Seite; ${NICHT_GELISTET} oeffnet nichts, auch nicht als neues Fenster`);
    });

    // Alle Saetze, wie sie in Rowboat stehen sollen
    const SAETZE = [
      ['andere-marke', 'Für diese Marke gibt es keinen Sales-Kalender'],
      ['kein-zugang', 'Kein Zugang zu Sales'],
      ['nicht-angemeldet', 'Bitte in Sales anmelden'],
      ['nicht-pruefbar', 'Sales ist nicht erreichbar'],
      ['umleitung', 'Bitte in Sales anmelden'],
      ['alt', 'Dieses Sales kann den Kalender hier noch nicht zeigen'],
      ['aus', 'Sales ist nicht erreichbar'],
    ];
    const neuOeffnen = () => { p.rowboat.hide(); p.rowboat.show(); };
    await pruefe('6', async () => {
      const f = fragen();
      const belege = [];
      for (const [modus, satz] of SAETZE) {
        sales.modus = modus;
        const [ab, angehaengt, staende, ereignisse] = [sales.anfragen.length, p.angehaengt.length, p.staende.length, p.ereignisse.length];
        if (modus === 'aus') await sales.aus();
        neuOeffnen();
        await warteBis(`${modus}: „${satz}“`, async () => p.staende.length >= staende + 2 && (await p.satz()) === satz);
        await warte(400); // danach darf nichts mehr kommen, und das Fensterbild ist gezeichnet
        const kasten = await kastenImBild(p, keiner, modus === 'alt' ? path.join(BILDER, BILD_FEHLER) : undefined);
        f.ist(`${modus}: Satz bleibt`, (await p.satz()) === satz);
        f.ist(`${modus}: genau ein Zustand nach laedt (${p.staende.slice(staende)})`, p.staende.length === staende + 2 && p.staende[staende] === 'laedt');
        f.ist(`${modus}: keine zweite Ansicht`, p.fenster.getBrowserViews().length === 1 && p.angehaengt.length === angehaengt && kasten === null);
        f.ist(`${modus}: nur das Kalenderblatt angefragt`, sales.anfragen.slice(ab).every((a) => a.pfad === '/kalender' || (modus === 'alt' && /^\/(static\/kalender|kalender|marketing\/schrift)\//.test(a.pfad))));
        if (modus === 'andere-marke') belege.push(...p.ereignisse.slice(ereignisse).map((e) => e.art));
        if (modus === 'aus') await sales.an();
        // dazwischen einmal gut: so ist jeder Satz neu und nicht der von vorhin
        sales.modus = 'gut';
        if (modus === 'aus' || modus === 'alt') await klick(p.rb(), "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Erneut versuchen')", 'Knopf Erneut versuchen');
        else neuOeffnen();
        await p.kalenderDa(`${modus}: danach wieder gut`);
      }
      // Reihenfolge: der Grund steht nur in den Kopfzeilen (onResponseStarted). Kaeme did-navigate mit seinem 403 zuerst,
      // stuende hier „Kein Zugang“.
      const marke = belege.indexOf('andere-marke');
      const navigiert = belege.indexOf('did-navigate /kalender 403');
      f.ist(`onResponseStarted vor did-navigate (${belege})`, marke > 0 && navigiert > marke);
      f.ist('/login nie aus dem Kalender angefragt', !sales.anfragen.some((a) => a.pfad === '/login'));
      // langsam: Satz „wird geladen“, nichts am Schirm, dann der Kalender
      sales.modus = 'halten';
      const angehaengt = p.angehaengt.length;
      neuOeffnen();
      await warteBis('langsam: Anfrage da', () => sales.gehalten.length === 1);
      await warte(600);
      f.ist('langsam: Satz', (await p.satz()) === 'Kalender wird geladen …');
      f.ist('langsam: noch keine zweite Ansicht', !p.zweite() && p.angehaengt.length === angehaengt);
      sales.freigeben();
      await p.kalenderDa('langsam: danach der Kalender');
      sales.modus = 'gut';
      f.ist(`Protokoll ohne Adresse (${p.protokoll.length} Zeilen)`, p.protokoll.length === SAETZE.length && !p.protokoll.some((z) => /127\.0\.0\.1|https?:|\/kalender/.test(z)));
      return f.ergebnis(`richtiger Satz und keine zweite Ansicht bei ${SAETZE.map(([m]) => m).join(', ')} und langsam; Reihenfolge bei 403: ${belege.join(' -> ')}; /login nie angefragt; „Erneut versuchen“ holt ihn zurueck`);
    });

    await pruefe('7', async () => {
      const f = fragen();
      const wechsel = async (von, zu, wann) => {
        sales.modus = 'halten';
        const angehaengt = p.angehaengt.length;
        neuOeffnen();
        await warteBis('Anfrage der alten Marke', () => sales.gehalten.length === 1);
        f.ist(`${von}: noch die alte Marke`, sales.anfragen.at(-1).marke === von);
        sales.modus = 'gut';
        const ab = sales.anfragen.length;
        if (wann === 'vorher') sales.freigeben(); // die alte Seite kommt genau im Moment des Wechsels an
        p.sitzung.wechseln(zu);
        await p.kalenderDa(`Kalender von ${zu}`);
        sales.freigeben(); // oder erst, wenn die neue schon da ist
        await warte(500);
        const danach = sales.anfragen.slice(ab);
        f.ist(`${zu}: Anfragen mit anderer Marke: ${danach.filter((a) => a.marke !== zu).map((a) => `${a.pfad} ${a.marke}`)}`, danach.length > 4 && danach.every((a) => a.marke === zu));
        f.ist(`${zu}: ans Fenster kam ${p.angehaengt.slice(angehaengt).map((a) => a.titel)}`, p.angehaengt.length > angehaengt && p.angehaengt.slice(angehaengt).every((a) => a.titel === `Kalender ${zu}`));
        f.ist(`${zu}: zu sehen`, (await js(p.zweite().webContents, 'document.title')) === `Kalender ${zu}` && (await p.satz()) === null);
        f.ist(`${zu}: auch der Reiter lud neu`, danach.some((a) => a.pfad === '/' && a.marke === zu));
        return danach.length;
      };
      const n = [await wechsel('markea', 'markeb', 'nachher'), await wechsel('markeb', 'markea', 'vorher')];
      // Wechsel, waehrend er schon da liegt
      const alt = await p.kalenderDa();
      p.sitzung.wechseln('markeb');
      f.ist('im selben Moment abgenommen', !p.zweite());
      const neu = await warteBis('Kalender von markeb', async () => { const wc = await p.kalenderDa(); return wc !== alt && wc.getTitle() === 'Kalender markeb' && wc; });
      p.sitzung.wechseln('markea');
      await warteBis('Kalender von markea', async () => { const wc = await p.kalenderDa(); return wc !== neu && wc.getTitle() === 'Kalender markea'; });
      return f.ergebnis(`Wechsel waehrend einer gehaltenen Antwort (sie kam einmal danach, einmal im selben Moment): alle ${n.join(' und ')} Anfragen danach mit der neuen Marke, die alte Seite kam nie ans Fenster`);
    });

    await pruefe('8', async () => {
      const f = fragen();
      let alt = await p.kalenderDa();
      p.rb().reload();
      await p.kalenderWeg('Kalender weg beim Neuladen');
      await warteBis('alte Ansicht geschlossen', () => alt.isDestroyed());
      await p.rowboatBereit();
      await warte(500);
      const vonSelbst = Boolean(p.zweite());
      f.ist('ohne seinen Bereich kein Kalender', vonSelbst === ((await p.satz()) !== undefined));
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      alt = await p.kalenderDa('Kalender nach dem Neuladen');
      p.rowboat.hide();
      f.ist('Reiter verborgen: nichts am Fenster', p.fenster.getBrowserViews().length === 0);
      await warteBis('Ansicht geschlossen', () => alt.isDestroyed());
      p.rowboat.show();
      await p.kalenderDa('Kalender nach dem Reiterwechsel');
      await klick(p.rb(), NAV('home'), 'Eintrag Todo');
      await p.kalenderWeg('Kalender weg bei Todo');
      p.stapel.client.emit('push', 'app:openUrl', { url: 'rowboat://open?type=kalender' });
      await p.kalenderDa('Kalender nach rowboat://open?type=kalender');
      return f.ergebnis(`Neuladen (danach ${vonSelbst ? 'von selbst' : 'per Klick'} wieder da), Reiterwechsel und rowboat://open?type=kalender`);
    });

    await pruefe('9c', async () => {
      const f = fragen();
      const ohne = JSON.parse(fs.readFileSync(VERGLEICH, 'utf8'));
      await reiterVorbereiten(p);
      const vorher = await reiterMessen(p);
      p.zeigeRowboat();
      const kalender = await p.kalenderDa();
      p.zeigeSales();
      await warteBis('Kalender geschlossen', () => kalender.isDestroyed());
      const nachher = await reiterMessen(p);
      f.ist('Messung vollstaendig', messungOk(nachher));
      f.ist(`vor und nach dem Kalender gleich (anders: ${unterschiede(vorher, nachher)})`, gleich(vorher, nachher));
      f.ist(`wie im Lauf ohne Kalender (anders: ${unterschiede(ohne, nachher)})`, gleich(ohne, nachher));
      p.zeigeRowboat();
      return f.ergebnis('nach allem Bisherigen, vor und nach einem weiteren Kalender und gegen den Lauf ohne Kalender: dieselben Cookies, localStorage, Kopfzeilen, Rechte, Downloads');
    });

    await pruefe('10', async () => {
      const f = fragen();
      const wc = await p.kalenderDa();
      const reiter = p.reiter();
      const fenster = BrowserWindow.getAllWindows().length;
      const [rechte, daneben] = [await rechteFragen(wc), await rechteFragen(reiter)];
      f.ist(`Kalender: alle Rechte abgelehnt (${JSON.stringify(rechte)})`, Object.values(rechte).every((r) => r === 'denied'));
      f.ist(`Reiter: alle Rechte da (${JSON.stringify(daneben)})`, Object.values(daneben).every((r) => r === 'granted'));
      const blob = "URL.createObjectURL(new Blob(['name\\nKontakt Eins\\n'], { type: 'text/csv' }))";
      for (const [was, href] of [['blob', blob], ['Datei', "'/kalender/liste.csv'"]]) {
        const imKalender = await herunterladen(p, wc, href);
        const imReiter = await herunterladen(p, reiter, href);
        f.ist(`Kalender: Download ${was} (${JSON.stringify(imKalender)})`, imKalender.eigen && imKalender.stand === 'cancelled' && imKalender.inhalt === null);
        f.ist(`Reiter: Download ${was} (${JSON.stringify(imReiter)})`, imReiter.eigen && imReiter.stand === 'completed' && /Kontakt Eins/.test(imReiter.inhalt || ''));
      }
      p.geoeffnet.length = 0;
      f.ist('Kalender: window.open gibt nichts', await js(wc, "window.open('https://example.test/kalender') === null"));
      await warte(200);
      f.ist('Kalender: auch nicht im Browser', p.geoeffnet.length === 0);
      await js(reiter, "window.open('https://example.test/reiter'), true");
      await warteBis('Reiter: window.open geht seinen Weg', () => gleich(p.geoeffnet, ['https://example.test/reiter']));
      f.ist('kein neues Fenster', BrowserWindow.getAllWindows().length === fenster);
      f.ist('Kalender noch da', p.zweite() && p.zweite().webContents === wc);
      return f.ergebnis(`im offenen Kalender ${RECHTE.length} Rechte, Mitteilungen, Downloads (blob und Datei) und window.open abgelehnt, im Reiter daneben zur selben Zeit alles wie sonst`);
    });

    await pruefe('11b', async () => {
      const f = fragen();
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindKalender');
      const eintrag = await js(p.rb(), `${NAV('kalender')}?.textContent.trim()`);
      f.ist(`Direkt-Modus mit Startargument: Schalter ${schalter}, Eintrag ${eintrag}`, schalter === true && eintrag === 'Kalender');
      const [mit, ohne] = [await einbettung([KALENDER_ARG], 'vibemindKalender'), await einbettung([], 'vibemindKalender')];
      f.ist(`Einbettung mit Startargument: ${mit}`, mit === true);
      f.ist(`Einbettung ohne: ${ohne}`, ohne === false);
      return f.ergebnis('mit Startargument steht „Kalender“ in Rowboat; Preload der Einbettung: mit Startargument an, ohne aus');
    });

    await pruefe('12', async () => {
      const f = fragen();
      await p.kalenderDa();
      const ziel = path.join(BILDER, BILD_KALENDER);
      const breite = p.fenster.getContentBounds().width;
      f.ist('Kalender im Bild', (await kastenImBild(p, (k) => k !== null, ziel)) !== null);
      const fehler = path.join(BILDER, BILD_FEHLER);
      f.ist('Fehlertext ohne Kalender', fs.existsSync(fehler) && blattImBild(nativeImage.createFromPath(fehler), breite) === null);
      return f.ergebnis(`Aufnahmen des ganzen Fensters: ${[ziel, fehler].map((d) => path.basename(d)).join(', ')} in ${BILDER}`);
    });
  }

  const p = await kalenderAufbauen(await kalenderAttrappe());
  await (TEIL === 'vergleich' ? laufVergleich(p) : laufKalender(p));
}
