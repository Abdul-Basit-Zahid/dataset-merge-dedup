// Duplicate finding in two passes, so only keys and numbers are kept in memory, not the rows.
//
// Pass 1 (add): give every row a group. Pass 2 (take): hand back one row per group.

import { createHash } from 'node:crypto';
import { completeness, fieldKey, isEmpty, stable } from './keys.js';

const digest = (text) => createHash('sha1').update(text).digest('base64');

export class Deduper {
    /**
     * @param {object} o
     * @param {string[]} o.fields  empty means the whole row
     * @param {'all'|'any'} o.match  "all": every field must be the same. "any": one same field is enough.
     * @param {'first'|'last'|'most-complete'} o.keep
     */
    constructor({ fields = [], match = 'all', keep = 'first', fillEmpty = false, normalize = true, ignoreCase = true } = {}) {
        this.options = { fields, match, keep, fillEmpty, normalize, ignoreCase };
        this.parent = [];
        this.seen = new Map();
        this.found = new Set();
        this.scores = [];
        this.unkeyed = 0;
        this.groups = null;
    }

    keysOf(row) {
        const { fields, match } = this.options;
        if (!fields.length) return [digest(stable(row))];
        const values = fields.map((field) => {
            const value = fieldKey(row, field, this.options);
            if (value) this.found.add(field);
            return value;
        });
        if (match === 'any') return values.map((v, i) => (v ? digest(JSON.stringify([i, v])) : null)).filter(Boolean);
        return values.some(Boolean) ? [digest(JSON.stringify(values))] : [];
    }

    root(i) {
        while (this.parent[i] !== i) {
            this.parent[i] = this.parent[this.parent[i]];
            i = this.parent[i];
        }
        return i;
    }

    add(row) {
        const i = this.parent.length;
        this.parent.push(i);
        if (this.options.keep === 'most-complete') this.scores.push(completeness(row));
        const keys = this.keysOf(row);
        // A row with nothing in the compared fields is nobody's duplicate.
        if (!keys.length) this.unkeyed++;
        for (const key of keys) {
            const other = this.seen.get(key);
            if (other === undefined) this.seen.set(key, i);
            else {
                const a = this.root(other);
                const b = this.root(i);
                if (a !== b) this.parent[Math.max(a, b)] = Math.min(a, b);
            }
        }
    }

    /** Ends pass 1. */
    finish() {
        const groups = new Map();
        for (let i = 0; i < this.parent.length; i++) {
            const r = this.root(i);
            const g = groups.get(r);
            if (!g) groups.set(r, { size: 1, winner: i, last: i });
            else {
                g.size++;
                g.last = i;
                if (this.options.keep === 'last' || (this.options.keep === 'most-complete' && this.scores[i] > this.scores[g.winner])) g.winner = i;
            }
        }
        this.groups = groups;
        this.pending = new Map();
        this.seen = null;
        return { rows: this.parent.length, unique: groups.size, duplicates: this.parent.length - groups.size, unkeyed: this.unkeyed };
    }

    /**
     * Pass 2, called with the same rows in the same order.
     * @returns {{row: object, copies: number} | null} the row to write now, if any.
     */
    take(row, i) {
        const r = this.root(i);
        const group = this.groups.get(r);
        if (!this.options.fillEmpty || group.size === 1) return i === group.winner ? { row, copies: group.size } : null;
        // Filling needs the whole group, so the result is written when its last row has been read.
        const held = this.pending.get(r) || { winner: null, others: {} };
        this.pending.set(r, held);
        if (i === group.winner) held.winner = row;
        else fill(held.others, row);
        if (i !== group.last) return null;
        this.pending.delete(r);
        const result = { ...held.winner };
        fill(result, held.others);
        return { row: result, copies: group.size };
    }

    /** Compared fields that no row has any value in: nearly always a typing mistake. */
    missingFields() {
        return this.options.fields.filter((f) => !this.found.has(f));
    }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Copies into `target` whatever it is missing. Values it already has are never replaced. */
export function fill(target, source) {
    for (const [key, value] of Object.entries(source)) {
        if (isEmpty(value)) {
            if (!Object.hasOwn(target, key)) define(target, key, value);
        } else if (!Object.hasOwn(target, key) || isEmpty(target[key])) define(target, key, value);
        else if (isPlainObject(target[key]) && isPlainObject(value)) {
            const merged = { ...target[key] };
            fill(merged, value);
            define(target, key, merged);
        }
    }
}

// Scraped data can have a field called "__proto__"; this stores it as an ordinary field.
const define = (target, key, value) => Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
