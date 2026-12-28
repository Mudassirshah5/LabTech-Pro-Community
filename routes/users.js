const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const audit = require('../utils/audit');
const { requireAuth, checkAdminSession, adminSessionFields } = require('./auth');
const { validateBody, validateIdParam } = require('../utils/validate');
const {
    strictAuthIpLimiter,
    strictAuthUserLimiter,
    uploadAndUserAdminLimiter,
} = require('../middleware/rate-limit');

// Protect all user management routes
router.use(requireAuth);

// GET /api/users - List all admin users (no passwords)
router.get('/', (req, res) => {
    try {
        const users = db.prepare('SELECT id, username, created_at FROM users ORDER BY created_at ASC').all();
        res.json({ success: true, users });
    } catch (err) {
        console.error('Failed to fetch users:', err.message);
        res.status(500).json({ error: 'Failed to fetch users.' });
    }
});

// POST /api/users - Add a new admin user
router.post('/', uploadAndUserAdminLimiter, validateBody({
    username: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 64 },
    password: { type: 'string', required: true, minLength: 6, maxLength: 128 },
}), async (req, res) => {
    const { username, password } = req.body || {};

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }

    if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    try {
        // Check if username already exists
        const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
        if (existing) {
            return res.status(400).json({ error: 'Username already exists' });
        }

        const hash = await bcrypt.hash(password, 10);
        if (!checkAdminSession(req)) return res.status(401).json({ error: 'Admin session expired.' });
        const result = audit.mutate(req, 'admin.created', null, () => db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, hash));
        
        res.json({ success: true, id: result.lastInsertRowid });
    } catch (err) {
        if (err.message && err.message.includes('UNIQUE')) {
            return res.status(409).json({ error: 'Username already exists' });
        }
        console.error('Failed to create user:', err.message);
        res.status(500).json({ error: 'Failed to create user.' });
    }
});

// DELETE /api/users/:id - Delete an admin user
router.delete('/:id', uploadAndUserAdminLimiter, validateIdParam('id'), (req, res) => {
    const userId = req.params.id;

    if (userId === req.session.userId) {
        return res.status(400).json({ error: 'Cannot delete your own currently logged-in account.' });
    }

    try {
        // Prevent deleting the last user
        const countRow = db.prepare('SELECT COUNT(*) as count FROM users').get();
        if (countRow.count <= 1) {
            return res.status(400).json({ error: 'Cannot delete the last remaining admin user. The system must have at least one admin.' });
        }

        const result = audit.mutate(req, 'admin.deleted', userId, () => db.prepare('DELETE FROM users WHERE id = ?').run(userId));
        if (result.changes === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Failed to delete user:', err.message);
        res.status(500).json({ error: 'Failed to delete user.' });
    }
});

// PUT /api/users/me/password - Change logged-in user's password
router.put('/me/password', strictAuthIpLimiter, strictAuthUserLimiter, validateBody({
    currentPassword: { type: 'string', required: true, minLength: 1, maxLength: 128 },
    newPassword: { type: 'string', required: true, minLength: 6, maxLength: 128 },
}), async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    const userId = req.session.userId;

    if (!userId) {
        return res.status(401).json({ error: 'Not authenticated' });
    }

    if (!currentPassword || !newPassword) {
        return res.status(400).json({ error: 'Current password and new password are required' });
    }

    if (newPassword.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    try {
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Verify current password
        const match = await bcrypt.compare(currentPassword, user.password_hash);
        if (!match) {
            return res.status(401).json({ error: 'Incorrect current password' });
        }

        // Hash and save new password
        const hash = await bcrypt.hash(newPassword, 10);
        const changed = db.transaction(() => {
            if (!checkAdminSession(req)) return false;
            // Attribute the event while the current credential is still valid.
            audit.append(req, 'admin.password_changed', userId);
            const update = db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
                .run(hash, userId, user.password_hash);
            if (!update.changes) throw Object.assign(new Error('Admin credentials changed. Please log in again.'), { status: 401 });
            return true;
        })();
        if (!changed) return res.status(401).json({ error: 'Admin session expired. Please log in again.' });
        req.session.regenerate(err => {
            if (err) {
                return res.status(500).json({ error: 'Password updated. Sign in again with the new password.' });
            }
            Object.assign(req.session, adminSessionFields({ ...user, password_hash: hash }));
            res.json({ success: true });
        });
    } catch (err) {
        if (err.status === 401) return res.status(401).json({ error: err.message });
        console.error('Failed to change password:', err.message);
        res.status(500).json({ error: 'Failed to change password.' });
    }
});

module.exports = router;
