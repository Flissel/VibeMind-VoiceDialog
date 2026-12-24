// The state of a prototype card is looked up when its idea is opened. Invented ids and titles only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { createPrototypStand, prototypeCards, ROUTE, PAUSE_MS } = require('./prototyp-stand');

const KARTE = '0123456789abcdef0123456789abcdef';
const card = (id, metadata) => ({ id, db_id: id, type: 'dokument', content: { title: 'Stadtfest' }, metadata });
const entered = (...content) => ({ type: 'entered_bubble', bubble_id: 1, content });
const PROTOTYP = card(KARTE, { art: 'prototyp', stand: 'baut' });

function world(reply = { status: 200, body: { ok: true, stand: 'fertig', geschrieben: true } }) {
    const asked = [];
    const lines = [];
    const clock = { ms: 1000 };
    const request = (options, onResponse) => {
        const req = new EventEmitter();
        let sent = '';
        req.write = (d) => { sent += d.toString('utf8'); };
        req.destroy = () => {};
        req.end = () => {
            asked.push({ ...options, body: JSON.parse(sent) });
            if (reply === 'throw') throw new Error('x');
            if (reply === 'error') { setImmediate(() => req.emit('error', new Error('x'))); return; }
            if (reply === 'timeout') { setImmediate(() => req.emit('timeout')); return; }
            const res = new EventEmitter();
            res.statusCode = reply.status;
            setImmediate(() => { onResponse(res); res.emit('data', Buffer.from(JSON.stringify(reply.body))); res.emit('end'); });
        };
        return req;
    };
    const stand = createPrototypStand({ env: { BRAIN_PORT: '5123' }, now: () => clock.ms, request, log: (t) => lines.push(t) });
    return { asked, lines, clock, stand };
}

test('opening an idea asks the Brain once for its prototype card, as no page would', async () => {
    const w = world();
    await w.stand.onMessage(entered(card('a0000001', { art: 'white_paper' }), PROTOTYP));
    assert.equal(w.asked.length, 1);
    const [asked] = w.asked;
    assert.deepEqual([asked.host, asked.port, asked.method, asked.path, asked.body], ['127.0.0.1', 5123, 'POST', ROUTE, { karte: KARTE }]);
    const names = Object.keys(asked.headers).map((n) => n.toLowerCase());
    assert.ok(!names.includes('origin') && !names.includes('sec-fetch-site'));
    assert.deepEqual(w.lines, []);
});

test('entered again at once: no second question; later: a new one', async () => {
    const w = world();
    await w.stand.onMessage(entered(PROTOTYP));
    w.clock.ms += PAUSE_MS - 1;
    await w.stand.onMessage(entered(PROTOTYP));
    assert.equal(w.asked.length, 1);
    w.clock.ms += 1;
    await w.stand.onMessage(entered(PROTOTYP));
    assert.equal(w.asked.length, 2);
});

test('no prototype card, no question', async () => {
    const w = world();
    for (const message of [null, undefined, 7, {}, { type: 'entered_bubble' }, { type: 'entered_bubble', content: {} }, entered(),
        entered(null, 7, {}, card('a0000001', null), card('a0000002', { art: 'konzept' }), card('../x', { art: 'prototyp' }), card(7, { art: 'prototyp' })),
        { type: 'node_updated', content: [PROTOTYP] }]) {
        assert.deepEqual(prototypeCards(message), []);
        await w.stand.onMessage(message);
    }
    assert.equal(w.asked.length, 0);
});

test('a failure only goes to the log, never further', async () => {
    for (const [reply, grund] of [['error', 'gehirn_nicht_erreichbar'], ['timeout', 'keine_antwort'], ['throw', 'Error'],
        [{ status: 200, body: { ok: false, grund: 'werkzeug_fehler' } }, 'werkzeug_fehler'],
        [{ status: 404, body: { detail: 'Not Found' } }, 'http_404'], [{ status: 502, body: null }, 'http_502']]) {
        const w = world(reply);
        await w.stand.onMessage(entered(PROTOTYP));
        assert.deepEqual(w.lines, [`[Prototyp] Stand nicht geholt: ${grund}`]);
    }
});

test('the main process passes every message of Python on and does not wait', () => {
    const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    assert.match(main, /const prototypStand = createPrototypStand\(\);/);
    const forward = main.indexOf('// Forward to renderer');
    const send = main.indexOf("mainWindow.webContents.send('python-message', message);", forward);
    const ask = main.indexOf('void prototypStand.onMessage(message);', forward);
    assert.ok(forward > 0 && send > forward && ask > send, 'first the page, then the question');
    assert.doesNotMatch(main, /await prototypStand/);
});
