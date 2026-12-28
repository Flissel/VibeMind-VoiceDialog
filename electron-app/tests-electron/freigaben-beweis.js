/**
 * Ende-zu-Ende-Beweis fuer die Freigaben aus Sales auf Rowboats Seite „Todos“ (freigaben.js): Liste, Blatt, Knoepfe.
 *
 * Was laeuft, wie es gestartet wird und was dabei echt ist, steht in blatt-beweis.js. Starten ueber den Lauf:
 *   node tests-electron/rowboat-direkt-e2e-lauf.js --beweis=freigaben --server=… --dist=…
 * Zwei Teile, je mit eigenem frischem Profil:
 *   ohne       erst ohne ROWBOAT_FREIGABEN, danach mit, im selben Prozess: der Sales-Reiter bleibt, wie er war
 *   freigaben  alle anderen Pruefungen, mit Kalender daneben
 * Die Attrappe von Sales haelt sich an die Schnittstelle: Sie laesst Menue und Leisten nur weg, wenn der Zusatz im
 * User-Agent steht, setzt dann den Kopf X-VibeMind-Seite, und ihre Seiten erlauben keine Skripte. Alle Namen sind erfunden.
 */
'use strict';

const path = require('node:path');

const { openExternal } = require('../external-link');
const { FREIGABEN_ARG, FreigabenListe, freigabeAnsicht, freigabenAn } = require('../freigaben');
const { KalenderAnsicht, kalenderAn } = require('../kalender-ansicht');
const { beweis } = require('./blatt-beweis');

const BILD_LISTE = 'bild-liste.png';
const BILD_BLATT = 'bild-blatt.png';

beweis({ datei: __filename, name: 'FREIGABEN', teile: ['ohne', 'freigaben'], pruefungen: 17, bilder: [BILD_LISTE, BILD_BLATT], lauf });

async function lauf(k) {
  const {
    TEIL, BILDER, ANMELDUNG, RAND, warte, js, gleich, warteBis, pruefe, fragen, klick, NAV,
    reiterSeite, salesAttrappe, kastenImBild, keiner, aufbauen,
    rechteFragen, herunterladen, reiterMessen, reiterVorbereiten, unterschiede, messungOk, einbettung,
  } = k;
  const { BrowserWindow } = k.electron;

  // ---------- Attrappe von Sales ----------

  const ZUSATZ = 'VibeMind-Ohne-Rahmen';
  const AUSSEN = 'https://aussen.example.test/pull/7?ansicht=1#pruefung';
  const UMWEG = 'https://umweg.example.test/';
  const ABSAGE = 'Nicht freigegeben: Der Entwurf wurde inzwischen geändert.';
  const UNKLAR = 'Ergebnis unklar: Bitte vor einem zweiten Versuch in der Liste nachsehen.';
  const vor = (minuten) => new Date(Date.now() - minuten * 60_000).toISOString();
  const karten = () => ({
    markea: [
      { kennung: 'entwurf-1', art: 'WhatsApp', titel: 'Ada Beispiel', seit: vor(5), ort: 'tab=nachrichten&art=whatsapp' },
      { kennung: 'entwurf-2', art: 'E-Mail', titel: 'Ben Muster', seit: vor(130), ort: 'tab=nachrichten&art=email' },
      { kennung: 'pult-3', art: 'Newsletter', titel: 'Winterbrief', seit: vor(200), ort: 'tab=marketing&art=pult', vorschau: true },
      { kennung: 'debugger-4', art: 'Debugger-PR', titel: 'Uhrzeit im Protokoll', seit: null, ort: 'tab=technik', link: AUSSEN },
      { kennung: 'entwurf-5', art: 'E-Mail', titel: 'Dora Entwurf', seit: vor(3000), ort: 'tab=nachrichten&art=email', gescheitert: true },
    ],
    markeb: [
      { kennung: 'entwurf-1', art: 'WhatsApp', titel: 'Cleo Probe', seit: vor(1), ort: 'tab=nachrichten&art=whatsapp' },
    ],
  });
  const CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; media-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
  const CSP_VORSCHAU = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'";
  // Geruest und Bildlauf wie in Sales: Die ganze Seite rollt, nicht ein Kasten darin. Der Rand fuer das Fensterbild liegt
  // fest darueber, die Bildlaufleiste traegt seine Farbe.
  const CSS = `* { box-sizing: border-box } html, body { overflow-x: hidden } body { margin: 0; font: 14px sans-serif; color: #1d2430 } main { overflow-x: clip }
    body::after { content: ''; position: fixed; inset: 0; border: 3px solid rgb(${RAND}); pointer-events: none } ::-webkit-scrollbar { width: 3px; background: rgb(${RAND}) }
    .rahmen { display: flex; align-items: flex-start; min-height: 100vh } main { flex: 1 1 auto; min-width: 0; max-width: 80rem; padding: 14px 18px 60px }
    details { border: 1px solid #dfe3ea; border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; min-height: 90px } details:target { outline: 2px solid #1d6fd1 }
    details[open] { min-height: 420px } summary { font-weight: 600 } textarea { display: block; width: 100%; height: 70px; margin: 10px 0 } iframe { width: 100%; height: 160px; border: 1px solid #dfe3ea }
    form { display: inline } nav a { margin-right: 12px }`;

  /** Karten, die nur die Seite lang machen, wie in Sales: davor 32, dahinter 60. */
  const fuellung = (name, zahl) => Array.from({ length: zahl }, (_, i) => `<details id="${name}-${i}"><summary>Weitere Karte ${i + 1}</summary><p>Text</p></details>`).join('');
  const LADEZEIT_MS = 400; // so lange braucht Sales etwa fuer die Seite

  /** `modus`: 'halten' sammelt die Antworten der Liste in `gehalten`. */
  async function freigabenAttrappe() {
    const s = { modus: 'gut', karten: karten() };
    const seite = (req, inhalt) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Freigaben</title><style>${CSS}</style></head>`
      + `<body${req.headers['user-agent'].endsWith(` ${ZUSATZ}`) ? ' class="ohne-rahmen"' : ''}><div class="rahmen"><main>${inhalt}</main></div></body></html>`;
    const knopf = (aktion, kennung, text) => `<form method="post" action="/aktion/${aktion}"><input type="hidden" name="kennung" value="${kennung}"><button class="${aktion}">${text}</button></form> `;
    const karte = (e, auf) => `<details id="${e.kennung}"${auf === e.kennung ? ' open' : ''}><summary>${e.art} · ${e.titel}</summary>`
      + `<textarea name="text">Guten Tag</textarea>${knopf('freigeben', e.kennung, 'Freigeben')}${knopf('verwerfen', e.kennung, 'Verwerfen')}`
      + `${e.kennung === 'entwurf-2' ? knopf('ablehnen', e.kennung, 'Ablehnen') + knopf('erneut-freigeben', e.kennung, 'Erneut freigeben') : ''}`
      + `${e.link ? `<p><a class="aussen" href="${e.link}" target="_blank" rel="noopener">auf GitHub ansehen</a></p>` : ''}`
      + `${e.vorschau && auf === e.kennung ? '<iframe sandbox title="Vorschau" src="/marketing/entwurf/3/vorschau?fassung=1"></iframe>' : ''}</details>`;
    return salesAttrappe(s, ({ url, req, eintrag, marke, html, antworten }) => {
      const blatt = (code, inhalt) => html(code, seite(req, inhalt), { 'content-security-policy': CSP, ...(req.headers['user-agent'].endsWith(` ${ZUSATZ}`) ? { 'x-vibemind-seite': 'ohne-rahmen' } : {}) });
      const meine = s.karten[marke] || [];
      if (url.pathname === '/freigaben/offen.json') {
        const liste = () => antworten(200, 'application/json', JSON.stringify({
          eintraege: meine.map((e) => ({
            kennung: e.kennung, art: e.art, titel: e.titel, seit: e.seit, gescheitert: e.gescheitert === true, ziel: `/freigaben?${e.ort}&auf=${e.kennung}#${e.kennung}`,
          })),
          gesamt: meine.length, unvollstaendig: false,
        }));
        return s.modus === 'halten' ? s.gehalten.push(liste) : liste();
      }
      if (url.pathname === '/freigaben') {
        setTimeout(() => blatt(200, `<nav><a class="kontakt" href="/kontakte/1">Kontakt</a><a class="umweg" href="/freigaben/umweg">Umweg</a></nav><h1>Freigaben</h1>${fuellung('davor', 32)}${meine.map((e) => karte(e, url.searchParams.get('auf'))).join('')}${fuellung('danach', 60)}<h2 id="eingang">Eingang</h2>${fuellung('eingang', 12)}`), LADEZEIT_MS);
        return true;
      }
      if (url.pathname === '/freigaben/umweg') return html(302, '', { location: UMWEG });
      if (url.pathname === '/marketing/entwurf/3/vorschau') {
        return html(200, `<!doctype html><meta charset="utf-8"><p>Vorschau des Winterbriefs</p><p><a href="${UMWEG}" target="_blank" style="display:block;height:60px">Mehr lesen</a></p>`, { 'content-security-policy': CSP_VORSCHAU });
      }
      if (url.pathname === '/kalender') return html(200, seite(req, '<h1>Kalender</h1>').replace(/<body[^>]*>/, '<body class="ohne-rahmen">'));
      if (!url.pathname.startsWith('/aktion/')) return false;
      if (req.method !== 'POST') return html(405, '');
      let koerper = '';
      req.on('data', (d) => { koerper += d; });
      req.on('end', () => {
        const kennung = new URLSearchParams(koerper).get('kennung');
        eintrag.kennung = kennung;
        const fertig = () => { s.karten[marke] = meine.filter((e) => e.kennung !== kennung); html(303, '', { location: `/freigaben?tab=nachrichten&gemacht=1${url.pathname === '/aktion/verwerfen-bestaetigen' ? '#eingang' : ''}` }); };
        if (url.pathname === '/aktion/verwerfen') blatt(200, `<h1>Wirklich verwerfen?</h1>${knopf('verwerfen-bestaetigen', kennung, 'Ja, verwerfen')}`);
        else if (url.pathname === '/aktion/freigeben' && kennung === 'entwurf-2') blatt(409, `<h1>${ABSAGE}</h1><a class="zurueck" href="/freigaben?tab=nachrichten">Zurück</a>`);
        else if (url.pathname === '/aktion/ablehnen') blatt(504, `<h1>${UNKLAR}</h1><a class="zurueck" href="/freigaben?tab=nachrichten">Zurück</a>`);
        else if (url.pathname === '/aktion/erneut-freigeben') html(502, '<h1>Bad Gateway</h1>'); // die Fehlerseite eines Dienstes vor Sales
        else if (['/aktion/freigeben', '/aktion/verwerfen-bestaetigen'].includes(url.pathname)) fertig();
        else html(404, reiterSeite('Nicht gefunden', eintrag.nr));
      });
      return true;
    });
  }

  // ---------- App im Kleinen ----------

  const ABSCHNITT = "[...document.querySelectorAll('section.ph-no-capture')].find((s) => s.getBoundingClientRect().width > 0)";
  const KNOPF = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${text}' && b.getBoundingClientRect().width > 0)`;
  const ZEILE = (titel) => `${ABSCHNITT}?.querySelector('button[title="${titel}"]')`;

  /** Freigaben und Kalender an Rowboat, verdrahtet wie in main.js. */
  async function freigabenAufbauen(sales, env) {
    const p = await aufbauen(sales, { env, flaeche: 'freigabe-flaeche' });
    p.rowboatBauen = () => {
      p.ansicht = null;
      p.managerBauen({
        ...(kalenderAn(p.env, { anmeldung: true }) ? { kalender: {
          ansicht: new KalenderAnsicht({ BrowserView: p.Mitschreiber, logger: p.blattLog }),
          zugang: () => p.externe.zweiteAnsicht('sales'), reiter: async () => p.nachVorn('sales', '/kalender') || p.zeigeSales(),
          link: { finden: (url) => p.externe.reiterFuerKalender(url), oeffnen: (id, pfad) => p.nachVorn(id, pfad, { kalender: true }) },
        } } : {}),
        ...(freigabenAn(p.env, { anmeldung: true }) ? { freigaben: {
          ansicht: p.mitschreiben(freigabeAnsicht({ BrowserView: p.Mitschreiber, logger: p.blattLog })),
          liste: new FreigabenListe({ lesen: async (pfad) => p.externe.jsonLesen('sales', pfad), logger: p.blattLog }),
          zugang: () => p.externe.zweiteAnsicht('sales'), reiter: async () => p.nachVorn('sales', '/freigaben') || p.zeigeSales(),
          aussen: async (url) => (await openExternal(p.shell, url)).success,
          link: {
            finden: (url) => p.externe.reiterFuerLink(url) || p.externe.reiterFuerKalender(url),
            oeffnen: (id, pfad) => p.nachVorn(id, pfad) || p.nachVorn(id, pfad, { kalender: true }),
          },
        } } : {}),
      });
    };
    /** Der Abschnitt auf „Todos“, wie er zu sehen ist: { kopf, zeilen, satz } oder null. */
    p.liste = () => js(p.rb(), `(() => { const s = ${ABSCHNITT}; return s ? { kopf: s.firstElementChild.textContent.trim(), zeilen: [...s.querySelectorAll('button[title]')].map((b) => b.title), satz: s.querySelector('[role=status]')?.textContent.trim() ?? null } : null; })()`);
    p.listeMit = async (was, ...soll) => {
      let l;
      try {
        return await warteBis(was, async () => { l = await p.liste(); return l && gleich(l.zeilen, soll) && l; });
      } catch (err) { throw new Error(`${err.message}; zu sehen: ${JSON.stringify(l)}`); }
    };
    // Erst wenn die Seite gezeichnet ist: Klicks davor verwirft Chromium, und ein Mensch saehe noch nichts zum Klicken
    p.blattDa = (was = 'Blatt liegt in der Flaeche') => warteBis(was, async () => p.zweite() && p.ansicht.bereit() && (await p.satz()) === null
      && (await js(p.zweite().webContents, "performance.getEntriesByType('paint').length > 0")) && p.zweite().webContents);
    /** Wo das Element liegt: { rollen, oben, unten, hoehe } in Bildpunkten der Seite; `da` = sein Anfang steht ganz oben im Blatt. */
    p.stelle = async (wc, id) => {
      const s = await js(wc, `(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { rollen: Math.round(scrollY), oben: Math.round(r.top), unten: Math.round(r.bottom), hoehe: innerHeight, seite: document.documentElement.scrollHeight }; })()`);
      return { ...s, da: Math.abs(s.oben) <= 2 };
    };
    p.oeffne = async (titel) => { await klick(p.rb(), ZEILE(titel), `Zeile ${titel}`); return p.blattDa(`Blatt zu ${titel}`); };
    p.todos = () => klick(p.rb(), NAV('home'), 'Eintrag Todos');
    /** „‹ Todos“; danach ist das Blatt weg und die Liste wieder zu sehen. */
    p.zurueck = async () => {
      await klick(p.rb(), KNOPF('‹ Todos'), 'Knopf ‹ Todos');
      await warteBis('Blatt zu', () => !p.ansicht.offen() && !p.zweite());
    };
    return p;
  }
  const zeilen = (liste) => liste.map((e) => `${e.art} · ${e.titel}`);
  /** Eine Seite im Hauptrahmen: weder die Liste noch der Vorschau-Rahmen, den jede Seite mitlaedt. */
  const seitenweg = (a) => a.pfad !== '/freigaben/offen.json' && !a.pfad.startsWith('/marketing/');
  const ohneZusatz = (a) => !String(a.koepfe['user-agent'] || '').includes(ZUSATZ);
  const angemeldet = (a, marke = 'markea') => a.koepfe.authorization === `Bearer ${ANMELDUNG}` && a.marke === marke;

  // ---------- Lauf „ohne“ ----------

  async function laufOhne(p) {
    const { sales } = p;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();
    await pruefe('11a', async () => {
      const f = fragen();
      await p.todos();
      await warte(1800); // laenger als der Ladehinweis der Liste braucht
      const schalter = await js(p.rb(), 'window.featureFlags.vibemindFreigaben === true');
      const antwort = await js(p.rb(), "window.ipc.invoke('freigaben:liste', null)");
      const lage = await js(p.rb(), "window.ipc.invoke('freigaben:lage', { kennung: 'entwurf-1', lage: 'sichtbar', flaeche: { x: 300, y: 100, width: 500, height: 400 } })");
      f.ist('Schalter in Rowboat aus', schalter === false);
      f.ist('kein Abschnitt auf „Todos“', (await p.liste()) === null);
      f.ist(`Liste: ${JSON.stringify(antwort)}`, antwort.stand === 'kein-zugang' && antwort.eintraege.length === 0);
      f.ist('kein Blatt', lage.ok === false && !p.zweite());
      f.ist('nichts bei Sales angefragt', sales.anfragen.length === 0);
      return f.ergebnis('ohne ROWBOAT_FREIGABEN: kein Schalter, kein Abschnitt, Liste antwortet kein-zugang, kein Blatt, keine Anfrage an Sales');
    });
    await pruefe('9a', async () => {
      const f = fragen();
      await reiterVorbereiten(p);
      const vorher = await reiterMessen(p);
      f.ist('Messung vollstaendig', messungOk(vorher));
      p.rowboat.destroy();
      p.env.ROWBOAT_FREIGABEN = 'an';
      p.rowboatBauen();
      p.zeigeRowboat();
      await p.rowboatBereit();
      await p.todos();
      const blatt = await p.oeffne('WhatsApp · Ada Beispiel');
      f.ist('Blatt liegt da, waehrend es den Reiter gibt', p.session.listenerCount('will-download') === 2);
      await klick(blatt, "document.querySelector('#entwurf-1 button.freigeben')", 'Freigeben');
      await warteBis('zurueck in den Freigaben', () => js(blatt, "location.search.includes('gemacht=1')"));
      await p.blattDa();
      await p.zurueck();
      await warteBis('Blatt entladen', () => blatt.isDestroyed());
      const nachher = await reiterMessen(p);
      f.ist(`vor und nach dem Blatt gleich (anders: ${unterschiede(vorher, nachher)})`, gleich(vorher, nachher));
      return f.ergebnis(`Sales-Reiter vor und nach Blatt und Freigabe gleich: Cookies, localStorage, ${Object.keys(vorher.koepfe).length} Kopfzeilen samt User-Agent, Rechte, Download, Proxy, Hoerer`);
    });
  }

  // ---------- Lauf „freigaben“ ----------

  async function laufFreigaben(p) {
    const { sales } = p;
    const alle = zeilen(sales.karten.markea);
    const [ada, ben, winter, uhrzeit] = alle;
    p.rowboatBauen();
    p.zeigeRowboat();
    await p.rowboatBereit();

    await pruefe('1', async () => {
      const f = fragen();
      await p.todos();
      const liste = await p.listeMit('Liste auf „Todos“', ...alle);
      f.ist(`Kopf „${liste.kopf}“`, liste.kopf === 'Wartet auf deine Freigabe (5)');
      const text = await js(p.rb(), `${ABSCHNITT}.innerText`);
      f.ist(`Zeiten und „gescheitert“ (${text.replace(/\s+/g, ' ')})`, /seit 5 Min\./.test(text) && /seit 2 Std\./.test(text) && /gescheitert/.test(text));
      f.ist(`nur die Liste geholt (${sales.anfragen.map((a) => a.weg)})`, sales.anfragen.length > 0 && sales.anfragen.every((a) => a.weg === '/freigaben/offen.json' && a.methode === 'GET'));
      f.ist('mit Anmeldung und Marke', sales.anfragen.every((a) => angemeldet(a)));
      f.ist('keine zweite Ansicht', !p.zweite());
      await warte(300);
      f.ist('kein Blatt im Bild', keiner(await kastenImBild(p, keiner, path.join(BILDER, BILD_LISTE))));
      return f.ergebnis(`„${liste.kopf}“ mit ${liste.zeilen.length} Zeilen in der Reihenfolge von Sales`);
    });

    await pruefe('2', async () => {
      const f = fragen();
      const ab = sales.anfragen.length;
      const wc = await p.oeffne(ben);
      const seiten = sales.anfragen.slice(ab).filter((a) => a.pfad === '/freigaben');
      f.ist(`geholt wurde ${seiten.map((a) => a.weg)}`, gleich(seiten.map((a) => a.weg), ['/freigaben?tab=nachrichten&art=email&auf=entwurf-2']));
      const karte = await js(wc, `(() => { const offen = [...document.querySelectorAll('details[open]')].map((d) => d.id); const r = document.getElementById('entwurf-2').getBoundingClientRect();
        return { offen, hash: location.hash, rollen: Math.round(scrollY), oben: Math.round(r.top), menue: !document.body.classList.contains('ohne-rahmen') }; })()`);
      f.ist(`richtige Karte offen und oben (${JSON.stringify(karte)})`, gleich(karte.offen, ['entwurf-2']) && karte.hash === '#entwurf-2' && karte.rollen > 3000 && Math.abs(karte.oben) <= 2 && !karte.menue);
      const lagen = [];
      const kanten = (r) => [r.x, r.y, r.x + r.width, r.y + r.height];
      const daneben = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
      const messen = async (name) => {
        const soll = async () => {
          const m = await js(p.rb(), "(() => { const k = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, o: r.top, r: r.right, u: r.bottom, w: r.width, h: r.height } : null; }; return { f: k('[data-testid=\"freigabe-flaeche\"]'), chat: k('[data-chat-sidebar-root]'), dock: k('[data-assistant-dock]') }; })()");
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
      await kastenImBild(p, (b) => b !== null, path.join(BILDER, BILD_BLATT));
      f.ist('nur eine Ansicht des Blatts angehaengt', p.angehaengt.length === 1);
      return f.ergebnis(`Karte entwurf-2 aufgeklappt, auf 1 Bildpunkt in der Flaeche (${lagen.join('; ')})`);
    });

    await pruefe('2b', async () => {
      const f = fragen();
      await p.zurueck();
      const wc = await p.oeffne(alle[4]);
      await warte(300);
      const karte = await p.stelle(wc, 'entwurf-5');
      f.ist(`Karte weit unten steht oben im Blatt (${JSON.stringify(karte)})`, karte.rollen > 3000 && karte.da);
      // Danach rollt nur noch die Person: auch ganz nach oben, und der Reiterwechsel laesst es dabei
      for (const ziel of [0, 700]) {
        await js(wc, `scrollTo(0, ${ziel}), true`);
        p.zeigeSales();
        await warte(200);
        p.zeigeRowboat();
        await p.blattDa();
        const groesse = p.fenster.getSize();
        p.fenster.setSize(1180, 760);
        await warte(200);
        p.fenster.setSize(...groesse);
        await warte(300);
        const { rollen } = await p.stelle(wc, 'entwurf-5');
        f.ist(`selbst nach ${ziel} gerollt, danach ${rollen}`, rollen === ziel);
      }
      await p.zurueck();
      await p.oeffne(ben);
      return f.ergebnis(`Karte bei ${karte.rollen} von ${karte.seite} Bildpunkten steht oben im Blatt; selbst gerollt bleibt es dabei, auch nach Reiterwechsel und neuer Groesse`);
    });

    await pruefe('3', async () => {
      const f = fragen();
      const wc = await p.blattDa();
      const staende = p.staende.length;
      await klick(wc, "document.querySelector('#entwurf-2 button.freigeben')", 'Freigeben (wird abgelehnt)');
      await warteBis('Absage', () => js(wc, `document.body.innerText.includes('${ABSAGE}')`));
      await p.blattDa('Absage liegt in der Flaeche');
      await warte(700);
      f.ist('Absage bleibt stehen', !wc.isDestroyed() && p.zweite() && p.zweite().webContents === wc && (await js(wc, 'document.body.innerText')).includes(ABSAGE) && (await p.satz()) === null);
      f.ist('auch im Fensterbild', (await kastenImBild(p, (b) => b !== null)) !== null);
      f.ist(`gemeldet: ${p.staende.slice(staende)}`, gleich(p.staende.slice(staende), ['laedt', 'da']));
      f.ist('Absage war 409', p.ereignisse.some((e) => e.art === 'did-navigate /aktion/freigeben 409'));
      await klick(wc, "document.querySelector('.zurueck')", 'Link Zurück');
      await warteBis('wieder die Freigaben', () => js(wc, "location.pathname === '/freigaben' && document.readyState === 'complete'"));
      await p.blattDa();
      await p.zurueck();
      await p.listeMit('Liste unveraendert', ...alle);
      return f.ergebnis('POST mit 409: der Text von Sales bleibt im Blatt lesbar, der Weg zurueck geht, die Zeile bleibt in der Liste');
    });

    await pruefe('3b', async () => {
      const f = fragen();
      const wc = await p.oeffne(ben);
      let ab = p.staende.length;
      await klick(wc, "document.querySelector('#entwurf-2 button.ablehnen')", 'Ablehnen (Ergebnis unklar)');
      await warteBis('Seite zum unklaren Ergebnis', () => js(wc, `document.body.innerText.includes('${UNKLAR}')`));
      await p.blattDa('504 mit eigener Seite liegt in der Flaeche');
      await warte(700);
      f.ist('bleibt stehen', !wc.isDestroyed() && p.zweite() && p.zweite().webContents === wc && (await p.satz()) === null);
      f.ist('auch im Fensterbild', (await kastenImBild(p, (b) => b !== null)) !== null);
      f.ist(`gemeldet: ${p.staende.slice(ab)}`, gleich(p.staende.slice(ab), ['laedt', 'da']));
      f.ist('war 504', p.ereignisse.some((e) => e.art === 'did-navigate /aktion/ablehnen 504'));
      await klick(wc, "document.querySelector('.zurueck')", 'Link Zurück');
      await warteBis('wieder die Freigaben', () => js(wc, "location.pathname === '/freigaben' && document.readyState === 'complete'"));
      await p.blattDa();
      ab = p.staende.length;
      await js(wc, "(() => { const k = document.getElementById('entwurf-2'); k.open = true; k.scrollIntoView(); return true; })()");
      await klick(wc, "document.querySelector('#entwurf-2 button.erneut-freigeben')", 'Erneut freigeben (Dienst davor faellt aus)');
      await warteBis('Satz im Bereich', async () => (await p.satz() || '').startsWith('Sales ist nicht erreichbar'));
      f.ist(`gemeldet: ${p.staende.slice(ab)}`, gleich(p.staende.slice(ab), ['nicht-erreichbar']));
      f.ist('fremde Fehlerseite nicht zu sehen', !p.zweite() && keiner(await kastenImBild(p, keiner)));
      // „Erneut versuchen“ liest die Karte neu und schickt die Entscheidung nie noch einmal ab
      const anfragen = sales.anfragen.length;
      await klick(p.rb(), KNOPF('Erneut versuchen'), 'Erneut versuchen');
      await p.blattDa('Blatt nach „Erneut versuchen“');
      await warte(500);
      const danach = sales.anfragen.slice(anfragen).filter(seitenweg).map((a) => `${a.methode} ${a.weg}`);
      f.ist(`danach nur gelesen: ${danach}`, gleich(danach, ['GET /freigaben?tab=nachrichten&art=email&auf=entwurf-2']));
      f.ist('die Entscheidung ging genau einmal hinaus', sales.anfragen.filter((a) => a.pfad === '/aktion/erneut-freigeben').length === 1);
      await p.zurueck();
      await p.listeMit('Liste unveraendert', ...alle);
      return f.ergebnis('504 mit X-VibeMind-Seite: der Text bleibt lesbar; 502 ohne den Kopf: Blatt zu, „Sales ist nicht erreichbar“; „Erneut versuchen“ liest nur (GET), die Entscheidung ging einmal hinaus');
    });

    await pruefe('4', async () => {
      const f = fragen();
      let wc = await p.oeffne(ada);
      const ab = sales.anfragen.length;
      await klick(wc, "document.querySelector('#entwurf-1 button.freigeben')", 'Freigeben');
      await warteBis('nach der 303', () => js(wc, "location.search.includes('gemacht=1') && document.readyState === 'complete'"));
      await p.blattDa('Blatt nach der 303');
      const wege = sales.anfragen.slice(ab).filter(seitenweg).map((a) => `${a.methode} ${a.pfad}`);
      f.ist(`Wege: ${wege}`, gleich(wege, ['POST /aktion/freigeben', 'GET /freigaben']) && sales.anfragen[ab].kennung === 'entwurf-1');
      await p.zurueck();
      await p.listeMit('Zeile verschwunden', ...alle.slice(1));
      f.ist('Zaehler stimmt', (await p.liste()).kopf === 'Wartet auf deine Freigabe (4)');
      // Verwerfen: erst eine Rueckfrage mit 200 unter /aktion/verwerfen, dann ihr Knopf
      wc = await p.oeffne(alle[4]);
      await klick(wc, "document.querySelector('#entwurf-5 button.verwerfen')", 'Verwerfen');
      await warteBis('Rueckfrage', () => js(wc, "document.body.innerText.includes('Wirklich verwerfen?')"));
      await p.blattDa('Rueckfrage liegt in der Flaeche');
      await klick(wc, "document.querySelector('button.verwerfen-bestaetigen')", 'Ja, verwerfen');
      await warteBis('nach der zweiten 303', () => js(wc, "location.search.includes('gemacht=1')"));
      await p.blattDa();
      await warte(300);
      const eingang = await p.stelle(wc, 'eingang');
      f.ist(`nach der 303 an ihrem Anker (${JSON.stringify(eingang)})`, eingang.rollen > 3000 && eingang.da);
      await p.zurueck();
      await p.listeMit('auch diese Zeile weg', ben, winter, uhrzeit);
      return f.ergebnis('Freigeben (POST, 303) und Verwerfen (Rueckfrage mit 200, POST, 303): nach „‹ Todos“ fehlt die Zeile');
    });

    await pruefe('5', async () => {
      const f = fragen();
      const wc = await p.oeffne(ben);
      await klick(wc, "document.querySelector('#entwurf-2 textarea')", 'Textfeld');
      await warteBis('Textfeld hat den Fokus', () => js(wc, "document.activeElement === document.querySelector('#entwurf-2 textarea')"));
      // getippt wie in kalender-beweis.js die Tasten: ueber die Seite, denn das Fenster der Probe bekommt keinen Fokus
      await js(wc, "document.execCommand('insertText', false, ' und ein halber Satz'), true");
      const stand = () => js(wc, "({ text: document.querySelector('#entwurf-2 textarea').value, rollen: Math.round(scrollY) })");
      await js(wc, "scrollBy(0, 60), true");
      await warte(200);
      const vorher = await stand();
      f.ist(`getippt: „${vorher.text}“`, vorher.text.includes(' und ein halber Satz') && vorher.rollen > 0);
      const [ab, staende] = [sales.anfragen.length, p.staende.length];
      for (let i = 0; i < 2; i += 1) {
        p.zeigeSales();
        await warteBis('Sales-Reiter', () => js(p.reiter(), "document.title === 'Sales' && document.readyState === 'complete'"));
        const amFenster = p.fenster.getBrowserViews();
        f.ist('nur der Sales-Reiter am Fenster', amFenster.length === 1 && amFenster[0].webContents === p.reiter());
        f.ist('Blatt nicht im Bild', keiner(await kastenImBild(p, keiner)));
        p.zeigeRowboat();
        const danach = await p.blattDa('Blatt nach der Rueckkehr');
        f.ist('dieselbe Ansicht', danach === wc);
        f.ist('wieder im Bild', (await kastenImBild(p, (b) => b !== null)) !== null);
      }
      f.ist(`Text und Stelle danach: ${JSON.stringify(await stand())}`, gleich(await stand(), vorher));
      f.ist('nichts neu geladen', !sales.anfragen.slice(ab).some((a) => a.pfad === '/freigaben') && p.staende.length === staende);
      await p.zurueck();
      return f.ergebnis('zweimal zum Sales-Reiter und zurueck: dieselbe Seite, getippter Text und Rollstand da, nichts neu geladen');
    });

    await pruefe('6', async () => {
      const f = fragen();
      const wc = await p.oeffne(uhrzeit);
      const fenster = BrowserWindow.getAllWindows().length;
      p.geoeffnet.length = 0;
      await klick(wc, "document.querySelector('#debugger-4 a.aussen')", 'Link nach aussen');
      await warteBis('Oeffner gerufen', () => p.geoeffnet.length > 0);
      await warte(600);
      f.ist(`Oeffner bekam ${p.geoeffnet}`, gleich(p.geoeffnet, [AUSSEN]));
      f.ist('Blatt bleibt stehen', p.zweite() && p.zweite().webContents === wc && (await js(wc, "location.hash === '#debugger-4'")));
      f.ist('kein neues Fenster', BrowserWindow.getAllWindows().length === fenster);
      // Umleitung nach aussen: kein Klick dorthin
      const nachOben = (blatt) => js(blatt, "scrollTo(0, 0), true");
      await nachOben(wc);
      await klick(wc, "document.querySelector('a.umweg')", 'Link mit Umleitung');
      await warteBis('Blatt zu nach der Umleitung', () => !p.zweite() && !p.ansicht.offen());
      await warte(400);
      f.ist('Umleitung nicht geoeffnet', p.geoeffnet.length === 1);
      await p.zurueck();
      // ein Link zu Sales geht in den Reiter, das Blatt wartet
      const blatt = await p.oeffne(uhrzeit);
      await nachOben(blatt);
      await klick(blatt, "document.querySelector('a.kontakt')", 'Link zum Kontakt');
      await warteBis('Reiter auf /kontakte/1', () => js(p.reiter(), "location.pathname === '/kontakte/1' && document.title === 'Kontakt Eins'"));
      f.ist('Kontakt nicht im Browser', p.geoeffnet.length === 1);
      p.zeigeRowboat();
      f.ist('danach dasselbe Blatt', (await p.blattDa()) === blatt);
      await p.zurueck();
      return f.ergebnis('Link nach aussen: genau einmal beim Oeffner, Blatt bleibt; Umleitung nach aussen nie; Kontakt geht in den Sales-Reiter');
    });

    await pruefe('7', async () => {
      const f = fragen();
      await p.oeffne(ben);
      await p.todos();
      await warteBis('Blatt zu', () => !p.zweite() && !p.ansicht.offen());
      await p.listeMit('Liste nach dem Klick auf „Todos“', ben, winter, uhrzeit);
      f.ist('Flaeche des Blatts ist weg', (await p.satz()) === undefined);
      return f.ergebnis('„Todos“ in der Leiste fuehrt vom Blatt zur Liste');
    });

    await pruefe('8', async () => {
      const f = fragen();
      const ab = sales.anfragen.length;
      const wc = await p.oeffne(winter);
      const rahmen = await warteBis('Vorschau geladen', () => wc.mainFrame.frames.find((r) => r.url.includes('/vorschau')));
      const vorschau = await warteBis('Vorschau angefragt', () => sales.anfragen.slice(ab).find((a) => a.pfad === '/marketing/entwurf/3/vorschau'));
      f.ist('Vorschau kam mit Anmeldung und Marke an', angemeldet(vorschau) && Boolean(rahmen));
      p.geoeffnet.length = 0;
      const ort = await js(wc, "(() => { const f = document.querySelector('iframe'); f.scrollIntoView(); const r = f.getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + 80) }; })()");
      await warte(200);
      for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...ort, button: 'left', clickCount: 1 });
      await warte(500);
      await warteBis('Klick kam in der Vorschau an', () => js(wc, "document.activeElement === document.querySelector('iframe')"));
      f.ist(`Link in der Vorschau oeffnet nichts (${p.geoeffnet})`, p.geoeffnet.length === 0 && p.zweite().webContents === wc);
      // Rechte und Downloads, waehrend der Reiter daneben besteht
      const [imBlatt, imReiter] = [await rechteFragen(wc), await rechteFragen(p.reiter())];
      f.ist(`Blatt: alle Rechte abgelehnt (${JSON.stringify(imBlatt)})`, Object.values(imBlatt).every((r) => r === 'denied'));
      f.ist(`Reiter: alle Rechte da (${JSON.stringify(imReiter)})`, Object.values(imReiter).every((r) => r === 'granted'));
      const [ladenBlatt, ladenReiter] = [await herunterladen(p, wc, "'/freigaben/liste.csv'"), await herunterladen(p, p.reiter(), "'/kontakte/liste.csv'")];
      f.ist(`Blatt: Download ${JSON.stringify(ladenBlatt)}`, ladenBlatt.inhalt === null && ladenBlatt.stand !== 'completed');
      f.ist(`Reiter: Download ${JSON.stringify(ladenReiter)}`, ladenReiter.stand === 'completed');
      return f.ergebnis('Vorschau-Rahmen geladen, sein Link oeffnet nichts; Rechte und Downloads im Blatt abgelehnt, im Reiter daneben wie sonst');
    });

    await pruefe('9b', async () => {
      const f = fragen();
      if (p.ansicht.offen()) await p.zurueck();
      const ab = sales.anfragen.length;
      await klick(p.rb(), NAV('kalender'), 'Eintrag Kalender');
      const kalender = await warteBis('Kalender liegt da', () => p.zweite() && new URL(p.zweite().webContents.getURL()).pathname === '/kalender' && p.zweite().webContents);
      f.ist('Kalender ohne Zusatz im eigenen User-Agent', !kalender.getUserAgent().includes(ZUSATZ));
      p.zeigeSales();
      p.externe.home('sales');
      await warteBis('Startseite im Reiter', () => sales.anfragen.slice(ab).some((a) => a.pfad === '/' && /Chrome/.test(a.koepfe['user-agent'])));
      p.zeigeRowboat();
      await warteBis('Kalender wieder da', () => p.zweite());
      await p.todos();
      await p.listeMit('Liste nach dem Kalender', ben, winter, uhrzeit);
      return f.ergebnis('Kalender und Sales-Reiter nach dem Blatt benutzt');
    });

    await pruefe('10', async () => {
      const f = fragen();
      const vomBlatt = sales.anfragen.filter((a) => a.pfad === '/freigaben' || a.pfad === '/freigaben/umweg' || a.pfad.startsWith('/aktion/') || a.pfad.startsWith('/marketing/'));
      const andere = sales.anfragen.filter((a) => !vomBlatt.includes(a) && a.pfad !== '/freigaben/liste.csv');
      const faelle = {
        'erstes Laden': vomBlatt.filter((a) => a.pfad === '/freigaben' && a.weg.includes('auf=')),
        'Formular (POST)': vomBlatt.filter((a) => a.methode === 'POST'),
        'nach der 303': vomBlatt.filter((a) => a.weg.includes('gemacht=1')),
        'Vorschau-Rahmen': vomBlatt.filter((a) => a.pfad.startsWith('/marketing/')),
      };
      for (const [was, a] of Object.entries(faelle)) f.ist(`${was}: ${a.filter(ohneZusatz).length} von ${a.length} ohne Zusatz`, a.length > 0 && !a.some(ohneZusatz));
      f.ist('jede Seite des Blatts traegt ihn', !vomBlatt.some(ohneZusatz));
      f.ist('jede traegt Anmeldung und Marke', vomBlatt.every((a) => angemeldet(a)));
      for (const pfad of ['/', '/kontakte/1', '/kalender', '/freigaben/offen.json']) {
        const a = andere.filter((x) => x.pfad === pfad);
        f.ist(`${pfad}: ${a.filter((x) => !ohneZusatz(x)).length} von ${a.length} mit Zusatz`, a.length > 0 && a.every(ohneZusatz));
      }
      f.ist('sonst nirgends', andere.every(ohneZusatz));
      return f.ergebnis(`Zusatz im User-Agent bei ${Object.entries(faelle).map(([was, a]) => `${was} ${a.length}x`).join(', ')}; nie bei Reiter, Kalender und Liste (${andere.length} Anfragen)`);
    });

    await pruefe('12', async () => {
      const f = fragen();
      // Die Liste ist offen, und die Antwort fuer die neue Marke laesst auf sich warten
      await p.listeMit('Liste von markea', ben, winter, uhrzeit);
      sales.modus = 'halten';
      p.sitzung.wechseln('markeb');
      await warteBis('alte Namen weg', async () => { const l = await p.liste(); return !l || l.zeilen.length === 0; }, 1000);
      await warteBis('neue Marke gefragt', () => sales.gehalten.length > 0);
      const text = await js(p.rb(), 'document.body.innerText');
      f.ist('kein alter Name mehr auf der Seite', ![ben, winter, uhrzeit].some((z) => text.includes(z)));
      f.ist('Antwort steht noch aus', sales.gehalten.length > 0);
      sales.modus = 'gut';
      sales.freigeben();
      await p.listeMit('Liste von markeb', 'WhatsApp · Cleo Probe');
      // Wechsel bei offenem Blatt: es geht sofort zu und kommt fuer die alte Kennung nicht wieder, obwohl es sie auch dort gibt
      const wc = await p.oeffne('WhatsApp · Cleo Probe');
      const ab = sales.anfragen.length;
      sales.karten.markea = karten().markea;
      p.sitzung.wechseln('markea');
      f.ist('Blatt im selben Moment abgenommen', !p.zweite());
      const fremd = async () => (await p.satz() || '').startsWith('Diese Freigabe gehört zu einer anderen Marke.');
      await warteBis('Satz im Bereich', fremd);
      f.ist('ohne „Erneut versuchen“', !(await js(p.rb(), `Boolean(${KNOPF('Erneut versuchen')})`)));
      // neue Lagemeldungen und ein Reiterwechsel aendern den Satz nicht
      const groesse = p.fenster.getSize();
      p.fenster.setSize(1180, 760);
      await warte(300);
      p.fenster.setSize(...groesse);
      p.zeigeSales();
      p.zeigeRowboat();
      await warte(500);
      f.ist(`Satz bleibt („${await p.satz()}“)`, await fremd());
      f.ist('Blatt bleibt zu', !p.zweite() && !p.ansicht.offen() && !sales.anfragen.slice(ab).some((a) => a.pfad === '/freigaben'));
      await warteBis('altes Blatt entladen', () => wc.isDestroyed());
      await p.zurueck();
      await p.listeMit('Liste von markea', ...alle);
      f.ist('Liste nur mit der neuen Marke geholt', sales.anfragen.slice(ab).filter((a) => a.pfad.startsWith('/freigaben')).every((a) => a.marke === 'markea'));
      return f.ergebnis('alte Namen weg, waehrend die Antwort der neuen Marke noch aussteht, danach deren Liste; ein offenes Blatt schliesst sofort, nennt die andere Marke und kommt nicht wieder');
    });

    await pruefe('12b', async () => {
      const f = fragen();
      p.sitzung.wechseln('');
      await warteBis('Abschnitt weg', async () => { const l = await p.liste(); return !l || l.zeilen.length === 0; }, 1000);
      await warte(500);
      f.ist('ohne Marke keine Liste', !((await p.liste()) || { zeilen: [] }).zeilen.length);
      const ab = Date.now();
      p.sitzung.wechseln('markea');
      await p.listeMit('Liste wieder da', ...alle);
      const dauer = Date.now() - ab;
      f.ist(`nach ${dauer} ms`, dauer < 5000);
      return f.ergebnis('fehlt die Marke kurz und kommt dieselbe zurueck, steht die Liste sofort wieder da');
    });

    await pruefe('11b', async () => {
      const f = fragen();
      const [mit, ohne] = [await einbettung([FREIGABEN_ARG], 'vibemindFreigaben'), await einbettung([], 'vibemindFreigaben')];
      f.ist(`Einbettung mit Startargument: ${mit}`, mit === true);
      f.ist(`Einbettung ohne: ${ohne}`, ohne !== true);
      f.ist('Direkt-Modus: Schalter an', await js(p.rb(), 'window.featureFlags.vibemindFreigaben === true'));
      f.ist(`Protokoll ohne Adresse und Namen (${p.protokoll.length} Zeilen)`, !p.protokoll.some((z) => /127\.0\.0\.1|https?:|\/freigaben|Beispiel|Muster|entwurf/.test(z)));
      return f.ergebnis('mit Startargument an, ohne aus, im Direkt-Modus und im Preload der Einbettung; Protokoll nennt nichts');
    });
  }

  const sales = await freigabenAttrappe();
  const p = await freigabenAufbauen(sales, TEIL === 'ohne' ? {} : { ROWBOAT_FREIGABEN: 'an', ROWBOAT_KALENDER: 'an' });
  await (TEIL === 'ohne' ? laufOhne(p) : laufFreigaben(p));
}
