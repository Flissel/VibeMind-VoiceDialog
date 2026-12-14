/**
 * The page of the sign-in window (anmeldung.html, main process: ../anmeldefenster.js).
 *
 * `ansicht` says what the window shows for a state of the session; the rest draws it and passes
 * what the person does on to the main process (window.anmeldung, anmeldefenster-preload.js).
 * Every password field is emptied after each try, whatever the answer.
 *
 * Stage neue-marke (a new brand): the short name follows the name (kurznameVorschlag) until it is
 * changed by hand; "Anlegen" stays locked while the short name does not fit KURZNAME.
 */
(function (root) {
    'use strict';

    // The same rule and suggestion as ../marken.js. The page is sandboxed and cannot require it, so both
    // are copied here; marke-menue.test.js keeps the two in step (same pattern, same suggestions).
    const KURZNAME = /^[a-z][a-z0-9]{1,30}$/;

    function kurznameVorschlag(name) {
        if (typeof name !== 'string') return '';
        const vorschlag = name.toLowerCase()
            .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
            .replace(/[^a-z0-9]/g, '')
            .replace(/^[0-9]+/, '')
            .slice(0, 31);
        return KURZNAME.test(vorschlag) ? vorschlag : '';
    }

    const MARKENNAME_MAX = 200;

    /** True when a new brand with this name and short name may be sent. */
    function anlegenErlaubt(name, kurzname) {
        return typeof name === 'string' && name.trim().length > 0 && name.length <= MARKENNAME_MAX
            && typeof kurzname === 'string' && KURZNAME.test(kurzname);
    }

    const FELD = Object.freeze({
        mail: { name: 'mail', label: 'Mail-Adresse', typ: 'email', autocomplete: 'username', max: 320 },
        passwort: { name: 'passwort', label: 'Passwort', typ: 'password', autocomplete: 'current-password', max: 1024 },
        alt: { name: 'alt', label: 'Altes Passwort', typ: 'password', autocomplete: 'current-password', max: 1024 },
        neu: { name: 'neu', label: 'Neues Passwort (mindestens 12 Zeichen)', typ: 'password', autocomplete: 'new-password', max: 1024 },
        neu2: { name: 'neu2', label: 'Neues Passwort wiederholen', typ: 'password', autocomplete: 'new-password', max: 1024 },
        markenname: { name: 'markenname', label: 'Name der Marke', typ: 'text', autocomplete: 'off', max: 200 },
        kurzname: { name: 'kurzname', label: 'Kurzname (a–z und 0–9, vorn ein Buchstabe)', typ: 'text', autocomplete: 'off', max: 31 },
    });
    const KNOPF = Object.freeze({
        anmelden: { id: 'anmelden', label: 'Anmelden', haupt: true },
        aendern: { id: 'aendern', label: 'Passwort ändern', haupt: true },
        erneut: { id: 'erneut', label: 'Erneut versuchen', haupt: true },
        anlegen: { id: 'anlegen', label: 'Anlegen', haupt: true },
        andere: { id: 'andere', label: 'Andere Organisation' },
        abmelden: { id: 'abmelden', label: 'Abmelden' },
        schliessen: { id: 'schliessen', label: 'Schließen' },
        beenden: { id: 'schliessen', label: 'Beenden' },
    });

    /** What the window shows: { titel, felder, liste, knoepfe, meldung, ruhig }. */
    function ansicht(zustand, modus) {
        const z = zustand || {};
        const leer = { titel: '', felder: [], liste: [], knoepfe: [], meldung: z.meldung || '', ruhig: false };
        if (modus === 'kein-ziel') {
            return { ...leer, titel: 'Anmeldung nicht möglich', meldung: 'Kein Zugangsdienst eingestellt.', knoepfe: [KNOPF.beenden] };
        }
        if (modus === 'passwort') {
            return { ...leer, titel: 'Passwort ändern', meldung: '', felder: [FELD.alt, FELD.neu, FELD.neu2], knoepfe: [KNOPF.aendern, KNOPF.schliessen] };
        }
        const neueMarke = [FELD.markenname, FELD.kurzname];
        if (modus === 'neue-marke') {
            return { ...leer, titel: 'Neue Marke', meldung: '', felder: neueMarke, knoepfe: [KNOPF.anlegen, KNOPF.schliessen] };
        }
        const mehrere = Array.isArray(z.organisationen) && z.organisationen.length > 1;
        switch (z.stufe) {
        case 'wahl':
            // only the umbrella organisation and the right to make a brand: nothing to choose but a new one
            if (!(z.organisationen || []).length && z.markeAnlegen === true) {
                return { ...leer, titel: 'Neue Marke', felder: neueMarke, knoepfe: [KNOPF.anlegen, KNOPF.abmelden] };
            }
            return { ...leer, titel: 'Organisation wählen', liste: z.organisationen || [], knoepfe: [KNOPF.abmelden] };
        case 'gesperrt':
            return { ...leer, titel: 'Zugang gesperrt', knoepfe: [KNOPF.erneut, ...(mehrere ? [KNOPF.andere] : []), KNOPF.abmelden] };
        case 'kein-bereich':
            return { ...leer, titel: 'Kein Bereich freigegeben', knoepfe: [KNOPF.erneut, ...(mehrere ? [KNOPF.andere] : []), KNOPF.abmelden] };
        case 'nicht-erreichbar':
            return { ...leer, titel: 'Zugangsdienst nicht erreichbar', knoepfe: [KNOPF.erneut, KNOPF.abmelden] };
        case 'angemeldet':
            return { ...leer, titel: 'Angemeldet', meldung: 'VibeMind wird geöffnet …', ruhig: true };
        default:
            return { ...leer, titel: 'Anmelden', felder: [FELD.mail, FELD.passwort], knoepfe: [KNOPF.anmelden] };
        }
    }

    /** '' when the two new passwords can be sent, else the sentence to show instead. */
    function passwortFehler(alt, neu, neu2) {
        if (!alt || !neu || !neu2) return 'Bitte alle drei Felder ausfüllen.';
        if (neu !== neu2) return 'Die beiden neuen Passwörter sind nicht gleich.';
        if (neu === alt) return 'Das neue Passwort muss sich vom alten unterscheiden.';
        return '';
    }

    function starten(doc, bridge) {
        const el = (id) => doc.getElementById(id);
        let modus = 'anmelden';
        let zustand = { stufe: 'offen' };
        let beschaeftigt = false;
        let gezeichnet = '';
        let kurzVonHand = false;

        function leerePasswoerter() {
            for (const feld of doc.querySelectorAll('input[type="password"]')) feld.value = '';
        }

        function zeichne(hinweis = '', ruhig = false) {
            const bild = ansicht(zustand, modus);
            const form = JSON.stringify([bild.titel, bild.felder.map((f) => f.name), bild.liste, bild.knoepfe.map((k) => k.label)]);
            if (form !== gezeichnet) {
                gezeichnet = form;
                el('titel').textContent = bild.titel;
                el('felder').replaceChildren(...bild.felder.flatMap((feld) => {
                    const label = doc.createElement('label');
                    label.htmlFor = 'feld-' + feld.name;
                    label.textContent = feld.label;
                    const input = doc.createElement('input');
                    input.id = 'feld-' + feld.name;
                    input.name = feld.name;
                    input.type = feld.typ;
                    input.maxLength = feld.max;
                    input.autocomplete = feld.autocomplete;
                    input.spellcheck = false;
                    return [label, input];
                }));
                el('liste').replaceChildren(...bild.liste.map((org) => {
                    const li = doc.createElement('li');
                    const knopf = doc.createElement('button');
                    knopf.type = 'button';
                    knopf.textContent = org.name;
                    knopf.addEventListener('click', () => tun(() => bridge.organisation(org.slug)));
                    li.append(knopf);
                    return li;
                }));
                el('liste').hidden = !bild.liste.length;
                el('knoepfe').replaceChildren(...bild.knoepfe.map((k, i) => {
                    const knopf = doc.createElement('button');
                    knopf.type = i === 0 && k.haupt ? 'submit' : 'button';
                    knopf.dataset.knopf = k.id;
                    knopf.textContent = k.label;
                    if (k.haupt) knopf.className = 'haupt';
                    if (knopf.type === 'button') knopf.addEventListener('click', () => druecke(k.id));
                    return knopf;
                }));
                const erstes = doc.querySelector('#felder input');
                if (erstes) erstes.focus();
                neueMarkeVerbinden();
            }
            const meldung = el('meldung');
            meldung.textContent = hinweis || bild.meldung;
            meldung.classList.toggle('ruhig', hinweis ? ruhig : bild.ruhig);
            for (const knopf of doc.querySelectorAll('#knoepfe button, #liste button')) knopf.disabled = beschaeftigt;
            sperren();
        }

        /** "Anlegen" only while name and short name fit. */
        function sperren() {
            for (const knopf of doc.querySelectorAll('#knoepfe button, #liste button')) {
                if (knopf.dataset.knopf === 'anlegen') knopf.disabled = beschaeftigt || !anlegenErlaubt(wert('markenname'), wert('kurzname'));
            }
        }

        /** The fields of a new brand, freshly drawn: the short name follows the name until changed by hand. */
        function neueMarkeVerbinden() {
            const name = el('feld-markenname');
            const kurz = el('feld-kurzname');
            if (!name || !kurz) return;
            kurzVonHand = false;
            name.addEventListener('input', () => {
                if (!kurzVonHand) kurz.value = kurznameVorschlag(name.value);
                sperren();
            });
            kurz.addEventListener('input', () => {
                kurzVonHand = kurz.value !== '';
                sperren();
            });
        }

        /** Runs one call to the main process; the window takes no second one meanwhile. */
        async function tun(ruf) {
            if (beschaeftigt) return;
            beschaeftigt = true;
            zeichne();
            let antwort = null;
            try {
                antwort = await ruf();
            } catch (_) {
                antwort = null;
            }
            beschaeftigt = false;
            leerePasswoerter();
            if (antwort && antwort.zustand) {
                modus = antwort.modus || modus;
                zustand = antwort.zustand;
            }
            if (antwort && antwort.geaendert) {
                zeichne('Das Passwort ist geändert.', true);
                return;
            }
            zeichne(antwort ? antwort.hinweis || '' : 'Das hat nicht geklappt. Bitte erneut versuchen.');
        }

        function wert(name) {
            const feld = el('feld-' + name);
            return feld ? feld.value : '';
        }

        function druecke(id) {
            if (id === 'schliessen') return bridge.schliessen();
            if (id === 'erneut') return tun(() => bridge.erneut());
            if (id === 'andere') return tun(() => bridge.andereOrganisation());
            if (id === 'abmelden') return tun(() => bridge.abmelden());
            if (id === 'anmelden') return tun(() => bridge.anmelden(wert('mail'), wert('passwort')));
            if (id === 'anlegen') {
                if (!anlegenErlaubt(wert('markenname'), wert('kurzname'))) {
                    return zeichne('Bitte einen Namen und einen gültigen Kurznamen eingeben.');
                }
                return tun(() => bridge.markeAnlegen(wert('markenname').trim(), wert('kurzname')));
            }
            if (id === 'aendern') {
                const fehler = passwortFehler(wert('alt'), wert('neu'), wert('neu2'));
                if (fehler) {
                    leerePasswoerter();
                    return zeichne(fehler);
                }
                return tun(() => bridge.passwort(wert('alt'), wert('neu')));
            }
            return undefined;
        }

        el('formular').addEventListener('submit', (event) => {
            event.preventDefault();
            const haupt = doc.querySelector('#knoepfe button[type="submit"]');
            if (haupt) druecke(haupt.dataset.knopf);
        });
        el('zu').addEventListener('click', () => bridge.schliessen());
        bridge.beiAenderung((bild) => {
            if (!bild || !bild.zustand) return;
            modus = bild.modus || modus;
            zustand = bild.zustand;
            if (!beschaeftigt) zeichne();
        });
        tun(() => bridge.zustand());
    }

    const api = { KURZNAME, kurznameVorschlag, anlegenErlaubt, ansicht, passwortFehler, starten };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeAnmeldung = api;
        root.document.addEventListener('DOMContentLoaded', () => starten(root.document, root.anmeldung));
    }
})(typeof window !== 'undefined' ? window : globalThis);
