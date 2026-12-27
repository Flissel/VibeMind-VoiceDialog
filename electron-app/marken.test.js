const test = require('node:test');
const assert = require('node:assert/strict');

const { MARKENFAEHIG, SALES_SCHALTER, KURZNAME, markenfaehig, markenfaehigeListe, kurznameVorschlag } = require('./marken');

test('kurznameVorschlag: klein, Umlaute ausgeschrieben, nur a-z0-9, vorne keine Ziffer', () => {
    assert.equal(kurznameVorschlag('Marke Über 2'), 'markeueber2');
    assert.equal(kurznameVorschlag('123'), '');
    assert.equal(kurznameVorschlag('Ä'), 'ae');
    assert.equal(kurznameVorschlag('Straße & Söhne'), 'strassesoehne');
    assert.equal(kurznameVorschlag('42 Marke-B_neu'), 'markebneu');
    assert.equal(kurznameVorschlag('a'), '', 'one letter is too short');
    assert.equal(kurznameVorschlag(''), '');
    assert.equal(kurznameVorschlag(null), '');
    assert.equal(kurznameVorschlag(undefined), '');
});

test('kurznameVorschlag: 40 Buchstaben werden auf 31 gekuerzt', () => {
    const vorschlag = kurznameVorschlag('b'.repeat(40));
    assert.equal(vorschlag.length, 31);
    assert.match(vorschlag, KURZNAME);
});

test('kurznameVorschlag: jedes Ergebnis erfuellt KURZNAME oder ist leer', () => {
    const namen = ['Marke Über 2', '123', 'Ä', 'ß', '9ä', '../x', 'MarkeB', 'marke-b', '  ', '€€€', 'Öl & Gas 2026', '1a', 'x'.repeat(31), 'x'.repeat(32),
        'Ünïcödé', '0123456789abcdefghijklmnopqrstuvwxyz', 'Ab', 'İstanbul', 'tab\tneu\nzeile'];
    for (const name of namen) {
        const vorschlag = kurznameVorschlag(name);
        assert.ok(vorschlag === '' || KURZNAME.test(vorschlag), `${JSON.stringify(name)} -> ${JSON.stringify(vorschlag)}`);
    }
});

test('KURZNAME: weder Bindestrich noch Unterstrich, 2 bis 31 Zeichen, vorne ein Buchstabe', () => {
    for (const gut of ['markeb', 'vibemind', 'ab', 'a'.repeat(31), 'm2']) assert.match(gut, KURZNAME, gut);
    for (const schlecht of ['', 'a', 'a'.repeat(32), 'marke-b', 'marke_b', 'MarkeB', '2marke', '../x', 'marke b']) {
        assert.doesNotMatch(schlecht, KURZNAME, schlecht);
    }
});

test('MARKENFAEHIG: genau Abrechnung, Portfolio, die Coding-Seite und Marketing, fest; eine andere Liste nur als Parameter', () => {
    assert.deepEqual([...MARKENFAEHIG], ['abrechnung', 'portfolio', 'projects', 'marketing']);
    assert.equal(Object.isFrozen(MARKENFAEHIG), true);
    for (const id of ['abrechnung', 'portfolio', 'projects', 'marketing']) assert.equal(markenfaehig(id), true, id);
    assert.equal(markenfaehig('marketing'), true, 'Marketing follows the brand (Welle 1b)');
    assert.equal(markenfaehig('sales'), false);
    assert.equal(markenfaehig('desktop'), false, 'the Desktop space never');
    assert.equal(markenfaehig('verwaltung'), false, 'Verwaltung follows the brand by its address, not by the header');
    assert.equal(markenfaehig('custom-leseliste'), false, 'a custom space follows the brand by its org, not by the header');
    assert.equal(markenfaehig('marketing', ['marketing']), true);
    assert.equal(markenfaehig('ideas', ['marketing']), false);
    assert.equal(markenfaehig(undefined, ['marketing']), false);
    assert.equal(markenfaehig('marketing', null), false, 'no list: nothing is brand-aware');
    assert.equal(markenfaehig('marketing', ['abrechnung']), false, 'a list of its own without Marketing');
});

test('markenfaehigeListe: Sales nur beim Wert an von SALES_ANMELDUNG, sonst genau MARKENFAEHIG', () => {
    const fest = ['abrechnung', 'portfolio', 'projects', 'marketing'];
    assert.deepEqual([...markenfaehigeListe({})], fest);
    for (const wert of ['ja', '1', 'true', 'aus', 'angemeldet', '', '   ', undefined]) {
        assert.deepEqual([...markenfaehigeListe({ SALES_ANMELDUNG: wert })], fest, JSON.stringify(wert));
    }
    for (const wert of ['an', ' an ', 'AN', 'An\r']) {
        assert.deepEqual([...markenfaehigeListe({ SALES_ANMELDUNG: wert })], [...fest, 'sales'], JSON.stringify(wert));
    }
    assert.deepEqual([...MARKENFAEHIG], fest, 'the fixed list stays as it is');
    assert.equal(SALES_SCHALTER, 'SALES_ANMELDUNG');
    assert.equal(require('./external-spaces').EXTERNAL_SPACES.find((s) => s.id === 'sales').anmeldungEnv, SALES_SCHALTER, 'one name for both');
});
