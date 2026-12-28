const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const audit = require('../utils/audit');
const { requireAuth } = require('./auth');
const { validateBody } = require('../utils/validate');
const { uploadAndUserAdminLimiter } = require('../middleware/rate-limit');

const DEFAULTS = db.DEFAULT_REPORT_SETTINGS;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

function getImgDir() {
    // SEA mode: data/public/img/ beside the EXE; dev: public/img/
    const isSea = (() => { try { return require('node:sea').isSea(); } catch { return false; } })();
    return isSea
        ? path.join(path.dirname(process.execPath), 'data', 'public', 'img')
        : path.join(__dirname, '..', 'public', 'img');
}

function isValidImageMagicBytes(buffer, ext) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 1) return false;
    if (ext === 'png') {
        return buffer.length >= 8 &&
            buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47 &&
            buffer[4] === 0x0D && buffer[5] === 0x0A && buffer[6] === 0x1A && buffer[7] === 0x0A;
    }
    if (ext === 'jpg') {
        return buffer.length >= 3 &&
            buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
    }
    if (ext === 'webp') {
        return buffer.length >= 12 &&
            buffer.toString('ascii', 0, 4) === 'RIFF' &&
            buffer.toString('ascii', 8, 12) === 'WEBP';
    }
    return false;
}

function deleteCustomLogo(logoUrl, imgDir) {
    if (typeof logoUrl !== 'string' || !logoUrl.startsWith('/img/')) return;
    const filename = path.basename(logoUrl);
    if (!filename || filename === 'lab-tech-pro-logo.png' || !/^logo-[a-zA-Z0-9._-]+$/.test(filename)) {
        return;
    }
    const resolvedDir = path.resolve(imgDir);
    const targetPath = path.resolve(resolvedDir, filename);
    if (!targetPath.startsWith(resolvedDir + path.sep)) return;
    try {
        if (fs.existsSync(targetPath)) {
            fs.unlinkSync(targetPath);
        }
    } catch (err) {
        console.warn('Failed to remove previous custom logo:', err.message);
    }
}

function getStoredSettings() {
    try {
        const row = db.prepare('SELECT settings_json FROM report_settings WHERE id = 1').get();
        if (row && row.settings_json) {
            const parsed = JSON.parse(row.settings_json);
            return { ...DEFAULTS, ...parsed };
        }
    } catch (err) {
        console.error('Failed to read report settings:', err.message);
    }
    return { ...DEFAULTS };
}

function saveStoredSettings(req, settings, action) {
    db.transaction(() => {
        const json = JSON.stringify(settings);
        const existing = db.prepare('SELECT id FROM report_settings WHERE id = 1').get();
        if (existing) {
            db.prepare("UPDATE report_settings SET settings_json = ?, updated_at = datetime('now') WHERE id = 1").run(json);
        } else {
            db.prepare('INSERT INTO report_settings (id, settings_json) VALUES (1, ?)').run(json);
        }
        audit.append(req, action, 1);
    })();
}

// GET /api/report-settings — public read for report printing
router.get('/', (req, res, next) => {
    try {
        const settings = getStoredSettings();
        res.json(settings);
    } catch (err) {
        next(err);
    }
});

// PUT /api/report-settings — admin update
router.put('/', requireAuth, validateBody({
    lab_name: { type: 'string', trim: true, maxLength: 150 },
    lab_name_font_size: { type: 'string', enum: ['small', 'medium', 'standard', 'large', 'xlarge'] },
    address_line: { type: 'string', trim: true, maxLength: 250 },
    contact_numbers: {
        type: 'array',
        maxItems: 10,
        items: { type: 'string', trim: true, maxLength: 40 },
    },
    logo_url: { type: 'string', trim: true, maxLength: 300, pattern: /^\/img\/[a-zA-Z0-9._-]+$/ },
    report_title: { type: 'string', trim: true, maxLength: 120 },
    signatures: {
        type: 'array',
        maxItems: 10,
        items: {
            type: 'object',
            fields: {
                name: { type: 'string', trim: true, maxLength: 100 },
                credentials: { type: 'string', trim: true, maxLength: 150 },
                phone: { type: 'string', trim: true, maxLength: 40 },
            },
        },
    },
    disclaimer_lines: { type: 'string', maxLength: 1000 },
    accent_color: { type: 'string', trim: true, pattern: /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/ },
    show_referred_by: { type: 'boolean' },
    show_specimen: { type: 'boolean' },
    show_pin: { type: 'boolean' },
    show_timestamp: { type: 'boolean' },
    show_disclaimer_note: { type: 'boolean' },
}), (req, res) => {
    try {
        const current = getStoredSettings();
        const body = req.body || {};

        const updated = {
            lab_name: typeof body.lab_name === 'string' ? body.lab_name.trim() : current.lab_name,
            lab_name_font_size: ['small', 'medium', 'standard', 'large', 'xlarge'].includes(body.lab_name_font_size)
                ? body.lab_name_font_size
                : (current.lab_name_font_size || 'standard'),
            address_line: typeof body.address_line === 'string' ? body.address_line.trim() : current.address_line,
            contact_numbers: Array.isArray(body.contact_numbers)
                ? body.contact_numbers.map(n => String(n).trim()).filter(Boolean)
                : current.contact_numbers,
            logo_url: typeof body.logo_url === 'string' ? body.logo_url.trim() : current.logo_url,
            report_title: typeof body.report_title === 'string' ? body.report_title.trim() : current.report_title,
            signatures: Array.isArray(body.signatures)
                ? body.signatures.map(s => ({
                    name: String(s.name || '').trim(),
                    credentials: String(s.credentials || '').trim(),
                    phone: String(s.phone || '').trim(),
                })).filter(s => s.name.length > 0)
                : current.signatures,
            disclaimer_lines: typeof body.disclaimer_lines === 'string' ? body.disclaimer_lines : current.disclaimer_lines,
            accent_color: typeof body.accent_color === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(body.accent_color.trim())
                ? body.accent_color.trim()
                : current.accent_color,
            show_referred_by: typeof body.show_referred_by === 'boolean' ? body.show_referred_by : current.show_referred_by,
            show_specimen: typeof body.show_specimen === 'boolean' ? body.show_specimen : current.show_specimen,
            show_pin: typeof body.show_pin === 'boolean' ? body.show_pin : current.show_pin,
            show_timestamp: typeof body.show_timestamp === 'boolean' ? body.show_timestamp : current.show_timestamp,
            show_disclaimer_note: typeof body.show_disclaimer_note === 'boolean' ? body.show_disclaimer_note : current.show_disclaimer_note,
        };

        saveStoredSettings(req, updated, 'report_settings.updated');
        res.json({ success: true, settings: updated });
    } catch (err) {
        console.error('Failed to save settings:', err.message);
        res.status(500).json({ error: 'Failed to save settings.' });
    }
});

// POST /api/report-settings/logo — upload logo image (base64)
router.post('/logo', requireAuth, uploadAndUserAdminLimiter, (req, res) => {
    const { imageBase64 } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'imageBase64 string is required' });
    }

    const matches = imageBase64.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!matches) {
        return res.status(400).json({ error: 'Invalid image format. Only PNG, JPEG, and WebP base64 data URLs are allowed.' });
    }

    const rawExt = matches[1].toLowerCase();
    const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
    const buffer = Buffer.from(matches[2], 'base64');

    if (buffer.length < 1 || buffer.length > MAX_LOGO_BYTES) {
        return res.status(400).json({ error: 'Image size must be between 1 byte and 5MB' });
    }

    if (!isValidImageMagicBytes(buffer, ext)) {
        return res.status(400).json({ error: 'Image file content does not match declared format' });
    }

    try {
        const filename = `logo-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
        const imgDir = getImgDir();
        fs.mkdirSync(imgDir, { recursive: true });
        const targetPath = path.join(imgDir, filename);

        fs.writeFileSync(targetPath, buffer, { flag: 'wx' });

        const settings = getStoredSettings();
        const prevLogoUrl = settings.logo_url;
        const logoUrl = `/img/${filename}`;
        settings.logo_url = logoUrl;
        try {
            saveStoredSettings(req, settings, 'report_settings.logo_changed');
        } catch (err) {
            // Only remove the new file this request exclusively created. The old
            // logo remains referenced and untouched if the database rolls back.
            try { fs.unlinkSync(targetPath); } catch { /* Unreferenced file may remain after an I/O failure. */ }
            throw err;
        }

        deleteCustomLogo(prevLogoUrl, imgDir);

        res.json({ success: true, logo_url: logoUrl, settings });
    } catch (err) {
        console.error('Failed to upload logo:', err.message);
        res.status(500).json({ error: 'Failed to upload logo.' });
    }
});

// POST /api/report-settings/reset — reset to defaults
router.post('/reset', requireAuth, (req, res) => {
    try {
        const current = getStoredSettings();
        saveStoredSettings(req, DEFAULTS, 'report_settings.reset');
        deleteCustomLogo(current.logo_url, getImgDir());
        res.json({ success: true, settings: { ...DEFAULTS } });
    } catch (err) {
        console.error('Failed to reset settings:', err.message);
        res.status(500).json({ error: 'Failed to reset settings.' });
    }
});

module.exports = router;
