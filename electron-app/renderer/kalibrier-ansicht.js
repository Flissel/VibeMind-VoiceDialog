// EyeTerm-Kalibrierung in der App: Ansicht "Kalibrierung: Punkt n/9" mit Zielpunkt.
//
// Lauf 44: Nach "Stopp" blieb die Ansicht stehen, weil nur "calibration_done" sie wegnahm und die
// Kalibrierung ohne Kamerabilder nie fertig wurde. Jetzt beenden sie auch Escape und jeder Status,
// der sagt, dass EyeTerm nicht mehr laeuft oder nicht mehr kalibriert.
//
// Das Ziel selbst zeigt der Referenzpunkt von EyeTerm (orange, ueber alle Monitore). Die Ziel-
// Koordinaten sind Bildschirm-Pixel; im App-Fenster (eigene Lage, DPI-Skalierung) landete ein
// Punkt an der falschen Stelle oder ausserhalb (rechte Spalte bei zwei Monitoren). Hier also nur Text.
(function (root) {
    'use strict';

    const ID = 'calibration-overlay';
    const AUS = ['stopped', 'not_running', 'error', 'disabled'];

    function ansicht(doc) {
        return doc && typeof doc.getElementById === 'function' ? doc.getElementById(ID) : null;
    }

    function leeren(el) {
        while (el.firstChild) el.removeChild(el.firstChild);
    }

    function aktiv(doc) {
        const el = ansicht(doc);
        return !!(el && el.classList.contains('active'));
    }

    function zeige(doc, msg) {
        const el = ansicht(doc);
        if (!el || !msg) return false;
        el.classList.add('active');
        leeren(el);
        const info = doc.createElement('div');
        info.className = 'calibration-info';
        info.textContent = 'Kalibrierung: Punkt ' + (Number(msg.index) + 1) + '/' + Number(msg.total)
            + ' \u2013 schau auf den orangen Punkt (Esc bricht ab)';
        el.appendChild(info);
        return true;
    }

    /** Nimmt die Ansicht weg. Gibt zurueck, ob sie zu sehen war. */
    function schliesse(doc) {
        const el = ansicht(doc);
        if (!el) return false;
        const war = el.classList.contains('active');
        el.classList.remove('active');
        leeren(el);
        return war;
    }

    /** Escape bei sichtbarer Ansicht: wegnehmen und Python bitten, die Kalibrierung zu beenden. */
    function escape(doc, ereignis, sende) {
        if (!ereignis || ereignis.key !== 'Escape' || !aktiv(doc)) return false;
        if (typeof ereignis.preventDefault === 'function') ereignis.preventDefault();
        if (typeof ereignis.stopPropagation === 'function') ereignis.stopPropagation();
        schliesse(doc);
        if (typeof sende === 'function') sende({ type: 'eyeterm_calibrate_cancel' });
        return true;
    }

    /** EyeTerm-Status: laeuft es nicht oder kalibriert es nicht, gehoert keine Ansicht hin. */
    function status(doc, msg) {
        if (!msg) return false;
        if (AUS.includes(msg.status)) return schliesse(doc);
        if (msg.status === 'running' && msg.kalibrierung_aktiv === false) return schliesse(doc);
        return false;
    }

    const api = { ID, aktiv, zeige, schliesse, escape, status };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.KalibrierAnsicht = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
