'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const express = require('express');
const session = require('express-session');

const db = new DatabaseSync(':memory:');
db.exec(require('../db/baseline-schema.json').sql);
db.exec('ALTER TABLE users ADD COLUMN can_verify INTEGER NOT NULL DEFAULT 0 CHECK (can_verify IN (0, 1))');
let active = false;
Object.defineProperty(db, 'auditTransactionActive', { get: () => active });
db.transaction = fn => (...args) => {
    if (active) return fn(...args);
    db.exec('BEGIN IMMEDIATE');
    active = true;
    try {
        const result = fn(...args);
        db.exec('COMMIT');
        return result;
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    } finally { active = false; }
};
require.cache[require.resolve('../db')] = { loaded: true, exports: db };

const { authorized, requireClinical, setClinicalPermission, run } = require('../utils/clinical-access');
const credentials = 'synthetic-checkpoint-only';
const hash = bcrypt.hashSync(credentials, 4);
const insertUser = db.prepare('INSERT INTO users(username,password_hash) VALUES (?,?)');
const verifier = insertUser.run('Named synthetic verifier', hash).lastInsertRowid;
const standard = insertUser.run('Standard synthetic admin', hash).lastInsertRowid;
let server, base, verifierCookie, standardCookie;

async function request(method, url, cookie, body) {
    return fetch(base + url, { method, headers: {
        ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }),
    }, body: body && JSON.stringify(body) });
}

async function login(username, password = credentials) {
    const response = await request('POST', '/auth/login', null, { username, password });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
}

before(async () => {
    const app = express();
    app.use(express.json());
    app.use(session({ secret: 'synthetic-session-fixture', resave: false, saveUninitialized: false }));
    app.use('/auth', require('../routes/auth'));
    app.use('/users', require('../routes/users'));
    app.get('/clinical', requireClinical, (req, res) => res.json(authorized(req)));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
    verifierCookie = await login('Named synthetic verifier');
    standardCookie = await login('Standard synthetic admin');
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db.close();
});

test('permission is explicit and checked live across grants, revocations and deletion', async () => {
    assert.equal((await request('GET', '/clinical')).status, 401);
    assert.equal((await request('GET', '/clinical', standardCookie)).status, 403);
    assert.equal((await request('GET', '/clinical', verifierCookie)).status, 403);
    assert.throws(() => setClinicalPermission(verifier, 'named synthetic verifier', true), /exact username/);
    assert.equal(setClinicalPermission(verifier, 'Named synthetic verifier', true), true);
    assert.equal(setClinicalPermission(verifier, 'Named synthetic verifier', true), false);
    const allowed = await request('GET', '/clinical', verifierCookie);
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), { id: verifier, username: 'Named synthetic verifier' });
    const expired = { session: { userId: verifier, admin_last_active: Date.now() - 61_000 } };
    assert.equal(authorized(expired), null);
    assert.equal(expired.session.userId, undefined);

    db.exec("CREATE TRIGGER synthetic_audit_fail BEFORE INSERT ON audit_events WHEN new.action = 'clinical.permission_revoked' BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END");
    try {
        assert.throws(() => setClinicalPermission(verifier, 'Named synthetic verifier', false), /synthetic audit failure/);
        assert.equal((await request('GET', '/clinical', verifierCookie)).status, 200);
    } finally { db.exec('DROP TRIGGER synthetic_audit_fail'); }
    assert.equal(setClinicalPermission(verifier, 'Named synthetic verifier', false), true);
    assert.equal((await request('GET', '/clinical', verifierCookie)).status, 403);

    setClinicalPermission(verifier, 'Named synthetic verifier', true);
    assert.equal((await request('DELETE', `/users/${verifier}`, standardCookie)).status, 200);
    assert.equal((await request('GET', '/clinical', verifierCookie)).status, 401);
    const recreated = insertUser.run('Named synthetic verifier', hash).lastInsertRowid;
    assert.notEqual(recreated, verifier);
    assert.equal((await request('GET', '/clinical', await login('Named synthetic verifier'))).status, 403);
    const events = db.prepare("SELECT action, actor_type, entity_id FROM audit_events WHERE action LIKE 'clinical.permission_%' ORDER BY sequence").all();
    assert.deepEqual(events.map(row => [row.action, row.actor_type, row.entity_id]), [
        ['clinical.permission_granted', 'local_operator', String(verifier)],
        ['clinical.permission_revoked', 'local_operator', String(verifier)],
        ['clinical.permission_granted', 'local_operator', String(verifier)],
    ]);
});

test('ordinary admin management cannot promote a new or existing account', async () => {
    const elevated = await request('POST', '/users', standardCookie, {
        username: 'Synthetic admin creation', password: credentials, can_verify: 1,
    });
    assert.ok([200, 400].includes(elevated.status));
    const user = db.prepare("SELECT can_verify FROM users WHERE username='Synthetic admin creation'").get();
    if (elevated.status === 200) assert.equal(user.can_verify, 0);
    else assert.equal(user, undefined);
    assert.equal((await request('PUT', `/users/${standard}`, standardCookie, { can_verify: 1 })).status, 404);
    assert.equal((await request('GET', '/clinical', standardCookie)).status, 403);
});

test('offline command rejects malformed arguments and redirected console input before accessing data', async () => {
    await assert.rejects(run(['grant', '01', 'Synthetic account']), /Usage/);
    await assert.rejects(run(['promote', '1', 'Synthetic account']), /Usage/);
    const entry = require.resolve('../utils/clinical-access');
    const result = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(entry)}).run(['grant','1','Synthetic account']).catch(error => { console.log(error.message); process.exitCode = 9; });`], { encoding: 'utf8' });
    assert.equal(result.status, 9);
    assert.match(result.stdout, /trusted interactive OS console/);
});

test('changing a password rotates the current session and revokes sibling sessions without removing clinical permission', async () => {
    const name = 'Synthetic password change verifier';
    const id = insertUser.run(name, hash).lastInsertRowid;
    setClinicalPermission(id, name, true);
    const first = await login(name);
    const second = await login(name);
    const newPassword = 'synthetic-updated-credential';
    const changed = await request('PUT', '/users/me/password', first, { currentPassword: credentials, newPassword });
    assert.equal(changed.status, 200);
    assert.equal((await request('GET', '/clinical', second)).status, 401);
    assert.equal((await request('GET', '/users', first)).status, 401);
    const renewed = changed.headers.get('set-cookie').split(';')[0];
    assert.notEqual(renewed, first);
    assert.equal((await request('GET', '/clinical', renewed)).status, 200);
    assert.equal((await request('GET', '/users', standardCookie)).status, 200);
    const event = db.prepare("SELECT actor_type, admin_user_id FROM audit_events WHERE action='admin.password_changed' AND entity_id=?").get(String(id));
    assert.deepEqual({ ...event }, { actor_type: 'admin', admin_user_id: id });
});

test('a credential replacement revokes old sessions and prevents an in-flight login with the old password', async () => {
    const name = 'Synthetic reset verifier';
    const id = insertUser.run(name, hash).lastInsertRowid;
    setClinicalPermission(id, name, true);
    const old = await login(name);
    const compare = bcrypt.compare;
    let scanned;
    const reachedCompare = new Promise(resolve => { scanned = resolve; });
    let proceed;
    const released = new Promise(resolve => { proceed = resolve; });
    bcrypt.compare = async (...args) => {
        scanned();
        await released;
        return compare(...args);
    };
    const pending = request('POST', '/auth/login', null, { username: name, password: credentials });
    const newPassword = 'synthetic-reset-credential';
    try {
        await Promise.race([reachedCompare, pending.then(() => { throw new Error('Login did not reach password verification'); })]);
        // The offline maintenance command replaces the hash and clears clinical permission.
        db.prepare('UPDATE users SET password_hash=?, can_verify=0 WHERE id=?').run(bcrypt.hashSync(newPassword, 4), id);
    } finally {
        bcrypt.compare = compare;
        proceed();
    }
    assert.equal((await pending).status, 401);
    assert.equal((await request('GET', '/users', old)).status, 401);
    assert.equal((await request('GET', '/clinical', await login(name, newPassword))).status, 403);
});
