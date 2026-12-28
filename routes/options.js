const express = require('express');
const db = require('../db');
const audit = require('../utils/audit');
const { requireAuth } = require('./auth');
const { validateBody, validateIdParam } = require('../utils/validate');

function createOptionRouter(tableName, label) {
    const router = express.Router();

    // GET / — public read for New Entry wizard & Admin
    router.get('/', (req, res) => {
        try {
            const rows = db.prepare(`SELECT id, name FROM ${tableName} ORDER BY name ASC`).all();
            res.json(rows);
        } catch (err) {
            console.error(`Failed to fetch ${label}:`, err.message);
            res.status(500).json({ error: `Failed to fetch ${label}.` });
        }
    });

    const optionBodySchema = {
        name: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 100 },
    };

    // POST / — admin only: create option
    router.post('/', requireAuth, validateBody(optionBodySchema), (req, res) => {
        const { name } = req.body;

        try {
            const info = audit.mutate(req, `${tableName}.created`, null, () => db.prepare(`INSERT INTO ${tableName} (name) VALUES (?)`).run(name));
            res.status(201).json({ id: Number(info.lastInsertRowid), name });
        } catch (err) {
            if (err.message.includes('UNIQUE')) {
                return res.status(409).json({ error: `"${name}" already exists` });
            }
            console.error(`Failed to add ${label}:`, err.message);
            res.status(500).json({ error: `Failed to add ${label}.` });
        }
    });

    // PUT /:id — admin only: update option
    router.put('/:id', requireAuth, validateIdParam('id'), validateBody(optionBodySchema), (req, res) => {
        const id = req.params.id;
        const { name } = req.body;

        try {
            const existing = db.prepare(`SELECT id FROM ${tableName} WHERE id = ?`).get(id);
            if (!existing) {
                return res.status(404).json({ error: `${label} not found` });
            }
            audit.mutate(req, `${tableName}.updated`, id, () => db.prepare(`UPDATE ${tableName} SET name = ? WHERE id = ?`).run(name, id));
            res.json({ id, name });
        } catch (err) {
            if (err.message.includes('UNIQUE')) {
                return res.status(409).json({ error: `"${name}" already exists` });
            }
            console.error(`Failed to update ${label}:`, err.message);
            res.status(500).json({ error: `Failed to update ${label}.` });
        }
    });

    // DELETE /:id — admin only: remove option
    router.delete('/:id', requireAuth, validateIdParam('id'), (req, res) => {
        const id = req.params.id;
        try {
            const existing = db.prepare(`SELECT id FROM ${tableName} WHERE id = ?`).get(id);
            if (!existing) {
                return res.status(404).json({ error: `${label} not found` });
            }
            audit.mutate(req, `${tableName}.deleted`, id, () => db.prepare(`DELETE FROM ${tableName} WHERE id = ?`).run(id));
            res.json({ success: true, id });
        } catch (err) {
            console.error(`Failed to delete ${label}:`, err.message);
            res.status(500).json({ error: `Failed to delete ${label}.` });
        }
    });

    return router;
}

module.exports = {
    specimenTypesRouter: createOptionRouter('specimen_types', 'Specimen type'),
    referralSourcesRouter: createOptionRouter('referral_sources', 'Referral source'),
};
