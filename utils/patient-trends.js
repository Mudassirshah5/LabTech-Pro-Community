'use strict';

const db = require('../db');
const { readDefinition } = require('./clinical-definition');
const { parseNumeric } = require('./clinical-result-types');
const { parseInstant, validDay } = require('./lab-clock');
const { timestampKey } = require('./record-pages');

const recentLimit = 50;
const approvedSnapshots = `
    FROM visits v
    JOIN visit_patient_history patient ON patient.visit_id = v.id AND patient.reconstructed = 0
    JOIN visit_tests vt ON vt.visit_id = v.id
    JOIN visit_test_history test ON test.visit_test_id = vt.id
    JOIN visit_parameter_history p ON p.visit_test_id = vt.id
    JOIN clinical_revisions r ON r.visit_id = v.id AND r.revision = v.review_revision
    JOIN clinical_decisions d ON d.visit_id = r.visit_id AND d.revision = r.revision AND d.decision = 'approved'
    WHERE v.patient_id = ? AND vt.test_id = ? AND p.parameter_id = ?
      AND v.status = 'completed' AND v.review_state = 'approved'
      AND (SELECT COUNT(*) FROM visit_tests candidate JOIN visit_parameter_history slot
          ON slot.visit_test_id = candidate.id
          WHERE candidate.visit_id = v.id AND slot.parameter_id = p.parameter_id) = 1
`;

function pointFor(row, parameterId) {
    if (!parseInstant(row.created_at) || !validDay(row.business_date)) return null;
    const values = JSON.parse(row.values_json).filter(value => value?.parameter_id === parameterId);
    if (values.length !== 1 || typeof values[0].value !== 'string') return null;
    const text = values[0].value;
    try {
        return {
            visit_id: row.id, pin: row.pin, business_date: row.business_date,
            revision: row.revision, value: text, number: parseNumeric(text),
        };
    } catch {
        return null;
    }
}

function patientTrend(patientId, visitId, revision, testId, parameterId) {
    const anchor = db.prepare(`SELECT v.id, v.pin, v.created_at, v.business_date, v.specimen,
        p.name, p.unit, p.normal_range, p.clinical_definition, test.name AS test_name, r.revision, r.values_json
        ${approvedSnapshots} AND v.id = ? AND r.revision = ?`).get(patientId, testId, parameterId, visitId, revision);
    if (!anchor?.unit?.trim() || !anchor.specimen?.trim() || !anchor.normal_range?.trim() ||
        !pointFor(anchor, parameterId)) return null;
    try {
        if (readDefinition(anchor.clinical_definition, anchor.unit).result_type !== 'numeric') return null;
    } catch {
        return null;
    }

    // Compare the frozen definitions exactly. A replacement parameter, changed unit,
    // specimen or reference range starts a separate series. No catalog reads or conversions.
    const rows = db.prepare(`SELECT v.id, v.pin, v.created_at, v.business_date, r.revision, r.values_json
        ${approvedSnapshots}
        AND test.name = ? AND p.name = ? AND p.unit = ? AND v.specimen = ?
        AND p.normal_range IS ? AND p.clinical_definition = ?
        ORDER BY ${timestampKey('v.created_at')} DESC, v.id DESC LIMIT ?
    `).all(patientId, testId, parameterId, anchor.test_name, anchor.name, anchor.unit, anchor.specimen,
        anchor.normal_range, anchor.clinical_definition, recentLimit + 1);
    return {
        test: anchor.test_name, parameter: anchor.name, unit: anchor.unit, specimen: anchor.specimen,
        reference_range: anchor.normal_range, limited: rows.length > recentLimit,
        points: rows.slice(0, recentLimit).reverse().map(row => pointFor(row, parameterId)).filter(Boolean),
    };
}

module.exports = { patientTrend };
