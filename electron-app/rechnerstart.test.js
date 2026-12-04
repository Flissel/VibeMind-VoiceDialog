const test = require('node:test');
const assert = require('node:assert/strict');

const { TOLERANZ, kennung, gleich } = require('./rechnerstart');

test('the same start is read again an hour later', () => {
    const first = kennung(() => 5000, () => 1_000_000_000);
    const later = kennung(() => 5000 + 3600, () => 1_000_000_000 + 3_600_000);
    assert.equal(first, 995_000);
    assert.ok(gleich(first, later));
});

test('a restart gives another start', () => {
    const before = kennung(() => 90_000, () => 1_000_000_000);
    const after = kennung(() => 40, () => 1_000_000_000 + 600_000);
    assert.ok(!gleich(before, after));
});

test('small differences count as the same start, larger ones do not', () => {
    assert.equal(TOLERANZ, 120);
    assert.ok(gleich(1000, 1119));
    assert.ok(gleich(1119, 1000));
    assert.ok(gleich(1000, 1120));
    assert.ok(!gleich(1000, 1121));
});

test('a missing or broken value never counts as the same start', () => {
    assert.ok(!gleich(undefined, 5));
    assert.ok(!gleich(5, null));
    assert.ok(!gleich(NaN, NaN));
    assert.ok(!gleich('5', 5));
    assert.ok(!gleich(Infinity, Infinity));
});

test('the real machine gives a start in the past', () => {
    const start = kennung();
    assert.ok(Number.isInteger(start));
    assert.ok(start <= Date.now() / 1000);
});
