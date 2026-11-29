import test from 'node:test';
import assert from 'node:assert/strict';

import { Deduper, fill } from '../src/dedup.js';
import { fieldKey, normalizeUrl, valuesAt } from '../src/keys.js';

function dedupe(rows, options) {
    const d = new Deduper(options);
    for (const row of rows) d.add(row);
    const summary = d.finish();
    const out = rows.map((row, i) => d.take(row, i)).filter(Boolean);
    return { summary, rows: out.map((r) => r.row), copies: out.map((r) => r.copies), missing: d.missingFields() };
}

const same = (a, b) => assert.equal(normalizeUrl(a), normalizeUrl(b), `${a} = ${b}`);
const different = (a, b) => assert.notEqual(normalizeUrl(a), normalizeUrl(b), `${a} != ${b}`);

test('the same web page written differently matches; different pages do not', () => {
    same('https://www.Example.com/Item/', 'http://example.com/Item');
    same('https://a.test/p?b=2&a=1&utm_source=x&fbclid=y', 'https://a.test/p?a=1&b=2');
    same('https://a.test/p#reviews', 'https://a.test/p');
    different('https://a.test/Item', 'https://a.test/item');
    different('https://a.test/p?id=1', 'https://a.test/p?id=2');
    different('https://a.test/#/users/1', 'https://a.test/#/users/2');
    different('https://a.test:8080/', 'https://a.test/');
    different('https://a.test/p?ref=1', 'https://a.test/p?ref=2');
});

test('emails, phones and text are compared sensibly', () => {
    const o = { normalize: true, ignoreCase: true };
    assert.equal(fieldKey({ e: ' Ann@Mail.COM ' }, 'e', o), 'ann@mail.com');
    assert.equal(fieldKey({ phone: '+1 (555) 010-2000' }, 'phone', o), fieldKey({ phone: '15550102000' }, 'phone', o));
    assert.equal(fieldKey({ telephone: 'n/a' }, 'telephone', o), 'n/a');
    assert.equal(fieldKey({ hotel: 'Room 123456' }, 'hotel', o), 'room 123456', '"hotel" is not a phone field');
    assert.equal(fieldKey({ sku: 'AB-1' }, 'sku', { normalize: false, ignoreCase: true }), 'AB-1');
    assert.equal(fieldKey({ n: 'Ab' }, 'n', { normalize: true, ignoreCase: false }), 'Ab');
    assert.equal(fieldKey({ n: 0 }, 'n', o), '0');
    assert.equal(fieldKey({ n: false }, 'n', o), 'false');
    assert.equal(fieldKey({ n: '  ' }, 'n', o), '');
});

test('nested fields, lists and column names that contain dots', () => {
    assert.deepEqual(valuesAt({ a: [{ b: 1 }, { b: 2 }] }, 'a.b'), [1, 2]);
    assert.deepEqual(valuesAt({ 'a.b': 'flat', a: { b: 'nested' } }, 'a.b'), ['flat']);
    const { summary } = dedupe([{ tags: ['x', 'y'] }, { tags: ['y', 'x'] }], { fields: ['tags'] });
    assert.equal(summary.unique, 1);
});

test('whole-row comparison ignores field order only', () => {
    const { summary } = dedupe([{ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }, { a: '1', b: { c: 2, d: 3 } }], {});
    assert.deepEqual([summary.unique, summary.duplicates], [2, 1]);
});

test('all fields must match, and rows with nothing to compare are all kept', () => {
    const rows = [{ n: 'a', c: 'x' }, { n: 'A', c: 'x' }, { n: 'a', c: 'y' }, { other: 1 }, { other: 1 }, { n: '', c: null }];
    const { summary, rows: out } = dedupe(rows, { fields: ['n', 'c'] });
    assert.deepEqual([summary.unique, summary.unkeyed], [5, 3]);
    assert.equal(out.length, 5);
});

test('"any" joins rows through a chain, without mixing up different fields', () => {
    const rows = [{ email: 'a@x.com', phone: '' }, { email: 'a@x.com', phone: '5550001111' }, { email: 'b@x.com', phone: '(555) 000-1111' }, { email: 'c@x.com' }, {}, { phone: 'a@x.com' }];
    const { summary, copies } = dedupe(rows, { fields: ['email', 'phone'], match: 'any' });
    assert.equal(summary.unique, 4);
    assert.deepEqual(copies, [3, 1, 1, 1], 'the phone "a@x.com" does not match the email "a@x.com"');
});

test('two groups that turn out to be one are merged', () => {
    const rows = [{ a: '1' }, { b: '2' }, { a: '1', b: '2' }];
    assert.equal(dedupe(rows, { fields: ['a', 'b'], match: 'any' }).summary.unique, 1);
});

test('keep first, last or most complete', () => {
    const rows = [{ id: 1, v: 'first' }, { id: 1, v: 'full', x: 'y', z: 'w' }, { id: 2, v: 'solo' }, { id: 1, v: 'last' }];
    const kept = (keep) => dedupe(rows, { fields: ['id'], keep }).rows.map((r) => r.v);
    assert.deepEqual(kept('first'), ['first', 'solo']);
    assert.deepEqual(kept('last'), ['solo', 'last']);
    assert.deepEqual(kept('most-complete'), ['full', 'solo']);
});

test('filling gaps never replaces a value the kept row has', () => {
    const rows = [{ id: 1, name: 'Kept', email: '', score: 0, info: { city: 'A' } }, { id: 1, name: 'Other', email: 'a@x.com', score: 9, info: { city: 'B', zip: '1' }, extra: true }];
    const { rows: out } = dedupe(rows, { fields: ['id'], fillEmpty: true });
    assert.deepEqual(out, [{ id: 1, name: 'Kept', email: 'a@x.com', score: 0, info: { city: 'A', zip: '1' }, extra: true }]);
    assert.deepEqual(rows[0].info, { city: 'A' }, 'the original row is not changed');
});

test('a field called __proto__ stays an ordinary field', () => {
    const target = {};
    fill(target, JSON.parse('{"__proto__": {"polluted": true}}'));
    assert.equal({}.polluted, undefined);
    assert.equal(Object.getPrototypeOf(target), Object.prototype);
});

test('a mistyped field is reported', () => {
    assert.deepEqual(dedupe([{ email: 'a@x.com' }], { fields: ['email', 'Email'] }).missing, ['Email']);
});

test('200,000 rows are handled quickly', () => {
    const rows = Array.from({ length: 200_000 }, (_, i) => ({ url: `https://a.test/${i % 150_000}`, n: i }));
    const started = Date.now();
    const { summary } = dedupe(rows, { fields: ['url'] });
    assert.deepEqual([summary.unique, summary.duplicates], [150_000, 50_000]);
    assert.ok(Date.now() - started < 20_000);
});
