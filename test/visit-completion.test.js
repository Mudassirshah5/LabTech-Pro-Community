'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { after, before, test } = require('node:test');
const bcrypt = require('bcryptjs');
const express = require('express');
const session = require('express-session');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-completion-'));
const schema = require('./fixtures/historical-schemas.json').find(r => r.commit === '528199a').sql;
const databasePath = path.join(dir, 'lab.db');
let db;
let server;
let adminCookie;

function fixture() {
    const patient = db.prepare('INSERT INTO patients (name) VALUES (?)').run('Synthetic Patient').lastInsertRowid;
    const addTest = db.prepare('INSERT INTO tests (name, price) VALUES (?, 100)');
    const addParameter = db.prepare('INSERT INTO parameters (test_id, name) VALUES (?, ?)');
    const panel = addTest.run(`Synthetic Panel ${patient}`).lastInsertRowid;
    const noParameters = addTest.run(`Synthetic Parameterless ${patient}`).lastInsertRowid;
    const first = addParameter.run(panel, 'Synthetic Marker A').lastInsertRowid;
    const second = addParameter.run(panel, 'Synthetic Marker B').lastInsertRowid;
    return { patient, panel, noParameters, first, second };
}

async function request(route, method = 'GET', body, cookie) {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
}

async function createVisit(data, tests = [data.panel]) {
    const { status, body } = await request('visits', 'POST', { request_id: randomUUID(), patient_id: data.patient, test_ids: tests, paid_amount: 15 });
    assert.equal(status, 201);
    return body.visitId;
}

function save(id, ...pairs) {
    return request(`visits/${id}/results`, 'POST', { results: pairs.map(([parameter_id, value]) => ({ parameter_id, value })) });
}

function timesOrdered(testId) {
    return db.prepare('SELECT times_ordered FROM tests WHERE id = ?').get(testId).times_ordered;
}

function storedResults(id) {
    return db.prepare('SELECT value FROM results WHERE visit_id = ? ORDER BY id').all(id).map(row => row.value);
}

before(async () => {
    // Open an old database through the real startup code to exercise its additive schema update.
    const oldDb = new DatabaseSync(databasePath);
    oldDb.exec(schema.replace(/CREATE TABLE IF NOT EXISTS (?:visit_creation_requests|payment_requests) \([\s\S]+?\);/g, ''));
    oldDb.exec(`
        INSERT INTO patients (name) VALUES ('Synthetic Legacy');
        INSERT INTO tests (name, price, times_ordered) VALUES ('Synthetic Legacy Panel', 75, 4);
        INSERT INTO parameters (test_id, name) VALUES (1, 'Legacy A'), (1, 'Legacy B');
        INSERT INTO visits (patient_id, pin, status, total_amount, paid_amount)
        VALUES (1, 'LEGACY-COMPLETE', 'completed', 75, 10), (1, 'LEGACY-PENDING', 'pending', 75, 0);
        INSERT INTO visit_tests (visit_id, test_id, price_at_time) VALUES (1, 1, 75), (2, 1, 75);
        INSERT INTO results (visit_id, parameter_id, value) VALUES (1, 1, 'Original'), (2, 1, '  ');
    `);
    oldDb.close();

    const dbModule = require.resolve('../db');
    for (const file of ["index.js", "schema.sql", "structure.js", "migration-backup.js", "migrations.js", "defaults.js", "baseline-schema.json", "legacy-schema-hashes.json", "history-schema.json", "history-layouts.json", "time-schema.json", "time-layouts.json", "clinical-schema.json", "clinical-layouts.json", "review-schema.json", "review-layouts.json", "ledger-schema.json", "ledger-layouts.json", "search-schema.json", "search-layouts.json", "inventory-schema.json", "inventory-layouts.json"]) fs.copyFileSync(path.join(__dirname, '../db', file), path.join(dir, file));
    db = require(path.join(dir, 'index.js'));
    require.cache[dbModule] = { loaded: true, exports: db };
    const app = express();
    app.use(express.json());
    app.use(session({ secret: 'synthetic test session', resave: false, saveUninitialized: false }));
    app.use('/api/auth', require('../routes/auth'));
    app.use('/api/visits', require('../routes/visits'));
    app.use((err, _req, res, _next) => res.status(err.expose ? err.status : 500).json({ error: err.expose ? err.message : 'Isolated test request failed.' }));
    delete require.cache[dbModule];
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const password = `synthetic-${randomUUID()}`;
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run('test-admin', bcrypt.hashSync(password, 4));
    const login = await request('auth/login', 'POST', { username: 'test-admin', password });
    assert.equal(login.status, 200);
    adminCookie = login.cookie.split(';', 1)[0];
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

test('empty, partial and full results update status, billing and counts correctly', async () => {
    const data = fixture();
    const id = await createVisit(data, [data.panel, data.noParameters]);
    assert.deepEqual((await save(id)).body, { success: true, status: 'pending', missing_parameter_ids: [data.first, data.second] });
    const partial = await save(id, [data.first, '  Not detected  ']);
    assert.deepEqual(partial.body, { success: true, status: 'pending', missing_parameter_ids: [data.second] });
    assert.equal((await request(`visits/${id}`)).body.results_locked, 0);
    assert.equal(timesOrdered(data.panel), 0);
    assert.equal((await save(id, [data.first, 'Changed'], [data.second, 'Complete'])).status, 409);
    assert.deepEqual(storedResults(id), ['Not detected']);
    const completed = await save(id, [data.second, 0]);
    assert.equal(completed.body.status, 'completed');
    assert.equal((await save(id, [data.second, 0])).status, 200);
    assert.equal((await save(id, [data.second, '9'])).status, 409);
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'completed' }, adminCookie)).status, 200);
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'pending' }, adminCookie)).status, 409);
    assert.equal(timesOrdered(data.panel), 1);
    assert.equal(timesOrdered(data.noParameters), 1);
    const visit = (await request(`visits/${id}`)).body;
    assert.equal(visit.status, 'completed');
    assert.equal(visit.results_locked, 1);
    assert.equal(visit.total_amount, 200);
    assert.equal(visit.paid_amount, 15);
    assert.deepEqual(storedResults(id), ['Not detected', '0']);
});

test('invalid, blank, duplicate and unrelated submissions leave all slots unchanged', async () => {
    const data = fixture();
    const other = fixture();
    const id = await createVisit(data);
    for (const value of [' \t\r\n', null, true, {}, [], 'a'.repeat(501)]) {
        assert.equal((await save(id, [data.first, 'Valid'], [data.second, value])).status, 400);
    }
    assert.equal((await save(id, [data.first, 'first'], [data.first, 'duplicate'])).status, 400);
    assert.equal((await save(id, [data.first, 'first'], [other.first, 'unrelated'])).status, 400);
    assert.deepEqual(storedResults(id), []);
    assert.equal(timesOrdered(data.panel), 0);
});

test('manual completion checks authorization, missing values, parameterless and voided visits', async () => {
    const data = fixture();
    const id = await createVisit(data);
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'completed' })).status, 401);
    const denied = await request(`visits/${id}`, 'PATCH', { status: 'completed', paid_amount: 40, reason: 'Synthetic billing correction' }, adminCookie);
    assert.equal(denied.status, 409);
    assert.deepEqual(denied.body.missing_parameter_ids, [data.first, data.second]);
    assert.equal((await request(`visits/${id}`)).body.paid_amount, 15);
    await save(id, [data.first, 'Present']);
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'completed' }, adminCookie)).status, 409);
    assert.equal((await request(`visits/${id}/void`, 'POST', {}, adminCookie)).status, 200);
    assert.equal((await save(id, [data.second, 'Present'])).status, 409);
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'completed' }, adminCookie)).status, 409);
    assert.equal(timesOrdered(data.panel), 0);

    const noParams = await createVisit(data, [data.noParameters]);
    assert.equal((await request(`visits/${noParams}`, 'PATCH', { status: 'completed' }, adminCookie)).body.status, 'completed');
    const another = await createVisit(data, [data.noParameters]);
    assert.equal((await save(another)).body.status, 'completed');
    assert.equal((await save(another)).body.status, 'completed');
    assert.equal(timesOrdered(data.noParameters), 2);
    assert.deepEqual(storedResults(another), []);
});

test('completion rolls back new results, status, billing and counters on failure', async () => {
    const data = fixture();
    const id = await createVisit(data, [data.panel, data.noParameters]);
    await save(id, [data.first, 'Saved before failure']);
    const noParams = await createVisit(data, [data.noParameters]);
    db.exec(`CREATE TEMP TRIGGER reject_count BEFORE UPDATE OF times_ordered ON tests
             WHEN OLD.id = ${data.noParameters} BEGIN SELECT RAISE(ABORT, 'synthetic counter failure'); END;`);
    try {
        assert.equal((await save(id, [data.second, 'Should roll back'])).status, 500);
        assert.equal((await request(`visits/${noParams}`, 'PATCH', { status: 'completed', paid_amount: 30, reason: 'Synthetic billing rollback' }, adminCookie)).status, 500);
        assert.deepEqual(storedResults(id), ['Saved before failure']);
        assert.equal((await request(`visits/${id}`)).body.status, 'pending');
        const visit = (await request(`visits/${noParams}`)).body;
        assert.equal(visit.status, 'pending');
        assert.equal(visit.paid_amount, 15);
        assert.equal(timesOrdered(data.panel), 0);
        assert.equal(timesOrdered(data.noParameters), 0);
    } finally {
        db.exec('DROP TRIGGER reject_count');
    }
    assert.equal((await save(id, [data.second, 'Valid retry'])).body.status, 'completed');
    assert.equal(timesOrdered(data.panel), 1);
    assert.equal(timesOrdered(data.noParameters), 1);
});

test('historical completed visits stay locked and pending legacy blanks can be filled', async () => {
    const historical = (await request('visits/1')).body;
    assert.equal(historical.status, 'completed');
    assert.equal(historical.paid_amount, 10);
    assert.equal((await save(1, [2, 'New historical value'])).status, 409);
    assert.equal((await request('visits/1', 'PATCH', { status: 'completed' }, adminCookie)).status, 200);
    assert.equal(timesOrdered(1), 4);
    assert.deepEqual(storedResults(1), ['Original']);
    assert.equal((await save(2, [1, 'First legacy result'], [2, 'Second legacy result'])).body.status, 'completed');
    assert.deepEqual(storedResults(2), ['First legacy result', 'Second legacy result']);
    assert.equal(timesOrdered(1), 5);
});

test('a duplicate test selection records no visit or payment and the corrected request can be retried', async () => {
    const data = fixture();
    const mutation = { request_id: randomUUID(), patient_id: data.patient, test_ids: [data.panel, data.panel], paid_amount: 10 };
    const rejected = await request('visits', 'POST', mutation);
    assert.equal(rejected.status, 400);
    assert.match(rejected.body.error, /only once/);
    assert.equal((await request(`visits/creation/${mutation.request_id}`)).status, 404);
    const corrected = await request('visits', 'POST', { ...mutation, test_ids: [data.panel] });
    assert.equal(corrected.status, 201);
    assert.equal(corrected.body.items.length, 1);
    assert.equal((await request(`visits/${corrected.body.visitId}`)).body.paid_amount, 10);
});

test('a retried visit creation preserves its visit, PIN and original billing', async () => {
    const data = fixture();
    const mutation = { request_id: randomUUID(), patient_id: data.patient, test_ids: [data.panel], paid_amount: 10 };
    const first = await request('visits', 'POST', mutation);
    const retry = await request('visits', 'POST', mutation);
    assert.equal(first.status, 201);
    assert.equal(retry.status, 200);
    assert.equal(first.body.visitId, retry.body.visitId);
    assert.equal(first.body.pin, retry.body.pin);
    assert.equal((await request('visits', 'POST', { ...mutation, paid_amount: 20 })).status, 409);
    const restored = await request(`visits/creation/${mutation.request_id}`);
    assert.deepEqual(restored.body, { visitId: first.body.visitId, pin: first.body.pin, status: 'pending' });
    assert.equal(db.prepare('SELECT count(*) AS count FROM visits WHERE patient_id = ?').get(data.patient).count, 1);
    assert.equal((await request(`visits/${first.body.visitId}`)).body.paid_amount, 10);
});

test('voiding preserves history, rejects financial edits and performs no retry writes', async () => {
    const data = fixture();
    const id = await createVisit(data);
    const route = `visits/${id}`;
    const patch = body => request(route, 'PATCH', body, adminCookie);
    assert.equal((await patch({ status: 'pending' })).status, 200);
    assert.equal((await patch({ status: 'cancelled' })).status, 400);
    assert.equal((await request(route + '/void', 'POST', {})).status, 401);
    assert.equal((await patch({ discount: 5, reason: 'Synthetic discount correction' })).status, 200);
    await save(id, [data.first, 'Recorded'], [data.second, 0]);
    assert.equal((await patch({ status: 'voided', paid_amount: 0, reason: 'Synthetic combined mutation' })).status, 409);
    db.exec("CREATE TEMP TRIGGER reject_void AFTER UPDATE OF status ON visits WHEN NEW.status='voided' BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
    try {
        assert.equal((await request(route + '/void', 'POST', {}, adminCookie)).status, 500);
        assert.equal((await request(route)).body.status, 'completed');
    } finally {
        db.exec('DROP TRIGGER reject_void');
    }
    assert.equal((await patch({ status: 'voided' })).body.status, 'voided');
    db.exec("CREATE TEMP TRIGGER reject_retry BEFORE UPDATE ON visits BEGIN SELECT RAISE(ABORT, 'unexpected write'); END");
    try {
        assert.equal((await patch({ status: 'voided' })).status, 200);
        assert.equal((await request(route + '/void', 'POST', {}, adminCookie)).status, 200);
        assert.equal((await patch({ status: 'pending' })).status, 409);
        assert.equal((await patch({ paid_amount: 0, reason: 'Synthetic historical correction' })).status, 409);
        assert.equal((await request(route + '/pay', 'POST', { amount: 1, request_id: randomUUID() })).status, 400);
    } finally {
        db.exec('DROP TRIGGER reject_retry');
    }
    const preserved = (await request(route)).body;
    assert.equal(preserved.paid_amount, 15);
    assert.equal(preserved.discount, 5);
    assert.equal(preserved.total_amount, 95);
    assert.deepEqual(storedResults(id), ['Recorded', '0']);
    assert.equal(timesOrdered(data.panel), 1);
    assert.ok(!(await request('visits?status=pending')).body.some(v => v.id === id));
});

test('expired and deleted admin sessions cannot void visits', async t => {
    const id = await createVisit(fixture());
    const password = randomUUID();
    db.prepare('INSERT INTO users (username,password_hash) VALUES (?,?)').run('temporary-admin', bcrypt.hashSync(password, 4));
    const login = async () => (await request('auth/login', 'POST', { username: 'temporary-admin', password })).cookie.split(';', 1)[0];
    const expired = await login();
    const later = Date.now() + 61000;
    const clock = t.mock.method(Date, 'now', () => later);
    try {
        assert.equal((await request(`visits/${id}/void`, 'POST', {}, expired)).status, 401);
    } finally {
        clock.mock.restore();
    }
    const deleted = await login();
    db.prepare('DELETE FROM users WHERE username = ?').run('temporary-admin');
    assert.equal((await request(`visits/${id}`, 'PATCH', { status: 'voided' }, deleted)).status, 401);
    assert.equal((await request(`visits/${id}`)).body.status, 'pending');
});

test('unknown historical statuses require review before any transition', async () => {
    const data = fixture();
    const id = await createVisit(data);
    db.prepare("UPDATE visits SET status = 'legacy' WHERE id = ?").run(id);
    for (const status of ['pending', 'completed', 'voided']) {
        assert.equal((await request(`visits/${id}`, 'PATCH', { status }, adminCookie)).status, 409);
    }
    assert.equal((await request(`visits/${id}/void`, 'POST', {}, adminCookie)).status, 409);
    assert.equal((await save(id, [data.first, 'Recorded'])).status, 409);
    assert.equal((await request(`visits/${id}`)).body.status, 'legacy');
    assert.equal(timesOrdered(data.panel), 0);
});

test('billing uses exact minor units, validates discounts and preserves historical prices', async () => {
    const data = fixture();
    db.prepare('UPDATE tests SET price = ? WHERE id = ?').run(1.15, data.panel);
    const create = (discount, paid_amount) => request('visits', 'POST', {
        request_id: randomUUID(), patient_id: data.patient, test_ids: [data.panel], discount, paid_amount,
    });
    for (const discount of [-1, 1.16, 0.001, '0.10', null]) assert.equal((await create(discount, 0)).status, 400);
    for (const paid of [-1, 1.16, 0.001, null]) assert.equal((await create(0, paid)).status, 400);
    assert.equal((await create(1.15, 0)).body.total, 0);
    assert.equal((await create(0, 0)).body.total, 1.15);
    const visit = (await create(0.05, 0.10)).body;
    assert.equal(visit.total, 1.10);
    const route = 'visits/' + visit.visitId;
    db.prepare('UPDATE tests SET price = 150 WHERE id = ?').run(data.panel);
    assert.equal((await request(route, 'PATCH', { discount: 0.15 })).status, 401);
    for (const discount of [150, 1.10, 0.001]) {
        assert.equal((await request(route, 'PATCH', { discount }, adminCookie)).status, 400);
    }
    assert.equal((await request(route, 'PATCH', { discount: 0.15, reason: 'Synthetic exact discount' }, adminCookie)).body.total_amount, 1);
    db.prepare('UPDATE visits SET discount = 200 WHERE id = ?').run(visit.visitId);
    const original = (await request(route)).body;
    assert.equal((await request(route + '/pay', 'POST', { amount: 0.10, request_id: randomUUID() })).status, 400);
    assert.deepEqual((await request(route)).body, original);
});

test('routine collections reject invalid amounts, roll back failures and settle exactly', async () => {
    const data = fixture();
    const id = await createVisit(data);
    const route = 'visits/' + id;
    const pay = amount => request(route + '/pay', 'POST', { amount, request_id: randomUUID() });
    for (const amount of [0, -1, '10', null, 0.009, 85.01]) assert.equal((await pay(amount)).status, 400);
    db.exec("CREATE TEMP TRIGGER reject_payment AFTER UPDATE OF paid_amount ON visits BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
    try {
        assert.equal((await pay(0.29)).status, 500);
        assert.equal((await request(route)).body.paid_amount, 15);
    } finally {
        db.exec('DROP TRIGGER reject_payment');
    }
    assert.equal((await pay(0.29)).body.remaining_balance, 84.71);
    const responses = await Promise.all([pay(84.71), pay(84.71)]);
    assert.deepEqual(responses.map(reply => reply.status).sort(), [200, 400]);
    assert.equal((await request(route)).body.paid_amount, 100);
});

test('concurrent retries collect once, independent payments collect twice, and conflicts preserve balances', async () => {
    const data = fixture();
    const id = await createVisit(data);
    const other = await createVisit(data);
    const key = randomUUID();
    const pay = (visit, amount, request_id) => request('visits/' + visit + '/pay', 'POST', { amount, request_id });
    for (const invalid of [undefined, null, '', 'not-a-uuid', key + 'x']) {
        const response = await pay(id, 10, invalid);
        assert.equal(response.status, 400);
        assert.match(response.body.error, /request_id/);
    }
    const initial = { patient_id: data.patient, test_ids: [data.panel], paid_amount: 10 };
    assert.equal((await request('visits', 'POST', initial)).status, 400);
    const replies = await Promise.all([pay(id, 10, key), pay(id, 10, key.toUpperCase())]);
    assert.deepEqual(replies.map(r => r.status), [200, 200]);
    assert.deepEqual(replies.map(r => r.body.replayed).sort(), [false, true]);
    assert.equal((await pay(id, 10, randomUUID())).body.new_paid_total, 35);
    assert.equal((await request('visits', 'POST', { ...initial, request_id: key })).status, 409);
    assert.equal((await pay(other, 10, key)).status, 409);
    assert.equal((await pay(id, 11, key)).status, 409);
    assert.equal((await request('visits/' + id + '/void', 'POST', {}, adminCookie)).status, 200);
    const replay = await pay(id, 10, key);
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.new_paid_total, 35);
    assert.equal((await request('visits/' + other)).body.paid_amount, 15);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payment_requests WHERE visit_id = ?').get(id).n, 3);
});

test('receipt failure rolls back collection and the same request can be retried', async () => {
    const id = await createVisit(fixture());
    const request_id = randomUUID();
    const pay = () => request('visits/' + id + '/pay', 'POST', { amount: 1.25, request_id });
    db.exec("CREATE TEMP TRIGGER reject_receipt BEFORE INSERT ON payment_requests BEGIN SELECT RAISE(ABORT, 'test receipt failure'); END");
    try {
        assert.equal((await pay()).status, 500);
        assert.equal((await request('visits/' + id)).body.paid_amount, 15);
        assert.equal(db.prepare('SELECT visit_id FROM payment_requests WHERE request_id = ?').get(request_id), undefined);
    } finally {
        db.exec('DROP TRIGGER reject_receipt');
    }
    assert.equal((await pay()).body.new_paid_total, 16.25);
});

test('a lost response can be retried after the final balance was collected', async () => {
    const id = await createVisit(fixture());
    const payload = { request_id: randomUUID(), amount: 85 };
    const route = 'visits/' + id + '/pay';
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    await response.body.cancel();
    const retry = await request(route, 'POST', payload);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(retry.body.remaining_balance, 0);
    assert.equal(retry.body.new_paid_total, 100);
});

test('minor-unit conversion rejects non-finite and unsafe money values', () => {
    const { minorUnits, discountedTotal } = require('../public/js/money');
    for (const invalid of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER, 1.005]) assert.throws(() => minorUnits(invalid));
    assert.equal(minorUnits(1.15), 115);
    assert.equal(discountedTotal([0.1, 0.2], 0.29), 0.01);
});

test('isolated database passes integrity and foreign-key checks', () => {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
