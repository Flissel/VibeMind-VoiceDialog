/**
 * The state machine of the tour through the open matters (the bell's "walk me through them").
 * Pure logic: no DOM, no timers. The caller draws the state and does the jumps; this only
 * decides which station is on, what is still waiting and where the way back leads.
 *
 * A station is { id, space, stelle, grund, art, erstellt }. The origin is whatever the caller
 * hands to start(); it comes back unchanged from beenden().
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) root.VibeTour = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    /** The tour order: no duplicates (by id), oldest first, ties broken by id. */
    function orderOf(list) {
        const seen = new Set();
        const unique = [];
        for (const item of list || []) {
            if (!item || seen.has(item.id)) continue;
            seen.add(item.id);
            unique.push(item);
        }
        return unique.sort((x, y) => {
            if (x.erstellt !== y.erstellt) return x.erstellt < y.erstellt ? -1 : 1;
            return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
        });
    }

    function createTour() {
        let aktiv = false;
        let origin = null;
        let current = null;   // the station on, or null once the tour is done
        let erledigt = false; // the station on was closed meanwhile
        let queue = [];       // stations still waiting
        let visited = 0;      // stations left for good
        let seen = new Set(); // ids that were on this tour, so stand() never adds them twice

        function state() {
            if (!aktiv) {
                return { aktiv: false, station: null, nummer: 0, gesamt: 0, erledigt: false, fertig: false };
            }
            const gesamt = visited + (current ? 1 : 0) + queue.length;
            return {
                aktiv: true,
                station: current,
                nummer: current ? visited + 1 : gesamt,
                gesamt,
                erledigt: current ? erledigt : false,
                fertig: current === null,
            };
        }

        /** Moves on to the next waiting station (or to the end of the tour). */
        function next() {
            current = queue.length ? queue.shift() : null;
            erledigt = false;
        }

        function reset() {
            aktiv = false;
            origin = null;
            current = null;
            erledigt = false;
            queue = [];
            visited = 0;
            seen = new Set();
        }

        function start(list, from) {
            const ordered = orderOf(list);
            if (!ordered.length) {
                reset();
                return state();
            }
            reset();
            aktiv = true;
            origin = from === undefined ? null : from;
            queue = ordered;
            seen = new Set(ordered.map((i) => i.id));
            next();
            return state();
        }

        function stand(list) {
            if (!aktiv) return state();
            const open = new Map(orderOf(list).map((i) => [i.id, i]));
            if (current) erledigt = !open.has(current.id);
            queue = queue.filter((i) => open.has(i.id));
            if (current) { // a new matter joins only while the tour is still running
                for (const item of open.values()) {
                    if (seen.has(item.id)) continue;
                    seen.add(item.id);
                    queue.push(item);
                }
            }
            return state();
        }

        function weiter() {
            if (!aktiv || !current) return state();
            visited += 1;
            next();
            return state();
        }

        function spaeter() {
            if (!aktiv || !current) return state();
            if (erledigt || !queue.length) return weiter();
            queue.push(current);
            next();
            return state();
        }

        function springe(id) {
            if (!aktiv) return state();
            const at = queue.findIndex((i) => i.id === id);
            if (at < 0) return state();
            const target = queue.splice(at, 1)[0];
            if (current) {
                if (erledigt) visited += 1;
                else queue.push(current); // left open: it waits at the end, like spaeter()
            }
            current = target;
            erledigt = false;
            return state();
        }

        function beenden() {
            if (!aktiv) return null;
            const back = origin;
            reset();
            return back;
        }

        function abbruch() {
            reset();
        }

        return { start, stand, weiter, spaeter, springe, beenden, abbruch, state };
    }

    return { orderOf, createTour };
});
