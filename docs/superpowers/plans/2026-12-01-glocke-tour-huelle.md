# Glocke und Tour (Teil Hülle) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die Hülle zeigt in einer Glocke, wie viele Anliegen auf die Person warten, und führt sie auf Klick als Tour Station für Station dorthin.

**Architecture:** Der Hauptprozess liest die Anliegen vom Brain (Liste plus Ereignisstrom), prüft sie und schickt den Stand an die Oberfläche. Dort hält ein reiner Zustandsautomat die Tour; ein dünnes DOM-Modul zeichnet Glocke und Leiste in die Titelleiste und wechselt den Ort über die vorhandenen Wege. Die Hülle schreibt nur `gesehen` zurück.

**Tech Stack:** Electron (CommonJS im Hauptprozess, UMD-Skripte in `renderer/`), `node:test`, `node:http`. Keine neue Abhängigkeit.

**Spec:** `docs/superpowers/specs/2026-12-01-glocke-tour-design.md`

Dieser Plan deckt nur den Teil Hülle. Der Teil Brain (Tabelle, drei MCP-Werkzeuge, Liste, Strom, `gesehen`) steht als Vertrag in der Spec und bekommt einen eigenen Plan im Brain-Repo. Die Hülle ist ohne ihn baubar und prüfbar (Task 2, Probe-Datei).

## Global Constraints

- Alle Pfade relativ zu `electron-app/`.
- Öffentliches Repo: in Code, Tests, Kommentaren und Commits nur erfundene Daten; keine Personennamen, echten Titel, echten Ids, privaten Hosts.
- Kein MCP-Server und kein neuer Port in der Hülle. Die Tour klickt und tippt nie in einer Seite.
- Text aus einem Anliegen nur über `textContent`, nie als HTML oder Adresse.
- `grund` höchstens 140 Zeichen, Steuerzeichen entfernt. Ids nach `/^[A-Za-z0-9_.:-]{1,128}$/`.
- Bestehendes Mitspringen (`renderer/task-navigate.js`, `renderer/result-target.js`, `renderer/jump-back.js`) wird nicht geändert, nur benutzt.
- Kein `console.log` in Renderer-Modulen; im Hauptprozess der übergebene `logger` wie in `task-navigation.js`.
- Tests einzeln laufen lassen: `node --test <datei>`. Jede neue Testdatei in `package.json` bei `test:unit` anhängen.
- Commits: Conventional Commits auf Deutsch mit ae/oe/ue, Dateien einzeln `git add`.

## Review Focus

1. Brain nicht da oder Route fehlt (404): Glocke blass ohne Zahl, kein Fehler im Fenster, neuer Versuch nach 5 s. → Task 2.
2. Anliegen für einen Space, den die App nicht hat oder der ausgeschaltet ist: zählt nicht und ist keine Station. → Task 2 (unbekannt) und Task 3 (ausgeschaltet).
3. `grund` mit HTML, Zeilenumbrüchen oder 5000 Zeichen: erscheint als gekürzter reiner Text. → Task 2.
4. Dieselbe `id` zweimal oder ein `anliegen.neu` für eine schon bekannte `id`: eine Station, nicht zwei. → Task 1 und Task 2.
5. Das Anliegen der laufenden Station wird geschlossen, während die Person in der Seite tippt: kein Ortswechsel, die Leiste sagt „Erledigt". → Task 1 und Task 3.

---

### Task 1: Der Tour-Automat

**Files:**
- Create: `renderer/tour.js`
- Test: `tour.test.js`
- Modify: `package.json` (`test:unit`)

**Interfaces:**
- Consumes: nichts.
- Produces (UMD wie `renderer/jump-back.js`, global `VibeTour`, `module.exports` für Tests):
  - `orderOf(list) -> item[]`: ohne Doppelte (`id`), sortiert nach `erstellt` aufsteigend, bei Gleichstand nach `id`.
  - `createTour() -> tour` mit
    - `start(list, origin) -> state` (leere Liste: bleibt inaktiv)
    - `stand(list) -> state` (neue Liste vom Hauptprozess)
    - `weiter() -> state`, `spaeter() -> state`, `springe(id) -> state`
    - `beenden() -> origin | null` (danach inaktiv), `abbruch() -> void` (inaktiv, kein Rückweg)
    - `state() -> { aktiv, station, nummer, gesamt, erledigt, fertig }`
  - `item`: `{ id, space, stelle, grund, art, erstellt }`; `origin`: beliebiger Wert, wird unverändert zurückgegeben.

Regeln, die Signatur und Tests nicht allein festlegen:
- `weiter()` verlässt die Station für diese Tour endgültig, `spaeter()` stellt sie ans Ende der Warteschlange.
- `nummer` = besuchte Stationen + 1, `gesamt` = besuchte + laufende + wartende.
- `stand(list)`: fehlt die laufende Station in `list`, bleibt sie stehen mit `erledigt: true`. Wartende, die fehlen, fallen weg. Neue kommen ans Ende. Ein inaktiver Automat ändert sich nicht.
- Nach der letzten Station: `fertig: true`, `station: null`, `aktiv` bleibt `true` bis `beenden()`.

- [ ] **Step 1: Write the failing tests** in `tour.test.js`

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderOf, createTour } = require('./renderer/tour');

const a = { id: 'a1', space: 'sales', stelle: null, grund: 'Antwort freigeben', art: 'freigabe', erstellt: '2026-01-01T10:00:00Z' };
const b = { id: 'b2', space: 'marketing', stelle: { pfad: '/entwurf' }, grund: 'Entwurf pruefen', art: 'pruefen', erstellt: '2026-01-01T11:00:00Z' };
const c = { id: 'c3', space: 'ideas', stelle: { bubble_id: 'x1' }, grund: 'Frage zur Karte', art: 'frage', erstellt: '2026-01-01T12:00:00Z' };

test('oldest first, no duplicates', () => {
    assert.deepEqual(orderOf([c, a, b, { ...a }]).map((i) => i.id), ['a1', 'b2', 'c3']);
});
test('an empty list starts nothing', () => {
    const t = createTour();
    assert.equal(t.start([], { space: 'ideas' }).aktiv, false);
});
test('weiter walks the list and ends with fertig', () => {
    const t = createTour();
    let s = t.start([b, a], { space: 'ideas' });
    assert.deepEqual([s.station.id, s.nummer, s.gesamt], ['a1', 1, 2]);
    s = t.weiter();
    assert.deepEqual([s.station.id, s.nummer, s.gesamt], ['b2', 2, 2]);
    s = t.weiter();
    assert.deepEqual([s.fertig, s.station, s.aktiv], [true, null, true]);
});
test('spaeter comes back at the end', () => {
    const t = createTour();
    t.start([a, b], null);
    assert.equal(t.spaeter().station.id, 'b2');
    const s = t.weiter();
    assert.deepEqual([s.station.id, s.nummer, s.gesamt], ['a1', 2, 2]);
});
test('a closed station stays with erledigt, no move', () => {
    const t = createTour();
    t.start([a, b], null);
    const s = t.stand([b]);
    assert.deepEqual([s.station.id, s.erledigt], ['a1', true]);
    assert.equal(t.weiter().station.id, 'b2');
});
test('stand drops closed waiting stations and appends new ones', () => {
    const t = createTour();
    t.start([a, b], null);
    const s = t.stand([a, c]);
    assert.deepEqual([s.station.id, s.gesamt], ['a1', 2]);
    assert.equal(t.weiter().station.id, 'c3');
});
test('springe goes to a waiting station, unknown id changes nothing', () => {
    const t = createTour();
    t.start([a, b, c], null);
    assert.equal(t.springe('c3').station.id, 'c3');
    assert.equal(t.springe('gibt-es-nicht').station.id, 'c3');
});
test('beenden returns the origin once, abbruch returns nothing', () => {
    const t = createTour();
    t.start([a], { space: 'ideas', bubble_id: 'x1' });
    assert.deepEqual(t.beenden(), { space: 'ideas', bubble_id: 'x1' });
    assert.equal(t.state().aktiv, false);
    assert.equal(t.beenden(), null);
    t.start([a], { space: 'ideas' });
    t.abbruch();
    assert.equal(t.beenden(), null);
});
test('stand on an idle tour does nothing', () => {
    const t = createTour();
    assert.equal(t.stand([a]).aktiv, false);
});
```

- [ ] **Step 2: Run** `node --test tour.test.js` — Expected: FAIL, `Cannot find module './renderer/tour'`.
- [ ] **Step 3: Implement `renderer/tour.js`** nach den Signaturen und Regeln oben (keine DOM-Zugriffe, kein Timer).
- [ ] **Step 4: Run** `node --test tour.test.js` — Expected: 9 pass.
- [ ] **Step 5: Add `tour.test.js` to `test:unit`, commit** `feat(tour): Automat fuer die Tour durch offene Anliegen`.

---

### Task 2: Anliegen im Hauptprozess

**Files:**
- Create: `anliegen.js`
- Test: `anliegen.test.js`
- Modify: `main.js` (neben `initTaskNavigation`, Zeile ~3123, und `closeTaskNavigation`, ~3331), `preload.js` (neben `externalSpacePath`, ~441), `package.json`

**Interfaces:**
- Consumes: `appKeyForSpace`, `parseSse` aus `./task-navigation`; `pathTarget` aus `./external-spaces`.
- Produces:
  - `anliegenOf(raw, { pathAllowed }) -> item | null`. `pathAllowed(appKey, pfad) -> boolean`.
    `item = { id, agent, space, registry_space, stelle, grund, art, erstellt }`; `space` ist der Schlüssel der App.
    `stelle` ist `{ pfad }`, `{ bubble_id, node_id? }` oder `null`.
  - `createAnliegenStore(send, { pathAllowed, post }) -> { replace(rawList), handle(kind, payload), seen(id), list() }`.
    Jede Änderung ruft `send({ type: 'anliegen_stand', anliegen: item[] })`. `post(path)` schreibt ans Brain.
  - `initAnliegen(mainWindow, { ipcMain, externalSpaces, env, logger, host, port })`, `closeAnliegen()`.
  - IPC: `anliegen:stand` (invoke → `item[]`), `anliegen:gesehen` (send, `id`).
  - Preload: `vibemind.anliegenStand()`, `vibemind.anliegenGesehen(id)`. Den Stand bekommt die Oberfläche über das vorhandene `onPythonMessage`.

Festlegungen:
- Brain: `GET /api/anliegen?zustand=offen` (Antwort `{ anliegen: [...] }` oder direkt eine Liste), Strom `/api/anliegen/stream` mit den Ereignissen `anliegen.neu` (Nutzlast: ein Anliegen) und `anliegen.geschlossen` (Nutzlast `{ id }`), `POST /api/anliegen/{id}/gesehen`. Pfad des Stroms als Konstante `STREAM_PATH`, damit die Brain-Sitzung ihn ändern kann.
- Bei jedem Verbindungsaufbau des Stroms die Liste neu holen (`replace`). Kein Statuscode 200 oder ein Verbindungsfehler: Liste leeren (`replace([])`), neuer Versuch nach 5000 ms; Stromende 2000 ms (wie `initTaskNavigation`).
- `grund`: Steuerzeichen und Zeilenumbrüche werden zu Leerzeichen, mehrere Leerzeichen zu einem, Ränder weg, dann auf 140 Zeichen gekürzt. Zeichen wie `<` bleiben stehen; die Oberfläche setzt den Text mit `textContent`.
- `anliegenOf` verwirft: keine gültige `id`, unbekannter Space (`appKeyForSpace` → `null`), `zustand` ungleich `offen` (fehlend zählt als offen), leerer `grund`. `art` außerhalb `freigabe|pruefen|frage|hinweis` wird `hinweis`. `agent` reiner Text, höchstens 64 Zeichen. `erstellt` muss `Date.parse` bestehen, sonst `''`.
- `stelle.pfad` nur, wenn `pathAllowed` zusagt; `bubble_id`/`node_id` nur nach dem Id-Muster und nur für den App-Space `ideas`. Sonst `stelle: null` (das Anliegen bleibt).
- Höchstens 50 Anliegen im Speicher (die ältesten bleiben).
- `seen(id)`: ruft `post('/api/anliegen/<id>/gesehen')` einmal je `id` und nur für eine bekannte `id`.
- Probe ohne Brain: ist `VIBEMIND_ANLIEGEN_PROBE` gesetzt, liest `initAnliegen` diese JSON-Datei einmal als Liste (durch `anliegenOf`), öffnet keinen Strom und schreibt nichts zurück. Für die Abnahme von Task 3.
- `pathAllowed` in `main.js`: `(key, pfad) => Boolean(space && pathTarget(space.url, pfad, space.paths))` mit `space = externalSpaces.spaces.get(key)`.

- [ ] **Step 1: Write the failing tests** in `anliegen.test.js`

```js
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
});
test('unknown kind becomes hinweis', () => {
    assert.equal(anliegenOf(raw({ art: 'alarm' }), { pathAllowed: allow }).art, 'hinweis');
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
```

- [ ] **Step 2: Run** `node --test anliegen.test.js` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `anliegenOf` and `createAnliegenStore` in `anliegen.js`.**
- [ ] **Step 4: Run** `node --test anliegen.test.js` — Expected: 10 pass.
- [ ] **Step 5: Implement `initAnliegen` / `closeAnliegen`** (Strom und Neuverbinden nach dem Muster von `initTaskNavigation` in `task-navigation.js:468-523`; `post` mit `http.request`, Methode POST, Zeitgrenze 4000 ms, Fehler nur ins Log). Probe-Datei wie oben.
- [ ] **Step 6: Add a test for the offline case**

```js
test('initAnliegen with nothing listening sends an empty list and does not throw', async () => {
    const { initAnliegen, closeAnliegen } = require('./anliegen');
    const sent = [];
    const win = { isDestroyed: () => false, webContents: { send: (_c, m) => sent.push(m) } };
    initAnliegen(win, { host: '127.0.0.1', port: 9, env: {}, logger: { log() {} } });
    await new Promise((r) => setTimeout(r, 300));
    closeAnliegen();
    assert.deepEqual(sent.at(-1), { type: 'anliegen_stand', anliegen: [] });
});
```

Run: `node --test anliegen.test.js` — Expected: 11 pass, der Prozess endet von selbst (kein offener Timer nach `closeAnliegen`).

- [ ] **Step 7: Wire into `main.js` and `preload.js`** (Aufruf nach `initTaskNavigation`, `closeAnliegen()` neben `closeTaskNavigation()`, die zwei Preload-Zeilen). Run: `node --test preload-sandbox.test.js` — Expected: PASS.
- [ ] **Step 8: Add `anliegen.test.js` to `test:unit`, commit** `feat(anliegen): offene Anliegen vom Brain lesen und pruefen`.

---

### Task 3: Glocke und Tour-Leiste in der Titelleiste

**Files:**
- Create: `renderer/glocke.js`
- Test: `glocke.test.js`
- Modify: `renderer/index.html` (Skripte nach `jump-back.js`, Zeile ~87), `renderer/styles/titlebar.css`, `package.json`

**Interfaces:**
- Consumes: `VibeTour.createTour`, `VibeTour.orderOf` (Task 1); `vibemind.anliegenStand()`, `vibemind.anliegenGesehen(id)`, `vibemind.onPythonMessage` (Task 2); `spaceNavigator.switchSpace(space, options)`, `spaceNavigator.displayName(space)`; `VibeResultTarget.create(win, doc).follow(ziel, options)`; `vibemind.externalSpacePath(id, pfad)`; Ereignis `vibemind:space-arrived` (`detail.space`); `multiverseApp.spaces[key].hidden`, `multiverseApp.isInsideBubble`, `spaceCanvas.bubbleId`.
- Produces (UMD, global `VibeGlocke`):
  - `bellView(count) -> { text, title, leer }`
  - `barView(state, nameOf) -> { hidden, text, weiter, spaeter, beenden }`
  - `reachableOf(list, app) -> item[]`
  - `install(win, doc) -> { stand(list), tour }`

Feste Texte:
- Glocke: `count === 0` → `text: ''`, `title: 'Nichts wartet auf dich'`, `leer: true`. Sonst `text: String(count)` (über 99: `'99+'`), `title: '1 Anliegen wartet auf dich'` bzw. `'<n> Anliegen warten auf dich'`.
- Leiste, Station offen: `Tour <nummer>/<gesamt> · <Space>: <grund>`; Knöpfe „Weiter", „Später", „Beenden".
- Station erledigt: `Tour <nummer>/<gesamt> · <Space>: Erledigt`; nur „Weiter" und „Beenden".
- `fertig`: `Alles erledigt`; nur „Beenden", beschriftet „Zurück".
- Nicht aktiv: `hidden: true`.

Verhalten von `install`:
- Glocke als `<button id="glocke" class="glocke">` vor `#minimize-btn` in `.titlebar-controls`; Leiste als `<div id="tour-leiste" hidden>` nach `#titlebar-space` (wie `jump-back.js` sein Element einhängt). Beide brauchen `-webkit-app-region: no-drag`.
- `stand(list)`: merkt `reachableOf(list, app)`, zeichnet die Glocke, gibt die Liste an `tour.stand`. Kommt eine `id` neu hinzu, bekommt die Glocke für 1500 ms die Klasse `neu`. Kein Ortswechsel.
- Klick auf die Glocke, Tour nicht aktiv: `tour.start(liste, origin)` mit `origin = { space: win.currentSpace, bubble_id: app.isInsideBubble ? String(win.spaceCanvas.bubbleId) : null }`, dann zur Station gehen. Tour aktiv: eine Liste unter der Glocke auf- und zuklappen (`Space: grund` je Zeile, Klick → `tour.springe(id)` und hingehen).
- Zur Station gehen: `vibemind.anliegenGesehen(id)`; mit `stelle.bubble_id` → `follow({ space, bubble_id, node_id }, { quick: true })`; sonst erst `externalSpacePath(space, pfad)` (wenn `pfad`), dann `switchSpace(space, { quelle: 'tour', quick: true })`. Ist die Person schon in diesem Space und es gibt keine `stelle`: kein Wechsel.
- „Beenden", „Zurück" und Esc: `origin = tour.beenden()`; mit `bubble_id` → `follow`, sonst `switchSpace(origin.space, { quelle: 'tour', quick: true })`.
- `vibemind:space-arrived` mit einem anderen Space als dem der laufenden Station und dem des Rückwegs: `tour.abbruch()`, Leiste weg.
- Solange die Tour aktiv ist, `VibeJumpBack.hide()` aufrufen (ein Rückweg, nicht zwei).
- Beim Start einmal `vibemind.anliegenStand()` holen; danach `onPythonMessage` mit `type === 'anliegen_stand'`.

`reachableOf(list, app)`: nur Anliegen, deren `space` in `app.spaces` steht und nicht `hidden` ist.

- [ ] **Step 1: Write the failing tests** in `glocke.test.js` (reine Funktionen, und `install` in einem Ersatz-Fenster wie `jump-back.test.js:15-31`)

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { bellView, barView, reachableOf } = require('./renderer/glocke');

const item = (over = {}) => ({ id: 'q-1', space: 'sales', stelle: null, grund: 'Antwort freigeben', art: 'freigabe', erstellt: '2026-01-01T10:00:00Z', ...over });
const name = (space) => ({ sales: 'Sales', ideas: 'Ideen' }[space] || space);

test('bell: nothing, one, many, very many', () => {
    assert.deepEqual(bellView(0), { text: '', title: 'Nichts wartet auf dich', leer: true });
    assert.deepEqual(bellView(1), { text: '1', title: '1 Anliegen wartet auf dich', leer: false });
    assert.equal(bellView(3).title, '3 Anliegen warten auf dich');
    assert.equal(bellView(250).text, '99+');
});
test('bar: open station, closed station, finished, idle', () => {
    const open = barView({ aktiv: true, station: item(), nummer: 1, gesamt: 3, erledigt: false, fertig: false }, name);
    assert.deepEqual(open, { hidden: false, text: 'Tour 1/3 · Sales: Antwort freigeben', weiter: 'Weiter', spaeter: 'Später', beenden: 'Beenden' });
    const done = barView({ aktiv: true, station: item(), nummer: 1, gesamt: 3, erledigt: true, fertig: false }, name);
    assert.deepEqual([done.text, done.spaeter], ['Tour 1/3 · Sales: Erledigt', null]);
    const end = barView({ aktiv: true, station: null, nummer: 3, gesamt: 3, erledigt: false, fertig: true }, name);
    assert.deepEqual(end, { hidden: false, text: 'Alles erledigt', weiter: null, spaeter: null, beenden: 'Zurück' });
    assert.equal(barView({ aktiv: false }, name).hidden, true);
});
test('only spaces the app has and shows count', () => {
    const app = { spaces: { sales: {}, video: { hidden: true } } };
    assert.deepEqual(reachableOf([item(), item({ id: 'q-2', space: 'video' }), item({ id: 'q-3', space: 'events' })], app).map((i) => i.id), ['q-1']);
});
```

Dazu vier Tests mit `install` im Ersatz-Fenster (Aufrufe von `switchSpace`, `follow`, `externalSpacePath`, `anliegenGesehen` werden aufgezeichnet):

- `a new item lights the bell and moves nowhere`: nach `stand([item()])` Zahl `1`, keine aufgezeichnete Navigation.
- `click starts the tour: path first, then the space, gesehen once`: Anliegen mit `stelle: { pfad: '/freigaben' }`; Aufzeichnung genau `['gesehen q-1', 'pfad sales /freigaben', 'space sales']`.
- `the station is closed while the person is there: bar says Erledigt, no move`: nach dem Start `stand([])`; Leistentext endet auf `Erledigt`, keine weitere Navigation.
- `Beenden goes back to where the person was; a tab by hand ends the tour without a way back`: Start in `ideas`, Beenden → `space ideas`; neuer Start, `vibemind:space-arrived` mit `{ space: 'video' }` → Leiste `hidden`, keine Navigation.

- [ ] **Step 2: Run** `node --test glocke.test.js` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `renderer/glocke.js`** (UMD-Kopf wie `renderer/jump-back.js:11-17`; `install` nur, wenn `root.document` da ist).
- [ ] **Step 4: Run** `node --test glocke.test.js` — Expected: 7 pass.
- [ ] **Step 5: Add scripts and styles.** In `index.html` nach `jump-back.js`: `tour.js`, dann `glocke.js` (beide `defer`). In `titlebar.css`: `.glocke` (blass bei `[data-leer]`, Zahl als kleines Abzeichen, `.neu` als kurzes Aufleuchten, bei `prefers-reduced-motion` ohne Bewegung), `.tour-leiste` (eine Zeile, Text mit `text-overflow: ellipsis`, Knöpfe im Stil von `.jump-back`), `.glocke-liste`. Farben aus den vorhandenen Variablen der Datei.
- [ ] **Step 6: Run the neighbours:** `node --test jump-back.test.js`, `node --test task-navigation.test.js`, `node --test space-bar.test.js` — Expected: alle PASS (nichts Bestehendes geändert).
- [ ] **Step 7: Add `glocke.test.js` to `test:unit`, commit** `feat(glocke): Glocke und Tour-Leiste in der Titelleiste`.

---

### Task 4: Abnahme in der App (ohne Brain)

**Files:**
- Create: `docs/superpowers/plans/glocke-tour-probe.beispiel.json` (drei erfundene Anliegen: eines für `ideas` ohne Stelle, eines für `orders`, eines für einen Space ohne Adresse)

**Interfaces:**
- Consumes: `VIBEMIND_ANLIEGEN_PROBE` (Task 2).

- [ ] **Step 1:** Die Beispieldatei schreiben (Felder wie in der Spec, erfundene Texte).
- [ ] **Step 2:** Mit der Koordination klären, wann die App neu gestartet werden darf; erst mit dem Ja der Person starten, mit `VIBEMIND_ANLIEGEN_PROBE` auf die Datei.
- [ ] **Step 3:** Ansehen und mit Bildschirmfoto belegen: Glocke zeigt die Zahl; Klick führt zur ersten Station; „Weiter", „Später", „Beenden" und Esc tun, was die Spec sagt; ein Reiter von Hand beendet die Tour; ohne die Variable ist die Glocke blass. Im Prüfmodus liegt der Streifen über der Titelleiste: prüfen, dass Glocke und Leiste lesbar bleiben.
- [ ] **Step 4: Commit** `docs(glocke): Probe-Datei fuer die Abnahme`.

## Danach (nicht in diesem Plan)

- Plan für den Teil Brain im Brain-Repo, aus dem Vertrag der Spec.
- Erster Space meldet (Sales).
- Stimme begleitet die Tour.
