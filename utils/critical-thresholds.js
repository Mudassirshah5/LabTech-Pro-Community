'use strict';

const { parseNumeric, validateResultType, validateResultValue } = require('./clinical-result-types');

function validateThresholds(config = {}) {
    const { result_type, allowed_values } = validateResultType(config);
    const critical_low = config.critical_low ?? null;
    const critical_high = config.critical_high ?? null;
    const critical_unit = config.critical_unit ?? null;
    const values = config.critical_values ?? [];

    for (const bound of [critical_low, critical_high]) {
        if (bound !== null && !Number.isFinite(bound)) throw new Error('Critical limits must be finite numbers.');
    }
    const hasLimits = critical_low !== null || critical_high !== null;
    if (hasLimits) {
        if (result_type !== 'numeric') throw new Error('Critical low and high limits require a numeric parameter.');
        if (typeof critical_unit !== 'string' || !critical_unit.trim() || critical_unit !== config.unit || /[\r\n]/.test(critical_unit)) {
            throw new Error('Critical limits require a unit that exactly matches the parameter unit.');
        }
        if (critical_low !== null && critical_high !== null && critical_low >= critical_high) {
            throw new Error('The critical low limit must be lower than the critical high limit.');
        }
    } else if (critical_unit !== null) {
        throw new Error('A critical unit requires a critical low or high limit.');
    }

    if (!Array.isArray(values) || values.length > 100) throw new Error('Critical choices must be a list of permitted qualitative values.');
    const criticalValues = values.map(value => {
        if (result_type !== 'qualitative' || typeof value !== 'string' || !allowed_values.includes(value)) {
            throw new Error('Each critical choice must exactly match a permitted qualitative value.');
        }
        return value;
    });
    if (new Set(criticalValues).size !== criticalValues.length) throw new Error('Critical choices must be unique.');

    return { critical_low, critical_high, critical_unit, critical_values: criticalValues.length ? criticalValues : null };
}

// Compare decimal text against the persisted number's decimal spelling. The
// result text can have more digits than an IEEE 754 number represents, and
// rounding it to the boundary could otherwise create a false critical flag.
function decimalParts(value) {
    const [mantissa, exponent = '0'] = String(value).trim().toLowerCase().split('e');
    const [whole, fractional = ''] = mantissa.replace(/^[+-]/, '').split('.');
    const raw = whole + fractional;
    const leading = raw.search(/[1-9]/);
    if (leading === -1) return { sign: 0 };
    return {
        sign: mantissa.startsWith('-') ? -1 : 1,
        width: whole.length + Number(exponent) - leading,
        digits: raw.slice(leading).replace(/0+$/, ''),
    };
}

function compareDecimals(a, b) {
    if (a.sign !== b.sign || a.sign === 0) return a.sign - b.sign;
    if (a.width !== b.width) return a.sign * (a.width - b.width);
    return a.sign * ((a.digits > b.digits) - (a.digits < b.digits));
}

function classifyCritical(config, value) {
    const limits = validateThresholds(config);
    if (value == null || (typeof value === 'string' && !value.trim())) return null;

    if (limits.critical_values) {
        const text = validateResultValue(config, value);
        return limits.critical_values.includes(text) ? 'Critical result' : null;
    }
    if (limits.critical_low === null && limits.critical_high === null) return null;

    parseNumeric(value);
    const numeric = decimalParts(value);
    if (limits.critical_low !== null && compareDecimals(numeric, decimalParts(limits.critical_low)) <= 0) return 'Critical low';
    if (limits.critical_high !== null && compareDecimals(numeric, decimalParts(limits.critical_high)) >= 0) return 'Critical high';
    return null;
}

module.exports = { validateThresholds, classifyCritical };
