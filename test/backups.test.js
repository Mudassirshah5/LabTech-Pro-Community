'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite = require('node:sqlite');
const { runBackup, snapshot, verify } = require('../utils/backup-worker');
const DAY = 86400000;

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-backup-test-'));
    const directory = path.join(root, 'backups');
    fs.mkdirSync(path.join(root, 'db'));
    const source = path.join(root, 'db', 'lab.db');
    const db = new sqlite.DatabaseSync(source);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA foreign_keys=ON;');
    db.exec(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
    t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
    const files = () => fs.readdirSync(directory).filter(name => /^labtech-\d.*\.sqlite$/.test(name)).map(name => path.join(directory, name)).sort();
    return { root, db, source, directory, files };
}

test('fresh backup, existing WAL data, restart reuse and scheduled replacement', async t => {
    const { root, db, source, files } = fixture(t);
    const now = Date.now();
    assert.equal((await runBackup(root, { now })).count, 1);
    const first = files()[0];
    db.exec(`INSERT INTO patients(name) VALUES ('Synthetic');
        INSERT INTO tests(name,price) VALUES ('Synthetic panel',10);
        INSERT INTO parameters(test_id,name) VALUES (1,'Marker');
        INSERT INTO visits(patient_id,pin,total_amount,paid_amount) VALUES (1,'SYN',10,5);
        INSERT INTO visit_tests(visit_id,test_id,price_at_time) VALUES (1,1,10);
        INSERT INTO results(visit_id,parameter_id,value) VALUES (1,1,'Synthetic');
        INSERT INTO payment_requests VALUES ('synthetic-request',1,500);`);
    assert.ok(fs.statSync(source + '-wal').size > 0);
    assert.equal((await runBackup(root, { now: now + DAY - 1 })).lastSuccess, now);
    db.exec("BEGIN; INSERT INTO patients(name) VALUES ('Uncommitted')");
    const result = await runBackup(root, { now: now + DAY });
    db.exec('COMMIT');
    assert.equal(result.count, 2);
    const second = files().find(file => file !== first);
    verify(second);
    const copy = new sqlite.DatabaseSync(second, { readOnly: true });
    try {
        for (const table of ['patients', 'visits', 'visit_tests', 'results', 'payment_requests']) {
            assert.equal(copy.prepare('SELECT count(*) AS n FROM ' + table).get().n, 1);
        }
        assert.equal(copy.prepare('SELECT paid_amount FROM visits').get().paid_amount, 5);
        assert.equal(copy.prepare('SELECT value FROM results').get().value, 'Synthetic');
        assert.equal(copy.prepare('SELECT amount_minor FROM payment_requests').get().amount_minor, 500);
    } finally { copy.close(); }
    assert.equal(db.prepare('SELECT count(*) AS n FROM patients').get().n, 2);
    const fallback = path.join(root, 'fallback.sqlite');
    await snapshot(source, fallback, null);
    verify(fallback);
});

test('verification rejects corruption, missing tables and broken foreign keys', async t => {
    const { root, db, files } = fixture(t);
    const file = path.join(root, 'broken.sqlite');
    fs.writeFileSync(file, 'invalid');
    assert.throws(() => verify(file));
    const missing = path.join(root, 'missing.sqlite');
    const empty = new sqlite.DatabaseSync(missing);
    empty.exec('CREATE TABLE sample(id INTEGER)');
    empty.close();
    assert.throws(() => verify(missing));
    db.exec("PRAGMA foreign_keys=OFF; INSERT INTO results VALUES(1,123,456,'synthetic')");
    assert.equal((await runBackup(root)).failed, true);
    assert.equal(files().length, 0);
});

test('a mismatched catalog timestamp cannot make an older backup look current', async t => {
    const { root, directory, files } = fixture(t);
    const now = Date.now();
    await runBackup(root, { now });
    const first = files()[0];
    const catalog = new sqlite.DatabaseSync(path.join(directory, 'labtech-backups.sqlite'));
    try { catalog.prepare('UPDATE snapshots SET created=?').run(now + DAY); }
    finally { catalog.close(); }
    const result = await runBackup(root, { now: now + DAY });
    assert.equal(result.lastSuccess, now + DAY);
    assert.equal(result.lastName, path.basename(files()[1]));
    assert.equal(result.count, 1);
    assert.equal(result.unverified, 1);
    assert.equal(files().length, 2);
    verify(first);
});

test('retention verifies ownership and keeps 14 valid replacements', async t => {
    const { root, files, directory } = fixture(t);
    const start = Date.now();
    for (let i = 0; i < 14; i++) assert.equal((await runBackup(root, { now: start + DAY * i })).count, i + 1);
    const [changed, oldestValid] = files();
    fs.writeFileSync(changed, 'External replacement');
    const unrelated = path.join(directory, 'labtech-2030-01-01T00-00-00.000Z-00000000-0000-0000-0000-000000000000.sqlite');
    fs.copyFileSync(oldestValid, unrelated);
    for (let i = 14; i < 16; i++) assert.equal((await runBackup(root, { now: start + DAY * i })).count, 14);
    assert.equal(fs.existsSync(oldestValid), false);
    assert.equal(fs.readFileSync(changed, 'utf8'), 'External replacement');
    verify(unrelated);
});

test('failed and overlapping jobs preserve the prior backup and clean owned partials', async t => {
    const { root, source, files, directory } = fixture(t);
    const now = Date.now();
    await runBackup(root, { now });
    const original = files();
    const due = now + DAY;
    for (const code of ['ENOSPC', 'EACCES']) {
        const result = await runBackup(root, { now: due, create: async (_, file) => {
            fs.writeFileSync(file, 'partial');
            throw Object.assign(new Error('synthetic'), { code });
        } });
        assert.equal(result.failed, true);
        assert.equal(result.count, 1);
        assert.deepEqual(files(), original);
        assert.equal(fs.readdirSync(directory).some(file => file.endsWith('.partial')), false);
    }
    const result = await runBackup(root, { now: due, create: async (_, file) => {
        const overlapping = await runBackup(root, { now: due });
        assert.equal(overlapping.failed, true);
        await snapshot(source, file);
    } });
    assert.equal(result.count, 2);
    assert.equal(result.lastFailure.time, due);
});

test('invalid directory is reported without affecting the live database', async t => {
    const { root, db, directory } = fixture(t);
    fs.writeFileSync(directory, 'unrelated');
    assert.equal((await runBackup(root)).failed, true);
    assert.equal(fs.readFileSync(directory, 'utf8'), 'unrelated');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('a briefly locked backup catalog waits before opening its write transaction', async t => {
    const { Worker } = require('node:worker_threads');
    const { once } = require('node:events');
    const { root, directory, files } = fixture(t);
    const now = Date.now();
    await runBackup(root, { now });
    const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        const { DatabaseSync } = require('node:sqlite');
        const catalog = new DatabaseSync(workerData);
        catalog.exec('BEGIN EXCLUSIVE');
        parentPort.postMessage('locked');
        setTimeout(() => { catalog.exec('ROLLBACK'); catalog.close(); }, 800);
    `, { eval: true, workerData: path.join(directory, 'labtech-backups.sqlite') });
    const exited = once(worker, 'exit');
    let result;
    try {
        await once(worker, 'message', { signal: AbortSignal.timeout(10000) });
        result = await runBackup(root, { now: now + DAY });
    } finally { await exited; }
    assert.equal(result.count, 2);
    assert.equal(result.failed, undefined);
    assert.equal(files().length, 2);
    for (const file of files()) verify(file);
});

test('terminating a process during SQLite backup leaves the previous snapshot usable and unlocks restart', async t => {
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const { root, db, files } = fixture(t);
    const now = Date.now();
    assert.equal((await runBackup(root, { now })).count, 1);
    const prior = files();
    const due = now + DAY;
    // Pause the child after it has created its private temporary file, before publication.
    const code = `
        const { runBackup, snapshot } = require(process.argv[1]);
        runBackup(process.argv[2], { now: Number(process.argv[3]), create: async (source, file) => {
            await snapshot(source, file);
            process.send('temporary snapshot ready');
            setInterval(() => {}, 1000);
            await new Promise(() => {});
        } });
    `;
    const child = spawn(process.execPath, ['-e', code, require.resolve('../utils/backup-worker'), root, String(due)], {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    const exited = once(child, 'exit');
    try {
        await once(child, 'message', { signal: AbortSignal.timeout(10000) });
        db.prepare('INSERT INTO patients(name) VALUES (?)').run('Synthetic concurrent writer');
    } finally {
        child.kill();
        await exited;
    }
    assert.deepEqual(files(), prior);
    verify(prior[0]);
    assert.equal((await runBackup(root, { now: due })).count, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM patients').get().n, 1);
});

test('committed writes during online page copying retain transactional pairs', { skip: typeof sqlite.backup !== 'function' }, async t => {
    const { root, db, files } = fixture(t);
    db.exec("INSERT INTO patients(name) VALUES ('Before snapshot'); CREATE TABLE extra_pages(data BLOB); INSERT INTO extra_pages VALUES (zeroblob(524288))");
    let wrote = false;
    const outcome = await runBackup(root, { create: (source, file) => snapshot(source, file, (reader, target) =>
        sqlite.backup(reader, target, { rate: 1, progress() {
            if (wrote) return;
            db.exec("BEGIN; INSERT INTO patients(name) VALUES ('During snapshot'); INSERT INTO visits(patient_id,pin) VALUES (2,'SYN-WAL'); COMMIT");
            wrote = true;
        } })) });
    assert.equal(wrote, true);
    assert.equal(outcome.count, 1);
    const copy = new sqlite.DatabaseSync(files()[0], { readOnly: true });
    try {
        const before = copy.prepare('SELECT COUNT(*) AS n FROM patients WHERE id=1').get().n;
        const during = copy.prepare('SELECT COUNT(*) AS n FROM patients WHERE id=2').get().n;
        assert.equal(before, 1);
        assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM visits WHERE patient_id=2').get().n, during);
        assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { copy.close(); }
});
