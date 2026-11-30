import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFamilyColorMap,
  calculateFamilySettlePreview,
  formatFamilyBreakdownSummary,
  getFamilyColorTheme,
  getMemberPublicName,
  groupActivitySettlements,
  resolveDefaultFamilyPayer,
} from './familyBalances.ts';

describe('familyBalances Utility Unit Tests', () => {
  it('formats exact breakdown summary string matching member debts', () => {
    const summary = formatFamilyBreakdownSummary(
      [
        { user_id: 'u1', name: 'A', net_balance: -50, contribution_amount: 50 },
        { user_id: 'u2', name: 'B', net_balance: -40, contribution_amount: 40 },
        { user_id: 'u3', name: 'C', net_balance: -50, contribution_amount: 50 },
        { user_id: 'u4', name: 'D', net_balance: -40, contribution_amount: 40 },
      ],
      'INR',
    );
    assert.match(summary, /A ₹50\.00/);
    assert.match(summary, /B ₹40\.00/);
    assert.match(summary, /C ₹50\.00/);
    assert.match(summary, /D ₹40\.00/);
  });

  it('computes exact full and proportional partial previews with largest-remainder rounding', () => {
    const members = [
      { user_id: 'u1', name: 'A', net_balance: -50, contribution_amount: 50 },
      { user_id: 'u2', name: 'B', net_balance: -40, contribution_amount: 40 },
      { user_id: 'u3', name: 'C', net_balance: -50, contribution_amount: 50 },
      { user_id: 'u4', name: 'D', net_balance: -40, contribution_amount: 40 },
    ];

    const full = calculateFamilySettlePreview(180, members);
    assert.deepEqual(
      full.map((m) => m.previewAmount),
      [50, 40, 50, 40],
    );

    const partial = calculateFamilySettlePreview(90, members);
    assert.deepEqual(
      partial.map((m) => m.previewAmount),
      [25, 20, 25, 20],
    );

    const oddPartial = calculateFamilySettlePreview(100, [
      { user_id: 'u1', name: 'A', net_balance: -60, contribution_amount: 60 },
      { user_id: 'u2', name: 'B', net_balance: -60, contribution_amount: 60 },
      { user_id: 'u3', name: 'C', net_balance: -60, contribution_amount: 60 },
    ]);
    const oddSum = Number(oddPartial.reduce((s, m) => s + m.previewAmount, 0).toFixed(2));
    assert.equal(oddSum, 100);
    assert.deepEqual(
      oddPartial.map((m) => m.previewAmount),
      [33.34, 33.33, 33.33],
    );
  });

  it('marks internal credit holders cleanly without assigning them debtor preview amounts', () => {
    const members = [
      { user_id: 'mom', name: 'Mom', net_balance: 30, contribution_amount: 0 },
      { user_id: 'dad', name: 'Dad', net_balance: -90, contribution_amount: 90 },
      { user_id: 'kid', name: 'Kid', net_balance: -90, contribution_amount: 90 },
    ];
    const preview = calculateFamilySettlePreview(180, members);
    assert.equal(preview[0].isInternalCredit, true);
    assert.equal(preview[0].previewAmount, 0);
    assert.equal(preview[1].previewAmount, 90);
    assert.equal(preview[2].previewAmount, 90);
  });

  it('resolves default family payer prioritizing head -> currentUser -> top contributor', () => {
    const members = [
      { user_id: 'u1', name: 'Kid', net_balance: -40, contribution_amount: 40 },
      { user_id: 'u2', name: 'Parent', net_balance: -50, contribution_amount: 50 },
    ];
    assert.equal(resolveDefaultFamilyPayer(members, 'u2', 'u1'), 'u2');
    assert.equal(resolveDefaultFamilyPayer(members, null, 'u1'), 'u1');
    assert.equal(resolveDefaultFamilyPayer(members, null, 'other'), 'u2');
  });

  it('groups batched family settlement rows into one activity card while preserving single settlements', () => {
    const items = [
      {
        id: 's1',
        group_id: 'g1',
        from_user_id: 'u1',
        to_user_id: 'u5',
        amount: 50,
        note: 'Sharma Family',
        settlement_batch_id: 'batch-1',
        paid_by_user_id: 'u1',
        paid_by_name: 'Parent A',
        family_from_name: 'Sharma Family',
        family_to_name: 'Patel Family',
        created_by: 'u1',
        created_at: '2026-11-30T10:00:00Z',
        from_name: 'A',
        to_name: 'E',
      },
      {
        id: 's2',
        group_id: 'g1',
        from_user_id: 'u2',
        to_user_id: 'u5',
        amount: 40,
        note: 'Sharma Family',
        settlement_batch_id: 'batch-1',
        paid_by_user_id: 'u1',
        paid_by_name: 'Parent A',
        family_from_name: 'Sharma Family',
        family_to_name: 'Patel Family',
        created_by: 'u1',
        created_at: '2026-11-30T10:00:00Z',
        from_name: 'B',
        to_name: 'E',
      },
      {
        id: 's3',
        group_id: 'g1',
        from_user_id: 'u6',
        to_user_id: 'u7',
        amount: 25,
        note: 'Cash',
        settlement_batch_id: null,
        created_by: 'u6',
        created_at: '2026-11-29T10:00:00Z',
        from_name: 'Solo',
        to_name: 'Host',
      },
    ];

    const grouped = groupActivitySettlements(items, (id) => id);
    assert.equal(grouped.length, 2);
    assert.equal(grouped[0].isBatch, true);
    assert.equal(grouped[0].totalAmount, 90);
    assert.equal(grouped[0].fromLabel, 'Sharma Family');
    assert.equal(grouped[0].toLabel, 'Patel Family');
    assert.equal(grouped[0].paidByLabel, 'Parent A');
    assert.equal(grouped[0].legs.length, 2);
    assert.equal(grouped[1].isBatch, false);
    assert.equal(grouped[1].totalAmount, 25);
  });

  it('assigns 10+ completely distinct colors to 5-12 families so groups are never visually confused', () => {
    const fams = Array.from({ length: 12 }, (_, idx) => ({ id: `fam-${idx + 1}` }));
    const colorMap = buildFamilyColorMap(fams);
    assert.equal(colorMap.size, 12);

    const uniqueAccents = new Set(Array.from(colorMap.values()).map((c) => c.accent));
    assert.equal(uniqueAccents.size, 12);

    const bySeedA = getFamilyColorTheme('family-alpha');
    const bySeedB = getFamilyColorTheme('family-alpha');
    assert.equal(bySeedA.accent, bySeedB.accent);
  });

  it('resolves public display name without ever leaking email IDs', () => {
    assert.equal(
      getMemberPublicName({ display_name: 'Dad', full_name: 'Real Dad' }),
      'Dad',
    );
    assert.equal(
      getMemberPublicName({ display_name: null, full_name: 'Alice' }),
      'Alice',
    );
    assert.equal(getMemberPublicName({ display_name: null, full_name: null }), 'Member');
  });
});
