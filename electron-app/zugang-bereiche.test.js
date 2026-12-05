const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { verborgen, erlaubteExterne, verborgeneBereiche, startBereich, ROLLEN_BEREICHE, mitRolle } = require('./zugang-bereiche');
const {
    BUILT_IN_SPACE_IDS, EXTERNAL_SPACES, allSpaceIds, describeForRenderer, applyCustomSpacesChange, pythonMayForward, ExternalSpaceManager,
} = require('./external-spaces');
const { apply, leave } = require('./renderer/space-switches');

test('hidden is what the app knows and the person does not get', () => {
    assert.deepEqual(verborgen(['ideas', 'projects', 'sales'], ['sales', 'ideas', 'fremd']), ['projects']);
    assert.deepEqual(verborgen(['ideas', 'projects'], []), ['ideas', 'projects']);
    assert.deepEqual(verborgen(['ideas', 'projects'], null), [], 'sign-in off: nothing is hidden for that reason');
});

test('of the external spaces only the allowed ones stay', () => {
    const spaces = [{ id: 'sales' }, { id: 'marketing' }, { id: 'custom-eins' }];
    assert.deepEqual(erlaubteExterne(spaces, ['marketing', 'custom-eins', 'ideas']), [{ id: 'marketing' }, { id: 'custom-eins' }]);
    assert.deepEqual(erlaubteExterne(spaces, []), []);
    assert.deepEqual(erlaubteExterne(spaces, null), spaces);
});

test('the role space Verwaltung: only by the role, never from the list of the organisation, never with the sign-in off', () => {
    assert.deepEqual(ROLLEN_BEREICHE, ['verwaltung']);
    assert.ok(Object.isFrozen(ROLLEN_BEREICHE));
    // sign-in off: the role space stays hidden, everything else as before
    assert.deepEqual(verborgen(['ideas', 'verwaltung'], null), ['verwaltung']);                  // Review Focus 5
    assert.deepEqual(verborgen(['ideas', 'verwaltung'], undefined), ['verwaltung']);
    assert.deepEqual(erlaubteExterne([{ id: 'sales' }, { id: 'verwaltung' }], null).map((s) => s.id), ['sales']);
    assert.deepEqual(verborgeneBereiche({}, null, ['ideas', 'clawport', 'verwaltung']), ['clawport', 'verwaltung']);
    // sign-in on: the list the app goes by decides, as for every space
    assert.deepEqual(verborgen(['ideas', 'verwaltung'], ['ideas', 'verwaltung']), []);
    assert.deepEqual(erlaubteExterne([{ id: 'sales' }, { id: 'verwaltung' }], ['verwaltung']).map((s) => s.id), ['verwaltung']);
    // the role decides, a "verwaltung" among the areas of the organisation never does
    assert.deepEqual(mitRolle(['ideas', 'verwaltung'], false), ['ideas']);                       // Review Focus 3
    assert.deepEqual(mitRolle(['ideas'], true), ['ideas', 'verwaltung']);
    assert.deepEqual(mitRolle(['ideas', 'verwaltung'], true), ['ideas', 'verwaltung']);
    assert.deepEqual(mitRolle(['verwaltung', 'ideas', 'verwaltung'], true), ['ideas', 'verwaltung'], 'once, at the end');
    assert.deepEqual(mitRolle(['ideas'], undefined), ['ideas'], 'no answer about the role: no Verwaltung');
});

test('with the sign-in off the manager does not open Verwaltung either', () => {
    const erlaubt = { liste: null };
    const m = manager(erlaubt);
    assert.equal(m.has('verwaltung'), false);
    assert.equal(m.show('verwaltung'), false);
    assert.equal(m.views.has('verwaltung'), false, 'no view is even made');
    assert.equal(m.has('sales'), true, 'every other space as before');
    erlaubt.liste = ['ideas', 'verwaltung'];
    assert.equal(m.show('verwaltung'), true);
    erlaubt.liste = ['ideas'];
    assert.equal(m.closeDisallowed(), 'verwaltung', 'the role taken away: it leaves the screen');
});

test('everything hidden: the switches of the environment and what is not allowed, each id once', () => {
    const alle = ['ideas', 'projects', 'clawport', 'sales'];
    assert.deepEqual(verborgeneBereiche({}, null, alle), ['clawport'], 'sign-in off: as before');
    assert.deepEqual(verborgeneBereiche({}, ['ideas', 'sales'], alle), ['clawport', 'projects']);
    assert.deepEqual(verborgeneBereiche({ VIBEMIND_DASHBOARD_SPACE: 'an' }, ['ideas', 'sales'], alle), ['projects', 'clawport'],
        'switched on by the environment, but not allowed: hidden all the same');
    assert.deepEqual(verborgeneBereiche({ VIBEMIND_DASHBOARD_SPACE: 'an' }, ['clawport'], alle), ['ideas', 'projects', 'sales']);
});

test('review focus 4: the app opens in Ideas when shown, else in the first shown space, else nowhere', () => {
    const reihenfolge = ['ideas', 'projects', 'desktop', 'sales'];
    assert.equal(startBereich(reihenfolge, []), 'ideas');
    assert.equal(startBereich(reihenfolge, ['ideas', 'projects']), 'desktop');
    assert.equal(startBereich(reihenfolge, ['ideas', 'projects', 'desktop']), 'sales');
    assert.equal(startBereich(reihenfolge, reihenfolge), '');
    assert.equal(startBereich([], []), 'ideas');
});

test('the app knows the scene\'s own spaces, the listed and the custom ones', () => {
    const alle = allSpaceIds({});
    for (const id of [...BUILT_IN_SPACE_IDS, ...EXTERNAL_SPACES.map((s) => s.id)]) assert.ok(alle.includes(id), id);
    assert.equal(new Set(alle).size, alle.length);
});

test('the page is told only about external spaces the person gets', () => {
    const alle = describeForRenderer({}).map((s) => s.id);
    assert.ok(alle.includes('sales') && alle.includes('marketing'));
    assert.deepEqual(describeForRenderer({}, ['marketing', 'ideas']).map((s) => s.id), ['marketing']);
    assert.deepEqual(describeForRenderer({}, []), []);
    assert.deepEqual(describeForRenderer({}, null).map((s) => s.id), alle);
});

function fakeWindow() {
    const sent = [];
    return { sent, on() {}, setBrowserView() {}, isDestroyed: () => false, webContents: { send: (...args) => sent.push(args) } };
}

function manager(erlaubt) {
    const win = fakeWindow();
    const m = new ExternalSpaceManager(win, { BrowserView: class {}, shell: {}, logger: { log() {} }, env: {}, erlaubt: () => erlaubt.liste });
    m._create = (id) => { m.views.set(id, { view: { webContents: {} }, result: { ok: true } }); };
    m._reportBar = () => {};
    m._sendBar = () => {};
    return m;
}

test('the manager opens only what the person gets, by every way in', () => {
    const erlaubt = { liste: ['marketing'] };
    const m = manager(erlaubt);
    assert.equal(m.has('marketing'), true);
    assert.equal(m.has('sales'), false);
    assert.equal(m.show('sales'), false);
    assert.equal(m.views.has('sales'), false, 'no view is even made');
    assert.equal(m.show('marketing'), true);

    erlaubt.liste = null; // sign-in off
    assert.equal(m.has('sales'), true);
    assert.equal(m.show('sales'), true);
});

test('a space taken away while it is on screen leaves the screen', () => {
    const erlaubt = { liste: ['marketing', 'sales'] };
    const m = manager(erlaubt);
    m.show('sales');
    assert.equal(m.closeDisallowed(), null, 'still allowed: stays');
    assert.equal(m.visibleId, 'sales');
    erlaubt.liste = ['marketing'];
    assert.equal(m.closeDisallowed(), 'sales');
    assert.equal(m.visibleId, null);
    assert.equal(m.closeDisallowed(), null);
});

test('a custom space that appears while the app runs and is not allowed is not named to the page', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-bereiche-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'custom-spaces.json');
    const env = { CUSTOM_SPACES_DATEI: file };
    const eintrag = (id, port) => ({ id, label: id, icon: '\u{1F9EA}', color: '#7c3aed', url: `http://127.0.0.1:${port}/` });
    fs.writeFileSync(file, JSON.stringify({ app: [] }));
    applyCustomSpacesChange({ env, logger: { log() {} } });
    fs.writeFileSync(file, JSON.stringify({ app: [eintrag('custom-eins', 6201), eintrag('custom-zwei', 6202)] }));

    const win = fakeWindow();
    const diff = applyCustomSpacesChange({ env, logger: { log() {} }, mainWindow: win, erlaubt: () => ['ideas', 'custom-zwei'] });
    assert.deepEqual(diff.added, ['custom-eins', 'custom-zwei']);
    const [kanal, nachricht] = win.sent[0];
    assert.equal(kanal, 'python-message');
    assert.equal(nachricht.type, 'external_spaces_changed');
    assert.deepEqual(nachricht.spaces.map((s) => s.id), ['custom-zwei']);
});

test('only the main process may tell the page that spaces were taken away', () => {
    assert.equal(pythonMayForward({ type: 'space_switches_changed', hidden: [] }), false);
    assert.equal(pythonMayForward({ type: 'transcript' }), true);
});

function fakeDoc(ids) {
    const tabs = Object.fromEntries(ids.map((id) => [id, {
        id: 'tab-' + id, hidden: false, attrs: {}, style: { setProperty() {} }, setAttribute(k, v) { this.attrs[k] = v; },
    }]));
    return { tabs, getElementById: (name) => Object.values(tabs).find((tab) => tab.id === name) || null };
}

test('review focus 4: Ideas can be hidden like any other space', () => {
    const removed = [];
    const obj = { parent: { remove: (o) => removed.push(o) } };
    const app = { spaces: { ideas: { objects: [obj] }, projects: { objects: [] } } };
    const doc = fakeDoc(['ideas', 'projects']);
    assert.deepEqual(apply(app, doc, ['ideas']), ['ideas']);
    assert.equal(app.spaces.ideas.hidden, true);
    assert.equal(doc.tabs.ideas.hidden, true);
    assert.deepEqual(removed, [obj]);
    assert.equal(doc.tabs.projects.hidden, false);
});

test('a person standing in a hidden space is taken to the start space, and only then', () => {
    const moves = [];
    const app = {
        currentSpace: 'ideas',
        spaces: { ideas: { hidden: true }, projects: {}, sales: { hidden: true } },
        navigateToSpace: (id, options) => { moves.push([id, options.quelle]); return true; },
    };
    assert.equal(leave(app, 'projects'), true);
    assert.deepEqual(moves, [['projects', 'anmeldung']]);

    app.currentSpace = 'projects';
    assert.equal(leave(app, 'projects'), false, 'the space the person stands in is shown: no move');
    app.currentSpace = 'ideas';
    assert.equal(leave(app, ''), false, 'no space to go to');
    assert.equal(leave(app, 'ideas'), false);
    assert.equal(leave(null, 'projects'), false);
    assert.equal(moves.length, 1);
});

test('the page asks for the hidden spaces and the start space, and listens for spaces taken away', () => {
    const page = fs.readFileSync(path.join(__dirname, 'renderer', 'space-switches.js'), 'utf8');
    assert.match(page, /space_switches_changed/);
    const preload = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
    assert.match(preload, /getStartSpace: \(\) => ipcRenderer\.invoke\('get-start-space'\)/);
});
