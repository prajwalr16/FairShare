import { apiRequest } from './apiClient';
import { broadcastGroupMutation } from './realtimeService';
import { enqueueOfflineMutation, isDeviceOnline } from './offlineQueue';
import { CacheKeys, getPersistentCache, setPersistentCache } from './offlineStorage';
import { invalidateGroupOverview, clearGroupOverviewCache } from './groupService';
import { ExpenseCategory } from '../constants/expenseCategories';
import { CalculatedSplit, SplitInput, SplitType } from '../utils/expenseCalculation';

export type ExpenseLocationInput = {
  locationName?: string | null;
  journeyStopId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type CreateExpenseInput = ExpenseLocationInput & {
  groupId: string;
  title: string;
  amount: number;
  paidBy: string;
  splitType: SplitType;
  category: ExpenseCategory;
  splits: SplitInput[];
  expenseDate?: string | null;
  notes?: string | null;
};

export type CreateEqualExpenseInput = ExpenseLocationInput & {
  groupId: string;
  title: string;
  amount: number;
  paidBy: string;
  participantIds: string[];
  category?: ExpenseCategory;
  expenseDate?: string | null;
  notes?: string | null;
};

export type UpdateExpenseInput = CreateExpenseInput & { expenseId: string };

export type ExpenseDetailsRecord = {
  id: string;
  group_id: string;
  title: string;
  amount: number | string;
  previous_amount?: number | string | null;
  split_type: SplitType;
  category: ExpenseCategory;
  paid_by: string;
  notes?: string | null;
  location_name: string | null;
  journey_stop_id: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  expense_date?: string | null;
  updated_at?: string | null;
};

export type ExpenseSplitRecord = {
  id: string;
  expense_id: string;
  user_id: string;
  amount: number | string;
  created_at: string;
};

type ExpenseDetailsPayload = {
  expense: ExpenseDetailsRecord;
  splits: ExpenseSplitRecord[];
};

const EXPENSE_DETAILS_CACHE_TTL_MS = 120_000;
const expenseDetailsCache = new Map<
  string,
  { data: ExpenseDetailsPayload; cachedAt: number }
>();
const expenseDetailsRequests = new Map<
  string,
  Promise<{ data: ExpenseDetailsPayload | null; error: any }>
>();

export function invalidateExpenseDetails(expenseId: string) {
  expenseDetailsCache.delete(expenseId);
}

export function clearExpenseDetailsCache() {
  expenseDetailsCache.clear();
  expenseDetailsRequests.clear();
}

function locationPayload(input: ExpenseLocationInput) {
  return {
    location_name: input.locationName?.trim() || null,
    journey_stop_id: input.journeyStopId || null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  };
}

export async function createExpense(input: CreateExpenseInput) {
  const body = {
    title: input.title.trim(),
    amount: Number(input.amount.toFixed(2)),
    paid_by: input.paidBy,
    split_type: input.splitType,
    category: input.category,
    splits: input.splits.map((split) => ({
      user_id: split.userId,
      value: split.value,
    })),
    expense_date: input.expenseDate || undefined,
    notes: input.notes?.trim() || null,
    ...locationPayload(input),
  };

  // If device is offline, enqueue immediately and return optimistic expense
  if (!isDeviceOnline()) {
    const optimistic: ExpenseDetailsRecord = {
      id: `offline-exp-${Date.now()}`,
      group_id: input.groupId,
      title: input.title.trim(),
      amount: input.amount,
      split_type: input.splitType,
      category: input.category,
      paid_by: input.paidBy,
      notes: input.notes?.trim() || null,
      location_name: input.locationName?.trim() || null,
      journey_stop_id: input.journeyStopId || null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      created_at: new Date().toISOString(),
      expense_date: input.expenseDate || new Date().toISOString(),
    };

    void enqueueOfflineMutation({
      id: optimistic.id,
      type: 'create_expense',
      groupId: input.groupId,
      endpoint: `/groups/${input.groupId}/expenses`,
      method: 'POST',
      body,
      title: input.title.trim(),
    });

    invalidateGroupOverview(input.groupId);
    return { data: optimistic, error: null };
  }

  try {
    const data = await apiRequest<ExpenseDetailsRecord>(
      `/groups/${input.groupId}/expenses`,
      {
        method: 'POST',
        body,
      },
    );
    invalidateGroupOverview(input.groupId);
    void broadcastGroupMutation(input.groupId, 'expense');
    return { data, error: null };
  } catch (error: any) {
    const isNetworkError =
      error?.status === 0 ||
      error?.name === 'TypeError' ||
      /network|offline|failed to fetch/i.test(error?.message || '');

    if (isNetworkError) {
      const optimistic: ExpenseDetailsRecord = {
        id: `offline-exp-${Date.now()}`,
        group_id: input.groupId,
        title: input.title.trim(),
        amount: input.amount,
        split_type: input.splitType,
        category: input.category,
        paid_by: input.paidBy,
        notes: input.notes?.trim() || null,
        location_name: input.locationName?.trim() || null,
        journey_stop_id: input.journeyStopId || null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        created_at: new Date().toISOString(),
        expense_date: input.expenseDate || new Date().toISOString(),
      };

      void enqueueOfflineMutation({
        id: optimistic.id,
        type: 'create_expense',
        groupId: input.groupId,
        endpoint: `/groups/${input.groupId}/expenses`,
        method: 'POST',
        body,
        title: input.title.trim(),
      });

      invalidateGroupOverview(input.groupId);
      return { data: optimistic, error: null };
    }

    return { data: null, error };
  }
}

export async function createEqualExpense(input: CreateEqualExpenseInput) {
  return createExpense({
    groupId: input.groupId,
    title: input.title,
    amount: input.amount,
    paidBy: input.paidBy,
    category: input.category || 'Other',
    splitType: 'Equal',
    splits: input.participantIds.map((userId) => ({
      userId,
      value: 1,
    })),
    locationName: input.locationName,
    journeyStopId: input.journeyStopId,
    latitude: input.latitude,
    longitude: input.longitude,
    expenseDate: input.expenseDate,
    notes: input.notes,
  });
}

export async function getExpenseDetails(
  expenseId: string,
  force = false,
  signal?: AbortSignal,
) {
  if (!expenseId) {
    return {
      data: null,
      error: new Error('Expense information is missing.'),
    };
  }

  const cached = expenseDetailsCache.get(expenseId);

  if (
    !force &&
    cached &&
    Date.now() - cached.cachedAt < EXPENSE_DETAILS_CACHE_TTL_MS
  ) {
    return { data: cached.data, error: null };
  }

  if (!force && !signal) {
    const inFlight = expenseDetailsRequests.get(expenseId);
    if (inFlight) return inFlight;
  }

  const request = (async () => {
    try {
      const data = await apiRequest<ExpenseDetailsPayload>(
        `/expenses/${expenseId}`,
        { signal },
      );
      expenseDetailsCache.set(expenseId, {
        data,
        cachedAt: Date.now(),
      });
      return { data, error: null };
    } catch (error: any) {
      return { data: null, error };
    }
  })();

  if (!force && !signal) {
    expenseDetailsRequests.set(expenseId, request);
  }

  try {
    return await request;
  } finally {
    if (expenseDetailsRequests.get(expenseId) === request) {
      expenseDetailsRequests.delete(expenseId);
    }
  }
}

export async function updateExpense(input: UpdateExpenseInput) {
  try {
    const data = await apiRequest<ExpenseDetailsRecord>(
      `/expenses/${input.expenseId}`,
      {
        method: 'PUT',
        body: {
          title: input.title.trim(),
          amount: Number(input.amount.toFixed(2)),
          paid_by: input.paidBy,
          split_type: input.splitType,
          category: input.category,
          splits: input.splits.map((split) => ({
            user_id: split.userId,
            value: split.value,
          })),
          expense_date: input.expenseDate || undefined,
          notes: input.notes?.trim() || null,
          ...locationPayload(input),
        },
      },
    );

    invalidateExpenseDetails(input.expenseId);
    invalidateGroupOverview(input.groupId);
    void broadcastGroupMutation(input.groupId, 'expense');
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function deleteExpense(expenseId: string) {
  try {
    await apiRequest<void>(`/expenses/${expenseId}`, {
      method: 'DELETE',
    });
    invalidateExpenseDetails(expenseId);
    clearGroupOverviewCache();
    return { data: expenseId, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function getGroupExpenses(
  groupId: string,
  limit?: number,
  category?: ExpenseCategory | 'All',
  scope: 'all' | 'mine' = 'all',
  paidByOrSignal?: string | null | AbortSignal,
  maybeSignal?: AbortSignal,
) {
  const isSignalInFifthArg =
    paidByOrSignal && typeof paidByOrSignal === 'object' && 'aborted' in paidByOrSignal;
  const resolvedPaidBy = isSignalInFifthArg
    ? null
    : (paidByOrSignal as string | null | undefined);
  const signal = isSignalInFifthArg
    ? (paidByOrSignal as AbortSignal)
    : maybeSignal;
  const isUnfiltered = (!category || category === 'All') && scope === 'all' && !resolvedPaidBy;

  try {
    const params = new URLSearchParams();

    if (limit) params.set('limit', String(limit));
    if (category && category !== 'All') params.set('category', category);
    if (scope !== 'all') params.set('scope', scope);
    if (resolvedPaidBy) params.set('paid_by', resolvedPaidBy);

    const query = params.toString() ? `?${params.toString()}` : '';

    const data = await apiRequest<ExpenseDetailsRecord[]>(
      `/groups/${groupId}/expenses${query}`,
      { signal },
    );

    if (isUnfiltered) {
      void setPersistentCache(CacheKeys.groupExpenses(groupId), data);
    }
    return { data, error: null };
  } catch (error: any) {
    if (isUnfiltered) {
      const cached = await getPersistentCache<ExpenseDetailsRecord[]>(CacheKeys.groupExpenses(groupId));
      if (cached) {
        return { data: cached, error: null };
      }
    }
    return { data: null, error };
  }
}

export function mapCalculatedSplitsToInputs(
  shares: CalculatedSplit[],
): SplitInput[] {
  return shares.map((share) => ({
    userId: share.userId,
    value: share.value,
  }));
}
