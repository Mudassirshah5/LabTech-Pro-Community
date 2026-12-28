'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Discover the existing suites consistently without relying on shell globbing.
const tests = fs.readdirSync(__dirname, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.test.js'))
    .map(entry => path.join(__dirname, entry.name)).sort();
if (!tests.length) throw new Error('No automated test suites found.');

const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...tests], {
    cwd: path.dirname(__dirname), stdio: 'inherit', windowsHide: true,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
