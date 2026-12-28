'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const { listenerConfig, localRequests } = require('../middleware/localhost');
const { createRateLimiter } = require('../middleware/rate-limit');

test('rate-limit diagnostics omit request identifiers and query data', t => {
    const warning = t.mock.method(console, 'warn', () => {});
    const limit = createRateLimiter({ name: 'privacy-test', windowMs: 60000, max: 1,
        keyGenerator: () => 'synthetic-identifier' });
    const req = { method: 'GET', originalUrl: '/api/patients?search=synthetic-patient' };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json() {} };
    limit(req, res, () => {});
    limit(req, res, () => {});
    assert.equal(res.statusCode, 429);
    assert.equal(warning.mock.callCount(), 1);
    assert.match(warning.mock.calls[0].arguments[0], /privacy-test exceeded/);
    assert.doesNotMatch(warning.mock.calls[0].arguments.join(' '), /synthetic-identifier|synthetic-patient/);
});

test('only canonical loopback TCP listener configurations are accepted', () => {
    assert.deepEqual(listenerConfig({}), { host: '127.0.0.1', port: 3000 });
    for (const host of ['127.0.0.1', '127.0.0.2', '::1']) {
        assert.deepEqual(listenerConfig({ LABTECH_HOST: host, PORT: '8080' }), { host, port: 8080 });
    }
    for (const host of ['', '0.0.0.0', '192.0.2.1', '::', '2001:db8::1', 'localhost', '127.1', '::1%1', '[::1]', ' 127.0.0.1']) {
        assert.throws(() => listenerConfig({ LABTECH_HOST: host }), /LABTECH_HOST/);
    }
    for (const port of ['', 'service', '0', '65536', '3000 ', '03']) {
        assert.throws(() => listenerConfig({ PORT: port }), /PORT/);
    }
});

for (const address of ['127.0.0.1', '::1']) {
    test('request boundary on ' + address, async t => {
        const app = express();
        app.use(localRequests);
        app.use((_req, res) => res.sendStatus(204));
        const server = app.listen(0, address);
        await once(server, 'listening');
        t.after(() => new Promise(resolve => server.close(resolve)));
        const port = server.address().port;
        const authority = (address === '::1' ? '[::1]' : address) + ':' + port;
        function status(method, headers, body) {
            return new Promise((resolve, reject) => {
                const req = http.request({ hostname: address, port, method, headers }, res => {
                    res.resume();
                    resolve(res.statusCode);
                });
                req.on('error', reject);
                req.end(body);
            });
        }
        assert.equal(await status('GET', { Host: 'localhost:' + port }), 204);
        assert.equal(await status('GET', { Host: 'example.invalid' }), 403);
        assert.equal(await status('GET', { Host: 'localhost' }), 403);
        assert.equal(await status('POST', { Origin: 'http://' + authority }), 204);
        for (const origin of ['null', 'https://example.invalid', 'http://localhost:1']) {
            assert.equal(await status('POST', { Origin: origin }), 403);
        }
        assert.equal(await status('POST', { 'Sec-Fetch-Site': 'cross-site' }), 403);
        assert.equal(await status('POST', {}), 403);
        assert.equal(await status('POST', { 'Content-Type': 'application/json', 'Content-Length': '2' }, '{}'), 204);
    });
}


test('application bootstrap, privileged routes and session lifecycle on default loopback', async t => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const net = require('node:net');
    const { spawn } = require('node:child_process');
    const { randomUUID } = require('node:crypto');
    const source = path.resolve(__dirname, '..');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labtech-local-test-'));
    for (const file of ['server.js', 'package.json', 'db/index.js', 'db/schema.sql', 'db/structure.js', 'db/migration-backup.js', 'db/migrations.js', 'db/defaults.js', 'db/baseline-schema.json', 'db/legacy-schema-hashes.json', 'db/history-schema.json', 'db/history-layouts.json', 'db/time-schema.json', 'db/time-layouts.json', 'db/clinical-schema.json', 'db/clinical-layouts.json', 'db/review-schema.json', 'db/review-layouts.json', 'db/ledger-schema.json', 'db/ledger-layouts.json', 'db/search-schema.json', 'db/search-layouts.json', 'db/inventory-schema.json', 'db/inventory-layouts.json',
        'public/js/money.js', 'public/js/lab-time.js', 'routes', 'utils', 'middleware']) {
        fs.cpSync(path.join(source, file), path.join(root, file), { recursive: true });
    }
    const socket = net.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const env = { ...process.env, TZ: 'America/Los_Angeles', PORT: String(port), NODE_PATH: path.join(source, 'node_modules') };
    delete env.LABTECH_HOST;
    const app = spawn(process.execPath, ['server.js'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const stopped = once(app, 'exit');
    t.after(async () => {
        app.kill();
        await stopped;
        fs.rmSync(root, { recursive: true, force: true });
    });
    const base = 'http://127.0.0.1:' + port;
    let output = '';
    for await (const chunk of app.stdout.iterator({ destroyOnReturn: false })) {
        output += chunk;
        if (output.includes('LabTech Pro Community running at ' + base)) break;
    }
    assert.ok(output.includes('LabTech Pro Community running at ' + base));
    const call = (route, method = 'GET', body, cookie) => fetch(base + route, {
        method, redirect: 'manual', headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const route of ['/api/stats', '/api/patients', '/api/visits', '/api/auth/me']) {
        const response = await call(route);
        assert.equal(response.status, 200, route);
        assert.equal(response.headers.get('cache-control'), 'no-store', route);
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff', route);
    }
    assert.equal((await call('/api/restore', 'POST', {})).status, 404);
    for (const file of ['/selected-catalog.sqlite', '/data/db/lab.db', '/backups/labtech-backups.sqlite']) {
        assert.equal((await call(file)).status, 404);
    }
    for (const [method, route] of [
        ['PUT', 'patients/1'], ['PATCH', 'visits/1'], ['POST', 'visits/1/void'], ['GET', 'reports/earnings'],
        ['GET', 'backups/status'], ['GET', 'users'], ['PUT', 'report-settings'], ['POST', 'report-settings/logo'], ['POST', 'report-settings/reset'],
        ['POST', 'tests'], ['PUT', 'specimen-types/1'], ['DELETE', 'referral-sources/1'],
    ]) {
        assert.equal((await call('/api/' + route, method)).status, 401, method + ' ' + route);
    }
    assert.equal((await call('/reports.html', 'HEAD')).status, 302);
    assert.equal((await call('/api/inventory')).status, 404);
    assert.equal((await call('/api/license/machine-id')).status, 404);
    assert.equal((await call('/api/update/check')).status, 404);
    const credentials = { username: 'synthetic-admin', password: randomUUID() };
    const setups = await Promise.all([1, 2].map(() => call('/api/auth/setup', 'POST', credentials)));
    assert.deepEqual(setups.map(r => r.status).sort(), [201, 403]);
    const original = setups.find(r => r.status === 201).headers.get('set-cookie').split(';')[0];
    const login = await call('/api/auth/login', 'POST', credentials, original);
    assert.equal(login.status, 200);
    const header = login.headers.get('set-cookie');
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Strict/i);
    assert.doesNotMatch(header, /;\s*(?:Domain=|Secure\b)/i);
    const current = header.split(';')[0];
    const clock = await (await call('/api/lab-clock')).json();
    assert.equal(clock.timezone, 'Asia/Karachi');
    const seed = new (require('node:sqlite').DatabaseSync)(path.join(root, 'db', 'lab.db'));
    try {
        seed.exec("INSERT INTO patients(name) VALUES('Synthetic dashboard boundary')");
        const { dayStart, addDays } = require('../public/js/lab-time');
        const at = +dayStart(clock.today, clock.timezone), tomorrow = +dayStart(addDays(clock.today, 1), clock.timezone);
        const row = seed.prepare('INSERT INTO visits(patient_id,pin,created_at,business_date,paid_amount,status) VALUES (1,?,?,?,?,?)');
        row.run('SYN-YESTERDAY', new Date(at - 1000).toISOString(), addDays(clock.today, -1), 100, 'completed');
        row.run('SYN-TODAY', new Date(at).toISOString(), clock.today, 30, 'completed');
        // Register a dated payment transaction instead of assuming that a visit's
        // lifetime paid_amount is revenue collected on its registration day.
        const todayVisit = seed.prepare("SELECT id FROM visits WHERE pin = 'SYN-TODAY'").get().id;
        const paymentId = randomUUID();
        seed.prepare('INSERT INTO payment_requests(request_id, visit_id, amount_minor) VALUES (?, ?, ?)')
            .run(paymentId, todayVisit, 3000);
        seed.prepare(`INSERT INTO payment_ledger
            (visit_id, kind, delta_minor, occurred_at, business_date, recorded_timezone, actor_type, request_id)
            VALUES (?, 'collection', 3000, ?, ?, ?, 'local_operator', ?)`)
            .run(todayVisit, new Date(at).toISOString(), clock.today, clock.timezone, paymentId);
        row.run('SYN-TOMORROW', new Date(tomorrow).toISOString(), addDays(clock.today, 1), 100, 'completed');
        row.run('SYN-VOID', new Date(at).toISOString(), clock.today, 500, 'voided');
    } finally { seed.close(); }
    const statsReply = await call('/api/stats');
    assert.equal(statsReply.headers.get('cache-control'), 'no-store');
    const stats = await statsReply.json();
    assert.equal(stats.today, clock.today);
    assert.equal(stats.todayVisits, 1);
    assert.equal(stats.todayRevenue, 30);
    const activityReply = await call('/api/dashboard/visit-activity');
    assert.equal(activityReply.status, 200);
    assert.equal(activityReply.headers.get('cache-control'), 'no-store');
    const { addDays } = require('../public/js/lab-time');
    assert.deepEqual(await activityReply.json(), {
        days: Array.from({ length: 7 }, (_, index) => ({
            day: addDays(clock.today, index - 6), pending: 0, completed: index >= 5 ? 1 : 0,
        })),
    });
    assert.equal((await call('/api/dashboard/visit-activity?days=8')).status, 400);
    assert.equal((await call('/api/reports/earnings')).status, 401);
    const backup = await call('/api/backups/status', 'GET', undefined, current);
    assert.equal(backup.status, 200);
    assert.equal((await backup.json()).directory, path.join(root, 'backups'));
    assert.notEqual(current, original);
    assert.equal((await call('/api/users', 'GET', undefined, original)).status, 401);
    assert.equal((await call('/api/users', 'GET', undefined, current)).status, 200);
    assert.equal((await call('/api/auth/logout', 'POST', {}, current)).status, 200);
    assert.equal((await call('/api/users', 'GET', undefined, current)).status, 401);
});
