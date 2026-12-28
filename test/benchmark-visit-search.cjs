'use strict';

const assert = require('node:assert/strict');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../db/migrations');
const { schema } = require('../db/search-schema.json');
const { timestampKey } = require('../utils/record-pages');

const indexNames = [...schema.matchAll(/CREATE INDEX (\w+)/g)].map(match => match[1]);
const indexedTime = timestampKey('v.created_at');
const whereRecent = 'FROM visits v JOIN visit_patient_history p ON p.visit_id = v.id';

function timings(work, samples = 40) {
    for (let i = 0; i < 5; i++) work();
    const measurements = [];
    for (let i = 0; i < samples; i++) {
        const start = performance.now();
        work();
        measurements.push(performance.now() - start);
    }
    measurements.sort((a, b) => a - b);
    return { median_ms: Number(measurements[Math.floor(samples / 2)].toFixed(3)),
        p95_ms: Number(measurements[Math.ceil(samples * 0.95) - 1].toFixed(3)) };
}

function fixture(size) {
    const db = new DatabaseSync(':memory:');
    migrate(db, { fresh: true });
    db.exec(indexNames.map(name => `DROP INDEX IF EXISTS ${name};`).join(''));
    const patientCount = Math.max(1, Math.floor(size / 10));
    const insertPatient = db.prepare('INSERT INTO patients(name,created_at) VALUES(?,?)');
    const insertVisit = db.prepare(`INSERT INTO visits (patient_id,pin,created_at,business_date,status,total_amount,paid_amount)
        VALUES(?,?,?,?,?,100,50)`);
    db.exec('BEGIN');
    try {
        for (let i = 0; i < patientCount; i++) insertPatient.run(`Synthetic patient ${i + 1}`, '2024-01-01 00:00:00');
        const tests = Array.from({ length: 3 }, (_, i) => db.prepare('INSERT INTO tests(name,price) VALUES(?,?)')
            .run(`Synthetic performance panel ${i}`, 10).lastInsertRowid);
        const order = db.prepare('INSERT INTO visit_tests(visit_id,test_id,price_at_time) VALUES(?,?,10)');
        for (let i = 0; i < size; i++) {
            const stamp = new Date(Date.UTC(2025, 0, 1) + Math.floor(i / 4) * 3600000).toISOString();
            const day = stamp.slice(0, 10);
            const pin = `${day.slice(2).replaceAll('-', '')}-${String(i % 96 + 1).padStart(4, '0')}`;
            const status = i % 10 === 0 ? 'pending' : i % 10 === 1 ? 'voided' : 'completed';
            const { lastInsertRowid } = insertVisit.run(i % patientCount + 1, pin, stamp, day, status);
            for (const test of tests) order.run(lastInsertRowid, test);
        }
        db.exec('COMMIT; ANALYZE');
        return db;
    } catch (err) {
        db.close();
        throw err;
    }
}

function benchmark(dataset) {
    const db = fixture(dataset);
    try {
        const module = require.resolve('../db');
        require.cache[module] = { loaded: true, exports: db };
        delete require.cache[require.resolve('../utils/visit-list')];
        delete require.cache[require.resolve('../utils/lab-clock')];
        const { listVisits } = require('../utils/visit-list');
        const oldQuery = db.prepare(`SELECT v.*,p.name AS patient_name ${whereRecent} ORDER BY v.created_at DESC LIMIT 25`);
        const oldNames = db.prepare(`SELECT h.name FROM visit_tests vt JOIN visit_test_history h ON h.visit_test_id = vt.id
            WHERE vt.visit_id = ? ORDER BY vt.id`);
        const old = timings(() => oldQuery.all().map(row => ({ ...row, tests: oldNames.all(row.id).map(test => test.name) })));
        const noSearchIndexes = timings(() => listVisits({}, { size: 25 }));
        const withoutPlan = db.prepare(`EXPLAIN QUERY PLAN SELECT v.id ${whereRecent} ORDER BY ${indexedTime} DESC,v.id DESC LIMIT 25`)
            .all().map(row => row.detail);
        db.exec(schema + ' ANALYZE');
        const size = { size: 25 };
        const recent = timings(() => listVisits({}, size));
        const pending = timings(() => listVisits({ status: 'pending', sort: 'oldest' }, size));
        const oldest = db.prepare(`SELECT pin, ${indexedTime} AS stamp FROM visits v WHERE id=1`).get();
        assert.equal(listVisits({ search: oldest.pin }, size).length, 1);
        const pin = timings(() => listVisits({ search: oldest.pin }, size));
        const history = timings(() => listVisits({ patient_id: '1' }, size));
        const recordedDay = timings(() => listVisits({ start: '2025-01-01', end: '2025-01-02' }, size));
        const partial = timings(() => listVisits({ search: 'Synthetic patient 1' }, size));
        const deepAnchor = db.prepare(`SELECT id, ${indexedTime} AS stamp FROM visits v WHERE id=?`).get(Math.floor(dataset / 10));
        const deep = timings(() => listVisits({}, { ...size, after: [deepAnchor.stamp, deepAnchor.id] }));
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        const explain = (sql, ...values) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...values).map(row => row.detail);
        return {
            dataset, old_recent25: old, new_without_indexes: noSearchIndexes, recent25: recent, oldest_pending25: pending,
            historical_exact_pin: pin, patient_history25: history, recorded_day25: recordedDay, partial_name25: partial, deep_page25: deep,
            plans: {
                without_indexes: withoutPlan,
                recent: explain(`SELECT v.id ${whereRecent} ORDER BY ${indexedTime} DESC,v.id DESC LIMIT 25`),
                pending: explain(`SELECT v.id ${whereRecent} WHERE v.status='pending' ORDER BY ${indexedTime},v.id LIMIT 25`),
                historical_exact_pin: explain(`SELECT v.id ${whereRecent} WHERE v.pin=?`, oldest.pin),
                recorded_day: explain(`SELECT v.id ${whereRecent} WHERE COALESCE(v.business_date,date(v.created_at)) >= ?
                    AND COALESCE(v.business_date,date(v.created_at)) <= ? ORDER BY ${indexedTime} DESC,v.id DESC LIMIT 25`,
                    '2025-01-01','2025-01-02'),
            },
        };
    } finally { db.close(); }
}

const suppliedSizes = process.argv.slice(2).map(Number);
const sizes = suppliedSizes.length ? suppliedSizes : [1000, 10000, 100000];
assert.ok(sizes.every(value => Number.isSafeInteger(value) && value >= 100 && value <= 1000000));
console.log(JSON.stringify({
    computer: { cpu: os.cpus()[0]?.model, logical_cpus: os.availableParallelism(), ram_gib: +(os.totalmem() / 2 ** 30).toFixed(1),
        platform: `${os.platform()} ${os.release()}`, node: process.version, sqlite: process.versions.sqlite },
    setup: 'In-memory SQLite; 10 visits per synthetic patient, 3 test snapshots per visit, 5 warmups, 40 samples per case. No HTTP or rendering time.',
    datasets: sizes.map(benchmark),
}, null, 2));
