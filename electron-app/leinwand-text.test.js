// Text aus der Datenbank steht auf der Leinwand als Text, nie als HTML. Die DOM-Attrappe laesst innerHTML
// nur leer oder als fertiges SVG von Mermaid zu: Jedes andere Setzen laesst den Test scheitern.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const AUSBRUCH = '</textarea><img src=x onerror=alert(1)>';
const ATTRIBUT = '"><script>alert(1)</script>';
const BOESE = [AUSBRUCH, ATTRIBUT];
const SVG = '<svg id="von-mermaid"></svg>';

const quelle = (name) => fs.readFileSync(path.join(__dirname, 'renderer', name), 'utf8');

/** Ein Element, soweit die Leinwand es braucht. Text sind Knoten mit tag '#text'. */
function element(tag, made) {
    let text = '';
    const own = {
        tag, children: [], attrs: {}, listeners: {}, dataset: {}, style: {}, className: '', parent: null, scrollHeight: 0,
        classList: {
            add: (c) => { own.className = `${own.className} ${c}`.trim(); },
            remove: (c) => { own.className = own.className.split(' ').filter((x) => x !== c).join(' '); },
            contains: (c) => own.className.split(' ').includes(c),
        },
        append(...parts) {
            for (const part of parts) {
                const child = typeof part === 'string' ? element('#text', made) : part;
                if (typeof part === 'string') child.textContent = part;
                child.parent = own;
                own.children.push(child);
            }
        },
        appendChild(child) { own.append(child); return child; },
        removeChild(child) { own.children = own.children.filter((c) => c !== child); return child; },
        replaceChildren(...parts) { own.children = []; text = ''; own.append(...parts); },
        addEventListener(type, fn) { (own.listeners[type] = own.listeners[type] || []).push(fn); },
        setAttribute(name, value) { own.attrs[name] = String(value); },
        removeAttribute(name) { delete own.attrs[name]; },
        querySelector(selector) { return own.querySelectorAll(selector)[0] || null; },
        querySelectorAll(selector) {
            const last = selector.trim().split(/\s+/).pop();
            return alle(own).slice(1).filter((n) => (last[0] === '.' ? n.classList.contains(last.slice(1))
                : last[0] === '#' ? n.id === last.slice(1) : n.tag === last));
        },
        get firstChild() { return own.children[0] || null; },
        get textContent() { return text + own.children.map((c) => c.textContent).join(''); },
        set textContent(value) { own.children = []; text = value == null ? '' : String(value); },
        get innerHTML() { throw new Error('innerHTML gelesen'); },
        set innerHTML(html) {
            own.children = [];
            text = '';
            if (html === '') return;
            assert.equal(html, SVG, 'innerHTML nur fuer das SVG von Mermaid');
            own.append(element('svg', made));
        },
    };
    made.push(own);
    return own;
}

function alle(node) { return [node, ...node.children.flatMap(alle)]; }
const tags = (node) => alle(node).map((n) => n.tag).filter((t) => t !== '#text');

/** Eine renderer-Datei in einem Fenster aus Attrappen. */
function laden(datei, extra = {}) {
    const made = [];
    const body = element('body', made);
    const document = {
        body, createElement: (tag) => element(tag, made), createTextNode: (t) => { const n = element('#text', made); n.textContent = t; return n; },
        addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    };
    const window = { ...extra };
    vm.runInNewContext(quelle(datei), {
        window, document, console: { log() {}, warn() {}, error() {} },
        requestAnimationFrame: (fn) => fn(), setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    });
    return { window, document, body };
}

function leinwand() {
    const { window, document } = laden('universe_canvas.js');
    const canvas = Object.create(window.UniverseCanvas.prototype);
    Object.assign(canvas, { nodes: new Map(), edges: [], canvasCenter: 0, nodesContainer: document.createElement('div') });
    const inhalt = (type, content) => {
        const el = document.createElement('div');
        canvas.fillNodeContent(el, { id: 'a1b2c3d4', type, content }, document);
        return el;
    };
    return { canvas, document, inhalt };
}

test('Notiz: der Text steht woertlich im Textfeld', () => {
    for (const text of BOESE) {
        const el = leinwand().inhalt('note', { text });
        assert.deepEqual(tags(el), ['div', 'textarea']);
        assert.equal(el.children[0].textContent, text);
        assert.equal(el.children[0].placeholder, 'Enter your note...');
    }
    assert.equal(leinwand().inhalt('note', undefined).children[0].textContent, '');
});

test('White Paper, Feature und unbekannte Art: der Text steht woertlich in ihrem Feld', () => {
    const felder = { whitepaper: 'whitepaper-preview', feature_doc: 'whitepaper-preview', feature_index: 'whitepaper-preview',
        feature: 'feature-content', idee_xy: 'node-text' };
    for (const [type, klasse] of Object.entries(felder)) {
        for (const text of BOESE) {
            const el = leinwand().inhalt(type, { text });
            assert.deepEqual(tags(el), ['div', 'div'], type);
            assert.equal(el.children[0].className, klasse);
            assert.equal(el.children[0].textContent, text);
        }
        assert.equal(leinwand().inhalt(type, null).textContent, '', type);
    }
});

test('Link: Adresse woertlich im Feld und in der Vorschau, href nur fuer http und https', () => {
    for (const url of [...BOESE, 'javascript:alert(1)', 'java\nscript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'file:///C:/geheim']) {
        const el = leinwand().inhalt('link', { url });
        assert.deepEqual(tags(el), ['div', 'input', 'a']);
        const [feld, vorschau] = el.children;
        assert.deepEqual([feld.className, feld.type, feld.value], ['link-input', 'url', url]);
        assert.deepEqual([vorschau.className, vorschau.textContent], ['link-preview', url]);
        assert.ok(!('href' in vorschau), url);
    }
    for (const url of ['https://example.org/a?b=1&c=2', 'http://example.org/', 'HTTPS://example.org/']) {
        const vorschau = leinwand().inhalt('link', { url }).children[1];
        assert.deepEqual([vorschau.href, vorschau.target, vorschau.textContent], [url, '_blank', url]);
    }
    const leer = leinwand().inhalt('link', {});
    assert.equal(leer.children[0].value, 'https://', 'neuer Link: Vorgabe wie bisher');
});

test('Bild: nur http, https und data:image ohne SVG, sonst der Platzhalter', () => {
    for (const url of ['https://example.org/a.png', 'http://example.org/a.png', 'data:image/png;base64,AAAA']) {
        const el = leinwand().inhalt('image', { url, caption: ATTRIBUT });
        assert.deepEqual(tags(el), ['div', 'img']);
        assert.deepEqual([el.children[0].src, el.children[0].alt], [url, ATTRIBUT]);
    }
    for (const url of [...BOESE, '', undefined, 'x', 'javascript:alert(1)', 'file:///C:/a.png', '\\\\rechner\\a.png', 'data:text/html,x',
        'data:image/svg+xml,<svg/>', 'data:image/SVG+xml,<svg/>', 'data:image/\nsvg+xml,<svg/>', { a: 1 }]) {
        const el = leinwand().inhalt('image', { url });
        assert.deepEqual(tags(el), ['div', 'div'], String(url));
        assert.deepEqual([el.children[0].className, el.children[0].textContent], ['image-placeholder', 'Drop image or paste URL']);
    }
    assert.equal(leinwand().inhalt('image', { url: 'https://example.org/a.png' }).children[0].alt, 'Image');
});

test('renderNode: Tippen in der Notiz wird weiter gespeichert', () => {
    const { canvas } = leinwand();
    const gespeichert = [];
    canvas.updateNodeContent = (id, content) => gespeichert.push([id, content.text]);
    const el = canvas.renderNode({ id: 'a1b2c3d4', type: 'note', content: { title: AUSBRUCH, text: ATTRIBUT } });
    assert.equal(el.querySelector('.node-title').textContent, AUSBRUCH);
    const feld = el.querySelector('textarea');
    assert.equal(feld.textContent, ATTRIBUT);
    for (const fn of feld.listeners.input) fn({ target: { value: 'neu' } });
    assert.deepEqual(gespeichert, [['a1b2c3d4', 'neu']]);
    assert.ok(!tags(el).some((t) => t === 'img' || t === 'script'));
});

test('Nummer fuer die Sprache vor dem Titel: Nummer und Titel sind Text', () => {
    const { canvas } = leinwand();
    const el = canvas.renderNode({ id: 'a1b2c3d4', type: 'idee_xy', content: { title: AUSBRUCH, text: '' } });
    canvas.updateNodeIndices([{ id: 'a1b2c3d4', index: ATTRIBUT }]);
    const titel = el.querySelector('.node-title');
    assert.deepEqual(tags(titel), ['span', 'span']);
    assert.equal(titel.querySelector('.voice-index').textContent, ATTRIBUT);
    assert.equal(titel.textContent, `${ATTRIBUT} ${AUSBRUCH}`);
    canvas.clearNodeIndices();
    assert.equal(titel.textContent, AUSBRUCH);
});

function strukturiert(content) {
    const { window, document } = laden('rich_content_renderer.js');
    const renderer = new window.RichContentRenderer(document.createElement('div'));
    return renderer.contentTypes[content.type](content);
}

test('strukturierte Karten: Empfehlung, Hinweise, Position und Actions sind Text mit fetter Beschriftung', () => {
    for (const text of BOESE) {
        const faelle = [
            [{ type: 'pros_cons_table', pros: [], cons: [], summary: { recommendation: text } }, 'Empfehlung:', text],
            [{ type: 'technical_specs', specifications: [], implementation_notes: text }, 'Hinweise:', text],
            [{ type: 'swot', summary: { strategic_position: text } }, 'Position:', text],
            [{ type: 'swot', summary: { key_actions: [text, 'Zelt'] } }, 'Actions:', `${text}, Zelt`],
        ];
        for (const [content, beschriftung, erwartet] of faelle) {
            const el = strukturiert(content);
            const fett = alle(el).find((n) => n.tag === 'strong' && n.textContent === beschriftung);
            assert.ok(fett, beschriftung);
            assert.equal(fett.parent.textContent, `${beschriftung} ${erwartet}`);
            assert.ok(!tags(el).some((t) => t === 'img' || t === 'script'), beschriftung);
        }
    }
});

test('strukturierter Link und strukturiertes Bild: dieselbe Regel fuer Adressen', () => {
    const link = (url) => strukturiert({ type: 'link', url, text: AUSBRUCH }).querySelector('a');
    assert.equal(link('https://example.org/').href, 'https://example.org/');
    assert.equal(link('https://example.org/').textContent, AUSBRUCH);
    for (const url of ['javascript:alert(1)', 'java\tscript:alert(1)', undefined]) assert.ok(!('href' in link(url)), String(url));
    const bild = (src) => strukturiert({ type: 'image', src, alt: ATTRIBUT }).querySelector('img');
    assert.equal(bild('https://example.org/a.png').src, 'https://example.org/a.png');
    for (const src of ['file:///C:/a.png', 'data:image/svg+xml,<svg/>', undefined]) assert.ok(!('src' in bild(src)), String(src));
    assert.equal(bild('x').alt, ATTRIBUT);
});

/** Das Formatfeld nach dem Oeffnen; render ist mermaid.render. */
async function formatfeld(node, render) {
    const { window, body } = laden('format-renderer.js', render ? { mermaid: { render } } : {});
    window.openFormatPanel(node, { zoom: false });
    await new Promise((done) => setImmediate(done));
    return body.querySelector('#format-card-body');
}

test('Formatfeld ohne Zeichner: Formatname und rohes JSON sind Text', async () => {
    for (const text of BOESE) {
        const cj = { type: text, feld: text };
        const feld = await formatfeld({ id: 'a1b2c3d4', title: text, content_json: cj });
        assert.deepEqual(tags(feld), ['div', 'div', 'pre']);
        assert.equal(feld.children[0].textContent, `No renderer for format "${text}". Raw JSON:`);
        assert.equal(feld.children[1].textContent, JSON.stringify(cj, null, 2));
    }
});

test('Formatfeld: Fehlertext von Mermaid ist Text, das SVG kommt unveraendert', async () => {
    const node = { id: 'a1b2c3d4', title: 'Stadtfest', content_json: { type: 'swot', subject: 'Stadtfest' } };
    const fehler = await formatfeld(node, async () => { throw new Error(AUSBRUCH); });
    assert.deepEqual(tags(fehler), ['div', 'div']);
    assert.equal(fehler.textContent, `Mermaid render error: ${AUSBRUCH}`);

    const bild = await formatfeld(node, async () => ({ svg: SVG }));
    assert.deepEqual(tags(bild), ['div', 'div', 'div', 'svg']);
    assert.equal(bild.children[0].textContent, 'swot');
    assert.equal(bild.children[1].className, 'format-card-svg-host');
    assert.equal(bild.querySelector('svg').style.width, '100%', 'das Bild fuellt weiter sein Feld');

    assert.equal((await formatfeld(node)).textContent, 'Mermaid not loaded');
    assert.equal((await formatfeld({ id: 'a1b2c3d4' })).textContent, 'No structured content for this idea.');
});

// Mermaid liest Beschriftungen als HTML: aus <img src=x> im Titel wurde auch mit 'strict' ein Bild.
test('Beschriftungen fuer Mermaid: spitze Klammern als Zeichen, Zeilenumbrueche bleiben', async () => {
    const texte = [];
    const render = async (id, text) => { texte.push(text); return { svg: SVG }; };
    const boese = '<img src=x onerror=alert(1)>';
    const karten = [
        { type: 'kanban', columns: [{ name: boese, cards: [{ title: boese }] }] },
        { type: 'mindmap', title: boese, branches: [{ text: boese }] },
        { type: 'flowchart', nodes: [{ id: 'a', label: boese }], edges: [{ from: 'a', to: 'a', label: boese }] },
        { type: 'table', columns: [boese], rows: [[boese]] },
        { type: 'swot', subject: 'Zelt<br>Bühne<BR />Licht' },
    ];
    for (const content_json of karten) await formatfeld({ id: 'a1b2c3d4', content_json }, render);
    assert.equal(texte.length, karten.length);
    for (const text of texte.slice(0, -1)) {
        assert.doesNotMatch(text, /<img/);
        assert.match(text, /#lt;img src=x onerror=alert\(1\)#gt;/);
    }
    assert.match(texte.at(-1), /SWOT\["Zelt<br\/>Bühne<br\/>Licht"\]/);

    const { window } = laden('mermaid-layout.js');
    const { graph } = window.VibeMermaidGraph.build([
        { id: 'a1', title: '<img src=x onerror=a>', content_json: { type: '<img src=y>' } },
        { id: 'b1', title: 'Zelt<br/>Bühne' },
    ], []);
    assert.doesNotMatch(graph, /<img/i);
    assert.match(graph, /n_a1\["#lt;img src=x onerror=a#gt; /);
    assert.match(graph, /n_b1\["Zelt<br\/>Bühne"\]/);
});

test('Mermaid laeuft mit securityLevel strict', async () => {
    let config = null;
    const mermaid = { initialize: (c) => { config = c; }, render: async () => ({ svg: '' }) };
    const { window, document } = laden('mermaid-layout.js', { mermaid });
    await window.renderMermaidIntoContainer(document.createElement('div'), [{ id: 'a1', title: 'Zelt', content_json: null }], []);
    assert.equal(config.securityLevel, 'strict');
});

test('im Quelltext setzt innerHTML nur Leeres, feste Vorlagen oder das SVG von Mermaid', () => {
    for (const datei of ['universe_canvas.js', 'rich_content_renderer.js', 'format-renderer.js', 'mermaid-layout.js']) {
        const text = quelle(datei);
        assert.doesNotMatch(text, /insertAdjacentHTML|outerHTML|document\.write/, datei);
        for (const treffer of text.matchAll(/\.innerHTML\s*\+?=\s*(`[^`]*`|[^;\n]*);/g)) {
            const wert = treffer[1];
            const fest = wert === "''" || (wert[0] === '`' && !wert.includes('${'));
            assert.ok(fest || /^(result\.)?svg$/.test(wert), `${datei}: innerHTML = ${wert.slice(0, 80)}`);
        }
    }
});
