/**
 * Hinweis „Datenbank nicht erreichbar“ (Python meldet database_status; bubbles_sync traegt
 * database_unreachable, wenn die Liste nicht geladen werden konnte). Statt leerer Listen bleibt,
 * was schon zu sehen ist, und ein Hinweis steht oben, bis die Datenbank wieder antwortet; dann
 * laedt die App die Liste neu (Python schickt force_resync_bubbles).
 */
(function (root) {
    'use strict';

    const HINWEIS_ID = 'datenbank-hinweis';
    const TEXT = {
        weg: 'Datenbank nicht erreichbar – die Liste wird neu geladen, sobald sie antwortet.',
    };

    /** Text des Hinweises fuer eine Python-Nachricht, oder null (kein Hinweis). */
    function hinweisText(message) {
        if (!message || typeof message !== 'object') return null;
        if (message.type === 'database_status') return message.reachable === false ? TEXT.weg : null;
        if (message.type === 'bubbles_sync') return message.database_unreachable === true ? TEXT.weg : null;
        return null;
    }

    /** Darf bubbles_sync die Szene abgleichen? Nicht, wenn die Liste wegen der Datenbank fehlt. */
    function syncErlaubt(message) {
        return !(message && message.database_unreachable === true);
    }

    /** Zeigt oder entfernt den Hinweis im Dokument. Nur Text, nie HTML. */
    function zeige(doc, message) {
        if (!doc || !doc.body) return;
        const text = hinweisText(message);
        let el = doc.getElementById(HINWEIS_ID);
        if (text === null) {
            const wiederDa = message && message.type === 'database_status' && message.reachable === true;
            if (el && wiederDa) el.remove();
            return;
        }
        if (!el) {
            el = doc.createElement('div');
            el.id = HINWEIS_ID;
            el.setAttribute('role', 'status');
            el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:10000;'
                + 'padding:8px 14px;border-radius:8px;background:rgba(120,30,30,0.92);color:#fff;'
                + 'font:13px system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,0.4)';
            doc.body.appendChild(el);
        }
        el.textContent = text;
    }

    const api = { HINWEIS_ID, TEXT, hinweisText, syncErlaubt, zeige };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.DatenbankHinweis = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
