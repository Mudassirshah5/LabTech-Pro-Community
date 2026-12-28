/**
 * admin-guard.js — Admin session activity keeper and auto-lock guard.
 *
 * Included on all admin-protected pages (admin.html, manage-tests.html, reports.html,
 * manage-options.html, report-settings.html).
 *
 * How it works:
 * 1. While the admin page is open and actively used, it pings POST /api/auth/ping
 *    every 25 seconds to keep req.session.admin_last_active fresh on the server.
 * 2. When the user navigates away to non-admin pages (Dashboard, New Entry, My Entries, etc.),
 *    admin-guard.js is not present, so no pings are sent.
 * 3. After 60 seconds of no admin activity, the server automatically expires the admin session.
 * 4. When returning to an admin page, GET /api/auth/me detects the expiration server-side
 *    and immediately prompts for the password.
 */
(function () {
    const PING_INTERVAL_MS = 25 * 1000; // 25s heartbeat
    let heartbeatTimer = null;
    let lastActivityTime = Date.now();

    function recordActivity() {
        lastActivityTime = Date.now();
    }

    window.addEventListener('mousemove', recordActivity, { passive: true });
    window.addEventListener('keydown', recordActivity, { passive: true });
    window.addEventListener('click', recordActivity, { passive: true });
    window.addEventListener('scroll', recordActivity, { passive: true });

    async function sendPing() {
        // If tab is hidden or user hasn't interacted on this computer for >60s, don't keep session alive
        if (document.visibilityState === 'hidden') return;
        if (Date.now() - lastActivityTime > 60 * 1000) return;

        try {
            const res = await fetch('/api/auth/ping', { method: 'POST' });
            if (res.status === 401) {
                // Session expired on server
                handleSessionExpired();
            }
        } catch (err) {
            // Network error
        }
    }

    function handleSessionExpired() {
        stopHeartbeat();
        if (window.location.pathname.endsWith('admin.html') || window.location.pathname === '/admin') {
            if (typeof checkAuthStatus === 'function') {
                checkAuthStatus();
            }
        } else {
            window.location.href = '/admin.html';
        }
    }

    function startHeartbeat() {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(sendPing, PING_INTERVAL_MS);
    }

    function stopHeartbeat() {
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
    }

    // Handle tab visibility change
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            recordActivity();
            sendPing();
            startHeartbeat();
        } else {
            stopHeartbeat();
        }
    });

    startHeartbeat();
})();
