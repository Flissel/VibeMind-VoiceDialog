// The place of a sentence, typed or spoken, and where a sentence came from (session, kind of input).
// All sentences and titles here are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { withPlace, answerFor } = require('./renderer/satz-ort');
const { chatMessage, withOrigin, withChatOrigin, withSession, withoutTypedMark, SESSION_ENV, TYPED } = require('./chat-input');

const B1 = '0a1b2c3d';

test('in the Ideas space the view is the open bubble or the overview', () => {
    const open = { space: 'ideas', bubble: { id: B1, title: 'Thema A' }, cards: [] };
    assert.deepEqual(withPlace(open, {}), { ...open, ansicht: 'bubble' });
    assert.deepEqual(withPlace({ space: 'ideas', bubble: null }, {}), { space: 'ideas', bubble: null, ansicht: 'uebersicht' });
    assert.equal(open.ansicht, undefined, 'the context of the caller is not changed in place');
});

test('other spaces carry no view yet, only the space before', () => {
    assert.deepEqual(withPlace({ space: 'sales' }, { previous: 'ideas' }), { space: 'sales', vorheriger_reiter: 'ideas' });
    assert.deepEqual(withPlace({ space: 'sales' }, { previous: 'sales' }), { space: 'sales' }, 'the same space is no space before');
    assert.deepEqual(withPlace({ space: 'sales' }, {}), { space: 'sales' });
    for (const previous of ['Nicht Ok', 'a b', '', 7, null, undefined, 'x'.repeat(33)]) {
        assert.deepEqual(withPlace({ space: 'sales' }, { previous }), { space: 'sales' }, String(previous));
    }
});

test('a context without a plain space stays as it is', () => {
    for (const context of [undefined, null, 'ideas', [], {}, { space: 7 }, { space: 'Nicht Ok' }]) {
        assert.deepEqual(withPlace(context, { previous: 'ideas' }), context);
    }
});

test('the answer to ort_frage is the context a typed sentence would carry right now', () => {
    const now = () => ({ space: 'ideas', bubble: { id: B1, title: 'Thema A' }, cards: [{ id: 'k1', title: 'Karte 1' }] });
    assert.deepEqual(answerFor({ type: 'ort_frage', id: 'abc-123' }, now, { previous: 'sales' }), {
        type: 'ort_stand', id: 'abc-123',
        context: { space: 'ideas', bubble: { id: B1, title: 'Thema A' }, cards: [{ id: 'k1', title: 'Karte 1' }],
            ansicht: 'bubble', vorheriger_reiter: 'sales' },
    });
});

test('a question without a plain id gets no answer; a failing context gives an empty one', () => {
    for (const id of [undefined, '', 7, 'mit leer', 'x'.repeat(65)]) {
        assert.equal(answerFor({ type: 'ort_frage', id }, () => ({ space: 'ideas' }), {}), null, String(id));
    }
    assert.equal(answerFor(null, () => ({ space: 'ideas' }), {}), null);
    assert.deepEqual(answerFor({ id: 'q1' }, () => { throw new Error('page broke'); }, {}), { type: 'ort_stand', id: 'q1', context: null });
    assert.deepEqual(answerFor({ id: 'q1' }, undefined, {}), { type: 'ort_stand', id: 'q1', context: null });
});

test('every sentence of the window carries the session; only one sent by the person says "getippt"', () => {
    const typed = withOrigin(chatMessage('Öffne den Rechner', { space: 'desktop' }, true, 'p'), 's1');
    assert.deepEqual(typed, { type: 'chat_text_input', text: 'Öffne den Rechner',
        context: { space: 'desktop', eingabe: TYPED, sitzung: 's1', eingabe_art: TYPED }, eingabe_beleg: 'p' });
    const other = withOrigin(chatMessage('Fasse zusammen', { space: 'ideas' }, false, 'p'), 's1');
    assert.deepEqual(other, { type: 'chat_text_input', text: 'Fasse zusammen', context: { space: 'ideas', sitzung: 's1' } });
    // a sentence without any context stays without one: a context is a signal of its own for the Brain
    assert.deepEqual(withOrigin(chatMessage('x', undefined, false, 'p'), 's1'), { type: 'chat_text_input', text: 'x' });
    assert.deepEqual(withOrigin({ type: 'chat_text_input', text: 'x', context: {} }, 's1'), { type: 'chat_text_input', text: 'x', context: {} });
    // the one way to Python adds it to a sentence of a chat field and to nothing else
    assert.deepEqual(withChatOrigin(chatMessage('Öffne den Rechner', { space: 'desktop' }, true, 'p'), 's1'), typed);
    assert.deepEqual(withChatOrigin({ type: 'chat_text_input', text: 'x', context: { space: 'clawport', trace_id: 't1' } }, 's1').context,
        { space: 'clawport', trace_id: 't1', sitzung: 's1' }, 'the Dashboard chat names its session too');
    for (const other of [{ type: 'get_bubbles' }, { type: 'ort_stand', id: 'q1', context: { space: 'ideas' } }, null, 'x']) {
        assert.deepEqual(withChatOrigin(other, 's1'), other);
    }
});

test('the page cannot say how a sentence came in, nor which session it belongs to', () => {
    const claimed = chatMessage('x', { space: 'ideas', eingabe_art: 'getippt', sitzung: 'fremd' }, false, 'p');
    assert.deepEqual(withOrigin(claimed, 's1').context, { space: 'ideas', sitzung: 's1' });
    const forged = { type: 'chat_text_input', text: 'x', context: { space: 'ideas', eingabe_art: 'getippt', sitzung: 'fremd' } };
    assert.deepEqual(withoutTypedMark(forged), { type: 'chat_text_input', text: 'x', context: { space: 'ideas' } });
    assert.equal(forged.context.sitzung, 'fremd', 'the message of the sender is not changed in place');
    const given = chatMessage('x', { space: 'ideas' }, false, 'p');
    withOrigin(given, 's1');
    assert.deepEqual(given.context, { space: 'ideas' }, 'the message is not changed in place');
    for (const odd of [null, undefined, 'x', []]) assert.deepEqual(withOrigin(odd, 's1'), odd);
});

test('the session is new with every start and reaches Python through its environment', () => {
    assert.equal(SESSION_ENV, 'VIBEMIND_SITZUNG');
    assert.deepEqual(withSession({ A: '1' }, 's1'), { A: '1', VIBEMIND_SITZUNG: 's1' });
    const real = withOrigin({ type: 'chat_text_input', text: 'x', context: { space: 'ideas' } }).context.sitzung;
    assert.match(real, /^[0-9a-f]{32}$/);
    assert.equal(withSession({})[SESSION_ENV], real, 'typed and spoken sentences of one start share it');
});

// The examples are the contract with the Brain (vertrag/kontext_beispiele.v1.json, the same file
// lies there): what the app builds must be exactly these contexts.
test('the app builds exactly the contexts of the contract examples', () => {
    const examples = JSON.parse(fs.readFileSync(path.join(__dirname, 'vertrag', 'kontext_beispiele.v1.json'), 'utf8')).beispiele;
    const byName = (name) => examples.find((e) => e.name === name).context;
    const session = '0123456789abcdef0123456789abcdef';
    const { buildContext } = require('./renderer/ideas-chat');
    const K1 = '0a1b2c3d-0000-4000-8000-000000000001', K2 = '0a1b2c3d-0000-4000-8000-000000000002';

    const inBubble = withPlace(buildContext({
        bubble: { id: B1, title: 'Thema A' },
        nodes: [{ id: K1, title: 'Karte 1', format_type: 'note', metadata: { bewertung: { wert: 3 } } },
            { id: K2, title: 'Karte 2', format_type: 'todo' }],
        nodesBubbleId: B1, bubbles: [{ id: B1, title: 'Thema A' }, { id: '1b2c3d4e', title: 'Thema B' }],
        selection: [K1], lastId: K2,
    }), { previous: 'sales' });
    assert.deepEqual(withChatOrigin(chatMessage('x', inBubble, true, 'p'), session).context, byName('getippt in einer offenen Bubble'));

    const elsewhere = withPlace({ space: 'sales' }, { previous: 'ideas' });
    assert.deepEqual(withChatOrigin(chatMessage('x', elsewhere, true, 'p'), session).context, byName('getippt in einem anderen Bereich'));

    // spoken: the page answers with the place; Python adds eingabe_art, abschrift and sitzung (test_voice_ort.py)
    const spoken = { ...byName('gesprochen in der Ideen-Uebersicht') };
    for (const key of ['eingabe_art', 'abschrift', 'sitzung']) delete spoken[key];
    const overview = () => buildContext({ bubble: null, bubbles: [{ id: B1, title: 'Thema A' }] });
    assert.deepEqual(answerFor({ id: 'q1' }, overview, {}).context, spoken);
});

test('the wiring:the chat of the window, both chat fields and the page answer use these', () => {
    const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
    const main = read('main.js');
    assert.match(main, /function sendToPython\(message\) \{[\s\S]{0,300}message = withChatOrigin\(message\);/);
    assert.match(main, /Object\.assign\(pythonEnv, withSession\(\{\}\)\);/);
    // contextFor (every chat field outside the bubble chat) adds the place as well
    assert.match(read('renderer/sentence-answer.js'), /return placed\(\{ space: key \}\);/);
    assert.match(read('renderer/multiverse.js'), /this\.spaceBefore = this\.currentSpace;/);
    // contextNow is the one place a sentence takes its context from, in every space
    const chat = read('renderer/ideas-chat.js');
    assert.match(chat, /return placed\(\{ space: shown \}\);/);
    assert.match(chat, /return placed\(buildContext\(\{ bubble: inside \? openBubble\(\) : null,/);
    const page = read('renderer/index.html');
    assert.ok(page.indexOf('src="satz-ort.js"') > 0 && page.indexOf('src="satz-ort.js"') < page.indexOf('src="multiverse.js"'));
    assert.match(read('renderer/satz-ort.js'), /message\.type !== 'ort_frage'/);
});
