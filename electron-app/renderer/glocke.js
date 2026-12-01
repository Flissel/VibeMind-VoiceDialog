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

    /** Only matters whose space the app has and shows. */
    function reachableOf(list, app) {
        const spaces = app && app.spaces ? app.spaces : null;
        if (!spaces || !Array.isArray(list)) return [];
        return list.filter((item) => item && spaces[item.space] && !spaces[item.space].hidden);
    }

    function install(win, doc) {
        const Tour = win.VibeTour || require('./tour');
        const tour = Tour.createTour();
        let all = [];          // everything the main process reported
        let reachable = [];    // the part the app can show
        let known = new Set(); // ids the bell has seen
        let heading = null;    // the space the tour itself is moving to; its arrival is not a detour
        let newTimer = null;
        let recheckTimer = null;
        let tries = 0;
        let bell = null;
        let badge = null;
        let list = null;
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
                list = make('div', 'glocke-liste', 'glocke-liste');
                list.hidden = true;
                minimize.parentNode.insertBefore(list, minimize);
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

        function closeList() {
            if (list) list.hidden = true;
        }

        function render() {
            renderBell();
            renderBar();
            if (!tour.state().aktiv) closeList();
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
            all = Array.isArray(items) ? items : [];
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

        function followOrSwitch(space, bubbleId, nodeId) {
            if (!target) target = follower();
            if (target && target.follow({ space, bubble_id: bubbleId, node_id: nodeId }, { quick: true })) return;
            switchTo(space);
        }

        function goTo(item) {
            if (!item) return;
            heading = item.space;
            if (win.vibemind && win.vibemind.anliegenGesehen) {
                const seen = win.vibemind.anliegenGesehen(item.id);
                if (seen && typeof seen.catch === 'function') seen.catch(() => {});
            }
            const stelle = item.stelle || null;
            if (stelle && stelle.bubble_id) {
                followOrSwitch(item.space, stelle.bubble_id, stelle.node_id === undefined ? null : stelle.node_id);
            } else {
                if (stelle && stelle.pfad && win.vibemind && win.vibemind.externalSpacePath) {
                    win.vibemind.externalSpacePath(item.space, stelle.pfad);
                }
                if (stelle || win.currentSpace !== item.space) switchTo(item.space);
            }
            if (win.VibeJumpBack && win.VibeJumpBack.hide) win.VibeJumpBack.hide();
        }

        function afterStep() {
            render();
            closeList();
            goTo(tour.state().station);
        }

        function end() {
            if (!tour.state().aktiv) return;
            const origin = tour.beenden();
            render();
            if (!origin || !origin.space) return;
            heading = origin.space;
            if (origin.bubble_id) followOrSwitch(origin.space, origin.bubble_id, null);
            else switchTo(origin.space);
        }

        function openList() {
            if (!list) return;
            list.textContent = '';
            for (const item of reachable) {
                const row = make('button', null, 'glocke-zeile');
                row.textContent = nameOf(item.space) + ': ' + item.grund;
                row.addEventListener('click', () => {
                    const state = tour.springe(item.id);
                    render();
                    closeList();
                    if (state.station && state.station.id === item.id) goTo(state.station);
                });
                list.appendChild(row);
            }
            list.hidden = false;
        }

        function onBell() {
            if (tour.state().aktiv) {
                if (list && list.hidden) openList();
                else closeList();
                return;
            }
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
                if (state.aktiv && space && space !== heading && !(state.station && state.station.space === space)) {
                    tour.abbruch();
                    heading = null;
                }
                refresh();
            });
        }
        if (typeof doc.addEventListener === 'function') {
            doc.addEventListener('keydown', (event) => {
                if (!event || event.key !== 'Escape' || !tour.state().aktiv) return;
                const t = event.target;
                const tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
                if (tag === 'input' || tag === 'textarea' || (t && t.isContentEditable)) return;
                end();
            });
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

    return { bellView, barView, reachableOf, install, NEW_MS };
});
