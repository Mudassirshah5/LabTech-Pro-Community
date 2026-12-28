'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

async function verifyPrintLayout({ root, screenshots, navigate, wait, evaluate, command }) {
    const image = await evaluate(`(() => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 80 });
        const context = canvas.getContext('2d');
        context.fillStyle = '#5738C7';
        context.fillRect(0, 0, 960, 80);
        context.fillStyle = '#FFFFFF';
        context.font = 'bold 40px sans-serif';
        context.fillText('SYNTHETIC LAB LOGO', 20, 55);
        return canvas.toDataURL().split(',')[1];
    })()`);
    fs.writeFileSync(path.join(root, 'public/img/logo-task27.png'), Buffer.from(image, 'base64'));

    const fixture = new DatabaseSync(path.join(root, 'db', 'lab.db'));
    const marker = 'X'.repeat(300);
    const settings = {
        lab_name: 'Synthetic Print Laboratory',
        lab_name_font_size: 'large',
        address_line: 'Synthetic address, 123 Verification Street',
        contact_numbers: ['000-000-0000'],
        logo_url: '/img/logo-task27.png',
        report_title: 'Synthetic Detailed Report',
        accent_color: '#5738C7',
        signatures: Array.from({ length: 4 }, (_, index) => ({
            name: `Synthetic Signature ${index + 1}`,
            credentials: 'Synthetic credential line A\nSynthetic credential line B',
        })),
        disclaimer_lines: 'Synthetic disclaimer line one.\nSynthetic disclaimer line two.',
    };
    let single, report, invoice;
    try {
        fixture.exec('BEGIN IMMEDIATE');
        const patient = fixture.prepare('INSERT INTO patients (name, age) VALUES (?, ?)').run('Synthetic Print Patient', 34).lastInsertRowid;
        const createVisit = fixture.prepare(`INSERT INTO visits (patient_id, pin, status, review_state, total_amount)
            VALUES (?, ?, 'completed', 'legacy', ?)`);
        single = createVisit.run(patient, 'T27-SINGLE', 12).lastInsertRowid;
        report = createVisit.run(patient, 'T27-RESULTS', 12).lastInsertRowid;
        invoice = createVisit.run(patient, 'T27-INVOICE', 960).lastInsertRowid;
        const addTest = fixture.prepare('INSERT INTO tests (name, price) VALUES (?, 12)');
        const addParameter = fixture.prepare('INSERT INTO parameters (test_id, name, unit, normal_range) VALUES (?, ?, ?, ?)');
        const order = fixture.prepare('INSERT INTO visit_tests (visit_id, test_id, price_at_time) VALUES (?, ?, 12)');
        const result = fixture.prepare('INSERT INTO results (visit_id, parameter_id, value) VALUES (?, ?, ?)');
        for (const [visit, count] of [[single, 1], [report, 96]]) {
            const testId = addTest.run(`Synthetic Print Panel ${visit}`).lastInsertRowid;
            const parameters = Array.from({ length: count }, (_, index) => addParameter.run(testId,
                `Synthetic result ${String(index + 1).padStart(3, '0')}`, 'test-unit', 'Synthetic reference').lastInsertRowid);
            order.run(visit, testId);
            parameters.forEach((id, index) => result.run(visit, id, index === 23 ? marker : 'Synthetic value'));
        }
        for (let index = 1; index <= 80; index++) {
            const name = `Synthetic invoice item ${String(index).padStart(3, '0')}`;
            const id = addTest.run(index === 5 ? name + ' ' + 'Y'.repeat(90) : name).lastInsertRowid;
            order.run(invoice, id);
        }
        fixture.prepare('UPDATE report_settings SET settings_json = ? WHERE id=1').run(JSON.stringify(settings));
        fixture.exec('COMMIT');
    } finally {
        fixture.close();
    }

    async function capture(document, visit, label, { rows, multipage = false, missingLogo = false }) {
        await navigate(`/print/${document}.html?visit=${visit}`);
        await wait(`document.querySelector('#print-${document}')?.matches(':enabled:not([hidden])') && window.printCount === 1`);
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.doc-title')).color"), 'rgb(87, 56, 199)');
        assert.equal(await evaluate("document.querySelectorAll('table tbody tr').length"), rows);
        if (document === 'report') {
            assert.equal(await evaluate("document.querySelectorAll('#signature-block > div').length"), 4);
            assert.equal(await evaluate("document.querySelectorAll('#disclaimer-block > div').length"), 2);
        }
        const geometry = await evaluate(`(() => {
            const image = document.querySelector('#letterhead-logo-img');
            return {
                logoWidth: image.getBoundingClientRect().width,
                logoVisible: getComputedStyle(image).display !== 'none',
                tableWidth: document.querySelector('table').getBoundingClientRect().width,
                sheetWidth: document.querySelector('.sheet').clientWidth,
            };
        })()`);
        assert.equal(geometry.logoVisible, !missingLogo);
        assert.ok(geometry.logoWidth <= 220, label + ' letterhead overflow');
        assert.ok(geometry.tableWidth <= geometry.sheetWidth, label + ' table overflow');
        const { data } = await command('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
        const buffer = Buffer.from(data, 'base64');
        const contents = buffer.toString('latin1');
        assert.ok(contents.startsWith('%PDF-'));
        const pages = [...contents.matchAll(/\/Type\s+\/Page\b/g)].length;
        assert.ok(multipage ? pages > 1 : pages === 1, label + ' page count');
        const mediaBoxes = [...contents.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)];
        assert.equal(mediaBoxes.length, pages);
        for (const [, box] of mediaBoxes) {
            const [x, y, width, height] = box.trim().split(/\s+/).map(Number);
            assert.ok(x === 0 && y === 0 && Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1, label + ' A4 bounds');
        }
        fs.writeFileSync(path.join(screenshots, label + '.pdf'), buffer);
        console.log(`Print layout fixture ${label}: ${pages} PDF page(s), ${JSON.stringify(geometry)}`);
    }

    await capture('report', single, 'report-single-logo', { rows: 1 });
    await capture('report', report, 'report-multipage-logo', { rows: 96, multipage: true });
    await capture('invoice', single, 'invoice-single-logo', { rows: 1 });
    await capture('invoice', invoice, 'invoice-multipage-logo', { rows: 80, multipage: true });
    const db = new DatabaseSync(path.join(root, 'db', 'lab.db'));
    try {
        db.prepare('UPDATE report_settings SET settings_json = ? WHERE id=1')
            .run(JSON.stringify({ ...settings, logo_url: '/img/logo-task27-missing.png' }));
    } finally { db.close(); }
    await capture('report', single, 'report-missing-logo', { rows: 1, missingLogo: true });
    await capture('invoice', single, 'invoice-missing-logo', { rows: 1, missingLogo: true });
}

module.exports = { verifyPrintLayout };
