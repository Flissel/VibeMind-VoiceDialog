const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readCustomSpaces, customSpacesFile, CUSTOM_PLACES, MAX_BYTES } = require('./custom-spaces');
const { describeForRenderer } = require('./external-spaces');

const entry = (over = {}) => ({ id: 'custom-eins', label: 'Eins', icon: '\u{1F9EA}', color: '#7c3aed', url: 'http://127.0.0.1:6201/', ...over });
const reader = (value) => () => (typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
const quiet = () => { const lines = []; return { lines, log: (m) => lines.push(String(m)) }; };
const read = (value, options = {}) => {
    const logger = options.logger || quiet();
    const result = readCustomSpaces('x.json', options.existing || [], { env: options.env || {}, logger, readFile: reader(value) });
    return { result, logger };
};
const list = (...entries) => ({ app: entries });

test('the file is named by CUSTOM_SPACES_DATEI, else the local app data folder, else there is none', () => {
    assert.equal(customSpacesFile({ CUSTOM_SPACES_DATEI: ' C:\\erfunden\\cs.json ', LOCALAPPDATA: 'C:\\L' }), 'C:\\erfunden\\cs.json');
    assert.equal(customSpacesFile({ LOCALAPPDATA: 'C:\\L' }), path.join('C:\\L', 'VibeMind', 'custom-spaces.json'));
    assert.equal(customSpacesFile({ CUSTOM_SPACES_DATEI: '  ', LOCALAPPDATA: 'C:\\L' }), path.join('C:\\L', 'VibeMind', 'custom-spaces.json'));
    assert.equal(customSpacesFile({}), '');
});

test('a missing, empty, broken or oversized file gives no spaces and never throws', () => {
    const missing = () => { throw Object.assign(new Error('weg'), { code: 'ENOENT' }); };
    assert.deepEqual(readCustomSpaces('x.json', [], { env: {}, logger: quiet(), readFile: missing }), []);
    assert.deepEqual(readCustomSpaces('', [], { env: {}, logger: quiet() }), []);
    assert.deepEqual(read('').result, []);
    assert.deepEqual(read('{ kein json').result, []);
    assert.deepEqual(read('[1,2]').result, []);
    assert.deepEqual(read('null').result, []);
    assert.deepEqual(read({ anderes: 1 }).result, []);
    assert.deepEqual(read({ app: 'text' }).result, []);
    assert.deepEqual(read({ app: { id: 'custom-a' } }).result, []);
    const big = JSON.stringify({ app: [entry()], notiz: 'x'.repeat(MAX_BYTES) });
    assert.ok(Buffer.byteLength(big) > 262144);
    assert.deepEqual(read(big).result, []);
    const exact = JSON.stringify({ app: [entry()] });
    const padded = exact.slice(0, -1) + ' '.repeat(262144 - Buffer.byteLength(exact)) + '}';
    assert.equal(Buffer.byteLength(padded), 262144);
    assert.equal(read(padded).result.length, 1, 'exactly 256 KB still counts');
});

test('the default reader takes a real file, and refuses one over 256 KB without reading it all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'a.json');
        fs.writeFileSync(file, JSON.stringify(list(entry())));
        assert.equal(readCustomSpaces(file, [], { env: {}, logger: quiet() }).length, 1);
        fs.writeFileSync(file, JSON.stringify({ app: [entry()], pad: 'x'.repeat(270000) }));
        assert.deepEqual(readCustomSpaces(file, [], { env: {}, logger: quiet() }), []);
        assert.deepEqual(readCustomSpaces(path.join(dir, 'gibt-es-nicht.json'), [], { env: {}, logger: quiet() }), []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a valid entry comes through with the fixed place of its port and the colour as a number', () => {
    const { result } = read({ app: [entry()], anderes: { egal: true } });
    assert.deepEqual(result, [{
        id: 'custom-eins', label: 'Eins', icon: '\u{1F9EA}', color: 0x7c3aed, position: [...CUSTOM_PLACES[6201]],
        url: 'http://127.0.0.1:6201/', fassung: '', org: 'vibemind', file: '', paths: [], custom: true, hint: 'Dieser Space läuft gerade nicht.',
        agent: { name: 'Eins', slug: 'custom-eins', role: 'Custom Space' },
    }]);
    assert.equal(typeof result[0].color, 'number');
    for (const port of [6201, 6202, 6203]) {
        const one = read(list(entry({ url: `http://localhost:${port}/` }))).result[0];
        assert.deepEqual(one.position, CUSTOM_PLACES[port]);
        assert.equal(one.url, `http://localhost:${port}/`);
    }
    assert.deepEqual(read(list(entry({ url: 'https://127.0.0.1:6202/' }))).result[0].position, CUSTOM_PLACES[6202], 'https counts as well');
    assert.deepEqual(read(list(entry({ url: 'http://127.0.0.1:6201' }))).result[0].url, 'http://127.0.0.1:6201/');
});

test('the label is trimmed; 1 to 40 characters, no control characters', () => {
    assert.equal(read(list(entry({ label: '  Rand  ' }))).result[0].label, 'Rand');
    assert.equal(read(list(entry({ label: 'x'.repeat(40) }))).result.length, 1);
    for (const bad of ['', '   ', 'x'.repeat(41), 'a\nb', 'a\u0000b', 'a\u009fb', 'a\tb', 7, null, { a: 1 }]) {
        const { result, logger } = read(list(entry({ label: bad }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], JSON.stringify(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: label'], 'rule and index only');
    }
});

test('the id follows the pattern, at most 40 characters', () => {
    assert.equal(read(list(entry({ id: 'custom-' + 'a'.repeat(33) }))).result.length, 1, '40 characters');
    for (const bad of ['sales', 'custom', 'custom-', 'Custom-a', 'custom-A', 'custom--a', 'custom-a-', 'custom_a', 'custom-a b', 'custom-ä',
        'custom-' + 'a'.repeat(34), '', 5, null]) {
        const { result, logger } = read(list(entry({ id: bad }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], String(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: id']);
    }
    assert.equal(read(list(entry({ id: 'custom-a-1-b2' }))).result.length, 1);
});

test('an id that exists already is dropped; so is a repeated one', () => {
    const { result, logger } = read(list(entry({ id: 'custom-alt' }), entry({ id: 'custom-neu', url: 'http://127.0.0.1:6202/' })), { existing: ['sales', 'custom-alt'] });
    assert.deepEqual(result.map((s) => s.id), ['custom-neu']);
    assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: id-vergeben']);

    const twice = read(list(entry(), entry({ url: 'http://127.0.0.1:6202/', label: 'Zweites' })));
    assert.deepEqual(twice.result.map((s) => s.label), ['Eins'], 'the second with the same id is dropped');
    assert.deepEqual(twice.logger.lines, ['[CustomSpaces] Eintrag 1 verworfen: id-vergeben']);
});

test('the icon is exactly one grapheme, at most 8 code units, no control characters, not blank', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';   // one grapheme, 8 code units
    for (const good of ['\u{1F9EA}', 'A', family, 'e\u0301', '\u{1F1E9}\u{1F1EA}']) {
        assert.equal(read(list(entry({ icon: good }))).result.length, 1, JSON.stringify(good));
    }
    for (const bad of ['', ' ', '\u00a0', 'ab', '\u{1F9EA}\u{1F9EA}', family + '\u{1F466}', '\n', 'a\u0000', '\u0007', 3, null]) {
        const { result, logger } = read(list(entry({ icon: bad }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], JSON.stringify(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: icon']);
    }
});

test('the colour is "#" and six lower-case hex digits', () => {
    assert.equal(read(list(entry({ color: '#00ff7f' }))).result[0].color, 0x00ff7f);
    for (const bad of ['#7C3AED', '7c3aed', '#7c3ae', '#7c3aedd', '#xyzxyz', 'red', 0x7c3aed, null, '#7c3aed ']) {
        const { result, logger } = read(list(entry({ color: bad }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], String(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: color']);
    }
});

test('the address: http(s), port 6201 to 6203 written out, an allowed host, path "/", nothing else', () => {
    const bad = [
        'http://192.0.2.7:6201/',              // host not allowed
        'http://spaces.example.invalid:6201/', // not allowed without CUSTOM_SPACES_HOST
        'http://127.0.0.1:6204/', 'http://127.0.0.1:80/', 'http://127.0.0.1:62010/', // wrong port
        'http://127.0.0.1/', 'https://127.0.0.1/',  // port missing
        'http://127.0.0.1:6201/x', 'http://127.0.0.1:6201/x/', 'http://127.0.0.1:6201//', 'http://127.0.0.1:6201/.',
        'http://127.0.0.1:6201/?a=1', 'http://127.0.0.1:6201?a=1', 'http://127.0.0.1:6201/?',
        'http://127.0.0.1:6201/#teil', 'http://127.0.0.1:6201/#',
        'http://nutzer@127.0.0.1:6201/', 'http://nutzer:geheim@127.0.0.1:6201/', 'http://:geheim@127.0.0.1:6201/',
        'ftp://127.0.0.1:6201/', 'javascript:alert(1)', 'file:///C:/x', '//127.0.0.1:6201/', '127.0.0.1:6201', '', 'kein url', 5, null,
        'http://127.0.0.1.example.invalid:6201/', 'http://localhost.example.invalid:6201/', 'http://[::1]:6201/',
    ];
    for (const url of bad) {
        const { result, logger } = read(list(entry({ url }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], String(url));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: url'], String(url));
    }
    assert.equal(read(list(entry({ url: ' HTTP://LocalHost:6203/ ' }))).result[0].url, 'http://localhost:6203/', 'trimmed and normalised by cleanUrl');
});

test('CUSTOM_SPACES_HOST allows exactly one more host, compared without case and trimmed', () => {
    const env = { CUSTOM_SPACES_HOST: '  Spaces.Example.Invalid ' };
    const url = 'https://spaces.example.invalid:6202/';
    assert.equal(read(list(entry({ url })), { env }).result[0].url, url);
    assert.equal(read(list(entry({ url: 'https://SPACES.example.invalid:6202/' })), { env }).result.length, 1);
    assert.equal(read(list(entry({ url: 'http://127.0.0.1:6201/' })), { env }).result.length, 1, 'the local names stay allowed');
    for (const other of ['https://other.example.invalid:6202/', 'https://x.spaces.example.invalid:6202/', 'https://spaces.example.invalid.evil.invalid:6202/']) {
        assert.deepEqual(read(list(entry({ url: other })), { env }).result, [], other);
    }
    for (const empty of [{}, { CUSTOM_SPACES_HOST: '' }, { CUSTOM_SPACES_HOST: '   ' }]) {
        assert.deepEqual(read(list(entry({ url })), { env: empty }).result, [], JSON.stringify(empty));
    }
});

test('an entry that is not an object is dropped; the rest stays', () => {
    const { result, logger } = read(list('text', null, [1], 4, entry()));
    assert.deepEqual(result.map((s) => s.id), ['custom-eins']);
    assert.equal(logger.lines.length, 4);
    assert.deepEqual(logger.lines.map((l) => l.replace(/ verworfen.*/, '')), [0, 1, 2, 3].map((i) => `[CustomSpaces] Eintrag ${i}`));
});

test('four valid entries on three ports give three: the fourth finds its port taken', () => {
    // the cap of three in custom-spaces.js cannot trigger today (three ports, one place each); this is what holds the line
    const four = [6201, 6202, 6203, 6201].map((port, i) => entry({ id: `custom-s${i}`, url: `http://127.0.0.1:${port}/` }));
    const { result, logger } = read(list(...four));
    assert.deepEqual(result.map((s) => s.id), ['custom-s0', 'custom-s1', 'custom-s2']);
    assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 3 verworfen: port-vergeben']);
});

test('one place per port: a second entry with the same port is dropped, the later ones stay', () => {
    const { result, logger } = read(list(entry({ id: 'custom-a' }), entry({ id: 'custom-b' }), entry({ id: 'custom-c', url: 'http://127.0.0.1:6203/' })));
    assert.deepEqual(result.map((s) => s.id), ['custom-a', 'custom-c']);
    assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 1 verworfen: port-vergeben']);
});

test('nothing but the five checked fields reaches the space; the fixed place is used', () => {
    const hostile = entry({
        preload: 'boese.js', bearerEnv: 'PATH', anmeldung: true, access: 'learning-huelle', localPage: 'x/index.html', position: [1, 2, 3],
        look: 'body{display:none}', pathsEnv: 'PATH', urlEnv: 'PATH', defaultUrl: 'http://192.0.2.9/', expectTitle: '.',
        hint: 'eigener Text', agent: { name: 'Fremd', slug: 'sales', role: 'x' }, file: 'C:\\x', paths: ['/'], custom: false,
        __proto__: { preload: 'geerbt.js' },
    });
    const text = JSON.stringify(list(hostile)).replace('"custom":false', '"custom":false,"__proto__":{"preload":"p.js"}');
    const { result } = read(text);
    assert.equal(result.length, 1);
    const space = result[0];
    assert.deepEqual(Object.keys(space).sort(), ['agent', 'color', 'custom', 'fassung', 'file', 'hint', 'icon', 'id', 'label', 'org', 'paths', 'position', 'url'].sort());
    for (const name of ['preload', 'bearerEnv', 'anmeldung', 'access', 'localPage', 'look', 'pathsEnv', 'urlEnv', 'defaultUrl', 'expectTitle']) {
        assert.equal(Object.hasOwn(space, name), false, name);
    }
    assert.deepEqual(space.position, CUSTOM_PLACES[6201]);
    assert.equal(space.hint, 'Dieser Space läuft gerade nicht.');
    assert.deepEqual(space.agent, { name: 'Eins', slug: 'custom-eins', role: 'Custom Space' });
    assert.equal(space.file, '');
    assert.deepEqual(space.paths, []);
    assert.equal(space.custom, true);
    assert.equal(Object.getPrototypeOf(space).preload, undefined);
    assert.notEqual(space.position, CUSTOM_PLACES[6201], 'a copy, so nobody changes the table');
});

test('a custom space cannot ask for the sign-in', () => {
    const { result } = read(list(entry({ anmeldung: true, bearerEnv: 'PATH' })));
    assert.equal(result.length, 1);
    assert.equal(Object.hasOwn(result[0], 'anmeldung'), false, 'the field is dropped like bearerEnv');
    assert.equal(result[0].anmeldung, undefined);
});

test('a space without the custom prefix in its id never gets through, whatever it is called elsewhere', () => {
    const builtIn = ['ideas', 'projects', 'sales', 'marketing', 'orders'];
    const { result } = read(list(...builtIn.map((id) => entry({ id }))), { existing: builtIn });
    assert.deepEqual(result, []);
});

test('the three places keep at least 8 units from every space and from each other', () => {
    const scene = fs.readFileSync(path.join(__dirname, 'renderer', 'multiverse.js'), 'utf8');
    const builtIn = [...scene.matchAll(/position: new THREE\.Vector3\((-?[\d.]+), 0, (-?[\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(builtIn.length >= 11, `built-in spaces ${builtIn.length}`);
    const external = describeForRenderer({}).map((s) => [s.position[0], s.position[2]]);
    const places = Object.entries(CUSTOM_PLACES);
    assert.deepEqual(places.map(([port]) => Number(port)), [6201, 6202, 6203]);
    places.forEach(([port, [x, y, z]], i) => {
        assert.equal(y, 0);
        for (const [ox, oz] of [...builtIn, ...external]) {
            assert.ok(Math.hypot(x - ox, z - oz) >= 8, `place ${port} (${x}, ${z}) is ${Math.hypot(x - ox, z - oz).toFixed(1)} from (${ox}, ${oz})`);
        }
        for (const [otherPort, [ox, , oz]] of places.slice(i + 1)) {
            assert.ok(Math.hypot(x - ox, z - oz) >= 8, `place ${port} to ${otherPort}`);
        }
    });
});

test('no real address or name is written into the module', () => {
    const source = fs.readFileSync(path.join(__dirname, 'custom-spaces.js'), 'utf8');
    assert.doesNotMatch(source, /ts\.net|100\.\d+\.\d+\.\d+|192\.168\./);
});

test('an icon that is ONE grapheme but longer than 8 code units is dropped', () => {
    const family4 = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    assert.equal([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(family4)].length, 1);
    assert.ok(family4.length > 8);
    const { result, logger } = read(list(entry({ icon: family4 }), entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' })));
    assert.deepEqual(result.map((s) => s.id), ['custom-zwei']);
    assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: icon']);
});

test('a file with a UTF-8 BOM is read, as text and as bytes', () => {
    const text = JSON.stringify(list(entry()));
    assert.equal(read('\uFEFF' + text).result.length, 1);
    assert.equal(read(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])).result.length, 1);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'bom.json');
        fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]));
        assert.equal(readCustomSpaces(file, [], { env: {}, logger: quiet() }).length, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the default reader reads at most 256 KB + 1 byte and takes only a regular file', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'gross.json');
        fs.writeFileSync(file, JSON.stringify({ app: [entry()], pad: 'x'.repeat(300000) }));
        const spy = t.mock.method(fs, 'readSync');
        assert.deepEqual(readCustomSpaces(file, [], { env: {}, logger: quiet() }), []);
        assert.ok(spy.mock.calls.length >= 1);
        for (const call of spy.mock.calls) assert.ok(call.arguments[3] <= MAX_BYTES + 1, 'length asked for ' + call.arguments[3]);
        spy.mock.restore();
        assert.deepEqual(readCustomSpaces(dir, [], { env: {}, logger: quiet() }), [], 'a folder is no file');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('label and icon refuse bidi controls, invisible fillers and broken surrogates; the joiner stays in an icon', () => {
    const second = entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' });
    const cases = [
        ['label', '\u200B'], ['label', '\u200B\u200B\u200B'], ['label', 'Na\u202Eme'], ['label', 'a\u200Fb'], ['label', 'a\u2066b'],
        ['label', 'a\u00ADb'], ['label', 'a\u2060b'], ['label', 'a\uFEFFb'], ['label', '\u2800'], ['label', 'a\u3164'], ['label', 'a\u115Fb'],
        ['label', 'a\u1160b'], ['label', 'a\u200Cb'], ['label', 'ab\uD800'], ['label', '\uDC00ab'],
        ['icon', '\u3164'], ['icon', '\u200B'], ['icon', '\u202E'], ['icon', '\u2800'], ['icon', '\uD83D'], ['icon', '\uDE00'],
    ];
    for (const [field, value] of cases) {
        const { result, logger } = read(list(entry({ [field]: value }), second));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], field + ' ' + JSON.stringify(value));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: ' + field]);
    }
    assert.equal(read(list(entry({ icon: '\u{1F468}\u200D\u{1F469}' }))).result.length, 1, 'ZWJ inside an icon');
});

test('a backslash anywhere in the address drops the entry', () => {
    for (const url of ['http://127.0.0.1:6201\\', 'http://127.0.0.1:6201/\\', 'http:\\\\127.0.0.1:6201/', 'http://127.0.0.1:6201\\x']) {
        assert.deepEqual(read(list(entry({ url }))).result, [], url);
    }
});

test('at most ten dropped entries are logged one by one, then one line counts the rest', () => {
    const bad = Array.from({ length: 25 }, () => entry({ label: '' }));
    const { result, logger } = read(list(...bad));
    assert.deepEqual(result, []);
    assert.equal(logger.lines.length, 11);
    assert.equal(logger.lines[9], '[CustomSpaces] Eintrag 9 verworfen: label');
    assert.equal(logger.lines[10], '[CustomSpaces] 15 weitere Eintraege verworfen');
    assert.equal(read(list(...bad.slice(0, 10))).logger.lines.length, 10, 'ten: no extra line');
});

test('fassung: missing gives an empty text, a plain short text is taken, anything else drops the entry', () => {
    assert.equal(read(list(entry())).result[0].fassung, '');
    for (const good of ['v5', 'V-5.1_b', 'a', 'x'.repeat(32)]) {
        assert.equal(read(list(entry({ fassung: good }))).result[0].fassung, good, good);
    }
    const second = entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' });
    for (const bad of ['v 5', 'x'.repeat(33), 5, '', null, 'v5/', 'vä5', 'v5\n', ['v5'], { v: 5 }]) {
        const { result, logger } = read(list(entry({ fassung: bad }), second));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], JSON.stringify(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: fassung'], JSON.stringify(bad));
    }
});

test('org: the brand of the space; missing counts as vibemind, a short name is taken, anything else drops the entry', () => {
    assert.equal(read(list(entry())).result[0].org, 'vibemind', 'every entry of today belongs to vibemind');
    for (const good of ['vibemind', 'markeb', 'ab', 'm2', 'a'.repeat(31)]) {
        assert.equal(read(list(entry({ org: good }))).result[0].org, good, good);
    }
    const second = entry({ id: 'custom-zwei', url: 'http://127.0.0.1:6202/' });
    for (const bad of ['Marke B', 'MarkeB', 'marke-b', 'marke_b', '2marke', 'a', 'a'.repeat(32), '', ' markeb', 'markeb ', null, 7, ['markeb'], { slug: 'markeb' }]) {
        const { result, logger } = read(list(entry({ org: bad }), second));
        assert.deepEqual(result.map((s) => s.id), ['custom-zwei'], JSON.stringify(bad));
        assert.deepEqual(logger.lines, ['[CustomSpaces] Eintrag 0 verworfen: org'], JSON.stringify(bad));
    }
    // the field marke stays what it is (a version text elsewhere) and never stands in for org
    assert.equal(read(list(entry({ marke: 'v3' }))).result[0].org, 'vibemind');
    assert.equal(Object.hasOwn(read(list(entry({ marke: 'v3' }))).result[0], 'marke'), false);
});

test('org stays in the main process: the renderer list does not carry it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'f.json');
        fs.writeFileSync(file, JSON.stringify(list(entry({ org: 'markeb' }))));
        const mine = describeForRenderer({ CUSTOM_SPACES_DATEI: file }, null, 'markeb').find((s) => s.id === 'custom-eins');
        assert.ok(mine, 'shown on its brand');
        assert.equal(Object.hasOwn(mine, 'org'), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('readCustomSpacesState tells a valid empty list from a file that is missing or cannot be read', () => {
    const { readCustomSpacesState } = require('./custom-spaces');
    const state = (readFile, file = 'x.json') => {
        const logger = quiet();
        const result = readCustomSpacesState(file, [], { env: {}, logger, readFile });
        return { status: result.status, ids: result.spaces.map((s) => s.id), lines: logger.lines };
    };
    assert.deepEqual(state(reader({ app: [] })), { status: 'ok', ids: [], lines: [] });
    assert.deepEqual(state(reader(list(entry()))), { status: 'ok', ids: ['custom-eins'], lines: [] });
    assert.deepEqual(state(() => { throw Object.assign(new Error('weg'), { code: 'ENOENT' }); }).status, 'missing');
    assert.deepEqual(state(reader(list(entry())), '').status, 'missing');
    assert.deepEqual(state(() => { throw Object.assign(new Error('gesperrt'), { code: 'EBUSY' }); }).status, 'unreadable');
    for (const bad of ['{ halb', '[]', 'null', JSON.stringify({ anderes: 1 }), JSON.stringify({ app: 'x' })]) {
        assert.deepEqual(state(reader(bad)), { status: 'unreadable', ids: [], lines: [] }, bad);
    }
    assert.deepEqual(state(reader(JSON.stringify({ app: [entry()], pad: 'x'.repeat(MAX_BYTES) }))), { status: 'too-large', ids: [], lines: [] });
});

test('fassung stays in the main process: the renderer list does not carry it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'f.json');
        fs.writeFileSync(file, JSON.stringify(list(entry({ fassung: 'v7' }))));
        const mine = describeForRenderer({ CUSTOM_SPACES_DATEI: file }).find((s) => s.id === 'custom-eins');
        assert.equal(Object.hasOwn(mine, 'fassung'), false);
        assert.doesNotMatch(JSON.stringify(mine), /v7/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the limit is 256 KB: a 210 KB file is read, a 300 KB file is ignored with one line and no content', () => {
    assert.equal(MAX_BYTES, 262144);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
    try {
        const file = path.join(dir, 'gross.json');
        fs.writeFileSync(file, JSON.stringify({ app: [entry()], notiz: 'x'.repeat(210 * 1024) }));
        assert.ok(fs.statSync(file).size > 200 * 1024);
        const fine = quiet();
        assert.deepEqual(readCustomSpaces(file, [], { env: {}, logger: fine }).map((s) => s.id), ['custom-eins']);
        assert.deepEqual(fine.lines, []);
        fs.writeFileSync(file, JSON.stringify({ app: [entry({ label: 'Geheimname' })], notiz: 'x'.repeat(300 * 1024) }));
        const logger = quiet();
        assert.deepEqual(readCustomSpaces(file, [], { env: {}, logger }), []);
        assert.deepEqual(logger.lines, ['[CustomSpaces] Datei zu gross, ignoriert']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
