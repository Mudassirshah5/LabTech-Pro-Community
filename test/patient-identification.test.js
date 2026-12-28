'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const session = require('express-session');
const { migrate } = require('../db/migrations');

let db;
let server;
let cookie;

async function request(path, method = 'GET', data, admin = false) {
    const headers = { 'Content-Type': 'application/json' };
    if (admin && cookie) headers.Cookie = cookie;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
}

async function ok(path, method, data, status = 200, admin = false) {
    const result = await request(path, method, data, admin);
    assert.equal(result.status, status, JSON.stringify(result.body));
    return result.body;
}

before(async () => {
    db = new DatabaseSync(':memory:');
    migrate(db, { fresh: true });
    Object.defineProperty(db, 'auditTransactionActive', { get: () => db.isTransaction });
    db.transaction = fn => () => {
        if (db.isTransaction) return fn();
        db.exec('BEGIN');
        try {
            const value = fn();
            db.exec('COMMIT');
            return value;
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
    };

    const dbModule = require.resolve('../db');
    require.cache[dbModule] = { loaded: true, exports: db };
    const app = express();
    app.use(express.json());
    app.use(session({ secret: 'Synthetic patient workflow test', resave: false, saveUninitialized: false }));
    app.use('/api/auth', require('../routes/auth'));
    app.use('/api/patients', require('../routes/patients'));
    app.use('/api/visits', require('../routes/visits'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    delete require.cache[dbModule];

    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const setup = await request('auth/setup', 'POST', { username: 'Synthetic Identity Verifier', password: randomUUID() });
    assert.equal(setup.status, 201);
    cookie = setup.headers.get('set-cookie').split(';')[0];
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db?.close();
});

test('patient lookup separates exact ID, normalized literal name, and formatted phone searches', async () => {
    const patient = await ok('patients', 'POST', { name: 'Synthetic %_  Ágata', contact: '(555) 011-0200' }, 201);
    const other = await ok('patients', 'POST', { name: 'Synthetic ordinary person', contact: '555-011-0300' }, 201);
    assert.equal(patient.identifier, `LAB-${patient.id}`);
    assert.match(patient.identity_version, /^[a-f0-9]{64}$/);
    const search = q => ok(`patients?search=${encodeURIComponent(q)}`);
    assert.deepEqual((await search(patient.identifier.toLowerCase())).map(row => row.id), [patient.id]);
    assert.deepEqual((await search(`#${other.id}`)).map(row => row.id), [other.id]);
    assert.deepEqual((await search('%_')).map(row => row.id), [patient.id]);
    assert.deepEqual((await search('synthetic %_ áGATA')).map(row => row.id), [patient.id]);
    assert.deepEqual((await search('555 011-0200')).map(row => row.id), [patient.id]);
    assert.deepEqual(await search('LAB-99999999999999999999999999'), []);
    assert.match((await request(`patients/${patient.id}`)).headers.get('cache-control'), /no-store/);
});

test('duplicate review checks name or contact, stops stale acknowledgments, and keeps distinct records possible', async () => {
    const first = await ok('patients', 'POST', { name: 'Synthetic  Same Name', contact: '555-022-0200' }, 201);
    const phone = await ok('patients', 'POST', { name: 'Synthetic Family Member', contact: '555-022-0300' }, 201);
    const details = { name: 'synthetic same name', contact: '(555) 022 0300', age: 32 };
    const initial = await ok('patients/duplicates', 'POST', details);
    assert.deepEqual(initial.matches.map(row => row.id), [first.id, phone.id]);
    const count = () => db.prepare('SELECT count(*) AS n FROM patients').get().n;
    const beforeCount = count();
    const unreviewed = await ok('patients', 'POST', { ...details, check_duplicates: true }, 409);
    assert.equal(count(), beforeCount);
    assert.equal(unreviewed.review, initial.review);
    await ok(`patients/${phone.id}`, 'PUT', { age: 38 }, 200, true);
    const stale = await ok('patients', 'POST', { ...details, check_duplicates: true, duplicate_review: initial.review }, 409);
    assert.notEqual(stale.review, initial.review);
    assert.equal(count(), beforeCount);
    const separate = await ok('patients', 'POST', { ...details, check_duplicates: true, duplicate_review: stale.review }, 201);
    assert.notEqual(separate.id, first.id);
    assert.notEqual(separate.id, phone.id);
    assert.equal(count(), beforeCount + 1);

    const twin = { name: 'Synthetic simultaneous registration', check_duplicates: true };
    const parallel = await Promise.all([request('patients', 'POST', twin), request('patients', 'POST', twin)]);
    assert.deepEqual(parallel.map(row => row.status).sort(), [201, 409]);
    assert.equal(JSON.stringify(db.prepare('SELECT metadata_json FROM audit_events').all()).includes(details.name), false);
});

test('identity confirmation rejects stale profiles, preserves exact replay, and keeps historical demographics', async () => {
    const patient = await ok('patients', 'POST', { name: 'Synthetic Confirmed', age: 27, gender: 'Other' }, 201);
    const testId = Number(db.prepare('INSERT INTO tests (name,price) VALUES (?,?)').run('Synthetic Identity Panel', 12).lastInsertRowid);
    const input = { request_id: randomUUID(), patient_id: patient.id, patient_confirmation: patient.identity_version, test_ids: [testId], paid_amount: 12 };
    const visit = await ok('visits', 'POST', input, 201);
    const unauthenticated = await request(`patients/${patient.id}`, 'PUT', { age: 28 });
    assert.equal(unauthenticated.status, 401);
    const corrected = await ok(`patients/${patient.id}`, 'PUT', { age: 28 }, 200, true);
    assert.equal(corrected.identifier, patient.identifier);
    assert.notEqual(corrected.identity_version, patient.identity_version);
    const replayed = await ok('visits', 'POST', input);
    assert.equal(replayed.visitId, visit.visitId);
    assert.equal(replayed.replayed, true);
    const stale = await ok('visits', 'POST', { ...input, request_id: randomUUID() }, 409);
    assert.match(stale.error, /patient details changed/i);

    const recorded = db.prepare('SELECT patient_id, paid_amount FROM visits WHERE id = ?').get(visit.visitId);
    assert.equal(recorded.patient_id, patient.id);
    assert.equal(recorded.paid_amount, 12);
    assert.equal(db.prepare('SELECT age FROM visit_patient_history WHERE visit_id = ?').get(visit.visitId).age, 27);
    assert.equal(db.prepare('SELECT count(*) AS n FROM visits WHERE patient_id = ?').get(patient.id).n, 1);
});

test('patient edits distinguish omitted values from explicit null without changing historical visits', async () => {
    const patient = await ok('patients', 'POST', {
        name: 'Synthetic Nullable Patient', age: 41, gender: 'Female', contact: '555-044-0100',
    }, 201);
    const testId = Number(db.prepare('INSERT INTO tests (name, price) VALUES (?, ?)').run('Synthetic Nullable Panel', 9).lastInsertRowid);
    const visit = await ok('visits', 'POST', {
        request_id: randomUUID(), patient_id: patient.id, patient_confirmation: patient.identity_version,
        test_ids: [testId],
    }, 201);
    const renamed = await ok(`patients/${patient.id}`, 'PUT', { name: 'Synthetic Renamed Patient' }, 200, true);
    assert.equal(renamed.age, 41);
    assert.equal(renamed.gender, 'Female');
    assert.equal(renamed.contact, '555-044-0100');
    const cleared = await ok(`patients/${patient.id}`, 'PUT', { age: null, gender: null, contact: null }, 200, true);
    assert.equal(cleared.name, 'Synthetic Renamed Patient');
    assert.equal(cleared.age, null);
    assert.equal(cleared.gender, null);
    assert.equal(cleared.contact, null);
    assert.notEqual(cleared.identity_version, renamed.identity_version);
    const persisted = await ok(`patients/${patient.id}`, 'GET');
    assert.equal(persisted.age, null);
    assert.equal(persisted.gender, null);
    assert.equal(persisted.contact, null);
    const frozen = db.prepare('SELECT name, age, gender FROM visit_patient_history WHERE visit_id = ?').get(visit.visitId);
    assert.equal(frozen.name, 'Synthetic Nullable Patient');
    assert.equal(frozen.age, 41);
    assert.equal(frozen.gender, 'Female');
});
