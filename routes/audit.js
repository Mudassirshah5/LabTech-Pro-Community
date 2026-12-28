'use strict';
const router = require('express').Router();
const db = require('../db');
const { requireAuth } = require('./auth');
const clock = require('../utils/lab-clock');
const { actions } = require('../utils/audit');

// Date-boundary transitions can briefly repeat the previous calendar date.
// Check the actual date inside a bounded UTC search window.
db.function('audit_local_date', { deterministic: true }, (value, zone) => {
    const instant = clock.parseInstant(value);
    return instant ? clock.dayAt(instant, zone) : null;
});

router.use(requireAuth);
router.get('/', (req, res, next) => {
    try {
        const { action, from, to, page = '1' } = req.query;
        if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page) ||
            (action !== undefined && (typeof action !== 'string' || !Object.hasOwn(actions, action)))) {
            return res.status(400).json({ error: 'Invalid audit action or page.' });
        }
        const zone = clock.timezone();
        const filters = [], values = [];
        for (const [key, value] of [['from', from], ['to', to]]) {
            if (value === undefined) continue;
            if (!clock.validDay(value) || value > '9998-12-31') {
                return res.status(400).json({ error: 'Use valid laboratory dates (YYYY-MM-DD).' });
            }
            const starts = key === 'from';
            const operator = starts ? '>=' : '<';
            const day = starts ? value : clock.addDays(value, 1);
            const utc = clock.dayStart(day, zone).getTime();
            filters.push(`julianday(occurred_at) ${operator} julianday(?) AND audit_local_date(occurred_at, ?) ${operator} ?`);
            values.push(new Date(utc + (starts ? -86400000 : 86400000)).toISOString(), zone, day);
        }
        if (from && to && from > to) return res.status(400).json({ error: 'Start date must precede end date.' });
        if (action) { filters.push('action = ?'); values.push(action); }
        const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
        const total = db.prepare('SELECT count(*) AS count FROM audit_events' + where).get(...values).count;
        const events = db.prepare(`SELECT event_id, occurred_at, action, actor_type, admin_user_id,
            entity_type, entity_id, outcome FROM audit_events ${where}
            ORDER BY sequence DESC LIMIT 50 OFFSET ?`).all(...values, (Number(page) - 1) * 50);
        res.set('Cache-Control', 'no-store').json({ timezone: zone, events, total, page: Number(page), pageSize: 50, actions: Object.keys(actions) });
    } catch (err) { next(err); }
});
module.exports = router;
