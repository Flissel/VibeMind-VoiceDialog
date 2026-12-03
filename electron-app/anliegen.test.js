const test = require('node:test');
const assert = require('node:assert/strict');
const { anliegenOf, createAnliegenStore } = require('./anliegen');

const allow = (key, pfad) => key === 'sales' && pfad === '/freigaben';
const raw = (over = {}) => ({ id: 'q-1', agent: 'sales-agent', space: 'sales', grund: 'Antwort freigeben',
    art: 'freigabe', erstellt: '2026-01-01T10:00:00Z', zustand: 'offen', ...over });

test('a plain item comes through with the app key', () => {
    const item = anliegenOf(raw({ space: 'coding' }), { pathAllowed: allow });
    assert.deepEqual([item.space, item.registry_space, item.stelle], ['projects', 'coding', null]);
});
test('unknown space, bad id, empty reason, closed item: dropped', () => {
    for (const over of [{ space: 'gibt-es-nicht' }, { id: 'a b' }, { id: '' }, { grund: '   ' }, { zustand: 'erledigt' }]) {
        assert.equal(anliegenOf(raw(over), { pathAllowed: allow }), null);
    }
    assert.equal(anliegenOf(null, { pathAllowed: allow }), null);
});
test('reason is plain text of at most 140 characters', () => {
    const item = anliegenOf(raw({ grund: '<b>Bitte</b>\n\tpruefen ' + 'x'.repeat(5000) }), { pathAllowed: allow });
    assert.equal(item.grund.length, 140);
    assert.ok(item.grund.startsWith('<b>Bitte</b> pruefen'));
    assert.doesNotMatch(item.grund, /[\u0000-\u001f]/);
});
test('a path only when the space lists it', () => {
    assert.deepEqual(anliegenOf(raw({ stelle: { pfad: '/freigaben' } }), { pathAllowed: allow }).stelle, { pfad: '/freigaben' });
    assert.equal(anliegenOf(raw({ stelle: { pfad: '/anderswo' } }), { pathAllowed: allow }).stelle, null);
    assert.equal(anliegenOf(raw({ stelle: { pfad: 'https://example.invalid/' } }), { pathAllowed: allow }).stelle, null);
});
test('bubble and card only in ideas and only as plain ids', () => {
    assert.deepEqual(anliegenOf(raw({ space: 'ideas', stelle: { bubble_id: 'b-1', node_id: 'n-2' } }), { pathAllowed: allow }).stelle,
        { bubble_id: 'b-1', node_id: 'n-2' });
    assert.equal(anliegenOf(raw({ space: 'ideas', stelle: { bubble_id: 'b 1' } }), { pathAllowed: allow }).stelle, null);
    assert.equal(anliegenOf(raw({ space: 'sales', stelle: { bubble_id: 'b-1' } }), { pathAllowed: allow }).stelle, null);
    // only what renderer/result-target.js can go to: letters, digits and '-', at most 64
    const stelle = (over) => anliegenOf(raw({ space: 'ideas', stelle: over }), { pathAllowed: allow }).stelle;
    for (const bubble of ['b_1', 'b.1', 'b:1', 'b'.repeat(65)]) assert.equal(stelle({ bubble_id: bubble }), null, bubble);
    assert.deepEqual(stelle({ bubble_id: 'b'.repeat(64) }), { bubble_id: 'b'.repeat(64) });
    assert.deepEqual(stelle({ bubble_id: 'b-1', node_id: 'n.2' }), { bubble_id: 'b-1' });
    assert.deepEqual(stelle({ bubble_id: 'b-1', node_id: 'n_2' }), { bubble_id: 'b-1' });
});
test('reason and agent lose bidi control characters', () => {
    const marks = '\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069';
    const item = anliegenOf(raw({ grund: 'Bitte' + marks + ' pruefen', agent: 'agent' + marks + '-a' }), { pathAllowed: allow });
    assert.equal(item.grund, 'Bitte pruefen');
    assert.equal(item.agent, 'agent-a');
});
test('the cut at 140 never splits a character outside the basic plane', () => {
    const cut = anliegenOf(raw({ grund: 'x'.repeat(139) + '\u{1F514}y' }), { pathAllowed: allow });
    assert.equal(cut.grund, 'x'.repeat(139));
    const whole = anliegenOf(raw({ grund: 'x'.repeat(138) + '\u{1F514}y' }), { pathAllowed: allow });
    assert.equal(whole.grund, 'x'.repeat(138) + '\u{1F514}');
});
test('unknown kind becomes hinweis', () => {
    assert.equal(anliegenOf(raw({ art: 'alarm' }), { pathAllowed: allow }).art, 'hinweis');
});
test('created is normalised to ISO UTC, an invalid one becomes empty', () => {
    assert.equal(anliegenOf(raw({ erstellt: '2026-01-01T12:00:00+02:00' }), { pathAllowed: allow }).erstellt, '2026-01-01T10:00:00.000Z');
    assert.equal(anliegenOf(raw({ erstellt: 'gestern' }), { pathAllowed: allow }).erstellt, '');
});

function store() {
    const sent = []; const posted = [];
    const s = createAnliegenStore((m) => sent.push(m), { pathAllowed: allow, post: (p) => posted.push(p) });
    return { s, sent, posted };
}
test('replace sends the checked list', () => {
    const { s, sent } = store();
    s.replace([raw(), raw({ id: 'q-2', space: 'gibt-es-nicht' }), raw()]);
    assert.equal(sent.at(-1).type, 'anliegen_stand');
    assert.deepEqual(sent.at(-1).anliegen.map((i) => i.id), ['q-1']);
});
test('replace accepts a wrapped or a bare list, anything else is empty', () => {
    const { s } = store();
    s.replace({ anliegen: [raw()] });
    assert.equal(s.list().length, 1);
    s.replace([raw({ id: 'q-2' })]);
    assert.deepEqual(s.list().map((i) => i.id), ['q-2']);
    s.replace('kaputt');
    assert.deepEqual(s.list(), []);
});
test('neu adds once, geschlossen removes, unknown events change nothing', () => {
    const { s, sent } = store();
    s.replace([]);
    s.handle('anliegen.neu', raw());
    s.handle('anliegen.neu', raw());
    assert.equal(s.list().length, 1);
    const count = sent.length;
    s.handle('hop_started', { space: 'sales' });
    assert.equal(sent.length, count);
    s.handle('anliegen.geschlossen', { id: 'q-1' });
    assert.deepEqual(s.list(), []);
});
test('the list is ordered oldest first', () => {
    const { s } = store();
    s.replace([raw({ id: 'q-b', erstellt: '2026-02-01T00:00:00Z' }), raw({ id: 'q-a', erstellt: '2026-01-01T00:00:00Z' })]);
    assert.deepEqual(s.list().map((i) => i.id), ['q-a', 'q-b']);
});
test('at most 50 items, the oldest stay', () => {
    const { s } = store();
    s.replace(Array.from({ length: 60 }, (_, i) => raw({ id: `q-${i}`, erstellt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })));
    assert.equal(s.list().length, 50);
    assert.equal(s.list()[0].id, 'q-0');
});
test('gesehen is posted once and only for a known id', () => {
    const { s, posted } = store();
    s.replace([raw()]);
    s.seen('q-1'); s.seen('q-1'); s.seen('gibt-es-nicht'); s.seen('../x');
    assert.deepEqual(posted, ['/api/anliegen/q-1/gesehen']);
});

test('initAnliegen with nothing listening sends an empty list and does not throw', async () => {
    const { initAnliegen, closeAnliegen } = require('./anliegen');
    const sent = [];
    const win = { isDestroyed: () => false, webContents: { send: (_c, m) => sent.push(m) } };
    initAnliegen(win, { host: '127.0.0.1', port: 9, env: {}, logger: { log() {} } });
    await new Promise((r) => setTimeout(r, 300));
    closeAnliegen();
    assert.deepEqual(sent.at(-1), { type: 'anliegen_stand', anliegen: [] });
});

test('ids: 128 characters and a leading underscore pass; dots only and 129 characters fail', () => {
    const ok = (id) => anliegenOf(raw({ id }), { pathAllowed: allow });
    assert.ok(ok('a'.repeat(128)));
    assert.ok(ok('_q-1'));
    assert.equal(ok('a'.repeat(129)), null);
    assert.equal(ok('..'), null);
    assert.equal(ok('.'), null);
    const { s, posted } = store();
    s.replace([raw()]);
    s.seen('..');
    assert.deepEqual(posted, []);
});

// A local Brain: the stream answers at once, the list only after `afterEvent` was written.
async function runAgainstBrain(streamEvents, listBody) {
    const http = require('node:http');
    const { initAnliegen, closeAnliegen } = require('./anliegen');
    let stream = null;
    const server = http.createServer((req, res) => {
        if (req.url === '/api/anliegen/stream') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            stream = res;
            for (const e of streamEvents) res.write(`event: ${e.kind}
data: ${JSON.stringify(e.payload)}

`);
            // answer the list only after the events have left
            setTimeout(() => {
                server.listRes.writeHead(200, { 'Content-Type': 'application/json' });
                server.listRes.end(JSON.stringify(listBody));
            }, 150);
        } else if (req.url.startsWith('/api/anliegen?')) {
            server.listRes = res;
        } else { res.writeHead(404); res.end(); }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const sent = [];
    const win = { isDestroyed: () => false, webContents: { send: (_c, m) => sent.push(m) } };
    initAnliegen(win, { host: '127.0.0.1', port: server.address().port, env: {}, logger: { log() {} } });
    await new Promise((r) => setTimeout(r, 500));
    closeAnliegen();
    if (stream) stream.destroy();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    return sent.at(-1).anliegen.map((i) => i.id);
}

test('an event that arrives before the list is applied after it', async () => {
    const ids = await runAgainstBrain([{ kind: 'anliegen.neu', payload: raw({ id: 'q-2' }) }], { anliegen: [raw()] });
    assert.deepEqual(ids, ['q-1', 'q-2']);
});
test('a closing event that arrives before the list is not lost', async () => {
    const ids = await runAgainstBrain([{ kind: 'anliegen.geschlossen', payload: { id: 'q-1' } }], [raw()]);
    assert.deepEqual(ids, []);
});

test('a Brain without the routes: one send, one outage line, quiet retries; nothing after close', async () => {
    const http = require('node:http');
    const { initAnliegen, closeAnliegen } = require('./anliegen');
    let requests = 0;
    const server = http.createServer((req, res) => {
        if (req.url === '/api/anliegen/stream') requests += 1;
        res.writeHead(404);
        res.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const sent = [];
    const lines = [];
    const win = { isDestroyed: () => false, webContents: { send: (_c, m) => sent.push(m) } };
    try {
        initAnliegen(win, { host: '127.0.0.1', port: server.address().port, env: {}, logger: { log: (l) => lines.push(l) }, retryMs: 20 });
        for (let waited = 0; requests < 4 && waited < 2000; waited += 10) await new Promise((r) => setTimeout(r, 10));
        assert.ok(requests >= 4, 'three retries happened, saw ' + requests + ' connects');
        assert.deepEqual(sent, [{ type: 'anliegen_stand', anliegen: [] }]);
        assert.equal(lines.filter((l) => /not available/.test(l)).length, 1, lines.join(' | '));
        assert.equal(lines.filter((l) => / open$/.test(l)).length, 1, lines.join(' | '));
        closeAnliegen();
        const after = requests;
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(requests, after);
        assert.equal(sent.length, 1);
    } finally {
        closeAnliegen();
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
    }
});

test('a list body that ends after closeAnliegen() replaces and sends nothing', async () => {
    const http = require('node:http');
    const { EventEmitter } = require('node:events');
    const { initAnliegen, closeAnliegen } = require('./anliegen');
    const realGet = http.get;
    let listAnswer = null;
    const response = (statusCode) => Object.assign(new EventEmitter(), { statusCode, setEncoding() {}, resume() {} });
    // a stand-in network: the stream answers at once, the list waits for the test
    http.get = (options, onResponse) => {
        const req = Object.assign(new EventEmitter(), { destroy() {} });
        if (options.path === '/api/anliegen/stream') setImmediate(() => onResponse(response(200)));
        else listAnswer = onResponse;
        return req;
    };
    const sent = [];
    const win = { isDestroyed: () => false, webContents: { send: (_c, m) => sent.push(m) } };
    try {
        initAnliegen(win, { host: '127.0.0.1', port: 1, env: {}, logger: { log() {} } });
        for (let i = 0; i < 50 && !listAnswer; i++) await new Promise((r) => setImmediate(r));
        assert.ok(listAnswer, 'the list was asked for');
        closeAnliegen();
        const res = response(200);
        listAnswer(res);
        res.emit('data', JSON.stringify([raw()]));
        res.emit('end');
        assert.deepEqual(sent, []);
    } finally {
        http.get = realGet;
        closeAnliegen();
    }
});
