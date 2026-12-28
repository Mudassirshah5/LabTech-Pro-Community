'use strict';

const { randomUUID } = require('node:crypto');
const db = require('../db');
const { validZone } = require('../public/js/lab-time');

// Fixed vocabulary and numeric-only metadata prevent request data leaking into history.
const actions = Object.freeze({
    'patient.created': 'patient', 'patient.updated': 'patient',
    'visit.created': 'visit', 'visit.completed': 'visit', 'visit.voided': 'visit',
    'visit.status_changed': 'visit', 'results.entered': 'visit',
    'payment.collected': 'visit', 'payment.adjusted': 'visit', 'discount.adjusted': 'visit',
    'test.created': 'test', 'test.updated': 'test', 'test.deleted': 'test',
    'test.retired': 'test', 'parameter.retired': 'parameter',
    'parameter.created': 'parameter', 'parameter.deleted': 'parameter',
    'admin.created': 'admin', 'admin.deleted': 'admin', 'admin.password_changed': 'admin',
    'lab_clock.updated': 'lab_clock',
    'inventory.item_created': 'inventory_item', 'inventory.item_updated': 'inventory_item',
    'inventory.item_archived': 'inventory_item', 'inventory.stock_moved': 'inventory_movement',
    'clinical.permission_granted': 'admin', 'clinical.permission_revoked': 'admin',
    'clinical.submitted': 'visit', 'clinical.approved': 'visit', 'clinical.rejected': 'visit',
    'clinical.revised': 'visit',
    'auth.login': 'admin', 'auth.logout': 'admin',
    'report_settings.updated': 'report_settings', 'report_settings.logo_changed': 'report_settings',
    'report_settings.reset': 'report_settings',
    'specimen_types.created': 'specimen_types', 'specimen_types.updated': 'specimen_types', 'specimen_types.deleted': 'specimen_types',
    'referral_sources.created': 'referral_sources', 'referral_sources.updated': 'referral_sources', 'referral_sources.deleted': 'referral_sources',
});
const numericFields = new Set(['amount_minor', 'new_minor', 'count', 'revision']);

function actor(req) {
    if (!req.session?.userId) return { type: 'local_operator', id: null };
    // Public workflows must not extend the administrator's idle timeout.
    const valid = require('../routes/auth').checkAdminSession(req, false);
    return valid ? { type: 'admin', id: req.session.userId } : { type: 'local_operator', id: null };
}

function append(req, action, entityId, metadata = {}) {
    if (!db.auditTransactionActive) throw new Error('Audit insertion requires a business transaction.');
    if (!Object.hasOwn(actions, action) || !/^\d+$/.test(String(entityId))) throw new Error('Invalid audit event.');
    for (const [key, value] of Object.entries(metadata)) {
        if (action === 'lab_clock.updated' && ['previous_zone', 'new_zone'].includes(key) && validZone(value)) continue;
        if (!numericFields.has(key) || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid audit metadata.');
    }
    const who = actor(req);
    db.prepare(`INSERT INTO audit_events
        (event_id, occurred_at, action, actor_type, admin_user_id, entity_type, entity_id, outcome, metadata_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'success', ?)`)
        .run(randomUUID(), new Date().toISOString(), action, who.type, who.id, actions[action], String(entityId), JSON.stringify(metadata));
}

function mutate(req, action, entityId, write) {
    return db.transaction(() => {
        const result = write();
        if (result.changes) append(req, action, entityId ?? result.lastInsertRowid);
        return result;
    })();
}

module.exports = { append, mutate, actions, actor };
