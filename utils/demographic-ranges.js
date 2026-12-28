'use strict';

const PATIENT_GENDERS = new Set(['Male', 'Female', 'Other']);
const MAX_PATIENT_AGE = 150;
// An exclusive upper bound of 151 makes it possible to include age 150,
// the highest age accepted by the patient record API.
const MAX_AGE_BOUNDARY = MAX_PATIENT_AGE + 1;
const MAX_RANGES = 100;
const MAX_RANGE_LENGTH = 200;

function genderApplies(rule, gender) {
    return rule === 'any' || rule === gender;
}

function normalizeRange(rule, index) {
    const label = `Demographic range ${index + 1}`;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
        throw new Error(`${label} must be an object.`);
    }
    const { gender, age_unit, min_age, max_age, range } = rule;
    if (gender !== 'any' && !PATIENT_GENDERS.has(gender)) {
        throw new Error(`${label} must specify Male, Female, Other or any known gender.`);
    }
    if (age_unit !== 'years') {
        throw new Error(`${label} requires an age unit of years.`);
    }
    if (!Number.isFinite(min_age) || !Number.isFinite(max_age) ||
        min_age < 0 || min_age > MAX_PATIENT_AGE || max_age > MAX_AGE_BOUNDARY || min_age >= max_age) {
        throw new Error(`${label} requires a minimum age from 0 to 150 and a larger exclusive upper age limit no greater than 151.`);
    }
    if (typeof range !== 'string' || !range.trim() || range.length > MAX_RANGE_LENGTH || /[\x00-\x1f\x7f]/u.test(range)) {
        throw new Error(`${label} requires single-line range text of up to ${MAX_RANGE_LENGTH} characters.`);
    }
    return { gender, age_unit, min_age, max_age, range: range.trim() };
}

function validateRanges(ranges = []) {
    if (!Array.isArray(ranges) || ranges.length > MAX_RANGES) {
        throw new Error(`Provide an array of up to ${MAX_RANGES} demographic reference ranges.`);
    }
    const normalized = Array.from(ranges, normalizeRange);
    for (const gender of PATIENT_GENDERS) {
        const applicable = normalized.filter(rule => genderApplies(rule.gender, gender));
        applicable.sort((a, b) => a.min_age - b.min_age);
        for (let i = 1; i < applicable.length; i++) {
            if (applicable[i].min_age < applicable[i - 1].max_age) {
                throw new Error(`Demographic reference ranges overlap for ${gender}.`);
            }
        }
    }
    return normalized;
}

function selectRange(ranges, patient) {
    const normalized = validateRanges(ranges);
    const { age, gender } = patient ?? {};
    if (!Number.isFinite(age) || age < 0 || age > MAX_PATIENT_AGE || !PATIENT_GENDERS.has(gender)) return null;

    const match = normalized.find(rule => genderApplies(rule.gender, gender) && rule.min_age <= age && age < rule.max_age);
    return match?.range ?? null;
}

module.exports = { validateRanges, selectRange };
