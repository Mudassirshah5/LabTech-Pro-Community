'use strict';

const { createHash } = require('node:crypto');

const pageQuery = {
    page_size: { type: 'string', pattern: /^(?:[1-9]\d?|100)$/ },
    cursor: { type: 'string', pattern: /^[A-Za-z0-9_-]{1,800}$/ },
};

// Normalize the supported SQLite UTC and ISO-with-offset formats without
// rewriting the recorded timestamp. The matching index uses the same SQL.
function timestampKey(column) {
    return `COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', ${column}), '')`;
}

function recordPage(scope, query) {
    const { page_size, cursor, ...filters } = query;
    if (!page_size && !cursor) return null;
    const key = createHash('sha256').update(JSON.stringify([scope, filters])).digest('base64url');
    const size = Number(page_size || 25);
    let after = null;
    if (cursor) {
        try {
            const parts = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
            if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== key ||
                typeof parts[1] !== 'string' || parts[1].length > 160 ||
                !Number.isSafeInteger(parts[2]) || parts[2] < 1) throw new Error();
            after = parts.slice(1);
        } catch {
            throw Object.assign(new Error('Invalid page cursor. Restart the search.'), { status: 400 });
        }
    }
    return { size, after, next: (value, id) => Buffer.from(JSON.stringify([key, value, id])).toString('base64url') };
}

function pageResult(page, rows, orderValue) {
    const items = rows.slice(0, page.size);
    const last = items.at(-1);
    return { items, next_cursor: rows.length > page.size ? page.next(orderValue(last), last.id) : null };
}

function sendPageError(err, res, next) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    return next(err);
}

module.exports = { pageQuery, recordPage, pageResult, sendPageError, timestampKey };
