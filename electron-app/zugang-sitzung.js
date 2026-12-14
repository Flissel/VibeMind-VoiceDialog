/**
 * The sign-in of the app: who is signed in, to which organisation, and which spaces that gives.
 *
 * No Electron in here. The parts it needs are handed in: the client of the access service
 * (zugang-client.js), the store (zugang-speicher.js), the start of the machine (rechnerstart.js),
 * a clock in seconds and a timer.
 *
 * Stages (`stufe`):
 *   offen             nobody is signed in: the sign-in window asks for mail and password
 *   wahl              signed in, member of several organisations, none chosen yet
 *   angemeldet        signed in, organisation chosen, at least one space
 *   gesperrt          the access service says: blocked
 *   kein-bereich      signed in, but no space is granted
 *   nicht-erreichbar  the access service does not answer and there is nothing valid to go on with
 *
 * Rules that are easy to get wrong:
 * - No network is not a refusal. While signed in, a missing answer changes nothing; the next try
 *   follows after ERNEUT_NACH seconds. Only a clear answer (refused, no member, blocked) ends it.
 * - The renewal value changes with every use, and using an old one twice can end the whole session.
 *   So renewals never overlap, the new value is stored before anything else happens with it, and a
 *   value another running app has stored in the meantime is taken over instead of renewing again.
 * - The sign-in is bound to the start of the machine: stored with another start it is signed out
 *   and thrown away.
 */
const ERNEUERN_VORHER = 300;
const AUSKUNFT_ALLE = 60;
const ERNEUT_NACH = 30;

const TEXT = Object.freeze({
  neustart: 'Der Rechner wurde neu gestartet. Bitte neu anmelden.',
  abgelaufen: 'Die Anmeldung ist abgelaufen. Bitte neu anmelden.',
  keineOrganisation: 'Dieses Konto gehört zu keiner Organisation.',
  keinBereich: 'Für dieses Konto ist kein Bereich freigegeben.',
  gesperrt: 'Dieser Zugang ist gesperrt.',
  nichtErreichbar: 'Der Zugangsdienst antwortet nicht.',
  abgelehnt: 'Mail-Adresse oder Passwort stimmt nicht.',
  gebremst: 'Zu viele Versuche. Bitte in einigen Minuten erneut.',
  ungueltig: 'Die Eingabe wurde nicht angenommen.',
  wechselGescheitert: 'Die Marke konnte nicht gewechselt werden.',
  markeNichtAngelegt: 'Die Marke konnte nicht angelegt werden.',
  markeOhneWechsel: 'Die Marke ist angelegt, der Wechsel hat nicht geklappt.',
  markeNichtInListe: 'Die Marke ist angelegt, erscheint aber nicht in deiner Liste.',
});

function bauen({ client, speicher, rechnerstart, uhr = () => Date.now() / 1000, zeitgeber = { setTimeout, clearTimeout } }) {
  let anmeldung = null;      // what the store holds: tokens, mail, organisation, spaces
  let organisationen = [];   // of the account, as last answered
  let betreiber = false;     // operator of the whole service, as answered with the organisations of this start
  let stufe = 'offen';
  let meldung = '';
  let wecker = null;
  let erneuernLaeuft = null;
  let kette = Promise.resolve();
  let gemeldet = '';
  const beobachter = new Set();

  const zustand = () => ({
    stufe,
    mail: anmeldung ? anmeldung.mail : '',
    organisation: anmeldung && anmeldung.organisation ? { ...anmeldung.organisation } : null,
    organisationen: waehlbar().map((o) => ({ slug: o.slug, name: o.name, art: o.art || 'marke' })),
    bereiche: anmeldung && stufe === 'angemeldet' ? [...anmeldung.bereiche] : [],
    meldung,
    verwalten: darfVerwalten(),
    markeAnlegen: darfAnlegen(),
  });

  /** The umbrella organisation above the brands is never a choice of its own. */
  const waehlbar = () => organisationen.filter((o) => o.art !== 'ueber');

  /** Operator, or admin of the umbrella organisation, as answered with the list. */
  const anlegenRecht = () => betreiber || organisationen.some((o) => o.art === 'ueber' && o.admin === true);

  /** Only while signed in or choosing. */
  function darfAnlegen() {
    if (!anmeldung || (stufe !== 'angemeldet' && stufe !== 'wahl')) return false;
    return anlegenRecht();
  }

  /** Only while signed in: operator, or admin of exactly the chosen organisation. */
  function darfVerwalten() {
    if (stufe !== 'angemeldet' || !anmeldung || !anmeldung.organisation) return false;
    if (betreiber) return true;
    const gewaehlt = organisationen.find((o) => o.slug === anmeldung.organisation.slug);
    return Boolean(gewaehlt && gewaehlt.admin === true);
  }

  /** One thing at a time: a timer tick never runs into a sign-in or a sign-out. */
  function nacheinander(tun) {
    const lauf = kette.then(tun, tun);
    kette = lauf.catch(() => {});
    return lauf;
  }

  function setze(neueStufe, text = '') {
    stufe = neueStufe;
    meldung = text;
    if (stufe !== 'angemeldet') wecken(null);
    const bild = zustand();
    const kennung = JSON.stringify(bild);
    if (kennung !== gemeldet) {
      gemeldet = kennung;
      for (const fn of [...beobachter]) {
        try {
          fn(bild);
        } catch (_) { /* an observer must not break the sign-in */ }
      }
    }
    return bild;
  }

  function speichern() {
    try {
      speicher.schreiben(anmeldung);
    } catch (_) { /* without the file the sign-in lasts for this run */ }
  }

  function vergessen() {
    anmeldung = null;
    organisationen = [];
    betreiber = false;
    try {
      speicher.verwerfen();
    } catch (_) { /* a file that stays is refused when it is read */ }
  }

  function wecken(sekunden) {
    if (wecker !== null) zeitgeber.clearTimeout(wecker);
    wecker = null;
    if (sekunden === null) return;
    wecker = zeitgeber.setTimeout(() => {
      wecker = null;
      nacheinander(takt);
    }, Math.max(1, Math.ceil(sekunden)) * 1000);
  }

  /** The next tick: after `warte` seconds, or earlier when the sign-in wants renewing before that. */
  function planen(warte = AUSKUNFT_ALLE) {
    const bisErneuern = anmeldung.expires_at - ERNEUERN_VORHER - uhr();
    wecken(bisErneuern > 0 ? Math.min(warte, bisErneuern) : warte);
  }

  const faellig = () => anmeldung.expires_at - ERNEUERN_VORHER <= uhr();
  const abgelaufen = () => anmeldung.expires_at <= uhr();

  /** 'ok' | 'abgelehnt' | 'nicht-erreichbar'. Never two at once. */
  function erneuern() {
    if (erneuernLaeuft) return erneuernLaeuft;
    erneuernLaeuft = (async () => {
      const imSpeicher = speicher.lesen();
      if (imSpeicher && imSpeicher.mail === anmeldung.mail && imSpeicher.refresh_token !== anmeldung.refresh_token) {
        // another running app has renewed: take its sign-in, do not use the old value again
        anmeldung = { ...anmeldung, access_token: imSpeicher.access_token, refresh_token: imSpeicher.refresh_token, expires_at: imSpeicher.expires_at };
        if (!faellig()) return 'ok';
      }
      const neu = await client.erneuern(anmeldung.refresh_token);
      if (!neu.ok) return neu.art === 'abgelehnt' || neu.art === 'ungueltig' ? 'abgelehnt' : 'nicht-erreichbar';
      anmeldung = { ...anmeldung, access_token: neu.access_token, refresh_token: neu.refresh_token, expires_at: neu.expires_at };
      speichern(); // first of all: a renewal value that is used but not stored is a lost session
      return 'ok';
    })().finally(() => {
      erneuernLaeuft = null;
    });
    return erneuernLaeuft;
  }

  /** Sign out at the service as well as possible, then forget. An expired sign-in is renewed first. */
  async function abmeldenStill() {
    if (anmeldung) {
      let token = anmeldung.access_token;
      if (abgelaufen()) {
        const neu = await client.erneuern(anmeldung.refresh_token);
        token = neu.ok ? neu.access_token : '';
      }
      if (token) await client.abmelden(token);
    }
    vergessen();
  }

  /** No answer: go on with what is stored while it is still valid, otherwise say so and keep the store. */
  function ohneAntwort() {
    if (anmeldung.organisation && anmeldung.bereiche.length && !abgelaufen()) {
      const bild = setze('angemeldet');
      planen(ERNEUT_NACH);
      return bild;
    }
    return setze('nicht-erreichbar', TEXT.nichtErreichbar);
  }

  async function auskunftHolen(org) {
    const z = await client.zugang(anmeldung.access_token, org.slug);
    if (!z.ok) {
      if (z.art === 'kein-zugang') {
        await abmeldenStill();
        return setze('offen', TEXT.keineOrganisation);
      }
      if (z.art === 'abgelehnt') {
        vergessen();
        return setze('offen', TEXT.abgelaufen);
      }
      return ohneAntwort();
    }
    anmeldung = { ...anmeldung, organisation: { slug: org.slug, name: org.name }, bereiche: z.gesperrt ? [] : z.bereiche };
    speichern();
    if (z.gesperrt) return setze('gesperrt', z.gesperrt.meldung || TEXT.gesperrt);
    if (!z.bereiche.length) return setze('kein-bereich', TEXT.keinBereich);
    speicher.wahlSchreiben(org.slug); // only a choice that worked is remembered
    const bild = setze('angemeldet');
    planen();
    return bild;
  }

  async function organisationKlaeren() {
    const o = await client.organisationen(anmeldung.access_token);
    if (!o.ok) {
      if (o.art === 'abgelehnt') {
        vergessen();
        return setze('offen', TEXT.abgelaufen);
      }
      return ohneAntwort();
    }
    organisationen = o.organisationen;
    betreiber = o.betreiber === true;
    const marken = waehlbar();
    // only the umbrella and no brand yet: its admin may choose nothing but a new brand
    if (!marken.length && !(organisationen.length && anlegenRecht())) {
      await abmeldenStill();
      return setze('offen', TEXT.keineOrganisation);
    }
    const gemerkt = speicher.wahlLesen();
    const wahl = marken.length === 1 ? marken[0] : marken.find((x) => x.slug === gemerkt);
    if (!wahl) {
      anmeldung = { ...anmeldung, organisation: null, bereiche: [] };
      speichern();
      return setze('wahl');
    }
    return auskunftHolen(wahl);
  }

  async function starten() {
    wecken(null);
    betreiber = false; // only an answer of this start makes an operator
    const gespeichert = speicher.lesen();
    if (!gespeichert) {
      anmeldung = null;
      return setze('offen');
    }
    anmeldung = gespeichert;
    if (!rechnerstart.gleich(gespeichert.rechnerstart, rechnerstart.kennung())) {
      const neu = await client.erneuern(gespeichert.refresh_token);
      if (neu.ok) await client.abmelden(neu.access_token);
      vergessen();
      return setze('offen', TEXT.neustart);
    }
    if (faellig()) {
      const r = await erneuern();
      if (r === 'abgelehnt') {
        vergessen();
        return setze('offen', TEXT.abgelaufen);
      }
      if (r === 'nicht-erreichbar') return ohneAntwort();
    }
    return organisationKlaeren();
  }

  async function anmelden(mail, passwort) {
    wecken(null);
    betreiber = false;
    const adresse = String(mail || '').trim().toLowerCase();
    const r = await client.anmelden(adresse, passwort);
    if (!r.ok) {
      anmeldung = null;
      return setze('offen', r.art === 'nicht-erreichbar' ? TEXT.nichtErreichbar : (r.text || TEXT[r.art] || TEXT.abgelehnt));
    }
    anmeldung = {
      v: 1, mail: adresse, access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at,
      rechnerstart: rechnerstart.kennung(), organisation: null, bereiche: [],
    };
    speichern();
    return organisationKlaeren();
  }

  async function organisationWaehlen(slug) {
    if (!anmeldung || stufe !== 'wahl') return zustand();
    const org = waehlbar().find((x) => x.slug === slug);
    return org ? auskunftHolen(org) : zustand();
  }

  /**
   * Another brand while signed in, without a restart. Unlike the choice, a failure changes
   * nothing: the brand in use stays with its spaces and only a sentence says it did not work.
   * A refused sign-in (401) ends the sign-in as everywhere else.
   */
  async function wechseln(org) {
    const gescheitert = () => setze('angemeldet', TEXT.wechselGescheitert);
    if (abgelaufen()) {
      const r = await erneuern();
      if (r === 'abgelehnt') {
        vergessen();
        return setze('offen', TEXT.abgelaufen);
      }
      if (r !== 'ok') return gescheitert();
    }
    const z = await client.zugang(anmeldung.access_token, org.slug);
    if (!z.ok && z.art === 'abgelehnt') {
      vergessen();
      return setze('offen', TEXT.abgelaufen);
    }
    if (!z.ok || z.gesperrt || !z.bereiche.length) return gescheitert();
    anmeldung = { ...anmeldung, organisation: { slug: org.slug, name: org.name }, bereiche: z.bereiche };
    speichern();
    speicher.wahlSchreiben(org.slug);
    const bild = setze('angemeldet');
    planen();
    return bild;
  }

  async function organisationWechseln(slug) {
    if (!anmeldung || stufe !== 'angemeldet' || !anmeldung.organisation) return zustand();
    if (slug === anmeldung.organisation.slug) return zustand();
    const org = waehlbar().find((x) => x.slug === slug);
    return org ? wechseln(org) : zustand();
  }

  /**
   * A new brand below the umbrella; then the list is asked again and the new brand taken. Made, but not
   * in the list or not switched to: ok with a sentence that says so (the window does not close silently).
   */
  async function markeAnlegen(name, kurzname) {
    const nein = (text = TEXT.markeNichtAngelegt) => ({ ok: false, text });
    if (!darfAnlegen()) return nein();
    if (abgelaufen() && (await erneuern()) !== 'ok') return nein();
    let r;
    try {
      r = await client.markeAnlegen(anmeldung.access_token, kurzname, name);
    } catch (_) {
      return nein();
    }
    if (!r || !r.ok) return nein((r && r.art !== 'nicht-erreichbar' && r.text) || TEXT.markeNichtAngelegt);
    const o = await client.organisationen(anmeldung.access_token);
    if (!o.ok) {
      if (o.art === 'abgelehnt') {
        vergessen();
        setze('offen', TEXT.abgelaufen);
        return { ok: true, text: '' }; // signed out: the app starts again with the sign-in
      }
      return { ok: true, text: TEXT.markeNichtInListe }; // the brand is there; the list follows with the next start
    }
    organisationen = o.organisationen;
    betreiber = o.betreiber === true;
    const neu = waehlbar().find((x) => x.slug === r.organisation.slug);
    if (!neu) {
      setze(stufe, meldung); // tell the observers about the new list
      return { ok: true, text: TEXT.markeNichtInListe };
    }
    if (stufe === 'wahl') {
      await auskunftHolen(neu); // the window of the sign-in shows how that went
      return { ok: true, text: '' };
    }
    await wechseln(neu);
    const aktiv = stufe === 'angemeldet' && anmeldung && anmeldung.organisation && anmeldung.organisation.slug === neu.slug;
    return { ok: true, text: aktiv ? '' : TEXT.markeOhneWechsel };
  }

  /** Back to the choice, for a person who is blocked in one organisation and member of another. */
  async function andereOrganisation() {
    if (!anmeldung || waehlbar().length < 2 || stufe === 'offen') return zustand();
    anmeldung = { ...anmeldung, organisation: null, bereiche: [] };
    speichern();
    return setze('wahl');
  }

  async function abmelden() {
    wecken(null);
    await abmeldenStill();
    setze('offen');
  }

  async function passwortAendern(alt, neu) {
    if (!anmeldung) return { ok: false, art: 'abgelehnt', text: '' };
    if (abgelaufen() && (await erneuern()) !== 'ok') return { ok: false, art: 'nicht-erreichbar', text: TEXT.nichtErreichbar };
    return client.passwort(anmeldung.access_token, alt, neu);
  }

  /** The timer tick while signed in: renew when due, then ask what the sign-in still gives. */
  async function takt() {
    if (stufe !== 'angemeldet' || !anmeldung) return;
    let warte = AUSKUNFT_ALLE;
    if (faellig()) {
      const r = await erneuern();
      if (r === 'abgelehnt') {
        vergessen();
        setze('offen', TEXT.abgelaufen);
        return;
      }
      if (r === 'nicht-erreichbar') warte = ERNEUT_NACH;
    }
    if (!abgelaufen()) {
      const z = await client.zugang(anmeldung.access_token, anmeldung.organisation.slug);
      if (z.ok) {
        if (z.gesperrt) {
          anmeldung = { ...anmeldung, bereiche: [] };
          speichern();
          setze('gesperrt', z.gesperrt.meldung || TEXT.gesperrt);
          return;
        }
        if (!z.bereiche.length) {
          anmeldung = { ...anmeldung, bereiche: [] };
          speichern();
          setze('kein-bereich', TEXT.keinBereich);
          return;
        }
        if (JSON.stringify(z.bereiche) !== JSON.stringify(anmeldung.bereiche)) {
          anmeldung = { ...anmeldung, bereiche: z.bereiche };
          speichern();
          setze('angemeldet');
        }
      } else if (z.art === 'abgelehnt') {
        vergessen();
        setze('offen', TEXT.abgelaufen);
        return;
      } else if (z.art === 'kein-zugang') {
        await abmeldenStill();
        setze('offen', TEXT.keineOrganisation);
        return;
      } else {
        warte = ERNEUT_NACH;
      }
    }
    planen(warte);
  }

  return {
    starten: () => nacheinander(starten),
    erneutVersuchen: () => nacheinander(starten),
    anmelden: (mail, passwort) => nacheinander(() => anmelden(mail, passwort)),
    organisationWaehlen: (slug) => nacheinander(() => organisationWaehlen(slug)),
    organisationWechseln: (slug) => nacheinander(() => organisationWechseln(slug)),
    markeAnlegen: (name, kurzname) => nacheinander(() => markeAnlegen(name, kurzname)),
    andereOrganisation: () => nacheinander(andereOrganisation),
    abmelden: () => nacheinander(abmelden),
    passwortAendern: (alt, neu) => nacheinander(() => passwortAendern(alt, neu)),
    bearer: () => (stufe === 'angemeldet' && anmeldung && !abgelaufen() ? anmeldung.access_token : ''),
    zustand,
    beobachten(fn) {
      beobachter.add(fn);
      return () => beobachter.delete(fn);
    },
    stoppen: () => wecken(null),
  };
}

module.exports = { ERNEUERN_VORHER, AUSKUNFT_ALLE, ERNEUT_NACH, TEXT, bauen };
