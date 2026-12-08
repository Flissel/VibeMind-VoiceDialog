// Ctrl+R / F5 reload the space view in front (space-reload.js), not the 3D scene behind it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { isReloadKey, reloadFront, frontViewOf, installReloadKeys } = require('./space-reload');

const key = (over = {}) => ({ type: 'keyDown', key: 'r', control: false, meta: false, alt: false, shift: false, isAutoRepeat: false, ...over });

test('reload keys: F5, Ctrl+R, Ctrl+Shift+R, Cmd+R on macOS; not plain r, Alt+Ctrl+R, key up or auto-repeat', () => {
    assert.equal(isReloadKey(key({ key: 'F5' }), 'win32'), true);
    assert.equal(isReloadKey(key({ control: true }), 'win32'), true);
    assert.equal(isReloadKey(key({ key: 'R', control: true, shift: true }), 'win32'), true);
    assert.equal(isReloadKey(key({ meta: true }), 'darwin'), true);
    assert.equal(isReloadKey(key({ meta: true }), 'win32'), false, 'the Windows key is no Ctrl');
    assert.equal(isReloadKey(key(), 'win32'), false);
    assert.equal(isReloadKey(key({ control: true, alt: true }), 'win32'), false);
    assert.equal(isReloadKey(key({ control: true, type: 'keyUp' }), 'win32'), false);
    assert.equal(isReloadKey(key({ key: 'F5', type: 'keyUp' }), 'win32'), false);
    assert.equal(isReloadKey(key({ control: true, isAutoRepeat: true }), 'win32'), false);
    assert.equal(isReloadKey(key({ key: 'F5', isAutoRepeat: true }), 'win32'), false);
    assert.equal(isReloadKey(key({ key: 't', control: true }), 'win32'), false);
    for (const bad of [null, undefined, {}, 'F5']) assert.equal(isReloadKey(bad, 'win32'), false);
});

const quiet = () => { const lines = []; return { lines, log: (m) => lines.push(String(m)) }; };
const view = (over = {}) => {
    const v = { reloaded: 0 };
    v.webContents = { isDestroyed: () => false, reload: () => { v.reloaded++; }, ...over };
    return v;
};

test('reloadFront: nothing in front does nothing; an owned view is reloaded by its owner; another view plainly', () => {
    const logger = quiet();
    assert.equal(reloadFront({ frontView: null, owners: [], logger }), false);
    assert.deepEqual(logger.lines, []);

    const mine = view();
    let ownerReloads = 0;
    const owners = [
        { name: 'Andere', owns: () => false, reload: () => { throw new Error('nie'); } },
        { name: 'Spaces', owns: (v) => v === mine, reload: () => { ownerReloads++; } },
    ];
    assert.equal(reloadFront({ frontView: mine, owners, logger }), true);
    assert.equal(ownerReloads, 1);
    assert.equal(mine.reloaded, 0, 'the owner reloads, not the page itself');
    assert.deepEqual(logger.lines, ['[Reload] Spaces']);

    const stranger = view({ getURL: () => 'http://127.0.0.1:6201/geheim' });
    assert.equal(reloadFront({ frontView: stranger, owners, logger }), true);
    assert.equal(stranger.reloaded, 1);
    assert.equal(logger.lines[1], '[Reload] unbekannte Ansicht');
    assert.doesNotMatch(logger.lines.join('\n'), /127\.0\.0\.1|geheim/);
});

test('reloadFront: a destroyed page is left alone; an owner that throws is logged by error name only', () => {
    const logger = quiet();
    const gone = view({ isDestroyed: () => true, reload: () => { throw new Error('zerstoert'); } });
    assert.doesNotThrow(() => reloadFront({ frontView: gone, owners: [], logger }));
    const noContents = { webContents: null };
    assert.doesNotThrow(() => reloadFront({ frontView: noContents, owners: [], logger }));
    const mine = view();
    assert.doesNotThrow(() => reloadFront({ frontView: mine, logger,
        owners: [{ name: 'Spaces', owns: () => true, reload: () => { throw new TypeError('http://127.0.0.1:6201/'); } }] }));
    assert.match(logger.lines.join('\n'), /TypeError/);
    assert.doesNotMatch(logger.lines.join('\n'), /6201/);
});

test('frontViewOf: the view on the window, the last of several, or none', () => {
    const a = view();
    const b = view();
    assert.equal(frontViewOf(null), null);
    assert.equal(frontViewOf({ getBrowserView: () => a }), a);
    assert.equal(frontViewOf({ getBrowserView: () => null }), null);
    assert.equal(frontViewOf({ getBrowserView: () => { throw new Error('mehrere'); }, getBrowserViews: () => [a, b] }), b);
    assert.equal(frontViewOf({}), null);
});

/** A stand-in app and main window; `press` sends a key to a webContents as Electron would. */
function wiring() {
    const handlers = new Map();
    const contents = (name) => ({ name, on(event, fn) { if (event === 'before-input-event') handlers.set(this, fn); } });
    const appListeners = {};
    const app = { on: (event, fn) => { appListeners[event] = fn; } };
    const main = contents('main');
    const front = view();
    front.webContents.on = contents('front').on;
    const window = { webContents: main, destroyed: false, isDestroyed() { return this.destroyed; }, shown: front,
        getBrowserView() { return this.shown; }, getBrowserViews() { return this.shown ? [this.shown] : []; } };
    const reloads = [];
    const owners = () => [{ name: 'Spaces', owns: (v) => v === front, reload: () => reloads.push('spaces') }];
    const press = (wc, input) => {
        let prevented = false;
        handlers.get(wc)({ preventDefault: () => { prevented = true; } }, input);
        return prevented;
    };
    return { app, appListeners, main, front, window, owners, reloads, press, handlers, contents };
}

test('installReloadKeys: Ctrl+R in the main window or the view in front reloads that view and stops the key', () => {
    const w = wiring();
    installReloadKeys({ app: w.app, getMainWindow: () => w.window, owners: w.owners, logger: quiet(), platform: 'win32' });
    assert.equal(typeof w.appListeners['web-contents-created'], 'function');
    assert.equal(w.handlers.has(w.main), true, 'the main window that exists already is covered');
    w.appListeners['web-contents-created']({}, w.front.webContents);
    assert.equal(w.press(w.main, key({ control: true })), true);
    assert.equal(w.press(w.front.webContents, key({ key: 'F5' })), true);
    assert.deepEqual(w.reloads, ['spaces', 'spaces']);
    assert.equal(w.press(w.main, key({ key: 'x', control: true })), false, 'other keys pass');
    assert.deepEqual(w.reloads, ['spaces', 'spaces']);
    w.appListeners['web-contents-created']({}, w.main);
    assert.equal(w.press(w.main, key({ control: true })), true);
    assert.equal(w.reloads.length, 3, 'attached once per webContents');
});

test('installReloadKeys: without a view in front the key is left to the scene; other windows and a closed window count not', () => {
    const w = wiring();
    installReloadKeys({ app: w.app, getMainWindow: () => w.window, owners: w.owners, logger: quiet(), platform: 'win32' });
    w.window.shown = null;
    assert.equal(w.press(w.main, key({ control: true })), false, 'nothing in front: not prevented');
    assert.deepEqual(w.reloads, []);

    w.window.shown = w.front;
    const devtools = w.contents('devtools');
    w.appListeners['web-contents-created']({}, devtools);
    assert.equal(w.press(devtools, key({ control: true })), false, 'another window (detached DevTools) is left alone');
    assert.deepEqual(w.reloads, []);

    w.window.destroyed = true;
    assert.equal(w.press(w.main, key({ control: true })), false);
    const none = wiring();
    installReloadKeys({ app: none.app, getMainWindow: () => null, owners: none.owners, logger: quiet(), platform: 'win32' });
    none.appListeners['web-contents-created']({}, none.main);
    assert.equal(none.press(none.main, key({ control: true })), false);
    assert.deepEqual(w.reloads, []);
});

test('installReloadKeys: a key typed inside a view reloads that view, even with another view on top', () => {
    const w = wiring();
    installReloadKeys({ app: w.app, getMainWindow: () => w.window, owners: w.owners, logger: quiet(), platform: 'win32' });
    const preview = view();
    preview.webContents.on = w.contents('preview').on;
    w.window.getBrowserView = () => { throw new Error('mehrere Ansichten'); };
    w.window.getBrowserViews = () => [w.front, preview]; // the camera preview lies on top
    w.appListeners['web-contents-created']({}, w.front.webContents);
    w.appListeners['web-contents-created']({}, preview.webContents);
    assert.equal(w.press(w.front.webContents, key({ control: true })), true);
    assert.deepEqual(w.reloads, ['spaces'], 'the space, through its owner');
    assert.equal(preview.reloaded, 0, 'not the preview');
    assert.equal(w.press(preview.webContents, key({ key: 'F5' })), true);
    assert.equal(preview.reloaded, 1, 'typed in the preview: the preview');
    assert.equal(w.press(w.main, key({ control: true })), true, 'typed in the scene: the view in front');
    assert.equal(preview.reloaded, 2);
    assert.deepEqual(w.reloads, ['spaces']);
    w.window.getBrowserViews = () => { throw new Error('kaputt'); };
    assert.doesNotThrow(() => w.press(w.front.webContents, key({ control: true })));
});

test('installReloadKeys: a key typed inside a side column reloads only the column; the page beside it stays', () => {
    const w = wiring();
    const column = view();
    column.webContents.on = w.contents('column').on;
    w.window.getBrowserView = () => { throw new Error('mehrere Ansichten'); };
    w.window.getBrowserViews = () => [w.front, column]; // the chat column lies on top, on the right
    const owners = () => [{ name: 'Spaces', owns: (v) => v === w.front || v === column, ownsColumn: (v) => v === column,
        reload: () => w.reloads.push('spaces') }];
    const logger = quiet();
    installReloadKeys({ app: w.app, getMainWindow: () => w.window, owners, logger, platform: 'win32' });
    w.appListeners['web-contents-created']({}, w.front.webContents);
    w.appListeners['web-contents-created']({}, column.webContents);

    assert.equal(w.press(column.webContents, key({ control: true })), true);
    assert.equal(column.reloaded, 1, 'the column itself');
    assert.deepEqual(w.reloads, [], 'the page of the service is not reloaded: an unsaved form stays');
    assert.equal(w.press(column.webContents, key({ key: 'F5' })), true);
    assert.equal(column.reloaded, 2);
    assert.deepEqual(logger.lines, ['[Reload] Spaces: Spalte', '[Reload] Spaces: Spalte']);

    assert.equal(w.press(w.front.webContents, key({ control: true })), true, 'typed in the page: the page, through its owner');
    assert.deepEqual(w.reloads, ['spaces']);
    assert.equal(w.press(w.main, key({ control: true })), true, 'typed in the scene: the tab, through its owner');
    assert.deepEqual(w.reloads, ['spaces', 'spaces']);
    assert.equal(column.reloaded, 2);

    const broken = () => [{ name: 'Spaces', owns: () => false, ownsColumn: () => { throw new Error('kaputt'); }, reload() {} }];
    const v = wiring();
    const col = view();
    col.webContents.on = v.contents('col').on;
    v.window.getBrowserViews = () => [v.front, col];
    installReloadKeys({ app: v.app, getMainWindow: () => v.window, owners: broken, logger: quiet(), platform: 'win32' });
    v.appListeners['web-contents-created']({}, col.webContents);
    assert.doesNotThrow(() => v.press(col.webContents, key({ control: true })));
    assert.equal(col.reloaded, 1, 'an owner that throws counts as no column: the view plainly, as before');
});

test('main.js installs the reload keys with the managers as owners', () => {
    const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    assert.match(main, /require\('\.\/space-reload'\)/);
    const at = main.indexOf('installReloadKeys({');
    assert.ok(at > 0);
    const block = main.slice(at, at + 2500);
    assert.match(block, /getMainWindow: \(\) => mainWindow/);
    for (const name of ['externalSpaces', 'dashboardManager', 'clawportManager', 'agentfarmManager', 'flowzenManager', 'mirofishManager', 'rowboatManager']) {
        assert.match(block, new RegExp(name), name);
    }
    assert.match(block, /externalSpaces\.reloadVisible\(\)/);
    assert.match(block, /ownsColumn: \(v\) => externalSpaces\.ownsColumn\(v\)/, 'the chat column of a tab is known');
    assert.match(block, /dashboardManager\.reload\(\)/);
    const source = fs.readFileSync(path.join(__dirname, 'space-reload.js'), 'utf8');
    assert.match(source, /app\.on\('web-contents-created'/);
    assert.match(source, /'before-input-event'/);
    assert.doesNotMatch(main, /setApplicationMenu/, 'the menu stays as it was');
});
