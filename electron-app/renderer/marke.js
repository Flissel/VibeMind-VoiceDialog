/**
 * The brand button in the title bar, left of the account button: shown only while the sign-in is switched
 * on (main process: ../anmeldung-start.js). It shows the name of the active brand; a click opens the brand
 * menu, which the main process draws (markeMenueVorlage). This page learns names, slugs, whether a new
 * brand may be made and the brand-aware spaces (marken.js), nothing else.
 *
 * - One brand and no right to make one: the name without a menu.
 * - From the click in the menu until the session reports back (marke_geaendert, or marke_stand with the
 *   outcome) the button says "Wechsle…" and is locked.
 * - Another brand than vibemind on a space that is not brand-aware: #titlebar-space gets the hint
 *   " · gilt noch für alle Marken" (data-marke-hinweis, drawn by titlebar.css after its text, so the
 *   text that other scripts write there stays theirs). The Desktop space never.
 */
(function (root) {
    'use strict';

    const HEIMAT = 'vibemind';
    const HINWEIS = 'gilt noch für alle Marken';
    const WECHSLE = 'Wechsle…';

    /** True when the button opens a menu: more than one brand, or the right to make one. */
    function mitMenue(marke) {
        return Boolean(marke) && ((Array.isArray(marke.liste) && marke.liste.length > 1) || marke.anlegen === true);
    }

    /** The hint for the space on screen, or ''. */
    function hinweis(marke, space) {
        if (!marke || !marke.an || !marke.slug || marke.slug === HEIMAT) return '';
        if (typeof space !== 'string' || !space || space === 'desktop') return '';
        const liste = Array.isArray(marke.markenfaehig) ? marke.markenfaehig : [];
        return liste.includes(space) ? '' : HINWEIS;
    }

    /** What the button shows: { hidden, text, disabled, menue, title }. */
    function knopfBild(marke, { wechselt = false, meldung = '' } = {}) {
        const an = Boolean(marke && marke.an && marke.slug);
        const menue = an && mitMenue(marke);
        return {
            hidden: !an,
            text: wechselt ? WECHSLE : (an ? marke.name || marke.slug : ''),
            disabled: wechselt,
            menue,
            title: meldung || (menue ? 'Marke wechseln' : 'Aktive Marke'),
        };
    }

    /** True when the button is shown. `win` is the window (the space on screen, arrivals). */
    async function install(doc, bridge, win = root) {
        const knopf = doc.getElementById('marke-btn');
        if (!knopf || !bridge || typeof bridge.getMarke !== 'function') return false;
        let marke = await bridge.getMarke();
        if (!marke || !marke.an) return false;
        let wechselt = false;
        let meldung = '';

        const raum = () => {
            const app = win && win.multiverseApp;
            return (app && app.currentSpace) || (win && win.currentSpace) || '';
        };

        function zeichne() {
            const bild = knopfBild(marke, { wechselt, meldung });
            knopf.textContent = bild.text;
            knopf.disabled = bild.disabled;
            knopf.title = bild.title;
            knopf.dataset.menue = bild.menue ? 'an' : 'aus';
            knopf.setAttribute('aria-busy', wechselt ? 'true' : 'false');
            knopf.hidden = bild.hidden;
            const anker = doc.getElementById('titlebar-space');
            if (anker) {
                const text = hinweis(marke, raum());
                if (text) anker.dataset.markeHinweis = text;
                else delete anker.dataset.markeHinweis;
            }
        }

        async function neuLesen() {
            try {
                const neu = await bridge.getMarke();
                if (neu && neu.an) marke = neu;
            } catch (_) { /* the last known brand stays on the button */ }
            zeichne();
        }

        knopf.addEventListener('click', () => {
            if (!wechselt && mitMenue(marke)) bridge.markeMenue();
        });
        if (typeof bridge.onMarkeStand === 'function') {
            bridge.onMarkeStand((nachricht) => {
                if (!nachricht) return;
                wechselt = nachricht.wechselt === true;
                meldung = typeof nachricht.meldung === 'string' ? nachricht.meldung : '';
                if (wechselt) zeichne();
                else neuLesen();
            });
        }
        if (typeof bridge.onMarkeGeaendert === 'function') {
            bridge.onMarkeGeaendert(() => {
                wechselt = false;
                meldung = '';
                neuLesen();
            });
        }
        if (win && typeof win.addEventListener === 'function') win.addEventListener('vibemind:space-arrived', () => zeichne());
        zeichne();
        return true;
    }

    const api = { HINWEIS, mitMenue, hinweis, knopfBild, install };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeMarke = api;
        const start = () => install(root.document, root.vibemind, root).catch((err) => console.warn('[Marke]', err));
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
