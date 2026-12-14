/**
 * The account button in the title bar: shown only while the sign-in is switched on (main process:
 * ../anmeldung-start.js). A click opens the account menu, which the main process draws; this page
 * learns the mail address and the name of the organisation for the tooltip, nothing else. After a switch
 * of the brand (marke_geaendert) the tooltip is read again.
 */
(function (root) {
    'use strict';

    /** True when the button is shown. */
    async function install(doc, bridge) {
        const knopf = doc.getElementById('konto-btn');
        if (!knopf || !bridge || typeof bridge.getKonto !== 'function') return false;
        const konto = await bridge.getKonto();
        if (!konto || !konto.an) return false;
        const titel = (k) => [k.mail, k.organisation].filter(Boolean).join(' · ');
        knopf.title = titel(konto);
        knopf.addEventListener('click', () => bridge.kontoMenue());
        if (typeof bridge.onMarkeGeaendert === 'function') {
            bridge.onMarkeGeaendert(async () => {
                try {
                    const neu = await bridge.getKonto();
                    if (neu && neu.an) knopf.title = titel(neu);
                } catch (_) { /* the last tooltip stays */ }
            });
        }
        knopf.hidden = false;
        return true;
    }

    const api = { install };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeKonto = api;
        const start = () => install(root.document, root.vibemind).catch((err) => console.warn('[Konto]', err));
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
