/**
 * Renderer side of the space switches (see ../space-switches.js): a space switched off loses its
 * tab and its place in the scene and is marked `hidden`, which navigateToSpace (multiverse.js)
 * and the click target (space-pick.js) respect. Its objects are kept, only taken out of the scene.
 *
 * With the sign-in on, the spaces a person does not get are hidden the same way (main process:
 * zugang-bereiche.js). Such a space can be taken away while the app runs (space_switches_changed);
 * a person standing in a hidden space is taken to the start space.
 *
 * Another brand (marke_geaendert) may grant more: then the external spaces the start did not describe
 * are added (external-spaces.js nachtragen), the switches are asked anew, and what is no longer hidden
 * comes back (zeigen): its tab, and its objects where they were in the scene.
 */
(function (root) {
    'use strict';

    function apply(app, doc, hidden) {
        const done = [];
        for (const id of hidden || []) {
            const space = app && app.spaces && app.spaces[id];
            if (!space) continue;
            const parts = space.group ? [space.group] : (space.objects || []);
            // where each part was, so that zeigen can put it back; noted once, not again for a hidden space
            if (!space.hidden) space.eltern = parts.filter((obj) => obj && obj.parent).map((obj) => [obj, obj.parent]);
            space.hidden = true;
            for (const obj of parts) if (obj && obj.parent) obj.parent.remove(obj);
            const tab = doc && doc.getElementById('tab-' + id);
            if (tab) {
                tab.hidden = true;
                tab.setAttribute('aria-hidden', 'true');
                // `hidden` alone loses against `.space-tab { display: flex }`; an inline important
                // display wins against every stylesheet rule.
                tab.style.setProperty('display', 'none', 'important');
            }
            done.push(id);
        }
        return done;
    }

    /** Shows hidden spaces again: tab, and the objects back where they were. Returns the ids shown. */
    function zeigen(app, doc, ids) {
        const done = [];
        for (const id of ids || []) {
            const space = app && app.spaces && app.spaces[id];
            if (!space || !space.hidden) continue;
            space.hidden = false;
            for (const [obj, parent] of Array.isArray(space.eltern) ? space.eltern : []) {
                if (obj && !obj.parent && parent && typeof parent.add === 'function') parent.add(obj);
            }
            space.eltern = null;
            const tab = doc && doc.getElementById('tab-' + id);
            if (tab) {
                tab.hidden = false;
                tab.removeAttribute('aria-hidden');
                tab.style.removeProperty('display');
            }
            done.push(id);
        }
        return done;
    }

    /** Brings the scene to exactly `hidden`: hides those, shows every other hidden space again. */
    function abgleichen(app, doc, hidden) {
        const weg = new Set(hidden || []);
        const versteckt = apply(app, doc, [...weg]);
        const wieder = Object.keys((app && app.spaces) || {}).filter((id) => app.spaces[id] && app.spaces[id].hidden && !weg.has(id));
        return { versteckt, gezeigt: zeigen(app, doc, wieder) };
    }

    /**
     * After a switch of the brand: first the external spaces the start did not describe (`extern`, the
     * renderer side of external-spaces.js), then the switches anew, then away from a space now hidden.
     */
    async function auffrischen({ bridge, app, doc, extern }) {
        if (!bridge || typeof bridge.getSpaceSwitches !== 'function') return;
        if (extern && typeof extern.nachtragen === 'function') {
            try {
                await extern.nachtragen();
            } catch (_) { /* the switches still follow */ }
        }
        const hidden = await bridge.getSpaceSwitches();
        abgleichen(app, doc, (Array.isArray(hidden) ? hidden : []).filter((id) => typeof id === 'string'));
        leave(app, await startSpace(bridge));
    }

    /** Leaves a hidden space for `start`. True when a move was started. */
    function leave(app, start) {
        const here = app && app.spaces && app.spaces[app.currentSpace];
        if (!here || !here.hidden || !start || start === app.currentSpace) return false;
        if (typeof app.navigateToSpace !== 'function') return false;
        return app.navigateToSpace(start, { quelle: 'anmeldung' }) !== false;
    }

    async function startSpace(bridge) {
        return bridge && bridge.getStartSpace ? bridge.getStartSpace() : '';
    }

    /** Spaces taken away while the app runs: hide them and leave the one the person stands in. */
    function listen(bridge) {
        if (!bridge || typeof bridge.onPythonMessage !== 'function') return;
        bridge.onPythonMessage((message) => {
            if (message && message.type === 'marke_geaendert') {
                auffrischen({ bridge, app: root.multiverseApp, doc: root.document, extern: root.VibeExternalSpaces })
                    .catch((err) => console.warn('[SpaceSwitches]', err));
                return;
            }
            if (!message || message.type !== 'space_switches_changed' || !Array.isArray(message.hidden)) return;
            apply(root.multiverseApp, root.document, message.hidden.filter((id) => typeof id === 'string'));
            leave(root.multiverseApp, typeof message.start === 'string' ? message.start : '');
        });
    }

    async function install() {
        const bridge = root.vibemind;
        if (!bridge || !bridge.getSpaceSwitches) return [];
        const hidden = await bridge.getSpaceSwitches();
        for (let i = 0; i < 100 && !(root.multiverseApp && root.multiverseApp.scene); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const done = apply(root.multiverseApp, root.document, hidden);
        leave(root.multiverseApp, await startSpace(bridge));
        listen(bridge);
        return done;
    }

    const api = { apply, zeigen, abgleichen, auffrischen, leave, install };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeSpaceSwitches = api;
        const start = () => install().catch((err) => console.warn('[SpaceSwitches]', err));
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
