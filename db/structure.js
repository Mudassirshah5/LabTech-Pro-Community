'use strict';
const { createHash } = require('node:crypto');

// Exact DDL (including constraints/indexes/triggers), with harmless formatting
// normalized. Column order is retained; known ALTER TABLE layouts are cataloged.
function structure(db, omitHistory = false) {
    return db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")
        .all().filter(row => !omitHistory || row.name !== 'schema_migrations')
        .map(row => [row.type, row.name, row.sql.replace(/--[^\r\n]*/g, '').replace(/\s+/g, ' ').trim()]);
}
function fingerprint(db, omitHistory = false) {
    return createHash('sha256').update(JSON.stringify(structure(db, omitHistory))).digest('hex');
}
module.exports = { structure, fingerprint };
