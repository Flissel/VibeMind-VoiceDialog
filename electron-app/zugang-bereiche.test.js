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

// ---- Marken (Welle 1a): a custom space is shown only in its own brand (org; missing counts as vibemind) ----

const probe = (id, port, org) => ({ id, label: id, icon: '\u{1F9EA}', color: '#7c3aed', url: `http://127.0.0.1:${port}/`, ...(org === undefined ? {} : { org }) });

/** An env whose custom spaces file holds `eintraege`; removed after the test. */
function customEnv(t, eintraege) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-marke-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'custom-spaces.json');
    fs.writeFileSync(file, JSON.stringify({ app: eintraege }));
    return { CUSTOM_SPACES_DATEI: file };
}

test('erlaubteExterne: a custom space of markeb only on markeb, one without org only on vibemind; built-in spaces as before', () => {
    const spaces = [{ id: 'sales' }, { id: 'custom-probea', custom: true }, { id: 'custom-probeb', custom: true, org: 'markeb' }];
    const ids = (erlaubt, marke) => erlaubteExterne(spaces, erlaubt, marke).map((s) => s.id);
    // sign-in off: every built-in space, of the custom spaces those of vibemind
    assert.deepEqual(ids(null, ''), ['sales', 'custom-probea'], 'no active brand counts as vibemind');
    assert.deepEqual(ids(null), ['sales', 'custom-probea']);
    // sign-in on: allowed and of the active brand
    const alle = ['sales', 'custom-probea', 'custom-probeb'];
    assert.deepEqual(ids(alle, 'vibemind'), ['sales', 'custom-probea']);
    assert.deepEqual(ids(alle, 'markeb'), ['sales', 'custom-probeb']);
    assert.deepEqual(ids(alle, 'markec'), ['sales'], 'a brand with none of them');
    assert.deepEqual(ids(['custom-probeb'], 'vibemind'), [], 'allowed, but of another brand: hidden');
    assert.deepEqual(ids(['sales'], 'markeb'), ['sales'], 'of its brand, but not allowed: hidden');
});

test('verborgeneBereiche: a custom space of another brand is hidden, by its org in the custom spaces file', (t) => {
    const env = customEnv(t, [probe('custom-probea', 6201, 'vibemind'), probe('custom-probeb', 6202, 'markeb'), probe('custom-ohne', 6203)]);
    const alle = allSpaceIds(env);
    const customVon = (hidden) => hidden.filter((id) => id.startsWith('custom-')).sort();
    const erlaubt = ['ideas', 'custom-probea', 'custom-probeb', 'custom-ohne'];
    assert.deepEqual(customVon(verborgeneBereiche(env, erlaubt, alle, 'vibemind')), ['custom-probeb']);
    assert.deepEqual(customVon(verborgeneBereiche(env, erlaubt, alle, 'markeb')), ['custom-ohne', 'custom-probea']);
    assert.deepEqual(customVon(verborgeneBereiche(env, erlaubt, alle, '')), ['custom-probeb'], 'no active brand counts as vibemind');
    assert.deepEqual(customVon(verborgeneBereiche(env, erlaubt, alle)), ['custom-probeb']);
    assert.deepEqual(customVon(verborgeneBereiche(env, null, alle, '')), ['custom-probeb'], 'sign-in off: only the spaces of vibemind');
    assert.deepEqual(customVon(verborgeneBereiche(env, ['ideas'], alle, 'markeb')), ['custom-ohne', 'custom-probea', 'custom-probeb'], 'not allowed: hidden as before');
    assert.deepEqual(customVon(verborgeneBereiche(env, erlaubt, [...alle, 'custom-unbekannt'], 'vibemind')), ['custom-probeb', 'custom-unbekannt'],
        'a custom id the file does not name has no brand: hidden');
    assert.ok(!verborgeneBereiche(env, erlaubt, alle, 'markeb').includes('ideas'), 'built-in spaces as before');
});

test('describeForRenderer names a custom space only to its brand', (t) => {
    const env = customEnv(t, [probe('custom-probea', 6201, 'vibemind'), probe('custom-probeb', 6202, 'markeb')]);
    const custom = (erlaubt, marke) => describeForRenderer(env, erlaubt, marke).map((s) => s.id).filter((id) => id.startsWith('custom-'));
    const erlaubt = ['custom-probea', 'custom-probeb'];
    assert.deepEqual(custom(erlaubt, 'vibemind'), ['custom-probea']);
    assert.deepEqual(custom(erlaubt, 'markeb'), ['custom-probeb']);
    assert.deepEqual(custom(null, ''), ['custom-probea'], 'sign-in off: vibemind');
    assert.deepEqual(custom(null), ['custom-probea']);
});

test('the manager opens a custom space only on its brand, and a switch closes the open one of the old brand', (t) => {
    const env = customEnv(t, [probe('custom-probea', 6201, 'vibemind'), probe('custom-probeb', 6202, 'markeb')]);
    const stand = { slug: 'vibemind', liste: ['ideas', 'custom-probea', 'custom-probeb'] };
    const m = new ExternalSpaceManager(fakeWindow(), { BrowserView: class {}, shell: {}, logger: { log() {} }, env,
        erlaubt: () => stand.liste, marke: () => stand.slug });
    m._create = (id) => { m.views.set(id, { view: { webContents: {} }, result: { ok: true } }); };
    m._reportBar = () => {};
    m._sendBar = () => {};
    assert.equal(m.has('custom-probea'), true);
    assert.equal(m.has('custom-probeb'), false, 'allowed, but of another brand');
    assert.equal(m.show('custom-probeb'), false);
    assert.equal(m.views.has('custom-probeb'), false, 'no view is even made');
    assert.equal(m.show('custom-probea'), true);
    assert.equal(m.closeDisallowed(), null, 'its brand: stays');

    stand.slug = 'markeb'; // Review Focus 3: the brand changes while the custom space of the old one is open
    assert.equal(m.closeDisallowed(), 'custom-probea', 'it leaves the screen');
    assert.equal(m.visibleId, null);
    assert.equal(m.has('custom-probea'), false);
    assert.equal(m.has('custom-probeb'), true);
    assert.equal(m.show('custom-probeb'), true);

    stand.slug = '';
    assert.equal(m.closeDisallowed(), 'custom-probeb', 'no active brand counts as vibemind');
    // the sign-in off: no brand function, custom spaces of vibemind only
    const aus = new ExternalSpaceManager(fakeWindow(), { BrowserView: class {}, shell: {}, logger: { log() {} }, env, erlaubt: () => null });
    assert.equal(aus.has('custom-probea'), true);
    assert.equal(aus.has('custom-probeb'), false);
});
