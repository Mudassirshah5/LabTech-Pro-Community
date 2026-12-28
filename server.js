// Node.js version guard (built-in unflagged node:sqlite requires >= 22.13.0)
const [nodeMajor, nodeMinor] = (process.versions.node || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
    console.error(`LabTech Pro needs Node.js 22.13 or newer (v24 LTS recommended). You have v${process.versions.node}. Download the LTS installer from nodejs.org.`);
    process.exit(1);
}

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');

// Offline recovery commands run before licensing, database initialization and the HTTP listener.
if (process.argv.includes('--recovery-inventory')) {
    if (typeof RECOVERY_FILES === 'undefined') throw new Error('Use the portable recovery build.');
    console.log(JSON.stringify(RECOVERY_FILES));
    return;
}
if (['--inspect-recovery', '--inspect-backup-copy'].includes(process.argv[2])) {
    const verifier = require('./utils/restore-inspect');
    const [root, key] = process.argv.slice(3);
    const schemaDigest = typeof RECOVERY_FILES === 'undefined' ? undefined : RECOVERY_FILES['data/db/schema.sql'];
    const check = process.argv[2] === '--inspect-recovery' ? verifier.inspect(root, key, schemaDigest)
        : verifier.inspectExport(root, key, path.join(path.dirname(process.execPath), 'data/db/schema.sql'), schemaDigest);
    check.then(result => console.log(JSON.stringify(result)))
        .catch(() => { console.error('Backup verification failed. Check the catalog, checksum and installed schema.'); process.exitCode = 1; });
    return;
}

// A recovered portable installation remains inactive through preparation and interrupted cutovers.
if (require('node:sea').isSea()) {
    const folder = path.dirname(process.execPath);
    const receipt = path.join(folder, 'recovery.json');
    if (fs.lstatSync(receipt, { throwIfNoEntry: false })) {
        const { id } = JSON.parse(fs.readFileSync(receipt, 'utf8'));
        const active = path.join(folder, 'active.id');
        if (!/^[a-f0-9]{32}$/.test(id) || !fs.existsSync(active) || fs.readFileSync(active, 'utf8') !== id) {
            console.error('Recovery installation inactive. Complete verified cutover from the original installation.');
            process.exit(1);
        }
    }
}

// Explicit owner maintenance mode. Never exposed through the HTTP listener.
if (process.argv[2] === '--clinical-access') {
    require('./utils/clinical-access').run(process.argv.slice(3)).catch(err => {
        console.error(err.message);
        process.exitCode = 1;
    });
    return;
}

// Load environment variables from .env if present (built into Node.js)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
}

const { listenerConfig, localRequests } = require('./middleware/localhost');
let listener;
try {
    listener = listenerConfig(process.env);
} catch (err) {
    console.error('Configuration error:', err.message);
    process.exit(1);
}

const { validateBody } = require('./utils/validate');
const { readAppVersion } = require('./utils/app-version');
const {
    strictAuthIpLimiter,
    clinicalMutationLimiter,
    relaxedReadLimiter,
} = require('./middleware/rate-limit');

const express = require('express');
const session = require('express-session');
const db = require('./db');

// Resolve paths relative to EXE in SEA mode, __dirname in dev mode
const isSea = (() => { try { return require('node:sea').isSea(); } catch { return false; } })();
const APP_ROOT = isSea ? path.join(path.dirname(process.execPath), 'data') : __dirname;
const backups = require('./utils/automatic-backups').automaticBackups(APP_ROOT);
const PUBLIC_PATH = path.join(APP_ROOT, 'public');

const authRouter = require('./routes/auth');
const testsRouter = require('./routes/tests');
const patientsRouter = require('./routes/patients');
const visitsRouter = require('./routes/visits');
const reportsRouter = require('./routes/reports');
const reportSettingsRouter = require('./routes/report-settings');
const { specimenTypesRouter, referralSourcesRouter } = require('./routes/options');
const usersRouter = require('./routes/users');

const app = express();
app.disable('x-powered-by');
app.use(localRequests);
app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
let SESSION_SECRET = process.env.SESSION_SECRET;

if (!SESSION_SECRET) {
    console.warn('⚠️  Warning: SESSION_SECRET is not set. Using a random per-start secret (sessions end when the app restarts).');
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
}

app.post('/api/report-settings/logo', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '1mb' }));

// Session middleware
app.use(
    session({
        name: 'labtech.community.sid',
        secret: SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: {
            maxAge: 24 * 60 * 60 * 1000, // 24 hours
            httpOnly: true,
            sameSite: 'strict',
        },
    })
);

// Relaxed read rate limiter for all GET /api/* routes (excludes /api/auth/me, /ping, /status)
app.use('/api', relaxedReadLimiter);

app.get('/api/about', (req, res) => {
    let version;
    try {
        version = readAppVersion(APP_ROOT);
    } catch (e) {
        console.error('Failed to read current version:', e.message);
        return res.status(500).json({ error: 'Could not determine the installed application version.' });
    }
    res.json({
        version,
        edition: "community",
    });
});

// Public Authentication API routes
app.use('/api/auth', authRouter);

// Protected API routes
app.use('/api/tests', clinicalMutationLimiter, testsRouter);
app.use('/api/patients', clinicalMutationLimiter, patientsRouter);
app.use('/api/visits', clinicalMutationLimiter, visitsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/report-settings', clinicalMutationLimiter, reportSettingsRouter);
app.use('/api/specimen-types', clinicalMutationLimiter, specimenTypesRouter);
app.use('/api/referral-sources', clinicalMutationLimiter, referralSourcesRouter);
app.get('/api/backups/status', authRouter.requireAuth, (_req, res) => res.set('Cache-Control', 'no-store').json(backups.status));
app.use('/api/users', usersRouter);
const clock = require('./utils/lab-clock');
const { visitActivity } = require('./utils/dashboard-analytics');
app.use('/api/lab-clock', require('./routes/lab-clock'));
app.use('/api/audit', require('./routes/audit'));

// Protected Dashboard stats
app.get('/api/stats', (req, res, next) => {
    try {
        const totalPatients = db.prepare('SELECT COUNT(*) AS c FROM patients').get().c;
        const totalTests = db.prepare('SELECT COUNT(*) AS c FROM tests WHERE retired = 0').get().c;
        const pendingVisits = db.prepare("SELECT COUNT(*) AS c FROM visits WHERE status = 'pending'").get().c;
        const { today, timezone } = clock.calendar();
        const end = clock.addDays(today, 1);
        const todayVisits = db
            .prepare(`SELECT COUNT(*) AS c FROM visits v WHERE status != 'voided' AND ${clock.visitRange}`)
            .get(today, end).c;
        // Cash collected today is dated by the payment ledger, not the visit's order date.
        const todayRevenue = require('./utils/dashboard-revenue').collectionsOn(db, today);
        const recentVisits = db
            .prepare(
                `SELECT v.id, v.pin, v.total_amount, v.paid_amount, v.status, v.created_at, v.recorded_timezone, p.name AS patient_name
                 FROM visits v JOIN visit_patient_history p ON p.visit_id = v.id
                 WHERE v.status != 'voided'
                 ORDER BY v.created_at DESC LIMIT 10`
            )
            .all();

        res.json({
            totalPatients,
            totalTests,
            pendingVisits,
            today,
            timezone,
            todayVisits,
            todayRevenue,
            recentVisits,
        });
    } catch (err) {
        next(err);
    }
});

// Read-only operational aggregates use the same localhost controls as stats.
app.get('/api/dashboard/visit-activity', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (Object.keys(req.query).length) return res.status(400).json({ error: 'Visit activity uses the last seven laboratory business dates.' });
    try {
        const { today } = clock.calendar();
        res.json({ days: visitActivity(db, today) });
    } catch (err) {
        next(err);
    }
});

// Root route
app.get('/', (req, res) => {
    res.redirect('/index.html');
});

// Server-side guard for admin-only HTML pages (keeps /admin.html open as the login page)
const ADMIN_ONLY_PAGES = new Set([
    '/audit.html',
    '/manage-tests.html',
    '/manage-users.html',
    '/manage-options.html',
    '/report-settings.html',
    '/reports.html',
]);

app.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    // Bundled assets and uploaded logos have portable names. Require that spelling
    // so the static server and the authorization check resolve the same file on Windows.
    if (!/^\/(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*$/i.test(req.path) ||
        req.path.split('/').some(segment => segment.endsWith('.'))) {
        return res.sendStatus(404);
    }
    if (ADMIN_ONLY_PAGES.has(req.path.toLowerCase())) {
        if (!authRouter.checkAdminSession(req)) {
            return res.redirect('/admin.html');
        }
    }
    next();
});

// Protected static files (public folder)
// In SEA mode this serves from data/public/ beside the EXE.
// In dev mode this serves from public/ in the project root (unchanged).
app.use(express.static(PUBLIC_PATH));

// Fallback 404 for unknown API routes
app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
});

// Centralized error handler
app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Invalid JSON in request body.' });
    }
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Request payload is too large.' });
    }
    if (err.expose) {
        return res.status(err.status || 400).json({ error: err.message });
    }
    console.error('[Server Error]', err.message);
    res.status(500).json({ error: 'An internal server error occurred.' });
});

function startServer({ host: bindHost, port }) {
    const server = app.listen(port, bindHost, () => {
        backups.run();
        const address = net.isIPv6(bindHost) ? `[${bindHost}]` : bindHost;
        console.log(`LabTech Pro Community running at http://${address}:${port}`);
        
        // Auto-open browser in production
        if (isSea || process.argv.includes('--open-browser')) {
            const browserHost = !isSea && bindHost === '127.0.0.1' ? 'localhost' : address;
            const { exec } = require('child_process');
            exec(`start http://${browserHost}:${port}`);
        }
    });

    server.once('close', backups.stop);
    server.on('error', (err) => {
        console.error(`Error: Failed to start server on port ${port} (${err.code || 'UNKNOWN'}).`);
        process.exit(1);
    });
}

startServer(listener);
