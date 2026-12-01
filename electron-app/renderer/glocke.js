/**
 * The bell and the tour bar in the title bar. The bell shows how many open matters wait for the
 * person; it never moves anyone by itself. A click starts a tour (tour.js): the bar leads station by
 * station to the space (or bubble) of each matter. The tour only changes the place; it never clicks
 * or types inside a page.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) {
        root.VibeGlocke = api.install(root, root.document);
    }
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const NEW_MS = 1500;
    const MAX_SHOWN = 99;
    const RECHECK_MS = 1000;
    const MAX_TRIES = 30;
    const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

    /** What the bell says: the number (99+ at most) and a title that doubles as its aria-label. */
    function bellView(count) {
        if (!count) return { text: '', title: 'Nichts wartet auf dich', leer: true };
        return {
            text: count > MAX_SHOWN ? MAX_SHOWN + '+' : String(count),
            title: count === 1 ? '1 Anliegen wartet auf dich' : count + ' Anliegen warten auf dich',
            leer: false,
        };
    }

    /** What the bar says for a tour state; a button label of null means the button is not there. */
    function barView(state, nameOf) {
        if (!state || !state.aktiv) return { hidden: true, text: '', weiter: null, spaeter: null, beenden: null };
        if (state.fertig) return { hidden: false, text: 'Alles erledigt', weiter: null, spaeter: null, beenden: 'Zurück' };
        const station = state.station || {};
        const name = nameOf ? nameOf(station.space) : station.space;
        const head = 'Tour ' + state.nummer + '/' + state.gesamt + ' · ' + name + ': ';
        if (state.erledigt) return { hidden: false, text: head + 'Erledigt', weiter: 'Weiter', spaeter: null, beenden: 'Beenden' };
        return { hidden: false, text: head + station.grund, weiter: 'Weiter', spaeter: 'Später', beenden: 'Beenden' };
    }

    /**
     * The items as the main process should have checked them (anliegen.js); the renderer checks
     * again and drops the rest: a plain id, a string space and reason, a stelle that is null or an object.
     */
    function checkedOf(list) {
        if (!Array.isArray(list)) return [];
        return list.filter((item) => item && typeof item === 'object'
            && typeof item.id === 'string' && ID_PATTERN.test(item.id)
            && typeof item.space === 'string' && typeof item.grund === 'string'
            && (item.stelle === null || (typeof item.stelle === 'object' && !Array.isArray(item.stelle))));
    }

    /** Only matters whose space the app has (as its own key) and shows. */
    function reachableOf(list, app) {
        const spaces = app && app.spaces ? app.spaces : null;
        if (!spaces || !Array.isArray(list)) return [];
        return list.filter((item) => item && typeof item.space === 'string'
            && Object.prototype.hasOwnProperty.call(spaces, item.space)
            && spaces[item.space] && !spaces[item.space].hidden);
    }

    /**
     * An overlay that handles Esc itself is open, recognised by the condition of its own handler:
     * the card reader (card-view.js), the format panel (format-renderer.js), the exploration dialog
     * (exploration_dialog.js). Not the game console (multiverse.js): it is open by default, and its
     * Esc only clears its own text field, where the tour's Esc does nothing anyway.
     */
    function overlayOpen(doc) {
        if (!doc) return false;
        const find = (sel) => (typeof doc.querySelector === 'function' ? doc.querySelector(sel) : null);
        if (find('.kv-reader:not([hidden])')) return true;
        const format = typeof doc.getElementById === 'function' ? doc.getElementById('format-card') : null;
        if (format && format.style && format.style.display === 'flex') return true;
        return !!find('#exploration-dialog:not(.hidden)');
    }

    function install(win, doc) {
        const Tour = win.VibeTour || (typeof require === 'function' ? require('./tour') : null);
        if (!Tour) return null;
        const tour = Tour.createTour();
        let all = [];          // everything the main process reported
        let reachable = [];    // the part the app can show
        let known = new Set(); // ids the bell has seen
        let heading = null;    // the space the tour moved to last
        let asked = new Set(); // every space the tour moved to since the last arrival that settled
        let newTimer = null;
        let recheckTimer = null;
        let tries = 0;
        let bell = null;
        let badge = null;
        let bar = null;
        let label = null;
        const buttons = {};

        function nameOf(space) {
            const nav = win.spaceNavigator;
            return nav && nav.displayName ? nav.displayName(space) : space;
        }

        function make(tag, id, className) {
            const el = doc.createElement(tag);
            if (id) el.id = id;
            if (className) el.className = className;
            if (tag === 'button') el.type = 'button';
            return el;
        }

        function build() {
            const minimize = doc.getElementById('minimize-btn');
            if (minimize && minimize.parentNode) {
                bell = make('button', 'glocke', 'glocke');
                const icon = make('span', null, 'glocke-icon');
                icon.textContent = '\u{1F514}';
                badge = make('span', 'glocke-zahl', 'glocke-zahl');
                bell.appendChild(icon);
                bell.appendChild(badge);
                minimize.parentNode.insertBefore(bell, minimize);
                bell.addEventListener('click', onBell);
            }
            const anchor = doc.getElementById('titlebar-space');
            if (anchor && anchor.parentNode) {
                bar = make('div', 'tour-leiste', 'tour-leiste');
                bar.hidden = true;
                label = make('span', 'tour-text', 'tour-text');
                bar.appendChild(label);
                for (const key of ['weiter', 'spaeter', 'beenden']) {
                    buttons[key] = make('button', 'tour-' + key, 'tour-knopf');
                    bar.appendChild(buttons[key]);
                }
                anchor.parentNode.insertBefore(bar, anchor.nextSibling);
                buttons.weiter.addEventListener('click', () => { tour.weiter(); afterStep(); });
                buttons.spaeter.addEventListener('click', () => { tour.spaeter(); afterStep(); });
                buttons.beenden.addEventListener('click', end);
            }
        }

        function renderBell() {
            if (!bell) return;
            const view = bellView(reachable.length);
            badge.textContent = view.text;
            bell.title = view.title;
            bell.setAttribute('aria-label', view.title);
            if (view.leer) bell.setAttribute('data-leer', '');
            else if (bell.removeAttribute) bell.removeAttribute('data-leer');
        }

        function renderBar() {
            if (!bar) return;
            const view = barView(tour.state(), nameOf);
            bar.hidden = view.hidden;
            label.textContent = view.text;
            label.title = view.text;
            for (const key of ['weiter', 'spaeter', 'beenden']) {
                buttons[key].hidden = view[key] === null;
                if (view[key] !== null) buttons[key].textContent = view[key];
            }
        }

        function render() {
            renderBell();
            renderBar();
        }

        /**
         * Derives what the app can show from the last full list. Runs on every stand, every arrival and
         * every bell click: external spaces join the scene late, so the same list can count more later.
         */
        function refresh() {
            const next = reachableOf(all, win.multiverseApp);
            const same = next.length === reachable.length && next.every((item, i) => item.id === reachable[i].id);
            let fresh = false;
            for (const item of next) {
                if (!known.has(item.id)) { known.add(item.id); fresh = true; }
            }
            reachable = next;
            if (!same) tour.stand(reachable);
            render();
            if (fresh && bell) {
                bell.classList.add('neu');
                if (newTimer) win.clearTimeout(newTimer);
                newTimer = win.setTimeout(() => { newTimer = null; bell.classList.remove('neu'); }, NEW_MS);
            }
            scheduleRecheck();
        }

        /** While some matter has no space in the scene yet: look again every second, a bounded number of times. */
        function scheduleRecheck() {
            if (recheckTimer || tries >= MAX_TRIES || all.length === reachable.length) return;
            recheckTimer = win.setTimeout(() => { recheckTimer = null; tries += 1; refresh(); }, RECHECK_MS);
        }

        function stand(items) {
            all = checkedOf(items);
            if (recheckTimer) { win.clearTimeout(recheckTimer); recheckTimer = null; }
            tries = 0;
            refresh();
        }

        function follower() {
            return win.VibeResultTarget && win.VibeResultTarget.create ? win.VibeResultTarget.create(win, doc) : null;
        }
        let target = null;

        function switchTo(space) {
            if (win.spaceNavigator && win.spaceNavigator.switchSpace) win.spaceNavigator.switchSpace(space, { quelle: 'tour', quick: true });
            else if (win.multiverseApp && win.multiverseApp.navigateToSpace) win.multiverseApp.navigateToSpace(space, { quelle: 'tour', quick: true });
        }

        /**
         * Every move of the tour takes the one way of result-target.js: a new place replaces the one on
         * the way, so a bubble still looked for cannot pull the person back later. Without that way (or
         * for a place it does not take) a plain switch; a place still on the way is then settled where
         * the scene is now, so it pulls no one back either.
         */
        function move(space, bubbleId, nodeId) {
            if (!target) target = follower();
            if (target && target.follow({ space, bubble_id: bubbleId || null, node_id: nodeId || null }, { quick: true })) return;
            const app = win.multiverseApp;
            if (target && target.pending && target.pending() && app && app.currentSpace) target.follow({ space: app.currentSpace }, { quick: true });
            switchTo(space);
        }

        function goTo(item) {
            if (!item) return;
            heading = item.space;
            asked.add(item.space);
            if (win.vibemind && win.vibemind.anliegenGesehen) {
                const seen = win.vibemind.anliegenGesehen(item.id);
                if (seen && typeof seen.catch === 'function') seen.catch(() => {});
            }
            const stelle = item.stelle || null;
            if (stelle && stelle.bubble_id) {
                move(item.space, stelle.bubble_id, stelle.node_id);
            } else {
                if (stelle && stelle.pfad && win.vibemind && win.vibemind.externalSpacePath) {
                    win.vibemind.externalSpacePath(item.space, stelle.pfad);
                }
                move(item.space);
            }
            if (win.VibeJumpBack && win.VibeJumpBack.hide) win.VibeJumpBack.hide();
        }

        function afterStep() {
            render();
            goTo(tour.state().station);
        }

        /** The way back: the origin's space, its bubble if it was in one, else out of a bubble the tour opened. */
        function end() {
            if (!tour.state().aktiv) return;
            const origin = tour.beenden();
            heading = null;
            asked = new Set();
            render();
            if (!origin || !origin.space) return;
            if (origin.bubble_id) { move(origin.space, origin.bubble_id); return; }
            move(origin.space);
            const app = win.multiverseApp;
            if (app && app.isInsideBubble && app.currentSpace === origin.space) {
                const nav = win.bubbleNavigation;
                if (nav && typeof nav.exitSpace === 'function') nav.exitSpace(false, 'tour');
                else if (typeof app.exitBubbleWithAnimation === 'function') app.exitBubbleWithAnimation();
            }
        }

        function onBell() {
            if (tour.state().aktiv) return;
            refresh();
            if (!reachable.length) return;
            const app = win.multiverseApp || {};
            const inside = !!app.isInsideBubble && win.spaceCanvas && win.spaceCanvas.bubbleId != null;
            const state = tour.start(reachable, {
                space: win.currentSpace,
                bubble_id: inside ? String(win.spaceCanvas.bubbleId) : null,
            });
            render();
            goTo(state.station);
        }

        if (typeof win.addEventListener === 'function') {
            win.addEventListener('vibemind:space-arrived', (event) => {
                const space = event && event.detail ? event.detail.space : '';
                const state = tour.state();
                if (state.aktiv && space) {
                    if (space === heading) asked = new Set();
                    else if (!asked.has(space) && !(state.station && state.station.space === space)) {
                        // a place chosen by hand: the tour ends there, and nothing on the way pulls back
                        tour.abbruch();
                        heading = null;
                        asked = new Set();
                        move(space);
                    }
                }
                refresh();
            });
            // Capture on the window: runs before the scene's own Esc (multiverse.js), which would leave the bubble.
            win.addEventListener('keydown', (event) => {
                if (!event || event.key !== 'Escape' || !tour.state().aktiv) return;
                const t = event.target;
                const tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
                if (tag === 'input' || tag === 'textarea' || (t && t.isContentEditable)) return;
                if (overlayOpen(doc)) return;   // Esc closes that overlay first, not the tour
                if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
                if (typeof event.preventDefault === 'function') event.preventDefault();
                end();
            }, true);
        }

        build();
        render();
        const vm = win.vibemind;
        if (vm && vm.anliegenStand) {
            Promise.resolve(vm.anliegenStand()).then((items) => stand(items), () => {});
        }
        if (vm && vm.onPythonMessage) {
            vm.onPythonMessage((msg) => {
                if (msg && msg.type === 'anliegen_stand') stand(msg.anliegen);
            });
        }

        return { stand, tour };
    }

    return { bellView, barView, checkedOf, reachableOf, overlayOpen, install, NEW_MS };
});
