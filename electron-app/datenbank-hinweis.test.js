const test = require('node:test');
const assert = require('node:assert/strict');

const { HINWEIS_ID, TEXT, hinweisText, syncErlaubt, zeige } = require('./renderer/datenbank-hinweis');

function fakeDoc() {
    const byId = new Map();
    const body = {
        children: [],
        appendChild(el) { this.children.push(el); byId.set(el.id, el); },
    };
    return {
        body,
        getElementById: (id) => byId.get(id) || null,
        createElement: () => {
            const el = {
                id: '', style: {}, attrs: {}, textContent: '',
                setAttribute(k, v) { this.attrs[k] = v; },
                remove() { byId.delete(this.id); body.children = body.children.filter((c) => c !== this); },
            };
            return el;
        },
    };
}

test('Text nur fuer "weg": database_status reachable false oder bubbles_sync mit database_unreachable', () => {
    assert.equal(hinweisText({ type: 'database_status', reachable: false }), TEXT.weg);
    assert.equal(hinweisText({ type: 'database_status', reachable: true }), null);
    assert.equal(hinweisText({ type: 'bubbles_sync', bubbles: [], database_unreachable: true }), TEXT.weg);
    assert.equal(hinweisText({ type: 'bubbles_sync', bubbles: [] }), null);
    assert.equal(hinweisText(null), null);
    assert.match(TEXT.weg, /Datenbank nicht erreichbar/);
});

test('syncErlaubt: eine fehlende Liste leert die Szene nicht, eine echte leere Liste schon', () => {
    assert.equal(syncErlaubt({ type: 'bubbles_sync', bubbles: [], database_unreachable: true }), false);
    assert.equal(syncErlaubt({ type: 'bubbles_sync', bubbles: [] }), true);
});

test('zeige: ein Hinweis (einmal, als Text, role status), weg, sobald die Datenbank wieder antwortet', () => {
    const doc = fakeDoc();
    zeige(doc, { type: 'database_status', reachable: false });
    zeige(doc, { type: 'bubbles_sync', database_unreachable: true });
    assert.equal(doc.body.children.length, 1);
    const el = doc.getElementById(HINWEIS_ID);
    assert.equal(el.textContent, TEXT.weg);
    assert.equal(el.attrs.role, 'status');
    zeige(doc, { type: 'bubbles_sync', bubbles: [] });      // anderer Sync allein entfernt ihn nicht
    assert.ok(doc.getElementById(HINWEIS_ID));
    zeige(doc, { type: 'database_status', reachable: true });
    assert.equal(doc.getElementById(HINWEIS_ID), null);
    assert.equal(doc.body.children.length, 0);
});

test('zeige ohne Dokument tut nichts', () => {
    assert.doesNotThrow(() => zeige(null, { type: 'database_status', reachable: false }));
});
