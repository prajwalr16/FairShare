export type GroupFinancialSummaryLike = {
  currency?: string | null;
  user_net_balance?: number | string | null;
  total_expenses?: number | string | null;
};

export type CurrencyPortfolioBucket = {
  currency: string;
  groupCount: number;
  totalNet: number;
  totalYouGet: number;
  totalYouOwe: number;
  overallSpend: number;
  isPositive: boolean;
  isNegative: boolean;
  isSettled: boolean;
};

export type MultiCurrencyPortfolioStats = {
  primary: CurrencyPortfolioBucket;
  byCurrency: CurrencyPortfolioBucket[];
  hasMultipleCurrencies: boolean;
};

function roundCentsToNum(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Aggregates portfolio net balance, owed/get totals, and spend grouped strictly
 * by group currency so foreign currencies are never summed into INR.
 */
export function computePortfolioStatsByCurrency(
  groups: GroupFinancialSummaryLike[],
  defaultCurrency = 'INR',
): MultiCurrencyPortfolioStats {
  const buckets = new Map<
    string,
    {
      currency: string;
      groupCount: number;
      totalNet: number;
      totalYouGet: number;
      totalYouOwe: number;
      overallSpend: number;
    }
  >();

  for (const g of groups) {
    const code = (g.currency || defaultCurrency).trim().toUpperCase() || defaultCurrency;
    let bucket = buckets.get(code);
    if (!bucket) {
      bucket = {
        currency: code,
        groupCount: 0,
        totalNet: 0,
        totalYouGet: 0,
        totalYouOwe: 0,
        overallSpend: 0,
      };
      buckets.set(code, bucket);
    }

    const net = Number(g.user_net_balance ?? 0);
    const spend = Number(g.total_expenses ?? 0);
    const safeNet = Number.isFinite(net) ? net : 0;
    const safeSpend = Number.isFinite(spend) ? spend : 0;

    bucket.groupCount += 1;
    bucket.totalNet += safeNet;
    bucket.overallSpend += safeSpend;

    if (safeNet > 0.005) {
      bucket.totalYouGet += safeNet;
    } else if (safeNet < -0.005) {
      bucket.totalYouOwe += Math.abs(safeNet);
    }
  }

  const list: CurrencyPortfolioBucket[] = Array.from(buckets.values())
    .map((b) => {
      const totalNet = roundCentsToNum(b.totalNet);
      return {
        currency: b.currency,
        groupCount: b.groupCount,
        totalNet,
        totalYouGet: roundCentsToNum(b.totalYouGet),
        totalYouOwe: roundCentsToNum(b.totalYouOwe),
        overallSpend: roundCentsToNum(b.overallSpend),
        isPositive: totalNet > 0.005,
        isNegative: totalNet < -0.005,
        isSettled: Math.abs(totalNet) <= 0.005,
      };
    })
    .sort((a, b) => b.groupCount - a.groupCount || a.currency.localeCompare(b.currency));

  if (list.length === 0) {
    const emptyBucket: CurrencyPortfolioBucket = {
      currency: defaultCurrency,
      groupCount: 0,
      totalNet: 0,
      totalYouGet: 0,
      totalYouOwe: 0,
      overallSpend: 0,
      isPositive: false,
      isNegative: false,
      isSettled: true,
    };
    return {
      primary: emptyBucket,
      byCurrency: [emptyBucket],
      hasMultipleCurrencies: false,
    };
  }

  return {
    primary: list[0],
    byCurrency: list,
    hasMultipleCurrencies: list.length > 1,
  };
}
