const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { createHash } = require('node:crypto');
const db = require('../db');
const audit = require('../utils/audit');
const { validateBody } = require('../utils/validate');
const { strictAuthIpLimiter, strictAuthUserLimiter } = require('../middleware/rate-limit');

// ─── Admin inactivity timeout constant ───────────────────────────────────────
// Expire admin session if away/idle from admin routes for longer than 60 seconds.
const ADMIN_IDLE_TIMEOUT_MS = 60 * 1000;
const findAdmin = db.prepare('SELECT password_hash FROM users WHERE id = ?');

// The session store needs only a fingerprint, so an offline reset can revoke
// sessions without a schema change or retaining the password hash in a session.
function credentialFingerprint(hash) {
    return createHash('sha256').update(hash).digest('hex');
}

function adminSessionFields({ id, username, password_hash }) {
    return { userId: id, username, admin_last_active: Date.now(), adminCredential: credentialFingerprint(password_hash) };
}

/**
 * Checks that the admin account still exists and the session is within its idle timeout.
 * If revoked or expired, clears the authentication fields and returns false.
 * If valid: updates admin_last_active to Date.now() and returns true.
 */
function checkAdminSession(req, refresh = true) {
    if (!req.session || !req.session.userId) {
        return false;
    }

    const now = Date.now();
    const lastActive = req.session.admin_last_active;
    const admin = findAdmin.get(req.session.userId);

    if (!Number.isFinite(lastActive) || now - lastActive > ADMIN_IDLE_TIMEOUT_MS ||
        !admin || req.session.adminCredential !== credentialFingerprint(admin.password_hash)) {
        delete req.session.userId;
        delete req.session.username;
        delete req.session.admin_last_active;
        delete req.session.adminAwayAt;
        delete req.session.adminCredential;
        return false;
    }

    // Within timeout window (or fresh login) — update activity timestamp
    if (refresh) {
        req.session.admin_last_active = now;
        delete req.session.adminAwayAt;
    }
    return true;
}

// ─── requireAuth middleware (exported for use by other route files) ───────────
function requireAuth(req, res, next) {
    if (!checkAdminSession(req)) {
        return res.status(401).json({ error: 'Admin session expired. Please log in again.' });
    }
    next();
}

// POST /api/auth/setup — Create the first admin user (only if DB has 0 users)
router.post('/setup', strictAuthIpLimiter, strictAuthUserLimiter, validateBody({
    username: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 64 },
    password: { type: 'string', required: true, minLength: 6, maxLength: 128 },
}), async (req, res, next) => {
    try {
        const count = db.prepare('SELECT count(*) AS c FROM users').get().c;
        if (count > 0) {
            return res.status(403).json({ error: 'Setup already complete. Admins exist.' });
        }

        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password are required' });
        }
        if (typeof password !== 'string' || password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters long' });
        }

        const hash = await bcrypt.hash(password, 10);
        const result = audit.mutate(req, 'admin.created', null, () => db.prepare(`
            INSERT INTO users (username, password_hash)
            SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)
        `).run(username, hash));
        if (!result.changes) return res.status(403).json({ error: 'Setup already complete. Admins exist.' });

        req.session.regenerate((regenErr) => {
            if (regenErr) {
                console.error('Session initialization failed:', regenErr.message);
                return res.status(500).json({ error: 'Session initialization failed.' });
            }
            Object.assign(req.session, adminSessionFields({ id: result.lastInsertRowid, username, password_hash: hash }));

            res.status(201).json({ success: true, message: 'Admin account created successfully.' });
        });
    } catch (err) {
        console.error('Setup failed:', err.message);
        res.status(500).json({ error: 'Failed to create admin account.' });
    }
});

// GET /api/auth/status — Check if any admins exist (for first-time setup UI)
router.get('/status', (req, res) => {
    try {
        const count = db.prepare('SELECT count(*) AS c FROM users').get().c;
        res.json({ hasAdmins: count > 0 });
    } catch (err) {
        console.error('Auth status check failed:', err.message);
        res.status(500).json({ error: 'Failed to check admin status.' });
    }
});
router.post('/login', strictAuthIpLimiter, strictAuthUserLimiter, validateBody({
    username: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 64 },
    password: { type: 'string', required: true, minLength: 1, maxLength: 128 },
}), async (req, res) => {
    const { username, password } = req.body || {};

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }

    try {
        const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
        if (!user) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        req.session.regenerate((regenErr) => {
            if (regenErr) {
                console.error('Session initialization failed:', regenErr.message);
                return res.status(500).json({ error: 'Session initialization failed.' });
            }
            const signedIn = { session: adminSessionFields(user) };
            try {
                const accepted = db.transaction(() => {
                    if (!checkAdminSession(signedIn, false)) return false;
                    audit.append(signedIn, 'auth.login', user.id);
                    return true;
                })();
                if (!accepted) return res.status(401).json({ error: 'Admin credentials changed. Please log in again.' });
            } catch {
                return res.status(500).json({ error: 'Login audit could not be recorded.' });
            }
            Object.assign(req.session, signedIn.session);

            res.json({
                success: true,
                user: { id: user.id, username: user.username },
            });
        });
    } catch (err) {
        console.error('Authentication failed:', err.message);
        res.status(500).json({ error: 'Authentication failed.' });
    }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
    const who = audit.actor(req);
    const signedOut = { session: req.session };
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({ error: 'Could not log out' });
        }
        res.clearCookie('labtech.sid');
        if (who.id) {
            try {
                db.transaction(() => audit.append(signedOut, 'auth.logout', who.id))();
            } catch {
                return res.status(500).json({ error: 'Signed out, but the logout audit could not be recorded.' });
            }
        }
        res.json({ success: true });
    });
});

// GET /api/auth/me — checks session validity and updates activity timestamp
router.get('/me', (req, res) => {
    if (!checkAdminSession(req)) {
        return res.json({ loggedIn: false });
    }
    res.json({
        loggedIn: true,
        user: { id: req.session.userId, username: req.session.username },
    });
});

// POST /api/auth/ping — heartbeat from active admin pages
router.post('/ping', (req, res) => {
    if (!checkAdminSession(req)) {
        return res.status(401).json({ loggedIn: false, error: 'Admin session expired' });
    }
    res.json({ success: true, admin_last_active: req.session.admin_last_active });
});

// Backwards compatibility no-ops
router.post('/admin-away', (req, res) => res.status(204).end());
router.post('/admin-return', (req, res) => res.status(204).end());

module.exports = router;
module.exports.requireAuth = requireAuth;
module.exports.checkAdminSession = checkAdminSession;
module.exports.adminSessionFields = adminSessionFields;
