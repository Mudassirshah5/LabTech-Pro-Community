/**
 * Bulk-import tests + parameters from a JSON file into the database.
 *
 * Usage:
 *   node seed/seed-tests.js seed/tests.example.json
 *
 * Input file format — an array of tests:
 * [
 *   {
 *     "name": "CBC",
 *     "price": 100,
 *     "parameters": [
 *       { "name": "Hemoglobin", "unit": "g/dL", "normal_range": "13-17" },
 *       { "name": "WBC", "unit": "10^3/uL", "normal_range": "4-11" }
 *     ]
 *   }
 * ]
 *
 * This is meant to make it fast to load the ~100 existing panels once,
 * instead of typing each one into the UI. Existing tests with the same
 * name are skipped (not overwritten) — delete them first via the API
 * if you need to re-import.
 */
const fs = require('fs');
const path = require('path');
const db = require('../db');

const inputPath = process.argv[2];
if (!inputPath) {
    console.error('Usage: node seed/seed-tests.js <path-to-tests.json>');
    process.exit(1);
}

const raw = fs.readFileSync(path.resolve(inputPath), 'utf8');
const tests = JSON.parse(raw);

if (!Array.isArray(tests)) {
    console.error('Input file must contain a JSON array of tests.');
    process.exit(1);
}

const insertTest = db.prepare('INSERT INTO tests (name, price) VALUES (?, ?)');
const insertParam = db.prepare(
    'INSERT INTO parameters (test_id, name, unit, normal_range) VALUES (?, ?, ?, ?)'
);
const findTest = db.prepare('SELECT id FROM tests WHERE name = ?');

let added = 0;
let skipped = 0;

const run = db.transaction((items) => {
    for (const t of items) {
        if (!t.name || t.price === undefined || t.price === null) {
            console.warn(`Skipping entry with missing name/price: ${t.name}`);
            skipped++;
            continue;
        }
        if (findTest.get(t.name)) {
            console.log(`Skipping "${t.name}" — already exists.`);
            skipped++;
            continue;
        }
        const info = insertTest.run(t.name, t.price);
        (t.parameters || []).forEach((p) => {
            insertParam.run(info.lastInsertRowid, p.name, p.unit || null, p.normal_range || null);
        });
        added++;
    }
});

run(tests);

console.log(`Done. Added ${added} test(s), skipped ${skipped}.`);
