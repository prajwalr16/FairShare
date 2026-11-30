export interface MemberBreakdownLike {
  user_id: string;
  name: string;
  net_balance: number | string;
  contribution_amount?: number | string | null;
}

export interface SettlementItemLike {
  id: string;
  group_id: string;
  from_user_id: string;
  to_user_id: string;
  amount: number | string;
  note: string | null;
  settlement_batch_id?: string | null;
  paid_by_user_id?: string | null;
  paid_by_name?: string | null;
  family_from_name?: string | null;
  family_to_name?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at?: string | null;
  from_name?: string | null;
  to_name?: string | null;
}

export interface GroupedSettlementCard<T extends SettlementItemLike = SettlementItemLike> {
  key: string;
  isBatch: boolean;
  batchId: string | null;
  primarySettlement: T;
  legs: T[];
  totalAmount: number;
  fromLabel: string;
  toLabel: string;
  paidByLabel: string | null;
  createdAt: string;
  note: string | null;
}

function roundCents(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100);
}

function formatBreakdownCurrency(value: number, currency?: string | null): string {
  const code = (currency || 'INR').trim().toUpperCase();
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${code} ${Math.abs(value).toFixed(2)}`;
  }
}

/**
 * Formats a compact single-line summary of member contributions, e.g.:
 * "A ₹50.00 • B ₹40.00 • C ₹50.00 • D ₹40.00"
 */
export function formatFamilyBreakdownSummary(
  members: MemberBreakdownLike[],
  currency: string,
  formatAmount: (value: number, currency?: string | null) => string = formatBreakdownCurrency,
): string {
  const parts = members
    .map((m) => {
      const contrib = Number(m.contribution_amount ?? 0);
      const net = Number(m.net_balance ?? 0);
      const displayVal = contrib > 0.005 ? contrib : net < -0.005 ? Math.abs(net) : 0;
      if (displayVal <= 0.005) return null;
      const shortName = (m.name || 'Member').trim();
      return `${shortName} ${formatAmount(displayVal, currency)}`;
    })
    .filter((item): item is string => Boolean(item));

  return parts.join(' • ');
}

/**
 * Computes live per-member amounts in cents when a user edits the family settlement amount.
 * Uses largest-remainder cent distribution matching the backend settlement math.
 */
export function calculateFamilySettlePreview(
  enteredAmount: number,
  members: MemberBreakdownLike[],
): Array<MemberBreakdownLike & { previewAmount: number; isInternalCredit: boolean }> {
  const targetCents = Math.max(0, roundCents(enteredAmount));

  const weighted = members.map((m) => {
    const net = Number(m.net_balance ?? 0);
    const contrib = Number(m.contribution_amount ?? 0);
    const weight = contrib > 0.005 ? contrib : net < -0.005 ? Math.abs(net) : 0;
    return {
      member: m,
      weightCents: Math.max(0, roundCents(weight)),
      isInternalCredit: net > 0.005 && contrib <= 0.005,
    };
  });

  const totalWeightCents = weighted.reduce((acc, w) => acc + w.weightCents, 0);
  if (targetCents <= 0 || totalWeightCents <= 0) {
    return weighted.map((item) => ({
      ...item.member,
      previewAmount: 0,
      isInternalCredit: item.isInternalCredit,
    }));
  }

  const effectiveTarget = Math.min(targetCents, totalWeightCents);
  const floors = weighted.map((item) => {
    if (item.weightCents <= 0) {
      return { floorC: 0, frac: 0, maxC: 0 };
    }
    const exact = (effectiveTarget * item.weightCents) / totalWeightCents;
    const floorC = Math.min(item.weightCents, Math.floor(exact + 1e-9));
    return { floorC, frac: exact - floorC, maxC: item.weightCents };
  });

  const allocated = floors.map((f) => f.floorC);
  let remaining = effectiveTarget - allocated.reduce((a, b) => a + b, 0);

  const rankedIndices = floors
    .map((f, idx) => ({ idx, frac: f.frac }))
    .sort((a, b) => b.frac - a.frac)
    .map((entry) => entry.idx);

  for (const idx of rankedIndices) {
    if (remaining <= 0) break;
    if (allocated[idx] < floors[idx].maxC) {
      allocated[idx] += 1;
      remaining -= 1;
    }
  }

  return weighted.map((item, idx) => ({
    ...item.member,
    previewAmount: Number((allocated[idx] / 100).toFixed(2)),
    isInternalCredit: item.isInternalCredit,
  }));
}

/**
 * Chooses the default representative payer for a family settlement:
 * 1. Explicit headUserId if in paying family members
 * 2. currentUserId if in paying family members
 * 3. Highest contributor / first debtor in the list
 */
export function resolveDefaultFamilyPayer(
  members: MemberBreakdownLike[],
  headUserId?: string | null,
  currentUserId?: string | null,
): string {
  const memberIds = new Set(members.map((m) => m.user_id));
  if (headUserId && memberIds.has(headUserId)) return headUserId;
  if (currentUserId && memberIds.has(currentUserId)) return currentUserId;
  const topContributor = [...members].sort(
    (a, b) =>
      Number(b.contribution_amount ?? 0) - Number(a.contribution_amount ?? 0) ||
      Number(a.net_balance ?? 0) - Number(b.net_balance ?? 0),
  )[0];
  return topContributor?.user_id || members[0]?.user_id || '';
}

/**
 * Groups individual settlement rows that share a settlement_batch_id into one summary card
 * for Activity timeline rendering while preserving individual single settlements untouched.
 */
export function groupActivitySettlements<T extends SettlementItemLike>(
  settlements: T[],
  resolveMemberName: (userId: string, fallback?: string | null) => string,
): Array<GroupedSettlementCard<T>> {
  const batches = new Map<string, T[]>();
  const output: Array<GroupedSettlementCard<T>> = [];

  for (const st of settlements) {
    if (st.settlement_batch_id) {
      const existing = batches.get(st.settlement_batch_id) || [];
      existing.push(st);
      batches.set(st.settlement_batch_id, existing);
    } else {
      output.push({
        key: `st-${st.id}`,
        isBatch: false,
        batchId: null,
        primarySettlement: st,
        legs: [st],
        totalAmount: Number(st.amount) || 0,
        fromLabel: st.from_name || resolveMemberName(st.from_user_id),
        toLabel: st.to_name || resolveMemberName(st.to_user_id),
        paidByLabel: null,
        createdAt: st.created_at,
        note: st.note || null,
      });
    }
  }

  for (const [batchId, legs] of batches.entries()) {
    const primary = legs[0];
    const totalAmount = Number(
      legs.reduce((sum, leg) => sum + (Number(leg.amount) || 0), 0).toFixed(2),
    );
    const paidBy = primary.paid_by_name
      || (primary.paid_by_user_id ? resolveMemberName(primary.paid_by_user_id) : null);

    const uniqueToNames = Array.from(
      new Set(legs.map((l) => l.to_name || resolveMemberName(l.to_user_id))),
    );
    const fromLabel = primary.family_from_name
      || paidBy
      || primary.from_name
      || resolveMemberName(primary.from_user_id);
    const toLabel = primary.family_to_name
      || (uniqueToNames.length === 1 ? uniqueToNames[0] : `${uniqueToNames[0]} +${uniqueToNames.length - 1}`);

    output.push({
      key: `batch-${batchId}`,
      isBatch: true,
      batchId,
      primarySettlement: primary,
      legs,
      totalAmount,
      fromLabel,
      toLabel,
      paidByLabel: paidBy,
      createdAt: primary.created_at,
      note: primary.note || null,
    });
  }

  output.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  return output;
}
