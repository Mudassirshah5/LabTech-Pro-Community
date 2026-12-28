'use strict';

const { validateResultType } = require('./clinical-result-types');
const { validateRanges } = require('./demographic-ranges');
const { validateThresholds, classifyCritical } = require('./critical-thresholds');

function definitionFor(parameter) {
    const type = validateResultType(parameter);
    const ranges = validateRanges(parameter.demographic_ranges);
    if (type.result_type === 'qualitative' && ranges.length) {
        throw new Error('Demographic reference ranges require a numeric or legacy parameter.');
    }
    return { ...type, demographic_ranges: ranges, ...validateThresholds({ ...parameter, ...type }) };
}

function readDefinition(json, unit) {
    return definitionFor({ ...JSON.parse(json), unit });
}

function publicParameter(row) {
    const { clinical_definition, ...parameter } = row;
    const definition = readDefinition(clinical_definition, parameter.unit);
    return { ...parameter, ...definition, critical: classifyCritical({ ...parameter, ...definition }, parameter.value) };
}

module.exports = { definitionFor, readDefinition, publicParameter };
