'use strict';

function seedTimeline(db) {
    const toId = info => Number(info.lastInsertRowid);
    const patient = db.prepare('INSERT INTO patients (name) VALUES (?)');
    const id = toId(patient.run('Synthetic Timeline Patient'));
    const other = toId(patient.run('Synthetic Timeline Other Patient'));
    const test = toId(db.prepare('INSERT INTO tests (name, price) VALUES (?, 5)').run('Synthetic Frozen Panel'));
    const addParameter = db.prepare(`INSERT INTO parameters
        (test_id, name, unit, normal_range, clinical_definition) VALUES (?, ?, ?, ?, ?)`);
    const definition = JSON.stringify({ result_type: 'numeric' });
    const parameter = toId(addParameter.run(test, 'Synthetic marker', 'unit-X', '1–9', definition));
    const qualitative = toId(addParameter.run(test, 'Synthetic text result', null, null,
        JSON.stringify({ result_type: 'qualitative', allowed_values: ['Synthetic detected'] })));
    const insertVisit = db.prepare(`INSERT INTO visits
        (patient_id, pin, status, review_state, review_revision, specimen, created_at, business_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const order = db.prepare('INSERT INTO visit_tests(visit_id, test_id, price_at_time) VALUES (?, ?, 5)');
    const insertRevision = db.prepare(`INSERT INTO clinical_revisions(visit_id,revision,values_json,submitted_at)
        VALUES(?,?,?,'2025-02-01T00:00:00Z')`);
    const insertDecision = db.prepare(`INSERT INTO clinical_decisions(visit_id,revision,decision,reason,verifier_id,verifier_name,decided_at)
        VALUES(?,?,?,?,1,'Synthetic reviewer','2025-02-02T00:00:00Z')`);
    let index = 0;
    function add({ patientId = id, status = 'completed', review = 'approved', specimen = 'Synthetic specimen',
        prior = null, reading = '8', range = '1–9', unit = 'unit-X', reconstructed = false, historicalDefinition = definition,
        created = null, businessDate = '2025-02-20', hasDecision = true, parameterId = parameter } = {}) {
        const pin = `250220-${String(++index).padStart(4, '0')}`;
        const time = created ?? `2025-02-20T${String(index % 24).padStart(2, '0')}:00:00Z`;
        const revision = review === 'legacy' || review === 'draft' ? 0 : prior == null ? 1 : 2;
        const visit = toId(insertVisit.run(patientId, pin, status, review, revision, specimen, time, businessDate));
        const visitTest = toId(order.run(visit, test));
        db.prepare(`UPDATE visit_parameter_history SET unit = ?, normal_range = ?, clinical_definition = ?
            WHERE visit_test_id = ? AND parameter_id = ?`).run(unit, range, historicalDefinition, visitTest, parameterId);
        if (reconstructed) db.prepare('UPDATE visit_patient_history SET reconstructed=1 WHERE visit_id=?').run(visit);
        const values = value => JSON.stringify([
            { parameter_id: parameterId, value }, { parameter_id: qualitative, value: 'Synthetic detected' },
        ]);
        if (prior != null) {
            insertRevision.run(visit, 1, values(prior));
            insertDecision.run(visit, 1, 'approved', null);
        }
        if (revision) insertRevision.run(visit, revision, values(reading));
        if (hasDecision && ['approved', 'rejected'].includes(review)) {
            insertDecision.run(visit, revision, review, review === 'rejected' ? 'Synthetic reason' : null);
        }
        return { visit, pin };
    }
    const first = add({ reading: '2.50' });
    const amended = add({ prior: '500', reading: '4.00' });
    const legacy = add({ review: 'legacy', reconstructed: true });
    return { id, other, test, parameter, qualitative, first, amended, legacy, add };
}

module.exports = { seedTimeline };
