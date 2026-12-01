// Runs the whole Actor with local storage and pretend pay-per-event charging.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));
const newStorage = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dmd-'));

function runActor(storage, input, env = {}) {
    const inputDir = path.join(storage, 'key_value_stores', 'default');
    fs.mkdirSync(inputDir, { recursive: true });
    fs.writeFileSync(path.join(inputDir, 'INPUT.json'), JSON.stringify(input));
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [MAIN], {
            env: { ...process.env, CRAWLEE_STORAGE_DIR: storage, CRAWLEE_PURGE_ON_START: '0', ACTOR_TEST_PAY_PER_EVENT: 'true', ACTOR_USE_CHARGING_LOG_DATASET: 'true', ...env },
        });
        let log = '';
        child.stdout.on('data', (d) => { log += d; });
        child.stderr.on('data', (d) => { log += d; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, log }));
    });
}

function readItems(storage, name) {
    const dir = path.join(storage, 'datasets', name);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

const charged = (storage) => readItems(storage, 'charging_log').filter((e) => e.eventName === 'unique-row').reduce((sum, e) => sum + e.chargedCount, 0);

function writeDataset(storage, name, items) {
    const dir = path.join(storage, 'datasets', name);
    fs.mkdirSync(dir, { recursive: true });
    items.forEach((item, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(9, '0')}.json`), JSON.stringify(item)));
}

const people = (from, to) => Array.from({ length: to - from }, (_, i) => ({ email: `p${from + i}@x.com`, n: from + i, note: null }));
const done = (storage) => fs.rmSync(storage, { recursive: true, force: true });

test('two datasets are merged across pages; only unique rows are charged', async () => {
    const storage = newStorage();
    writeDataset(storage, 'first', people(0, 1500));
    writeDataset(storage, 'second', people(1000, 2300));
    const run = await runActor(storage, { datasetIds: ['first', 'second'], fields: ['email'], addSource: true, addDuplicateCount: true });
    assert.equal(run.code, 0, run.log);
    const rows = readItems(storage, 'default');
    assert.equal(rows.length, 2300);
    assert.equal(charged(storage), 2300);
    assert.deepEqual(rows.map((r) => r.n), Array.from({ length: 2300 }, (_, i) => i), 'order is kept');
    assert.deepEqual([rows[1200]._source, rows[1200]._duplicateCount, rows[2000]._source], ['first', 2, 'second']);
    assert.equal(rows[0].note, null, 'values are passed through unchanged');
    done(storage);
});

test('the spending limit stops the output, and resurrecting finishes it without charging twice', async () => {
    const storage = newStorage();
    writeDataset(storage, 'src', [...people(0, 1200), ...people(0, 100)]);
    const input = { datasetIds: ['src'], fields: ['email'] };
    // Local pretend pricing is 1 dollar per row.
    const first = await runActor(storage, input, { ACTOR_MAX_TOTAL_CHARGE_USD: '700' });
    assert.equal(first.code, 0, first.log);
    assert.match(first.log, /Stopped at your maximum cost: 700 of 1200/);
    assert.equal(readItems(storage, 'default').length, 700);
    assert.equal(charged(storage), 700);

    // The source grows before the run is resurrected: the new rows must not be picked up.
    writeDataset(storage, 'src', [...people(0, 1200), ...people(0, 100), ...people(5000, 5050)]);
    const second = await runActor(storage, input, { ACTOR_MAX_TOTAL_CHARGE_USD: '5000' });
    assert.equal(second.code, 0, second.log);
    assert.match(second.log, /Resuming: 700 row\(s\)/);
    const rows = readItems(storage, 'default');
    assert.deepEqual(rows.map((r) => r.n), Array.from({ length: 1200 }, (_, i) => i), 'no row is missing or repeated');
    assert.equal(charged(storage), 1200);

    const third = await runActor(storage, input);
    assert.equal(third.code, 0, third.log);
    assert.equal(readItems(storage, 'default').length, 1200);
    assert.equal(charged(storage), 1200);
    done(storage);
});

test('a limit that ends exactly on a batch boundary never charges one row extra', async () => {
    const storage = newStorage();
    writeDataset(storage, 'src', people(0, 600));
    // Rows are written in batches of 500, so 500 dollars runs out exactly after the first batch.
    const run = await runActor(storage, { datasetIds: ['src'], fields: ['email'] }, { ACTOR_MAX_TOTAL_CHARGE_USD: '500' });
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /Stopped at your maximum cost: 500 of 600/);
    assert.equal(readItems(storage, 'default').length, 500);
    assert.equal(charged(storage), 500);
    done(storage);
});

test('the untouched example input works', async () => {
    const storage = newStorage();
    const properties = JSON.parse(fs.readFileSync(new URL('../.actor/input_schema.json', import.meta.url))).properties;
    const input = Object.fromEntries(Object.entries(properties).filter(([, p]) => 'prefill' in p || 'default' in p).map(([k, p]) => [k, p.prefill ?? p.default]));
    const run = await runActor(storage, input);
    assert.equal(run.code, 0, run.log);
    assert.equal(readItems(storage, 'default').length, 2);
    assert.equal(charged(storage), 2);
    done(storage);
});

test('mistakes fail before anything is charged', async () => {
    for (const [input, pattern] of [
        [{}, /Nothing to merge/],
        [{ rows: [{ a: 1 }], fields: ['Email'] }, /No row has a value in: Email/],
        [{ rows: [{ a: 1 }], matchMode: 'any' }, /needs at least one field/],
        [{ rows: ['text'] }, /list of objects/],
    ]) {
        const storage = newStorage();
        const run = await runActor(storage, input);
        assert.notEqual(run.code, 0, run.log);
        assert.match(run.log, pattern);
        assert.equal(charged(storage), 0);
        assert.equal(readItems(storage, 'default').length, 0);
        done(storage);
    }
});
