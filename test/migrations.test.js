'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { migrate, validateHistory, migrations } = require('../db/migrations');
const { fingerprint, structure } = require('../db/structure');
const { backupBeforeMigration, digest, integrity } = require('../db/migration-backup');
const revisions = require('./fixtures/historical-schemas.json');
const catalog = require('../db/legacy-schema-hashes.json');

function fixture(t, revision = null) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-migration-'));
    const file = path.join(root, 'lab.db');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON');
    if (revision) db.exec(revision.sql);
    t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
    return { root, file, db };
}
function applyHistorical(db, i) {
    db.exec(revisions[i].sql);
    for (const [minimum, table, column, type] of [
        [2, 'visits', 'referred_by', 'TEXT'], [2, 'visits', 'specimen', 'TEXT'],
        [5, 'tests', 'default_specimen_id', 'INTEGER REFERENCES specimen_types(id)'],
        [6, 'tests', 'times_ordered', 'INTEGER NOT NULL DEFAULT 0'],
    ]) if (i >= minimum && !db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
function seed(db) {
    db.exec(`INSERT INTO patients(name,age,gender,contact) VALUES('Synthetic migration patient',35,'Other','Synthetic contact');
        INSERT INTO tests(name,price) VALUES('Synthetic panel',100);
        INSERT INTO parameters(test_id,name,unit,normal_range) VALUES(1,'Synthetic marker','unit','synthetic range');
        INSERT INTO visits(patient_id,pin,discount,total_amount,paid_amount,status) VALUES(1,'SYNTHETIC',10,90,40,'completed');
        INSERT INTO visit_tests(visit_id,test_id,price_at_time) VALUES(1,1,100);
        INSERT INTO results(visit_id,parameter_id,value) VALUES(1,1,'Synthetic result');
        INSERT INTO pin_counters VALUES('261209',12);`);
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r => r.name);
    if (tables.includes('users')) db.exec("INSERT INTO users(username,password_hash) VALUES('Synthetic admin','synthetic hash preserved')");
    if (tables.includes('report_settings')) db.exec(`INSERT INTO report_settings(id,settings_json) VALUES(1,'{"lab_name":"Synthetic custom lab","logo_url":"/img/logo-synthetic.png"}')`);
    if (tables.includes('payment_requests')) db.exec("INSERT INTO payment_requests VALUES('synthetic-payment',1,4000)");
    if (tables.includes('visit_creation_requests')) db.exec("INSERT INTO visit_creation_requests VALUES('synthetic-creation','synthetic-digest',1)");
    if (tables.includes('audit_events')) db.exec(`INSERT INTO audit_events(event_id,occurred_at,action,actor_type,admin_user_id,entity_type,entity_id,outcome,metadata_json)
        VALUES('synthetic-old-audit','2026-01-01T00:00:00.000Z','payment.collected','admin',1,'visit','1','success','{"amount_minor":4000}')`);
}
function records(db) {
    return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(({ name }) => ({
        name, columns: db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name), rows: db.prepare(`SELECT * FROM ${name}`).all(),
    }));
}
function preserved(db, original) {
    for (const table of original) assert.deepEqual(db.prepare(`SELECT ${table.columns.join(',')} FROM ${table.name}`).all(), table.rows, table.name);
}

test('fresh initialization and repeat startup: complete history, defaults once and no backups', t => {
    const { db, root, file } = fixture(t);
    assert.equal(migrate(db, { file, fresh: true }).version, 9);
    assert.equal(validateHistory(db), 9);
    assert.deepEqual(db.prepare('SELECT version,name FROM schema_migrations ORDER BY version').all().map(r => ({ ...r })), migrations.map(({ version, name }) => ({ version, name })));
    assert.equal(db.prepare('SELECT count(*) n FROM specimen_types').get().n, 5);
    db.exec('DELETE FROM specimen_types; DELETE FROM referral_sources; DELETE FROM report_settings');
    const before = records(db);
    assert.equal(migrate(db, { file }).migrated, false);
    preserved(db, before);
    assert.equal(fs.existsSync(path.join(root, 'migration-backups')), false);
});

test('all 27 Git-reconstructed layouts preserve existing records and receive verified snapshots', t => {
    const layouts = new Map();
    for (let mask = 1; mask < (1 << revisions.length); mask++) {
        const db = new DatabaseSync(':memory:');
        const steps = [];
        for (let i = 0; i < revisions.length; i++) if (mask & (1 << i)) { applyHistorical(db, i); steps.push(i); }
        layouts.set(fingerprint(db), steps);
        db.close();
    }
    assert.deepEqual([...layouts.keys()].sort(), Object.keys(catalog.recognized).sort());
    assert.equal(layouts.size, 27);
    for (const steps of layouts.values()) {
        const { db, file, root } = fixture(t);
        for (const i of steps) applyHistorical(db, i);
        seed(db);
        const original = records(db), oldShape = fingerprint(db);
        const result = migrate(db, { file });
        preserved(db, original);
        assert.equal(validateHistory(db), 9);
        const copy = new DatabaseSync(result.backupFile, { readOnly: true });
        try { preserved(copy, original); assert.equal(fingerprint(copy), oldShape); integrity(copy); }
        finally { copy.close(); }
        const receipt = JSON.parse(fs.readFileSync(result.backupFile + '.json', 'utf8'));
        assert.equal(receipt.sha256, digest(result.backupFile));
        const backups = fs.readdirSync(path.join(root, 'migration-backups'));
        migrate(db, { file });
        assert.deepEqual(fs.readdirSync(path.join(root, 'migration-backups')), backups);
        assert.equal(db.prepare('SELECT count(*) n FROM specimen_types').get().n, 0);
    }
});

test('pre-migration snapshot includes WAL and remains outside daily retention', async t => {
    const { db, file, root } = fixture(t, revisions.at(-1));
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    seed(db);
    assert.ok(fs.statSync(file + '-wal').size > 0);
    const result = migrate(db, { file });
    const copy = new DatabaseSync(result.backupFile, { readOnly: true });
    try { assert.equal(copy.prepare('SELECT paid_amount FROM visits').get().paid_amount, 40); integrity(copy); }
    finally { copy.close(); }
    for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(fs.existsSync(result.backupFile + suffix), false);
    // The retention engine only owns its own cataloged directory; snapshot names
    // and directory are intentionally distinct, and metadata stays with the copy.
    assert.ok(path.dirname(result.backupFile).endsWith('migration-backups'));
    assert.equal(require('../utils/backup-worker').managedName.test(path.basename(result.backupFile)), false);
});

test('backup failure and migration failure roll back metadata and business structure', t => {
    const { db, file, root } = fixture(t, revisions[0]);
    seed(db);
    const shape = fingerprint(db), original = records(db);
    fs.writeFileSync(path.join(root, 'migration-backups'), 'Synthetic occupied destination');
    assert.throws(() => migrate(db, { file }), /backup.*failed/);
    preserved(db, original); assert.equal(fingerprint(db), shape);
    // Remove only this test-created file, inside its unique synthetic directory.
    fs.unlinkSync(path.join(root, 'migration-backups'));
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
        if (sql.startsWith('INSERT INTO schema_migrations')) throw new Error('Synthetic history write failure');
        return prepare(sql);
    };
    assert.throws(() => migrate(db, { file }), /migration 1.*failed/);
    db.prepare = prepare;
    preserved(db, original); assert.equal(fingerprint(db), shape);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
    assert.equal(fs.readdirSync(path.join(root, 'migration-backups')).length, 2);
    assert.equal(migrate(db, { file }).version, 9);
});

test('unknown schemas, damaged input, future versions and inconsistent histories fail closed', t => {
    for (const alteration of [
        'PRAGMA user_version=99', 'DELETE FROM schema_migrations WHERE version=1',
        'DELETE FROM schema_migrations', 'DROP TABLE schema_migrations',
        "UPDATE schema_migrations SET checksum='changed' WHERE version=1",
        "UPDATE schema_migrations SET name='changed' WHERE version=1",
        "UPDATE schema_migrations SET applied_at='invalid' WHERE version=1",
        'ALTER TABLE patients ADD COLUMN unknown TEXT', 'DROP TRIGGER audit_no_delete',
    ]) {
        const { db, file } = fixture(t);
        migrate(db, { file, fresh: true }); db.exec(alteration);
        const before = records(db), shape = fingerprint(db);
        assert.throws(() => migrate(db, { file }), /failed/);
        preserved(db, before); assert.equal(fingerprint(db), shape);
    }
    const { db, file } = fixture(t, revisions[0]);
    db.exec('CREATE TABLE unknown(value TEXT)');
    assert.throws(() => migrate(db, { file }), /Unrecognized/);
    const empty = fixture(t);
    assert.throws(() => migrate(empty.db, { file: empty.file }), /Unrecognized/);
    const broken = fixture(t, revisions.at(-1));
    broken.db.exec("PRAGMA foreign_keys=OFF; INSERT INTO visits(patient_id,pin) VALUES(999,'ORPHAN')");
    assert.throws(() => migrate(broken.db, { file: broken.file }), /integrity/);
});

test('legacy logo migration is exact, once-only, and malformed settings stop the upgrade', t => {
    for (const logo of ['/img/logo.png', '/img/logo-custom.png']) {
        const { db, file } = fixture(t, revisions.at(-1));
        const settings = { lab_name: 'Synthetic customization', logo_url: logo, signatures: [{ name: 'Synthetic staff' }] };
        db.prepare('INSERT INTO report_settings(id,settings_json) VALUES(1,?)').run(JSON.stringify(settings));
        migrate(db, { file });
        const actual = JSON.parse(db.prepare('SELECT settings_json FROM report_settings').get().settings_json);
        assert.deepEqual(actual, { ...settings, logo_url: logo === '/img/logo.png' ? '/img/lab-tech-pro-logo.png' : logo });
        const before = records(db); migrate(db, { file }); preserved(db, before);
    }
    const { db, file } = fixture(t, revisions.at(-1));
    db.exec("INSERT INTO report_settings(id,settings_json) VALUES(1,'broken JSON')");
    const shape = fingerprint(db);
    assert.throws(() => migrate(db, { file }), /migration 2.*malformed/);
    assert.equal(fingerprint(db), shape);
});

test('a pending sequential migration runs once and verified-backup failures block it', t => {
    const { db, file } = fixture(t);
    const baseline = require('../db/baseline-schema.json');
    db.exec(baseline.sql + baseline.metadata);
    const first = migrations[0];
    db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(first.version, first.name, first.checksum, new Date().toISOString());
    db.exec('PRAGMA user_version=1');
    const before = records(db);
    for (const code of ['ENOSPC', 'EACCES']) {
        assert.throws(() => migrate(db, { file, backup() { throw Object.assign(new Error('Synthetic storage failure'), { code }); } }), /backup.*failed/);
        preserved(db, before);
    }
    // Simulate corruption of the newly written private snapshot, before its
    // independent verification. The source handle and source bytes are untouched.
    const originalPrepare = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (sql) {
        const stmt = originalPrepare.call(this, sql);
        if (sql === 'VACUUM INTO ?') return { run(target) { stmt.run(target); fs.writeFileSync(target, 'Synthetic corrupt snapshot'); } };
        return stmt;
    };
    try { assert.throws(() => migrate(db, { file }), /backup.*failed/); }
    finally { DatabaseSync.prototype.prepare = originalPrepare; }
    preserved(db, before);
    const result = migrate(db, { file });
    assert.equal(result.version, 9);
    assert.equal(db.prepare('SELECT count(*) n FROM schema_migrations').get().n, 9);
    assert.equal(db.prepare('SELECT applied_at FROM schema_migrations WHERE version=1').get().applied_at, before.find(t => t.name === 'schema_migrations').rows[0].applied_at);
});

test('Fix 10 upgrade preserves evidence and rolls back snapshots when history recording fails', t => {
    const { db, file } = fixture(t, revisions.at(-1));
    db.exec(require('../db/baseline-schema.json').metadata);
    for (const m of migrations.slice(0, 2)) db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
        .run(m.version, m.name, m.checksum, '2026-01-01T00:00:00.000Z');
    db.exec('PRAGMA user_version=2');
    seed(db);
    const before = records(db);
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
        if (sql.startsWith('INSERT INTO schema_migrations')) throw new Error('Synthetic interruption before history commit');
        return prepare(sql);
    };
    assert.throws(() => migrate(db, { file }), /migration 3.*Synthetic interruption/);
    db.prepare = prepare;
    assert.equal(validateHistory(db), 2);
    assert.deepEqual(records(db), before);
    const { backupFile } = migrate(db, { file });
    preserved(db, before.filter(t => t.name !== 'schema_migrations'));
    assert.equal(db.prepare('SELECT reconstructed FROM visit_patient_history').get().reconstructed, 1);
    assert.equal(db.prepare('SELECT normal_range FROM visit_parameter_history').get().normal_range, 'synthetic range');
    const copy = new DatabaseSync(backupFile, { readOnly: true });
    try { assert.equal(validateHistory(copy), 2); preserved(copy, before); }
    finally { copy.close(); }
});

test('legacy UTC dates and PINs stay intact, and ambiguous timestamps block migration', t => {
    for (const stamp of ['2026-12-31 19:30:00', '2026-12-31T19:30:00']) {
        const { db, file } = fixture(t, revisions.at(-1));
        seed(db);
        const { schema, backfill, triggers } = require('../db/history-schema.json');
        db.exec(require('../db/baseline-schema.json').metadata + schema + backfill + triggers);
        for (const m of migrations.slice(0, 3)) db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
            .run(m.version, m.name, m.checksum, '2026-01-01T00:00:00.000Z');
        db.exec('PRAGMA user_version=3');
        db.prepare('UPDATE visits SET created_at=?').run(stamp);
        const before = db.prepare('SELECT pin,created_at,total_amount,paid_amount,discount FROM visits').get();
        if (stamp.includes('T')) {
            assert.throws(() => migrate(db, { file }), /migration 4.*Unverified timestamp in visits/);
            assert.equal(validateHistory(db), 3);
            assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='lab_clock'").get(), undefined);
        } else {
            migrate(db, { file });
            assert.equal(db.prepare('SELECT timezone FROM lab_clock').get().timezone, 'UTC');
            assert.equal(db.prepare('SELECT business_date FROM visits').get().business_date, '2026-12-31');
        }
        assert.deepEqual(db.prepare('SELECT pin,created_at,total_amount,paid_amount,discount FROM visits').get(), before);
    }
});

test('schema 5 rollback preserves the Fix 12 visit and configured timezone', t => {
    const { db, file } = fixture(t, revisions.at(-1));
    seed(db);
    const history = require('../db/history-schema.json');
    db.exec(require('../db/baseline-schema.json').metadata + history.schema + history.backfill + history.triggers
        + require('../db/time-schema.json').schema);
    db.exec(`INSERT INTO lab_clock VALUES(1,'Asia/Karachi');
        UPDATE visits SET created_at='2026-12-31 19:00:01', recorded_timezone='Asia/Karachi', business_date='2027-01-01';
        PRAGMA user_version=4;`);
    for (const m of migrations.slice(0, 4)) db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
        .run(m.version, m.name, m.checksum, '2026-01-01T00:00:00.000Z');
    const before = records(db);
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
        if (sql.startsWith('INSERT INTO schema_migrations')) throw new Error('Synthetic v5 history insert failure');
        return prepare(sql);
    };
    try { assert.throws(() => migrate(db, { file }), /migration 5.*Synthetic v5/); }
    finally { db.prepare = prepare; }
    assert.equal(validateHistory(db), 4);
    assert.deepEqual(records(db), before);
    db.prepare = sql => {
        if (sql.startsWith('INSERT INTO schema_migrations')) {
            const statement = prepare(sql);
            return { run(version, ...args) {
                if (version === 6) throw new Error('Synthetic v6 history insert failure');
                return statement.run(version, ...args);
            } };
        }
        return prepare(sql);
    };
    try { assert.throws(() => migrate(db, { file }), /migration 6.*Synthetic v6/); }
    finally { db.prepare = prepare; }
    assert.equal(validateHistory(db), 4);
    assert.deepEqual(records(db), before);
    migrate(db, { file });
    assert.equal(validateHistory(db), 9);
    preserved(db, before.filter(t => t.name !== 'schema_migrations'));
    assert.equal(db.prepare('SELECT clinical_definition FROM visit_parameter_history').get().clinical_definition, '{}');
    assert.equal(db.prepare('SELECT can_verify FROM users').get().can_verify, 0);
    assert.equal(db.prepare('SELECT review_state FROM visits').get().review_state, 'legacy');
    assert.equal(db.prepare('SELECT count(*) AS n FROM clinical_decisions').get().n, 0);
});

test('killing a process mid-migration rolls back; concurrent runners serialize and back up once', async t => {
    const { db, file, root } = fixture(t, revisions.at(-1)); seed(db);
    const shape = fingerprint(db), original = records(db);
    const runner = require.resolve('../db/migrations');
    const code = `
        const {DatabaseSync}=require('node:sqlite');
        const {migrate}=require(process.argv[1]);
        const db=new DatabaseSync(process.argv[2]);
        const prepare=db.prepare.bind(db);
        db.prepare=sql=>{
            if(sql.startsWith('INSERT INTO schema_migrations')) {
                process.send('paused');
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30000);
            }
            return prepare(sql);
        };
        migrate(db,{file:process.argv[2]}); db.close();
    `;
    const child = spawn(process.execPath, ['-e', code, runner, file], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    const exit = once(child, 'exit');
    try { await once(child, 'message', { signal: AbortSignal.timeout(10000) }); }
    finally { child.kill(); await exit; }
    preserved(db, original); assert.equal(fingerprint(db), shape);
    const backupsBefore = fs.readdirSync(path.join(root, 'migration-backups')).length;
    const concurrent = `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[2]);require(process.argv[1]).migrate(d,{file:process.argv[2]});d.close();`;
    const children = [1, 2].map(() => spawn(process.execPath, ['-e', concurrent, runner, file], { stdio: 'pipe', windowsHide: true }));
    await Promise.all(children.map(async child => {
        let diagnostic = '';
        child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic += chunk; });
        const [code] = await once(child, 'close');
        assert.equal(code, 0, diagnostic);
    }));
    assert.equal(fs.readdirSync(path.join(root, 'migration-backups')).length, backupsBefore + 2);
    assert.equal(validateHistory(db), 9); preserved(db, original);
});

test('schema 6 ledger upgrade and rollback preserve amounts, timestamps and undated opening evidence', t => {
    const { db, file } = fixture(t, revisions.at(-1));
    seed(db);
    const stamp = '2026-01-01T00:00:00.000Z';
    db.exec(require('../db/baseline-schema.json').metadata);
    for (const migration of migrations.slice(0, 6)) {
        migration.apply(db, false);
        db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(migration.version, migration.name, migration.checksum, stamp);
    }
    db.exec('PRAGMA user_version=6');
    const insert = db.prepare(`INSERT INTO visits(patient_id,pin,total_amount,paid_amount,status)
        VALUES(1,?,100,?,?)`);
    insert.run('SYNTHETIC-ZERO', 0, 'pending');
    insert.run('SYNTHETIC-VOID', 7.52, 'voided');
    insert.run('SYNTHETIC-PRECISION', 2.001, 'completed');
    insert.run('SYNTHETIC-NEGATIVE', -3.25, 'completed');
    const original = records(db);
    const prepare = db.prepare.bind(db);
    for (const failingVersion of [7, 8]) {
        db.prepare = sql => {
            const statement = prepare(sql);
            if (!sql.startsWith('INSERT INTO schema_migrations')) return statement;
            return { run(version, ...values) {
                if (version === failingVersion) throw new Error('Synthetic Phase 4 migration rollback');
                return statement.run(version, ...values);
            } };
        };
        try { assert.throws(() => migrate(db, { file }), new RegExp(`migration ${failingVersion}.*Synthetic Phase 4 migration rollback`)); }
        finally { db.prepare = prepare; }
        assert.equal(validateHistory(db), 6);
        assert.deepEqual(records(db), original);
    }
    const { backupFile } = migrate(db, { file });
    const preservedCopy = new DatabaseSync(backupFile, { readOnly: true });
    try { assert.equal(validateHistory(preservedCopy), 6); preserved(preservedCopy, original); }
    finally { preservedCopy.close(); }
    preserved(db, original.filter(table => table.name !== 'schema_migrations'));
    const rows = db.prepare(`SELECT v.pin, p.kind, p.delta_minor, p.occurred_at, p.business_date, p.actor_type, p.request_id
        FROM payment_ledger p JOIN visits v ON v.id=p.visit_id ORDER BY v.id`).all();
    assert.deepEqual(rows.map(row => [...Object.values(row)]), [
        ['SYNTHETIC', 'opening_balance', 4000, null, null, null, null],
        ['SYNTHETIC-VOID', 'opening_balance', 752, null, null, null, null],
        ['SYNTHETIC-NEGATIVE', 'opening_balance', -325, null, null, null, null],
    ]);
    assert.equal(db.prepare('SELECT paid_amount FROM visits WHERE pin=?').get('SYNTHETIC-PRECISION').paid_amount, 2.001);
    integrity(db);
});

test('schema 8 inventory upgrade snapshots all records and rolls back inventory DDL together', t => {
    const { db, file } = fixture(t, revisions.at(-1));
    seed(db);
    db.exec(require('../db/baseline-schema.json').metadata);
    for (const migration of migrations.slice(0, 8)) {
        migration.apply(db, false);
        db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)')
            .run(migration.version, migration.name, migration.checksum, '2026-01-01T00:00:00.000Z');
    }
    db.exec('PRAGMA user_version=8');
    const original = records(db);
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
        if (sql.startsWith('INSERT INTO schema_migrations')) throw new Error('Synthetic inventory migration rollback');
        return prepare(sql);
    };
    try { assert.throws(() => migrate(db, { file }), /migration 9.*Synthetic inventory migration rollback/); }
    finally { db.prepare = prepare; }
    assert.equal(validateHistory(db), 8);
    assert.deepEqual(records(db), original);
    const result = migrate(db, { file });
    const backup = new DatabaseSync(result.backupFile, { readOnly: true });
    try {
        assert.equal(validateHistory(backup), 8);
        assert.deepEqual(records(backup), original);
    } finally { backup.close(); }
    assert.equal(validateHistory(db), 9);
    preserved(db, original.filter(table => table.name !== 'schema_migrations'));
    for (const table of ['inventory_items', 'inventory_batches', 'inventory_movements']) {
        assert.equal(db.prepare('SELECT count(*) AS count FROM ' + table).get().count, 0);
    }
    integrity(db);
});
