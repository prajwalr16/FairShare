import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest } from './apiClient';
import {
  CacheKeys,
  getInMemoryCache,
  getPersistentCache,
  removePersistentCache,
  setInMemoryCache,
  setPersistentCache,
} from './offlineStorage';
import { supabase } from '../config/supabase';

export type GroupRole = 'owner' | 'admin' | 'member' | 'viewer';

export type GroupSettings = {
  id: string;
  owner_id: string;
  name: string;
  type: string;
  currency: string;
  description?: string | null;
  budget?: number | string | null;
  created_at?: string | null;
  is_owner?: boolean;
  role?: GroupRole;
};

export type GroupSummary = {
  id: string;
  owner_id: string;
  name: string;
  type: string;
  currency: string;
  description?: string | null;
  budget?: number | string | null;
  created_at?: string | null;
  user_net_balance?: number | string | null;
  user_paid?: number | string | null;
  user_owed?: number | string | null;
  total_expenses?: number | string | null;
  member_count?: number | null;
};

export type GroupMemberRole = {
  id: string;
  group_id: string;
  user_id: string | null;
  email?: string | null;
  full_name?: string | null;
  display_name?: string | null;
  role: GroupRole;
  status: 'pending' | 'active' | string;
  is_placeholder?: boolean;
  created_at?: string | null;
};

export type GroupBalance = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  total_paid: number | string;
  total_owed: number | string;
  net_balance: number | string;
};

export type GroupDebt = {
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  amount: number | string;
};

export type GroupOverviewExpense = {
  id: string;
  group_id: string;
  title: string;
  amount: number | string;
  split_type: string;
  category: string;
  paid_by: string;
  notes?: string | null;
  location_name?: string | null;
  created_at: string;
  expense_date?: string | null;
  updated_at?: string | null;
};

export type ExpenseActivityRecord = {
  id: string;
  group_id: string;
  expense_id?: string | null;
  action: 'created' | 'edited' | 'deleted' | string;
  actor_user_id?: string | null;
  actor_name: string;
  title: string;
  amount: number | string;
  previous_amount?: number | string | null;
  previous_title?: string | null;
  category: string;
  details?: string | null;
  created_at: string;
};

export type GroupOverview = {
  id: string;
  owner_id: string;
  name: string;
  type: string;
  currency: string;
  description?: string | null;
  budget?: number | string | null;
  created_at?: string | null;
  is_owner: boolean;
  role: GroupRole;
  current_user_balance: GroupBalance | null;
  top_debts: GroupDebt[];
  recent_expenses: GroupOverviewExpense[];
  recent_settlements?: GroupHistorySettlement[];
  recent_activities?: ExpenseActivityRecord[];
};

export type GroupHistorySettlement = {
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
};

export type GroupHistory = {
  expenses: GroupOverviewExpense[];
  settlements: GroupHistorySettlement[];
  activities?: ExpenseActivityRecord[];
};

const GROUPS_CACHE_PREFIX = 'fairshare:groups:v2:';

const groupOverviewCache = new Map<string, GroupOverview>();
const groupOverviewRequests = new Map<string, Promise<{ data: GroupOverview | null; error: any }>>();
const groupSettingsCache = new Map<string, GroupSettings>();
const groupsRequest: { promise: Promise<{ data: GroupSummary[] | null; error: any }> | null } = { promise: null };

export function getCachedGroupOverview(groupId: string): GroupOverview | null {
  return getInMemoryCache<GroupOverview>(CacheKeys.groupOverview(groupId)) || groupOverviewCache.get(groupId) || null;
}

export function invalidateGroupOverview(groupId: string) {
  groupOverviewCache.delete(groupId);
  groupSettingsCache.delete(groupId);
  void removePersistentCache(CacheKeys.groupOverview(groupId));
}

export function clearGroupOverviewCache() {
  groupOverviewCache.clear();
  groupSettingsCache.clear();
  groupOverviewRequests.clear();
}

export async function getGroupOverview(groupId: string, signal?: AbortSignal) {
  const inMemory = getCachedGroupOverview(groupId);
  if (inMemory && !signal) {
    return { data: inMemory, error: null };
  }

  // Check persistent cache for instant offline hydration
  const persistentCached = await getPersistentCache<GroupOverview>(CacheKeys.groupOverview(groupId));

  const inFlight = groupOverviewRequests.get(groupId);
  if (inFlight) return inFlight;

  const request = (async () => {
    try {
      const data = await apiRequest<GroupOverview>(`/groups/${groupId}/overview`, { signal });
      groupOverviewCache.set(groupId, data);
      groupSettingsCache.set(groupId, data);
      void setPersistentCache(CacheKeys.groupOverview(groupId), data);
      return { data, error: null };
    } catch (error: any) {
      // If network fails (e.g. offline), fallback to persistent cached data
      if (persistentCached) {
        groupOverviewCache.set(groupId, persistentCached);
        return { data: persistentCached, error: null };
      }
      return { data: null, error };
    }
  })();

  groupOverviewRequests.set(groupId, request);
  try {
    return await request;
  } finally {
    if (groupOverviewRequests.get(groupId) === request) {
      groupOverviewRequests.delete(groupId);
    }
  }
}

export async function prefetchGroupOverview(groupId: string) {
  if (getCachedGroupOverview(groupId)) return;
  void getGroupOverview(groupId);
}

export async function getCachedGroups(): Promise<GroupSummary[] | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return null;
    const raw = await AsyncStorage.getItem(`${GROUPS_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cachedAt: number; data: GroupSummary[] };
    if (!parsed?.data || !Array.isArray(parsed.data)) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

async function persistGroups(groups: GroupSummary[]) {
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return;
    await AsyncStorage.setItem(
      `${GROUPS_CACHE_PREFIX}${userId}`,
      JSON.stringify({ cachedAt: Date.now(), data: groups }),
    );
  } catch {
    // Persistent cache is an optimization only; never fail the API path.
  }
}

export async function getGroups() {
  if (groupsRequest.promise) return groupsRequest.promise;

  const request = (async () => {
    try {
      const data = await apiRequest<GroupSummary[]>('/groups');
      void persistGroups(data);
      return { data, error: null };
    } catch (error: any) {
      return { data: null, error };
    }
  })();

  groupsRequest.promise = request;
  try {
    return await request;
  } finally {
    groupsRequest.promise = null;
  }
}

export async function createGroup(input: {
  name: string;
  type: string;
  currency?: string;
  description?: string;
  budget?: number | null;
}) {
  try {
    const data = await apiRequest<GroupSummary>('/groups', {
      method: 'POST',
      body: {
        name: input.name,
        type: input.type,
        currency: input.currency || 'INR',
        description: input.description || null,
        budget: input.budget ?? null,
      },
    });
    clearGroupOverviewCache();
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function getGroup(groupId: string) {
  try {
    return { data: await apiRequest<GroupSummary>(`/groups/${groupId}`), error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function getGroupSettings(groupId: string) {
  const cached = groupSettingsCache.get(groupId) || groupOverviewCache.get(groupId);
  if (cached) {
    groupSettingsCache.set(groupId, cached);
    return { data: cached, error: null };
  }
  try {
    const data = await apiRequest<GroupSettings>(`/groups/${groupId}/settings`);
    groupSettingsCache.set(groupId, data);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function updateGroupSettings(input: {
  groupId: string;
  name: string;
  type: string;
  currency: string;
  description?: string;
  budget?: number | null;
}) {
  try {
    const body: Record<string, any> = {
      name: input.name,
      type: input.type,
      currency: input.currency,
      description: input.description?.trim() || null,
    };
    if (input.budget !== undefined) {
      body.budget = input.budget;
    }
    const data = await apiRequest<GroupSettings>(`/groups/${input.groupId}`, {
      method: 'PATCH',
      body,
    });
    invalidateGroupOverview(input.groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function updateGroupBudget(groupId: string, budget: number | null) {
  try {
    const data = await apiRequest<GroupSettings>(`/groups/${groupId}/budget`, {
      method: 'PATCH',
      body: { budget },
    });
    invalidateGroupOverview(groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function transferGroupOwnership(groupId: string, newOwnerId: string) {
  try {
    const data = await apiRequest<GroupSettings>(`/groups/${groupId}/transfer-ownership`, {
      method: 'POST',
      body: { new_owner_id: newOwnerId },
    });
    invalidateGroupOverview(groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function leaveGroup(groupId: string) {
  try {
    await apiRequest<void>(`/groups/${groupId}/leave`, { method: 'POST' });
    invalidateGroupOverview(groupId);
    return { error: null };
  } catch (error: any) {
    return { error };
  }
}

export async function deleteGroup(groupId: string) {
  try {
    await apiRequest<void>(`/groups/${groupId}`, { method: 'DELETE' });
    invalidateGroupOverview(groupId);
    return { error: null };
  } catch (error: any) {
    return { error };
  }
}

export async function getGroupMemberRoles(groupId: string) {
  try {
    return { data: await apiRequest<GroupMemberRole[]>(`/groups/${groupId}/members/roles`), error: null };
  } catch (error: any) {
    return { data: [], error };
  }
}

export async function updateGroupMemberRole(input: { groupId: string; userId: string; role: Exclude<GroupRole, 'owner'> }) {
  try {
    const data = await apiRequest<GroupMemberRole>(`/groups/${input.groupId}/members/${input.userId}/role`, {
      method: 'PATCH',
      body: { role: input.role },
    });
    invalidateGroupOverview(input.groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function getGroupHistory(groupId: string, limit = 100, signal?: AbortSignal) {
  try {
    const data = await apiRequest<GroupHistory>(`/groups/${groupId}/history?limit=${limit}`, { signal });
    void setPersistentCache(CacheKeys.groupHistory(groupId), data);
    return { data, error: null };
  } catch (error: any) {
    const cached = await getPersistentCache<GroupHistory>(CacheKeys.groupHistory(groupId));
    if (cached) {
      return { data: cached, error: null };
    }
    return { data: null, error };
  }
}
