'use strict';

const router = require('express').Router();
const db = require('../db');
const clock = require('../utils/lab-clock');
const audit = require('../utils/audit');
const { requireAuth } = require('./auth');

router.get('/', (_req, res) => res.set('Cache-Control', 'no-store').json(clock.calendar()));

router.put('/', requireAuth, (req, res, next) => {
    const zone = req.body?.timezone;
    if (!clock.validZone(zone)) return res.status(400).json({ error: 'Enter a valid IANA timezone, such as Asia/Karachi.' });
    try {
        db.transaction(() => {
            const previous = clock.timezone();
            if (previous === zone) return;
            db.prepare('UPDATE lab_clock SET timezone = ? WHERE id = 1').run(zone);
            audit.append(req, 'lab_clock.updated', 1, { previous_zone: previous, new_zone: zone });
        })();
        res.set('Cache-Control', 'no-store').json(clock.calendar());
    } catch (err) { next(err); }
});

module.exports = router;
