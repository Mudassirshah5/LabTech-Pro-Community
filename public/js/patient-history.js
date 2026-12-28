'use strict';

(() => {
    const patientId = new URLSearchParams(location.search).get('id');
    const filter = document.getElementById('timeline-filter');
    const status = document.getElementById('timeline-status');
    const list = document.getElementById('timeline-items');
    const retry = document.getElementById('timeline-retry');
    const heading = document.getElementById('timeline-heading');
    const controls = document.getElementById('timeline-pages');
    if (!/^[1-9]\d*$/.test(patientId ?? '') || !Number.isSafeInteger(Number(patientId))) {
        status.textContent = 'Invalid patient ID. Select a patient from the directory.';
        filter.disabled = true;
        return;
    }

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function reportUrl(visitId, revision) {
        return `/print/report.html?visit=${visitId}${revision ? `&revision=${revision}` : ''}`;
    }

    function reportLink(visitId, revision, label) {
        const link = node('a', label, 'btn btn-sm');
        link.href = reportUrl(visitId, revision);
        return link;
    }

    const reviewLabels = {
        pending_verification: 'Pending verification', approved: 'Verified', rejected: 'Requires correction',
        legacy: 'Legacy completed', draft: 'Completed',
    };

    function renderVisit(visit) {
        const item = node('li', null, 'timeline-card');
        const revision = visit.approved_revisions[0];
        const legacy = visit.status === 'completed' && visit.review_state === 'legacy';
        const visitStatus = visit.status === 'voided' ? 'Voided' : visit.status === 'pending'
            ? 'Pending results' : reviewLabels[visit.review_state] || 'Status unavailable';
        const date = formatDate(visit.created_at, LabTime.validZone(visit.recorded_timezone) ? visit.recorded_timezone : 'UTC');
        item.append(node('h3', visit.pin, 'mono'), node('p', date || 'Visit date not recorded'),
            node('p', visitStatus, 'hint-text'));
        if (visit.tests.length) {
            const tests = node('ul', null, 'timeline-tests');
            tests.append(...visit.tests.map(name => node('li', name)));
            item.append(tests);
        } else {
            item.append(node('p', 'No ordered tests recorded.', 'hint-text'));
        }
        if (revision || legacy) {
            for (const version of legacy ? [null] : visit.approved_revisions) {
                const current = version === visit.review_revision && visit.review_state === 'approved';
                const label = legacy ? 'Legacy results' : current ? `Verified results · revision ${version}`
                    : `Earlier verified results · revision ${version}`;
                item.append(resultsDisclosure(visit.id, version, label, current));
            }
        } else {
            const link = node('a', visit.status === 'pending' ? 'Open result entry' : 'Open visit record', 'btn btn-sm');
            link.href = `/enter-results.html?visit=${visit.id}&from=my-entries`;
            item.append(link);
        }
        return item;
    }

    function resultsDisclosure(visitId, revision, label, current) {
        const details = node('details', null, 'timeline-results');
        const content = node('div');
        const feedback = node('p');
        feedback.setAttribute('role', 'status');
        details.append(node('summary', label), feedback, content);
        let generation = 0;
        const load = async () => {
            const token = ++generation;
            feedback.textContent = 'Loading saved results…';
            content.replaceChildren();
            try {
                const data = await api.get(`/api/visits/${visitId}/final-report${revision ? `?revision=${revision}` : ''}`);
                if (token !== generation || !details.open) return;
                if (data.id !== visitId || data.patient?.id !== Number(patientId)) throw new Error('Visit mismatch');
                feedback.textContent = data.amended ? 'Amended report' : data.historical_metadata_reconstructed
                    ? 'Legacy record with reconstructed historical details' : '';
                content.append(reportLink(visitId, revision, revision ? `Open report · revision ${revision}` : 'Open legacy report'));
                for (const test of data.tests) {
                    content.append(node('h4', test.name));
                    const results = node('ul', null, 'timeline-values');
                    results.append(...test.parameters.map(parameter => renderResult(visitId, revision, test, parameter,
                        current && !data.historical_version && !data.historical_metadata_reconstructed && Boolean(data.specimen?.trim()))));
                    content.append(results.childElementCount ? results : node('p', 'No parameters recorded.'));
                }
            } catch {
                if (token !== generation || !details.open) return;
                feedback.textContent = 'Could not load these results. The report may no longer be available.';
                const button = node('button', 'Retry loading results', 'btn btn-sm');
                button.type = 'button';
                button.addEventListener('click', () => { details.firstElementChild.focus(); load(); });
                content.replaceChildren(button);
            }
        };
        details.addEventListener('toggle', () => { if (details.open) load(); });
        return details;
    }

    function renderResult(visitId, revision, test, parameter, allowTrend) {
        const item = node('li');
        const hasValue = Boolean(parameter.value?.trim());
        item.append(node('strong', parameter.name), node('span', hasValue ? parameter.value : 'No result recorded', 'mono'));
        if (parameter.unit && hasValue) item.append(node('span', parameter.unit));
        if (parameter.normal_range) item.append(node('span', `Recorded reference range: ${parameter.normal_range}`, 'hint-text'));
        if (allowTrend && parameter.result_type === 'numeric' && parameter.unit?.trim() && parameter.normal_range?.trim() && hasValue) {
            item.append(trendDisclosure(visitId, revision, test.test_id, parameter.id));
        }
        return item;
    }

    function trendDisclosure(visitId, revision, testId, parameterId) {
        const details = node('details', null, 'timeline-trend');
        const feedback = node('p');
        const chart = node('div');
        feedback.setAttribute('role', 'status');
        details.append(node('summary', 'Compare compatible results'), feedback, chart);
        let generation = 0;
        const load = async () => {
            const token = ++generation;
            feedback.textContent = 'Loading comparison…';
            chart.replaceChildren();
            try {
                const data = await api.get(`/api/patients/${patientId}/trend/${visitId}/${revision}/${testId}/${parameterId}`);
                if (token !== generation || !details.open) return;
                if (data.points.length < 2) {
                    feedback.textContent = 'Fewer than two compatible verified results are available.';
                    return;
                }
                feedback.textContent = `${data.points.length} compatible results${data.limited ? ' from the most recent 50 matching visits' : ''}.`;
                renderChart(chart, data);
            } catch (error) {
                if (token !== generation || !details.open) return;
                if (error.status === 404) {
                    feedback.textContent = 'No compatible comparison is available for this result.';
                    return;
                }
                feedback.textContent = 'Could not load the comparison.';
                const button = node('button', 'Retry comparison', 'btn btn-sm');
                button.type = 'button';
                button.addEventListener('click', () => { details.firstElementChild.focus(); load(); });
                chart.replaceChildren(button);
            }
        };
        details.addEventListener('toggle', () => { if (details.open) load(); });
        return details;
    }

    function renderChart(container, data) {
        const { points, parameter, unit, specimen } = data;
        const numbers = points.map(point => point.number);
        const low = Math.min(...numbers);
        const high = Math.max(...numbers);
        const scale = Math.max(Math.abs(low), Math.abs(high)) || 1;
        const chart = node('div', null, 'trend-scroll');
        chart.tabIndex = 0;
        chart.setAttribute('role', 'region');
        chart.setAttribute('aria-label', `${parameter} result plot`);
        const plot = node('div', null, 'trend-plot');
        const selected = node('p', null, 'trend-selection');
        selected.setAttribute('role', 'status');
        const report = reportLink(points[0].visit_id, points[0].revision, 'Open selected report');
        report.target = '_blank';
        report.rel = 'noopener';
        let buttons;
        function choose(index) {
            const point = points[index];
            buttons.forEach((button, at) => {
                button.setAttribute('aria-pressed', String(at === index));
                button.tabIndex = at === index ? 0 : -1;
            });
            selected.textContent = `${point.business_date} · ${point.pin} · ${point.value} ${unit} · revision ${point.revision}`;
            report.href = reportUrl(point.visit_id, point.revision);
        }
        buttons = points.map((point, index) => {
            const button = node('button', null, 'trend-point');
            button.type = 'button';
            button.setAttribute('aria-label', `${point.business_date}, ${point.pin}, ${point.value} ${unit}, revision ${point.revision}`);
            const lowScaled = low / scale;
            const span = high / scale - lowScaled;
            const height = span ? (point.number / scale - lowScaled) / span : 0.5;
            button.style.setProperty('--point-height', `${height * 100}%`);
            button.addEventListener('click', () => choose(index));
            button.addEventListener('keydown', event => {
                const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.length - 1 };
                if (!Object.hasOwn(targets, event.key)) return;
                event.preventDefault();
                const target = Math.max(0, Math.min(points.length - 1, targets[event.key]));
                choose(target);
                buttons[target].focus();
            });
            return button;
        });
        plot.style.setProperty('--points', points.length);
        plot.append(...buttons);
        chart.append(plot);
        const instruction = node('p', 'Choose a point or use the Left and Right arrow keys to read a saved value. Visits are spaced evenly in chronological order. This comparison is not a diagnosis.', 'hint-text');
        container.append(node('h4', `${parameter} · ${unit}`), node('p', `Recorded specimen: ${specimen}`, 'hint-text'),
            node('p', `Plotted values: ${low} to ${high} ${unit}`, 'hint-text'), instruction, chart, selected, report);
        choose(points.length - 1);
        chart.scrollLeft = chart.scrollWidth;
    }

    function loading() {
        if (controls.contains(document.activeElement) || document.activeElement === retry) heading.focus();
        retry.hidden = true;
        list.replaceChildren();
        status.textContent = 'Loading visits…';
    }

    const pages = RecordPages.create(controls, cursor =>
        api.get(RecordPages.url(`/api/patients/${patientId}/timeline`, { test: filter.value.trim() }, cursor)), {
        loading,
        received: data => {
            document.getElementById('history-patient-name').textContent = data.patient.name;
            document.getElementById('history-patient-id').textContent = data.patient.identifier;
            const back = document.getElementById('history-return');
            back.textContent = 'Patient profile';
            back.href = `/patient-profile.html?id=${patientId}`;
            document.getElementById('history-person').hidden = false;
            list.replaceChildren(...data.items.map(renderVisit));
            status.textContent = data.items.length ? 'Most recent visits first.'
                : filter.value.trim() ? 'No visits match this test.' : 'No visits recorded for this patient.';
        },
        failed: error => {
            status.textContent = error.status === 404 ? 'Patient not found. Select a patient from the directory.'
                : 'Could not load the visit timeline.';
            retry.hidden = error.status === 404;
        },
    });
    const queue = debounce(pages.reset, 220);
    filter.addEventListener('input', () => { pages.invalidate(); loading(); queue(); });
    controls.addEventListener('click', event => {
        if (event.target.matches('button') && document.activeElement === document.body) heading.focus();
    });
    retry.addEventListener('click', pages.retry);
    pages.reset();
})();
