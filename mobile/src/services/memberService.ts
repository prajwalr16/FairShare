import { apiRequest } from './apiClient';
import {
  CacheKeys,
  getPersistentCache,
  setPersistentCache,
  removePersistentCache,
  removePersistentCacheByPrefix,
  getCacheUserScope,
} from './offlineStorage';
import { invalidateGroupOverview } from './groupService';

export type GroupMember = {
  id: string;
  group_id: string;
  user_id: string | null;
  email?: string | null;
  role: 'owner' | 'admin' | 'member' | 'viewer' | string;
  status: 'pending' | 'active' | string;
  full_name?: string | null;
  is_placeholder?: boolean;
  display_name?: string | null;
  created_at?: string;
};

export type UnclaimedMember = {
  id: string;
  group_id: string;
  display_name: string;
  email: string | null;
  created_at?: string;
};

const GROUP_MEMBER_CACHE_TTL_MS = 60_000;
const groupMemberCache = new Map<string, { data: GroupMember[]; cachedAt: number }>();
const groupMemberRequests = new Map<string, Promise<{ data: GroupMember[] | null; error: any }>>();

export function invalidateGroupMembers(groupId: string) {
  groupMemberCache.delete(groupId);
  void removePersistentCache(CacheKeys.groupMembers(groupId));
}

export function getCachedGroupMembers(groupId: string): GroupMember[] | null {
  return groupMemberCache.get(groupId)?.data || null;
}

export function clearGroupMemberCache() {
  groupMemberCache.clear();
  groupMemberRequests.clear();
  void removePersistentCacheByPrefix(`fairshare:cache:${getCacheUserScope()}:group_members:`);
}

export async function getGroupMembers(groupId: string, signal?: AbortSignal, force = false) {
  const cached = groupMemberCache.get(groupId);
  if (!force && cached && Date.now() - cached.cachedAt < GROUP_MEMBER_CACHE_TTL_MS) {
    return { data: cached.data, error: null };
  }

  if (!force) {
    const inFlight = groupMemberRequests.get(groupId);
    if (inFlight) return inFlight;
  }

  const request = (async () => {
    try {
      const data = await apiRequest<GroupMember[]>(`/groups/${groupId}/members`, { signal });
      groupMemberCache.set(groupId, { data, cachedAt: Date.now() });
      void setPersistentCache(CacheKeys.groupMembers(groupId), data);
      return { data, error: null };
    } catch (error: any) {
      const cached = await getPersistentCache<GroupMember[]>(CacheKeys.groupMembers(groupId));
      if (cached) {
        groupMemberCache.set(groupId, { data: cached, cachedAt: Date.now() });
        return { data: cached, error: null };
      }
      return { data: null, error };
    }
  })();

  if (!force) groupMemberRequests.set(groupId, request);
  try {
    return await request;
  } finally {
    if (groupMemberRequests.get(groupId) === request) {
      groupMemberRequests.delete(groupId);
    }
  }
}

export async function addGroupMember(groupId: string, email: string) {
  try {
    // The backend now owns the invitation redirect URL. Keeping it
    // server-side makes invitation links stable across Android, iOS and web.
    const data = await apiRequest<any>(`/groups/${groupId}/members/invite`, {
      method: 'POST',
      body: {
        email: email.trim().toLowerCase(),
      },
    });
    invalidateGroupMembers(groupId);
    invalidateGroupOverview(groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function batchAddMembers(groupId: string, names: string[]) {
  try {
    const data = await apiRequest<GroupMember[]>(`/groups/${groupId}/members/batch`, {
      method: 'POST',
      body: { names },
    });
    invalidateGroupMembers(groupId);
    invalidateGroupOverview(groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export type PendingInvitation = {
  group_id: string;
  group_name: string;
  email: string;
  member_id: string;
  status: string;
};

export async function getUnclaimedMembers(groupId: string) {
  try {
    const data = await apiRequest<UnclaimedMember[]>(`/groups/${groupId}/members/unclaimed`);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function getPendingInvitation(groupId: string) {
  try {
    const data = await apiRequest<PendingInvitation>(`/groups/${groupId}/invitation`);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function acceptGroupInvitation(groupId: string, fullName?: string, claimMemberId?: string | null) {
  try {
    const data = await apiRequest<any>(`/groups/${groupId}/members/accept`, {
      method: 'POST',
      body: {
        group_id: groupId,
        full_name: fullName?.trim() || null,
        claim_member_id: claimMemberId || null,
      },
    });
    invalidateGroupMembers(groupId);
    invalidateGroupOverview(groupId);
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function removeGroupMember(groupId: string, memberId: string) {
  return removeGroupMemberFromGroup(groupId, memberId);
}

export async function removeGroupMemberFromGroup(groupId: string, memberId: string) {
  try {
    await apiRequest<void>(`/groups/${groupId}/members/${memberId}`, { method: 'DELETE' });
    invalidateGroupMembers(groupId);
    invalidateGroupOverview(groupId);
    return { error: null };
  } catch (error: any) {
    return { error };
  }
}
