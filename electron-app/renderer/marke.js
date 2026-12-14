/**
 * The brand button in the title bar, left of the account button: shown only while the sign-in is switched
 * on (main process: ../anmeldung-start.js). It shows the name of the active brand; a click opens the brand
 * menu, which the main process draws (markeMenueVorlage). This page learns names, slugs, whether a new
 * brand may be made and the brand-aware spaces (marken.js), nothing else.
 *
 * - One brand and no right to make one: the name without a menu.
 * - From the click in the menu until the session reports back (marke_geaendert, or marke_stand with the
 *   outcome) the button says "Wechsle…" and is locked.
 * - A switch that did not work: the button says "Wechsel fehlgeschlagen" for about 4 s (aria-live), then
 *   the name of the old brand again; the sentence of the session stays in the tooltip until the next
 *   switch that works.
 * - A switcher with a menu, another brand than vibemind, a space that is not brand-aware: #titlebar-space
 *   gets the hint " · Daten hier gelten noch für alle Marken" (data-marke-hinweis, drawn by titlebar.css
 *   after its text, so the text that other scripts write there stays theirs). The Desktop space never;
 *   a member of one brand only never either (there is nothing to switch); the spaces in FOLGT_DER_MARKE
 *   never either: Verwaltung already follows the brand (external-spaces.js gives its address org=<slug>
 *   and reloads it on a switch). The hint is drawn again on every arrival in a space
 *   (vibemind:space-arrived), so it goes when Verwaltung is entered and comes back when it is left.
 */
(function (root) {
    'use strict';

    const HEIMAT = 'vibemind';
    const HINWEIS = 'Daten hier gelten noch für alle Marken';
    // spaces that follow the brand on their own, outside the brand-aware list (markenfaehig)
    const FOLGT_DER_MARKE = Object.freeze(['verwaltung']);
    const WECHSLE = 'Wechsle…';
    const FEHLGESCHLAGEN = 'Wechsel fehlgeschlagen';
    const FEHLGESCHLAGEN_MS = 4000;
    // called through arrows: a page's setTimeout refuses to run as a method of another object
    const EIGENE_UHR = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle) };

    /** True when the button opens a menu: more than one brand, or the right to make one. */
    function mitMenue(marke) {
        return Boolean(marke) && ((Array.isArray(marke.liste) && marke.liste.length > 1) || marke.anlegen === true);
    }

    /**
     * The hint for the space on screen, or ''. Only with a menu: one brand alone has nothing to tell apart.
     * Never over a custom space (custom-...): it is shown only on its own brand, so it follows the brand.
     */
    function hinweis(marke, space) {
        if (!marke || !marke.an || !marke.slug || marke.slug === HEIMAT || !mitMenue(marke)) return '';
        if (typeof space !== 'string' || !space || space === 'desktop' || space.startsWith('custom-')) return '';
        const liste = Array.isArray(marke.markenfaehig) ? marke.markenfaehig : [];
        return liste.includes(space) || FOLGT_DER_MARKE.includes(space) ? '' : HINWEIS;
    }

    /** What the button shows: { hidden, text, disabled, menue, title }. */
    function knopfBild(marke, { wechselt = false, meldung = '', fehlgeschlagen = false } = {}) {
        const an = Boolean(marke && marke.an && marke.slug);
        const menue = an && mitMenue(marke);
        let text = an ? marke.name || marke.slug : '';
        if (wechselt) text = WECHSLE;
        else if (fehlgeschlagen && an) text = FEHLGESCHLAGEN;
        return {
            hidden: !an,
            text,
            disabled: wechselt,
            menue,
            title: meldung || (menue ? 'Marke wechseln' : 'Aktive Marke'),
        };
    }

    /**
     * True when the button is shown. `win` is the window (the space on screen, arrivals), `zeitgeber`
     * the timer for the outcome of a failed switch.
     */
    async function install(doc, bridge, win = root, zeitgeber = EIGENE_UHR) {
        const knopf = doc.getElementById('marke-btn');
        if (!knopf || !bridge || typeof bridge.getMarke !== 'function') return false;
        let marke = await bridge.getMarke();
        if (!marke || !marke.an) return false;
        let wechselt = false;
        let meldung = '';
        let fehlgeschlagen = false;
        let wecker = null;

        function fehlschlagVergessen() {
            fehlgeschlagen = false;
            if (wecker !== null) zeitgeber.clearTimeout(wecker);
            wecker = null;
        }

        const raum = () => {
            const app = win && win.multiverseApp;
            return (app && app.currentSpace) || (win && win.currentSpace) || '';
        };

        function zeichne() {
            const bild = knopfBild(marke, { wechselt, meldung, fehlgeschlagen });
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
                fehlschlagVergessen();
                if (wechselt) {
                    zeichne();
                    return;
                }
                if (meldung) {
                    // the switch did not work: say so on the button for a moment, then the old name again
                    fehlgeschlagen = true;
                    wecker = zeitgeber.setTimeout(() => {
                        wecker = null;
                        fehlgeschlagen = false;
                        zeichne();
                    }, FEHLGESCHLAGEN_MS);
                }
                neuLesen();
            });
        }
        if (typeof bridge.onMarkeGeaendert === 'function') {
            bridge.onMarkeGeaendert(() => {
                wechselt = false;
                meldung = '';
                fehlschlagVergessen();
                neuLesen();
            });
        }
        if (win && typeof win.addEventListener === 'function') win.addEventListener('vibemind:space-arrived', () => zeichne());
        knopf.setAttribute('aria-live', 'polite');
        zeichne();
        return true;
    }

    const api = { HINWEIS, FOLGT_DER_MARKE, FEHLGESCHLAGEN, mitMenue, hinweis, knopfBild, install };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeMarke = api;
        const start = () => install(root.document, root.vibemind, root).catch((err) => console.warn('[Marke]', err));
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
