'use strict';

// Stored and transmitted amounts are rupees. Perform arithmetic in integer paisa.
function minorUnits(amount, label = 'Amount') {
    const minor = Math.round(amount * 100);
    if (typeof amount !== 'number' || amount < 0 || !Number.isSafeInteger(minor) || minor / 100 !== amount) {
        throw new Error(label + ' must be a nonnegative amount with at most two decimal places.');
    }
    return minor;
}

function subtotalMinor(prices) {
    const sum = prices.reduce((total, price) => total + minorUnits(price, 'Test price'), 0);
    if (!Number.isSafeInteger(sum)) throw new Error('Subtotal is too large.');
    return sum;
}

function discountedTotal(prices, discount) {
    const subtotal = subtotalMinor(prices);
    const deduction = minorUnits(discount, 'Discount');
    if (deduction > subtotal) throw new Error('Discount exceeds the test subtotal.');
    return (subtotal - deduction) / 100;
}

if (typeof module !== 'undefined') module.exports = { minorUnits, subtotalMinor, discountedTotal };
