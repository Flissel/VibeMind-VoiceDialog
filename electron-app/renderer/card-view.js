/**
 * Karten im Ideas-Canvas: lesbar zugeklappt, gross aufgeklappt.
 *
 * Die Regeln, was eine Karte zeigt, sind die der Kartenansicht im Ideas-Space
 * (spaces/ideas/KARTEN.md, Funktionen _card_short/_card_read). Die Huelle liest
 * canvas_nodes direkt, darum stehen sie hier noch einmal; card-view.test.js
 * prueft sie gegen dieselben Beispiele wie test_kartenansicht.py.
 *
 * Regel: nichts Technisches in dem, was ein Mensch liest (keine Feldnamen,
 * kein rohes Markdown oder JSON, keine Kennungen).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.CardView = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const FORMAT_NAMES = {
        note: 'Notiz', table: 'Tabelle', action_list: 'Aufgabenliste', pros_cons: 'Pro und Contra',
        hierarchy: 'Gliederung', technical_specs: 'Anforderungen', kanban: 'Kanban', mindmap: 'Mindmap',
        swot: 'SWOT-Analyse', user_story: 'Nutzergeschichten', flowchart: 'Ablauf',
        comparison_table: 'Vergleich', research: 'Recherche',
        zusammenfassung: 'Zusammenfassung', white_paper: 'White Paper',
        prototyp: 'Prototyp', konzept: 'Konzept', video: 'Video', dokument: 'Dokument',
    };
    // Dokument-Karten (idea_document): node_type "dokument", die Art steht in metadata.art.
    const DOCUMENT_KINDS = new Set(['zusammenfassung', 'white_paper']);
    // Verweis-Karten (idea_prototyp, idea_verweis): Art -> der Dienst, in dem das Ergebnis liegt.
    const REFERENCE_KINDS = new Map([['prototyp', 'entwurf'], ['konzept', 'rowboat'], ['video', 'werkbank']]);
    const STATE_TEXTS = new Map([['laeuft', 'läuft'], ['wartet', 'wartet'], ['fertig', 'fertig'],
        ['abgebrochen', 'abgebrochen'], ['fehler', 'Fehler'], ['unbekannt', 'unbekannt']]);
    const GRUND_CHARS = 200;
    const STATE_ALIASES = new Map([['baut', 'laeuft']]);   // das Wort des Entwurfsdienstes, so gespeichert
    const FORMAT_ALIASES = { pros_cons_table: 'pros_cons' };
    // Vorlagentext der alten Formatier-Agenten: sieht aus wie Inhalt, sagt aber nichts.
    const TEMPLATE_TEXTS = new Set([
        'Konkrete Anforderung', 'Betroffene Komponente', 'Was analysiert wird', 'Technische Spezifikation',
        'Gesamtbewertung der aktuellen Situation', 'SWOT Analyse', 'Mind Map', 'User Stories', 'Gliederung',
    ]);
    const CARD_LINES = 3;          // so viele Zeilen zeigt die Karte zugeklappt
    const CARD_LINE_CHARS = 120;   // so lang darf eine Zeile auf der Karte sein
    // (Art der Kante, liegt die gelesene Karte am Anfang?) -> was die andere Karte fuer sie ist.
    const EDGE_NAMES = {
        'parent_child|true': 'Unterpunkt', 'parent_child|false': 'Oberpunkt',
        'expanded_from|true': 'Weiterentwicklung', 'expanded_from|false': 'Ausgangspunkt',
    };
    const MD_PREFIX = /^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/;  // Nummern bleiben: sie tragen die Reihenfolge
    const MD_MARKS = /(\*\*|__|`|~~)/g;
    const MD_HEADING = /^(#{1,6})\s+(.*)$/;
    // Wiki form, as it stands in the data: "== Titel ==" (== is the first level below the title)
    const WIKI_HEADING = /^(={1,7})\s*([^=].*?)\s*\1$/;

    /** A heading in Markdown or wiki form: its level (1 = top) and text, or null. */
    function headingOf(line) {
        const md = MD_HEADING.exec(line);
        if (md) return { level: md[1].length, text: md[2] };
        const wiki = WIKI_HEADING.exec(line);
        if (wiki) return { level: Math.min(Math.max(wiki[1].length - 1, 1), 6), text: wiki[2] };
        return null;
    }
    const RESEARCH_TITLE = /^Research:\s*(.*?)\s*(\d{4})-(\d{2})-(\d{2})(?:\s+[\d:]+)?\s*$/;
    const SUMMARY_HEAD = /summary|zusammenfassung|kurzfassung|fazit/i;
    const RULE_CHARS = new Set('-|: =*_');

    const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    const isText = (value) => typeof value === 'string';
    const chars = (text) => Array.from(text);
    const words = (text) => text.split(/\s+/).filter(Boolean).join(' ');
    const items = (value) => (Array.isArray(value) ? value : []);

    /** Eine Zeile aus der Datenbank, wie immer sie ankam (Eintritt, Abfrage, Echtzeit). */
    function rowOf(node) {
        if (!isMap(node)) return {};
        const content = node.content;
        const parsed = (value) => {
            if (!isText(value)) return value;
            try { return JSON.parse(value); } catch (_) { return null; }
        };
        const structured = parsed(node.content_json);
        const previous = parsed(node.previous_content_json);
        return {
            id: node.id != null ? String(node.id) : (node.db_id != null ? String(node.db_id) : null),
            title: isText(node.title) ? node.title : (isMap(content) && isText(content.title) ? content.title : null),
            content: isText(content) ? content : (isMap(content) && isText(content.text) ? content.text : null),
            node_type: node.node_type || node.type || null,
            content_json: structured === undefined ? null : structured,
            // what the card held before it was formatted: the Brain's format writes only text (often just the title)
            previous_content_json: isMap(previous) ? previous : null,
            format_schema: node.format_schema || null,
            metadata: isMap(node.metadata) ? node.metadata : {},
            // where the card lies on the canvas: grouping puts a group under its heading card (same x)
            x: Number.isFinite(Number(node.x ?? (isMap(node.position) ? node.position.x : NaN))) ? Number(node.x ?? node.position.x) : null,
            y: Number.isFinite(Number(node.y ?? (isMap(node.position) ? node.position.y : NaN))) ? Number(node.y ?? node.position.y) : null,
        };
    }

    /** A heading card that grouping by theme laid above a column (metadata.gruppen_kopf). */
    function isGroupHead(row) {
        return isMap(row) && isMap(row.metadata) && row.metadata.gruppen_kopf === true;
    }

    /**
     * The cards in the order of their groups: each heading, then the cards of its column (same x,
     * top to bottom), then the cards in no group. Without headings the order stays as it is.
     * Returns [{ head, cards }]; head is null for the cards in no group.
     */
    function grouped(rows) {
        const heads = rows.filter(isGroupHead).filter((h) => h.x !== null)
            .sort((a, b) => a.x - b.x);
        if (!heads.length) return [{ head: null, cards: rows.filter((r) => !isGroupHead(r)) }];
        const taken = new Set();
        const groups = heads.map((head) => {
            const cards = rows.filter((r) => !isGroupHead(r) && r.x === head.x && (r.y === null || head.y === null || r.y > head.y))
                .sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
            cards.forEach((c) => taken.add(c.id));
            return { head, cards };
        });
        const rest = rows.filter((r) => !isGroupHead(r) && !taken.has(r.id));
        if (rest.length) groups.push({ head: null, cards: rest });
        return groups;
    }

    /** 'prototyp', 'konzept' oder 'video' einer Verweis-Karte, sonst null. */
    function referenceKind(row) {
        const art = isMap(row) && row.node_type === 'dokument' && isMap(row.metadata) ? row.metadata.art : null;
        return REFERENCE_KINDS.has(art) ? art : null;
    }

    /** "23.12. 16:05" in Ortszeit aus einem ISO-Zeitpunkt mit Uhrzeit; alles andere ergibt null. */
    function localTime(value) {
        if (!isText(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
        const at = new Date(value);
        if (Number.isNaN(at.getTime())) return null;
        const two = (n) => String(n).padStart(2, '0');
        return `${two(at.getDate())}.${two(at.getMonth() + 1)}. ${two(at.getHours())}:${two(at.getMinutes())}`;
    }

    /** Warum ein Prototyp scheiterte (metadata.fehler), eine Zeile, hoechstens GRUND_CHARS Zeichen; sonst ''. */
    function failureOf(stand, value) {
        if ((stand !== 'fehler' && stand !== 'abgebrochen') || !isText(value)) return '';
        const text = words(value);
        return chars(text).length > GRUND_CHARS ? chars(text).slice(0, GRUND_CHARS - 1).join('').trimEnd() + '…' : text;
    }

    /**
     * Was eine Verweis-Karte ueber ihr Ergebnis sagt: { dienst, kennung, stand, standText, fassung, am }, sonst null.
     * Ein gescheiterter Prototyp nennt dazu den Satz des Dienstes: { grund }.
     * Die Kartendaten koennen jede Form haben; was nicht passt, ist null, ein fremder Stand 'unbekannt'.
     * Ob die Kennung wirklich taugt, prueft der Hauptprozess (ergebnis-oeffnen.js).
     */
    function verweisOf(row) {
        const art = referenceKind(row);
        if (!art) return null;
        const data = row.metadata;
        const dienst = REFERENCE_KINDS.get(art);
        const kennung = art === 'prototyp' ? data.auftrag : (data.dienst === dienst ? data.kennung : null);
        const word = STATE_ALIASES.get(data.stand) || data.stand;
        const stand = STATE_TEXTS.has(word) ? word : 'unbekannt';
        const grund = art === 'prototyp' ? failureOf(stand, data.fehler) : '';
        return {
            dienst,
            kennung: isText(kennung) && kennung.trim() ? kennung : null,
            stand,
            standText: STATE_TEXTS.get(stand),
            fassung: Number.isInteger(data.fassung) && data.fassung >= 1 ? data.fassung : null,
            am: localTime(data.stand_am),
            ...(grund ? { grund } : {}),
        };
    }

    /** "Fassung 2 · 23.12. 16:05", nur was bekannt ist; bei unbekanntem Stand "zuletzt …". */
    function verweisLine(verweis) {
        const parts = [];
        if (verweis.fassung) parts.push(`Fassung ${verweis.fassung}`);
        if (verweis.am) parts.push(verweis.stand === 'unbekannt' ? `zuletzt ${verweis.am}` : verweis.am);
        return parts.join(' · ');
    }

    /** Das Format der Karte, wie gespeichert: content_json.type, sonst die Konstante des Schemas. */
    function cardFormat(row) {
        const reference = referenceKind(row);
        if (reference) return reference;   // ein Ergebnis bleibt eines, auch wenn die Karte formatiert wurde
        const structured = row.content_json;
        let fmt = isMap(structured) ? structured.type : null;
        if (!isText(fmt) || !fmt) {
            const schema = row.format_schema;
            if (isMap(schema)) {
                const properties = schema.properties;
                const kind = isMap(properties) ? properties.type : null;
                fmt = isMap(kind) ? kind.const : null;
                if (!isText(fmt) || !fmt) fmt = schema.type !== 'object' ? schema.type : null;
            }
        }
        if ((!isText(fmt) || !fmt) && row.node_type === 'research') fmt = 'research';
        const art = isMap(row.metadata) ? row.metadata.art : null;
        if ((!isText(fmt) || !fmt) && row.node_type === 'dokument') {
            if (DOCUMENT_KINDS.has(art)) fmt = art;
            else fmt = art == null ? 'white_paper' : 'dokument';
        }
        fmt = isText(fmt) ? (FORMAT_ALIASES[fmt] || fmt) : null;
        return fmt || 'note';
    }

    /** Eine Zeile fuer Menschen: ohne Markdown-Zeichen, ohne Vorlagentext, mit Auslassung gekuerzt. */
    function plain(value, limit = CARD_LINE_CHARS) {
        if (!isText(value)) return '';
        const wiki = WIKI_HEADING.exec(value.trim());
        let text = words((wiki ? wiki[2] : value).replace(MD_PREFIX, '').replace(MD_MARKS, '').trim());
        if (!text || TEMPLATE_TEXTS.has(text)) return '';
        if (limit != null && chars(text).length > limit) text = chars(text).slice(0, limit - 1).join('').trimEnd() + '…';
        return text;
    }

    const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

    function cardTitle(row) {
        let title = isText(row.title) ? row.title : '';
        const research = RESEARCH_TITLE.exec(title);
        if (research) title = `Recherche: ${research[1]}`;
        title = words(title.replace(/_/g, ' '));
        return title || 'Ohne Titel';
    }

    // One white paper per root of a bubble: "White Paper 2 von 3: <Titel der Wurzel>".
    const PAPER_NUMBER = /^White Paper (\d+) von (\d+):\s*(\S.*)$/;

    /**
     * Which of several white papers of its bubble a card is: { marke: "2 von 3", titel: title of its
     * root }, or null. A single white paper ("White Paper: …") and every other kind have no number;
     * cardTitle stays whole (search, order, titles of the links).
     */
    function paperNumber(row, fmt) {
        if (fmt !== 'white_paper') return null;
        const found = PAPER_NUMBER.exec(cardTitle(row));
        if (!found) return null;
        const nr = Number(found[1]);
        const von = Number(found[2]);
        if (nr < 1 || nr > von) return null;
        return { marke: `${nr} von ${von}`, titel: found[3] };
    }

    /** Woher die Karte kommt, in einem kurzen Satz; null fuer eine von Hand notierte Karte. */
    function cardSource(row) {
        const metadata = isMap(row.metadata) ? row.metadata : {};
        const title = isText(row.title) ? row.title : '';
        const research = RESEARCH_TITLE.exec(title);
        if (research || row.node_type === 'research') {
            const parts = ['Recherche'];
            if (research) parts[0] += ` vom ${research[4]}.${research[3]}.${research[2]}`;
            const n = metadata.citation_count;
            if (Number.isInteger(n) && n > 0) parts.push(count(n, 'Quelle', 'Quellen'));
            return parts.join(' · ');
        }
        if (row.node_type === 'dokument') {
            const n = Array.isArray(metadata.quellen) ? metadata.quellen.length : 0;
            return n ? `aus ${count(n, 'Karte', 'Karten')}` : null;
        }
        if (metadata.ai_generated) {
            const origin = plain(metadata.source_title);
            return origin ? `Vorschlag aus „${origin.replace(/_/g, ' ')}“` : 'Vorschlag';
        }
        return null;
    }

    function field(item, ...names) {
        if (isText(item)) return item;
        if (isMap(item)) for (const name of names) if (item[name]) return item[name];
        return null;
    }

    /** Markdown oder Text nach Ueberschriften geteilt; ein Text, der nur den Titel wiederholt, sagt nichts. */
    function textSections(text, title, limit) {
        if (!text.trim() || text.trim() === title.trim()) return [];
        const sections = [[null, []]];
        for (const raw of text.split(/\r\n|\r|\n/)) {
            const heading = headingOf(raw.trim());
            if (heading) { sections.push([plain(heading.text, limit) || null, []]); continue; }
            let stripped = raw.trim();
            if (!stripped || chars(stripped).every((c) => RULE_CHARS.has(c))) continue;
            if (stripped.startsWith('|')) {
                stripped = stripped.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim()).filter(Boolean).join(' · ');
            }
            const line = plain(stripped, limit);
            if (line) sections[sections.length - 1][1].push(line);
        }
        return sections.filter(([head, lines]) => lines.length || head);
    }

    /** Abschnitte und eine kurze Zahl je bekanntem Format; unbekannte Formen ergeben nichts. */
    function structuredSections(fmt, data, limit) {
        const lines = (list, ...names) => items(list).map((item) => plain(field(item, ...names), limit)).filter(Boolean);
        const get = (obj, key) => (isMap(obj) ? obj[key] : undefined);
        if (fmt === 'pros_cons') {
            const pros = lines(data.pros, 'point');
            const cons = lines(data.cons, 'point');
            return [[['Pro', pros], ['Contra', cons]], `${pros.length} Pro · ${cons.length} Contra`];
        }
        if (fmt === 'swot') {
            const parts = [['Stärken', 'Stärke', 'strengths'], ['Schwächen', 'Schwäche', 'weaknesses'],
                ['Chancen', 'Chance', 'opportunities'], ['Risiken', 'Risiko', 'threats']];
            const found = parts.map(([name, one, key]) => [name, one, lines(data[key], 'point')]);
            const said = found.filter(([, , list]) => list.length).map(([name, one, list]) => count(list.length, one, name)).join(' · ');
            return [found.map(([name, , list]) => [name, list]), said || null];
        }
        if (fmt === 'technical_specs') {
            const found = lines(data.specifications, 'requirement');
            return [[['Anforderungen', found]], found.length ? count(found.length, 'Anforderung', 'Anforderungen') : null];
        }
        if (fmt === 'user_story') {
            const stories = [];
            for (const story of items(data.stories)) {
                if (!isMap(story)) continue;
                const line = plain([story.role, story.want].filter(isText).join(' '), limit);
                if (line) stories.push(line);
            }
            return [[['Nutzergeschichten', stories]], stories.length ? count(stories.length, 'Geschichte', 'Geschichten') : null];
        }
        if (fmt === 'flowchart') {
            const steps = items(data.nodes)
                .filter((node) => isMap(node) && node.type !== 'start' && node.type !== 'end')
                .map((node) => plain(field(node, 'label'), limit)).filter(Boolean);
            return [[['Schritte', steps]], steps.length ? count(steps.length, 'Schritt', 'Schritte') : null];
        }
        if (fmt === 'mindmap') {
            const sections = [];
            for (const branch of items(data.branches)) {
                const head = plain(field(branch, 'label'), limit);
                if (head) sections.push([head, lines(get(branch, 'children'), 'label')]);
            }
            const middle = plain(field(data.center, 'description', 'label'), limit);
            if (middle) sections.unshift([null, [middle]]);
            const heads = sections.filter(([head]) => head).length;
            return [sections, heads ? count(heads, 'Zweig', 'Zweige') : null];
        }
        if (fmt === 'hierarchy') {
            const sections = [];
            for (const level of items(data.levels)) {
                for (const item of items(get(level, 'items'))) {
                    const head = plain(field(item, 'name'), limit);
                    if (head) sections.push([head, lines(get(item, 'children'), 'name')]);
                }
            }
            return [sections, sections.length ? count(sections.length, 'Punkt', 'Punkte') : null];
        }
        if (fmt === 'table') {
            const headers = items(data.headers).map((cell) => plain(cell, limit));
            const rows = items(data.rows).filter(Array.isArray)
                .map((row) => row.map((cell) => plain(cell, limit)).filter(Boolean).join(' · ')).filter(Boolean);
            const head = headers.filter(Boolean).join(' · ') || null;
            return [[[head, rows]], rows.length ? count(rows.length, 'Zeile', 'Zeilen') : null];
        }
        if (fmt === 'action_list') {
            const states = { completed: ' (erledigt)', in_progress: ' (in Arbeit)', blocked: ' (blockiert)' };
            const tasks = [];
            let done = 0;
            for (const item of items(data.items)) {
                const task = plain(field(item, 'task'), limit);
                if (!task) continue;
                const status = get(item, 'status');
                if (status === 'completed') done += 1;
                tasks.push(task + (states[status] || ''));
            }
            return [[['Aufgaben', tasks]], tasks.length ? `${done} von ${tasks.length} erledigt` : null];
        }
        if (fmt === 'kanban') {
            const sections = [];
            for (const column of items(data.columns)) {
                const head = plain(field(column, 'name', 'title', 'label'), limit);
                const cards = get(column, 'cards') !== undefined ? get(column, 'cards') : get(column, 'items');
                if (head) sections.push([head, lines(cards, 'title', 'text', 'name')]);
            }
            // the other shape of the same format (format-renderer.js): todo / doing / done. Only when
            // there are no columns: the Ideas server sends both for one board, and both drawn made
            // "6 Karten in 6 Spalten" with "Offen" twice (Lauf 10).
            if (!sections.length) {
                for (const [key, head] of [['todo', 'Offen'], ['doing', 'In Arbeit'], ['done', 'Erledigt']]) {
                    if (Array.isArray(data[key])) sections.push([head, lines(data[key], 'title', 'text', 'point')]);
                }
            }
            const cards = sections.reduce((sum, [, list]) => sum + list.length, 0);
            return [sections, sections.length ? `${count(cards, 'Karte', 'Karten')} in ${count(sections.length, 'Spalte', 'Spalten')}` : null];
        }
        if (fmt === 'comparison_table') {
            const options = lines(data.options, 'name');
            return [[['Optionen', options]], options.length ? count(options.length, 'Option', 'Optionen') : null];
        }
        return [[], null];
    }

    /** A line without the title of its card in front ("Titel – Text" -> "Text"); the line as it is otherwise. */
    function withoutTitle(line, title) {
        if (typeof line !== 'string' || !line.startsWith(title)) return line;
        const rest = /^\s*[–—:-]\s+(\S[\s\S]*)$/.exec(line.slice(title.length));
        return rest ? rest[1] : line;
    }

    /** A line without the name of its column and a colon in front ("Offen: Text" -> "Text"); the line otherwise. */
    function withoutHead(line, head) {
        if (typeof line !== 'string' || !head || !line.startsWith(head)) return line;
        const rest = /^\s*:\s+(\S[\s\S]*)$/.exec(line.slice(head.length));
        return rest ? rest[1] : line;
    }

    /** [Format, Abschnitte, Umfang, ist Text] einer Karte; Abschnitte halten nur lesbare Zeilen. */
    function cardParts(row, limit) {
        const fmt = cardFormat(row);
        const title = isText(row.title) ? row.title : '';
        const structured = isMap(row.content_json) ? row.content_json : {};
        let [sections, said] = structuredSections(fmt, structured, limit);
        sections = sections.filter(([, found]) => found.length);
        // A board made from one note: its card reads "<title of the note> – <text>"; on the card of that
        // note the title stands above already (Lauf 13: "Offen (1): <title> – …").
        if (fmt === 'kanban' && title) sections = sections.map(([head, found]) => [head, found.map((line) => withoutTitle(line, title))]);
        // ... and its text may start with the column it stands in (Lauf 15: "Offen (1): Offen: <text>")
        if (fmt === 'kanban') sections = sections.map(([head, found]) => [head, found.map((line) => withoutHead(line, head))]);
        if (sections.length) return [fmt, sections, said, false];
        sections = textSections(cardText(row), title, limit);
        if (!sections.some(([, found]) => found.length)) {
            // formatted by the Brain: the new content_json carries only the title, the content stayed in the one before
            const before = row.previous_content_json;
            if (isMap(before)) {
                const beforeFmt = isText(before.type) ? (FORMAT_ALIASES[before.type] || before.type) : 'note';
                let [found, beforeSaid] = structuredSections(beforeFmt, before, limit);
                found = found.filter(([, list]) => list.length);
                if (found.length) return [fmt, found, beforeSaid, false];
            }
        }
        const headings = sections.filter(([head]) => head).length;
        return [fmt, sections, headings > 1 ? `${headings} Abschnitte` : null, true];
    }

    /** The text of a card: the text of its format if it says more than the title, else the stored text. */
    function cardText(row) {
        const structured = isMap(row.content_json) ? row.content_json : {};
        const title = isText(row.title) ? row.title.trim() : '';
        const said = (value) => isText(value) && value.trim() && value.trim() !== title;
        if (said(structured.text)) return structured.text;
        if (said(row.content)) return row.content;
        const before = row.previous_content_json;
        if (isMap(before) && said(before.text)) return before.text;
        return isText(structured.text) ? structured.text : (isText(row.content) ? row.content : '');
    }

    /** Die zugeklappte Karte: Titel, Art, bis zu drei lesbare Zeilen, Umfang, Herkunft. */
    function cardShort(input) {
        const row = rowOf(input);
        const [fmt, sections, said, text] = cardParts(row, CARD_LINE_CHARS);
        const labelled = fmt === 'pros_cons' || fmt === 'swot' || fmt === 'kanban';
        let shown;
        if (text) {
            let summary = sections.find(([head]) => head && SUMMARY_HEAD.test(head));
            if (summary) summary = summary[1];
            else {
                const telling = sections.find(([, found]) => found.length && !found.every((line) => chars(line).slice(0, 40).includes(':')));
                const any = sections.find(([, found]) => found.length);
                summary = telling ? telling[1] : (any ? any[1] : []);
            }
            shown = summary.slice(0, CARD_LINES);
        } else {
            shown = [];
            for (const [head, found] of sections) for (const line of found) shown.push(labelled && head ? `${head}: ${line}` : line);
            shown = shown.slice(0, CARD_LINES);
        }
        // A Kanban on the small card: one line per column, its count and first card ("Offen (2): Logo");
        // the whole board in the reading view. Side by side in card width the columns were a few
        // letters wide, the text stood upright (Lauf 10).
        if (fmt === 'kanban' && sections.length && / Spalten?$/.test(said || '')) {   // its own columns, not an earlier format
            shown = sections.slice(0, CARD_LINES).map(([head, found]) =>
                `${head} (${found.length})${found.length ? ': ' + found[0] : ''}`);
        }
        // a numbered white paper: the kind stands on the card, the number as a mark, the title is its root
        const number = paperNumber(row, fmt);
        const verweis = verweisOf(row);
        return {
            titel: number ? number.titel : cardTitle(row),
            art: FORMAT_NAMES[fmt] || 'Notiz',
            ...(number ? { nummer: number.marke } : {}),
            ...(verweis ? { verweis } : {}),
            zeilen: shown,
            umfang: said,
            quelle: cardSource(row),
            leer: !verweis && !shown.length,   // der Inhalt eines Verweises liegt beim Dienst
        };
    }

    function ratingOf(row) {
        const rating = isMap(row.metadata) ? row.metadata.bewertung : null;
        const value = isMap(rating) ? rating.wert : null;
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    /** Die Verbindungen einer Karte nach Titel; Kanten zu Karten, die es nicht mehr gibt, zeigen nichts. */
    function cardLinks(id, edges, titles) {
        const links = [];
        for (const edge of items(edges)) {
            if (!isMap(edge)) continue;
            const from = edge.from_node_id != null ? String(edge.from_node_id) : null;
            const to = edge.to_node_id != null ? String(edge.to_node_id) : null;
            if (from !== id && to !== id) continue;
            const startsHere = from === id;
            const other = startsHere ? to : from;
            const known = titles instanceof Map ? titles.get(other) : (titles || {})[other];
            if (other && other !== id && isText(known)) {
                const kind = edge.edge_type || edge.type;
                links.push({ id: other, titel: known, art: EDGE_NAMES[`${kind}|${startsHere}`] || 'verwandt' });
            }
        }
        return links;
    }

    /**
     * The cards a summary or white paper was written from (metadata.quellen), by title; unknown ids show nothing.
     * For a white paper the first id is its root: that entry says wurzel: true (a summary has no root).
     */
    function cardSources(row, titles) {
        const metadata = isMap(row.metadata) ? row.metadata : {};
        const list = items(metadata.quellen);
        const root = cardFormat(row) === 'white_paper' && list.length && list[0] != null ? String(list[0]) : null;
        const found = [];
        for (const id of list) {
            const key = id != null ? String(id) : null;
            const known = titles instanceof Map ? titles.get(key) : (titles || {})[key];
            if (key && key !== row.id && isText(known) && !found.some((s) => s.id === key)) {
                found.push(key === root ? { id: key, titel: known, wurzel: true } : { id: key, titel: known });
            }
        }
        return found;
    }

    /**
     * A card named in the text („Titel“) becomes a jump to that card in the same reader.
     * html is built from escaped text; only whole quoted titles of other cards of this bubble are touched.
     */
    function linkMentions(html, titles, ownId) {
        const known = titles instanceof Map ? [...titles.entries()] : Object.entries(titles || {});
        const byTitle = new Map();
        for (const [id, title] of known) {
            if (id !== ownId && isText(title) && title.trim() && !byTitle.has(title.trim())) byTitle.set(title.trim(), id);
        }
        if (!byTitle.size) return html;
        // typographic quotes only: a plain " is escaped in text and stands only in attributes
        return html.replace(/([„“])([^„“”<>\n]{1,200})([“”])/g, (whole, open, inner, shut) => {
            const id = byTitle.get(unescapeHtml(inner).trim());
            if (!id) return whole;
            return `${open}<span class="kv-jump" role="link" tabindex="0" data-card-id="${escapeHtml(id)}" title="Karte öffnen">${inner}</span>${shut}`;
        });
    }

    /** Die aufgeklappte Karte: alles Lesbare, Abschnitte der Reihe nach, Verbindungen nach Titel. */
    function cardRead(input, edges, titles) {
        const row = rowOf(input);
        const [fmt, sections, said, isTextCard] = cardParts(row, null);
        let text = null;
        if (isTextCard) {
            const raw = cardText(row);
            const title = isText(row.title) ? row.title : '';
            text = isText(raw) && raw.trim() && raw.trim() !== title.trim() ? raw : null;
        }
        const number = paperNumber(row, fmt);
        const verweis = verweisOf(row);
        return {
            id: row.id,
            titel: number ? number.titel : cardTitle(row),
            art: FORMAT_NAMES[fmt] || 'Notiz',
            ...(number ? { nummer: number.marke } : {}),
            ...(verweis ? { verweis } : {}),
            umfang: said,
            quelle: cardSource(row),
            bewertung: ratingOf(row),
            abschnitte: sections.map(([head, found]) => ({ ueberschrift: head, zeilen: found })),
            text,
            verbindungen: cardLinks(row.id, edges, titles),
            quellen: cardSources(row, titles),
            leer: !verweis && !sections.some(([, found]) => found.length),
        };
    }

    // ------------------------------------------------------------------
    // Markdown zum Lesen: erst alles maskieren, dann wenige sichere Formen.
    // Adressen (nur http/https) werden Links; ein Klick oeffnet sie im Browser
    // des Systems (window.vibemind.openExternal), nie in der App selbst.
    // ------------------------------------------------------------------

    function escapeHtml(text) {
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    const unescapeHtml = (html) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'").replace(/&amp;/g, '&');

    /** The address as it may be opened: http or https with a host, nothing else. */
    function safeUrl(value) {
        if (!isText(value)) return null;
        const text = value.trim();
        if (!text || text.length > 2048 || /[\s\u0000-\u001f]/.test(text)) return null;
        let url;
        try { url = new URL(text); } catch (_) { return null; }
        if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password) return null;
        return url.href;
    }

    /** escaped address -> link; label is escaped HTML already */
    function linkHtml(escapedHref, label) {
        const url = safeUrl(unescapeHtml(escapedHref));
        if (!url) return label;
        const attr = escapeHtml(url);
        return `<span class="kv-link" role="link" tabindex="0" data-url="${attr}" title="${attr} (öffnet im Browser)">${label}</span>`;
    }

    function inline(text) {
        let html = escapeHtml(text);
        const codes = [];
        html = html.replace(/`([^`]+)`/g, (_, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
        const links = [];
        const keep = (made) => { links.push(made); return `\u0001${links.length - 1}\u0001`; };
        html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => keep(linkHtml(href, label)));
        // bare addresses, also in <…> and after "Abgerufen von"; trailing punctuation stays text
        html = html.replace(/(^|[\s(\[:]|&lt;)(https?:\/\/[^\s<>"\u0001]+)/g, (_, lead, found) => {
            let href = found;
            let tail = '';
            for (;;) {
                const end = /(&gt;|&quot;|&#39;|[.,;:!?)\]])$/.exec(href);
                if (!end || (end[1] === ')' && (href.match(/\(/g) || []).length >= (href.match(/\)/g) || []).length)) break;
                tail = end[1] + tail;
                href = href.slice(0, -end[1].length);
            }
            return lead + keep(linkHtml(href, href)) + tail;
        });
        html = html.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
        html = html.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, (_, lead, body) => `${lead}<em>${body}</em>`);
        html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
        html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
        html = html.replace(/\u0001(\d+)\u0001/g, (_, i) => links[Number(i)]);
        return html;
    }

    const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

    /** Markdown als HTML zum Lesen, dazu die Ueberschriften fuer die Inhaltsuebersicht. */
    function renderMarkdown(text) {
        const lines = isText(text) ? text.split(/\r\n|\r|\n/) : [];
        const out = [];
        const headings = [];
        let list = null;      // 'ul' | 'ol'
        let para = [];
        const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
        const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
        for (let i = 0; i < lines.length; i++) {
            const raw = lines[i];
            const line = raw.trim();
            if (!line) { flushPara(); closeList(); continue; }
            const heading = headingOf(line);
            if (heading) {
                flushPara(); closeList();
                const level = Math.min(heading.level + 1, 6);
                const anchor = `kv-h-${headings.length}`;
                headings.push({ level: heading.level, text: plain(heading.text, null), anchor });
                out.push(`<h${level} id="${anchor}">${inline(heading.text)}</h${level}>`);
                continue;
            }
            if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { flushPara(); closeList(); out.push('<hr>'); continue; }
            if (line.startsWith('|') && i + 1 < lines.length && isTableRule(lines[i + 1])) {
                flushPara(); closeList();
                const head = cells(line);
                const body = [];
                i += 2;
                while (i < lines.length && lines[i].trim().startsWith('|')) { body.push(cells(lines[i])); i += 1; }
                i -= 1;
                out.push('<div class="kv-table-wrap"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('')
                    + '</tr></thead><tbody>' + body.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('')
                    + '</tbody></table></div>');
                continue;
            }
            const bullet = /^[-*+]\s+(.*)$/.exec(line);
            const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
            if (bullet || numbered) {
                flushPara();
                const kind = bullet ? 'ul' : 'ol';
                if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
                out.push(`<li>${inline((bullet || numbered)[1])}</li>`);
                continue;
            }
            if (line.startsWith('>')) { flushPara(); closeList(); out.push(`<blockquote>${inline(line.replace(/^>\s*/, ''))}</blockquote>`); continue; }
            closeList();
            para.push(line);
        }
        flushPara(); closeList();
        return { html: out.join('\n'), headings };
    }

    /** Fuer die Suche: Kleinbuchstaben, Umlaute und Unterstriche gleichgesetzt. */
    function searchKey(text) {
        return String(text || '').toLowerCase().replace(/_/g, ' ')
            .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
    }

    function matches(title, query) {
        const q = searchKey(query).trim();
        return !q || searchKey(title).includes(q);
    }

    // ------------------------------------------------------------------
    // Ansicht: Raster der Karten mit Suche und Groesse, Leser fuer eine Karte.
    // ------------------------------------------------------------------

    const SIZES = [200, 240, 290, 350, 430];   // Breite einer Karte je Zoomstufe
    const DEFAULT_SIZE = 2;
    const LONG_TEXT = 1500;                    // ab hier bekommt der Leser eine Inhaltsuebersicht
    const OEFFNEN_SPERRE_MS = 20000;           // laenger als die 15 s, die Rowboat brauchen darf (rowboat-manager.js)
    const OEFFNEN_SATZ_MS = 30000;             // so lang steht auf der Karte, warum es nicht ging
    const NICHT_ZU_OEFFNEN = 'Dieses Ergebnis lässt sich nicht öffnen.';

    function remember(doc, key, value) {
        try {
            const store = doc.defaultView && doc.defaultView.localStorage;
            if (!store) return null;
            if (value === undefined) return store.getItem(key);
            store.setItem(key, String(value));
        } catch (_) { /* ohne Speicher geht es auch */ }
        return null;
    }

    /**
     * Ein Raster aller Karten einer Bubble. update() kommt alle paar Sekunden (Abfrage des Canvas);
     * Suche, Groesse, Scrollstand und eine offene Karte bleiben dabei, wie sie sind.
     */
    function board(doc, options = {}) {
        const el = (tag, className, text) => {
            const node = doc.createElement(tag);
            if (className) node.className = className;
            if (text != null) node.textContent = text;
            return node;
        };
        const rootEl = el('div', 'kv-board');
        const bar = el('div', 'kv-bar');
        const search = el('input', 'kv-search');
        search.type = 'search';
        search.placeholder = 'Karte nach Titel suchen …';
        search.setAttribute('aria-label', 'Karte nach Titel suchen');
        const countEl = el('span', 'kv-count');
        const smaller = el('button', 'kv-btn', '−');
        smaller.type = 'button';
        smaller.title = 'Karten kleiner';
        const bigger = el('button', 'kv-btn', '+');
        bigger.type = 'button';
        bigger.title = 'Karten größer';
        const graph = el('button', 'kv-btn kv-wide', 'Verbindungsbild');
        graph.type = 'button';
        graph.title = 'Karten als Verbindungsbild zeigen';
        // Stufe 2 (29.11.2026): the open to-dos of the evaluation as drawn cards (setTodos); off by default
        const todoBtn = el('button', 'kv-btn kv-wide kv-todo-schalter', 'To-dos');
        todoBtn.type = 'button';
        todoBtn.title = 'Offene To-dos der Bewertung neben den Karten zeigen (nur gezeichnet, keine Karten)';
        todoBtn.hidden = true;
        bar.append(search, countEl, smaller, bigger, todoBtn);
        if (typeof options.onGraph === 'function') bar.append(graph);
        const grid = el('div', 'kv-grid');
        const none = el('div', 'kv-none');
        none.hidden = true;
        const reader = el('div', 'kv-reader');
        reader.hidden = true;
        reader.setAttribute('role', 'dialog');
        reader.setAttribute('aria-modal', 'true');
        // the grid scrolls inside its own box: as a scrolling flex child its rows were squeezed to the minimum
        const scroller = el('div', 'kv-scroll');
        scroller.append(grid, none);
        rootEl.append(bar, scroller, reader);

        let rows = [];
        let edges = [];
        let titles = new Map();
        let signature = '';
        let openId = null;
        let rootId = null;   // the root set for the bubble (ideas.metadata.wurzel), marked on its card
        let todos = [];      // drawn to-dos (bewertung-panel.js flaechenTodos), never cards of the bubble
        let todoOpts = {};   // { gesperrt, onTodo(nr, event), onPanel() }
        let todosAn = remember(doc, 'vibemind.karten.todos') === '1';
        let todoOffen = null;    // the nr of the drawn to-do opened to its details
        let todoMarken = new Map();   // card id -> [nr] of the drawn to-dos naming it
        let todoSig = JSON.stringify([[], '']);
        // nichts gespeichert: die Standardgroesse (Number(null) waere 0, die kleinste Stufe)
        const stored = remember(doc, 'vibemind.karten.groesse');
        let size = stored === null || stored === '' ? NaN : Number(stored);
        if (!Number.isInteger(size) || size < 0 || size >= SIZES.length) size = DEFAULT_SIZE;

        const applySize = () => {
            rootEl.style.setProperty('--kv-w', SIZES[size] + 'px');
            smaller.disabled = size === 0;
            bigger.disabled = size === SIZES.length - 1;
        };
        applySize();

        function linkCount(id) {
            let n = 0;
            for (const edge of edges) {
                const from = String(edge.from_node_id);
                const to = String(edge.to_node_id);
                if ((from === id) !== (to === id) && titles.has(from === id ? to : from)) n += 1;
            }
            return n;
        }

        function rootMark() {
            const mark = el('span', 'kv-wurzel', 'Wurzel');
            mark.title = 'Die Wurzel dieser Bubble';
            return mark;
        }

        /** "2 von 3" next to the kind: one of several white papers of the bubble, one per root. */
        function numberMark(marke) {
            const mark = el('span', 'kv-nummer', marke);
            mark.title = `White Paper ${marke} dieser Bubble, eines je Wurzel`;
            return mark;
        }

        // „Öffnen“ auf den Verweis-Karten. Sperre und Satz stehen hier, nicht im Element: Raster und Leser werden
        // beim Auffrischen neu gebaut. Beide enden von selbst (Antwort oder Frist).
        const oeffnungen = new Map();              // Schluessel -> { laeuft, satz, uhr }
        let letzteInRowboat = null;                // die juengste Oeffnung dort, von welcher Karte auch immer
        const knoepfe = { raster: [], leser: [] };   // was gerade gezeichnet ist: { key, knopf, satz }
        const onOeffnen = typeof options.onOeffnen === 'function' ? options.onOeffnen : (dienst, kennung) => {
            const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
            const api = win && win.vibemind;
            return api && typeof api.ergebnisOeffnen === 'function' ? api.ergebnisOeffnen(dienst, kennung) : null;
        };

        function zeigeOeffnung(teil) {
            const lage = oeffnungen.get(teil.key);
            // aria-disabled statt disabled: der Knopf behaelt den Fokus der Tastatur, bis die Antwort da ist
            teil.knopf.setAttribute('aria-disabled', teil.knopf.disabled || (lage && lage.laeuft) ? 'true' : 'false');
            teil.satz.textContent = (lage && lage.satz) || '';
        }

        function setzeOeffnung(key, lage) {
            const alt = oeffnungen.get(key);
            if (alt) clearTimeout(alt.uhr);
            if (lage) oeffnungen.set(key, lage);
            else oeffnungen.delete(key);
            for (const teil of [...knoepfe.raster, ...knoepfe.leser]) if (teil.key === key) zeigeOeffnung(teil);
        }

        function oeffneErgebnis(key, { dienst, kennung }) {
            const vorher = oeffnungen.get(key);
            if (vorher && vorher.laeuft) return;   // ein zweiter Aufruf liesse den ersten scheitern
            const lage = { laeuft: true, satz: '', uhr: null };
            const fertig = (antwort) => {
                if (oeffnungen.get(key) !== lage) return;   // zu spaet: Frist vorbei oder neuer Versuch
                // Rowboat oeffnet nur das Letzte: was eine andere Karte abgeloest hat, ist kein Fehler
                const abgeloest = dienst === 'rowboat' && letzteInRowboat !== lage;
                if (abgeloest || (isMap(antwort) && antwort.success === true)) { setzeOeffnung(key, null); return; }
                const satz = isMap(antwort) && isText(antwort.error) && antwort.error.trim() ? antwort.error : NICHT_ZU_OEFFNEN;
                setzeOeffnung(key, { laeuft: false, satz, uhr: setTimeout(() => setzeOeffnung(key, null), OEFFNEN_SATZ_MS) });
            };
            lage.uhr = setTimeout(() => fertig(null), OEFFNEN_SPERRE_MS);
            if (dienst === 'rowboat') letzteInRowboat = lage;
            setzeOeffnung(key, lage);
            new Promise((resolve) => resolve(onOeffnen(dienst, kennung))).then(fertig, () => fertig(null));
        }

        function standMark(verweis) {
            return el('span', `kv-stand kv-stand-${verweis.stand}`, verweis.standText);
        }

        /** { knopf, satz } zu einer Verweis-Karte, angemeldet in gezeichnet; null ohne brauchbare Kennung. */
        function oeffnenTeile(row, verweis, gezeichnet) {
            if (!verweis.kennung) return null;
            const key = JSON.stringify([row.id, verweis.dienst, verweis.kennung]);
            const knopf = el('button', 'kv-btn kv-oeffnen', 'Öffnen');
            knopf.type = 'button';
            if (verweis.dienst === 'entwurf' && !verweis.fassung && verweis.stand !== 'fertig') {
                knopf.disabled = true;
                knopf.title = verweis.grund || 'Noch keine Fassung';
            }
            // die Karte darunter oeffnet mit Klick, Enter und Leertaste die Leseansicht
            knopf.addEventListener('click', (e) => { e.stopPropagation(); if (!knopf.disabled) oeffneErgebnis(key, verweis); });
            knopf.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.stopPropagation();
                if (e.key === 'Enter' && e.repeat) e.preventDefault();   // gehaltenes Enter: ein Klick, nicht viele
            });
            const satz = el('span', 'kv-oeffnen-satz');
            satz.setAttribute('role', 'status');
            const teil = { key, knopf, satz };
            gezeichnet.push(teil);
            zeigeOeffnung(teil);
            return teil;
        }

        function cardEl(row) {
            const short = cardShort(row);
            const card = el('article', 'kv-card' + (short.leer ? ' kv-leer' : ''));
            card.tabIndex = 0;
            card.dataset.cardId = row.id || '';
            const top = el('div', 'kv-top');
            top.append(el('span', 'kv-art', short.art));
            if (short.nummer) top.append(numberMark(short.nummer));
            if (rootId && row.id === rootId) top.append(rootMark());
            const marken = todoMarken.get(row.id);
            if (marken && marken.length) {
                card.className += ' kv-hat-todo';
                card.dataset.todos = marken.join(',');
                const mark = el('span', 'kv-todo-marke', marken.length === 1 ? `To-do ${marken[0]}` : `${marken.length} To-dos`);
                mark.title = 'Ein offenes To-do der Bewertung nennt diese Karte';
                top.append(mark);
            }
            const rating = ratingOf(row);
            if (rating != null) {
                const chip = el('span', 'kv-wert', String(rating));
                chip.title = 'Bewertung';
                top.append(chip);
            }
            card.append(top, el('h3', 'kv-title', short.titel));
            if (short.verweis) {
                top.append(standMark(short.verweis));
                const zeile = verweisLine(short.verweis);
                if (zeile) card.append(el('div', 'kv-verweis', zeile));
            }
            if (short.leer) card.append(el('p', 'kv-empty', 'Noch ohne Inhalt'));
            else if (short.zeilen.length) {
                const ul = el('ul', 'kv-lines');
                for (const line of short.zeilen) ul.append(el('li', null, line));
                card.append(ul);
            }
            const foot = [];
            if (short.umfang) foot.push(short.umfang);
            const links = linkCount(row.id);
            if (links) foot.push(links === 1 ? '1 Verbindung' : `${links} Verbindungen`);
            if (short.quelle) foot.push(short.quelle);
            if (foot.length) card.append(el('div', 'kv-foot', foot.join(' · ')));
            const oeffnen = short.verweis ? oeffnenTeile(row, short.verweis, knoepfe.raster) : null;
            if (oeffnen) {
                const reihe = el('div', 'kv-oeffnen-reihe');
                reihe.append(oeffnen.satz, oeffnen.knopf);
                card.append(reihe);
            }
            card.addEventListener('click', () => open(row.id));
            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(row.id); }
            });
            return card;
        }

        /** A heading of a group across the whole row of the grid: the column head of grouping by theme. */
        function headEl(head, count) {
            const bar = el('div', 'kv-gruppe');
            bar.dataset.cardId = head.id || '';
            bar.append(el('h2', 'kv-gruppe-titel', cardTitle(head)), el('span', 'kv-gruppe-zahl', count === 1 ? '1 Karte' : `${count} Karten`));
            return bar;
        }

        /**
         * A drawn to-do: dashed, in the colour of its view, "+n" points. A click opens what is missing,
         * the cards it names and "erledigt" (the same sentence as the panel). Never a card of the bubble.
         */
        function todoEl(t) {
            const box = el('article', `kv-todo kv-todo-${t.sichtKey || 'ohne'}${todoOffen === t.nr ? ' kv-todo-offen' : ''}`);
            box.tabIndex = 0;
            box.dataset.todoNr = String(t.nr);
            box.dataset.karten = t.karten.map((k) => k.id).join(',');
            const top = el('div', 'kv-top');
            top.append(el('span', 'kv-art', t.nrs.length > 1 ? `To-do ${t.nrs.join(' + ')}` : `To-do ${t.nr}`),
                el('span', 'kv-todo-plus', `+${t.gewinn}`));
            box.append(top, el('h3', 'kv-title', t.titel));
            box.append(el('div', 'kv-foot', t.teile.map((x) => `${x.sicht || '?'} +${x.punkte}`).join(' · ')));
            if (todoOffen === t.nr) {
                if (t.fehlt) box.append(el('p', 'kv-todo-fehlt', t.fehlt));
                for (const k of t.karten) {
                    const jump = el('button', 'kv-btn kv-todo-karte', k.title || 'Karte');
                    jump.type = 'button';
                    jump.dataset.cardId = k.id;
                    jump.addEventListener('click', (e) => { e.stopPropagation(); open(k.id); });
                    box.append(jump);
                }
                const knoepfe = el('div', 'kv-todo-knoepfe');
                const done = el('button', 'kv-btn kv-todo-erledigt', 'erledigt');
                done.type = 'button';
                done.dataset.satz = t.satz || '';
                done.disabled = !t.satz || !!todoOpts.gesperrt;
                done.title = todoOpts.gesperrt || 'Markiert dieses To-do als erledigt, ohne Modell';
                // only a click of the person (a mouse click says detail 1; Enter on a focused button says 0)
                done.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (done.disabled || !(e && e.detail > 0)) return;
                    if (typeof todoOpts.onTodo === 'function') todoOpts.onTodo(t.nr, e);
                });
                const panel = el('button', 'kv-btn kv-todo-panel', 'Im Panel');
                panel.type = 'button';
                panel.title = 'Die ganze Bewertung zeigen';
                panel.addEventListener('click', (e) => { e.stopPropagation(); if (typeof todoOpts.onPanel === 'function') todoOpts.onPanel(); });
                knoepfe.append(done, panel);
                box.append(knoepfe);
            }
            const toggle = () => { todoOffen = todoOffen === t.nr ? null : t.nr; renderGrid(); };
            box.addEventListener('click', toggle);
            box.addEventListener('keydown', (e) => {
                if ((e.key === 'Enter' || e.key === ' ') && e.target === box) { e.preventDefault(); e.stopPropagation(); toggle(); }
            });
            return box;
        }

        /** Each drawn to-do right after the last of its cards in the grid; without a shown card at the end. */
        function withTodos(parts) {
            if (!todosAn || !todos.length) return parts;
            const at = new Map();
            parts.forEach((part, i) => { if (part.dataset && part.dataset.cardId && !part.dataset.todoNr) at.set(part.dataset.cardId, i); });
            const after = new Map();
            const end = [];
            for (const t of todos) {
                const where = t.karten.map((k) => at.get(k.id)).filter((i) => i !== undefined);
                if (!where.length) { end.push(t); continue; }
                const i = Math.max(...where);
                after.set(i, [...(after.get(i) || []), t]);
            }
            const out = [];
            parts.forEach((part, i) => { out.push(part); for (const t of after.get(i) || []) out.push(todoEl(t)); });
            for (const t of end) out.push(todoEl(t));
            return out;
        }

        const SVG = 'http://www.w3.org/2000/svg';
        let lines = null;
        /** Thin lines from each drawn to-do to its cards; only where there is a real layout (not in tests). */
        function drawLines() {
            if (lines && lines.parentNode) lines.remove();
            lines = null;
            if (!todosAn || !todos.length || typeof doc.createElementNS !== 'function'
                || typeof scroller.getBoundingClientRect !== 'function' || typeof grid.querySelectorAll !== 'function') return;
            const base = scroller.getBoundingClientRect();
            const centre = (node) => {
                const r = node.getBoundingClientRect();
                return [r.left - base.left + scroller.scrollLeft + r.width / 2, r.top - base.top + scroller.scrollTop + r.height / 2];
            };
            const svg = doc.createElementNS(SVG, 'svg');
            svg.setAttribute('class', 'kv-todo-linien');
            svg.setAttribute('width', String(scroller.scrollWidth));
            svg.setAttribute('height', String(scroller.scrollHeight));
            for (const box of grid.querySelectorAll('.kv-todo')) {
                const [x1, y1] = centre(box);
                const farbe = box.className.split(' ').find((c) => /^kv-todo-/.test(c) && c !== 'kv-todo-offen') || '';
                for (const id of String(box.dataset.karten || '').split(',').filter(Boolean)) {
                    const card = grid.querySelector(`.kv-card[data-card-id="${id.replace(/"/g, '')}"]`);
                    if (!card) continue;
                    const [x2, y2] = centre(card);
                    const line = doc.createElementNS(SVG, 'line');
                    line.setAttribute('x1', String(x1)); line.setAttribute('y1', String(y1));
                    line.setAttribute('x2', String(x2)); line.setAttribute('y2', String(y2));
                    line.setAttribute('class', `kv-todo-linie ${farbe}`);
                    svg.append(line);
                }
            }
            scroller.prepend(svg);
            lines = svg;
        }
        const later = (fn) => {
            const win = doc.defaultView;
            if (win && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(fn);
        };

        function showTodoBtn() {
            todoBtn.hidden = !todos.length;
            todoBtn.textContent = todosAn ? `To-dos ausblenden (${todos.length})` : `To-dos zeigen (${todos.length})`;
            todoBtn.setAttribute('aria-pressed', todosAn ? 'true' : 'false');
        }

        function renderGrid() {
            const query = search.value;
            const shown = rows.filter((row) => !isGroupHead(row) && matches(cardTitle(row), query));
            todoMarken = new Map();
            if (todosAn) {
                for (const t of todos) for (const k of t.karten) todoMarken.set(k.id, [...(todoMarken.get(k.id) || []), t.nr]);
            }
            knoepfe.raster = [];
            const parts = [];
            // grouped by theme and no search: the headings stand over their cards
            const groups = query.trim() ? [{ head: null, cards: shown }] : grouped(rows);
            for (const group of groups) {
                if (group.head) parts.push(headEl(group.head, group.cards.length));
                else if (groups.length > 1) parts.push(el('div', 'kv-gruppe kv-gruppe-ohne', 'Ohne Gruppe'));
                parts.push(...group.cards.map(cardEl));
            }
            grid.replaceChildren(...withTodos(parts));
            showTodoBtn();
            later(drawLines);
            const total = rows.filter((row) => !isGroupHead(row)).length;   // headings are no cards
            countEl.textContent = query.trim()
                ? `${shown.length} von ${total} Karten`
                : (total === 1 ? '1 Karte' : `${total} Karten`);
            none.hidden = shown.length > 0;
            none.textContent = total === 0
                ? 'Noch keine Notizen in dieser Bubble. Tippe rechts im Chat, um die erste festzuhalten.'
                : (query.trim() ? `Keine Karte mit „${query.trim()}“ im Titel` : '');
        }

        function section(head, lines) {
            const box = el('section', 'kv-section');
            if (head) box.append(el('h3', null, head));
            const ul = el('ul');
            for (const line of lines) {
                const li = el('li');
                li.innerHTML = inline(line);   // maskiert; Adressen werden Links
                ul.append(li);
            }
            box.append(ul);
            return box;
        }

        function tableOf(row) {
            const data = isMap(row.content_json) ? row.content_json : {};
            const headers = items(data.headers).map((c) => plain(c, null));
            const body = items(data.rows).filter(Array.isArray);
            if (!body.length) return null;
            const wrap = el('div', 'kv-table-wrap');
            const table = el('table');
            if (headers.some(Boolean)) {
                const tr = el('tr');
                for (const h of headers) tr.append(el('th', null, h));
                const thead = el('thead');
                thead.append(tr);
                table.append(thead);
            }
            const tbody = el('tbody');
            for (const r of body) {
                const tr = el('tr');
                for (const c of r) tr.append(el('td', null, plain(String(c == null ? '' : c), null)));
                tbody.append(tr);
            }
            table.append(tbody);
            wrap.append(table);
            return wrap;
        }

        function renderReader() {
            const row = rows.find((r) => r.id === openId);
            if (!row) { close(); return; }
            const view = cardRead(row, edges, titles);
            knoepfe.leser = [];
            const scroll = reader.querySelector('.kv-read-body');
            const keep = scroll ? scroll.scrollTop : 0;
            const sameCard = reader.dataset.cardId === openId;

            const panel = el('div', 'kv-read');
            const head = el('header', 'kv-read-head');
            const art = view.quelle && view.quelle.startsWith(view.art) ? null : view.art;   // "Recherche vom …" says it already
            const meta = [art, view.umfang, view.quelle].filter(Boolean).join(' · ');
            const titleBox = el('div', 'kv-read-titles');
            titleBox.append(el('div', 'kv-read-meta', meta), el('h2', 'kv-read-title', view.titel));
            head.append(titleBox);
            if (view.verweis) {
                const zeile = verweisLine(view.verweis);
                if (zeile) titleBox.append(el('div', 'kv-verweis', zeile));
                if (view.verweis.grund) titleBox.append(el('div', 'kv-grund', view.verweis.grund));
            }
            if (view.nummer) head.append(numberMark(view.nummer));
            if (rootId && row.id === rootId) head.append(rootMark());
            if (view.bewertung != null) {
                const chip = el('span', 'kv-wert kv-wert-gross', String(view.bewertung));
                chip.title = 'Bewertung';
                head.append(chip);
            }
            if (view.verweis) {
                head.append(standMark(view.verweis));
                const oeffnen = oeffnenTeile(row, view.verweis, knoepfe.leser);
                if (oeffnen) {
                    titleBox.append(oeffnen.satz);
                    head.append(oeffnen.knopf);
                }
            }
            const shut = el('button', 'kv-btn kv-close', 'Schließen');
            shut.type = 'button';
            shut.title = 'Schließen (Esc)';
            shut.addEventListener('click', close);
            head.append(shut);

            const body = el('div', 'kv-read-body');
            const content = el('div', 'kv-read-content');
            let toc = [];
            if (view.leer) content.append(el('p', 'kv-empty', 'Noch ohne Inhalt'));
            else if (view.text) {
                const md = renderMarkdown(view.text);
                content.innerHTML = linkMentions(md.html, titles, row.id);   // aus maskiertem Text gebaut (renderMarkdown)
                content.classList.add('kv-md');
                toc = md.headings;
            } else if (cardFormat(row) === 'table' && tableOf(row)) {
                content.append(tableOf(row));
            } else {
                for (const part of view.abschnitte) content.append(section(part.ueberschrift, part.zeilen));
                // a Kanban: its columns next to each other, as on a board
                if (cardFormat(row) === 'kanban') content.classList.add('kv-kanban');
            }
            if (view.quellen.length) {
                const box = el('section', 'kv-section kv-links kv-quellen');
                box.append(el('h3', null, view.quellen.length === 1 ? 'Geschrieben aus dieser Karte' : `Geschrieben aus diesen Karten (${view.quellen.length})`));
                const list = el('div', 'kv-link-list');
                for (const source of view.quellen) {
                    let go;
                    if (source.wurzel) {
                        // the root of a white paper, first in its list: marked like the kind of a connection
                        go = el('button', 'kv-link-btn kv-quelle-wurzel');
                        go.append(el('span', 'kv-link-art', 'Wurzel'), el('span', null, source.titel));
                    } else go = el('button', 'kv-link-btn', source.titel);
                    go.type = 'button';
                    go.title = source.wurzel ? 'Die Wurzel dieses White Papers – Karte öffnen' : 'Karte öffnen';
                    go.addEventListener('click', () => open(source.id));
                    list.append(go);
                }
                box.append(list);
                content.append(box);
            }
            if (view.verbindungen.length) {
                const box = el('section', 'kv-section kv-links');
                box.append(el('h3', null, view.verbindungen.length === 1 ? 'Verbindung' : `Verbindungen (${view.verbindungen.length})`));
                const list = el('div', 'kv-link-list');
                for (const link of view.verbindungen) {
                    const go = el('button', 'kv-link-btn');
                    go.type = 'button';
                    go.append(el('span', 'kv-link-art', link.art), el('span', null, link.titel));
                    go.addEventListener('click', () => open(link.id));
                    list.append(go);
                }
                box.append(list);
                content.append(box);
            }
            const long = (view.text && view.text.length > LONG_TEXT) || toc.length >= 3;
            if (long && toc.length >= 2) {
                const nav = el('nav', 'kv-toc');
                nav.append(el('div', 'kv-toc-head', 'Inhalt'));
                for (const h of toc) {
                    const jump = el('button', 'kv-toc-item kv-toc-' + Math.min(h.level, 3), h.text);
                    jump.type = 'button';
                    jump.addEventListener('click', () => {
                        const target = content.querySelector('#' + h.anchor);
                        if (target) body.scrollTop = target.offsetTop - content.offsetTop;
                    });
                    nav.append(jump);
                }
                body.append(nav);
                body.classList.add('kv-with-toc');
            }
            body.append(content);
            panel.append(head, body);
            reader.replaceChildren(panel);
            reader.dataset.cardId = openId;
            if (sameCard) body.scrollTop = keep;
        }

        function open(id) {
            if (!id || !rows.some((r) => r.id === id)) return false;
            const first = reader.hidden;
            openId = id;
            reader.dataset.cardId = '';
            reader.hidden = false;
            renderReader();
            if (first) {
                const shut = reader.querySelector('.kv-close');
                if (shut && shut.focus) shut.focus();
            }
            return true;
        }

        function close() {
            const was = openId;
            openId = null;
            knoepfe.leser = [];
            reader.hidden = true;
            reader.replaceChildren();
            reader.dataset.cardId = '';
            const card = was && grid.querySelector(`[data-card-id="${was.replace(/"/g, '')}"]`);
            if (card && card.focus) card.focus();
        }

        reader.addEventListener('click', (e) => { if (e.target === reader) close(); });
        // Links: im Browser des Systems, nie in der App (preload: vibemind.openExternal, main prueft erneut)
        const openUrl = typeof options.openUrl === 'function' ? options.openUrl : (url) => {
            const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
            const api = win && win.vibemind;
            if (api && typeof api.openExternal === 'function') api.openExternal(url);
        };
        const followLink = (e) => {
            const target = e.target && typeof e.target.closest === 'function' ? e.target.closest('.kv-link[data-url]') : null;
            if (!target) return;
            if (e.type === 'keydown' && e.key !== 'Enter') return;
            e.preventDefault();
            e.stopPropagation();
            const url = safeUrl(target.getAttribute('data-url'));
            if (url) openUrl(url);
        };
        reader.addEventListener('click', followLink);
        reader.addEventListener('keydown', followLink);
        // a card named in the text opens in the same reader
        const followMention = (e) => {
            const target = e.target && typeof e.target.closest === 'function' ? e.target.closest('.kv-jump[data-card-id]') : null;
            if (!target) return;
            if (e.type === 'keydown' && e.key !== 'Enter') return;
            e.preventDefault();
            e.stopPropagation();
            open(target.getAttribute('data-card-id'));
        };
        reader.addEventListener('click', followMention);
        reader.addEventListener('keydown', followMention);
        // Esc schliesst die Karte und nur die Karte: die App darf dabei die Bubble nicht verlassen.
        const onKey = (e) => {
            if (e.key !== 'Escape' || reader.hidden || !rootEl.isConnected) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        };
        doc.addEventListener('keydown', onKey, true);
        // Tippen in der Suche steuert nicht die 3D-Welt (Pfeile wechseln dort den Space).
        search.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && search.value) { search.value = ''; renderGrid(); }
            e.stopPropagation();
        });
        search.addEventListener('input', renderGrid);
        // step -1 kleiner, +1 groesser; die feste Leiste der Bubble (bubble-bar.js) ruft das auch
        const zoom = (step) => {
            const next = Math.max(0, Math.min(SIZES.length - 1, size + (step < 0 ? -1 : 1)));
            if (next === size) return false;
            size = next;
            applySize();
            remember(doc, 'vibemind.karten.groesse', size);
            later(drawLines);
            return true;
        };
        smaller.addEventListener('click', () => zoom(-1));
        bigger.addEventListener('click', () => zoom(1));
        todoBtn.addEventListener('click', () => {
            todosAn = !todosAn;
            remember(doc, 'vibemind.karten.todos', todosAn ? '1' : '0');
            renderGrid();
        });
        const onResize = () => later(drawLines);
        if (doc.defaultView && typeof doc.defaultView.addEventListener === 'function') doc.defaultView.addEventListener('resize', onResize);
        graph.addEventListener('click', () => options.onGraph());
        // Wheel und Ziehen gehoeren dem Raster, nicht dem Canvas darunter.
        rootEl.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
        rootEl.addEventListener('mousedown', (e) => e.stopPropagation());

        return {
            element: rootEl,
            mount(container) {
                if (rootEl.parentNode !== container) { container.innerHTML = ''; container.append(rootEl); }
            },
            update(nodes, newEdges) {
                const next = items(nodes).map(rowOf).filter((r) => r.id);
                const sig = JSON.stringify([next, items(newEdges)]);
                if (sig === signature) return false;
                signature = sig;
                rows = next.slice().sort((a, b) => cardTitle(a).localeCompare(cardTitle(b), 'de'));
                edges = items(newEdges).filter(isMap);
                titles = new Map(rows.map((r) => [r.id, cardTitle(r)]));
                renderGrid();
                if (openId) renderReader();
                return true;
            },
            open,
            close,
            /** The root of the bubble (metadata.wurzel); null clears it. Redraws only on a change. */
            setRoot(id) {
                const next = id != null && String(id) ? String(id) : null;
                if (next === rootId) return false;
                rootId = next;
                renderGrid();
                if (openId) renderReader();
                return true;
            },
            /**
             * The drawn to-dos (bewertung-panel.js flaechenTodos) and { gesperrt, onTodo, onPanel }.
             * An empty list hides them and the switch. Redraws only on a change.
             */
            setTodos(list, opts = {}) {
                const next = Array.isArray(list) ? list.filter((t) => t && Number.isInteger(t.nr) && Array.isArray(t.karten)) : [];
                const sig = JSON.stringify([next, opts.gesperrt || '']);
                todoOpts = { gesperrt: opts.gesperrt || '', onTodo: opts.onTodo, onPanel: opts.onPanel };
                if (sig === todoSig) return false;
                todoSig = sig;
                todos = next;
                if (todoOffen !== null && !todos.some((t) => t.nr === todoOffen)) todoOffen = null;
                renderGrid();
                return true;
            },
            get todos() { return todos.slice(); },
            get todosAn() { return todosAn; },
            get rootId() { return rootId; },
            get openId() { return openId; },
            get count() { return rows.length; },
            get query() { return search.value; },
            /** Was die feste Leiste der Bubble zeigt: Anzahl, Treffer der Suche, Zoomgrenzen. */
            get state() {
                const shown = rows.filter((row) => matches(cardTitle(row), search.value)).length;
                return { count: rows.length, shown, query: search.value, smaller: size > 0, bigger: size < SIZES.length - 1 };
            },
            zoom,
            setQuery(text) { search.value = text; renderGrid(); },
            destroy() {
                for (const key of [...oeffnungen.keys()]) setzeOeffnung(key, null);
                doc.removeEventListener('keydown', onKey, true);
                if (doc.defaultView && typeof doc.defaultView.removeEventListener === 'function') doc.defaultView.removeEventListener('resize', onResize);
                rootEl.remove();
            },
        };
    }

    return {
        FORMAT_NAMES, CARD_LINES, CARD_LINE_CHARS, SIZES,
        rowOf, cardFormat, plain, cardTitle, cardSource, cardShort, cardRead, verweisOf, cardLinks, cardSources, linkMentions,
        renderMarkdown, escapeHtml, safeUrl, headingOf, searchKey, matches, board, isGroupHead, grouped,
    };
});
