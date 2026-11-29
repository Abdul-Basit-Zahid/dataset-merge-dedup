// Turns field values into the text that is compared, so that "Ann@Mail.com " and "ann@mail.com" match.

const TRACKING = /^(utm_.+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_ga|yclid|twclid)$/i;
const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
export { isEmpty };

/** Reads "a.b.c" from a row. Lists along the way are looked into. */
export function valuesAt(row, path) {
    // A column whose name really contains a dot (as in CSV-style data) wins over reading it as a path.
    if (row && Object.hasOwn(row, path)) return [row[path]];
    let values = [row];
    for (const part of path.split('.')) {
        values = values.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v === 'object' && Object.hasOwn(v, part)).map((v) => v[part]);
    }
    return values;
}

/** The same JSON for the same content, whatever order the fields are in. */
export function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
    return JSON.stringify(value) ?? 'null';
}

/** Web addresses: same page written differently. The path keeps its capitals, because servers tell them apart. */
export function normalizeUrl(text) {
    let url;
    try {
        url = new URL(text);
    } catch {
        return text;
    }
    const params = [...url.searchParams].filter(([k]) => !TRACKING.test(k)).sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const query = params.length ? `?${new URLSearchParams(params)}` : '';
    // "#/..." and "#!..." are pages of their own in some apps; any other "#" part is a spot on the page.
    const hash = /^#[!/]/.test(url.hash) ? url.hash : '';
    return `${url.host.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${query}${hash}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_FIELD = /phone|mobile|whatsapp|(^|[._])tel($|[._])/i;

export function normalizeValue(value, field, options) {
    if (isEmpty(value)) return '';
    if (typeof value === 'object') return stable(value);
    let text = String(value);
    if (!options.normalize) return text;
    text = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (/^https?:\/\//i.test(text)) return normalizeUrl(text);
    if (EMAIL.test(text)) return text.toLowerCase();
    if (PHONE_FIELD.test(field)) {
        const digits = text.replace(/\D/g, '');
        // Too few digits to be a number, for example "ext" or "n/a": compare it as ordinary text.
        if (digits.length >= 6) return digits;
    }
    return options.ignoreCase ? text.toLowerCase() : text;
}

/** @returns {string} what this row has in one field; "" when it has nothing there. */
export function fieldKey(row, field, options) {
    const parts = valuesAt(row, field).flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => normalizeValue(v, field, options)).filter(Boolean);
    return parts.length > 1 ? JSON.stringify(parts.sort()) : parts[0] || '';
}

/** How much a row has filled in, to choose the most complete duplicate. */
export function completeness(value) {
    if (isEmpty(value)) return 0;
    if (typeof value !== 'object') return 1;
    return Object.values(value).reduce((sum, v) => sum + completeness(v), 0);
}
