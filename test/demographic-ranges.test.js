'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateRanges, selectRange } = require('../utils/demographic-ranges');

function configuredRange(gender, min_age, max_age, range = 'Synthetic range') {
    return { gender, age_unit: 'years', min_age, max_age, range };
}

test('range selection uses inclusive lower and exclusive upper age limits', () => {
    const ranges = [configuredRange('any', 0, 1, 'Synthetic first range'),
        configuredRange('any', 1, 10, 'Synthetic adjacent range'),
        configuredRange('any', 100, 151, 'Synthetic final range')];
    assert.equal(selectRange(ranges, { age: 0, gender: 'Other' }), 'Synthetic first range');
    assert.equal(selectRange(ranges, { age: 0.5, gender: 'Other' }), 'Synthetic first range');
    assert.equal(selectRange(ranges, { age: 1, gender: 'Other' }), 'Synthetic adjacent range');
    assert.equal(selectRange(ranges, { age: 10, gender: 'Other' }), null);
    assert.equal(selectRange(ranges, { age: 150, gender: 'Other' }), 'Synthetic final range');
    assert.equal(selectRange(ranges, { age: 151, gender: 'Other' }), null);
});

test('distinct genders can use the same age window and results are configuration-order independent', () => {
    const ranges = [configuredRange('Female', 10, 20, 'Synthetic female range'),
        configuredRange('Male', 10, 20, 'Synthetic male range'),
        configuredRange('Other', 10, 20, 'Synthetic other range')];
    assert.equal(selectRange(ranges, { age: 12, gender: 'Female' }), 'Synthetic female range');
    assert.equal(selectRange([...ranges].reverse(), { age: 12, gender: 'Female' }), 'Synthetic female range');
    assert.equal(selectRange(ranges, { age: 12, gender: 'Male' }), 'Synthetic male range');
    assert.equal(selectRange(ranges, { age: 12, gender: 'Other' }), 'Synthetic other range');
});

test('a wildcard overlaps all known genders and no overlapping rules can be selected', () => {
    const cases = [
        [configuredRange('Male', 0, 5), configuredRange('Male', 4, 10)],
        [configuredRange('any', 0, 100), configuredRange('Other', 20, 30)],
        [configuredRange('any', 3, 5), configuredRange('any', 4, 9)],
        [configuredRange('Other', 20, 40), configuredRange('any', 10, 20.01)],
    ];
    for (const rules of cases) {
        assert.throws(() => validateRanges(rules), /overlap/);
        assert.throws(() => selectRange(rules, { age: 20, gender: 'Other' }), /overlap/);
    }
});

test('unknown demographics never match a rule, including a wildcard', () => {
    const ranges = [configuredRange('any', 0, 151)];
    for (const patient of [undefined, null, {}, { age: null, gender: 'Male' }, { age: '12', gender: 'Male' },
        { age: -1, gender: 'Male' }, { age: Infinity, gender: 'Male' }, { age: 12 }, { age: 12, gender: 'Unknown' }]) {
        assert.equal(selectRange(ranges, patient), null);
    }
    assert.equal(selectRange(undefined, { age: 12, gender: 'Male' }), null);
});

test('validation accepts only explicit year intervals and nonblank single-line text', () => {
    const valid = configuredRange('any', 0, 150, '  Synthetic range  ');
    assert.deepEqual(validateRanges([valid]), [{ ...valid, range: 'Synthetic range' }]);
    assert.equal(valid.range, '  Synthetic range  ');
    assert.deepEqual(validateRanges(), []);
    for (const rules of [null, {}, [null], Array(1), Array(101).fill(valid)]) assert.throws(() => validateRanges(rules));
    for (const patch of [
        { age_unit: 'months' }, { age_unit: undefined }, { min_age: -1 }, { min_age: '0' },
        { min_age: NaN }, { min_age: 150 }, { max_age: 152 }, { max_age: Infinity },
        { gender: 'Unknown' }, { range: '' }, { range: ' ' }, { range: 'A\nB' }, { range: 'x'.repeat(201) },
    ]) {
        assert.throws(() => validateRanges([{ ...valid, ...patch }]));
    }
});
