'use strict';

const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { migrate } = require('../db/migrations');
const { seedTimeline } = require('./fixtures/patient-timeline.cjs');

const db = new DatabaseSync(':memory:');
migrate(db, { fresh: true });
require.cache[require.resolve('../db')] = { loaded: true, exports: db };
const fixture = seedTimeline(db);
const app = express();
app.use('/patients', require('../routes/patients'));
app.use('/visits', require('../routes/visits'));
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
const server = app.listen(0, '127.0.0.1');
const listening = once(server, 'listening');
after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
});

async function get(path, code = 200) {
    await listening;
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    const data = await res.json();
    assert.equal(res.status, code, JSON.stringify(data));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return data;
}

const { id, other, test: testId, parameter, qualitative, first, amended, legacy, add } = fixture;
const trend = (visit = amended.visit, revision = 2, slot = parameter, patient = id) =>
    `/patients/${patient}/trend/${visit}/${revision}/${testId}/${slot}`;

test('timeline pages by visit time and filters frozen test names while exposing only approved report revisions', async () => {
    const pending = add({ review: 'pending_verification', prior: '3' });
    const voided = add({ status: 'voided' });
    add({ patientId: other });
    db.prepare('UPDATE tests SET name=? WHERE id=?').run('Renamed live catalog', testId);
    const url = `/patients/${id}/timeline?page_size=2&test=Synthetic+Frozen`;
    const page = await get(url);
    assert.deepEqual(page.items.map(v => [v.id, v.approved_revisions]), [[voided.visit, []], [pending.visit, [1]]]);
    assert.deepEqual(Object.keys(page.patient).sort(), ['identifier', 'name']);
    assert.ok(page.items.every(v => !('paid_amount' in v)));
    const previous = await get(`${url}&cursor=${page.next_cursor}`);
    assert.deepEqual(previous.items.map(v => [v.id, v.approved_revisions]), [[legacy.visit, []], [amended.visit, [2, 1]]]);
    assert.deepEqual((await get(`/patients/${id}/timeline?test=Renamed`)).items, []);
    await get(`/patients/${id}/timeline?page_size=2&test=Renamed&cursor=${page.next_cursor}`, 400);
    await get('/patients/999999/timeline', 404);
    await get(`/visits/${pending.visit}/final-report`, 409);
    await get(`/visits/${voided.visit}/final-report?revision=1`, 409);
    const prior = await get(`/visits/${amended.visit}/final-report?revision=1`);
    assert.equal(prior.tests[0].parameters[0].value, '500');
    assert.equal(prior.tests[0].parameters[0].normal_range, '1–9');
});

test('trend requires matching frozen identity, definition, range, specimen and unit and emits only the current approved revision', async () => {
    // Restore the historical test name for new fixture visits.
    db.prepare('UPDATE tests SET name=? WHERE id=?').run('Synthetic Frozen Panel', testId);
    for (const variant of [
        { unit: 'unit-x' }, { unit: null }, { range: '2–9' }, { specimen: 'Other' }, { specimen: null },
        { historicalDefinition: '{}' }, { reconstructed: true }, { hasDecision: false }, { businessDate: null },
        { review: 'rejected' }, { reading: 'not numeric' }, { reading: null },
    ]) add(variant);
    const replaced = db.prepare(`INSERT INTO parameters(test_id,name,unit,normal_range,clinical_definition)
        SELECT test_id,name,unit,normal_range,clinical_definition FROM parameters WHERE id = ?`).run(parameter).lastInsertRowid;
    add({ parameterId: Number(replaced) });
    const series = await get(trend());
    assert.deepEqual(series.points.map(p => [p.visit_id, p.revision, p.value]), [
        [first.visit, 1, '2.50'], [amended.visit, 2, '4.00'],
    ]);
    assert.equal(series.unit, 'unit-X');
    assert.equal(series.reference_range, '1–9');
    assert.equal(series.limited, false);
    await get(trend(amended.visit, 1), 404);
    await get(trend(amended.visit, 2, qualitative), 404);
    await get(trend(amended.visit, 2, parameter, other), 404);
    await get(trend(legacy.visit, 1), 404);
});

test('trend keeps its most recent matching visit window bounded and chronological', async () => {
    const denseFixtures = Array.from({ length: 52 }, (_, index) => add({
        businessDate: '2025-02-22', created: `2025-02-22T00:00:${String(index).padStart(2, '0')}Z`, reading: String(index),
    }));
    const series = await get(trend());
    assert.equal(series.limited, true);
    assert.deepEqual(series.points.map(point => point.visit_id), denseFixtures.slice(2).map(row => row.visit));
});
