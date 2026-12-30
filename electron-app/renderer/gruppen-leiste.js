/**
 * The group Verwaltung in the page: one button in the tab strip, and below the strip the bar with the
 * tabs of its sub-pages (see ../verwaltung-gruppe.js; `space.gruppe` says which space belongs to it).
 *
 * A sub-page keeps the tab every external space has (id, class, data-space), it only lies in the bar.
 * So whatever hides a tab, marks it active or puts a task on it goes on as before, and the bar and
 * the group button follow what the tabs show: they are drawn anew on every change in the bar.
 *
 * The main process keeps the height of the bar free above the page of a sub-page (LEISTE_HOEHE).
 */
(function (root) {
    'use strict';

    const STYLE = `
#gruppen-leiste { position: fixed; left: 0; right: 0; top: 75px; height: 34px; z-index: 900;
  display: flex; align-items: center; gap: 4px; padding: 0 16px; box-sizing: border-box;
  overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
  background: #0f0d1a; border-bottom: 1px solid rgba(136, 102, 255, 0.25); }
#gruppen-leiste[hidden] { display: none; }
#gruppen-leiste .space-tab { flex-shrink: 0; height: 26px; padding: 0 12px; white-space: nowrap; }
/* the bar of an embedded page (space-bar.js) and the space sign top right move below this one */
body.gruppe-offen #space-bar { top: 109px; }
body.gruppe-offen #space-indicator { top: 114px; }
body.gruppe-offen.space-bar-open #space-indicator { top: 145px; }`;

    /**
     * What the group shows for its tabs ({ id, hidden, active, task }, in the order of the bar).
     * `zuletzt` is the sub-page that was open last; `ziel` is where a click on the group leads.
     */
    function bild(reiter, zuletzt) {
        const da = reiter.filter((r) => !r.hidden);
        const ziel = da.find((r) => r.id === zuletzt) || da[0];
        const mitTask = da.find((r) => r.task);
        return {
            sichtbar: da.length > 0,
            offen: da.some((r) => r.active),
            ziel: ziel ? ziel.id : '',
            task: mitTask ? mitTask.task : '',
        };
    }

    function create(doc, win) {
        const plaetze = new WeakMap(); // tab -> its place in the bar
        let knopf = null;
        let leiste = null;
        let zuletzt = '';

        const stand = () => Array.from(leiste.children, (tab) => ({
            id: tab.dataset.space, hidden: tab.hidden, active: tab.classList.contains('active'), task: tab.dataset.task || '',
        }));

        /** Style, bar and group button; made with the first sub-page. */
        function bauen(gruppe) {
            const style = doc.createElement('style');
            style.textContent = STYLE;
            doc.head.appendChild(style);

            leiste = doc.createElement('div');
            leiste.id = 'gruppen-leiste';
            leiste.hidden = true;
            leiste.setAttribute('role', 'navigation');
            leiste.setAttribute('aria-label', gruppe.label);
            doc.getElementById('space-nav').after(leiste);

            knopf = doc.createElement('button');
            knopf.type = 'button';
            knopf.id = 'gruppe-' + gruppe.id;
            knopf.className = 'gruppe-tab'; // not space-tab: those get `active` by their data-space
            knopf.title = gruppe.label;
            const icon = doc.createElement('span');
            icon.className = 'space-icon';
            icon.textContent = gruppe.icon;
            const label = doc.createElement('span');
            label.className = 'space-name';
            label.textContent = gruppe.label;
            knopf.append(icon, label);
            knopf.onclick = () => {
                const { ziel } = bild(stand(), zuletzt);
                if (ziel) win.spaceNavigator.switchSpace(ziel, { quelle: 'tab' });
            };
            doc.querySelector('.space-nav-tabs').append(knopf);

            if (typeof win.MutationObserver === 'function') {
                new win.MutationObserver(zeichnen).observe(leiste, {
                    childList: true, subtree: true, attributeFilter: ['class', 'hidden', 'data-task'],
                });
            }
        }

        const klasse = (el, name, an) => {
            if (el.classList.contains(name) !== an) el.classList[an ? 'add' : 'remove'](name);
        };

        /**
         * Brings button, bar and body to what the tabs show. Writes only what differs: the observer
         * sees the bar itself, and setting the same value again would call this once more, without end.
         */
        function zeichnen() {
            if (!leiste) return;
            const reiter = stand();
            const b = bild(reiter, zuletzt);
            if (b.offen) zuletzt = reiter.find((r) => r.active && !r.hidden).id;
            if (knopf.hidden === b.sichtbar) {
                knopf.hidden = !b.sichtbar;
                // as in space-switches.js: an inline important display wins against every stylesheet rule
                if (b.sichtbar) knopf.style.removeProperty('display');
                else knopf.style.setProperty('display', 'none', 'important');
            }
            klasse(knopf, 'active', b.offen);
            if ((knopf.dataset.task || '') !== b.task) {
                if (b.task) knopf.dataset.task = b.task;
                else delete knopf.dataset.task;
            }
            if (leiste.hidden === b.offen) leiste.hidden = !b.offen;
            klasse(doc.body, 'gruppe-offen', b.offen);
        }

        /** Takes the finished tab of a sub-page into the bar, at the place of its group entry. */
        function aufnehmen(space, tab) {
            if (!leiste) bauen(space.gruppe);
            const { platz } = space.gruppe;
            plaetze.set(tab, platz);
            const danach = Array.from(leiste.children).find((t) => plaetze.get(t) > platz);
            leiste.insertBefore(tab, danach || null);
            zeichnen();
        }

        return { aufnehmen, zeichnen };
    }

    // the one group of the page, made with its first sub-page
    let eine = null;
    const api = {
        bild,
        create,
        aufnehmen(space, tab) {
            if (!eine) eine = create(root.document, root);
            eine.aufnehmen(space, tab);
        },
        zeichnen() {
            if (eine) eine.zeichnen();
        },
    };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.VibeGruppen = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
