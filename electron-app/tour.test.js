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
