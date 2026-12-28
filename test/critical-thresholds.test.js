'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyCritical, validateThresholds } = require('../utils/critical-thresholds');

const numeric = { result_type: 'numeric', unit: 'synthetic-unit', critical_unit: 'synthetic-unit', critical_low: 2, critical_high: 5 };
const qualitative = { result_type: 'qualitative', allowed_values: ['Synthetic A', 'Synthetic B', '0'], critical_values: ['Synthetic B', '0'] };

test('configured critical numeric limits are inclusive and support single bounds', () => {
    assert.equal(classifyCritical(numeric, '2.00'), 'Critical low');
    assert.equal(classifyCritical(numeric, '1.99'), 'Critical low');
    assert.equal(classifyCritical(numeric, '2.01'), null);
    assert.equal(classifyCritical(numeric, '4.99'), null);
    assert.equal(classifyCritical(numeric, '5.0'), 'Critical high');
    assert.equal(classifyCritical(numeric, '5.01'), 'Critical high');
    assert.equal(classifyCritical(numeric, '4.9999999999999999'), null);
    assert.equal(classifyCritical(numeric, '2.0000000000000001'), null);
    assert.equal(classifyCritical({ ...numeric, critical_low: -5 }, '-4.9999999999999999'), null);
    assert.equal(classifyCritical({ ...numeric, critical_low: -5 }, '-5.0000000000000001'), 'Critical low');
    assert.equal(classifyCritical(numeric, '50e-1'), 'Critical high');
    assert.equal(classifyCritical({ ...numeric, critical_low: null, critical_high: 0 }, '0'), 'Critical high');
    assert.equal(classifyCritical({ ...numeric, critical_low: -1, critical_high: null }, '-1'), 'Critical low');
    assert.equal(classifyCritical(numeric, null), null);
    assert.throws(() => classifyCritical(numeric, '5 synthetic-unit'), /finite decimal/);
});

test('numeric limits require exact parameter units and a strict ordering of bounds', () => {
    for (const critical_unit of [null, '', 'Synthetic-unit', 'synthetic-unit ', 'different']) {
        assert.throws(() => validateThresholds({ ...numeric, critical_unit }), /exactly matches/);
    }
    for (const critical_low of [5, 6]) assert.throws(() => validateThresholds({ ...numeric, critical_low }), /lower than/);
    for (const critical_low of [Infinity, NaN, '2']) assert.throws(() => validateThresholds({ ...numeric, critical_low }), /finite numbers/);
    assert.throws(() => validateThresholds({ ...qualitative, critical_low: 0 }), /require a numeric/);
    assert.throws(() => validateThresholds({ result_type: 'numeric', critical_unit: 'synthetic-unit' }), /requires a critical low or high/);
});

test('qualitative classification uses exactly the configured subset, including numeric-looking labels', () => {
    assert.equal(classifyCritical(qualitative, 'Synthetic A'), null);
    assert.equal(classifyCritical(qualitative, 'Synthetic B'), 'Critical result');
    assert.equal(classifyCritical(qualitative, '0'), 'Critical result');
    assert.throws(() => classifyCritical(qualitative, 'synthetic b'), /permitted qualitative values/);
    assert.throws(() => validateThresholds({ ...qualitative, critical_values: ['Unknown'] }), /exactly match/);
    assert.throws(() => validateThresholds({ ...qualitative, critical_values: ['0', '0'] }), /unique/);
    assert.throws(() => validateThresholds({ ...numeric, critical_values: ['0'] }), /qualitative value/);
});

test('missing rules never produce a critical flag, including legacy ranges', () => {
    assert.deepEqual(validateThresholds(), { critical_low: null, critical_high: null, critical_unit: null, critical_values: null });
    assert.equal(classifyCritical({ normal_range: '2-5' }, '10000'), null);
    assert.equal(classifyCritical({ result_type: 'numeric', normal_range: '2-5' }, '10000'), null);
    assert.equal(classifyCritical({ result_type: 'qualitative', allowed_values: ['Synthetic A'] }, 'Synthetic A'), null);
});
