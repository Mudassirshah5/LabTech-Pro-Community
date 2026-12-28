'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { before, after, test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { collectionsOn } = require('../utils/dashboard-revenue');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-ledger-'));
const date = new Date('2026-01-14T20:00:00.000Z');
const originalNow = Date.now;
let db, server, cookie;

async function request(url, method = 'GET', body, authorized = false) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${url}`, {
        method, headers: { 'Content-Type': 'application/json', ...(authorized ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
}

const getRows = visitId => db.prepare('SELECT * FROM payment_ledger WHERE visit_id=? ORDER BY id').all(visitId);
const paymentHistory = visitId => request(`reports/visits/${visitId}/payments`, 'GET', undefined, true);

before(async () => {
    Date.now = () => date.getTime();
    const file = path.join(root, 'lab.db');
    const legacy = new DatabaseSync(file);
    legacy.exec(require('./fixtures/historical-schemas.json').at(-1).sql);
    legacy.exec(`INSERT INTO patients(name) VALUES('Synthetic ledger patient');
        INSERT INTO tests(name,price) VALUES('Synthetic ledger test',100);
        INSERT INTO visits(patient_id,pin,total_amount,paid_amount,discount,status,created_at) VALUES
            (1,'LEDGER-HISTORICAL',100,10,0,'completed','2025-03-23 09:00:00'),
            (1,'LEDGER-NEGATIVE',100,-5,-1,'pending','2025-03-23 09:00:00'),
            (1,'LEDGER-SUBCENT',100,0.001,0,'pending','2025-03-23 09:00:00');
        INSERT INTO visit_tests(visit_id,test_id,price_at_time) VALUES (1,1,100),(2,1,100),(3,1,100);`);
    legacy.close();
    const dbDir = path.resolve(__dirname, '../db');
    for (const name of fs.readdirSync(dbDir).filter(name => /\.(?:js|json|sql)$/.test(name))) {
        fs.copyFileSync(path.join(dbDir, name), path.join(root, name));
    }
    db = require(path.join(root, 'index.js'));
    require.cache[require.resolve('../db')] = { loaded: true, exports: db };
    const app = express();
    app.use(express.json(), session({ secret: 'Synthetic ledger test', resave: false, saveUninitialized: false }));
    for (const name of ['auth', 'visits', 'reports']) app.use('/api/' + name, require('../routes/' + name));
    app.use((err, _req, res, _next) => res.status(err.expose ? err.status : 500).json({ error: err.expose ? err.message : 'Synthetic application error.' }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const password = randomUUID();
    db.prepare('INSERT INTO users(username,password_hash) VALUES (?,?)').run('synthetic-ledger-admin', bcrypt.hashSync(password, 4));
    const login = await request('auth/login', 'POST', { username: 'synthetic-ledger-admin', password });
    assert.equal(login.status, 200);
    cookie = login.cookie.split(';')[0];
});

after(async () => {
    Date.now = originalNow;
    if (server) await new Promise(resolve => server.close(resolve));
    db?.close();
    fs.rmSync(root, { recursive: true, force: true });
});

test('legacy balances stay unchanged and undated while reports exclude opening balances from collections', async () => {
    const { body, status } = await paymentHistory(1);
    assert.equal(status, 200);
    assert.equal(body.ledger_balance_minor, 1000);
    assert.equal(body.reconciled, true);
    assert.equal(body.entries[0].kind, 'opening_balance');
    for (const field of ['occurred_at', 'business_date', 'recorded_timezone', 'actor_type', 'admin_name']) assert.equal(body.entries[0][field], null);
    assert.equal((await request('reports/visits/1/payments')).status, 401);
    const report = await request('reports/earnings?start=2025-03-23&end=2025-03-23', 'GET', undefined, true);
    assert.equal(report.status, 200);
    assert.equal(report.body.range.totalBilled, 300);
    assert.equal(report.body.range.netCollected, 0);
    assert.equal(report.body.range.outstanding, 90);
    assert.equal(report.body.range.reviewRequired, 2);
    assert.deepEqual(report.body.visits.map(visit => visit.id), [3, 2, 1]);
    db.prepare('UPDATE visits SET total_amount=99 WHERE id=1').run();
    try {
        assert.equal((await request('visits/1', 'PATCH', { discount: 0 }, true)).status, 409);
        assert.equal(db.prepare('SELECT total_amount FROM visits WHERE id=1').get().total_amount, 99);
        assert.equal(getRows(1).length, 1);
    } finally { db.prepare('UPDATE visits SET total_amount=100 WHERE id=1').run(); }
});

test('collections, signed admin corrections and voids preserve the immutable financial record', async () => {
    db.prepare('UPDATE lab_clock SET timezone=?').run('Asia/Karachi');
    {
        const create = { request_id: randomUUID(), patient_id: 1, test_ids: [1], paid_amount: 15 };
        const initial = await request('visits', 'POST', create);
        assert.equal(initial.status, 201);
        const id = initial.body.visitId;
        assert.equal((await request('visits', 'POST', create)).body.replayed, true);
        const payment = { request_id: randomUUID(), amount: 7.25 };
        const concurrent = await Promise.all([request(`visits/${id}/pay`, 'POST', payment), request(`visits/${id}/pay`, 'POST', payment)]);
        assert.deepEqual(concurrent.map(row => row.body.replayed).sort(), [false, true]);
        assert.equal((await request(`visits/${id}/pay`, 'POST', { ...payment, request_id: payment.request_id.toUpperCase() })).body.replayed, true);
        assert.equal((await request(`visits/${id}/pay`, 'POST', { ...payment, amount: 7.26 })).status, 409);
        assert.equal((await request(`visits/${id}/pay`, 'POST', { request_id: randomUUID(), amount: 80 })).status, 400);
        const payFix = { paid_amount: 20, discount: 2, reason: 'Synthetic ledger correction', expected_paid_minor: 2225 };
        assert.equal((await request(`visits/${id}`, 'PATCH', payFix)).status, 401);
        assert.equal((await request(`visits/${id}`, 'PATCH', { ...payFix, reason: undefined }, true)).status, 400);
        assert.equal((await request(`visits/${id}`, 'PATCH', payFix, true)).status, 200);
        assert.equal((await request(`visits/${id}`, 'PATCH', payFix, true)).status, 409);
        const history = await paymentHistory(id);
        assert.equal(history.body.admin_name, undefined);
        assert.equal(history.body.reconciled, true);
        assert.equal(history.body.outstanding_minor, 7800);
        assert.deepEqual(getRows(id).map(row => [row.kind, row.delta_minor, row.business_date]), [
            ['collection', 1500, '2026-01-15'], ['collection', 725, '2026-01-15'],
            ['payment_correction', -225, '2026-01-15'], ['discount_correction', 200, '2026-01-15'],
        ]);
        assert.equal(history.body.entries.at(-1).admin_name, 'synthetic-ledger-admin');
        assert.equal((await request(`visits/${id}/void`, 'POST', {}, true)).status, 200);
        assert.equal((await paymentHistory(id)).body.outstanding_minor, null);
        assert.equal((await request(`visits/${id}/pay`, 'POST', payment)).body.replayed, true);
        assert.equal((await request(`visits/${id}/pay`, 'POST', { request_id: randomUUID(), amount: 1 })).status, 400);
        assert.equal((await request(`visits/${id}`, 'PATCH', payFix, true)).status, 409);
        assert.throws(() => db.prepare('UPDATE payment_ledger SET delta_minor=1 WHERE visit_id=?').run(id), /append-only/);
        assert.throws(() => db.prepare('DELETE FROM payment_ledger WHERE visit_id=?').run(id), /append-only/);
        const entry = getRows(id)[0];
        assert.throws(() => db.prepare(`INSERT OR REPLACE INTO payment_ledger SELECT * FROM payment_ledger WHERE id=?`).run(entry.id), /append-only/);

        db.prepare('UPDATE lab_clock SET timezone=?').run('UTC');
        const oldDay = await request('reports/earnings?start=2026-01-14&end=2026-01-14', 'GET', undefined, true);
        assert.equal(oldDay.body.range.netCollected, 0);
        const report = await request('reports/earnings?start=2026-01-15&end=2026-01-15', 'GET', undefined, true);
        assert.equal(report.body.range.netCollected, 22.25);
        assert.equal(report.body.range.paymentCorrections, -2.25);
        assert.equal(report.body.range.discountCorrections, 2);
        assert.equal(report.body.range.totalBilled, 0);
        assert.equal(report.body.range.outstanding, 0);
        assert.equal(report.body.dailyBreakdown[0].collected, 22.25);
    }
});

test('billing and audit failures roll back, exact legacy repairs reconcile and sub-cent data stays untouched', async () => {
    assert.equal((await paymentHistory(2)).body.outstanding_minor, null);
    const repair = await request('visits/2', 'PATCH', { paid_amount: 0, discount: 0, reason: 'Synthetic verified repair' }, true);
    assert.equal(repair.status, 200);
    assert.equal((await paymentHistory(2)).body.reconciled, true);
    assert.deepEqual(getRows(2).map(row => row.delta_minor), [-500, 500, 100]);
    const damaged = await request('visits/3', 'PATCH', { paid_amount: 0, reason: 'Synthetic review' }, true);
    assert.equal(damaged.status, 409);
    assert.equal(db.prepare('SELECT paid_amount FROM visits WHERE id=3').get().paid_amount, 0.001);
    assert.equal((await paymentHistory(3)).body.review_required, true);
    db.exec(`CREATE TRIGGER synthetic_ledger_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='payment.collected'
        BEGIN SELECT RAISE(ABORT,'synthetic ledger rollback'); END;`);
    const payment = { request_id: randomUUID(), amount: 7 };
    try {
        assert.equal((await request('visits/2/pay', 'POST', payment)).status, 500);
        assert.equal((await paymentHistory(2)).body.paid_minor, 0);
        assert.equal(getRows(2).length, 3);
        assert.equal(db.prepare('SELECT 1 FROM payment_requests WHERE request_id=?').get(payment.request_id), undefined);
    } finally { db.exec('DROP TRIGGER synthetic_ledger_audit_failure'); }
    assert.equal((await request('visits/2/pay', 'POST', payment)).status, 200);
    assert.equal((await paymentHistory(2)).body.paid_minor, 700);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('financial report details page stable ties while reporting all visits in the period', async () => {
    const create = db.prepare(`INSERT INTO visits(patient_id,pin,total_amount,paid_amount,created_at,business_date,recorded_timezone,status)
        VALUES(1,?,1,0,'2025-08-01 10:00:00','2025-08-01','UTC','pending')`);
    for (let number = 0; number < 55; number++) create.run('SYNTHETIC-PAGE-' + number);
    const path = 'reports/earnings?start=2025-08-01&end=2025-08-01';
    const a = await request(path, 'GET', undefined, true);
    const b = await request(path + '&page=2', 'GET', undefined, true);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.range.outstanding, 55);
    assert.equal(b.body.range.outstanding, 55);
    assert.deepEqual(a.body.pagination, { page: 1, pageSize: 50, total: 55 });
    assert.deepEqual(b.body.pagination, { page: 2, pageSize: 50, total: 55 });
    assert.deepEqual([...a.body.visits, ...b.body.visits].map(row => row.pin),
        Array.from({ length: 55 }, (_, index) => 'SYNTHETIC-PAGE-' + (54 - index)));
    assert.equal((await request(path + '&page=0', 'GET', undefined, true)).status, 400);
    const first = await request(path + '&page_size=50', 'GET', undefined, true);
    assert.ok(first.body.next_cursor);
    create.run('SYNTHETIC-PAGE-NEW');
    const following = await request(path + '&page_size=50&cursor=' + first.body.next_cursor, 'GET', undefined, true);
    assert.deepEqual(following.body.visits.map(row => row.pin), b.body.visits.map(row => row.pin));
    assert.equal(following.body.range.outstanding, 56);
    // An inconsistent imported value must not be reported as a reliable outstanding balance.
    db.prepare('UPDATE visits SET paid_amount=0.5 WHERE pin=?').run('SYNTHETIC-PAGE-0');
    const review = await request(path, 'GET', undefined, true);
    assert.equal(review.body.range.outstanding, 55);
    assert.equal(review.body.range.reviewRequired, 1);
});

test('dashboard daily collections agree with dated ledger reports, excluding opening balances and corrections', async () => {
    const cases = [
        ['2025-03-23', 0],
        ['2026-01-14', 7],
        ['2026-01-15', 22.25],
    ];
    for (const [day, expected] of cases) {
        const response = await request(`reports/earnings?start=${day}&end=${day}`, 'GET', undefined, true);
        assert.equal(response.status, 200);
        assert.equal(response.body.range.netCollected, expected);
        assert.equal(collectionsOn(db, day), expected);
    }
    // Old paid amounts have no collection date; only payment ledger entries count.
    assert.equal(db.prepare('SELECT paid_amount FROM visits WHERE id = 1').get().paid_amount, 10);
    assert.equal(collectionsOn(db, '2025-03-23'), 0);
    assert.equal(collectionsOn(db, '2026-01-16'), 0);
});
