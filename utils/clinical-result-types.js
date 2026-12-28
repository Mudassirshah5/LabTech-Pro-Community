'use strict';

const MAX_RESULT_LENGTH = 500;
const MAX_QUALITATIVE_VALUES = 100;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function resultText(value) {
    if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
    if (typeof value !== 'string') throw new Error('Enter a result value.');
    const text = value.trim();
    if (!text || text.length > MAX_RESULT_LENGTH) throw new Error('Enter a nonempty result of at most 500 characters.');
    return text;
}

function parseNumeric(value) {
    const text = resultText(value);
    const number = Number(text);
    const mantissa = text.split(/[eE]/, 1)[0];
    if (!decimal.test(text) || !Number.isFinite(number) || (number === 0 && /[1-9]/.test(mantissa))) {
        throw new Error('Enter a finite decimal number without units.');
    }
    return number;
}

// Definitions return the canonical keys for persistence and visit snapshots.
// Use exact, case-sensitive matching after the same trim used by result entry.
function validateResultType(config = {}) {
    const type = config.result_type === undefined ? 'legacy' : config.result_type;
    const values = config.allowed_values;
    if (!['legacy', 'numeric', 'qualitative'].includes(type)) throw new Error('Invalid result type.');
    if (type !== 'qualitative') {
        if (values !== undefined && values !== null && !(Array.isArray(values) && values.length === 0)) {
            throw new Error('Permitted values apply only to qualitative results.');
        }
        return { result_type: type, allowed_values: null };
    }
    if (!Array.isArray(values) || values.length < 1 || values.length > MAX_QUALITATIVE_VALUES) {
        throw new Error('Configure 1–100 permitted qualitative values.');
    }
    const canonical = values.map(value => {
        if (typeof value !== 'string' || /[\x00-\x1F\x7F]/.test(value)) {
            throw new Error('Each permitted qualitative value must be a single line of text.');
        }
        return resultText(value);
    });
    if (new Set(canonical).size !== canonical.length) throw new Error('Permitted qualitative values must be unique.');
    return { result_type: type, allowed_values: canonical };
}

// Keep the original spelling and precision in reports. The parsed number is
// used only for numeric validation here and never replaces the stored text.
function validateResultValue(config, value) {
    const definition = validateResultType(config);
    if (definition.result_type === 'qualitative' && typeof value !== 'string') {
        throw new Error('Select one of the permitted qualitative values.');
    }
    const text = resultText(value);
    if (definition.result_type === 'numeric') parseNumeric(text);
    if (definition.result_type === 'qualitative' && !definition.allowed_values.includes(text)) {
        throw new Error('Select one of the permitted qualitative values.');
    }
    return text;
}

module.exports = { validateResultType, validateResultValue, parseNumeric };
