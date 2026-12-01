import { getCurrencyLocale } from './currencyLocale.js';

export interface ExportExpenseItem {
  id?: string;
  title: string;
  amount: number | string;
  category?: string;
  split_type?: string | null;
  paid_by_name?: string | null;
  paid_by?: string;
  location_name?: string | null;
  created_at?: string;
  expense_date?: string | null;
}

export interface ExportMemberItem {
  user_id?: string | null;
  full_name?: string | null;
  display_name?: string | null;
  email?: string | null;
}

export interface ExportBalanceItem {
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  total_paid: number | string;
  total_owed: number | string;
  net_balance: number | string;
}

export interface ExportDebtItem {
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  amount: number | string;
}

export interface ExportFamilyMemberBreakdown {
  user_id: string;
  name: string;
  total_paid?: number | string;
  total_owed?: number | string;
  net_balance: number | string;
  contribution_amount?: number | string | null;
}

export interface ExportFamilyBalanceItem {
  entity_id: string;
  is_family: boolean;
  family_id?: string | null;
  head_user_id?: string | null;
  name: string;
  total_paid: number | string;
  total_owed: number | string;
  net_balance: number | string;
  members: ExportFamilyMemberBreakdown[];
}

export interface ExportFamilyDebtItem {
  from_entity_id: string;
  to_entity_id: string;
  from_is_family: boolean;
  to_is_family: boolean;
  from_name: string;
  to_name: string;
  amount: number | string;
  from_members: ExportFamilyMemberBreakdown[];
  to_members?: ExportFamilyMemberBreakdown[];
}

export interface ExportSettlementItem {
  id?: string;
  group_id?: string;
  from_user_id?: string;
  to_user_id?: string;
  from_name?: string | null;
  to_name?: string | null;
  amount: number | string;
  note?: string | null;
  settlement_batch_id?: string | null;
  paid_by_user_id?: string | null;
  paid_by_name?: string | null;
  family_from_name?: string | null;
  family_to_name?: string | null;
  created_at?: string;
  [key: string]: any;
}

export interface StatementOptions {
  groupByFamily?: boolean;
  simplifyDebts?: boolean;
  fromDate?: string | null;
  toDate?: string | null;
}

export interface StatementData {
  group: { name: string; type?: string; currency?: string; [key: string]: any };
  expenses: ExportExpenseItem[];
  settlements: ExportSettlementItem[];
  members?: ExportMemberItem[];
  balances?: ExportBalanceItem[];
  directDebts?: ExportDebtItem[];
  simplifiedDebts?: ExportDebtItem[];
  familyBalances?: ExportFamilyBalanceItem[];
  familyDirectDebts?: ExportFamilyDebtItem[];
  familySimplifiedDebts?: ExportFamilyDebtItem[];
  options?: StatementOptions;
  currentUserId?: string;
}

const STATEMENT_CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  AUD: 'A$',
  CAD: 'C$',
  AED: 'د.إ',
  SGD: 'S$',
};

export function formatStatementMoney(
  value: number | string | null | undefined,
  currency?: string | null,
): string {
  const amount = Number(value ?? 0);
  const code = (currency || 'INR').trim().toUpperCase();
  const symbol = STATEMENT_CURRENCY_SYMBOLS[code] || `${code} `;
  if (!Number.isFinite(amount)) return `${symbol}0.00`;
  const prefix = amount < 0 ? '-' : '';
  try {
    const formatted = Math.abs(amount).toLocaleString(getCurrencyLocale(code), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${prefix}${symbol}${formatted}`;
  } catch {
    return `${prefix}${symbol}${Math.abs(amount).toFixed(2)}`;
  }
}

export function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(value: string | number | null | undefined): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function formatIsoDate(dateStr?: string | null): string {
  if (!dateStr) return 'N/A';
  return dateStr.includes('T') ? dateStr.split('T')[0] : dateStr.slice(0, 10) || 'N/A';
}

function toTimestamp(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const ts = new Date(dateStr).getTime();
  return Number.isNaN(ts) ? 0 : ts;
}

function balanceStatusLabel(net: number): string {
  if (Math.abs(net) < 0.005) return 'Settled';
  return net > 0 ? 'Gets back' : 'Owes';
}

function buildBreakdownSummary(
  members: ExportFamilyMemberBreakdown[],
  currency: string,
): string {
  return members
    .map((m) => {
      const contrib = Number(m.contribution_amount ?? 0);
      const net = Number(m.net_balance ?? 0);
      const val = contrib > 0.005 ? contrib : net < -0.005 ? Math.abs(net) : 0;
      if (val <= 0.005) return null;
      return `${(m.name || 'Member').trim()} ${formatStatementMoney(val, currency)}`;
    })
    .filter((item): item is string => Boolean(item))
    .join(' • ');
}

export interface NormalizedCategorySpend {
  category: string;
  count: number;
  total: number;
  percent: number;
}

export interface NormalizedLocationSpend {
  location: string;
  count: number;
  total: number;
}

export interface NormalizedBalanceRow {
  isFamily: boolean;
  name: string;
  memberCount: number;
  totalPaid: number;
  totalOwed: number;
  netBalance: number;
  statusLabel: string;
  breakdownText: string;
  members: Array<{
    name: string;
    isHead: boolean;
    totalPaid: number;
    totalOwed: number;
    netBalance: number;
  }>;
}

export interface NormalizedDebtRow {
  fromName: string;
  toName: string;
  fromIsFamily: boolean;
  toIsFamily: boolean;
  amount: number;
  breakdownText: string;
}

export interface NormalizedExpenseRow {
  date: string;
  rawDate: string;
  title: string;
  category: string;
  location: string;
  paidBy: string;
  paidByDisplay: string;
  splitType: string;
  amount: number;
}

export interface NormalizedSettlementRow {
  date: string;
  rawDate: string;
  isBatch: boolean;
  fromLabel: string;
  toLabel: string;
  paidByLabel: string | null;
  breakdownText: string;
  note: string;
  amount: number;
}

export interface NormalizedStatement {
  groupName: string;
  groupType: string;
  currency: string;
  exportedDate: string;
  hasFamilies: boolean;
  useFamilyView: boolean;
  simplifyDebts: boolean;
  groupingLabel: string;
  debtModeLabel: string;
  totalExpense: number;
  totalSettled: number;
  categoryBreakdown: NormalizedCategorySpend[];
  locationBreakdown: NormalizedLocationSpend[];
  balanceRows: NormalizedBalanceRow[];
  debtRows: NormalizedDebtRow[];
  expenseRows: NormalizedExpenseRow[];
  settlementRows: NormalizedSettlementRow[];
}

export function buildNormalizedStatement(data: StatementData): NormalizedStatement {
  const currency = (data.group.currency || 'INR').trim().toUpperCase();
  const exportedDate = new Date().toISOString().split('T')[0];

  const familyBalances = data.familyBalances || [];
  const familyDirectDebts = data.familyDirectDebts || [];
  const familySimplifiedDebts = data.familySimplifiedDebts || [];
  const directDebts = data.directDebts || [];
  const simplifiedDebts = data.simplifiedDebts || [];

  const hasFamilies = Boolean(
    familyBalances.some((fb) => fb.is_family) ||
      familyDirectDebts.length > 0 ||
      familySimplifiedDebts.length > 0,
  );
  const useFamilyView = Boolean((data.options?.groupByFamily ?? false) && hasFamilies);
  const simplifyDebts = data.options?.simplifyDebts ?? true;

  const memberNameMap = new Map<string, string>();
  for (const m of data.members || []) {
    if (m.user_id) {
      const label = (m.display_name || m.full_name || '').trim();
      if (label) memberNameMap.set(m.user_id, label);
    }
  }
  for (const b of data.balances || []) {
    if (b.user_id && !memberNameMap.has(b.user_id)) {
      const label = (b.full_name || '').trim();
      if (label) memberNameMap.set(b.user_id, label);
    }
  }
  for (const fb of familyBalances) {
    for (const fm of fb.members || []) {
      if (fm.user_id && fm.name && !memberNameMap.has(fm.user_id)) {
        memberNameMap.set(fm.user_id, fm.name.trim());
      }
    }
  }

  const memberFamilyNameMap = new Map<string, string>();
  for (const fb of familyBalances) {
    if (!fb.is_family) continue;
    for (const fm of fb.members || []) {
      if (fm.user_id) memberFamilyNameMap.set(fm.user_id, fb.name);
    }
  }

  // Optional date range filtering for expenses & settlements
  const fromTs = data.options?.fromDate
    ? new Date(`${data.options.fromDate}T00:00:00Z`).getTime()
    : null;
  const toTs = data.options?.toDate
    ? new Date(`${data.options.toDate}T23:59:59.999Z`).getTime()
    : null;
  const inDateRange = (dateStr?: string | null): boolean => {
    if (!fromTs && !toTs) return true;
    if (!dateStr) return false;
    const ts = new Date(dateStr).getTime();
    if (Number.isNaN(ts)) return false;
    if (fromTs !== null && ts < fromTs) return false;
    if (toTs !== null && ts > toTs) return false;
    return true;
  };
  const filteredExpenses = (data.expenses || []).filter((e) =>
    inDateRange(e.expense_date || e.created_at),
  );
  const filteredSettlements = (data.settlements || []).filter((s) =>
    inDateRange(s.created_at),
  );

  // Expenses & Category/Location summaries
  const totalExpense = filteredExpenses.reduce(
    (sum, e) => sum + (Number(e.amount) || 0),
    0,
  );
  const categoryMap = new Map<string, { count: number; total: number }>();
  const locationMap = new Map<string, { label: string; count: number; total: number }>();

  const expenseRows: NormalizedExpenseRow[] = [...filteredExpenses]
    .sort(
      (a, b) =>
        toTimestamp(b.expense_date || b.created_at) -
        toTimestamp(a.expense_date || a.created_at),
    )
    .map((exp) => {
      const amt = Number(exp.amount) || 0;
      const cat = (exp.category || 'General').trim() || 'General';
      const catEntry = categoryMap.get(cat) || { count: 0, total: 0 };
      catEntry.count += 1;
      catEntry.total += amt;
      categoryMap.set(cat, catEntry);

      const cleanLoc = (exp.location_name || '').trim();
      if (cleanLoc) {
        const key = cleanLoc.toLowerCase();
        const locEntry = locationMap.get(key) || { label: cleanLoc, count: 0, total: 0 };
        locEntry.count += 1;
        locEntry.total += amt;
        locationMap.set(key, locEntry);
      }

      const paidByName =
        (exp.paid_by_name || '').trim() ||
        (exp.paid_by ? memberNameMap.get(exp.paid_by) : '') ||
        'Member';
      const famName = exp.paid_by ? memberFamilyNameMap.get(exp.paid_by) : undefined;
      const paidByDisplay =
        useFamilyView && famName ? `${paidByName} (${famName})` : paidByName;

      const rawDate = exp.expense_date || exp.created_at || '';
      return {
        date: formatIsoDate(rawDate),
        rawDate,
        title: (exp.title || 'Untitled Expense').trim(),
        category: cat,
        location: cleanLoc || '—',
        paidBy: paidByName,
        paidByDisplay,
        splitType: (exp.split_type || 'Equal').trim() || 'Equal',
        amount: amt,
      };
    });

  const categoryBreakdown: NormalizedCategorySpend[] = Array.from(categoryMap.entries())
    .map(([category, info]) => ({
      category,
      count: info.count,
      total: info.total,
      percent: totalExpense > 0 ? Math.round((info.total / totalExpense) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const locationBreakdown: NormalizedLocationSpend[] = Array.from(locationMap.values())
    .map((info) => ({
      location: info.label,
      count: info.count,
      total: info.total,
    }))
    .sort((a, b) => b.total - a.total);

  // Balances
  const balanceRows: NormalizedBalanceRow[] = useFamilyView
    ? familyBalances.map((fb) => {
        const net = Number(fb.net_balance) || 0;
        const members = (fb.members || []).map((m) => ({
          name: (m.name || memberNameMap.get(m.user_id) || 'Member').trim(),
          isHead: Boolean(fb.head_user_id && m.user_id === fb.head_user_id),
          totalPaid: Number(m.total_paid ?? 0) || 0,
          totalOwed: Number(m.total_owed ?? 0) || 0,
          netBalance: Number(m.net_balance) || 0,
        }));
        const breakdownText = fb.is_family
          ? members
              .map((m) => {
                const tag = m.isHead ? ' (Lead)' : '';
                const netPrefix = m.netBalance > 0.005 ? '+' : '';
                return `${m.name}${tag} ${netPrefix}${formatStatementMoney(m.netBalance, currency)}`;
              })
              .join(' • ')
          : '';
        return {
          isFamily: fb.is_family,
          name: fb.name,
          memberCount: fb.members?.length || 1,
          totalPaid: Number(fb.total_paid) || 0,
          totalOwed: Number(fb.total_owed) || 0,
          netBalance: net,
          statusLabel: balanceStatusLabel(net),
          breakdownText,
          members,
        };
      })
    : (data.balances || []).map((b) => {
        const net = Number(b.net_balance) || 0;
        return {
          isFamily: false,
          name: (b.full_name || memberNameMap.get(b.user_id) || 'Member').trim(),
          memberCount: 1,
          totalPaid: Number(b.total_paid) || 0,
          totalOwed: Number(b.total_owed) || 0,
          netBalance: net,
          statusLabel: balanceStatusLabel(net),
          breakdownText: '',
          members: [],
        };
      });

  // Who should pay whom (respects Group by Family AND Simplify Debts!)
  const debtRows: NormalizedDebtRow[] = useFamilyView
    ? (simplifyDebts ? familySimplifiedDebts : familyDirectDebts).map((fd) => ({
        fromName: fd.from_name,
        toName: fd.to_name,
        fromIsFamily: fd.from_is_family,
        toIsFamily: fd.to_is_family,
        amount: Number(fd.amount) || 0,
        breakdownText:
          fd.from_is_family || (fd.from_members?.length ?? 0) > 1
            ? buildBreakdownSummary(fd.from_members || [], currency)
            : '',
      }))
    : (simplifyDebts ? simplifiedDebts : directDebts).map((d) => ({
        fromName: d.from_name,
        toName: d.to_name,
        fromIsFamily: false,
        toIsFamily: false,
        amount: Number(d.amount) || 0,
        breakdownText: '',
      }));

  // Grouped Settlements (collapsing family batch legs matching Activity UI)
  const batchBuckets = new Map<string, ExportSettlementItem[]>();
  const orderedSettlementCards: Array<{ key: string; rows: ExportSettlementItem[] }> = [];

  for (const st of filteredSettlements) {
    if (st.settlement_batch_id) {
      const existing = batchBuckets.get(st.settlement_batch_id);
      if (existing) {
        existing.push(st);
      } else {
        const list = [st];
        batchBuckets.set(st.settlement_batch_id, list);
        orderedSettlementCards.push({ key: st.settlement_batch_id, rows: list });
      }
    } else {
      orderedSettlementCards.push({ key: st.id || `st-${orderedSettlementCards.length}`, rows: [st] });
    }
  }

  const settlementRows: NormalizedSettlementRow[] = orderedSettlementCards
    .map((bucket) => {
      const primary = bucket.rows[0];
      const isBatch = Boolean(primary.settlement_batch_id);
      const fromLabel = isBatch
        ? primary.family_from_name ||
          (primary.from_user_id ? memberNameMap.get(primary.from_user_id) : '') ||
          primary.from_name ||
          'Group'
        : primary.from_name ||
          (primary.from_user_id ? memberNameMap.get(primary.from_user_id) : '') ||
          'Sender';
      const toLabel = isBatch
        ? primary.family_to_name ||
          (primary.to_user_id ? memberNameMap.get(primary.to_user_id) : '') ||
          primary.to_name ||
          'Member'
        : primary.to_name ||
          (primary.to_user_id ? memberNameMap.get(primary.to_user_id) : '') ||
          'Receiver';
      const paidByLabel = isBatch
        ? primary.paid_by_name ||
          (primary.paid_by_user_id ? memberNameMap.get(primary.paid_by_user_id) : '') ||
          null
        : null;
      const breakdownText = isBatch
        ? bucket.rows
            .map((leg) => {
              const name =
                leg.from_name ||
                (leg.from_user_id ? memberNameMap.get(leg.from_user_id) : '') ||
                'Member';
              return `${name} ${formatStatementMoney(leg.amount, currency)}`;
            })
            .join(' • ')
        : '';
      const totalAmt = bucket.rows.reduce((sum, leg) => sum + (Number(leg.amount) || 0), 0);
      const rawDate = primary.created_at || '';
      return {
        date: formatIsoDate(rawDate),
        rawDate,
        isBatch,
        fromLabel,
        toLabel,
        paidByLabel,
        breakdownText,
        note: (primary.note || 'Debt Settlement').trim(),
        amount: totalAmt,
      };
    })
    .sort((a, b) => toTimestamp(b.rawDate) - toTimestamp(a.rawDate));

  const totalSettled = filteredSettlements.reduce(
    (sum, s) => sum + (Number(s.amount) || 0),
    0,
  );

  return {
    groupName: data.group.name || 'Group',
    groupType: data.group.type || 'Group',
    currency,
    exportedDate,
    hasFamilies,
    useFamilyView,
    simplifyDebts,
    groupingLabel: useFamilyView ? 'Grouped by Group' : 'Individual Members',
    debtModeLabel: simplifyDebts
      ? 'Simplified Debts (Minimum Transfers)'
      : 'Direct Relationships',
    totalExpense,
    totalSettled,
    categoryBreakdown,
    locationBreakdown,
    balanceRows,
    debtRows,
    expenseRows,
    settlementRows,
  };
}

/**
 * Builds standard RFC 4180 compliant CSV string covering summary, spending breakdown,
 * balances, who-should-pay-whom, expenses (with paid-by & location), and settlements.
 */
export function generateGroupCsv(data: StatementData): string {
  const s = buildNormalizedStatement(data);

  const rows: string[][] = [
    ['FAIRSHARE GROUP STATEMENT'],
    ['Group Name', s.groupName],
    ['Group Type', s.groupType],
    ['Currency', s.currency],
    ['Exported Date', s.exportedDate],
    ['Grouping Mode', s.groupingLabel],
    ['Debt Calculation Mode', s.debtModeLabel],
    ['Total Group Expenses', s.totalExpense.toFixed(2)],
    ['Total Settled', s.totalSettled.toFixed(2)],
    [],
  ];

  if (s.categoryBreakdown.length > 0) {
    rows.push(['WHERE MONEY WAS SPENT (BY CATEGORY)']);
    rows.push(['Category', 'Expenses Count', 'Total Amount', 'Share %', 'Currency']);
    for (const c of s.categoryBreakdown) {
      rows.push([
        csvCell(c.category),
        String(c.count),
        c.total.toFixed(2),
        `${c.percent.toFixed(1)}%`,
        s.currency,
      ]);
    }
    rows.push([]);
  }

  if (s.locationBreakdown.length > 0) {
    rows.push(['WHERE MONEY WAS SPENT (LOCATIONS)']);
    rows.push(['Location', 'Expenses Count', 'Total Amount', 'Currency']);
    for (const loc of s.locationBreakdown) {
      rows.push([
        csvCell(loc.location),
        String(loc.count),
        loc.total.toFixed(2),
        s.currency,
      ]);
    }
    rows.push([]);
  }

  if (s.balanceRows.length > 0) {
    rows.push([s.useFamilyView ? 'GROUP & MEMBER BALANCES' : 'MEMBER BALANCES']);
    rows.push(['Name', 'Type', 'Member Breakdown', 'Total Paid', 'Fair Share', 'Net Balance', 'Status', 'Currency']);
    for (const b of s.balanceRows) {
      rows.push([
        csvCell(b.name),
        csvCell(b.isFamily ? `Group (${b.memberCount})` : 'Individual'),
        csvCell(b.breakdownText || '—'),
        b.totalPaid.toFixed(2),
        b.totalOwed.toFixed(2),
        b.netBalance.toFixed(2),
        csvCell(b.statusLabel),
        s.currency,
      ]);
    }
    rows.push([]);
  }

  rows.push([`WHO SHOULD PAY WHOM (${s.groupingLabel} • ${s.simplifyDebts ? 'Simplified' : 'Direct'})`]);
  rows.push(['From (Payer)', 'To (Receiver)', 'Member Breakdown', 'Amount', 'Currency']);
  if (s.debtRows.length === 0) {
    rows.push([csvCell('All settled up — no pending payments'), '—', '—', '0.00', s.currency]);
  } else {
    for (const d of s.debtRows) {
      rows.push([
        csvCell(d.fromName),
        csvCell(d.toName),
        csvCell(d.breakdownText || '—'),
        d.amount.toFixed(2),
        s.currency,
      ]);
    }
  }
  rows.push([]);

  rows.push(['CHRONOLOGICAL ACTIVITY LEDGER']);
  rows.push([
    'Date',
    'Type',
    'Title / Note',
    'Category',
    'Where Spent',
    'Paid By / Sender',
    'Split / Receiver',
    'Member Breakdown',
    'Amount',
    'Currency',
  ]);

  type LedgerRow = {
    rawDate: string;
    date: string;
    type: 'Expense' | 'Settlement';
    title: string;
    category: string;
    location: string;
    from: string;
    to: string;
    breakdown: string;
    amount: number;
  };

  const ledger: LedgerRow[] = [];

  for (const exp of s.expenseRows) {
    ledger.push({
      rawDate: exp.rawDate,
      date: exp.date,
      type: 'Expense',
      title: exp.title,
      category: exp.category,
      location: exp.location,
      from: exp.paidByDisplay,
      to: `${exp.splitType} Split`,
      breakdown: '—',
      amount: exp.amount,
    });
  }

  for (const st of s.settlementRows) {
    ledger.push({
      rawDate: st.rawDate,
      date: st.date,
      type: 'Settlement',
      title: st.note,
      category: st.isBatch ? 'Group Settlement' : 'Settlement',
      location: '—',
      from: st.paidByLabel ? `${st.fromLabel} (Paid by ${st.paidByLabel})` : st.fromLabel,
      to: st.toLabel,
      breakdown: st.breakdownText || '—',
      amount: st.amount,
    });
  }

  ledger.sort((a, b) => toTimestamp(b.rawDate) - toTimestamp(a.rawDate));

  for (const item of ledger) {
    rows.push([
      csvCell(item.date),
      csvCell(item.type),
      csvCell(item.title),
      csvCell(item.category),
      csvCell(item.location),
      csvCell(item.from),
      csvCell(item.to),
      csvCell(item.breakdown),
      item.amount.toFixed(2),
      s.currency,
    ]);
  }

  return rows.map((r) => r.join(',')).join('\r\n');
}

/**
 * Generates an Excel-compatible (.xls) HTML workbook opening directly in Microsoft Excel,
 * LibreOffice Calc, and Google Sheets with clean column structure and styling.
 */
export function generateGroupExcelHtml(data: StatementData): string {
  const s = buildNormalizedStatement(data);

  const categoryRowsHtml = s.categoryBreakdown
    .map(
      (c) => `<tr>
        <td>${escapeHtml(c.category)}</td>
        <td style="text-align:center;">${c.count}</td>
        <td style="text-align:right;font-weight:bold;">${escapeHtml(formatStatementMoney(c.total, s.currency))}</td>
        <td style="text-align:right;">${c.percent.toFixed(1)}%</td>
      </tr>`,
    )
    .join('');

  const locationRowsHtml = s.locationBreakdown
    .map(
      (loc) => `<tr>
        <td>${escapeHtml(loc.location)}</td>
        <td style="text-align:center;">${loc.count}</td>
        <td style="text-align:right;font-weight:bold;">${escapeHtml(formatStatementMoney(loc.total, s.currency))}</td>
      </tr>`,
    )
    .join('');

  const balanceRowsHtml = s.balanceRows
    .map((b) => {
      const color = b.netBalance > 0.005 ? '#047857' : b.netBalance < -0.005 ? '#BE123C' : '#475569';
      const prefix = b.netBalance > 0.005 ? '+' : '';
      return `<tr>
        <td><strong>${escapeHtml(b.name)}</strong></td>
        <td>${escapeHtml(b.isFamily ? `Group (${b.memberCount})` : 'Individual')}</td>
        <td>${escapeHtml(b.breakdownText || '—')}</td>
        <td style="text-align:right;">${escapeHtml(formatStatementMoney(b.totalPaid, s.currency))}</td>
        <td style="text-align:right;">${escapeHtml(formatStatementMoney(b.totalOwed, s.currency))}</td>
        <td style="text-align:right;font-weight:bold;color:${color};">${escapeHtml(prefix + formatStatementMoney(b.netBalance, s.currency))}</td>
        <td>${escapeHtml(b.statusLabel)}</td>
      </tr>`;
    })
    .join('');

  const debtRowsHtml =
    s.debtRows.length === 0
      ? `<tr><td colspan="4" style="color:#047857;font-weight:bold;">All settled up — no pending payments.</td></tr>`
      : s.debtRows
          .map(
            (d) => `<tr>
              <td><strong>${escapeHtml(d.fromName)}</strong></td>
              <td><strong>${escapeHtml(d.toName)}</strong></td>
              <td>${escapeHtml(d.breakdownText || '—')}</td>
              <td style="text-align:right;font-weight:bold;color:#0F172A;">${escapeHtml(formatStatementMoney(d.amount, s.currency))}</td>
            </tr>`,
          )
          .join('');

  const expenseRowsHtml =
    s.expenseRows.length === 0
      ? `<tr><td colspan="7">No recorded expenses yet.</td></tr>`
      : s.expenseRows
          .map(
            (e) => `<tr>
              <td>${escapeHtml(e.date)}</td>
              <td>${escapeHtml(e.title)}</td>
              <td>${escapeHtml(e.category)}</td>
              <td>${escapeHtml(e.location)}</td>
              <td>${escapeHtml(e.paidByDisplay)}</td>
              <td>${escapeHtml(e.splitType)}</td>
              <td style="text-align:right;font-weight:bold;">${escapeHtml(formatStatementMoney(e.amount, s.currency))}</td>
            </tr>`,
          )
          .join('');

  const settlementRowsHtml =
    s.settlementRows.length === 0
      ? `<tr><td colspan="6">No settlements recorded yet.</td></tr>`
      : s.settlementRows
          .map(
            (st) => `<tr>
              <td>${escapeHtml(st.date)}</td>
              <td>${escapeHtml(st.note)}</td>
              <td>${escapeHtml(st.paidByLabel ? `${st.fromLabel} (Paid by ${st.paidByLabel})` : st.fromLabel)}</td>
              <td>${escapeHtml(st.toLabel)}</td>
              <td>${escapeHtml(st.breakdownText || '—')}</td>
              <td style="text-align:right;font-weight:bold;color:#047857;">${escapeHtml(formatStatementMoney(st.amount, s.currency))}</td>
            </tr>`,
          )
          .join('');

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<style>
  body { font-family: Calibri, Arial, sans-serif; color: #0F172A; }
  table { border-collapse: collapse; margin-bottom: 18px; width: 100%; }
  th { background-color: #0F172A; color: #FFFFFF; font-weight: bold; text-align: left; padding: 8px; border: 1px solid #CBD5E1; }
  td { padding: 7px 8px; border: 1px solid #CBD5E1; vertical-align: top; }
  .sec-title { background-color: #E0F2FE; color: #0369A1; font-weight: bold; font-size: 13px; padding: 8px; border: 1px solid #BAE6FD; }
  .banner { background-color: #0B101E; color: #FFFFFF; font-size: 16px; font-weight: bold; padding: 10px; }
</style>
</head>
<body>
  <table>
    <tr><td colspan="4" class="banner">FairShare Expense & Settlement Report — ${escapeHtml(s.groupName)}</td></tr>
    <tr><td><strong>Group Type</strong></td><td>${escapeHtml(s.groupType)}</td><td><strong>Currency</strong></td><td>${escapeHtml(s.currency)}</td></tr>
    <tr><td><strong>Grouping Filter</strong></td><td>${escapeHtml(s.groupingLabel)}</td><td><strong>Debt Calculation</strong></td><td>${escapeHtml(s.debtModeLabel)}</td></tr>
    <tr><td><strong>Total Group Spend</strong></td><td><strong>${escapeHtml(formatStatementMoney(s.totalExpense, s.currency))}</strong></td><td><strong>Total Settled</strong></td><td><strong>${escapeHtml(formatStatementMoney(s.totalSettled, s.currency))}</strong></td></tr>
    <tr><td><strong>Exported On</strong></td><td>${escapeHtml(s.exportedDate)}</td><td><strong>Items</strong></td><td>${s.expenseRows.length} expenses • ${s.settlementRows.length} settlements</td></tr>
  </table>

  ${
    s.categoryBreakdown.length > 0
      ? `<table>
          <tr><td colspan="4" class="sec-title">Where Money Was Spent — By Category</td></tr>
          <tr><th>Category</th><th>Expenses</th><th>Total Spent</th><th>Share %</th></tr>
          ${categoryRowsHtml}
        </table>`
      : ''
  }

  ${
    s.locationBreakdown.length > 0
      ? `<table>
          <tr><td colspan="3" class="sec-title">Where Money Was Spent — Tagged Locations</td></tr>
          <tr><th>Where Spent (Location)</th><th>Expenses</th><th>Total Spent</th></tr>
          ${locationRowsHtml}
        </table>`
      : ''
  }

  ${
    s.balanceRows.length > 0
      ? `<table>
          <tr><td colspan="7" class="sec-title">${escapeHtml(s.useFamilyView ? 'Group & Member Balances' : 'Member Balances')}</td></tr>
          <tr><th>Name</th><th>Type</th><th>Member Breakdown</th><th>Total Paid</th><th>Fair Share</th><th>Net Balance</th><th>Status</th></tr>
          ${balanceRowsHtml}
        </table>`
      : ''
  }

  <table>
    <tr><td colspan="4" class="sec-title">${escapeHtml(`Who Should Pay Whom (${s.groupingLabel} • ${s.simplifyDebts ? 'Simplified' : 'Direct'})`)}</td></tr>
    <tr><th>From (Payer)</th><th>To (Receiver)</th><th>Member Breakdown</th><th>Amount Due</th></tr>
    ${debtRowsHtml}
  </table>

  <table>
    <tr><td colspan="7" class="sec-title">Itemized Expenses (${s.expenseRows.length})</td></tr>
    <tr><th>Date</th><th>Title</th><th>Category</th><th>Where Spent</th><th>Paid By</th><th>Split Type</th><th>Amount</th></tr>
    ${expenseRowsHtml}
  </table>

  <table>
    <tr><td colspan="6" class="sec-title">Recorded Settlements (${s.settlementRows.length})</td></tr>
    <tr><th>Date</th><th>Note</th><th>From / Settled By</th><th>To</th><th>Group / Leg Breakdown</th><th>Amount</th></tr>
    ${settlementRowsHtml}
  </table>
</body>
</html>`;
}

/**
 * Generates an executive printable HTML report that renders richly on Web
 * and converts cleanly via browser Print / Save as PDF.
 */
export function generateGroupPrintableHtml(data: StatementData): string {
  const s = buildNormalizedStatement(data);

  const categoryBarsHtml =
    s.categoryBreakdown.length === 0
      ? '<p style="color:#64748B;font-size:13px;">No expenses recorded yet.</p>'
      : s.categoryBreakdown
          .map(
            (c) => `<div class="cat-row">
              <div class="cat-top">
                <span><strong>${escapeHtml(c.category)}</strong> (${c.count})</span>
                <span><strong>${escapeHtml(formatStatementMoney(c.total, s.currency))}</strong> (${c.percent.toFixed(1)}%)</span>
              </div>
              <div class="cat-track"><div class="cat-fill" style="width:${Math.min(100, Math.max(4, c.percent))}%"></div></div>
            </div>`,
          )
          .join('');

  const locationTableHtml =
    s.locationBreakdown.length === 0
      ? ''
      : `<h2>Where It Was Spent (Locations)</h2>
         <table>
           <thead><tr><th>Location</th><th>Expenses</th><th class="text-right">Amount</th></tr></thead>
           <tbody>
             ${s.locationBreakdown
               .map(
                 (loc) => `<tr>
                   <td><strong>${escapeHtml(loc.location)}</strong></td>
                   <td>${loc.count}</td>
                   <td class="text-right"><strong>${escapeHtml(formatStatementMoney(loc.total, s.currency))}</strong></td>
                 </tr>`,
               )
               .join('')}
           </tbody>
         </table>`;

  const balancesHtml =
    s.balanceRows.length === 0
      ? ''
      : `<h2>${escapeHtml(s.useFamilyView ? 'Group & Member Balances' : 'Member Balances')}</h2>
         <table>
           <thead>
             <tr>
               <th>${escapeHtml(s.useFamilyView ? 'Group / Member' : 'Member')}</th>
               <th>Paid</th>
               <th>Fair Share</th>
               <th class="text-right">Net Balance</th>
             </tr>
           </thead>
           <tbody>
             ${s.balanceRows
               .map((b) => {
                 const cls = b.netBalance > 0.005 ? 'amt-pos' : b.netBalance < -0.005 ? 'amt-neg' : 'amt-zero';
                 const prefix = b.netBalance > 0.005 ? '+' : '';
                 const nested =
                   b.members.length > 0
                     ? `<div class="sub-breakdown">${escapeHtml(b.breakdownText)}</div>`
                     : '';
                 return `<tr>
                   <td>
                     <strong>${escapeHtml(b.name)}</strong>
                     ${b.isFamily ? `<span class="tag-fam">Group (${b.memberCount})</span>` : ''}
                     ${nested}
                   </td>
                   <td>${escapeHtml(formatStatementMoney(b.totalPaid, s.currency))}</td>
                   <td>${escapeHtml(formatStatementMoney(b.totalOwed, s.currency))}</td>
                   <td class="text-right ${cls}"><strong>${escapeHtml(prefix + formatStatementMoney(b.netBalance, s.currency))}</strong><div class="sub-status">${escapeHtml(b.statusLabel)}</div></td>
                 </tr>`;
               })
               .join('')}
           </tbody>
         </table>`;

  const debtsHtml = `<h2>Who Should Pay Whom <span class="mode-chip">${escapeHtml(s.groupingLabel)} • ${escapeHtml(s.simplifyDebts ? 'Simplified' : 'Direct')}</span></h2>
    ${
      s.debtRows.length === 0
        ? '<div class="settled-box">All settled up — no pending payments.</div>'
        : `<table>
            <thead>
              <tr><th>From (Payer)</th><th>To (Receiver)</th><th>Breakdown</th><th class="text-right">Amount</th></tr>
            </thead>
            <tbody>
              ${s.debtRows
                .map(
                  (d) => `<tr>
                    <td><strong>${escapeHtml(d.fromName)}</strong></td>
                    <td><strong>${escapeHtml(d.toName)}</strong></td>
                    <td>${d.breakdownText ? `<span class="sub-breakdown">${escapeHtml(d.breakdownText)}</span>` : '—'}</td>
                    <td class="text-right"><strong>${escapeHtml(formatStatementMoney(d.amount, s.currency))}</strong></td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>`
    }`;

  const expensesHtml = `<h2>Itemized Expenses (${s.expenseRows.length})</h2>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Title</th>
          <th>Category</th>
          <th>Where Spent</th>
          <th>Paid By</th>
          <th>Split</th>
          <th class="text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${
          s.expenseRows.length === 0
            ? '<tr><td colspan="7" style="color:#64748B;">No expenses recorded yet.</td></tr>'
            : s.expenseRows
                .map(
                  (e) => `<tr>
                    <td>${escapeHtml(e.date)}</td>
                    <td><strong>${escapeHtml(e.title)}</strong></td>
                    <td>${escapeHtml(e.category)}</td>
                    <td>${escapeHtml(e.location)}</td>
                    <td>${escapeHtml(e.paidByDisplay)}</td>
                    <td>${escapeHtml(e.splitType)}</td>
                    <td class="text-right"><strong>${escapeHtml(formatStatementMoney(e.amount, s.currency))}</strong></td>
                  </tr>`,
                )
                .join('')
        }
      </tbody>
    </table>`;

  const settlementsHtml =
    s.settlementRows.length === 0
      ? ''
      : `<h2>Recorded Settlements (${s.settlementRows.length})</h2>
         <table>
           <thead>
             <tr>
               <th>Date</th>
               <th>Settlement</th>
               <th>Breakdown</th>
               <th>Note</th>
               <th class="text-right">Amount</th>
             </tr>
           </thead>
           <tbody>
             ${s.settlementRows
               .map(
                 (st) => `<tr>
                   <td>${escapeHtml(st.date)}</td>
                   <td><strong>${escapeHtml(st.paidByLabel ? `${st.paidByLabel} settled ${st.fromLabel} → ${st.toLabel}` : `${st.fromLabel} → ${st.toLabel}`)}</strong></td>
                   <td>${st.breakdownText ? escapeHtml(st.breakdownText) : '—'}</td>
                   <td>${escapeHtml(st.note)}</td>
                   <td class="text-right amt-pos"><strong>${escapeHtml(formatStatementMoney(st.amount, s.currency))}</strong></td>
                 </tr>`,
               )
               .join('')}
           </tbody>
         </table>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>FairShare Statement - ${escapeHtml(s.groupName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    body { background-color: #06090F; color: #E2E8F0; padding: 36px 24px; max-width: 980px; margin: 0 auto; }
    .header { border-bottom: 1px solid rgba(0, 229, 255, 0.25); padding-bottom: 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .subtitle { color: #00E5FF; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; }
    h1 { font-size: 26px; font-weight: 900; color: #FFFFFF; margin-top: 4px; }
    .pill-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .pill { background: #1E293B; color: #CBD5E1; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.1); }
    .meta-box { text-align: right; font-size: 12px; color: #94A3B8; line-height: 1.6; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)); gap: 12px; margin-bottom: 26px; }
    .kpi-card { background: #0E1524; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; padding: 14px; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #94A3B8; font-weight: 700; letter-spacing: 0.8px; }
    .kpi-value { font-size: 20px; font-weight: 900; color: #FFFFFF; margin-top: 4px; }
    .kpi-accent { color: #00E5FF; }
    .kpi-success { color: #10B981; }
    h2 { font-size: 16px; color: #FFFFFF; margin: 24px 0 10px 0; font-weight: 800; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .mode-chip { background: rgba(168, 85, 247, 0.16); color: #D8B4FE; font-size: 11px; padding: 2px 8px; border-radius: 6px; font-weight: 700; }
    .cat-box { background: #0E1524; border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 14px; margin-bottom: 18px; }
    .cat-row { margin-bottom: 10px; }
    .cat-row:last-child { margin-bottom: 0; }
    .cat-top { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 4px; color: #E2E8F0; }
    .cat-track { height: 7px; background: #1E293B; border-radius: 999px; overflow: hidden; }
    .cat-fill { height: 100%; background: #00E5FF; border-radius: 999px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; background: #0E1524; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08); }
    th { background: rgba(255,255,255,0.04); color: #94A3B8; text-align: left; padding: 10px 12px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.7px; font-weight: 700; border-bottom: 1px solid rgba(255,255,255,0.08); }
    td { padding: 10px 12px; font-size: 12px; border-bottom: 1px solid rgba(255,255,255,0.05); color: #CBD5E1; vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    .text-right { text-align: right; }
    .amt-pos { color: #10B981; }
    .amt-neg { color: #FB7185; }
    .amt-zero { color: #94A3B8; }
    .tag-fam { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 4px; background: rgba(168,85,247,0.2); color: #D8B4FE; font-size: 10px; font-weight: 700; }
    .sub-breakdown { color: #94A3B8; font-size: 11px; margin-top: 3px; line-height: 1.4; }
    .sub-status { color: #64748B; font-size: 10px; }
    .settled-box { background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.25); color: #34D399; padding: 12px 14px; border-radius: 10px; font-size: 13px; font-weight: 700; }
    .actions-bar { margin-top: 28px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.08); display: flex; justify-content: space-between; align-items: center; }
    .print-btn { background: #00E5FF; color: #06090F; border: none; padding: 11px 22px; border-radius: 10px; font-weight: 800; font-size: 13px; cursor: pointer; }
    @media (max-width: 640px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } .header { flex-direction: column; } .meta-box { text-align: left; } }
    @media print {
      body { background: #FFFFFF; color: #0F172A; padding: 0; }
      .header { border-bottom-color: #CBD5E1; }
      h1, h2 { color: #0F172A; }
      .subtitle { color: #0369A1; }
      .pill { background: #F1F5F9; color: #334155; border-color: #CBD5E1; }
      .kpi-card, .cat-box, table { background: #FFFFFF; border-color: #CBD5E1; }
      .kpi-value { color: #0F172A; }
      th { background: #F1F5F9; color: #475569; border-bottom-color: #CBD5E1; }
      td { border-bottom-color: #E2E8F0; color: #1E293B; }
      .cat-track { background: #E2E8F0; }
      .cat-fill { background: #0284C7; }
      .mode-chip, .tag-fam { background: #F3E8FF; color: #6B21A8; }
      .actions-bar { display: none; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="subtitle">FairShare Statement &bull; ${escapeHtml(s.groupType)}</div>
      <h1>${escapeHtml(s.groupName)}</h1>
      <div class="pill-row">
        <span class="pill">${escapeHtml(s.groupingLabel)}</span>
        <span class="pill">${escapeHtml(s.debtModeLabel)}</span>
      </div>
    </div>
    <div class="meta-box">
      <div>Generated: <strong>${escapeHtml(s.exportedDate)}</strong></div>
      <div>Currency: <strong>${escapeHtml(s.currency)}</strong></div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Total Spend</div>
      <div class="kpi-value kpi-accent">${escapeHtml(formatStatementMoney(s.totalExpense, s.currency))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Expenses</div>
      <div class="kpi-value">${s.expenseRows.length}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Settled</div>
      <div class="kpi-value kpi-success">${escapeHtml(formatStatementMoney(s.totalSettled, s.currency))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Pending Payments</div>
      <div class="kpi-value">${s.debtRows.length}</div>
    </div>
  </div>

  <h2>Where Money Was Spent (Categories)</h2>
  <div class="cat-box">${categoryBarsHtml}</div>

  ${locationTableHtml}
  ${balancesHtml}
  ${debtsHtml}
  ${expensesHtml}
  ${settlementsHtml}

  <div class="actions-bar">
    <div style="font-size: 12px; color: #64748B;">Generated by FairShare &bull; Split expenses. Share memories.</div>
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
</body>
</html>`;
}

/**
 * Generates a clean readable plain-text summary for Native Share Sheet (WhatsApp / Notes / Email).
 */
export function generateGroupTextReport(data: StatementData): string {
  const s = buildNormalizedStatement(data);
  const lines: string[] = [
    `FAIRSHARE STATEMENT: ${s.groupName}`,
    `Date: ${s.exportedDate} | Currency: ${s.currency}`,
    `View: ${s.groupingLabel} | ${s.simplifyDebts ? 'Simplified Debts' : 'Direct Relationships'}`,
    `Total Spent: ${formatStatementMoney(s.totalExpense, s.currency)} (${s.expenseRows.length} expenses)`,
    `Total Settled: ${formatStatementMoney(s.totalSettled, s.currency)} (${s.settlementRows.length} settlements)`,
    '',
  ];

  if (s.categoryBreakdown.length > 0) {
    lines.push('WHERE SPENT (CATEGORIES):');
    for (const c of s.categoryBreakdown) {
      lines.push(`• ${c.category}: ${formatStatementMoney(c.total, s.currency)} (${c.percent.toFixed(1)}%)`);
    }
    lines.push('');
  }

  if (s.locationBreakdown.length > 0) {
    lines.push('WHERE SPENT (LOCATIONS):');
    for (const loc of s.locationBreakdown) {
      lines.push(`• ${loc.location}: ${formatStatementMoney(loc.total, s.currency)} (${loc.count})`);
    }
    lines.push('');
  }

  lines.push(`WHO SHOULD PAY WHOM (${s.groupingLabel} • ${s.simplifyDebts ? 'Simplified' : 'Direct'}):`);
  if (s.debtRows.length === 0) {
    lines.push('• All settled up — no pending payments.');
  } else {
    for (const d of s.debtRows) {
      lines.push(`• ${d.fromName} → ${d.toName}: ${formatStatementMoney(d.amount, s.currency)}`);
      if (d.breakdownText) {
        lines.push(`  (${d.breakdownText})`);
      }
    }
  }
  lines.push('');

  if (s.balanceRows.length > 0) {
    lines.push(s.useFamilyView ? 'GROUP & MEMBER BALANCES:' : 'MEMBER BALANCES:');
    for (const b of s.balanceRows) {
      const prefix = b.netBalance > 0.005 ? '+' : '';
      lines.push(
        `• ${b.name}: ${prefix}${formatStatementMoney(b.netBalance, s.currency)} (${b.statusLabel})`,
      );
      if (b.breakdownText) {
        lines.push(`  Members: ${b.breakdownText}`);
      }
    }
    lines.push('');
  }

  if (s.expenseRows.length > 0) {
    lines.push('EXPENSES:');
    for (const e of s.expenseRows) {
      const wherePart = e.location !== '—' ? ` @ ${e.location}` : '';
      lines.push(
        `• [${e.date}] ${e.title}${wherePart} — ${formatStatementMoney(e.amount, s.currency)} (Paid by ${e.paidByDisplay}, ${e.category})`,
      );
    }
    lines.push('');
  }

  if (s.settlementRows.length > 0) {
    lines.push('SETTLEMENTS:');
    for (const st of s.settlementRows) {
      const label = st.paidByLabel
        ? `${st.paidByLabel} settled ${st.fromLabel} → ${st.toLabel}`
        : `${st.fromLabel} → ${st.toLabel}`;
      lines.push(`• [${st.date}] ${label}: ${formatStatementMoney(st.amount, s.currency)}`);
      if (st.breakdownText) {
        lines.push(`  (${st.breakdownText})`);
      }
    }
  }

  return lines.join('\n').trim();
}

export type StatementXlsxStyleId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface StatementXlsxCell {
  value: string | number | null | undefined;
  style?: StatementXlsxStyleId;
  formula?: string;
}

export interface StatementXlsxSheet {
  name: string;
  rows: Array<Array<string | number | StatementXlsxCell>>;
  merges?: Array<{ sCol: number; sRow: number; eCol: number; eRow: number }>;
}

function roundMoneyNum(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/**
 * Builds structured multi-tab worksheet data (Summary & Balances, Expenses, Settlements)
 * for generating an ECMA-376 OOXML .xlsx workbook with real Excel numeric cells and SUM formulas.
 */
export function buildStatementXlsxSheets(data: StatementData): StatementXlsxSheet[] {
  const s = buildNormalizedStatement(data);

  const summaryRows: Array<Array<string | number | StatementXlsxCell>> = [];
  const summaryMerges: Array<{ sCol: number; sRow: number; eCol: number; eRow: number }> = [];

  const pushBanner = (title: string, colSpan: number) => {
    const r = summaryRows.length;
    const row: Array<StatementXlsxCell> = [{ value: title, style: 1 }];
    for (let i = 1; i < colSpan; i += 1) row.push({ value: '', style: 1 });
    summaryRows.push(row);
    summaryMerges.push({ sCol: 0, sRow: r, eCol: colSpan - 1, eRow: r });
  };

  const pushSection = (title: string, colSpan: number) => {
    const r = summaryRows.length;
    const row: Array<StatementXlsxCell> = [{ value: title, style: 2 }];
    for (let i = 1; i < colSpan; i += 1) row.push({ value: '', style: 2 });
    summaryRows.push(row);
    summaryMerges.push({ sCol: 0, sRow: r, eCol: colSpan - 1, eRow: r });
  };

  const headerRow = (cols: string[]) =>
    cols.map((label): StatementXlsxCell => ({ value: label, style: 3 }));

  pushBanner(`FairShare Expense & Settlement Report — ${s.groupName}`, 7);
  summaryRows.push([
    { value: 'Group Type', style: 8 },
    { value: s.groupType, style: 4 },
    { value: 'Currency', style: 8 },
    { value: s.currency, style: 4 },
    { value: 'Exported Date', style: 8 },
    { value: s.exportedDate, style: 4 },
    { value: `${s.expenseRows.length} Expenses / ${s.settlementRows.length} Settlements`, style: 4 },
  ]);
  summaryRows.push([
    { value: 'Grouping Filter', style: 8 },
    { value: s.groupingLabel, style: 4 },
    { value: 'Debt Calculation', style: 8 },
    { value: s.debtModeLabel, style: 4 },
    { value: 'Total Group Spend', style: 8 },
    { value: roundMoneyNum(s.totalExpense), style: 5 },
    { value: `Settled: ${formatStatementMoney(s.totalSettled, s.currency)}`, style: 4 },
  ]);
  summaryRows.push([]);

  if (s.categoryBreakdown.length > 0) {
    pushSection('Where Money Was Spent — By Category', 4);
    summaryRows.push(headerRow(['Category', 'Expenses Count', `Total Spent (${s.currency})`, 'Share (%)']));
    for (const c of s.categoryBreakdown) {
      summaryRows.push([
        { value: c.category, style: 4 },
        { value: c.count, style: 9 },
        { value: roundMoneyNum(c.total), style: 5 },
        { value: roundMoneyNum(c.percent), style: 5 },
      ]);
    }
    summaryRows.push([]);
  }

  if (s.locationBreakdown.length > 0) {
    pushSection('Where Money Was Spent — Tagged Locations', 3);
    summaryRows.push(headerRow(['Location (Where Spent)', 'Expenses Count', `Total Spent (${s.currency})`]));
    for (const loc of s.locationBreakdown) {
      summaryRows.push([
        { value: loc.location, style: 4 },
        { value: loc.count, style: 9 },
        { value: roundMoneyNum(loc.total), style: 5 },
      ]);
    }
    summaryRows.push([]);
  }

  if (s.balanceRows.length > 0) {
    pushSection(s.useFamilyView ? 'Group & Member Balances' : 'Member Balances', 7);
    summaryRows.push(
      headerRow([
        'Name',
        'Type',
        'Member Breakdown',
        `Total Paid (${s.currency})`,
        `Fair Share (${s.currency})`,
        `Net Balance (${s.currency})`,
        'Status',
      ]),
    );
    for (const b of s.balanceRows) {
      const netStyle: StatementXlsxStyleId =
        b.netBalance > 0.005 ? 6 : b.netBalance < -0.005 ? 7 : 5;
      summaryRows.push([
        { value: b.name, style: 8 },
        { value: b.isFamily ? `Group (${b.memberCount})` : 'Individual', style: 4 },
        { value: b.breakdownText || '—', style: 4 },
        { value: roundMoneyNum(b.totalPaid), style: 5 },
        { value: roundMoneyNum(b.totalOwed), style: 5 },
        { value: roundMoneyNum(b.netBalance), style: netStyle },
        { value: b.statusLabel, style: 4 },
      ]);
    }
    summaryRows.push([]);
  }

  pushSection(`Who Should Pay Whom (${s.groupingLabel} • ${s.simplifyDebts ? 'Simplified' : 'Direct'})`, 4);
  summaryRows.push(headerRow(['From (Payer)', 'To (Receiver)', 'Member Breakdown', `Amount Due (${s.currency})`]));
  if (s.debtRows.length === 0) {
    summaryRows.push([
      { value: 'All settled up — no pending payments.', style: 4 },
      { value: '—', style: 4 },
      { value: '—', style: 4 },
      { value: 0, style: 6 },
    ]);
  } else {
    for (const d of s.debtRows) {
      summaryRows.push([
        { value: d.fromName, style: 8 },
        { value: d.toName, style: 8 },
        { value: d.breakdownText || '—', style: 4 },
        { value: roundMoneyNum(d.amount), style: 5 },
      ]);
    }
  }

  // Tab 2: Itemized Expenses
  const expenseSheetRows: Array<Array<string | number | StatementXlsxCell>> = [
    [
      { value: `Itemized Expenses — ${s.groupName}`, style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
    ],
    headerRow(['Date', 'Title', 'Category', 'Where Spent', 'Paid By', 'Split Type', `Amount (${s.currency})`, 'Currency']),
  ];
  if (s.expenseRows.length === 0) {
    expenseSheetRows.push([{ value: 'No expenses recorded yet.', style: 4 }]);
  } else {
    for (const e of s.expenseRows) {
      expenseSheetRows.push([
        { value: e.date, style: 4 },
        { value: e.title, style: 4 },
        { value: e.category, style: 4 },
        { value: e.location, style: 4 },
        { value: e.paidByDisplay, style: 4 },
        { value: e.splitType, style: 4 },
        { value: roundMoneyNum(e.amount), style: 5 },
        { value: s.currency, style: 4 },
      ]);
    }
    const lastExpRow = 2 + s.expenseRows.length;
    expenseSheetRows.push([
      { value: 'TOTAL', style: 8 },
      { value: `${s.expenseRows.length} expenses`, style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: roundMoneyNum(s.totalExpense), formula: `SUM(G3:G${lastExpRow})`, style: 6 },
      { value: s.currency, style: 8 },
    ]);
  }

  // Tab 3: Settlement History
  const settlementSheetRows: Array<Array<string | number | StatementXlsxCell>> = [
    [
      { value: `Recorded Settlements — ${s.groupName}`, style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
      { value: '', style: 1 },
    ],
    headerRow(['Date', 'From', 'Settled By / Payer', 'To', 'Group / Leg Breakdown', 'Note', `Amount (${s.currency})`]),
  ];
  if (s.settlementRows.length === 0) {
    settlementSheetRows.push([{ value: 'No settlements recorded yet.', style: 4 }]);
  } else {
    for (const st of s.settlementRows) {
      settlementSheetRows.push([
        { value: st.date, style: 4 },
        { value: st.fromLabel, style: 4 },
        { value: st.paidByLabel || st.fromLabel, style: 4 },
        { value: st.toLabel, style: 4 },
        { value: st.breakdownText || '—', style: 4 },
        { value: st.note, style: 4 },
        { value: roundMoneyNum(st.amount), style: 6 },
      ]);
    }
    const lastSettleRow = 2 + s.settlementRows.length;
    settlementSheetRows.push([
      { value: 'TOTAL SETTLED', style: 8 },
      { value: `${s.settlementRows.length} settlements`, style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: '', style: 8 },
      { value: roundMoneyNum(s.totalSettled), formula: `SUM(G3:G${lastSettleRow})`, style: 6 },
    ]);
  }

  return [
    { name: 'Summary & Balances', rows: summaryRows, merges: summaryMerges },
    {
      name: 'Expenses',
      rows: expenseSheetRows,
      merges: [{ sCol: 0, sRow: 0, eCol: 7, eRow: 0 }],
    },
    {
      name: 'Settlements',
      rows: settlementSheetRows,
      merges: [{ sCol: 0, sRow: 0, eCol: 6, eRow: 0 }],
    },
  ];
}
