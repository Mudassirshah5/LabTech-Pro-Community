'use strict';

// Offline helper for Restore-LabTech.ps1. No command here publishes a database.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { verify, checksum, managedName, cataloged } = require('./backup-worker');
const { validateHistory, currentVersion } = require('../db/migrations');
const { fingerprint } = require('../db/structure');
const history = require('../db/history-schema.json');
const time = require('../db/time-schema.json');
const clinical = require('../db/clinical-schema.json');
const review = require('../db/review-schema.json');
const ledger = require('../db/ledger-schema.json');
const search = require('../db/search-schema.json');
const inventory = require('../db/inventory-schema.json');
const baseline = require('../db/baseline-schema.json');

function standalone(file) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Expected a standalone recovery file.');
    for (const suffix of ['-wal', '-shm', '-journal']) {
        if (fs.lstatSync(file + suffix, { throwIfNoEntry: false })) throw new Error('Unexpected SQLite sidecar.');
    }
    const header = Buffer.alloc(20);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    if (header[18] !== 1 || header[19] !== 1) throw new Error('Expected a finalized rollback-mode database.');
}

function compatible(file, schemaFile, schemaDigest) {
    const schema = fs.readFileSync(schemaFile);
    const expected = schemaDigest ?? createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../db/schema.sql'))).digest('hex');
    if (createHash('sha256').update(schema).digest('hex') !== expected) {
        throw new Error('Schema reference does not match the trusted build.');
    }
    verify(file);
    const reference = new DatabaseSync(':memory:');
    const actual = new DatabaseSync(file, { readOnly: true });
    try {
        reference.exec(schema.toString('utf8'));
        // The shipped schema must still be the exact schema for this build.
        // Only cataloged fresh/ALTER layouts with complete migration metadata are
        // accepted; an older backup is never migrated during recovery inspection.
        const compiled = new DatabaseSync(':memory:');
        let matches;
        try {
            compiled.exec(baseline.sql + baseline.metadata + history.schema + history.triggers + time.schema + clinical.schema +
                review.schema + ledger.schema + search.schema + inventory.schema);
            matches = fingerprint(reference) === fingerprint(compiled);
        } finally { compiled.close(); }
        if (!matches || validateHistory(actual) !== currentVersion) {
            throw new Error('Schema differs from this installation. Request a compatibility review.');
        }
    } finally { actual.close(); reference.close(); }
}

function validateName(key) {
    if (typeof key !== 'string' || !managedName.test(key) || path.basename(key) !== key) throw new Error('Invalid backup name.');
}

async function inspectCopy(key, catalogFile, file, schemaFile, schemaDigest) {
    standalone(catalogFile);
    standalone(file);
    const catalog = new DatabaseSync(catalogFile, { readOnly: true });
    try {
        const row = catalog.prepare('SELECT name,created,digest FROM snapshots WHERE name=?').get(key);
        if (!cataloged(row) || row.digest !== await checksum(file)) {
            throw new Error('Selection, catalog timestamp or checksum mismatch.');
        }
        compatible(file, schemaFile, schemaDigest);
        return { created: row.created, digest: row.digest };
    } finally { catalog.close(); }
}

// The launcher holds read locks on private copies throughout offline verification.
async function inspect(root, key, schemaDigest) {
    validateName(key);
    return inspectCopy(key, path.join(root, 'selected-catalog.sqlite'), path.join(root, 'data/db/lab.db'),
        path.join(root, 'data/db/schema.sql'), schemaDigest);
}

async function inspectExport(root, key, schemaFile, schemaDigest) {
    validateName(key);
    return inspectCopy(key, path.join(root, 'labtech-backups.sqlite'), path.join(root, key), schemaFile, schemaDigest);
}

module.exports = { inspect, inspectExport };
