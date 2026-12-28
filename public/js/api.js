// Load the installation clock once per page. UTC is a labelled fallback.
let laboratoryTimezone = 'UTC';
const laboratoryClock = fetch('/api/lab-clock')
    .then(res => res.ok ? res.json() : null)
    .then(info => {
        if (info && LabTime.validZone(info.timezone)) laboratoryTimezone = info.timezone;
        return info;
    }).catch(() => null);

// Small fetch wrapper shared by every page.
let dashboardStats;
const api = {
    getDashboardStats() {
        return dashboardStats ??= api.get('/api/stats');
    },
    async get(path) {
        const res = await fetch(path);
        if (!res.ok) throw await api._error(res);
        await laboratoryClock;
        return res.json();
    },
    async post(path, body) {
        const res = await fetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {}),
        });
        if (!res.ok) throw await api._error(res);
        return res.json();
    },
    async put(path, body) {
        const res = await fetch(path, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {}),
        });
        if (!res.ok) throw await api._error(res);
        return res.json();
    },
    async del(path) {
        const res = await fetch(path, { method: 'DELETE' });
        if (!res.ok) throw await api._error(res);
        return true;
    },
    async _error(res) {
        let message = `Request failed (${res.status})`;
        try {
            const data = await res.json();
            if (data && data.error) message = data.error;
        } catch (e) { /* ignore */ }
        const err = new Error(message);
        err.status = res.status;
        return err;
    },
    showToast(msg, isError = false) {
        const el = document.getElementById('toast');
        if (!el) return;
        el.textContent = msg;
        el.className = 'show ' + (isError ? 'error' : 'success');
        clearTimeout(api._toastTimer);
        api._toastTimer = setTimeout(() => {
            el.className = '';
        }, 3000);
    }
};

function formatMoney(n) {
    const num = Number(n || 0);
    return 'Rs\u00a0' + num.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDate(value, zone = laboratoryTimezone) {
    return LabTime.format(value, zone || laboratoryTimezone);
}

function debounce(fn, wait) {
    let t;
    return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), wait);
    };
}

// ─── Shared Animation Utilities ───────────────────────────────────────────────

const _reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Count-up animation for a numeric value.
 * Snaps to final value immediately if prefers-reduced-motion is set.
 * @param {Element}  el        DOM element to update
 * @param {number}   target    Final raw number
 * @param {Function} format    Formatting function (default: plain integer)
 * @param {number}   duration  ms (default 500)
 */
function animateCount(el, target, format = (n) => Math.round(n).toLocaleString(), duration = 500) {
    if (!el) return;
    if (_reducedMotion()) { el.textContent = format(target); return; }
    const start = performance.now();
    function step(now) {
        const t = Math.min((now - start) / duration, 1);
        const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t); // easeOutExpo
        el.textContent = format(eased * target);
        if (t < 1) requestAnimationFrame(step);
        else el.textContent = format(target); // snap to exact value
    }
    requestAnimationFrame(step);
}

/**
 * Staggered fade+slide-in for a list of elements.
 * Caps stagger so long lists don't drag on.
 * @param {NodeList|Element[]} items      Elements to animate
 * @param {number}             delayStep  ms between each item (default 25)
 * @param {number}             maxStagger Stop staggering after N items (default 12)
 */
function staggerList(items, delayStep = 25, maxStagger = 12) {
    if (_reducedMotion()) return;
    Array.from(items).forEach((el, i) => {
        el.style.opacity = '0';
        el.style.transform = 'translateY(8px)';
        el.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
        const delay = Math.min(i, maxStagger) * delayStep;
        setTimeout(() => {
            el.style.opacity = '';
            el.style.transform = '';
            // Clean up inline styles once done so CSS can take over
            setTimeout(() => {
                el.style.transition = '';
            }, 250);
        }, delay);
    });
}

const defaultEmptySvgIcon = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.55;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>`;

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Animated empty-state message inside a table tbody or container.
 * @param {Element} container  Element to render into
 * @param {string}  message    Human-readable message
 * @param {string}  icon       Optional SVG or icon markup
 * @param {number}  colspan    If inside a table, the TD colspan value
 */
function emptyState(container, message, icon = null, colspan = 0) {
    const iconHtml = (icon && typeof icon === 'string' && icon.includes('<svg')) ? icon : defaultEmptySvgIcon;
    const inner = `<div class="animated-empty-state"><span class="empty-icon">${iconHtml}</span><span>${escapeHtml(message)}</span></div>`;
    container.innerHTML = colspan
        ? `<tr><td colspan="${colspan}">${inner}</td></tr>`
        : inner;
}

/**
 * Skeleton loader rows for a table tbody.
 * @param {Element} tbody   <tbody> element
 * @param {number}  cols    Number of <td> columns
 * @param {number}  rows    Number of skeleton rows (default 4)
 */
function skeletonRows(tbody, cols, rows = 4) {
    const cells = Array.from({ length: cols }, () => '<td><div class="skel-line"></div></td>').join('');
    tbody.innerHTML = Array.from({ length: rows }, () => `<tr class="skel-row">${cells}</tr>`).join('');
}

/**
 * Replace element content with a pulsing skeleton line (for stat values).
 * @param {string|Element} target  CSS selector string OR DOM element
 */
function skeletonStat(target) {
    const els = typeof target === 'string' ? document.querySelectorAll(target) : [target];
    els.forEach(el => {
        if (el) el.innerHTML = '<div class="skel-line skel-val"></div>';
    });
}
