import { Actor, log } from 'apify';

import { Deduper } from './dedup.js';

const EVENT = 'unique-row';
const PAGE = 1000;
const BATCH = 500;
const MAX_ROWS = 1_000_000;

await Actor.init();

try {
    const input = (await Actor.getInput()) || {};
    const fields = [...new Set((input.fields || []).map((f) => String(f).trim()).filter(Boolean))];
    const match = input.matchMode || 'all';
    const keep = input.keep || 'first';
    if (!['all', 'any'].includes(match)) throw new Error('"matchMode" must be "all" or "any".');
    if (!['first', 'last', 'most-complete'].includes(keep)) throw new Error('"keep" must be "first", "last" or "most-complete".');
    if (match === 'any' && !fields.length) throw new Error('"Any field" matching needs at least one field in "Compare these fields".');

    // ---- Sources ---------------------------------------------------------------
    const ids = [...(input.datasetIds || [])];
    const triggered = input.datasetId || input.payload?.resource?.defaultDatasetId;
    if (triggered && !ids.includes(triggered)) ids.push(triggered);
    const inline = input.rows || [];
    if (!Array.isArray(inline) || inline.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw new Error('"Rows" must be a list of objects, such as [{"email": "a@b.com"}].');
    if (!ids.length && !inline.length) throw new Error('Nothing to merge. Choose datasets, or put rows in "Rows".');

    const sources = [];
    for (const id of ids) {
        const dataset = await Actor.openDataset(id);
        sources.push({ name: id, dataset });
    }

    // A restarted run must read exactly the same rows, even if a dataset has grown since.
    let plan = await Actor.getValue('PLAN');
    const read = async (visit) => {
        let index = 0;
        for (let s = 0; s < sources.length; s++) {
            const limit = plan?.counts[s] ?? Infinity;
            let offset = 0;
            while (offset < limit) {
                const { items } = await sources[s].dataset.getData({ offset, limit: Math.min(PAGE, limit - offset) });
                if (!items.length) break;
                for (const item of items) {
                    await visit(item, index++, sources[s].name, s);
                    if (index > MAX_ROWS) throw new Error(`More than ${MAX_ROWS} rows. Split the job into smaller runs.`);
                }
                offset += items.length;
            }
        }
        for (const row of inline) await visit(row, index++, 'rows', sources.length);
    };

    // ---- Pass 1: find the groups ------------------------------------------------
    const deduper = new Deduper({ fields, match, keep, fillEmpty: input.fillEmptyFields ?? false, normalize: input.normalizeValues ?? true, ignoreCase: input.ignoreCase ?? true });
    const counts = new Array(sources.length + 1).fill(0);
    await read((row, index, name, s) => {
        counts[s]++;
        deduper.add(row);
    });
    const summary = deduper.finish();
    if (!summary.rows) throw new Error('The chosen datasets have no rows.');
    // Checked before anything is written or charged: a mistyped field would leave every duplicate in.
    const missing = deduper.missingFields();
    if (missing.length) throw new Error(`No row has a value in: ${missing.join(', ')}. Check the spelling of "Compare these fields" (names are case-sensitive).`);
    if (!plan) {
        plan = { counts: counts.slice(0, sources.length), written: 0 };
        await Actor.setValue('PLAN', plan);
    }
    log.info(`Read ${summary.rows} row(s): ${summary.unique} unique, ${summary.duplicates} duplicate(s).`);
    if (summary.unkeyed) log.warning(`${summary.unkeyed} row(s) had nothing in the compared field(s). Each of them is kept.`);

    // ---- Pass 2: write the unique rows -------------------------------------------
    const ppe = Actor.getChargingManager().getPricingInfo().isPayPerEvent;
    // Output order never changes, so a restarted run just skips what it already wrote. The dataset's
    // own count can lag behind for a few seconds, and so can the saved number: the larger one is right.
    const own = await Actor.openDataset();
    const alreadyWritten = Math.max(plan.written, (await own.getData({ limit: 1 })).total || 0);
    if (alreadyWritten) log.info(`Resuming: ${alreadyWritten} row(s) were already written and are skipped.`);

    let produced = 0;
    let written = alreadyWritten;
    let limitReached = false;
    let batch = [];
    const flush = async () => {
        if (!batch.length || limitReached) return;
        // Checked first: when nothing is left, a paid push charges one row over the limit.
        if (ppe && Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(EVENT) < 1) {
            limitReached = true;
            batch = [];
            return;
        }
        if (ppe) {
            // Saves only as many rows as the spending limit allows, and charges for those.
            const result = await Actor.pushData(batch, EVENT);
            written += result.chargedCount;
            limitReached = result.eventChargeLimitReached && result.chargedCount < batch.length;
        } else {
            await Actor.pushData(batch);
            written += batch.length;
        }
        batch = [];
        plan.written = written;
        await Actor.setValue('PLAN', plan);
        await Actor.setStatusMessage(`${written} of ${summary.unique} unique rows written`);
    };
    await read(async (row, index, name) => {
        if (limitReached) return;
        const result = deduper.take(row, index);
        if (!result || produced++ < alreadyWritten) return;
        const out = { ...result.row };
        if (input.addDuplicateCount) out._duplicateCount = result.copies;
        if (input.addSource) out._source = name;
        batch.push(out);
        if (batch.length >= BATCH) await flush();
    });
    await flush();

    const report = {
        rowsRead: summary.rows,
        uniqueRows: summary.unique,
        duplicatesRemoved: summary.duplicates,
        rowsWithoutComparedValues: summary.unkeyed,
        rowsWritten: written,
        notWrittenBecauseOfCostLimit: limitReached ? summary.unique - written : 0,
        comparedFields: fields.length ? fields : 'whole row',
    };
    await Actor.setValue('OUTPUT', report);
    const msg = limitReached
        ? `Stopped at your maximum cost: ${written} of ${summary.unique} unique rows written.`
        : `Done: ${written} unique row(s) from ${summary.rows}; ${summary.duplicates} duplicate(s) removed.`;
    log.info(msg);
    await Actor.exit(msg);
} catch (caught) {
    const message = /insufficient permissions for the dataset/i.test(caught?.message || '')
        ? 'This run isn\'t allowed to read one of the datasets. Choose it in "Datasets". When this Actor runs as an integration, open the JSON tab of the integration and add "datasetId": "{{resource.defaultDatasetId}}".'
        : caught.message;
    log.error(message);
    await Actor.fail(message);
}
