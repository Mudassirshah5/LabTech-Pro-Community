'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { before, after, test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-audit-'));
let db, server, cookie;
const store = new session.MemoryStore();
const secret = 'Synthetic private password only';
const events = () => db.prepare('SELECT * FROM audit_events ORDER BY sequence').all();
const count = action => events().filter(e => e.action === action).length;
async function request(url, method = 'GET', body, admin = true) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${url}`, {
        method, headers: { 'Content-Type': 'application/json', ...(admin && cookie ? { Cookie: typeof admin === 'string' ? admin : cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get('set-cookie') };
}
async function ok(url, method, body, admin = true, expected = 200) {
    const response = await request(url, method, body, admin);
    assert.equal(response.status, expected, JSON.stringify(response));
    return response.body;
}
before(async () => {
    const schema = require('./fixtures/historical-schemas.json').find(r => r.commit === '4c2d210').sql;
    // Pre-audit database upgraded using the real startup migration, with history intact.
    const old = new DatabaseSync(path.join(root, 'lab.db'));
    old.exec(schema.split('-- Audit identities')[0]);
    old.exec("INSERT INTO patients(name) VALUES('Synthetic previous patient')");
    old.close();
    for (const file of ["index.js", "schema.sql", "structure.js", "migration-backup.js", "migrations.js", "defaults.js", "baseline-schema.json", "legacy-schema-hashes.json", "history-schema.json", "history-layouts.json", "time-schema.json", "time-layouts.json", "clinical-schema.json", "clinical-layouts.json", "review-schema.json", "review-layouts.json", "ledger-schema.json", "ledger-layouts.json", "search-schema.json", "search-layouts.json", "inventory-schema.json", "inventory-layouts.json"]) fs.copyFileSync(path.join(__dirname, '../db', file), path.join(root, file));
    db = require(path.join(root, 'index.js'));
    assert.equal(db.prepare('SELECT name FROM patients').get().name, 'Synthetic previous patient');
    assert.equal(events().length, 0);
    require.cache[require.resolve('../db')] = { loaded: true, exports: db };
    const app = express();
    app.use(express.json());
    app.use(session({ secret: 'Synthetic audit sessions', store, resave: false, saveUninitialized: false }));
    for (const route of ['auth', 'patients', 'visits', 'tests', 'users', 'report-settings', 'audit', 'reports', 'lab-clock']) app.use('/api/' + route, require('../routes/' + route));
    const options = require('../routes/options');
    app.use('/api/specimen-types', options.specimenTypesRouter);
    app.use('/api/referral-sources', options.referralSourcesRouter);
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: 'Synthetic request rejected' }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const setup = await request('auth/setup', 'POST', { username: 'Synthetic admin', password: secret });
    assert.equal(setup.status, 201);
    cookie = setup.cookie.split(';')[0];
    assert.equal(events()[0].action, 'admin.created');
    assert.equal(events()[0].actor_type, 'local_operator');
});
after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db?.close();
    fs.rmSync(root, { recursive: true, force: true });
});

test('clinical and financial successes, actor attribution, partial saves and idempotent retries', async () => {
    const patient = await ok('patients', 'POST', { name: 'Synthetic sensitive name', contact: 'Synthetic sensitive contact' }, false, 201);
    assert.equal(events().at(-1).actor_type, 'local_operator');
    await ok(`patients/${patient.id}`, 'PUT', { age: 25 });
    assert.equal(events().at(-1).admin_user_id, 1);
    const panel = await ok('tests', 'POST', { name: 'Synthetic audit panel', price: 100, parameters: [{ name: 'A' }, { name: 'B' }] }, true, 201);
    const creation = { request_id: randomUUID(), patient_id: patient.id, test_ids: [panel.id], paid_amount: 5 };
    const v = await ok('visits', 'POST', creation, false, 201);
    const prior = events().length;
    await ok('visits', 'POST', creation, false);
    assert.equal(events().length, prior);
    const payment = { request_id: randomUUID(), amount: 5 };
    await Promise.all([ok(`visits/${v.visitId}/pay`, 'POST', payment, false), ok(`visits/${v.visitId}/pay`, 'POST', payment, false)]);
    assert.equal(count('payment.collected'), 2);
    assert.equal(db.prepare('SELECT paid_amount FROM visits WHERE id=?').get(v.visitId).paid_amount, 10);
    await ok(`visits/${v.visitId}`, 'PATCH', { paid_amount: 12, discount: 2, reason: 'Synthetic billing correction' });
    assert.equal(count('payment.adjusted'), 1);
    assert.equal(count('discount.adjusted'), 1);
    const result = { results: [{ parameter_id: panel.parameters[0].id, value: 'Synthetic clinical value A' }] };
    assert.equal((await ok(`visits/${v.visitId}/results`, 'POST', result, false)).status, 'pending');
    const partialCount = events().length;
    await ok(`visits/${v.visitId}/results`, 'POST', result, false);
    assert.equal(events().length, partialCount);
    await ok(`visits/${v.visitId}/results`, 'POST', { results: [{ parameter_id: panel.parameters[1].id, value: 'Synthetic clinical value B' }] }, false);
    assert.equal(count('results.entered'), 2);
    assert.equal(count('visit.completed'), 1);
    await ok(`visits/${v.visitId}/void`, 'POST', {});
    const final = events().length;
    await ok(`visits/${v.visitId}/void`, 'POST', {});
    assert.equal(events().length, final);
    assert.equal((await request(`visits/${v.visitId}/pay`, 'POST', { request_id: randomUUID(), amount: 1 }, false)).status, 400);
    assert.equal((await request(`visits/${v.visitId}`, 'PATCH', { status: 'pending' })).status, 409);
    assert.equal((await request(`patients/${patient.id}`, 'PUT', { age: 30 }, false)).status, 401);
    assert.equal(events().length, final);
    const plain = await ok('tests', 'POST', { name: 'Synthetic empty panel', price: 10 }, true, 201);
    const manual = await ok('visits', 'POST', { patient_id: patient.id, test_ids: [plain.id] }, false, 201);
    await ok(`visits/${manual.visitId}`, 'PATCH', { status: 'completed' });
    assert.equal(events().at(-1).action, 'visit.status_changed');
    // Logging must not prevent an otherwise permitted repair of malformed legacy money.
    db.prepare('UPDATE visits SET discount=-1,paid_amount=-1 WHERE id=?').run(manual.visitId);
    db.prepare("INSERT INTO payment_ledger(visit_id,kind,delta_minor) VALUES (?,'opening_balance',-100)").run(manual.visitId);
    await ok(`visits/${manual.visitId}`, 'PATCH', { discount: 0, paid_amount: 0, reason: 'Synthetic legacy balance repair' });
    assert.equal(events().at(-1).metadata_json, '{"new_minor":0}');
});

test('completed and pending visits retain ordered definitions after catalog and patient changes', async () => {
    const patient = await ok('patients', 'POST', { name: 'Synthetic original', age: 31, gender: 'Other' }, false, 201);
    const panel = await ok('tests', 'POST', { name: 'Synthetic original panel', price: 80,
        parameters: [{ name: 'First', unit: 'unit A', normal_range: '1–2' }, { name: 'Second' }] }, true, 201);
    const order = () => ok('visits', 'POST', { request_id: randomUUID(), patient_id: patient.id,
        test_ids: [panel.id], discount: 5, paid_amount: 10 }, false, 201);
    const complete = await order();
    const pending = await order();
    const [first, second] = panel.parameters;
    const result = (id, parameters) => ok(`visits/${id}/results`, 'POST', {
        results: parameters.map(p => ({ parameter_id: p.id, value: 'Synthetic recorded value' })),
    }, false);
    await result(complete.visitId, [first, second]);
    await result(pending.visitId, [first]);
    const original = await ok(`visits/${complete.visitId}`);
    const updated = await ok(`tests/${panel.id}`, 'PUT', { name: 'Synthetic updated panel', price: 95,
        parameters: [{ name: 'Updated', unit: 'unit B', normal_range: '5–6' }] });
    await ok(`patients/${patient.id}`, 'PUT', { name: 'Synthetic corrected', age: 32 });
    assert.deepEqual(await ok(`visits/${complete.visitId}`), original);
    assert.deepEqual(original.tests[0].parameters.map(({ name, unit, normal_range }) => [name, unit, normal_range]),
        [['First', 'unit A', '1–2'], ['Second', null, null]]);
    assert.equal(original.historical_metadata_reconstructed, false);
    assert.equal(original.tests[0].price_at_time, 80);
    assert.equal(original.paid_amount, 10);
    assert.equal(original.discount, 5);
    assert.equal(original.patient.name, 'Synthetic original');
    assert.equal(original.patient.age, 31);
    assert.ok((await ok(`patients/${patient.id}/history`)).visits.every(v => v.tests[0] === panel.name));
    assert.equal((await result(pending.visitId, [])).status, 'pending');
    assert.equal((await request(`visits/${pending.visitId}/results`, 'POST', {
        results: [{ parameter_id: updated.parameters[0].id, value: 'Wrong definition' }],
    }, false)).status, 400);
    const later = await order();
    const latest = await ok(`visits/${later.visitId}`);
    assert.equal(latest.patient.name, 'Synthetic corrected');
    assert.equal(latest.tests[0].name, updated.name);
    assert.equal(latest.tests[0].price_at_time, 95);
    assert.equal(latest.tests[0].parameters[0].id, updated.parameters[0].id);
    db.exec("CREATE TRIGGER synthetic_retire_failure BEFORE INSERT ON audit_events WHEN NEW.action='test.retired' BEGIN SELECT RAISE(ABORT,'synthetic retirement audit failure'); END");
    try {
        assert.equal((await request(`tests/${panel.id}`, 'DELETE')).status, 500);
        assert.deepEqual(await ok(`tests/${panel.id}`), updated);
    } finally { db.exec('DROP TRIGGER synthetic_retire_failure'); }
    await ok(`tests/${panel.id}`, 'DELETE', undefined, true, 204);
    assert.equal((await request(`tests/${panel.id}`)).status, 404);
    assert.ok(!(await ok('tests/frequent')).some(t => t.id === panel.id));
    assert.equal((await request('visits', 'POST', { patient_id: patient.id, test_ids: [panel.id] }, false)).status, 400);
    assert.equal((await result(pending.visitId, [second])).status, 'completed');
    assert.deepEqual(await ok(`visits/${complete.visitId}`), original);
    assert.throws(() => db.prepare('DELETE FROM parameters WHERE id=?').run(second.id), /FOREIGN KEY/);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('typed results and demographic ranges use the definitions frozen at ordering', async () => {
    const patient = await ok('patients', 'POST', { name: 'Synthetic Phase 3 patient', age: 28, gender: 'Female' }, false, 201);
    const numeric = { name: 'Synthetic numeric', unit: 'synthetic-unit', result_type: 'numeric', normal_range: 'Generic legacy text',
        critical_low: 2.5, critical_unit: 'synthetic-unit',
        demographic_ranges: [{ gender: 'Female', age_unit: 'years', min_age: 18, max_age: 40, range: 'Synthetic range A' }] };
    const qualitative = { name: 'Synthetic qualitative', result_type: 'qualitative', allowed_values: ['Positive', 'Negative', '1'], critical_values: ['Negative'] };
    assert.equal((await request('tests', 'POST', { name: 'Synthetic invalid unit', price: 40, parameters: [{ ...numeric, critical_unit: 'wrong' }] })).status, 400);
    const panel = await ok('tests', 'POST', { name: 'Synthetic typed panel', price: 40, parameters: [numeric, qualitative] }, true, 201);
    const order = (patient_id, patient_confirmation) => ({ request_id: randomUUID(), patient_id, patient_confirmation, test_ids: [panel.id] });
    const firstBody = order(patient.id, patient.identity_version);
    const first = await ok('visits', 'POST', firstBody, false, 201);
    const [firstParam, secondParam] = panel.parameters;
    await ok(`patients/${patient.id}`, 'PUT', { age: 51 });
    assert.equal((await ok('visits', 'POST', firstBody, false)).visitId, first.visitId);
    assert.equal((await request('visits', 'POST', order(patient.id, patient.identity_version), false)).status, 409);
    await ok(`tests/${panel.id}`, 'PUT', { parameters: [{ ...numeric, critical_low: 1 }, { ...qualitative, allowed_values: ['Reactive'], critical_values: null }] });
    const current = await ok(`patients/${patient.id}`);
    const second = await ok('visits', 'POST', order(patient.id, current.identity_version), false, 201);
    const next = (await ok(`visits/${second.visitId}`)).tests[0].parameters;
    assert.equal(next[0].normal_range, null);
    assert.deepEqual(next[1].allowed_values, ['Reactive']);
    const frozen = (await ok(`visits/${first.visitId}`)).tests[0].parameters;
    assert.equal(frozen[0].normal_range, 'Synthetic range A');
    assert.deepEqual(frozen[1].allowed_values, ['Positive', 'Negative', '1']);
    const url = `visits/${first.visitId}/results`;
    for (const [id, value] of [[firstParam.id, '12 synthetic-unit'], [secondParam.id, 'Reactive'], [secondParam.id, 1]]) {
        assert.equal((await request(url, 'POST', { results: [{ parameter_id: id, value }] }, false)).status, 400);
    }
    await ok(url, 'POST', { results: [{ parameter_id: firstParam.id, value: '2.50' }, { parameter_id: secondParam.id, value: 'Negative' }] }, false);
    const results = (await ok(`visits/${first.visitId}`)).tests[0].parameters;
    assert.deepEqual(results.map(p => p.value), ['2.50', 'Negative']);
    assert.deepEqual(results.map(p => p.critical), ['Critical low', 'Critical result']);
});

test('administrative changes cover parameters, options, accounts, passwords, settings and authentication', async () => {
    const panel = await ok('tests', 'POST', { name: 'Synthetic removable panel', price: 5, parameters: [{ name: 'A' }] }, true, 201);
    await ok(`tests/${panel.id}`, 'PUT', { parameters: [{ name: 'B' }] });
    await ok(`tests/${panel.id}`, 'DELETE', undefined, true, 204);
    for (const table of ['specimen-types', 'referral-sources']) {
        const option = await ok(table, 'POST', { name: 'Synthetic option' }, true, 201);
        await ok(`${table}/${option.id}`, 'PUT', { name: 'Synthetic changed option' });
        await ok(`${table}/${option.id}`, 'DELETE');
    }
    const account = await ok('users', 'POST', { username: 'Synthetic removable user', password: secret });
    await ok(`users/${account.id}`, 'DELETE');
    const change = await request('users/me/password', 'PUT', { currentPassword: secret, newPassword: secret });
    assert.equal(change.status, 200);
    cookie = change.cookie.split(';')[0];
    await ok('report-settings', 'PUT', { lab_name: 'Synthetic private laboratory' });
    await ok('report-settings/reset', 'POST', {});
    await ok('auth/logout', 'POST', {});
    assert.equal((await request('audit')).status, 401);
    const login = await request('auth/login', 'POST', { username: 'Synthetic admin', password: secret });
    assert.equal(login.status, 200);
    cookie = login.cookie.split(';')[0];
    for (const name of ['test.updated', 'test.retired', 'parameter.created', 'parameter.retired', 'admin.deleted', 'admin.password_changed', 'auth.login', 'auth.logout', 'report_settings.updated', 'report_settings.reset', 'specimen_types.created', 'specimen_types.updated', 'specimen_types.deleted', 'referral_sources.created', 'referral_sources.updated', 'referral_sources.deleted']) assert.ok(count(name), name);
});

test('audit insertion failure rolls back single writes and multi-table transactions', async () => {
    const panel = await ok('tests', 'POST', { name: 'Synthetic rollback panel', price: 20, parameters: [{ name: 'A' }] }, true, 201);
    const patient = await ok('patients', 'POST', { name: 'Synthetic rollback patient' }, false, 201);
    const visit = await ok('visits', 'POST', { patient_id: patient.id, test_ids: [panel.id] }, false, 201);
    const account = await ok('users', 'POST', { username: 'Synthetic rollback user', password: secret });
    const option = await ok('specimen-types', 'POST', { name: 'Synthetic rollback option' }, true, 201);
    const tables = ['patients', 'tests', 'parameters', 'visits', 'visit_tests', 'results', 'payment_requests', 'payment_ledger', 'visit_creation_requests', 'pin_counters', 'visit_patient_history', 'visit_test_history', 'users', 'report_settings', 'specimen_types', 'referral_sources', 'audit_events'];
    const snapshot = () => JSON.stringify(tables.map(t => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
    const before = snapshot();
    db.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END;");
    try {
        for (const [url, method, body] of [
            ['patients', 'POST', { name: 'Must roll back' }], [`patients/${patient.id}`, 'PUT', { age: 40 }],
            ['tests', 'POST', { name: 'Must roll back', price: 5, parameters: [{ name: 'A' }] }],
            [`tests/${panel.id}`, 'PUT', { price: 12 }],
            ['visits', 'POST', { request_id: randomUUID(), patient_id: patient.id, test_ids: [panel.id], paid_amount: 1 }],
            [`visits/${visit.visitId}/results`, 'POST', { results: [{ parameter_id: panel.parameters[0].id, value: 'never saved' }] }],
            [`visits/${visit.visitId}/pay`, 'POST', { amount: 1, request_id: randomUUID() }],
            [`visits/${visit.visitId}`, 'PATCH', { discount: 1, paid_amount: 1, reason: 'Synthetic audit rollback' }],
            [`visits/${visit.visitId}/void`, 'POST', {}],
            ['users', 'POST', { username: 'Must roll back', password: secret }],
            [`users/${account.id}`, 'DELETE'], ['users/me/password', 'PUT', { currentPassword: secret, newPassword: 'Must roll back' }],
            ['report-settings', 'PUT', { lab_name: 'Must roll back' }], ['report-settings/reset', 'POST', {}],
            ['specimen-types', 'POST', { name: 'Must roll back' }], [`specimen-types/${option.id}`, 'PUT', { name: 'Must roll back' }], [`specimen-types/${option.id}`, 'DELETE'],
        ]) {
            assert.equal((await request(url, method, body)).status, 500, url);
            assert.equal(snapshot(), before, url);
        }
    } finally { db.exec('DROP TRIGGER synthetic_audit_failure'); }
    // Failure after a result audit insert must also roll that insert back.
    db.exec("CREATE TRIGGER synthetic_late_failure BEFORE INSERT ON audit_events WHEN NEW.action='visit.completed' BEGIN SELECT RAISE(ABORT, 'synthetic late failure'); END;");
    try {
        assert.equal((await request(`visits/${visit.visitId}/results`, 'POST', { results: [{ parameter_id: panel.parameters[0].id, value: 'never saved' }] })).status, 500);
        assert.equal(snapshot(), before);
    } finally { db.exec('DROP TRIGGER synthetic_late_failure'); }
});

test('timezone changes are authorized, audited and preserve historical reporting and PIN uniqueness', async () => {
    const time = require('../public/js/lab-time');
    assert.equal((await request('lab-clock', 'PUT', { timezone: 'Asia/Karachi' }, false)).status, 401);
    assert.equal((await request('lab-clock', 'PUT', { timezone: '+05:00' })).status, 400);
    const previous = (await ok('lab-clock')).timezone;
    assert.equal(previous, 'UTC');
    db.exec("CREATE TRIGGER synthetic_clock_failure BEFORE INSERT ON audit_events WHEN NEW.action='lab_clock.updated' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
    try {
        assert.equal((await request('lab-clock', 'PUT', { timezone: 'Asia/Karachi' })).status, 500);
        assert.equal((await ok('lab-clock')).timezone, previous);
    } finally { db.exec('DROP TRIGGER synthetic_clock_failure'); }
    const { today } = await ok('lab-clock', 'PUT', { timezone: 'Asia/Karachi' });
    const dayKey = today.slice(2).replaceAll('-', '');
    assert.deepEqual(JSON.parse(events().at(-1).metadata_json), { previous_zone: 'UTC', new_zone: 'Asia/Karachi' });

    const patient = await ok('patients', 'POST', { name: 'Synthetic timezone patient' }, false, 201);
    const panel = await ok('tests', 'POST', { name: 'Synthetic timezone panel', price: 20 }, true, 201);
    const stamp = time.dayStart(today, 'Asia/Karachi').toISOString();
    const insert = db.prepare(`INSERT INTO visits(patient_id,pin,created_at,business_date,total_amount,paid_amount,discount,status)
        VALUES(?,?,?,?,20,12,3,?)`);
    // An imported historical PIN can exist ahead of its recorded counter.
    const next = (db.prepare('SELECT counter FROM pin_counters WHERE day_key=?').get(dayKey)?.counter ?? 0) + 1;
    const occupied = dayKey + '-' + String(next).padStart(4, '0');
    insert.run(patient.id, occupied, stamp, today, 'voided');
    const historical = insert.run(patient.id, 'SYNTHETIC-LEGACY-CLOCK', stamp, time.addDays(today, -1), 'completed').lastInsertRowid;
    const post = () => ok('visits', 'POST', { request_id: randomUUID(), patient_id: patient.id, test_ids: [panel.id], paid_amount: 5 }, false, 201);
    const concurrent = await Promise.all([post(), post()]);
    assert.equal(new Set(concurrent.map(v => v.pin)).size, 2);
    assert.ok(concurrent.every(v => v.pin.startsWith(dayKey + '-') && v.pin !== occupied));
    for (const v of concurrent) {
        const row = await ok(`visits/${v.visitId}`);
        assert.equal(row.business_date, today);
        assert.equal(row.recorded_timezone, 'Asia/Karachi');
    }
    const query = `reports/earnings?start=${today}&end=${today}`;
    const before = await ok(query);
    assert.equal(before.range.netCollected, before.presets.today.net_collected);
    assert.ok(before.presets.thisWeek.total_visits >= before.presets.today.total_visits);
    assert.ok(before.presets.thisMonth.total_visits >= before.presets.today.total_visits);
    assert.ok(before.presets.thisYear.total_visits >= before.presets.thisMonth.total_visits);
    assert.equal(before.visits.some(v => v.id === historical), false);
    assert.ok(before.visits.some(v => v.id === concurrent[0].visitId));
    assert.equal((await request('reports/earnings?start=2027-01-01&end=2026-12-31')).status, 400);
    assert.equal((await request('reports/earnings?start=2026-02-29')).status, 400);
    await ok('lab-clock', 'PUT', { timezone: 'America/New_York' });
    const after = await ok(query);
    assert.deepEqual(after.range, before.range);
    assert.deepEqual(after.dailyBreakdown, before.dailyBreakdown);
    assert.deepEqual(after.visits, before.visits);

    // Spring DST makes this New York calendar day 23 hours long.
    const insertEvent = db.prepare(`INSERT INTO audit_events(event_id,occurred_at,action,actor_type,entity_type,entity_id,outcome,metadata_json)
        VALUES(?,?,'synthetic.clock','local_operator','synthetic','1','success','{}')`);
    for (const [id, instant] of [['before', '2026-03-08T04:59:59.999Z'], ['start', '2026-03-08T05:00:00.000Z'],
        ['inside', '2026-03-09T03:59:59.999Z'], ['end', '2026-03-09T04:00:00.000Z']]) insertEvent.run(id, instant);
    const audit = await ok('audit?from=2026-03-08&to=2026-03-08');
    assert.deepEqual(audit.events.filter(e => e.action === 'synthetic.clock').map(e => e.event_id).sort(), ['inside', 'start']);
    await ok('lab-clock', 'PUT', { timezone: previous });
});

test('authentication audit failure never grants access and logout still revokes access', async () => {
    const prior = events().length;
    db.exec("CREATE TRIGGER synthetic_auth_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic auth audit failure'); END");
    try {
        assert.equal((await request('auth/logout', 'POST', {})).status, 500);
        assert.equal((await request('audit')).status, 401);
        const denied = await request('auth/login', 'POST', { username: 'Synthetic admin', password: secret });
        assert.equal(denied.status, 500);
        if (denied.cookie) cookie = denied.cookie.split(';')[0];
        assert.equal((await request('audit')).status, 401);
        assert.equal(events().length, prior);
    } finally { db.exec('DROP TRIGGER synthetic_auth_failure'); }
    const login = await request('auth/login', 'POST', { username: 'Synthetic admin', password: secret });
    assert.equal(login.status, 200);
    cookie = login.cookie.split(';')[0];
    db.exec('BEGIN');
    assert.throws(() => db.transaction(() => {})());
    assert.equal(db.auditTransactionActive, false);
    db.exec('ROLLBACK');
});

test('clinical verification gates final reports and preserves attribution after access loss', async () => {
    const staff = await ok('users', 'POST', { username: 'Synthetic verifier', password: secret });
    const login = await request('auth/login', 'POST', { username: 'Synthetic verifier', password: secret }, false);
    assert.equal(login.status, 200);
    const verifier = login.cookie.split(';')[0];
    const patient = await ok('patients', 'POST', { name: 'Synthetic for review' }, false, 201);
    const panel = await ok('tests', 'POST', { name: 'Synthetic review panel', price: 10, parameters: [{ name: 'Value' }] }, true, 201);
    const { visitId } = await ok('visits', 'POST', { patient_id: patient.id, test_ids: [panel.id] }, false, 201);
    const url = `visits/${visitId}`;
    await ok(`${url}/results`, 'POST', { results: [{ parameter_id: panel.parameters[0].id, value: 'Original' }] }, false);
    const approve = { decision: 'approved', revision: 1, independent: true };
    assert.equal((await request(`${url}/final-report`, 'GET', undefined, false)).status, 409);
    assert.equal((await request(`${url}/review`, 'POST', approve, false)).status, 401);
    assert.equal((await request(`${url}/review`, 'POST', approve)).status, 403);
    const { setClinicalPermission } = require('../utils/clinical-access');
    setClinicalPermission(staff.id, 'Synthetic verifier', true);
    assert.ok((await ok('visits/clinical-queue', 'GET', undefined, verifier)).visits.some(item => item.id === visitId));
    assert.equal((await request(`${url}/review`, 'POST', { ...approve, decision: 'rejected' }, verifier)).status, 400);
    const attempts = await Promise.all([request(`${url}/review`, 'POST', approve, verifier), request(`${url}/review`, 'POST', approve, verifier)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    assert.equal(count('clinical.approved'), 1);
    setClinicalPermission(staff.id, 'Synthetic verifier', false);
    assert.equal((await request('visits/clinical-queue', 'GET', undefined, verifier)).status, 403);
    await ok(`users/${staff.id}`, 'DELETE');
    assert.equal((await request('visits/clinical-queue', 'GET', undefined, verifier)).status, 401);
    const report = await ok(`${url}/final-report`, 'GET', undefined, false);
    assert.equal(report.verification.name, 'Synthetic verifier');
    assert.equal(report.tests[0].parameters[0].value, 'Original');
});

test('clinical corrections and amendments retain immutable versions and require independent approval', async () => {
    const { setClinicalPermission } = require('../utils/clinical-access');
    const getStaff = async username => {
        const { id } = await ok('users', 'POST', { username, password: secret });
        setClinicalPermission(id, username, true);
        const login = await request('auth/login', 'POST', { username, password: secret }, false);
        assert.equal(login.status, 200);
        return login.cookie.split(';')[0];
    };
    const author = await getStaff('Synthetic revision author');
    const verifier = await getStaff('Synthetic revision verifier');
    const patient = await ok('patients', 'POST', { name: 'Synthetic revision patient' }, false, 201);
    const panel = await ok('tests', 'POST', { name: 'Synthetic revision panel', price: 10, parameters: [{ name: 'Value' }] }, true, 201);
    const parameter_id = panel.parameters[0].id;
    const { visitId } = await ok('visits', 'POST', { patient_id: patient.id, test_ids: [panel.id] }, false, 201);
    const url = `visits/${visitId}`;
    await ok(`${url}/results`, 'POST', { results: [{ parameter_id, value: 'Original' }] }, false);
    const decision = (revision, state = 'approved') => ({ revision, independent: true, decision: state, ...(state === 'rejected' ? { reason: 'Synthetic rejection' } : {}) });
    const change = (revision, value) => ({ revision, reason: 'Synthetic correction', results: [{ parameter_id, value }] });
    await ok(`${url}/review`, 'POST', decision(1, 'rejected'), verifier);
    assert.equal((await request(`${url}/final-report?revision=1`, 'GET', undefined, false)).status, 409);
    assert.equal((await request(`${url}/revise`, 'POST', change(1, 'Corrected'))).status, 403);
    await ok(`${url}/revise`, 'POST', change(1, 'Corrected'), author, 201);
    assert.equal((await request(`${url}/review`, 'POST', decision(2), author)).status, 403);
    await ok(`${url}/review`, 'POST', decision(2), verifier);
    const corrected = await ok(`${url}/final-report`, 'GET', undefined, false);
    assert.equal(corrected.amended, false);
    assert.equal(corrected.tests[0].parameters[0].value, 'Corrected');
    db.exec(`CREATE TRIGGER fail_revision_audit BEFORE INSERT ON audit_events WHEN NEW.action='clinical.revised'
        BEGIN SELECT RAISE(ABORT, 'synthetic revision failure'); END;`);
    try {
        assert.equal((await request(`${url}/revise`, 'POST', change(2, 'Amended'), author)).status, 500);
        assert.equal((await ok(`${url}/final-report`, 'GET', undefined, false)).revision, 2);
        assert.equal(db.prepare('SELECT count(*) AS n FROM clinical_revisions WHERE visit_id=?').get(visitId).n, 2);
    } finally { db.exec('DROP TRIGGER fail_revision_audit'); }
    assert.equal((await request(`${url}/revise`, 'POST', change(2, 'Corrected'), author)).status, 400);
    await ok(`${url}/revise`, 'POST', change(2, 'Amended'), author, 201);
    assert.equal((await request(`${url}/final-report`, 'GET', undefined, false)).status, 409);
    assert.equal((await ok(`${url}/final-report?revision=2`, 'GET', undefined, false)).historical_version, true);
    assert.equal((await request(`${url}/review`, 'POST', decision(3), author)).status, 403);
    await ok(`${url}/review`, 'POST', decision(3), verifier);
    const current = await ok(`${url}/final-report`, 'GET', undefined, false);
    assert.equal(current.amended, true);
    assert.equal(current.tests[0].parameters[0].value, 'Amended');
    assert.equal((await ok(`${url}/final-report?revision=2`, 'GET', undefined, false)).tests[0].parameters[0].value, 'Corrected');
    const { versions } = await ok(`${url}/clinical-history`, 'GET', undefined, verifier);
    assert.deepEqual(versions.map(row => [row.revision, row.values[0].value, row.decision]), [
        [3, 'Amended', 'approved'], [2, 'Corrected', 'approved'], [1, 'Original', 'rejected'],
    ]);
    assert.equal(versions[0].author_name, 'Synthetic revision author');
    assert.equal(versions[0].verifier_name, 'Synthetic revision verifier');
    assert.equal(versions[2].decision_reason, 'Synthetic rejection');
    assert.equal(db.prepare('SELECT value FROM results WHERE visit_id=?').get(visitId).value, 'Original');
    assert.throws(() => db.prepare('DELETE FROM clinical_revisions WHERE visit_id=?').run(visitId), /append-only/);
    await ok(`${url}/void`, 'POST', {});
    for (const reportPath of [`${url}/final-report`, `${url}/final-report?revision=2`, `${url}/final-report?revision=3`]) {
        const report = await request(reportPath, 'GET', undefined, false);
        assert.equal(report.status, 409);
        assert.equal(report.body.code, 'VISIT_VOIDED');
    }
    assert.deepEqual((await ok(`${url}/clinical-history`, 'GET', undefined, verifier)).versions, versions);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('history is append-only, minimal, admin-only, filtered and paginated', async () => {
    for (let i = 0; i < 55; i++) await ok('patients', 'POST', { name: 'Synthetic paging' }, false, 201);
    assert.equal((await request('audit', 'GET', undefined, false)).status, 401);
    const first = await ok('audit');
    const second = await ok('audit?page=2');
    assert.equal(first.events.length, 50);
    assert.ok(!first.events.some(a => second.events.some(b => a.event_id === b.event_id)));
    assert.equal(first.events[0].event_id, events().at(-1).event_id);
    const day = new Date().toISOString().slice(0, 10);
    const filtered = await ok(`audit?action=patient.created&from=${day}&to=${day}`);
    assert.ok(filtered.events.every(e => e.action === 'patient.created'));
    assert.equal((await ok('audit?to=2000-01-01')).total, 0);
    for (const q of ['page=0', 'page=-1', 'page=x', 'action=unknown', 'from=2026-02-30', 'from[]=x', 'from=2026-02-02&to=2026-01-01']) assert.equal((await request('audit?' + q)).status, 400, q);
    assert.throws(() => db.exec("UPDATE audit_events SET action='changed'"), /append-only/);
    assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);
    assert.throws(() => db.exec('INSERT OR REPLACE INTO audit_events SELECT * FROM audit_events LIMIT 1'), /append-only/);
    const all = JSON.stringify(events());
    for (const sensitive of [secret, 'Synthetic sensitive name', 'Synthetic sensitive contact', 'Synthetic clinical value', 'Synthetic private laboratory', 'password_hash']) assert.equal(all.includes(sensitive), false);
    const audit = require('../utils/audit');
    assert.throws(() => db.transaction(() => audit.append({}, 'patient.created', 1, { password: secret }))(), /metadata/);
    assert.throws(() => audit.append({}, 'patient.created', 1), /transaction/);
    const active = await new Promise((resolve, reject) => store.all((err, rows) => err ? reject(err) : resolve(rows)));
    for (const [id, value] of Object.entries(active)) {
        value.admin_last_active = Date.now() - 61000;
        await new Promise(resolve => store.set(id, value, resolve));
    }
    assert.equal((await request('audit')).status, 401);
    const login = await request('auth/login', 'POST', { username: 'Synthetic admin', password: secret });
    assert.equal(login.status, 200);
    cookie = login.cookie.split(';')[0];
    db.prepare('DELETE FROM users WHERE id=1').run();
    assert.equal((await request('audit')).status, 401);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
