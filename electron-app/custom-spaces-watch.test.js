const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { watchCustomSpaces } = require('./custom-spaces-watch');

const FILE = path.join('C:\\erfunden', 'VibeMind', 'custom-spaces.json');

/** A stand-in fs: records watch and watchFile, lets a test send events; timers run only when driven. */
function world({ watchThrows = false } = {}) {
    const calls = { watch: [], watchFile: [], unwatchFile: [], closed: 0 };
    let listener = null;
    let errorHandler = null;
    let poller = null;
    const fakeFs = {
        watch(dir, options, fn) {
            calls.watch.push({ dir, options });
            if (watchThrows) throw Object.assign(new Error('weg'), { code: 'ENOENT' });
            listener = fn;
            return { close() { calls.closed++; listener = null; }, on(name, fn2) { if (name === 'error') errorHandler = fn2; return this; } };
        },
        watchFile(file, options, fn) { calls.watchFile.push({ file, options }); poller = fn; },
        unwatchFile(file, fn) { calls.unwatchFile.push({ file, same: fn === poller }); poller = null; },
    };
    let timers = [];
    const setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
    const clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
    const lines = [];
    const logger = { log: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)) };
    return {
        fs: fakeFs, calls, lines, logger, setTimeout, clearTimeout,
        pending: () => timers.length,
        runTimers() { const due = timers; timers = []; for (const t of due) t.fn(); },
        emit(type, name) { if (listener) listener(type, name); },
        fail(error) { errorHandler(error); },
        poll(curr, prev) { if (poller) poller(curr, prev); },
    };
}

const start = (w, onChange, extra = {}) => watchCustomSpaces(FILE, onChange, {
    fs: w.fs, logger: w.logger, setTimeout: w.setTimeout, clearTimeout: w.clearTimeout, ...extra,
});

test('the folder of the file is watched; rename events with its name give one call after the wait', () => {
    const w = world();
    let count = 0;
    start(w, () => { count++; });
    assert.equal(w.calls.watch.length, 1);
    assert.equal(w.calls.watch[0].dir, path.dirname(FILE));
    w.emit('rename', 'custom-spaces.json.tmp');
    w.emit('rename', 'custom-spaces.json');
    assert.equal(count, 0, 'not before the wait');
    assert.equal(w.pending(), 1);
    w.runTimers();
    assert.equal(count, 1);
    assert.equal(w.pending(), 0);
});

test('the default wait is 400 ms and can be set', () => {
    const seen = [];
    const w2 = world();
    start(w2, () => {}, { debounceMs: 25, setTimeout: (fn, ms) => { seen.push(ms); return {}; } });
    w2.emit('change', 'custom-spaces.json');
    assert.deepEqual(seen, [25]);
    const w3 = world();
    const seen3 = [];
    start(w3, () => {}, { setTimeout: (fn, ms) => { seen3.push(ms); return {}; } });
    w3.emit('change', 'custom-spaces.json');
    assert.deepEqual(seen3, [400]);
});

test('events for other names give no call; the name is compared without case on Windows', () => {
    const w = world();
    let count = 0;
    start(w, () => { count++; });
    for (const name of ['andere.json', 'custom-spaces.json.tmp', 'custom-spaces.jsonx', 'xcustom-spaces.json']) w.emit('rename', name);
    w.runTimers();
    assert.equal(count, 0);
    assert.equal(w.pending(), 0);
    w.emit('rename', 'CUSTOM-SPACES.JSON');
    w.runTimers();
    assert.equal(count, process.platform === 'win32' ? 1 : 0);
});

test('an event without a file name counts', () => {
    const w = world();
    let count = 0;
    start(w, () => { count++; });
    w.emit('rename', null);
    w.runTimers();
    assert.equal(count, 1);
});

test('a burst of ten events gives one call', () => {
    const w = world();
    let count = 0;
    start(w, () => { count++; });
    for (let i = 0; i < 10; i++) w.emit(i % 2 ? 'change' : 'rename', 'custom-spaces.json');
    assert.equal(w.pending(), 1, 'one timer, restarted');
    w.runTimers();
    assert.equal(count, 1);
});

test('a missing folder: the file is polled instead, a change of time or size gives one call', () => {
    const w = world({ watchThrows: true });
    let count = 0;
    start(w, () => { count++; });
    assert.equal(w.calls.watchFile.length, 1);
    assert.equal(w.calls.watchFile[0].file, FILE);
    assert.equal(w.calls.watchFile[0].options.interval, 5000);
    w.poll({ mtimeMs: 1, size: 10 }, { mtimeMs: 1, size: 10 });
    w.runTimers();
    assert.equal(count, 0, 'nothing changed');
    w.poll({ mtimeMs: 2, size: 10 }, { mtimeMs: 1, size: 10 });
    w.runTimers();
    assert.equal(count, 1);
    w.poll({ mtimeMs: 2, size: 11 }, { mtimeMs: 2, size: 10 });
    w.runTimers();
    assert.equal(count, 2);
    assert.doesNotMatch(w.lines.join('\n'), /erfunden|custom-spaces\.json/, 'no path in the log');
});

test('the poll interval can be set; an error of the folder watch switches to polling once', () => {
    const w = world();
    let count = 0;
    start(w, () => { count++; }, { pollMs: 1234 });
    assert.equal(w.calls.watchFile.length, 0);
    w.fail(new Error('EPERM'));
    w.fail(new Error('EPERM'));
    assert.equal(w.calls.closed, 1, 'the broken folder watch is closed');
    assert.equal(w.calls.watchFile.length, 1);
    assert.equal(w.calls.watchFile[0].options.interval, 1234);
    w.poll({ mtimeMs: 5, size: 1 }, { mtimeMs: 4, size: 1 });
    w.runTimers();
    assert.equal(count, 1);
});

test('close stops the watch, the poll and a waiting call; nothing comes after it', () => {
    const w = world();
    let count = 0;
    const watcher = start(w, () => { count++; });
    w.emit('rename', 'custom-spaces.json');
    assert.equal(w.pending(), 1);
    watcher.close();
    assert.equal(w.pending(), 0, 'no timer left');
    assert.equal(w.calls.closed, 1);
    w.emit('rename', 'custom-spaces.json');
    w.runTimers();
    assert.equal(count, 0);
    watcher.close();
    assert.equal(w.calls.closed, 1, 'a second close does nothing');

    const p = world({ watchThrows: true });
    const polled = start(p, () => { count++; });
    p.poll({ mtimeMs: 2, size: 1 }, { mtimeMs: 1, size: 1 });
    polled.close();
    assert.equal(p.pending(), 0);
    assert.deepEqual(p.calls.unwatchFile, [{ file: FILE, same: true }]);
    p.poll({ mtimeMs: 3, size: 1 }, { mtimeMs: 2, size: 1 });
    p.runTimers();
    assert.equal(count, 0);
});

test('an error of onChange is caught and logged without its text', async () => {
    const w = world();
    start(w, () => { throw new Error('Geheimname http://127.0.0.1:6201/'); });
    w.emit('rename', 'custom-spaces.json');
    assert.doesNotThrow(() => w.runTimers());
    const p = world();
    start(p, async () => { throw new TypeError('Geheimname'); });
    p.emit('rename', 'custom-spaces.json');
    p.runTimers();
    await new Promise((resolve) => setImmediate(resolve));
    const text = [...w.lines, ...p.lines].join('\n');
    assert.equal(w.lines.length, 1);
    assert.equal(p.lines.length, 1);
    assert.doesNotMatch(text, /Geheimname|6201/);
});

test('without a path there is no watcher, and close does nothing', () => {
    const w = world();
    const watcher = watchCustomSpaces('', () => { throw new Error('nie'); }, { fs: w.fs, logger: w.logger, setTimeout: w.setTimeout, clearTimeout: w.clearTimeout });
    assert.equal(w.calls.watch.length + w.calls.watchFile.length, 0);
    assert.doesNotThrow(() => watcher.close());
});

test('with the real fs: a .tmp file renamed over the file gives one call within 2 s', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-watch-'));
    const file = path.join(dir, 'custom-spaces.json');
    fs.writeFileSync(file, '{"app":[]}');
    let count = 0;
    const watcher = watchCustomSpaces(file, () => { count++; }, { logger: { log() {}, warn() {} } });
    try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        fs.writeFileSync(file + '.tmp', '{"app":[{"id":"custom-neu"}]}');
        fs.renameSync(file + '.tmp', file);
        const until = Date.now() + 2000;
        while (count === 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(count, 1, 'one call within 2 s');
        await new Promise((resolve) => setTimeout(resolve, 600));
        assert.equal(count, 1, 'and only one');
    } finally {
        watcher.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
