// The chat column of the tab "Abrechnung" (abrechnung-chat/index.html, Pipeline Teil C, Aufgabe 8), in a
// stand-in document as auftraege-page.test.js does it. Invented sentences only, no real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TEXT } = require('./abrechnung-chat');

const html = fs.readFileSync(path.join(__dirname, 'abrechnung-chat', 'index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

function element(tag) {
    const el = { tag, children: [], textContent: '', value: '', disabled: false, className: '', listeners: {}, attributes: {}, parent: null,
        set innerHTML(_) { throw new Error('innerHTML is not used'); },
        setAttribute(name, value) { el.attributes[name] = String(value); },
        append(...c) { for (const x of c) { if (x && typeof x === 'object') x.parent = el; } el.children.push(...c); },
        replaceChildren(...c) { el.children = []; el.append(...c); },
        remove() { if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); },
        contains(x) { return el.children.includes(x); },
        focus() {},
        addEventListener(type, fn) { el.listeners[type] = fn; } };
    return el;
}

/** The page with a bridge whose answers the test gives one by one. */
function page({ stand = { agent: 'abrechnung' } } = {}) {
    const root = element('main');
    const sent = [];
    const answers = [];
    const document = {
        getElementById: (id) => (id === 'spalte' ? root : null),
        createElement: (tag) => element(tag),
        createTextNode: (text) => ({ textContent: text }),
    };
    const window = { abrechnungChat: {
        stand: async () => stand,
        senden: (text) => { sent.push(text); return new Promise((resolve, reject) => answers.push({ resolve, reject })); },
    } };
    vm.runInNewContext(script, { document, window });
    const all = (el, found = []) => { for (const c of el.children || []) { found.push(c); all(c, found); } return found; };
    const one = (tag) => all(root).find((el) => el.tag === tag);
    const log = all(root).find((el) => el.attributes.role === 'log');
    return {
        root, sent, answers, log,
        feld: one('textarea'),
        knopf: all(root).find((el) => el.tag === 'button'),
        texts: () => all(root).map((el) => el.textContent),
        lines: () => log.children.map((el) => [el.className.replace('nachricht ', ''), el.textContent]),
        type(text) { this.feld.value = text; },
        ctrlEnter() { let stopped = false; this.feld.listeners.keydown({ key: 'Enter', ctrlKey: true, preventDefault() { stopped = true; } }); return stopped; },
    };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('the column: head, history as a log, a field of 4000 characters, the button and the note', async () => {
    const p = page();
    await flush();
    const texts = p.texts();
    assert.ok(texts.includes('Abrechnungs-Agent'));
    assert.ok(texts.includes('Senden'));
    assert.ok(texts.includes('Der Agent legt nur Entwürfe an. Senden und Vertrag bleiben bei Ihnen.'));
    assert.equal(p.log.attributes['aria-live'], 'polite');
    assert.equal(p.feld.placeholder, 'Nachricht an den Abrechnungs-Agenten (Strg+Enter sendet)');
    assert.equal(p.feld.maxLength, 4000);
    assert.equal(p.feld.disabled, false);
    assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/, 'text goes in as textContent only');
    assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
});

test('Ctrl+Enter sends the sentence once; the field is locked while the agent works', async () => {
    const p = page();
    await flush();
    p.type('  Entwurf für probe-projekt  ');
    assert.equal(p.ctrlEnter(), true);
    assert.deepEqual(p.sent, ['Entwurf für probe-projekt']);
    assert.equal(p.feld.disabled, true);
    assert.equal(p.knopf.disabled, true);
    assert.equal(p.feld.value, '');
    assert.deepEqual(p.lines(), [['ich', 'Entwurf für probe-projekt'], ['hinweis', 'Der Abrechnungs-Agent arbeitet …']]);

    p.type('noch einmal');
    p.ctrlEnter();
    p.knopf.listeners.click();
    assert.equal(p.sent.length, 1, 'nothing more while the answer runs');

    p.answers[0].resolve({ ok: true, reply: 'Entwurf <b>angelegt</b>.', newSession: false });
    await flush();
    assert.deepEqual(p.lines(), [['ich', 'Entwurf für probe-projekt'], ['agent', 'Entwurf <b>angelegt</b>.']], 'the answer stays text');
    assert.equal(p.feld.disabled, false);
    assert.equal(p.knopf.disabled, false);
});

test('Enter alone does not send; an empty field sends nothing', async () => {
    const p = page();
    await flush();
    p.type('Satz');
    let stopped = false;
    p.feld.listeners.keydown({ key: 'Enter', ctrlKey: false, preventDefault() { stopped = true; } });
    assert.equal(stopped, false);
    p.type('   ');
    p.ctrlEnter();
    p.knopf.listeners.click();
    assert.deepEqual(p.sent, []);
    assert.deepEqual(p.lines(), []);
});

test('ok: false shows the error; a bridge that throws shows the calm sentence', async () => {
    const p = page();
    await flush();
    p.type('Eins');
    p.knopf.listeners.click();
    p.answers[0].resolve({ ok: false, error: TEXT.keinAgent });
    await flush();
    assert.deepEqual(p.lines().at(-1), ['hinweis', TEXT.keinAgent]);

    p.type('Zwei');
    p.knopf.listeners.click();
    p.answers[1].reject(new Error('weg'));
    await flush();
    assert.deepEqual(p.lines().at(-1), ['hinweis', TEXT.fehlgeschlagen]);
    assert.equal(p.feld.disabled, false);
});

test('newSession clears the history down to the last sentence', async () => {
    const p = page();
    await flush();
    p.type('Eins');
    p.knopf.listeners.click();
    p.answers[0].resolve({ ok: true, reply: 'Antwort eins' });
    await flush();
    p.type('Zwei');
    p.knopf.listeners.click();
    p.answers[1].resolve({ ok: true, reply: 'Antwort zwei', newSession: true });
    await flush();
    assert.deepEqual(p.lines(), [['hinweis', TEXT.neueSitzung], ['ich', 'Zwei'], ['agent', 'Antwort zwei']]);
});

test('ok: true without a reply makes no empty bubble; it says the agent did not answer', async () => {
    const p = page();
    await flush();
    for (const reply of ['', '   ', undefined, null]) {
        p.type('Satz');
        p.knopf.listeners.click();
        p.answers.at(-1).resolve({ ok: true, reply });
        await flush();
        assert.deepEqual(p.lines().at(-1), ['hinweis', TEXT.fehlgeschlagen], String(reply));
    }
    assert.equal(p.lines().filter(([art]) => art === 'agent').length, 0);
});

test('newSession together with ok: false clears the history and shows the error', async () => {
    const p = page();
    await flush();
    p.type('Eins');
    p.knopf.listeners.click();
    p.answers[0].resolve({ ok: true, reply: 'Antwort eins' });
    await flush();
    p.type('Zwei');
    p.knopf.listeners.click();
    p.answers[1].resolve({ ok: false, error: TEXT.keinAgent, newSession: true });
    await flush();
    assert.deepEqual(p.lines(), [['hinweis', TEXT.neueSitzung], ['ich', 'Zwei'], ['hinweis', TEXT.keinAgent]]);
    assert.equal(p.feld.disabled, false);
});

test('a column the main process does not let in says so and sends nothing', async () => {
    const p = page({ stand: { ok: false, error: 'Nicht erlaubt.' } });
    await flush();
    assert.deepEqual(p.lines(), [['hinweis', 'Nicht erlaubt.']]);
    assert.equal(p.feld.disabled, true);
    assert.equal(p.knopf.disabled, true);
});
