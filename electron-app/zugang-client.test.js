const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { bauen, rufEinmal, BODY_MAX } = require('./zugang-client');

const ADRESSE = new URL('https://zugang.example.invalid');
const SITZUNG = { access_token: 'aaa.bbb.ccc', refresh_token: 'rrr', expires_at: 2_000_000_000 };
const json = (status, data) => ({ status, text: JSON.stringify(data) });

/** A client whose requests are recorded and answered from a list. */
function mitAntworten(...antworten) {
    const rufe = [];
    const client = bauen({
        adresse: ADRESSE,
        ruf: async (frage) => {
            rufe.push(frage);
            const next = antworten.shift();
            if (next instanceof Error) throw next;
            return next;
        },
    });
    return { client, rufe };
}

test('each method asks the route of the service with the right method, header and body', async () => {
    const { client, rufe } = mitAntworten(
        json(200, SITZUNG), json(200, SITZUNG), { status: 204, text: '' }, { status: 204, text: '' },
        json(200, { betreiber: false, organizations: [] }),
        json(200, { organization: { id: 'o1', slug: 'acme' }, subject: { kind: 'member', id: 'k' }, access: { blocked: null, spaces: [] } }),
        json(201, { organization: { id: 'o3', slug: 'markec', name: 'Marke C' } }),
    );
    await client.anmelden('ada@example.invalid', 'geheim-1');
    await client.erneuern('rrr');
    await client.abmelden('aaa.bbb.ccc');
    await client.passwort('aaa.bbb.ccc', 'alt-1', 'neu-1');
    await client.organisationen('aaa.bbb.ccc');
    await client.zugang('aaa.bbb.ccc', 'a&b c');
    await client.markeAnlegen('aaa.bbb.ccc', 'markec', 'Marke C');

    const kurz = rufe.map((r) => [r.methode, r.url.href, r.bearer, r.koerper]);
    assert.deepEqual(kurz, [
        ['POST', 'https://zugang.example.invalid/v1/anmelden', undefined, { mail: 'ada@example.invalid', passwort: 'geheim-1' }],
        ['POST', 'https://zugang.example.invalid/v1/erneuern', undefined, { refresh_token: 'rrr' }],
        ['POST', 'https://zugang.example.invalid/v1/abmelden', 'aaa.bbb.ccc', undefined],
        ['POST', 'https://zugang.example.invalid/v1/passwort', 'aaa.bbb.ccc', { passwort_alt: 'alt-1', passwort_neu: 'neu-1' }],
        ['GET', 'https://zugang.example.invalid/v1/organisationen', 'aaa.bbb.ccc', undefined],
        ['GET', 'https://zugang.example.invalid/v1/zugang?organization=a%26b%20c', 'aaa.bbb.ccc', undefined],
        ['POST', 'https://zugang.example.invalid/v1/ueber/marken', 'aaa.bbb.ccc', { kurzname: 'markec', name: 'Marke C' }],
    ]);
});

test('good answers come back in the shape the app uses', async () => {
    const { client } = mitAntworten(
        json(200, { ...SITZUNG, mehr: 'egal' }),
        { status: 204, text: '' },
        json(200, { betreiber: true, organizations: [{ id: 'o1', slug: 'acme', name: 'Acme', admin: true }, { id: 'o2', slug: 'zwei', name: 'Zwei' }] }),
        json(200, { organization: { id: 'o1', slug: 'acme' }, subject: {}, access: { blocked: { reason: 'blocked', level: 'member', message: 'Pause' }, spaces: ['ideas', 'sales', 'ideas'] } }),
    );
    assert.deepEqual(await client.anmelden('a@example.invalid', 'x'), { ok: true, ...SITZUNG });
    assert.deepEqual(await client.abmelden('aaa'), { ok: true });
    assert.deepEqual(await client.organisationen('aaa'), {
        ok: true, betreiber: true,
        organisationen: [
            { id: 'o1', slug: 'acme', name: 'Acme', admin: true, art: 'marke', via: 'mitglied' },
            { id: 'o2', slug: 'zwei', name: 'Zwei', admin: false, art: 'marke', via: 'mitglied' },
        ],
    });
    assert.deepEqual(await client.zugang('aaa', 'acme'), {
        ok: true, organisation: { id: 'o1', slug: 'acme' }, gesperrt: { ebene: 'member', meldung: 'Pause' }, bereiche: ['ideas', 'sales'],
    });
});

test('refusals are told apart by their status and carry the sentence of the service', async () => {
    const faelle = [[401, 'abgelehnt'], [403, 'kein-zugang'], [422, 'ungueltig'], [429, 'gebremst']];
    for (const [status, art] of faelle) {
        const { client } = mitAntworten(json(status, { detail: 'Satz vom Dienst' }));
        assert.deepEqual(await client.anmelden('a@example.invalid', 'x'), { ok: false, art, text: 'Satz vom Dienst' }, String(status));
    }
    // FastAPI lists field errors under `detail`: that is no sentence for a person
    const { client } = mitAntworten(json(422, { detail: [{ loc: ['body', 'mail'], msg: 'zu kurz' }] }));
    assert.deepEqual(await client.anmelden('a', 'x'), { ok: false, art: 'ungueltig', text: '' });
    const lang = mitAntworten(json(401, { detail: 'x'.repeat(5000) }));
    assert.equal((await lang.client.anmelden('a@example.invalid', 'x')).text.length, 300);
});

test('network trouble, server errors and redirects all mean "not reachable"', async () => {
    const faelle = [new Error('ECONNREFUSED'), { status: 502, text: '' }, { status: 500, text: '{"detail":"x"}' },
        { status: 302, text: '' }, { status: 404, text: '' }, undefined, { status: 200, text: 'kein json' }];
    for (const antwort of faelle) {
        const { client } = mitAntworten(antwort);
        assert.deepEqual(await client.erneuern('rrr'), { ok: false, art: 'nicht-erreichbar', text: '' });
    }
    // a call without an answer body only counts with 204 or 200
    const { client } = mitAntworten({ status: 302, text: '' });
    assert.deepEqual(await client.abmelden('aaa'), { ok: false, art: 'nicht-erreichbar', text: '' });
});

test('an answer of the wrong shape is never passed on', async () => {
    const sitzungen = [
        { ...SITZUNG, access_token: 5 }, { ...SITZUNG, access_token: '' }, { ...SITZUNG, refresh_token: undefined },
        { ...SITZUNG, expires_at: '2000000000' }, { ...SITZUNG, expires_at: 1.5 }, { ...SITZUNG, access_token: 'mit leer' },
        { ...SITZUNG, access_token: 'zeile\nzwei' }, null, [], 'text',
    ];
    for (const data of sitzungen) {
        const { client } = mitAntworten(json(200, data));
        assert.equal((await client.anmelden('a@example.invalid', 'x')).art, 'nicht-erreichbar', JSON.stringify(data));
    }
    const orgs = [{ organizations: 'acme' }, { organizations: [{ id: 'o', slug: '', name: 'A' }] }, { organizations: [null] }, {}];
    for (const data of orgs) {
        const { client } = mitAntworten(json(200, data));
        assert.equal((await client.organisationen('aaa')).art, 'nicht-erreichbar', JSON.stringify(data));
    }
    const zugaenge = [
        { organization: { id: 'o', slug: 'a' }, access: { blocked: null, spaces: 'ideas' } },
        { organization: { id: 'o', slug: 'a' }, access: { blocked: null, spaces: ['ideas', 5] } },
        { organization: { id: 'o', slug: 'a' }, access: { blocked: 'ja', spaces: [] } },
        { organization: { id: 'o' }, access: { blocked: null, spaces: [] } },
        { organization: { id: 'o', slug: 'a' } },
    ];
    for (const data of zugaenge) {
        const { client } = mitAntworten(json(200, data));
        assert.equal((await client.zugang('aaa', 'a')).art, 'nicht-erreichbar', JSON.stringify(data));
    }
    const gross = mitAntworten({ status: 200, text: JSON.stringify({ ...SITZUNG, fuell: 'x'.repeat(BODY_MAX) }) });
    assert.equal((await gross.client.anmelden('a@example.invalid', 'x')).art, 'nicht-erreichbar');
});

test('organisationen: art and via are passed on, anything unknown counts as a brand of a direct member', async () => {
    const { client } = mitAntworten(json(200, { betreiber: false, organizations: [
        { id: 'u', slug: 'plattform', name: 'Plattform', admin: true, art: 'ueber', via: 'mitglied' },
        { id: 'b', slug: 'markeb', name: 'Marke B', admin: true, art: 'marke', via: 'ueber' },
        { id: 'v', slug: 'vibemind', name: 'VibeMind', admin: false, art: 'etwas', via: 5 },
    ] }));
    assert.deepEqual((await client.organisationen('aaa')).organisationen, [
        { id: 'u', slug: 'plattform', name: 'Plattform', admin: true, art: 'ueber', via: 'mitglied' },
        { id: 'b', slug: 'markeb', name: 'Marke B', admin: true, art: 'marke', via: 'ueber' },
        { id: 'v', slug: 'vibemind', name: 'VibeMind', admin: false, art: 'marke', via: 'mitglied' },
    ]);
});

test('markeAnlegen: the new brand comes back, refusals carry the sentence of the service', async () => {
    const gut = mitAntworten(json(201, { organization: { id: 'o3', slug: 'markec', name: 'Marke C', art: 'marke', bereiche: [] } }));
    assert.deepEqual(await gut.client.markeAnlegen('aaa', 'markec', 'Marke C'), { ok: true, organisation: { slug: 'markec', name: 'Marke C' } });

    const faelle = [
        [json(409, { detail: 'Diesen Kurznamen gibt es schon' }), { ok: false, art: 'ungueltig', text: 'Diesen Kurznamen gibt es schon' }],
        [json(409, { detail: 'Es gibt keine uebergeordnete Organisation' }), { ok: false, art: 'ungueltig', text: 'Es gibt keine uebergeordnete Organisation' }],
        [json(422, { detail: 'Ungueltiger Kurzname' }), { ok: false, art: 'ungueltig', text: 'Ungueltiger Kurzname' }],
        [json(403, { detail: 'Kein Zugang' }), { ok: false, art: 'kein-zugang', text: 'Kein Zugang' }],
        [json(401, { detail: 'x' }), { ok: false, art: 'abgelehnt', text: 'x' }],
        [new Error('ECONNREFUSED'), { ok: false, art: 'nicht-erreichbar', text: '' }],
        [{ status: 500, text: '' }, { ok: false, art: 'nicht-erreichbar', text: '' }],
        [json(200, { organization: { id: 'o3', slug: 'markec', name: 'Marke C' } }), { ok: false, art: 'nicht-erreichbar', text: '' }],
        [json(201, { organization: { id: 'o3', slug: '', name: 'Marke C' } }), { ok: false, art: 'nicht-erreichbar', text: '' }],
        [json(201, { organization: { id: 'o3', slug: 'markec' } }), { ok: false, art: 'nicht-erreichbar', text: '' }],
        [json(201, {}), { ok: false, art: 'nicht-erreichbar', text: '' }],
    ];
    for (const [antwort, erwartet] of faelle) {
        const { client } = mitAntworten(antwort);
        assert.deepEqual(await client.markeAnlegen('aaa', 'markec', 'Marke C'), erwartet, JSON.stringify(antwort && antwort.text));
    }

    // 409 is a sentence for the person only here; elsewhere it stays "not reachable"
    const sonst = mitAntworten(json(409, { detail: 'x' }));
    assert.deepEqual(await sonst.client.erneuern('rrr'), { ok: false, art: 'nicht-erreichbar', text: '' });
});

test('a sign-in that could not be a header value is not sent at all', async () => {
    const { client, rufe } = mitAntworten();
    for (const bearer of ['', 'mit leer', 'zeile\nzwei', 'ä', undefined, null]) {
        assert.deepEqual(await client.organisationen(bearer), { ok: false, art: 'abgelehnt', text: '' });
    }
    assert.equal(rufe.length, 0);
});

test('nothing of a call is written to the console', async (t) => {
    const zeilen = [];
    for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
        t.mock.method(console, name, (...args) => zeilen.push(args.join(' ')));
    }
    const { client } = mitAntworten(json(401, { detail: 'nein' }), new Error('aus'), json(200, SITZUNG));
    await client.anmelden('ada@example.invalid', 'streng-geheim-9');
    await client.erneuern('rrr-geheim');
    await client.anmelden('ada@example.invalid', 'streng-geheim-9');
    assert.deepEqual(zeilen, []);
});

/** A real server on this machine for the real request function. */
async function mitServer(handler, tun) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        return await tun(new URL(`http://127.0.0.1:${server.address().port}`));
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
}

test('the real request sends JSON without an Origin header and reads the answer', async () => {
    let gesehen;
    const got = await mitServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            gesehen = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(SITZUNG));
        });
    }, (adresse) => bauen({ adresse }).anmelden('ada@example.invalid', 'pass wört'));
    assert.deepEqual(got, { ok: true, ...SITZUNG });
    assert.equal(gesehen.method, 'POST');
    assert.equal(gesehen.url, '/v1/anmelden');
    assert.equal(gesehen.headers.origin, undefined);
    assert.equal(gesehen.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(gesehen.body), { mail: 'ada@example.invalid', passwort: 'pass wört' });
});

test('the real request does not follow a redirect and carries the sign-in only as Bearer', async () => {
    let rufe = 0;
    let kopf;
    const got = await mitServer((req, res) => {
        rufe += 1;
        kopf = req.headers.authorization;
        res.writeHead(302, { Location: '/woanders' });
        res.end();
    }, (adresse) => bauen({ adresse }).organisationen('aaa.bbb.ccc'));
    assert.deepEqual(got, { ok: false, art: 'nicht-erreichbar', text: '' });
    assert.equal(rufe, 1);
    assert.equal(kopf, 'Bearer aaa.bbb.ccc');
});

test('the real request gives up on an answer that is too large or too slow', async () => {
    const gross = await mitServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('"' + 'x'.repeat(BODY_MAX + 10) + '"');
    }, (adresse) => bauen({ adresse }).erneuern('rrr'));
    assert.equal(gross.art, 'nicht-erreichbar');

    const langsam = await mitServer(() => { /* never answers */ }, (adresse) => bauen({ adresse, timeoutMs: 150 }).erneuern('rrr'));
    assert.equal(langsam.art, 'nicht-erreichbar');

    await assert.rejects(rufEinmal({ url: new URL('http://127.0.0.1:1/x'), methode: 'GET', timeoutMs: 500 }));
});
