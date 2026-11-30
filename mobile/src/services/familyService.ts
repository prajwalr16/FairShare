import { apiRequest } from './apiClient';
import { invalidateGroupOverview } from './groupService';
import { broadcastGroupMutation } from './realtimeService';
import type { GroupSettlement } from './settlementService';

export type GroupFamilyMember = {
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  is_placeholder?: boolean;
  is_head?: boolean;
};

export type GroupFamily = {
  id: string;
  group_id: string;
  name: string;
  head_user_id?: string | null;
  head_name?: string | null;
  members: GroupFamilyMember[];
  created_at?: string;
  updated_at?: string | null;
};

export type FamilyMemberBreakdown = {
  user_id: string;
  name: string;
  total_paid: number | string;
  total_owed: number | string;
  net_balance: number | string;
  contribution_amount?: number | string | null;
};

export type FamilyBalance = {
  entity_id: string;
  is_family: boolean;
  family_id?: string | null;
  head_user_id?: string | null;
  name: string;
  total_paid: number | string;
  total_owed: number | string;
  net_balance: number | string;
  members: FamilyMemberBreakdown[];
};

export type FamilyDebt = {
  from_entity_id: string;
  to_entity_id: string;
  from_is_family: boolean;
  to_is_family: boolean;
  from_family_id?: string | null;
  to_family_id?: string | null;
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  amount: number | string;
  from_members: FamilyMemberBreakdown[];
  to_members: FamilyMemberBreakdown[];
};

export type FamilyMutationPayload = {
  name?: string | null;
  member_user_ids: string[];
  head_user_id: string;
};

export type RecordFamilySettlementInput = {
  groupId: string;
  fromFamilyId?: string | null;
  fromUserId?: string | null;
  toFamilyId?: string | null;
  toUserId?: string | null;
  payerUserId: string;
  amount: number;
  note?: string;
};

export async function getGroupFamilies(groupId: string, signal?: AbortSignal) {
  try {
    const data = await apiRequest<GroupFamily[]>(`/groups/${groupId}/families`, { signal });
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function createGroupFamily(groupId: string, payload: FamilyMutationPayload) {
  try {
    const data = await apiRequest<GroupFamily>(`/groups/${groupId}/families`, {
      method: 'POST',
      body: {
        name: payload.name?.trim() || null,
        member_user_ids: payload.member_user_ids,
        head_user_id: payload.head_user_id,
      },
    });
    invalidateGroupOverview(groupId);
    void broadcastGroupMutation(groupId, 'member');
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function updateGroupFamily(
  groupId: string,
  familyId: string,
  payload: FamilyMutationPayload,
) {
  try {
    const data = await apiRequest<GroupFamily>(`/groups/${groupId}/families/${familyId}`, {
      method: 'PUT',
      body: {
        name: payload.name?.trim() || null,
        member_user_ids: payload.member_user_ids,
        head_user_id: payload.head_user_id,
      },
    });
    invalidateGroupOverview(groupId);
    void broadcastGroupMutation(groupId, 'member');
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function deleteGroupFamily(groupId: string, familyId: string) {
  try {
    await apiRequest<void>(`/groups/${groupId}/families/${familyId}`, {
      method: 'DELETE',
    });
    invalidateGroupOverview(groupId);
    void broadcastGroupMutation(groupId, 'member');
    return { error: null };
  } catch (error: any) {
    return { error };
  }
}

export async function recordFamilySettlement(input: RecordFamilySettlementInput) {
  try {
    const data = await apiRequest<GroupSettlement[]>(
      `/groups/${input.groupId}/settlements/family`,
      {
        method: 'POST',
        body: {
          from_family_id: input.fromFamilyId || null,
          from_user_id: input.fromUserId || null,
          to_family_id: input.toFamilyId || null,
          to_user_id: input.toUserId || null,
          payer_user_id: input.payerUserId,
          amount: Number(input.amount.toFixed(2)),
          note: input.note?.trim() || null,
        },
      },
    );
    invalidateGroupOverview(input.groupId);
    void broadcastGroupMutation(input.groupId, 'settlement');
    return { data, error: null };
  } catch (error: any) {
    return { data: null, error };
  }
}

export async function deleteSettlementBatch(groupId: string, batchId: string) {
  try {
    await apiRequest<void>(`/groups/${groupId}/settlements/batches/${batchId}`, {
      method: 'DELETE',
    });
    invalidateGroupOverview(groupId);
    void broadcastGroupMutation(groupId, 'settlement');
    return { error: null };
  } catch (error: any) {
    return { error };
  }
}
