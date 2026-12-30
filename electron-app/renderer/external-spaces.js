/**
 * Renderer side of the external spaces (see ../external-spaces.js).
 *
 * For every space the main process lists, this adds a tab to the navigation bar and a
 * place in the 3D scene: a standing gate in the colour of the space with its sign.
 * Arriving there shows the overlay, leaving hides it (hooks in multiverse.js look at
 * `space.external`).
 *
 * Custom spaces (ids "custom-…") may come, change or go while the app runs: the main process sends
 * `external_spaces_changed` with the new list, and only the custom entries of it are applied here.
 *
 * Another brand may grant spaces the start did not describe (they have no tab at all): nachtragen asks
 * for the list again and adds what is missing (called by space-switches.js on marke_geaendert).
 */
(function (root) {
    'use strict';

    /** The scene entry for one space; everything the rest of multiverse.js reads from `this.spaces[key]`. */
    function sceneEntry(THREE, space) {
        return {
            objects: [],
            position: new THREE.Vector3(space.position[0], space.position[1], space.position[2]),
            icon: space.icon,
            name: space.label,
            agent: space.agent,
            color: space.color,
            external: true,
            configured: space.configured,
        };
    }

    function signTexture(THREE, doc, space) {
        if (!doc || !doc.createElement) return null;
        const canvas = doc.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx) return null;
        const colour = '#' + space.color.toString(16).padStart(6, '0');
        const glow = ctx.createRadialGradient(128, 118, 10, 128, 118, 128);
        glow.addColorStop(0, colour + 'cc');
        glow.addColorStop(0.55, colour + '33');
        glow.addColorStop(1, colour + '00');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, 256, 256);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '96px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
        ctx.fillText(space.icon, 128, 104);
        ctx.font = '600 30px system-ui, "Segoe UI", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(space.label, 128, 196);
        return new THREE.CanvasTexture(canvas);
    }

    /** A standing gate: ring, glowing sign, small orbiting light, halo hull and base ring. */
    function buildGate(THREE, space, doc = root.document) {
        const group = new THREE.Group();
        group.position.set(space.position[0], space.position[1], space.position[2]);

        const ring = new THREE.Mesh(
            new THREE.TorusGeometry(1.5, 0.09, 16, 96),
            new THREE.MeshStandardMaterial({
                color: space.color, emissive: space.color, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.4,
            }),
        );
        ring.position.y = 1.7;
        ring.userData = { type: 'external-gate', space: space.id };

        const map = signTexture(THREE, doc, space);
        const sign = new THREE.Mesh(
            new THREE.CircleGeometry(1.42, 64),
            new THREE.MeshBasicMaterial({
                map, color: map ? 0xffffff : space.color, transparent: true, opacity: map ? 1 : 0.35,
                side: THREE.DoubleSide, depthWrite: false,
            }),
        );
        sign.position.y = 1.7;
        sign.userData = { type: 'external-sign', space: space.id };

        const hull = new THREE.Mesh(
            new THREE.IcosahedronGeometry(2.6, 2),
            new THREE.MeshBasicMaterial({ color: space.color, transparent: true, opacity: 0.07, side: THREE.BackSide }),
        );
        hull.position.y = 1.2;

        const base = new THREE.Mesh(
            new THREE.RingGeometry(2.5, 3, 32),
            new THREE.MeshBasicMaterial({ color: space.color, transparent: true, opacity: 0.3, side: THREE.DoubleSide }),
        );
        base.rotation.x = -Math.PI / 2;
        base.position.y = -2;

        group.add(ring, sign, hull, base);
        return { group, ring, sign };
    }

    /** True for a space that shows as a sub-page of a group (gruppen-leiste.js), not in the strip. */
    const istUnterseite = (space) => Boolean(space.gruppe && root.VibeGruppen);

    function addTab(doc, space, onClick) {
        if (doc.getElementById('tab-' + space.id)) return null;
        const tab = doc.createElement('button');
        tab.className = 'space-tab';
        tab.id = 'tab-' + space.id;
        tab.dataset.space = space.id;
        const name = istUnterseite(space) ? space.gruppe.seite : space.label;
        const icon = doc.createElement('span');
        icon.className = 'space-icon';
        icon.textContent = space.icon;
        const label = doc.createElement('span');
        label.className = 'space-name';
        label.textContent = name;
        tab.append(icon, label);
        tab.title = space.configured ? name : name + ' (keine Adresse hinterlegt)';
        tab.onclick = onClick;
        if (istUnterseite(space)) {
            root.VibeGruppen.aufnehmen(space, tab);
            return tab;
        }
        const tabs = Array.from(doc.querySelectorAll('.space-tab[data-space]'))
            .filter((other) => !(other.closest && other.closest('#gruppen-leiste')));
        if (!tabs.length) return null;
        tabs[tabs.length - 1].after(tab);
        return tab;
    }

    /** One space in the scene and the tab bar: scene entry, base model or gate, tab. */
    function addSpace(app, THREE, space) {
        if (app.spaces[space.id]) return null;
        const entry = sceneEntry(THREE, space);
        // A space with its own base model (space-models.js) shows it; the others keep the gate.
        const model = root.VibeSpaceModels ? root.VibeSpaceModels.build(THREE, space) : null;
        const gate = model ? null : buildGate(THREE, space);
        entry.group = model ? model.group : gate.group;
        entry.gate = gate;
        entry.model = model;
        entry.objects.push(entry.group);
        app.spaces[space.id] = entry;
        app.scene.add(entry.group);
        if (root.VibeSceneKit) root.VibeSceneKit.polishObject(THREE, entry.group);
        const options = istUnterseite(space) ? { quick: true, quelle: 'unterseite' } : { quelle: 'tab' };
        addTab(root.document, space, () => {
            if (root.spaceNavigator) root.spaceNavigator.switchSpace(space.id, options);
            else app.navigateToSpace(space.id, options);
        });
        return entry;
    }

    /** Frees what the GPU keeps for a group; never throws. */
    function disposeGroup(entry) {
        try {
            if (entry.model && typeof entry.model.dispose === 'function') { entry.model.dispose(); return; }
            if (!entry.group || typeof entry.group.traverse !== 'function') return;
            entry.group.traverse((object) => {
                try {
                    if (object.geometry && object.geometry.dispose) object.geometry.dispose();
                    const materials = Array.isArray(object.material) ? object.material : (object.material ? [object.material] : []);
                    for (const material of materials) {
                        if (material.map && material.map.dispose) material.map.dispose();
                        if (material.dispose) material.dispose();
                    }
                } catch (_) { /* a part that cannot be freed stays to the garbage collector */ }
            });
        } catch (_) { /* as above */ }
    }

    /** Takes a space out again: its tab, its group in the scene (freed) and its scene entry. */
    function removeSpace(app, id) {
        for (const tab of root.document.querySelectorAll('.space-tab[data-space]')) {
            if (tab.dataset.space === id) tab.remove();
        }
        const entry = app.spaces[id];
        if (!entry) return;
        if (entry.group && app.scene) app.scene.remove(entry.group);
        disposeGroup(entry);
        delete app.spaces[id];
    }

    // ---- custom spaces while the app runs (main process: external_spaces_changed) ----

    const CUSTOM_ID = /^custom-[a-z0-9-]{1,33}$/;
    const MAX_CUSTOM = 3;
    const state = { app: null, THREE: null, list: [], installed: false, pending: null, listening: false };

    const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
    const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

    /** A custom space from the message, rebuilt field by field, or null when anything is off. */
    function checkCustom(raw) {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !CUSTOM_ID.test(raw.id)) return null;
        if (!isText(raw.label, 80) || !isText(raw.icon, 8)) return null;
        if (!Number.isInteger(raw.color) || raw.color < 0 || raw.color > 0xffffff) return null;
        if (!Array.isArray(raw.position) || raw.position.length !== 3 || !raw.position.every(isNumber)) return null;
        return {
            id: raw.id, label: raw.label, icon: raw.icon, color: raw.color, position: raw.position.slice(),
            agent: { name: raw.label, slug: raw.id, role: 'Custom Space' }, configured: raw.configured === true,
        };
    }

    const sameSpace = (a, b) => a.label === b.label && a.icon === b.icon && a.color === b.color
        && a.configured === b.configured && a.position.every((value, i) => value === b.position[i]);

    const isHere = (app, id) => app.currentSpace === id || root.currentSpace === id;

    function toIdeas(app) {
        if (root.spaceNavigator) root.spaceNavigator.switchSpace('ideas', { quelle: 'space-entfernt' });
        else if (app.navigateToSpace) app.navigateToSpace('ideas', { quelle: 'space-entfernt' });
    }

    /** How long a move to a removed space is waited for (a gate click, voice or a task started it). */
    const ARRIVAL_WAIT_MS = 5000;

    /**
     * A move to the removed space may be under way: currentSpace changes only on arrival. Listens
     * once, for at most ARRIVAL_WAIT_MS, and sends the person on to ideas if they arrive there and
     * the space is still gone.
     */
    function watchArrival(app, id) {
        if (typeof root.addEventListener !== 'function' || typeof root.removeEventListener !== 'function') return;
        let timer = null;
        const stop = () => {
            root.removeEventListener('vibemind:space-arrived', onArrive);
            if (timer !== null && typeof root.clearTimeout === 'function') root.clearTimeout(timer);
            timer = null;
        };
        const onArrive = (event) => {
            const space = event && event.detail ? event.detail.space : '';
            if (space !== id) return;
            stop();
            if (!app.spaces[id]) toIdeas(app);
        };
        root.addEventListener('vibemind:space-arrived', onArrive);
        if (typeof root.setTimeout === 'function') timer = root.setTimeout(stop, ARRIVAL_WAIT_MS);
    }

    const tabOf = (id) => {
        for (const tab of root.document.querySelectorAll('.space-tab[data-space]')) if (tab.dataset.space === id) return tab;
        return null;
    };

    /** Brings the custom spaces of the scene to the list of the message; other ids stay as they are. */
    function applyChange(message) {
        const app = state.app;
        if (!app || !Array.isArray(message.spaces)) return;
        const next = new Map();
        for (const raw of message.spaces) {
            const space = checkCustom(raw);
            if (space && !next.has(space.id) && next.size < MAX_CUSTOM) next.set(space.id, space);
        }
        const known = new Map(state.list.filter((space) => CUSTOM_ID.test(space.id)).map((space) => [space.id, space]));
        for (const id of known.keys()) {
            if (next.has(id)) continue;
            // first away from it, so nobody is left in front of a space that is gone
            if (isHere(app, id)) toIdeas(app);
            removeSpace(app, id);
            watchArrival(app, id);
            state.list = state.list.filter((space) => space.id !== id);
        }
        for (const [id, space] of next) {
            const old = known.get(id);
            if (old && sameSpace(old, space)) continue;
            if (!old && app.spaces[id]) continue; // not ours to replace
            // a rebuilt tab goes where the old one was, not to the end of the strip
            const oldTab = old ? tabOf(id) : null;
            const marker = oldTab ? root.document.createElement('span') : null;
            if (marker) oldTab.after(marker);
            if (old) removeSpace(app, id);
            addSpace(app, state.THREE, space);
            const tab = tabOf(id);
            if (marker) {
                if (tab) marker.after(tab);
                marker.remove();
            }
            if (tab && isHere(app, id)) {
                tab.classList.add('active');
                if (old && root.spaceNavigator && typeof root.spaceNavigator.syncSpace === 'function') root.spaceNavigator.syncSpace(id);
            }
            state.list = state.list.filter((entry) => entry.id !== id).concat(space);
        }
    }

    /** Listens once for changes of the custom spaces; one that comes before install waits for it. */
    function listen() {
        const bridge = root.vibemind;
        if (state.listening || !bridge || typeof bridge.onPythonMessage !== 'function') return;
        state.listening = true;
        bridge.onPythonMessage((message) => {
            if (!message || message.type !== 'external_spaces_changed') return;
            if (state.installed) applyChange(message);
            else state.pending = message; // the latest list is all that counts
        });
    }

    /**
     * Adds the spaces of the current list that the scene does not have yet (a wider brand). Spaces already
     * there stay as they are; showing a hidden one again is space-switches.js's part. Returns the ids added.
     */
    async function nachtragen() {
        const bridge = root.vibemind;
        if (!state.installed || !bridge || typeof bridge.getExternalSpaces !== 'function') return [];
        const list = await bridge.getExternalSpaces();
        const added = [];
        for (const space of Array.isArray(list) ? list : []) {
            if (!space || typeof space.id !== 'string' || state.app.spaces[space.id]) continue;
            if (!addSpace(state.app, state.THREE, space)) continue;
            state.list = state.list.filter((entry) => entry.id !== space.id).concat(space);
            added.push(space.id);
        }
        return added;
    }

    async function install() {
        const bridge = root.vibemind;
        if (!bridge || !bridge.getExternalSpaces) return [];
        const list = await bridge.getExternalSpaces();
        // Wait for the scene: this script may run before the app object exists.
        for (let i = 0; i < 100 && !(root.multiverseApp && root.multiverseApp.scene); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const app = root.multiverseApp;
        if (!app || !app.scene) return [];
        const THREE = root.THREE;
        for (const space of list) addSpace(app, THREE, space);
        state.app = app;
        state.THREE = THREE;
        state.list = list.slice();
        state.installed = true;
        if (state.pending) {
            const message = state.pending;
            state.pending = null;
            applyChange(message);
        }
        // The gates turn slowly towards nothing in particular; a small sign of life. The list is
        // the current one: custom spaces come and go while the app runs.
        const turn = () => {
            root.requestAnimationFrame(turn);
            const t = app.clock ? app.clock.elapsedTime : 0;
            for (const space of state.list) {
                const entry = app.spaces[space.id];
                const gate = entry && entry.gate;
                if (gate) gate.ring.rotation.y = gate.sign.rotation.y = Math.sin(t * 0.25 + space.position[0]) * 0.5;
                else if (entry && entry.model) entry.model.tick(t);
            }
        };
        turn();
        return list;
    }

    const api = { sceneEntry, buildGate, addTab, addSpace, removeSpace, nachtragen, install };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeExternalSpaces = api;
        listen();
        const start = () => install().catch((err) => console.warn('[ExternalSpaces]', err));
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
