'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { after, test } = require('node:test');

// Load the real session checks against a disposable SQLite database.
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, password_hash TEXT NOT NULL)');
const dbModule = require.resolve('../db');
require.cache[dbModule] = { loaded: true, exports: db };
const { checkAdminSession, adminSessionFields } = require('../routes/auth');
delete require.cache[dbModule];
after(() => db.close());

function adminRequest(id) {
    const password_hash = 'synthetic-placeholder';
    db.prepare('INSERT INTO users (id, password_hash) VALUES (?, ?)').run(id, password_hash);
    return { session: adminSessionFields({ id, username: 'synthetic-admin', password_hash }) };
}

test('deleting an admin revokes an otherwise active session', () => {
    const req = adminRequest(1);
    assert.equal(checkAdminSession(req), true);

    db.prepare('DELETE FROM users WHERE id = ?').run(1);
    assert.equal(checkAdminSession(req), false);
    assert.deepEqual(req.session, {});
});

test('an existing admin session still expires when idle', () => {
    const req = adminRequest(2);
    req.session.admin_last_active = Date.now() - 61_000;
    assert.equal(checkAdminSession(req), false);
    assert.deepEqual(req.session, {});
    assert.equal(checkAdminSession({ session: {} }), false);
});
