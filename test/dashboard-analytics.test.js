'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { dayAt } = require('../public/js/lab-time');
const { visitActivity, visitActivityQuery } = require('../utils/dashboard-analytics');

test('activity uses recorded business dates, within a bounded index lookup', t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.exec(`CREATE TABLE visits (id INTEGER PRIMARY KEY, business_date TEXT, created_at TEXT, status TEXT);
        CREATE INDEX idx_visits_business_date ON visits(business_date);
        CREATE INDEX idx_visits_status ON visits(status);`);
    const visit = db.prepare('INSERT INTO visits(business_date, created_at, status) VALUES(?, ?, ?)');
    const midnight = '2026-12-31T19:00:00Z';
    const day = dayAt(new Date(midnight), 'Asia/Karachi');
    assert.equal(day, '2027-01-01');
    const empty = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']
        .map(day => ({ day, pending: 0, completed: 0 }));
    assert.deepEqual(visitActivity(db, day), empty);

    visit.run('2026-12-25', midnight, 'pending');
    visit.run('2026-12-26', '2026-12-25T19:00:00Z', 'pending');
    visit.run('2026-12-31', '2026-12-31T18:59:59Z', 'completed');
    const current = visit.run('2027-01-01', midnight, 'pending').lastInsertRowid;
    visit.run('2027-01-02', midnight, 'pending');
    visit.run('2027-01-01', midnight, 'voided');
    visit.run(null, midnight, 'pending');
    visit.run(null, 'unknown', 'completed');
    assert.deepEqual(visitActivity(db, day), empty.map((row, i) => ({ ...row,
        pending: i === 0 || i === 6 ? 1 : 0, completed: i === 5 ? 1 : 0,
    })));

    db.prepare("UPDATE visits SET status = 'completed' WHERE id = ?").run(current);
    assert.deepEqual(visitActivity(db, day).at(-1), { day, pending: 0, completed: 1 });
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${visitActivityQuery}`).all(...empty.map(row => row.day));
    assert.ok(plan.some(step => /SEARCH visits USING INDEX idx_visits_business_date/.test(step.detail)), JSON.stringify(plan));
});
