const fs = require('node:fs');
const path = require('node:path');
const { isSea } = require('node:sea');
const versionParts = value => { if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw new Error('Invalid version'); };

function readAppVersion(appRoot = isSea() ? path.join(path.dirname(process.execPath), 'data') : path.join(__dirname, '..')) {
    const packagePath = path.join(appRoot, 'package.json');
    const metadata = JSON.parse(fs.readFileSync(packagePath, 'utf8').replace(/^\uFEFF/, ''));
    const { version } = metadata;
    try { versionParts(version); }
    catch {
        throw new Error('package.json must declare a stable application version in MAJOR.MINOR.PATCH format.');
    }
    return version;
}

module.exports = { readAppVersion };
