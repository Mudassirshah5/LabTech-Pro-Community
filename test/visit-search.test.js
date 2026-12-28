'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { before, after, test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { migrate, currentVersion } = require('../db/migrations');
const indexes = require('../db/search-schema.json').schema;

let db, server, address;

before(async () => {
    db = new DatabaseSync(':memory:');
    migrate(db, { fresh: true });
    // The detached search worktree may be tested before the central migration is merged.
    if (currentVersion < 8) db.exec(indexes);
    const dbModule = require.resolve('../db');
    require.cache[dbModule] = { loaded: true, exports: db };
    const app = express();
    for (const agent of ['patients', 'tests', 'visits']) app.use(`/api/${agent}`, require(`../routes/${agent}`));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    delete require.cache[dbModule];
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    address = `http://127.0.0.1:${server.address().port}/api/`;
    db.exec(`
        INSERT INTO patients(name, contact, created_at) VALUES('Synthetic Ágata %_', '(555) 001-0212','2025-01-01 00:00:00');
        INSERT INTO tests(name, price) VALUES('Synthetic %_ Frozen Panel',20);
        INSERT INTO parameters(test_id, name) VALUES(last_insert_rowid(),'Synthetic measure');
    `);
    const visit = db.prepare(`INSERT INTO visits(patient_id,pin,created_at,business_date,status,total_amount,paid_amount,review_state)
        VALUES(1,?,?,?,?,20,?,?)`);
    const order = db.prepare("INSERT INTO visit_tests(visit_id,test_id,price_at_time) SELECT ?,id,20 FROM tests WHERE name='Synthetic %_ Frozen Panel'");
    for (let i = 1; i <= 121; i++) {
        const status = i === 2 ? 'voided' : i === 3 || i === 4 ? 'completed' : 'pending';
        const review = i === 3 ? 'pending_verification' : i === 4 ? 'legacy' : 'draft';
        const time = i === 1 ? '2025-01-02T02:00:00+02:00' : i === 2 ? '2025-01-01 23:00:00' : '2025-01-03 00:05:00';
        order.run(visit.run(`250103-${String(i).padStart(4,'0')}`, time, i <= 2 ? null : '2025-01-04',
            status, i % 2 ? 0 : 20, review).lastInsertRowid);
    }
    db.exec(`UPDATE patients SET name='Synthetic current identity' WHERE id=1;
        UPDATE tests SET name = 'Synthetic renamed catalog' WHERE name = 'Synthetic %_ Frozen Panel'`);
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db?.close();
});

async function get(path, query, status = 200) {
    const res = await fetch(address + path + (query ? '?' + new URLSearchParams(query) : ''));
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
}

test('cursor pages traverse historical records and a concurrent newer insert cannot move the boundary', async () => {
    assert.equal((await get('visits')).length, 100);
    const params = { page_size: '13' };
    const first = await get('visits', params);
    assert.deepEqual(first.items.slice(0, 2).map(row => row.id), [121, 120]);
    db.exec(`INSERT INTO visits(patient_id,pin,created_at,business_date)
        VALUES(1,'250104-0130','2025-01-04 00:00:00','2025-01-04')`);
    const [a, b] = await Promise.all([
        get('visits', { ...params, cursor: first.next_cursor }),
        get('visits', { ...params, cursor: first.next_cursor }),
    ]);
    assert.deepEqual(a, b);
    let count = 0, page = first;
    const ids = new Set();
    do {
        for (const row of page.items) {
            count++;
            ids.add(row.id);
        }
        if (!page.next_cursor) break;
        page = await get('visits', { ...params, cursor: page.next_cursor });
    } while (true);
    assert.equal(count, 121);
    assert.equal(ids.size, 121);
    assert.ok(!ids.has(122));
    assert.equal((await get('visits', { ...params, sort: 'oldest' })).items[0].id, 2);
    await get('visits', { ...params, status: 'pending', cursor: first.next_cursor }, 400);
    await get('visits', { cursor: 'a' }, 400);
    await get('visits', { page_size: '0' }, 400);
});

test('search uses stored identity, historical test names, business dates and final report permissions', async () => {
    const id = async (query) => (await get('visits', { page_size: '10', ...query })).items.map(row => row.id);
    assert.deepEqual(await id({ search: '250103-0002' }), [2]);
    assert.deepEqual(await id({ search: '250103-0002', active: 'true' }), []);
    assert.deepEqual(await id({ search: '250103-0002', payment: 'paid' }), []);
    assert.deepEqual(await id({ search: '250103-0002', status: 'voided' }), [2]);
    assert.deepEqual(await id({ search: 'Frozen Panel', status: 'voided' }), [2]);
    assert.deepEqual(await id({ search: 'renamed catalog', status: 'voided' }), []);
    assert.deepEqual(await id({ search: 'Synthetic Ágata %_', status: 'voided' }), [2]);
    assert.deepEqual(await id({ search: 'LAB-1', status: 'voided' }), [2]);
    assert.deepEqual(await id({ start: '2025-01-01', end: '2025-01-02' }), [1, 2]);
    assert.deepEqual(await id({ start: '2025-01-03', end: '2025-01-03' }), []);
    await get('visits', { start: '2025-02-30' }, 400);
    await get('visits', { start: '2025-01-05', end: '2025-01-04' }, 400);
    const completed = await get('visits', { status: 'completed' });
    assert.deepEqual(completed.map(row => [row.id, row.can_issue_final_report]), [[4, 1], [3, 0]]);
    await get('visits/3/final-report', null, 409);
    await get('visits/2/final-report', null, 409);
    await get('visits/clinical-queue', { page_size: '1' }, 401);
});

test('catalog and patient pages preserve literal searches and deterministic history without hidden limits', async () => {
    for (let i = 0; i < 55; i++) {
        db.prepare('INSERT INTO patients(name,contact) VALUES(?,?)').run(`Synthetic %_ Ágata ${i}`, '555-001-0212');
        db.prepare('INSERT INTO tests(name,price) VALUES(?,?)').run(`Synthetic %_ catalog ${i}`, 25);
    }
    const patients = await get('patients', { search: 'ágata', page_size: '50' });
    assert.equal(patients.items.length, 50);
    const remainder = await get('patients', { search: 'ágata', page_size: '50', cursor: patients.next_cursor });
    assert.equal(remainder.items.length, 5);
    assert.ok(remainder.items.every(row => !patients.items.some(first => first.id === row.id)));
    assert.equal((await get('patients', { search: '(555) 001-0212', page_size: '100' })).items.length, 56);
    assert.equal((await get('patients', { search: 'LAB-1', page_size: '1' })).items[0].identifier, 'LAB-1');
    const tests = await get('tests', { search: '%_', page_size: '50' });
    assert.equal(tests.items.length, 50);
    assert.equal((await get('tests', { search: '%_', page_size: '50', cursor: tests.next_cursor })).items.length, 5);
    const history = await get('patients/1/history', { page_size: '100' });
    assert.equal(history.visits.length, 100);
    assert.equal((await get('patients/1/history', { cursor: history.next_cursor })).visits.length, 22);
    await get('patients/2/history', { cursor: history.next_cursor }, 400);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
