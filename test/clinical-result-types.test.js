'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateResultType, validateResultValue, parseNumeric } = require('../utils/clinical-result-types');

test('legacy result definitions preserve historical free text and numeric spelling', () => {
    assert.deepEqual(validateResultType({}), { result_type: 'legacy', allowed_values: null });
    for (const value of ['Not detected', '<5', '3.00', 'Trace']) {
        assert.equal(validateResultValue({}, value), value);
    }
    assert.throws(() => validateResultValue({}, ' '), /nonempty/);
});

test('numeric values require a complete finite decimal and retain recorded precision', () => {
    const config = { result_type: 'numeric' };
    for (const [value, number] of [['3.00', 3], ['-0.25', -0.25], ['+.2', 0.2], ['2E+3', 2000], ['0e-900', 0]]) {
        assert.equal(validateResultValue(config, value), value);
        assert.equal(parseNumeric(value), number);
    }
    for (const value of ['2 mg', '20%', '<4', 'NaN', 'Infinity', '0x11', '5,0', '1e400', '1e-900', '1/2', true, null]) {
        assert.throws(() => validateResultValue(config, value), Error, String(value));
    }
});

test('qualitative definitions explicitly allow exact configured text', () => {
    const config = validateResultType({ result_type: 'qualitative', allowed_values: [' Positive ', 'Negative', 'Reactive', 'Non-reactive', '1'] });
    assert.deepEqual(config.allowed_values, ['Positive', 'Negative', 'Reactive', 'Non-reactive', '1']);
    for (const value of config.allowed_values) assert.equal(validateResultValue(config, ' ' + value + ' '), value);
    for (const value of ['positive', 'Nonreactive', '2', 1]) assert.throws(() => validateResultValue(config, value), /permitted/);
});

test('invalid or ambiguous qualitative definitions are rejected', () => {
    for (const values of [null, [], [''], [' '], [3], ['A', ' A '], ['A\nB'], ['A\0'], Array(101).fill('A')]) {
        assert.throws(() => validateResultType({ result_type: 'qualitative', allowed_values: values }), Error);
    }
    assert.throws(() => validateResultType({ result_type: 'numeric', allowed_values: ['Positive'] }), /qualitative/);
    assert.throws(() => validateResultType({ result_type: 'unknown' }), /type/);
});
