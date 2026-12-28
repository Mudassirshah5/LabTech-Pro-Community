'use strict';

const { minorUnits } = require('../public/js/money');

function isPlainObject(val) {
    if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
    const proto = Object.getPrototypeOf(val);
    return proto === Object.prototype || proto === null;
}

function validateValue(val, rule, fieldName) {
    if (val === undefined) {
        if (rule.required) {
            return { error: `${fieldName} is required` };
        }
        return { value: undefined };
    }

    if (val === null) {
        if (rule.nullable) {
            return { value: null };
        }
        if (rule.required) {
            return { error: `${fieldName} is required` };
        }
        return { error: `${fieldName} cannot be null` };
    }

    switch (rule.type) {
        case 'string': {
            const numericInput = rule.allowFiniteNumber && typeof val === 'number' && Number.isFinite(val) ? val : undefined;
            if (rule.allowFiniteNumber && typeof val === 'number' && Number.isFinite(val)) {
                val = String(val);
            }
            if (typeof val !== 'string') {
                return { error: `${fieldName} must be a string` };
            }
            const str = rule.trim ? val.trim() : val;
            if (rule.minLength !== undefined && str.length < rule.minLength) {
                return { error: `${fieldName} must be at least ${rule.minLength} character(s)` };
            }
            if (rule.maxLength !== undefined && str.length > rule.maxLength) {
                return { error: `${fieldName} must be at most ${rule.maxLength} characters` };
            }
            if (rule.pattern && !rule.pattern.test(str)) {
                return { error: `${fieldName} has an invalid format` };
            }
            if (rule.enum && !rule.enum.includes(str)) {
                return { error: `${fieldName} must be one of: ${rule.enum.join(', ')}` };
            }
            return { value: rule.preserveFiniteNumber && numericInput !== undefined ? numericInput : str };
        }

        case 'number':
        case 'integer': {
            if (typeof val !== 'number' || !Number.isFinite(val)) {
                return { error: `${fieldName} must be a finite number` };
            }
            if (rule.money) {
                try { minorUnits(val, fieldName); }
                catch (err) { return { error: err.message }; }
            }
            if (rule.type === 'integer' && !Number.isInteger(val)) {
                return { error: `${fieldName} must be an integer` };
            }
            if (rule.min !== undefined && val < rule.min) {
                return { error: `${fieldName} must be at least ${rule.min}` };
            }
            if (rule.max !== undefined && val > rule.max) {
                return { error: `${fieldName} must be at most ${rule.max}` };
            }
            if (rule.enum && !rule.enum.includes(val)) {
                return { error: `${fieldName} must be one of: ${rule.enum.join(', ')}` };
            }
            return { value: val };
        }

        case 'boolean': {
            if (typeof val !== 'boolean') {
                return { error: `${fieldName} must be a boolean` };
            }
            return { value: val };
        }

        case 'array': {
            if (!Array.isArray(val)) {
                return { error: `${fieldName} must be an array` };
            }
            if (rule.minItems !== undefined && val.length < rule.minItems) {
                return { error: `${fieldName} must contain at least ${rule.minItems} item(s)` };
            }
            if (rule.maxItems !== undefined && val.length > rule.maxItems) {
                return { error: `${fieldName} must contain at most ${rule.maxItems} item(s)` };
            }
            if (rule.items) {
                const out = [];
                for (let i = 0; i < val.length; i++) {
                    const itemRes = validateValue(val[i], rule.items, `${fieldName}[${i}]`);
                    if (itemRes.error) return { error: itemRes.error };
                    out.push(itemRes.value);
                }
                return { value: out };
            }
            return { value: val };
        }

        case 'object': {
            if (!isPlainObject(val)) {
                return { error: `${fieldName} must be an object` };
            }
            if (rule.fields) {
                return validateObject(val, rule.fields);
            }
            return { value: val };
        }

        default:
            return { error: `Unsupported validation type for ${fieldName}` };
    }
}

function validateObject(obj, schema) {
    if (!isPlainObject(obj)) {
        return { error: 'Request body must be a JSON object' };
    }

    for (const key of Object.keys(obj)) {
        if (!Object.prototype.hasOwnProperty.call(schema, key)) {
            return { error: `Unexpected field: ${key}` };
        }
    }

    const out = {};
    for (const key of Object.keys(schema)) {
        const res = validateValue(obj[key], schema[key], key);
        if (res.error) return { error: res.error };
        if (res.value !== undefined) {
            out[key] = res.value;
        }
    }

    return { value: out };
}

function validateBody(schema) {
    return (req, res, next) => {
        const result = validateObject(req.body, schema);
        if (result.error) {
            return res.status(400).json({ error: result.error });
        }
        req.body = result.value;
        next();
    };
}

function validateIdParam(paramName = 'id') {
    return (req, res, next) => {
        const raw = req.params[paramName];
        if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) {
            return res.status(400).json({ error: `Invalid ${paramName} parameter` });
        }
        const num = Number(raw);
        if (!Number.isSafeInteger(num)) {
            return res.status(400).json({ error: `Invalid ${paramName} parameter` });
        }
        req.params[paramName] = num;
        next();
    };
}

function validateQuery(schema, customValidator) {
    return (req, res, next) => {
        const q = req.query || {};
        if (!isPlainObject(q)) {
            return res.status(400).json({ error: 'Invalid query parameters' });
        }

        for (const key of Object.keys(q)) {
            if (!Object.prototype.hasOwnProperty.call(schema, key)) {
                return res.status(400).json({ error: `Unexpected query parameter: ${key}` });
            }
        }

        const out = {};
        for (const key of Object.keys(schema)) {
            if (q[key] === undefined) {
                if (schema[key].required) {
                    return res.status(400).json({ error: `${key} is required` });
                }
                continue;
            }
            const resVal = validateValue(q[key], schema[key], key);
            if (resVal.error) {
                return res.status(400).json({ error: resVal.error });
            }
            out[key] = resVal.value;
        }

        if (customValidator) {
            const customErr = customValidator(out);
            if (customErr) {
                return res.status(400).json({ error: customErr });
            }
        }

        req.query = out;
        next();
    };
}

module.exports = {
    isPlainObject,
    validateObject,
    validateBody,
    validateIdParam,
    validateQuery,
};
