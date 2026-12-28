'use strict';
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const baseline = require('./baseline-schema.json');
const legacy = require('./legacy-schema-hashes.json');
const history = require('./history-schema.json');
const historyLayouts = require('./history-layouts.json');
const time = require('./time-schema.json');
const timeLayouts = require('./time-layouts.json');
const clinical = require('./clinical-schema.json');
const clinicalLayouts = require('./clinical-layouts.json');
const review = require('./review-schema.json');
const reviewLayouts = require('./review-layouts.json');
const ledger = require('./ledger-schema.json');
const ledgerLayouts = require('./ledger-layouts.json');
const search = require('./search-schema.json');
const searchLayouts = require('./search-layouts.json');
const inventory = require('./inventory-schema.json');
const inventoryLayouts = require('./inventory-layouts.json');
const defaults = require('./defaults');
const { fingerprint, structure } = require('./structure');
const { backupBeforeMigration, integrity } = require('./migration-backup');

function adoptStructure(db) {
    db.exec(baseline.sql);
    for (const [table, column, type] of [
        ['visits', 'referred_by', 'TEXT'], ['visits', 'specimen', 'TEXT'],
        ['tests', 'default_specimen_id', 'INTEGER REFERENCES specimen_types(id)'],
        ['tests', 'times_ordered', 'INTEGER NOT NULL DEFAULT 0'],
    ]) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        }
    }
}

function initializeDefaults(db, fresh) {
    if (fresh) {
        db.prepare('INSERT INTO report_settings(id,settings_json) VALUES(1,?)').run(JSON.stringify(defaults));
        for (const name of ['Blood', 'Urine', 'Stool', 'Serum', 'Sputum']) db.prepare('INSERT INTO specimen_types(name) VALUES(?)').run(name);
        db.prepare("INSERT INTO referral_sources(name) VALUES('OPD')").run();
    }
    const row = db.prepare('SELECT settings_json FROM report_settings WHERE id=1').get();
    if (row) {
        let settings;
        try { settings = JSON.parse(row.settings_json); }
        catch { throw new Error('Stored report settings are malformed; manual review required.'); }
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Stored report settings are not an object.');
        if (settings.logo_url === '/img/logo.png') {
            settings.logo_url = '/img/lab-tech-pro-logo.png';
            db.prepare("UPDATE report_settings SET settings_json=?,updated_at=datetime('now') WHERE id=1").run(JSON.stringify(settings));
        }
    }
}

function preserveVisitHistory(db) {
    db.exec(history.schema);
    db.exec(history.backfill);
    db.exec(history.triggers);
}

function configureLabClock(db, fresh) {
    // Original clinical timestamps use SQLite datetime('now') in UTC.
    // Stop if imported values lack evidence rather than guessing their offset.
    const sqliteUtc = '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$';
    const isoUtc = '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$';
    const format = [new RegExp(sqliteUtc), new RegExp(isoUtc)];
    for (const [table, column] of [['visits', 'created_at'], ['patients', 'created_at'], ['audit_events', 'occurred_at']]) {
        for (const row of db.prepare(`SELECT ${column} AS value, date(${column}) AS day, strftime('%Y-%m-%d', substr(${column},1,10), '+0 days') AS nominal FROM ${table}`).iterate()) {
            if (!format.some(pattern => pattern.test(row.value)) || !row.day || row.nominal !== row.value.slice(0, 10) ||
                Number(row.value.slice(11, 13)) > 23 || !Number.isFinite(Date.parse(row.value.includes('T') ? row.value : row.value.replace(' ', 'T') + 'Z'))) {
                throw new Error(`Unverified timestamp in ${table}.${column}. Stop and review the source timestamps.`);
            }
        }
    }
    db.exec(time.schema);
    const [setting, backfill] = time.seed.trim().split('\n');
    db.prepare(setting).run(fresh ? time.fresh : time.legacy);
    db.exec(backfill);
}

// Released entries are immutable. Append versions; never edit a shipped step.
const migrations = [
    { version: 1, name: 'adopt_verified_schema', apply: adoptStructure, input: baseline.sql + baseline.metadata },
    { version: 2, name: 'initialize_defaults_and_legacy_logo', apply: initializeDefaults, input: JSON.stringify(defaults) },
    { version: 3, name: 'preserve_visit_history', apply: preserveVisitHistory, input: JSON.stringify(history) },
    { version: 4, name: 'record_laboratory_calendar', apply: configureLabClock, input: JSON.stringify(time) },
    { version: 5, name: 'snapshot_configured_parameter_definitions', apply: db => db.exec(clinical.schema), input: clinical.schema },
    { version: 6, name: 'establish_clinical_verification', apply: db => db.exec(review.schema + review.backfill), input: JSON.stringify(review) },
    { version: 7, name: 'preserve_opening_balances_and_create_payment_ledger', apply: db => db.exec(ledger.schema + ledger.backfill), input: JSON.stringify(ledger) },
    { version: 8, name: 'index_paginated_record_collections', apply: db => db.exec(search.schema), input: search.schema },
    { version: 9, name: 'add_laboratory_inventory', apply: db => db.exec(inventory.schema), input: inventory.schema },
].map(m => ({ ...m, checksum: createHash('sha256').update(m.version + ':' + m.name + ':' + m.input).digest('hex') }));
const currentVersion = migrations.length;
const layoutsByVersion = [null, legacy.current, legacy.current, historyLayouts, timeLayouts, clinicalLayouts, reviewLayouts, ledgerLayouts, searchLayouts, inventoryLayouts];

function hasHistory(db) {
    return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='schema_migrations'").get();
}

function validateHistory(db) {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (db.prepare('PRAGMA application_id').get().application_id !== 0 || version > currentVersion) {
        throw new Error('Unsupported database version/application ID. Do not downgrade this installation.');
    }
    if (!hasHistory(db)) {
        if (version !== 0) throw new Error('Missing migration history.');
        return 0;
    }
    const reference = new DatabaseSync(':memory:');
    try {
        reference.exec(baseline.metadata);
        const actual = structure(db).find(row => row[1] === 'schema_migrations');
        if (JSON.stringify(actual) !== JSON.stringify(structure(reference)[0])) throw new Error('Invalid migration history structure.');
    } finally { reference.close(); }
    const rows = db.prepare('SELECT * FROM schema_migrations ORDER BY version').all();
    if (!rows.length || rows.length !== version) throw new Error('Incomplete migration history.');
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i], expected = migrations[i];
        if (!expected || row.version !== expected.version || row.name !== expected.name || row.checksum !== expected.checksum ||
            typeof row.applied_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.applied_at) ||
            !Number.isFinite(Date.parse(row.applied_at))) throw new Error('Inconsistent migration history.');
    }
    const layouts = layoutsByVersion[version];
    if (!layouts.includes(fingerprint(db, true))) throw new Error('Versioned database schema differs from its recorded migrations.');
    return version;
}

function migrate(db, { file, fresh = false, backup = backupBeforeMigration } = {}) {
    let locked = false, step = 'inspection';
    try {
        db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
        locked = true;
        let version = validateHistory(db);
        if (version === currentVersion) { db.exec('COMMIT'); locked = false; return { version, migrated: false }; }
        const empty = structure(db).length === 0;
        const initializing = fresh && empty;
        if (!version && !initializing && !Object.hasOwn(legacy.recognized, fingerprint(db))) {
            throw new Error('Unrecognized legacy schema. Manual compatibility review required.');
        }
        integrity(db);
        let backupFile = null;
        if (!initializing) {
            step = 'verified pre-migration backup';
            backupFile = backup(db, file);
        }
        db.exec(baseline.metadata);
        for (const migration of migrations.filter(m => m.version > version)) {
            step = `migration ${migration.version} (${migration.name})`;
            migration.apply(db, initializing);
            db.prepare('INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)')
                .run(migration.version, migration.name, migration.checksum, new Date().toISOString());
            db.exec(`PRAGMA user_version=${migration.version}`);
        }
        integrity(db);
        validateHistory(db);
        db.exec('COMMIT');
        locked = false;
        return { version: currentVersion, migrated: true, backupFile };
    } catch (err) {
        if (locked) db.exec('ROLLBACK');
        // Do not include SQL, patient data or stored values in startup errors.
        throw new Error(`Database ${step} failed. Startup stopped; original data was not replaced. ${err.message}`, { cause: err });
    }
}

module.exports = { migrate, validateHistory, hasHistory, currentVersion, migrations };
