'use strict';
// Defaults are seeded only for a fresh installation.
const DEFAULT_REPORT_SETTINGS = {
    lab_name: 'LabTech Pro',
    lab_name_font_size: 'standard',
    address_line: '',
    contact_numbers: [],
    logo_url: '/img/lab-tech-pro-logo.png',
    report_title: 'Laboratory Report',
    signatures: [],
    disclaimer_lines: '→ If our result does not correlate with clinical findings, please ask the lab on the same day to repeat the test.',
    accent_color: '#5738C7',
    show_referred_by: true,
    show_specimen: true,
    show_pin: true,
    show_timestamp: true,
    show_disclaimer_note: true,
};
module.exports = DEFAULT_REPORT_SETTINGS;
