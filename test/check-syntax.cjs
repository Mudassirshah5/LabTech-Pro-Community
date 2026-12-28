'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const listed = spawnSync('git', [
    'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
    '*.js', '*.cjs', '*.mjs', 'public/*.html',
], { cwd: root, encoding: 'utf8', windowsHide: true });
if (listed.error) throw listed.error;
if (listed.status !== 0) throw new Error('Could not enumerate source files for syntax verification.');

function check(name, args, input) {
    const result = spawnSync(process.execPath, ['--check', ...args], {
        cwd: root, input, encoding: 'utf8', windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        console.error(`Syntax check failed: ${name}`);
        process.stderr.write(result.stderr);
        process.exitCode = 1;
    }
}

let scripts = 0;
let inlineScripts = 0;
for (const name of new Set(listed.stdout.split('\0').filter(Boolean))) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue; // A tracked file removed from this working copy.
    if (!name.endsWith('.html')) {
        scripts++;
        check(name, [file]);
        continue;
    }
    const html = fs.readFileSync(file, 'utf8');
    for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const type = /\btype\s*=\s*["']?([^\s"'>]+)/i.exec(attributes)?.[1].toLowerCase();
        if (!script.trim() || (type && !['module', 'text/javascript', 'application/javascript'].includes(type))) continue;
        inlineScripts++;
        check(name, ['--input-type=' + (type === 'module' ? 'module' : 'commonjs'), '-'], script);
    }
}
if (!scripts || !inlineScripts) throw new Error('Could not find the expected JavaScript and HTML scripts.');
if (!process.exitCode) console.log(`Syntax verified for ${scripts} JavaScript files and ${inlineScripts} inline scripts.`);
