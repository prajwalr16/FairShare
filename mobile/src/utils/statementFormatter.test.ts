import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNormalizedStatement,
  generateGroupCsv,
  generateGroupExcelHtml,
  generateGroupPrintableHtml,
  generateGroupTextReport,
  type StatementData,
} from './statementFormatter.ts';

function buildFixture(options?: { groupByFamily?: boolean; simplifyDebts?: boolean }): StatementData {
  return {
    group: {
      name: 'Goa Family Trip 2026',
      type: 'Trip',
      currency: 'INR',
    },
    members: [
      { user_id: 'u-a', full_name: 'Alice', email: 'alice@test.com' },
      { user_id: 'u-b', full_name: 'Bob', email: 'bob@test.com' },
      { user_id: 'u-r', full_name: 'Ramesh', email: 'ramesh@test.com' },
      { user_id: 'u-s', full_name: 'Suresh', email: 'suresh@test.com' },
    ],
    expenses: [
      {
        id: 'e1',
        title: 'Dinner at Britto’s',
        amount: 2500.5,
        category: 'Food',
        split_type: 'Equal',
        paid_by: 'u-a', // Resolved via members map (no paid_by_name provided)
        location_name: 'Baga Beach, Goa',
        created_at: '2026-11-20T20:00:00Z',
      },
      {
        id: 'e2',
        title: 'Scooter Rental',
        amount: 800.0,
        category: 'Transport',
        split_type: 'Exact',
        paid_by: 'u-r',
        location_name: 'Calangute Circle',
        created_at: '2026-11-21T10:00:00Z',
      },
    ],
    settlements: [
      {
        id: 'st-1',
        group_id: 'g1',
        from_user_id: 'u-a',
        to_user_id: 'u-r',
        from_name: 'Alice',
        to_name: 'Ramesh',
        amount: 50,
        note: 'Family Trip Advance',
        settlement_batch_id: 'batch-1',
        paid_by_user_id: 'u-a',
        paid_by_name: 'Alice',
        family_from_name: 'Patel Family',
        family_to_name: 'Ramesh',
        created_at: '2026-11-21T15:00:00Z',
      },
      {
        id: 'st-2',
        group_id: 'g1',
        from_user_id: 'u-b',
        to_user_id: 'u-r',
        from_name: 'Bob',
        to_name: 'Ramesh',
        amount: 40,
        note: 'Family Trip Advance',
        settlement_batch_id: 'batch-1',
        paid_by_user_id: 'u-a',
        paid_by_name: 'Alice',
        family_from_name: 'Patel Family',
        family_to_name: 'Ramesh',
        created_at: '2026-11-21T15:00:00Z',
      },
    ],
    balances: [
      { user_id: 'u-a', full_name: 'Alice', total_paid: 2500.5, total_owed: 2550.5, net_balance: -50 },
      { user_id: 'u-b', full_name: 'Bob', total_paid: 0, total_owed: 40, net_balance: -40 },
      { user_id: 'u-r', full_name: 'Ramesh', total_paid: 800, total_owed: 710, net_balance: 90 },
    ],
    simplifiedDebts: [
      { from_user_id: 'u-a', to_user_id: 'u-r', from_name: 'Alice', to_name: 'Ramesh', amount: 50 },
      { from_user_id: 'u-b', to_user_id: 'u-r', from_name: 'Bob', to_name: 'Ramesh', amount: 40 },
    ],
    directDebts: [
      { from_user_id: 'u-b', to_user_id: 'u-s', from_name: 'Bob', to_name: 'Suresh', amount: 120 },
      { from_user_id: 'u-s', to_user_id: 'u-r', from_name: 'Suresh', to_name: 'Ramesh', amount: 210 },
    ],
    familyBalances: [
      {
        entity_id: 'family:f1',
        is_family: true,
        family_id: 'f1',
        head_user_id: 'u-a',
        name: 'Patel Family',
        total_paid: 2500.5,
        total_owed: 2590.5,
        net_balance: -90,
        members: [
          { user_id: 'u-a', name: 'Alice', total_paid: 2500.5, total_owed: 2550.5, net_balance: -50 },
          { user_id: 'u-b', name: 'Bob', total_paid: 0, total_owed: 40, net_balance: -40 },
        ],
      },
      {
        entity_id: 'user:u-r',
        is_family: false,
        family_id: null,
        head_user_id: 'u-r',
        name: 'Ramesh',
        total_paid: 800,
        total_owed: 710,
        net_balance: 90,
        members: [{ user_id: 'u-r', name: 'Ramesh', net_balance: 90 }],
      },
    ],
    familySimplifiedDebts: [
      {
        from_entity_id: 'family:f1',
        to_entity_id: 'user:u-r',
        from_is_family: true,
        to_is_family: false,
        from_name: 'Patel Family',
        to_name: 'Ramesh',
        amount: 90,
        from_members: [
          { user_id: 'u-a', name: 'Alice', net_balance: -50, contribution_amount: 50 },
          { user_id: 'u-b', name: 'Bob', net_balance: -40, contribution_amount: 40 },
        ],
      },
    ],
    familyDirectDebts: [
      {
        from_entity_id: 'family:f1',
        to_entity_id: 'user:u-s',
        from_is_family: true,
        to_is_family: false,
        from_name: 'Patel Family',
        to_name: 'Suresh',
        amount: 140,
        from_members: [
          { user_id: 'u-a', name: 'Alice', net_balance: -50, contribution_amount: 80 },
          { user_id: 'u-b', name: 'Bob', net_balance: -40, contribution_amount: 60 },
        ],
      },
    ],
    options,
  };
}

describe('statementFormatter Utility Unit Tests', () => {
  it('generates standard RFC 4180 CSV with resolved payer names, locations, categories, and balances', () => {
    const csv = generateGroupCsv(buildFixture({ groupByFamily: false, simplifyDebts: true }));

    assert.ok(csv.includes('FAIRSHARE GROUP STATEMENT'));
    assert.ok(csv.includes('Group Name,Goa Family Trip 2026'));
    assert.ok(csv.includes('Currency,INR'));
    assert.ok(csv.includes('Total Group Expenses,3300.50'));
    assert.ok(csv.includes('WHERE MONEY WAS SPENT (BY CATEGORY)'));
    assert.ok(csv.includes('"Food",1,2500.50,75.8%'));
    assert.ok(csv.includes('WHERE MONEY WAS SPENT (LOCATIONS)'));
    assert.ok(csv.includes('"Baga Beach, Goa"'));
    assert.ok(csv.includes('"Calangute Circle"'));
    assert.ok(csv.includes('MEMBER BALANCES'));
    assert.ok(csv.includes('WHO SHOULD PAY WHOM'));
    assert.ok(csv.includes('"Alice","Ramesh"'));
    assert.ok(csv.includes('CHRONOLOGICAL ACTIVITY LEDGER'));
    assert.ok(csv.includes('"Dinner at Britto’s"'));
    assert.ok(csv.includes('"Alice"')); // Resolved from paid_by UUID
    assert.ok(csv.includes('"Scooter Rental"'));
    assert.ok(csv.includes('"Family Trip Advance"'));
  });

  it('escapes quotes, commas, and HTML script payloads safely across CSV, Excel, and PDF HTML', () => {
    const data: StatementData = {
      group: { name: 'Flat "402" <script>alert(1)</script>, BLR', currency: 'INR' },
      members: [{ user_id: 'u1', full_name: 'John "Chef" <Doe>' }],
      expenses: [
        {
          id: 'e1',
          title: 'Groceries, "Special" <b>Snacks</b>',
          amount: 500,
          category: 'Food',
          paid_by: 'u1',
          location_name: 'MG Road & "Brigade"',
          created_at: '2026-11-20T12:00:00Z',
        },
      ],
      settlements: [],
    };

    const csv = generateGroupCsv(data);
    assert.ok(csv.includes('""Special""'));
    assert.ok(csv.includes('""Chef""'));
    assert.ok(csv.includes('"MG Road & ""Brigade"""'));

    const excel = generateGroupExcelHtml(data);
    assert.ok(!excel.includes('<script>'));
    assert.ok(excel.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(excel.includes('MG Road &amp; &quot;Brigade&quot;'));

    const pdf = generateGroupPrintableHtml(data);
    assert.ok(!pdf.includes('<script>'));
    assert.ok(pdf.includes('&lt;b&gt;Snacks&lt;/b&gt;'));
  });

  it('respects all 4 combinations of Group by Family and Simplify Debts toggles consistently', () => {
    // 1. Family + Simplified
    const famSimp = buildNormalizedStatement(buildFixture({ groupByFamily: true, simplifyDebts: true }));
    assert.equal(famSimp.useFamilyView, true);
    assert.equal(famSimp.simplifyDebts, true);
    assert.equal(famSimp.debtRows.length, 1);
    assert.equal(famSimp.debtRows[0].fromName, 'Patel Family');
    assert.equal(famSimp.debtRows[0].toName, 'Ramesh');
    assert.equal(famSimp.debtRows[0].amount, 90);
    assert.match(famSimp.debtRows[0].breakdownText, /Alice ₹50\.00 • Bob ₹40\.00/);

    // 2. Family + Direct
    const famDir = buildNormalizedStatement(buildFixture({ groupByFamily: true, simplifyDebts: false }));
    assert.equal(famDir.useFamilyView, true);
    assert.equal(famDir.simplifyDebts, false);
    assert.equal(famDir.debtRows.length, 1);
    assert.equal(famDir.debtRows[0].fromName, 'Patel Family');
    assert.equal(famDir.debtRows[0].toName, 'Suresh');
    assert.equal(famDir.debtRows[0].amount, 140);

    // 3. Individual + Simplified
    const indSimp = buildNormalizedStatement(buildFixture({ groupByFamily: false, simplifyDebts: true }));
    assert.equal(indSimp.useFamilyView, false);
    assert.equal(indSimp.debtRows.length, 2);
    assert.equal(indSimp.debtRows[0].fromName, 'Alice');

    // 4. Individual + Direct
    const indDir = buildNormalizedStatement(buildFixture({ groupByFamily: false, simplifyDebts: false }));
    assert.equal(indDir.useFamilyView, false);
    assert.equal(indDir.debtRows.length, 2);
    assert.equal(indDir.debtRows[0].fromName, 'Bob');
    assert.equal(indDir.debtRows[0].toName, 'Suresh');
    assert.equal(indDir.debtRows[0].amount, 120);

    // Verify Excel & Printable HTML & Text carry Group Breakdown & Direct/Simplified labels
    const excelFamDir = generateGroupExcelHtml(buildFixture({ groupByFamily: true, simplifyDebts: false }));
    assert.ok(excelFamDir.includes('Grouped by Group'));
    assert.ok(excelFamDir.includes('Direct Relationships'));
    assert.ok(excelFamDir.includes('Patel Family'));
    assert.ok(excelFamDir.includes('Suresh'));
    assert.ok(excelFamDir.includes('Alice ₹80.00 • Bob ₹60.00'));

    // Verify optional date-range filter scopes exported expenses cleanly
    const ranged = buildNormalizedStatement({
      ...buildFixture({ groupByFamily: false, simplifyDebts: true }),
      options: { groupByFamily: false, simplifyDebts: true, fromDate: '2026-12-01', toDate: '2026-12-31' },
    });
    assert.equal(ranged.expenseRows.length, 0);
    assert.equal(ranged.totalExpense, 0);

    const textFamSimp = generateGroupTextReport(buildFixture({ groupByFamily: true, simplifyDebts: true }));
    assert.ok(textFamSimp.includes('Patel Family → Ramesh: ₹90.00'));
    assert.ok(textFamSimp.includes('Alice settled Patel Family → Ramesh: ₹90.00'));
    assert.ok(textFamSimp.includes('@ Baga Beach, Goa'));
  });

  it('exports all rows without silent 50/30 truncation on large trips', () => {
    const manyExpenses = Array.from({ length: 65 }, (_, idx) => ({
      id: `e-${idx + 1}`,
      title: `Expense Item #${idx + 1}`,
      amount: 100 + idx,
      category: 'Food',
      paid_by: 'u1',
      location_name: `Spot #${idx + 1}`,
      created_at: '2026-11-20T12:00:00Z',
    }));
    const manySettlements = Array.from({ length: 40 }, (_, idx) => ({
      id: `s-${idx + 1}`,
      from_name: 'Bob',
      to_name: 'Alice',
      amount: 50,
      note: `Settlement #${idx + 1}`,
      created_at: '2026-11-21T12:00:00Z',
    }));

    const data: StatementData = {
      group: { name: 'Mega Group', currency: 'INR' },
      members: [{ user_id: 'u1', full_name: 'Alice' }],
      expenses: manyExpenses,
      settlements: manySettlements,
    };

    const html = generateGroupPrintableHtml(data);
    const excel = generateGroupExcelHtml(data);
    assert.ok(html.includes('Expense Item #65'));
    assert.ok(html.includes('Spot #65'));
    assert.ok(html.includes('Settlement #40'));
    assert.ok(excel.includes('Expense Item #65'));
    assert.ok(excel.includes('Settlement #40'));
  });

  it('safely falls back to individual mode when no families exist and handles empty groups', () => {
    const emptyData: StatementData = {
      group: { name: 'Fresh Group', currency: 'USD' },
      expenses: [],
      settlements: [],
      options: { groupByFamily: true, simplifyDebts: true },
    };

    const normalized = buildNormalizedStatement(emptyData);
    assert.equal(normalized.useFamilyView, false);
    assert.equal(normalized.groupingLabel, 'Individual Members');
    assert.equal(normalized.totalExpense, 0);

    const csv = generateGroupCsv(emptyData);
    const pdf = generateGroupPrintableHtml(emptyData);
    assert.ok(csv.includes('Total Group Expenses,0.00'));
    assert.ok(csv.includes('All settled up'));
    assert.ok(pdf.includes('All settled up'));
  });

  it('never leaks member email IDs in exported statements when display name is missing', () => {
    const data: StatementData = {
      group: { name: 'Privacy Export', currency: 'INR' },
      members: [{ user_id: 'u1', full_name: null, email: 'hidden_user@example.com' }],
      balances: [{ user_id: 'u1', full_name: null, email: 'hidden_user@example.com', total_paid: 100, total_owed: 50, net_balance: 50 }],
      expenses: [{ id: 'e1', title: 'Cab', amount: 100, paid_by: 'u1', category: 'Transport' }],
      settlements: [],
    };
    const csv = generateGroupCsv(data);
    const excel = generateGroupExcelHtml(data);
    const pdf = generateGroupPrintableHtml(data);
    const text = generateGroupTextReport(data);

    for (const output of [csv, excel, pdf, text]) {
      assert.ok(!output.includes('hidden_user@example.com'));
    }
  });
});
