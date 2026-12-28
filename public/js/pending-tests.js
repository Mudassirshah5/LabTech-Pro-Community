let singlePendingVisit = null;

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

function formatWaitBadge(createdAt) {
    const d = LabTime.parseInstant(createdAt);
    if (!d) return '';
    const diffMins = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
    if (diffMins < 60) {
        return `<span class="wait-badge">${diffMins}m waiting</span>`;
    }
    const hrs = Math.floor(diffMins / 60);
    if (hrs < 4) {
        return `<span class="wait-badge wait-badge-warn">${hrs}h ${diffMins % 60}m</span>`;
    }
    if (hrs < 24) {
        return `<span class="wait-badge wait-badge-urgent">${hrs}h+ waiting</span>`;
    }
    const days = Math.floor(hrs / 24);
    return `<span class="wait-badge wait-badge-urgent">${days}d+ waiting</span>`;
}

function renderPending({ items: rows, next_cursor }) {
    const body = document.getElementById('pending-body');
    singlePendingVisit = rows.length === 1 && !next_cursor ? rows[0].id : null;
    if (!rows.length) {
        const message = searchEl.value.trim() ? 'No matching pending visits.' : 'All caught up — nothing pending.';
        emptyState(body, message, '🔍', 6);
        return;
    }

    body.innerHTML = rows
        .map(
            (v) => `
        <tr>
            <td class="mono">${escapeHtml(v.pin)}</td>
            <td>${escapeHtml(v.patient_name)}</td>
            <td>${escapeHtml((v.tests || []).join(', '))}</td>
            <td>
                <div>${formatDate(v.created_at, v.recorded_timezone)}</div>
                ${formatWaitBadge(v.created_at)}
            </td>
            <td class="num"><span class="mono">${formatMoney(v.total_amount)}</span></td>
            <td class="text-right"><a class="btn btn-primary btn-sm" href="/enter-results.html?visit=${Number(v.id)}&from=pending-tests">Enter Results</a></td>
        </tr>`
        )
        .join('');
    staggerList(body.querySelectorAll('tr'));
}

const searchEl = document.getElementById('pending-search');
const sortEl = document.getElementById('pending-sort');
const pendingBody = document.getElementById('pending-body');
const pendingPages = RecordPages.create(document.getElementById('pending-pages'), cursor =>
    api.get(RecordPages.url('/api/visits', { status: 'pending', search: searchEl.value.trim(), sort: sortEl.value }, cursor)), {
    loading: () => { singlePendingVisit = null; skeletonRows(pendingBody, 6, 4); },
    received: renderPending,
    failed: err => {
        pendingBody.innerHTML = `<tr><td colspan="6" class="empty-state">Could not load pending tests: ${escapeHtml(err.message)}</td></tr>`;
    },
});

const queuePendingSearch = debounce(pendingPages.reset, 120);
searchEl.addEventListener('input', () => {
    singlePendingVisit = null;
    pendingPages.invalidate();
    skeletonRows(pendingBody, 6, 4);
    queuePendingSearch();
});
searchEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && singlePendingVisit) {
        location.href = `/enter-results.html?visit=${singlePendingVisit}&from=pending-tests`;
    }
});
sortEl.addEventListener('change', pendingPages.reset);
pendingPages.reset();
