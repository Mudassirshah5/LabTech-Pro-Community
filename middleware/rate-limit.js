/**
 * Pure-JS in-memory rate-limiting middleware for LabTech Pro.
 *
 * Architecture note:
 * LabTech Pro runs on a single Windows PC as a single Node.js process, so an
 * in-memory Map store is sufficient and avoids external/native dependencies.
 * If LabTech Pro is ever deployed across multiple clustered processes or
 * containers, replace this in-memory Map with a shared store such as Redis.
 */

const MINUTE_MS = 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * MINUTE_MS;

function getUserOrIpKey(req) {
    if (req.session && req.session.userId !== undefined && req.session.userId !== null) {
        return `user:${req.session.userId}`;
    }
    return `ip:${req.ip || 'unknown'}`;
}

/**
 * Creates a fixed-window rate-limiting Express middleware backed by a Map.
 *
 * @param {object} options
 * @param {string} options.name - Identifier used in warning logs.
 * @param {number} options.windowMs - Window duration in milliseconds.
 * @param {number} options.max - Maximum requests allowed per key per window.
 * @param {(req: import('express').Request) => (string|null)} [options.keyGenerator]
 * @param {(req: import('express').Request) => boolean} [options.skip]
 */
function createRateLimiter({ name, windowMs, max, keyGenerator, skip }) {
    const store = new Map();
    const pruneIntervalMs = Math.max(MINUTE_MS, windowMs);

    const pruneTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of store.entries()) {
            if (now >= entry.resetAt) {
                store.delete(key);
            }
        }
    }, pruneIntervalMs);

    if (typeof pruneTimer.unref === 'function') {
        pruneTimer.unref();
    }

    return function rateLimitMiddleware(req, res, next) {
        if (typeof skip === 'function' && skip(req)) {
            return next();
        }

        const key = typeof keyGenerator === 'function'
            ? keyGenerator(req)
            : `ip:${req.ip || 'unknown'}`;

        if (!key) {
            return next();
        }

        const now = Date.now();
        let entry = store.get(key);

        if (!entry || now >= entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            store.set(key, entry);
        }

        entry.count += 1;

        const remaining = Math.max(0, max - entry.count);
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(remaining));

        if (entry.count > max) {
            const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfter));
            console.warn(`[RateLimit] ${name} exceeded — retryAfter=${retryAfter}s`);
            return res.status(429).json({
                error: 'Too many requests. Please try again later.',
                retryAfter,
            });
        }

        return next();
    };
}

// ─── Tiered Limiters ──────────────────────────────────────────────────────────

// Strict Auth / Credential / License Limiter (per-IP: 10 req / 15 min)
const strictAuthIpLimiter = createRateLimiter({
    name: 'strict-auth-ip',
    windowMs: FIFTEEN_MINUTES_MS,
    max: 10,
    keyGenerator: (req) => `ip:${req.ip || 'unknown'}`,
});

// Strict Auth / Credential Limiter (per-username or per-userId: 5 req / 15 min)
const strictAuthUserLimiter = createRateLimiter({
    name: 'strict-auth-user',
    windowMs: FIFTEEN_MINUTES_MS,
    max: 5,
    keyGenerator: (req) => {
        if (req.session && req.session.userId !== undefined && req.session.userId !== null) {
            return `user:${req.session.userId}`;
        }
        const rawUsername = req.body && typeof req.body.username === 'string'
            ? req.body.username.trim().toLowerCase()
            : '';
        if (rawUsername) {
            return `username:${rawUsername}`;
        }
        return null;
    },
});

// Upload & User Admin Limiter (20 req / 15 min per user/IP)
const uploadAndUserAdminLimiter = createRateLimiter({
    name: 'upload-and-user-admin',
    windowMs: FIFTEEN_MINUTES_MS,
    max: 20,
    keyGenerator: getUserOrIpKey,
});

// Outbound Update Check Limiter (10 req / 15 min per user/IP)
const updateCheckLimiter = createRateLimiter({
    name: 'update-check',
    windowMs: FIFTEEN_MINUTES_MS,
    max: 10,
    keyGenerator: getUserOrIpKey,
});

// Clinical & Admin Mutation Limiter (60 req / 1 min per user/IP for POST/PUT/PATCH/DELETE)
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const clinicalMutationLimiter = createRateLimiter({
    name: 'clinical-mutation',
    windowMs: MINUTE_MS,
    max: 60,
    keyGenerator: getUserOrIpKey,
    skip: (req) => !MUTATION_METHODS.has(req.method),
});

// Relaxed Read Limiter (200 req / 1 min per user/IP for GET /api/*, excluding auth heartbeat/status checks)
const READ_SKIP_PATHS = new Set(['/auth/me', '/auth/ping', '/auth/status']);
const relaxedReadLimiter = createRateLimiter({
    name: 'relaxed-read',
    windowMs: MINUTE_MS,
    max: 200,
    keyGenerator: getUserOrIpKey,
    skip: (req) => req.method !== 'GET' || READ_SKIP_PATHS.has(req.path),
});

module.exports = {
    createRateLimiter,
    strictAuthIpLimiter,
    strictAuthUserLimiter,
    uploadAndUserAdminLimiter,
    updateCheckLimiter,
    clinicalMutationLimiter,
    relaxedReadLimiter,
};
