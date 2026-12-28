let recentVisitsCache;
const dashboardQueue = document.getElementById('dashboard-status');
let restoredDashboard = false;

function showRecentFeedback(message, error = false, announce = true, summary = false) {
    const feedback = document.getElementById('recent-feedback');
    feedback.hidden = !message;
    feedback.setAttribute('aria-live', announce ? 'polite' : 'off');
    feedback.textContent = message;
    feedback.classList.toggle('table-feedback-error', error);
    feedback.classList.toggle('recent-summary', summary);
}

function renderRecentVisits(rows, searching = false) {
    const recentBody = document.getElementById('recent-body');
    if (!recentBody) return;

    if (!rows || !rows.length) {
        const message = searching ? 'No matching active visits.' : 'No visits yet. Start with “New Entry”.';
        recentBody.replaceChildren();
        showRecentFeedback(message);
        return;
    }
    const count = rows.length.toLocaleString();
    const noun = rows.length === 1 ? 'visit' : 'visits';
    showRecentFeedback(searching ? `${count} matching ${noun} shown` : `${count} most recent ${noun}`, false, searching, true);

    const VALID_STATUSES = ['pending', 'completed', 'voided'];
    recentBody.innerHTML = rows
        .map((v) => {
            const safeStatus = VALID_STATUSES.includes(v.status) ? v.status : '';
            const total = Number(v.total_amount) || 0;
            const paid = Number(v.paid_amount) || 0;
            const due = Math.max(0, Math.round((total - paid) * 100) / 100);
            const paidCell = due > 0 && safeStatus !== 'voided'
                ? `<div class="cell-paid-due"><span class="mono">${formatMoney(paid)}</span><span class="balance-tag balance-tag-due">Due ${formatMoney(due)}</span></div>`
                : `<span class="mono">${formatMoney(paid)}</span>`;

            return `
            <tr class="clickable-row" data-visit-id="${Number(v.id)}" title="Open visit results">
                <td class="mono"><a class="dashboard-visit-link" href="/enter-results.html?visit=${Number(v.id)}&from=dashboard">${escapeHtml(v.pin)}</a></td>
                <td>${escapeHtml(v.patient_name)}</td>
                <td>${formatDate(v.created_at, v.recorded_timezone)}</td>
                <td class="num"><span class="mono">${formatMoney(total)}</span></td>
                <td class="num">${paidCell}</td>
                <td><span class="badge${safeStatus ? ` badge-${safeStatus}` : ''}">${safeStatus || 'Status unavailable'}</span></td>
            </tr>`;
        })
        .join('');

    staggerList(recentBody.querySelectorAll('tr'));
}

function showRecentSnapshot(announce = true) {
    const body = document.getElementById('recent-body');
    if (recentVisitsCache === undefined) {
        showRecentFeedback('Loading recent visits…');
        skeletonRows(body, 6, 4);
    } else if (recentVisitsCache === null) {
        body.replaceChildren();
        showRecentFeedback('Could not load recent visits.', true, announce);
    } else renderRecentVisits(recentVisitsCache);
}

function showDashboardQueue(state, message) {
    if (!dashboardQueue || restoredDashboard) return;
    dashboardQueue.dataset.state = state;
    dashboardQueue.textContent = message;
}

if (dashboardQueue) {
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        showDashboardQueue('stale', 'Queue status may be out of date. Reload the dashboard for a fresh count.');
        restoredDashboard = true;
    });
}

async function loadDashboard() {
    const body = document.getElementById('recent-body');

    skeletonStat('#stat-grid .metric-value');
    if (body) skeletonRows(body, 6, 4);

    try {
        const stats = await api.getDashboardStats();

        document.getElementById('dashboard-today-visits').textContent = Math.round(stats.todayVisits).toLocaleString();
        document.getElementById('dashboard-today-revenue').textContent = formatMoney(stats.todayRevenue);
        const count = stats.pendingVisits;
        const verified = Number.isSafeInteger(count) && count >= 0;
        const pendingValue = document.getElementById('dashboard-pending-visits');
        pendingValue.toggleAttribute('data-unavailable', !verified);
        const formatted = verified ? count.toLocaleString() : 'Unavailable';
        pendingValue.textContent = formatted;
        document.getElementById('dashboard-total-patients').textContent = Math.round(stats.totalPatients).toLocaleString();

        const pendingTile = document.getElementById('metric-pending-tile');
        if (pendingTile) {
            pendingTile.classList.toggle('has-pending', verified && count > 0);
        }
        if (!verified) showDashboardQueue('unavailable', 'Pending count unavailable. Reload the dashboard to try again.');
        else if (count === 0) showDashboardQueue('clear', 'No visits were awaiting result entry at page load.');
        else showDashboardQueue('pending', `${formatted} ${count === 1 ? 'visit was' : 'visits were'} awaiting result entry at page load.`);

        recentVisitsCache = Array.isArray(stats.recentVisits) ? stats.recentVisits : null;
        if (!document.getElementById('dash-pin-lookup').value.trim()) showRecentSnapshot();
    } catch {
        document.querySelectorAll('#stat-grid .metric-value').forEach(el => {
            el.textContent = 'Unavailable';
        });
        showDashboardQueue('error', 'Statistics could not load. Reload the dashboard for the pending count.');
        recentVisitsCache = null;
        if (body && !document.getElementById('dash-pin-lookup').value.trim()) showRecentSnapshot(false);
    }
}

const recentBodyEl = document.getElementById('recent-body');
if (recentBodyEl) {
    recentBodyEl.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        const tr = e.target.closest('tr[data-visit-id]');
        if (!tr) return;
        const visitId = tr.getAttribute('data-visit-id');
        if (visitId) {
            window.location.href = `/enter-results.html?visit=${encodeURIComponent(visitId)}&from=dashboard`;
        }
    });
}

const dashLookup = document.getElementById('dash-pin-lookup');
if (dashLookup) {
    let generation = 0;
    let uniqueVisit = null;
    const searchVisits = debounce(async (search, token) => {
        try {
            const { items, next_cursor } = await api.get(RecordPages.url('/api/visits', { search, active: 'true' }, null, 10));
            if (token !== generation) return;
            uniqueVisit = items.length === 1 && !next_cursor ? items[0].id : null;
            renderRecentVisits(items, true);
            if (next_cursor) document.getElementById('recent-body').insertAdjacentHTML('beforeend',
                `<tr><td colspan="6"><a href="/my-entries.html?search=${encodeURIComponent(search)}">See all matching visits</a></td></tr>`);
        } catch (err) {
            if (token !== generation) return;
            document.getElementById('recent-body').replaceChildren();
            showRecentFeedback(`Lookup failed: ${err.message}`, true);
        }
    }, 140);
    dashLookup.addEventListener('input', () => {
        const token = ++generation;
        uniqueVisit = null;
        const search = dashLookup.value.trim();
        if (search) {
            showRecentFeedback('Searching visits…');
            skeletonRows(document.getElementById('recent-body'), 6, 3);
            searchVisits(search, token);
        } else showRecentSnapshot();
    });

    dashLookup.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        const q = dashLookup.value.trim();
        if (!q) return;
        if (uniqueVisit) {
            window.location.href = `/enter-results.html?visit=${uniqueVisit}&from=dashboard`;
        } else {
            window.location.href = `/my-entries.html?search=${encodeURIComponent(q)}`;
        }
    });
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

function setupDashboardLayout() {
    const dialog = document.getElementById('dashboard-layout-dialog');
    if (!dialog) return;

    const storageKey = 'labtech.dashboard.layout';
    const recent = document.getElementById('dashboard-recent');
    const opener = document.getElementById('dashboard-customize');
    const list = dialog.querySelector('.dashboard-layout-sections');
    const feedback = dialog.querySelector('.dashboard-layout-feedback');
    const sections = new Map(Array.from(document.querySelectorAll('[data-dashboard-section]'), section => [section.dataset.dashboardSection, section]));
    const defaults = () => ({ version: 1, order: [...sections.keys()], hidden: [] });
    const validIds = ids => Array.isArray(ids) && ids.length <= sections.size &&
        new Set(ids).size === ids.length && ids.every(id => sections.has(id));

    function readLayout() {
        try {
            const raw = localStorage.getItem(storageKey);
            const stored = raw && raw.length <= 1024 ? JSON.parse(raw) : null;
            if (stored?.version === 1 && Object.keys(stored).length === 3 && validIds(stored.order) &&
                stored.order.length === sections.size && validIds(stored.hidden)) return stored;
        } catch { /* Use the default layout if storage is unavailable or invalid. */ }
        return null;
    }

    const savedLayout = readLayout();
    let layout = savedLayout ?? defaults();
    function applySections() {
        const [above, below] = layout.order.map(id => sections.get(id));
        if (recent.previousElementSibling !== above) recent.before(above);
        if (recent.nextElementSibling !== below) recent.after(below);
        for (const [id, section] of sections) section.hidden = layout.hidden.includes(id);
    }

    let options;
    function syncControls() {
        for (const [index, id] of layout.order.entries()) {
            const option = options.get(id);
            if (list.children[index] !== option) list.insertBefore(option, list.children[index]);
            const checkbox = option.querySelector('input');
            checkbox.checked = !layout.hidden.includes(id);
            const direction = index === 0 ? 'below' : 'above';
            const button = option.querySelector('button');
            button.textContent = `Move ${direction} Recent Visits`;
            button.setAttribute('aria-label', `Move ${option.querySelector('label').textContent.trim()} ${direction} Recent Visits`);
        }
    }

    function update(message, reset = false) {
        applySections();
        syncControls();
        try {
            if (reset) localStorage.removeItem(storageKey);
            else localStorage.setItem(storageKey, JSON.stringify(layout));
        } catch {
            message += ' This change applies to this page only.';
        }
        feedback.textContent = message;
    }

    opener.addEventListener('click', () => {
        options = new Map(Array.from(list.children, option => [option.dataset.layoutOption, option]));
        for (const [id, option] of options) {
            const name = option.querySelector('label').textContent.trim();
            const checkbox = option.querySelector('input');
            const button = option.querySelector('button');
            checkbox.addEventListener('change', () => {
                layout.hidden = layout.order.filter(key => key === id ? !checkbox.checked : layout.hidden.includes(key));
                update(`${name} ${checkbox.checked ? 'shown' : 'hidden'}.`);
            });
            button.addEventListener('click', () => {
                layout.order.reverse();
                update(`${name} moved ${layout.order[0] === id ? 'above' : 'below'} Recent Visits.`);
                button.focus({ preventScroll: true });
            });
        }
        document.getElementById('dashboard-layout-reset').addEventListener('click', () => {
            layout = defaults();
            update('Default layout restored.', true);
        });
        syncControls();
    }, { once: true });
    opener.addEventListener('click', () => {
        feedback.textContent = '';
        dialog.showModal();
    });
    dialog.addEventListener('close', () => opener.focus({ preventScroll: true }));
    if (savedLayout) applySections();
}

function setupVisitAnalytics(dashboardReady) {
    const section = document.getElementById('visit-analytics');
    if (!section) return;

    const status = document.getElementById('visit-analytics-status');
    const retry = document.getElementById('visit-analytics-retry');
    const content = document.getElementById('visit-analytics-content');
    let loading = false;
    let requested = false;

    function draw(days) {
        const visits = days.map(day => day.pending + day.completed);
        const ceiling = Math.max(1, ...visits);
        const pending = days.reduce((sum, day) => sum + day.pending, 0);
        const completed = days.reduce((sum, day) => sum + day.completed, 0);
        const total = pending + completed;
        // The server sends dates and counts only. Format dates in UTC so the
        // browser's timezone cannot shift a recorded laboratory business date.
        const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
        const dates = days.map(({ day }) => new Date(`${day}T00:00:00Z`));
        const count = n => n.toLocaleString();
        const dataCells = values => values.map(n => `<td class="num mono">${count(n)}</td>`).join('');

        document.getElementById('visit-activity-plot').innerHTML = `
            <p class="analytics-note">Visits · ${dateFormat.formatRange(dates[0], dates.at(-1))}</p>
            <div class="analytics-plot-grid">
                <div class="analytics-axis mono"><span>${count(ceiling)}</span><span>0</span></div>
                <div class="analytics-columns">${visits.map((n, i) => `
                    <div class="analytics-column"><span class="analytics-bar" style="--share:${n / ceiling * 100}%"></span>
                    <span class="analytics-day">${dates[i].getUTCDate()}</span></div>`).join('')}
                </div>
            </div>`;
        document.getElementById('visit-workload-plot').innerHTML = [['Pending', 'pending', pending], ['Completed', 'completed', completed]]
            .map(([label, kind, n]) => `<div class="analytics-workload-label"><span>${label}</span><span class="mono">${count(n)}</span></div>
                <div class="analytics-track"><span class="analytics-bar ${kind}" style="--share:${total ? n / total * 100 : 0}%"></span></div>`).join('');
        document.getElementById('visit-analytics-rows').innerHTML = days.map(({ pending, completed }, i) =>
            `<tr><th scope="row">${dateFormat.format(dates[i])}</th>${dataCells([visits[i], pending, completed])}</tr>`).join('');
        document.getElementById('visit-analytics-totals').innerHTML = `<tr><th scope="row">Total</th>${dataCells([total, pending, completed])}</tr>`;
        return total;
    }

    async function load() {
        if (loading || !content.hidden) return;
        loading = true;
        requested = true;
        observer?.disconnect();
        retry.setAttribute('aria-disabled', 'true');
        status.hidden = false;
        status.classList.remove('table-feedback-error');
        status.textContent = 'Loading visit analytics…';
        try {
            const { days } = await api.get('/api/dashboard/visit-activity');
            const total = draw(days);
            content.hidden = false;
            status.textContent = total ? 'Visit analytics loaded.' : 'No dated visits in this period.';
            status.classList.toggle('analytics-announcement', total > 0);
            if (document.activeElement === retry) content.querySelector('summary').focus();
            retry.hidden = true;
        } catch {
            status.classList.add('table-feedback-error');
            status.textContent = 'Visit analytics could not load. Try again.';
            retry.textContent = 'Retry visit analytics';
        } finally {
            loading = false;
            retry.removeAttribute('aria-disabled');
        }
    }

    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
        if (!requested && entries.some(entry => entry.isIntersecting)) load();
    }) : null;
    retry.addEventListener('click', load);
    dashboardReady.then(() => {
        if (!requested) observer?.observe(section);
    });
}

const dashboardReady = loadDashboard();
setupDashboardLayout();
setupVisitAnalytics(dashboardReady);
