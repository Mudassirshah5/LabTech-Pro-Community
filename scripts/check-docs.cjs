'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const docs = ['README.md', 'AGENTS.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md',
    'CONTRIBUTING.md', 'ROADMAP.md', 'SECURITY.md', 'SUPPORT.md', 'test/README.md',
    ...fs.readdirSync(path.join(root, 'docs')).filter(file => file.endsWith('.md')).map(file => 'docs/' + file)];

let checked = 0;
const errors = [];
function check(file, target) {
    if (/^(?:[a-z]+:|\/\/)/i.test(target)) return; // No network access in this check.
    const [pathname, fragment] = target.split('#', 2);
    const resolved = path.resolve(root, path.dirname(file), decodeURIComponent(pathname || path.basename(file)));
    if (!resolved.startsWith(root + path.sep) || !fs.existsSync(resolved)) {
        errors.push(file + ': unresolved local link ' + target);
    } else if (fragment && resolved.endsWith('.md')) {
        const headings = [...fs.readFileSync(resolved, 'utf8').matchAll(/^#{1,6}\s+(.+)$/gm)]
            .map(match => match[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-'));
        if (!headings.includes(fragment)) errors.push(file + ': unresolved section ' + target);
    }
    checked++;
}
for (const file of docs) {
    const content = fs.readFileSync(path.join(root, file), 'utf8');
    // Ignore fenced code samples.
    const text = content.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '');
    for (const match of text.matchAll(/\]\(([^\s)]+)\)/g)) check(file, match[1]);
    for (const match of text.matchAll(/\b(?:href|src|srcset)\s*=\s*"([^"]+)"/g)) check(file, match[1]);
}
for (const name of ['LICENSE', '.github/workflows/verify.yml', '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_request.yml', '.github/pull_request_template.md']) {
    if (!fs.existsSync(path.join(root, name))) errors.push('Missing repository file: ' + name);
}
if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
} else console.log('Verified ' + checked + ' local links across ' + docs.length + ' documents and required repository files.');
