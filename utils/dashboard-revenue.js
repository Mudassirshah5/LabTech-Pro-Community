'use strict';

// Shared with the synthetic ledger regression tests. Opening balances and
// administrative corrections must never be represented as new collections.
function collectionsOn(db, businessDate) {
    const { minor } = db.prepare(`SELECT COALESCE(SUM(delta_minor), 0) AS minor
        FROM payment_ledger WHERE kind = 'collection' AND business_date = ?`).get(businessDate);
    return minor / 100;
}

module.exports = { collectionsOn };
