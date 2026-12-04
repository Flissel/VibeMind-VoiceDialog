/**
 * The account button in the title bar: shown only while the sign-in is switched on (main process:
 * ../anmeldung-start.js). A click opens the account menu, which the main process draws; this page
 * learns the mail address and the name of the organisation for the tooltip, nothing else.
 */
(function (root) {
    'use strict';

    /** True when the button is shown. */
    async function install(doc, bridge) {
        const knopf = doc.getElementById('konto-btn');
        if (!knopf || !bridge || typeof bridge.getKonto !== 'function') return false;
        const konto = await bridge.getKonto();
        if (!konto || !konto.an) return false;
        knopf.title = [konto.mail, konto.organisation].filter(Boolean).join(' · ');
        knopf.addEventListener('click', () => bridge.kontoMenue());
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
