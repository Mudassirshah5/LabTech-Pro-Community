const express = require('express');
const router = express.Router();
const db = require('../db');
const audit = require('../utils/audit');
const { definitionFor, publicParameter } = require('../utils/clinical-definition');
const { pageQuery, recordPage, pageResult, sendPageError } = require('../utils/record-pages');

const parameterQuery = 'SELECT id, name, unit, normal_range, clinical_definition FROM parameters WHERE test_id = ? AND retired = 0 ORDER BY id';

function catalogParameters(testId) {
    return db.prepare(parameterQuery).all(testId).map(publicParameter);
}

function attachCatalogParameters(tests) {
    if (!tests.length) return tests;
    const grouped = new Map(tests.map(test => [test.id, { ...test, parameters: [] }]));
    const ids = [...grouped.keys()];
    for (let start = 0; start < ids.length; start += 1000) {
        const batch = ids.slice(start, start + 1000);
        const rows = db.prepare(`SELECT test_id, id, name, unit, normal_range, clinical_definition FROM parameters
            WHERE retired = 0 AND test_id IN (${batch.map(() => '?').join(',')}) ORDER BY test_id, id`).all(...batch);
        for (const { test_id, ...parameter } of rows) grouped.get(test_id).parameters.push(publicParameter(parameter));
    }
    return [...grouped.values()];
}

function insertParameters(req, testId, parameters) {
    const insert = db.prepare('INSERT INTO parameters (test_id, name, unit, normal_range, clinical_definition) VALUES (?, ?, ?, ?, ?)');
    for (const param of parameters) {
        let definition;
        try { definition = definitionFor(param); }
        catch (err) { throw Object.assign(err, { expose: true, status: 400 }); }
        const row = insert.run(testId, param.name, param.unit || null, param.normal_range || null, JSON.stringify(definition));
        audit.append(req, 'parameter.created', row.lastInsertRowid);
    }
}

const { requireAuth } = require('./auth');
const { validateBody, validateIdParam, validateQuery } = require('../utils/validate');

// GET /api/tests?search= — list all tests with their parameters
router.get('/', validateQuery({
    ...pageQuery,
    search: { type: 'string', trim: true, maxLength: 100 },
}), (req, res, next) => {
    try {
        const { search } = req.query;
        const page = recordPage('catalog', req.query);
        const conditions = ['t.retired = 0'];
        const args = [];
        if (search) {
            conditions.push('instr(lower(t.name), lower(?)) > 0');
            args.push(search);
        }
        if (page?.after) {
            conditions.push('(t.name, t.id) > (?, ?)');
            args.push(...page.after);
        }
        const tests = db.prepare(`
            SELECT t.*, s.name AS default_specimen_name
            FROM tests t
            LEFT JOIN specimen_types s ON s.id = t.default_specimen_id
            WHERE ${conditions.join(' AND ')} ORDER BY t.name, t.id LIMIT ?
        `).all(...args, page ? page.size + 1 : -1);
        const rows = attachCatalogParameters(tests);
        res.json(page ? pageResult(page, rows, test => test.name) : rows);
    } catch (err) {
        sendPageError(err, res, next);
    }
});

// GET /api/tests/frequent — top 8-10 most-ordered tests for quick-pick
router.get('/frequent', validateQuery({
    limit: { type: 'string', pattern: /^\d+$/ },
}), (req, res) => {
    try {
        const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 10));
        const tests = db.prepare(`
            SELECT t.*, s.name AS default_specimen_name
            FROM tests t
            LEFT JOIN specimen_types s ON s.id = t.default_specimen_id
            WHERE t.retired = 0
            ORDER BY t.times_ordered DESC, t.name ASC
            LIMIT ?
        `).all(limit);

        res.json(attachCatalogParameters(tests));
    } catch (err) {
        console.error('Failed to fetch frequent tests:', err.message);
        res.status(500).json({ error: 'Failed to fetch frequent tests.' });
    }
});

// GET /api/tests/:id — single test with parameters
router.get('/:id', validateIdParam('id'), (req, res, next) => {
    try {
        const test = db.prepare(`
            SELECT t.*, s.name AS default_specimen_name
            FROM tests t
            LEFT JOIN specimen_types s ON s.id = t.default_specimen_id
            WHERE t.id = ? AND t.retired = 0
        `).get(req.params.id);
        if (!test) return res.status(404).json({ error: 'Test not found' });
        test.parameters = catalogParameters(test.id);
        res.json(test);
    } catch (err) {
        next(err);
    }
});

const testParameterSchema = {
    type: 'object',
    fields: {
        name: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 120 },
        unit: { type: 'string', nullable: true, trim: true, maxLength: 40 },
        normal_range: { type: 'string', nullable: true, trim: true, maxLength: 120 },
        result_type: { type: 'string', enum: ['legacy', 'numeric', 'qualitative'] },
        allowed_values: { type: 'array', nullable: true, maxItems: 100, items: { type: 'string', trim: true, maxLength: 500 } },
        critical_low: { type: 'number', nullable: true },
        critical_high: { type: 'number', nullable: true },
        critical_unit: { type: 'string', nullable: true, trim: true, maxLength: 40 },
        critical_values: { type: 'array', nullable: true, maxItems: 100, items: { type: 'string', trim: true, maxLength: 500 } },
        demographic_ranges: { type: 'array', maxItems: 100, items: { type: 'object', fields: {
            gender: { type: 'string', required: true, enum: ['Male', 'Female', 'Other', 'any'] },
            age_unit: { type: 'string', required: true, enum: ['years'] },
            min_age: { type: 'number', required: true },
            max_age: { type: 'number', required: true },
            range: { type: 'string', required: true, trim: true, maxLength: 200 },
        } } },
    },
};

// POST /api/tests — add new test + parameters
// body: { name, price, default_specimen_id, parameters: [{ name, unit, normal_range }] }
router.post('/', requireAuth, validateBody({
    name: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 120 },
    price: { type: 'number', money: true, required: true, min: 0, max: 1000000 },
    default_specimen_id: { type: 'integer', nullable: true, min: 1 },
    parameters: { type: 'array', maxItems: 100, items: testParameterSchema },
}), (req, res) => {
    const { name, price, parameters, default_specimen_id } = req.body;

    const specimenId = default_specimen_id ? Number(default_specimen_id) : null;

    try {
        const result = db.transaction(() => {
            const insertTest = db.prepare('INSERT INTO tests (name, price, default_specimen_id) VALUES (?, ?, ?)');
            const testInfo = insertTest.run(name, price, specimenId);
            const testId = testInfo.lastInsertRowid;

            insertParameters(req, testId, parameters || []);

            audit.append(req, 'test.created', testId);
            return testId;
        })();

        const test = db.prepare(`
            SELECT t.*, s.name AS default_specimen_name
            FROM tests t
            LEFT JOIN specimen_types s ON s.id = t.default_specimen_id
            WHERE t.id = ? AND t.retired = 0
        `).get(result);
        test.parameters = catalogParameters(test.id);
        res.status(201).json(test);
    } catch (err) {
        if (err.message && err.message.includes('UNIQUE')) {
            return res.status(409).json({ error: 'A test with this name already exists' });
        }
        if (err.expose) {
            return res.status(err.status || 400).json({ error: err.message });
        }
        console.error('Failed to create test:', err.message);
        res.status(500).json({ error: 'Failed to create test.' });
    }
});

// PUT /api/tests/:id — update test (name/price/default_specimen_id) and replace parameters
router.put('/:id', requireAuth, validateIdParam('id'), validateBody({
    name: { type: 'string', trim: true, minLength: 1, maxLength: 120 },
    price: { type: 'number', money: true, min: 0, max: 1000000 },
    default_specimen_id: { type: 'integer', nullable: true, min: 1 },
    parameters: { type: 'array', maxItems: 100, items: testParameterSchema },
}), (req, res) => {
    const { name, price, parameters, default_specimen_id } = req.body;

    try {
        const existing = db.prepare('SELECT * FROM tests WHERE id = ? AND retired = 0').get(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Test not found' });

        const specimenId = default_specimen_id !== undefined
            ? (default_specimen_id ? Number(default_specimen_id) : null)
            : existing.default_specimen_id;

        db.transaction(() => {
            db.prepare('UPDATE tests SET name = COALESCE(?, name), price = COALESCE(?, price), default_specimen_id = ? WHERE id = ?')
                .run(name ?? null, price ?? null, specimenId, req.params.id);

            if (Array.isArray(parameters)) {
                for (const p of db.prepare('SELECT id FROM parameters WHERE test_id = ? AND retired = 0').all(req.params.id)) audit.append(req, 'parameter.retired', p.id);
                db.prepare('UPDATE parameters SET retired = 1 WHERE test_id = ? AND retired = 0').run(req.params.id);
                insertParameters(req, req.params.id, parameters);
            }
            audit.append(req, 'test.updated', req.params.id);
        })();

        const test = db.prepare(`
            SELECT t.*, s.name AS default_specimen_name
            FROM tests t
            LEFT JOIN specimen_types s ON s.id = t.default_specimen_id
            WHERE t.id = ? AND t.retired = 0
        `).get(req.params.id);
        test.parameters = catalogParameters(test.id);
        res.json(test);
    } catch (err) {
        if (err.message && err.message.includes('UNIQUE')) {
            return res.status(409).json({ error: 'A test with this name already exists' });
        }
        if (err.expose) return res.status(err.status).json({ error: err.message });
        console.error('Failed to update test:', err.message);
        res.status(500).json({ error: 'Failed to update test.' });
    }
});

// DELETE /api/tests/:id
router.delete('/:id', requireAuth, validateIdParam('id'), (req, res) => {
    try {
        const existing = db.prepare('SELECT * FROM tests WHERE id = ? AND retired = 0').get(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Test not found' });

        db.transaction(() => {
            for (const p of db.prepare('SELECT id FROM parameters WHERE test_id = ? AND retired = 0').all(req.params.id)) audit.append(req, 'parameter.retired', p.id);
            db.prepare('UPDATE tests SET retired = 1 WHERE id = ? AND retired = 0').run(req.params.id);
            db.prepare('UPDATE parameters SET retired = 1 WHERE test_id = ? AND retired = 0').run(req.params.id);
            audit.append(req, 'test.retired', req.params.id);
        })();
        res.status(204).send();
    } catch (err) {
        console.error('Failed to delete test:', err.message);
        res.status(500).json({ error: 'Failed to delete test.' });
    }
});

module.exports = router;
