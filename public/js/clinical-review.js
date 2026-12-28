'use strict';

const ClinicalReview = (() => {
    const panel = document.getElementById('clinical-review');
    const status = document.getElementById('clinical-review-status');
    const selected = document.getElementById('clinical-selected-visit');
    const queue = document.getElementById('clinical-review-queue');
    const refresh = document.getElementById('clinical-review-refresh');
    const requestedVisit = new URLSearchParams(window.location.search).get('clinical-visit');
    const selectedId = /^[1-9]\d*$/.test(requestedVisit ?? '') && Number.isSafeInteger(Number(requestedVisit)) ? Number(requestedVisit) : null;
    let generation = 0;

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function clear() {
        generation++;
        queuePages.invalidate();
        panel.hidden = true;
        status.textContent = '';
        selected.replaceChildren();
        queue.replaceChildren();
    }

    function resultSummary(visit) {
        const content = document.createDocumentFragment();
        const patient = visit.patient;
        content.append(element('p', `Ordered for ${patient.name} · PIN ${visit.pin} · Age ${patient.age ?? 'unknown'} · ${patient.gender || 'Gender unknown'}`));
        for (const test of visit.tests) {
            content.append(element('h4', test.name));
            const rows = element('ul');
            for (const param of test.parameters) {
                const entries = [`${param.name}: ${param.value ?? 'Missing result'}`];
                if (param.unit) entries.push(param.unit);
                if (param.normal_range) entries.push(`Reference: ${param.normal_range}`);
                if (param.critical) entries.push(param.critical);
                rows.append(element('li', entries.join(' · ')));
            }
            content.append(rows.childElementCount ? rows : element('p', 'No ordered result parameters.'));
        }
        return content;
    }

    function decisionForm(item, statusLine) {
        const form = element('form');
        const label = element('label', 'Rejection reason', 'field');
        const reason = element('textarea');
        reason.rows = 2;
        reason.maxLength = 500;
        label.append(reason);
        const confirmation = element('label', undefined, 'field');
        const independent = element('input');
        independent.type = 'checkbox';
        confirmation.append(independent, ' I confirm that I did not enter or revise these results.');
        const approve = element('button', 'Approve revision', 'btn btn-primary');
        const reject = element('button', 'Reject revision', 'btn btn-danger');
        approve.type = reject.type = 'submit';
        reject.value = 'rejected';
        const actions = element('div', undefined, 'action-row');
        actions.append(approve, reject);
        form.append(confirmation, label, actions);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (!event.submitter) return;
            const decision = event.submitter === reject ? 'rejected' : 'approved';
            if (!independent.checked) {
                statusLine.textContent = 'Confirm independent verification before recording a decision.';
                independent.focus();
                return;
            }
            if (decision === 'rejected' && !reason.value.trim()) {
                statusLine.textContent = 'Enter a reason before rejecting this revision.';
                reason.focus();
                return;
            }
            const request = { decision, revision: item.revision, independent: true };
            if (decision === 'rejected') request.reason = reason.value.trim();
            const token = generation;
            approve.disabled = reject.disabled = true;
            statusLine.textContent = 'Recording decision…';
            try {
                await api.post(`/api/visits/${item.id}/review`, request);
                if (token === generation) await load(decision === 'approved' ? 'Revision approved.' : 'Revision rejected.');
            } catch (err) {
                if (token !== generation) return;
                if (err.status === 401 || err.status === 403) {
                    await load(err.message);
                    return;
                }
                statusLine.textContent = err.message;
                // A stale decision must be reviewed again against the fresh queue.
                if (err.status !== 409) approve.disabled = reject.disabled = false;
            }
        });
        return form;
    }

    function revisionHistory(visit, versions) {
        const history = element('section');
        const parameters = new Map(visit.tests.flatMap(test => test.parameters.map(parameter => [parameter.id, `${test.name} · ${parameter.name}`])));
        history.append(element('h4', 'Result history'));
        if (!versions.length) history.append(element('p', 'No clinical revision is recorded for this visit.'));
        for (const version of versions) {
            const details = element('details');
            const decision = { approved: 'Verified', rejected: 'Rejected' }[version.decision] || 'Awaiting verification';
            details.append(element('summary', `Revision ${version.revision} · ${decision}`));
            details.append(element('p', `Submitted by ${version.author_name || 'Local operator (unnamed)'} · ${formatDate(version.submitted_at, 'UTC')}`));
            if (version.reason) details.append(element('p', `Revision reason: ${version.reason}`));
            if (version.verifier_name) {
                details.append(element('p', `${decision} by ${version.verifier_name} · ${formatDate(version.decided_at, 'UTC')}`));
            }
            if (version.decision_reason) details.append(element('p', `Rejection reason: ${version.decision_reason}`));
            const rows = element('ul');
            for (const { parameter_id, value } of version.values) {
                rows.append(element('li', `${parameters.get(parameter_id) || `Parameter ${parameter_id}`}: ${value}`));
            }
            details.append(rows);
            if (version.decision === 'approved' && visit.status === 'completed') {
                const report = element('a', 'Open verified report revision');
                report.href = `/print/report.html?visit=${visit.id}&revision=${version.revision}`;
                report.target = '_blank';
                report.rel = 'noopener';
                details.append(report);
            }
            history.append(details);
        }
        return history;
    }

    function revisionForm(visit, statusLine) {
        const form = element('form');
        const heading = visit.review_state === 'rejected' ? 'Correct rejected results' : 'Propose a result amendment';
        const fields = [];
        form.append(element('h4', heading), element('p', 'Leave unchanged results blank. A different authorized verifier must review the revision before a final report can be issued.'));
        for (const test of visit.tests) {
            if (!test.parameters.length) continue;
            const group = element('fieldset');
            group.append(element('legend', test.name));
            for (const parameter of test.parameters) {
                const field = element('div', undefined, 'field');
                const label = element('label', `Revised ${parameter.name}`);
                let input;
                if (parameter.result_type === 'qualitative') {
                    input = element('select');
                    const unchanged = element('option', 'Keep recorded result');
                    unchanged.value = '';
                    input.append(unchanged);
                    for (const value of parameter.allowed_values) {
                        const option = element('option', value);
                        option.value = value;
                        input.append(option);
                    }
                } else {
                    input = element('input');
                    input.type = 'text';
                    input.maxLength = 500;
                    if (parameter.result_type === 'numeric') input.inputMode = 'decimal';
                }
                label.append(input);
                const unit = parameter.unit ? ` ${parameter.unit}` : '';
                field.append(label, element('p', `Recorded: ${parameter.value ?? 'Missing result'}${unit}`));
                group.append(field);
                fields.push({ parameter, input });
            }
            form.append(group);
        }
        if (!fields.length) return element('p', 'This visit has no result parameters to revise.');
        const label = element('label', 'Revision reason', 'field');
        const reason = element('textarea');
        reason.rows = 2;
        reason.maxLength = 500;
        label.append(reason);
        const submit = element('button', 'Submit for independent verification', 'btn btn-primary');
        submit.type = 'submit';
        form.append(label, submit);

        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (submit.disabled) return;
            if (!reason.value.trim()) {
                statusLine.textContent = 'Enter a reason for this revision.';
                reason.focus();
                return;
            }
            const results = fields.flatMap(({ parameter, input }) => {
                const value = input.value.trim();
                return value && value !== parameter.value ? [{ parameter_id: parameter.id, value }] : [];
            });
            if (!results.length) {
                statusLine.textContent = 'Enter at least one changed result.';
                fields[0].input.focus();
                return;
            }
            const token = generation;
            submit.disabled = true;
            statusLine.textContent = 'Submitting revision…';
            try {
                await api.post(`/api/visits/${visit.id}/revise`, { revision: visit.revision, reason: reason.value.trim(), results });
                if (token === generation) await load('Revision submitted for independent verification.');
            } catch (err) {
                if (token !== generation) return;
                if (err.status === 401 || err.status === 403) {
                    await load(err.message);
                    return;
                }
                statusLine.textContent = err.message;
                if (err.status !== 409) submit.disabled = false;
            }
        });
        return form;
    }

    async function openVisit(id, content, statusLine, item = null) {
        const token = generation;
        statusLine.textContent = 'Loading clinical record…';
        content.replaceChildren();
        try {
            const { versions } = await api.get(`/api/visits/${id}/clinical-history`);
            if (token !== generation) return;
            const visit = await api.get(`/api/visits/${id}`);
            if (token !== generation) return;
            const latest = versions[0];
            const expectedDecision = ['approved', 'rejected'].includes(visit.review_state) ? visit.review_state : null;
            if ((item && (visit.revision !== item.revision || visit.review_state !== item.review_state)) ||
                visit.revision !== (latest?.revision ?? 0) || (latest?.decision ?? null) !== expectedDecision) {
                statusLine.textContent = 'This record changed. Refresh the queue to review the latest version.';
                return;
            }
            content.append(resultSummary(visit), revisionHistory(visit, versions));
            statusLine.textContent = '';
            if (visit.status === 'voided') {
                statusLine.textContent = 'Voided visit. Clinical history is read-only.';
            } else if (visit.review_state === 'pending_verification') {
                content.append(decisionForm(visit, statusLine));
                statusLine.textContent = 'Review all ordered results before recording your decision.';
            } else if (['approved', 'rejected'].includes(visit.review_state)) {
                content.append(revisionForm(visit, statusLine));
            } else if (visit.review_state === 'legacy') {
                statusLine.textContent = 'Legacy completed visit. No clinical verification record exists.';
            }
        } catch (err) {
            if (token === generation) statusLine.textContent = err.message;
        }
    }

    function queueItem(item) {
        const card = element('article');
        const heading = element('h3', `${item.patient_name} · PIN ${item.pin} · Revision ${item.revision}`);
        const rejected = item.review_state === 'rejected';
        const button = element('button', rejected ? 'Open rejected results' : 'Review ordered results', 'btn btn-ghost');
        button.type = 'button';
        const statusLine = element('p');
        statusLine.setAttribute('role', 'status');
        const content = element('div');
        card.append(heading, element('p', rejected ? 'Rejected · correction required' : 'Awaiting verification'), button, content, statusLine);
        button.addEventListener('click', async () => {
            button.disabled = true;
            try {
                await openVisit(item.id, content, statusLine, item);
            } finally { button.disabled = false; }
        });
        return card;
    }

    let queueFeedback = '';
    const queuePages = RecordPages.create(document.getElementById('clinical-review-pages'), cursor =>
        api.get(RecordPages.url('/api/visits/clinical-queue', {}, cursor)), {
        loading: () => {
            generation++;
            refresh.disabled = true;
            selected.replaceChildren();
            queue.replaceChildren();
            status.textContent = 'Loading clinical review queue…';
        },
        received: async ({ visits }) => {
            const feedback = queueFeedback ? `${queueFeedback} ` : '';
            queueFeedback = '';
            queue.replaceChildren(...visits.filter(item => item.id !== selectedId).map(queueItem));
            panel.hidden = false;
            const waiting = visits.filter(item => item.review_state === 'pending_verification').length;
            const rejected = visits.length - waiting;
            const summary = waiting ? `${waiting} awaiting verification on this page.` : 'No visits awaiting verification on this page.';
            const correction = rejected ? ` ${rejected} awaiting correction.` : '';
            status.textContent = `${feedback}${summary}${correction}`;
            refresh.disabled = false;
            if (selectedId !== null) {
                const detailStatus = element('p');
                detailStatus.setAttribute('role', 'status');
                const content = element('div');
                const card = element('article');
                card.append(element('h3', 'Selected visit'), content, detailStatus);
                selected.append(card);
                await openVisit(selectedId, content, detailStatus);
            }
        },
        failed: err => {
            queueFeedback = '';
            refresh.disabled = false;
            if (err.status === 401 || err.status === 403) {
                queuePages.invalidate();
                panel.hidden = true;
                status.textContent = '';
            } else {
                panel.hidden = false;
                status.textContent = 'Clinical review queue unavailable. Try refreshing.';
            }
        },
    });

    function load(feedback = '') {
        queueFeedback = feedback;
        return queuePages.reset();
    }

    refresh.addEventListener('click', () => load());
    return { load, clear };
})();
