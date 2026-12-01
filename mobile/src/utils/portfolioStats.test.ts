import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { computePortfolioStatsByCurrency } from './portfolioStats.ts';

describe('portfolioStats Multi-Currency Tests', () => {
  it('groups balances and spend per currency without mixing foreign totals into INR', () => {
    const stats = computePortfolioStatsByCurrency([
      { currency: 'INR', user_net_balance: 500, total_expenses: 2000 },
      { currency: 'INR', user_net_balance: -200, total_expenses: 1000 },
      { currency: 'USD', user_net_balance: 40, total_expenses: 160 },
    ]);

    assert.equal(stats.hasMultipleCurrencies, true);
    assert.equal(stats.primary.currency, 'INR');
    assert.equal(stats.primary.totalNet, 300);
    assert.equal(stats.primary.totalYouGet, 500);
    assert.equal(stats.primary.totalYouOwe, 200);
    assert.equal(stats.primary.overallSpend, 3000);

    const usd = stats.byCurrency.find((b) => b.currency === 'USD');
    assert.ok(usd);
    assert.equal(usd.totalNet, 40);
    assert.equal(usd.overallSpend, 160);
  });

  it('defaults cleanly to settled INR bucket when user has no groups', () => {
    const stats = computePortfolioStatsByCurrency([]);
    assert.equal(stats.hasMultipleCurrencies, false);
    assert.equal(stats.primary.currency, 'INR');
    assert.equal(stats.primary.totalNet, 0);
    assert.equal(stats.primary.isSettled, true);
  });
});
