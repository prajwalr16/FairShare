import test, { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatCurrency, getCurrencySymbol, CURRENCY_SYMBOLS } from './currency.ts';

describe('currency Utility Unit Tests', () => {
  it('resolves correct currency symbols', () => {
    assert.strictEqual(getCurrencySymbol('INR'), '₹');
    assert.strictEqual(getCurrencySymbol('USD'), '$');
    assert.strictEqual(getCurrencySymbol('EUR'), '€');
    assert.strictEqual(getCurrencySymbol('GBP'), '£');
    assert.strictEqual(getCurrencySymbol(null), '₹');
    assert.strictEqual(getCurrencySymbol('XYZ'), 'XYZ ');
  });

  it('formats INR with en-IN grouping and international currencies with en-US grouping', () => {
    const inrFormatted = formatCurrency(125000.5, 'INR');
    assert.strictEqual(inrFormatted, '₹1,25,000.50');

    const usdFormatted = formatCurrency(125000.5, 'USD');
    assert.strictEqual(usdFormatted, '$125,000.50');

    const eurFormatted = formatCurrency(1000000, 'EUR');
    assert.strictEqual(eurFormatted, '€1,000,000.00');
  });

  it('formats negative balances cleanly with leading minus sign', () => {
    const formatted = formatCurrency(-450.25, 'USD');
    assert.strictEqual(formatted, '-$450.25');
  });

  it('handles null, undefined, and non-numeric values safely', () => {
    assert.strictEqual(formatCurrency(null, 'INR'), '₹0.00');
    assert.strictEqual(formatCurrency(undefined, 'USD'), '$0.00');
    assert.strictEqual(formatCurrency('invalid', 'EUR'), '€0.00');
  });
});
