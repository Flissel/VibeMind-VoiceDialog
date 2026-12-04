const test = require('node:test');
const assert = require('node:assert/strict');

const { lesen, adresseVon } = require('./zugang-einstellungen');

test('without the switch the sign-in is off', () => {
    assert.deepEqual(lesen({}), { modus: 'aus', adresse: null, fehler: '' });
    for (const value of ['aus', '', 'vielleicht', 'off', '0']) {
        assert.equal(lesen({ VIBEMIND_ANMELDUNG: value, VIBEMIND_ZUGANG_URL: 'https://zugang.example.invalid' }).modus, 'aus', value);
    }
});

test('the switch takes the usual words for "on"', () => {
    for (const value of ['an', 'ein', 'on', 'true', '1', 'JA', ' an ']) {
        const got = lesen({ VIBEMIND_ANMELDUNG: value, VIBEMIND_ZUGANG_URL: 'https://zugang.example.invalid' });
        assert.equal(got.modus, 'an', value);
        assert.equal(got.fehler, '');
    }
});

test('switched on without a usable address the app has no target and stays closed', () => {
    const bad = [undefined, '', '   ', 'kein url', 'http://192.0.2.1:8173', 'ftp://zugang.example.invalid',
        'https://a:b@zugang.example.invalid', 'http://zugang.example.invalid', 'file:///c:/x'];
    for (const value of bad) {
        const got = lesen({ VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: value });
        assert.deepEqual(got, { modus: 'an', adresse: null, fehler: 'kein-ziel' }, String(value));
    }
});

test('https anywhere and http on this machine are taken; path, query and fragment are dropped', () => {
    assert.equal(lesen({ VIBEMIND_ANMELDUNG: 'an', VIBEMIND_ZUGANG_URL: ' https://zugang.example.invalid/x?y=1#z ' }).adresse.href,
        'https://zugang.example.invalid/');
    assert.equal(adresseVon('http://127.0.0.1:8173/v1').origin, 'http://127.0.0.1:8173');
    assert.equal(adresseVon('http://localhost:8173').origin, 'http://localhost:8173');
    assert.equal(adresseVon('http://[::1]:8173').origin, 'http://[::1]:8173');
});
