import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';

import ExpenseCard from '../../components/ExpenseCard';
import ExpenseActivityCard from '../../components/ExpenseActivityCard';
import MemberCard from '../../components/MemberCard';
import AddMemberModal from '../../components/AddMemberModal';
import PaidByPickerModal from '../../components/PaidByPickerModal';
import OfflineStatusBar from '../../components/OfflineStatusBar';
import SkeletonLoader from '../../components/SkeletonLoader';
import { subscribeToGroupRealtime } from '../../services/realtimeService';
import { initOfflineQueue } from '../../services/offlineQueue';
import { supabase } from '../../config/supabase';
import UniversalScrollView from '../../components/UniversalScrollView';
import { shareGroupInvite } from '../../utils/shareInvite';
import { showAlert, showConfirm } from '../../utils/dialogs';
import { addGroupMember, batchAddMembers, getCachedGroupMembers, getGroupMembers, GroupMember, removeGroupMemberFromGroup } from '../../services/memberService';
import {
  ExpenseActivityRecord,
  getCachedGroupOverview,
  getGroupHistory,
  getGroupOverview,
  GroupBalance,
  GroupOverview,
  GroupRole,
  invalidateGroupOverview,
  updateGroupBudget,
} from '../../services/groupService';
import { getGroupExpenses } from '../../services/expenseService';
import { getGroupFinancialSummary } from '../../services/financialService';
import {
  createGroupFamily,
  deleteGroupFamily,
  deleteSettlementBatch,
  FamilyBalance,
  FamilyDebt,
  FamilyMutationPayload,
  GroupFamily,
  recordFamilySettlement,
  updateGroupFamily,
} from '../../services/familyService';
import { recordSettlement, GroupSettlement } from '../../services/settlementService';
import { ManageFamilyModal } from '../../components/ManageFamilyModal';
import {
  buildFamilyColorMap,
  FamilyColorTheme,
  formatFamilyBreakdownSummary,
  groupActivitySettlements,
  GroupedSettlementCard,
} from '../../utils/familyBalances';
import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_ICONS, ExpenseCategory } from '../../constants/expenseCategories';
import { getCachedTrip, getTrip, Trip } from '../../services/tripService';
import { SettleUpModal } from '../../components/SettleUpModal';
import { ExportStatementModal } from '../../components/ExportStatementModal';
import { BudgetMeterCard } from '../../components/BudgetMeterCard';
import ChecklistView from '../../components/ChecklistView';
import { hapticSelection, hapticSuccess, hapticMedium, hapticWarning } from '../../utils/haptics';

type Tab = 'Overview' | 'Journey' | 'Checklist' | 'Expenses' | 'Balances' | 'Members' | 'Activity';

type Debt = {
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  amount: number | string;
};

function money(value: number | string | null | undefined, currency: string) {
  return formatCurrency(value, currency);
}

function displayMember(member?: GroupMember | null) {
  return member?.display_name?.trim() || member?.full_name?.trim() || 'Member';
}

function displayBalance(balance?: GroupBalance | null) {
  const value = Number(balance?.net_balance ?? 0);
  if (Math.abs(value) < 0.005) return 'Settled';
  return value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2);
}

function getTripDayCount(trip: Trip | null) {
  if (!trip?.start_date || !trip.end_date) return null;
  const start = new Date(`${trip.start_date}T12:00:00`);
  const end = new Date(`${trip.end_date}T12:00:00`);
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
}

function addDaysIso(value: string, days: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatTripDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(year, month - 1, day),
  );
}

function isAbortError(error: any) {
  return error?.name === 'AbortError';
}

function formatActivityDate(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();

  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (isToday) return `Today, ${timeStr}`;
  if (isYesterday) return `Yesterday, ${timeStr}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${timeStr}`;
}

const CATEGORY_COLORS: Record<string, string> = {
  Food: '#F97316',
  Stay: '#A855F7',
  Fuel: '#00E5FF',
  Transport: '#38BDF8',
  Activities: '#10B981',
  Shopping: '#EC4899',
  Bills: '#FACC15',
  Groceries: '#84CC16',
  Utilities: '#06B6D4',
  Supplies: '#F43F5E',
  Tickets: '#8B5CF6',
  Other: '#94A3B8',
};

function getCategoryColor(category: string, index: number): string {
  return CATEGORY_COLORS[category] || [
    '#00E5FF', '#F97316', '#10B981', '#A855F7', '#EC4899', '#38BDF8', '#FACC15'
  ][index % 7];
}

export default function GroupDetailsScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const groupId = route.params?.groupId as string | undefined;

  const requestedInitialTab = route.params?.initialTab as Tab | undefined;
  const [tab, setTab] = useState<Tab>(requestedInitialTab || 'Overview');
  const [trip, setTrip] = useState<Trip | null>(getCachedTrip(groupId || '') || null);
  const [tripLoading, setTripLoading] = useState(false);
  const [expenseSearchQuery, setExpenseSearchQuery] = useState('');
  const [showCategoryAnalytics, setShowCategoryAnalytics] = useState(false);
  const [overview, setOverview] = useState<GroupOverview | null>(null);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [balances, setBalances] = useState<GroupBalance[]>([]);
  const [debts, setDebts] = useState<{ simplified: Debt[]; direct: Debt[] }>({ simplified: [], direct: [] });
  const [families, setFamilies] = useState<GroupFamily[]>([]);
  const [familyBalances, setFamilyBalances] = useState<FamilyBalance[]>([]);
  const [familyDebts, setFamilyDebts] = useState<{ simplified: FamilyDebt[]; direct: FamilyDebt[] }>({
    simplified: [],
    direct: [],
  });
  const [groupByFamily, setGroupByFamily] = useState(true);
  const [expandedFamilyBalances, setExpandedFamilyBalances] = useState<Record<string, boolean>>({});
  const [showManageFamily, setShowManageFamily] = useState(false);
  const [editingFamily, setEditingFamily] = useState<GroupFamily | null>(null);
  const [selectedFamilyDebt, setSelectedFamilyDebt] = useState<FamilyDebt | null>(null);
  const [selectedBatchCard, setSelectedBatchCard] = useState<GroupedSettlementCard<GroupSettlement> | null>(null);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [activityExpenses, setActivityExpenses] = useState<any[]>([]);
  const [expenseActivities, setExpenseActivities] = useState<ExpenseActivityRecord[]>([]);
  const [settlements, setSettlements] = useState<GroupSettlement[]>([]);
  const [expandedDays, setExpandedDays] = useState<Record<number, boolean>>({});
  const [showAllDays, setShowAllDays] = useState(false);

  const toggleDayExpanded = (dayNumber: number) => {
    setExpandedDays((prev) => ({
      ...prev,
      [dayNumber]: !prev[dayNumber],
    }));
  };

  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [simplifyDebts, setSimplifyDebts] = useState(true);
  const [showAddMember, setShowAddMember] = useState(false);
  const [showSettle, setShowSettle] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [selectedDebt, setSelectedDebt] = useState<Debt | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleNote, setSettleNote] = useState('');
  const [settling, setSettling] = useState(false);
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory | 'All'>('All');
  const [expenseScope, setExpenseScope] = useState<'all' | 'mine'>('all');
  const [paidByFilter, setPaidByFilter] = useState<string | null>(null);
  const [showPaidByModal, setShowPaidByModal] = useState(false);
  const [myUserId, setMyUserId] = useState<string | null>(null);

  const overviewControllerRef = useRef<AbortController | null>(null);
  const expensesControllerRef = useRef<AbortController | null>(null);
  const financialControllerRef = useRef<AbortController | null>(null);
  const activityControllerRef = useRef<AbortController | null>(null);
  const loadedTabsRef = useRef(new Set<Tab>());
  const membersControllerRef = useRef<AbortController | null>(null);
  const [activityFilter, setActivityFilter] = useState<'All' | 'Expenses' | 'Settlements'>('All');

  const groupName = overview?.name || route.params?.groupName || 'Group';
  const currency = overview?.currency || 'INR';
  const role: GroupRole = overview?.role || 'member';
  const canWriteMoney = role !== 'viewer';
  const canManageMembers = role === 'owner' || role === 'admin';

  const loadOverview = useCallback(async (background = false) => {
    if (!groupId) return;

    const cached = getCachedGroupOverview(groupId);
    if (cached) {
      setOverview(cached);
      setLoading(false);
    }

    overviewControllerRef.current?.abort();
    const controller = new AbortController();
    overviewControllerRef.current = controller;

    const result = await getGroupOverview(groupId, controller.signal);
    if (isAbortError(result.error) || controller.signal.aborted) return;

    if (result.error || !result.data) {
      if (!cached && !background) {
        Alert.alert('Unable to load group', result.error?.message || 'Group not found.');
      }
      return;
    }

    setOverview(result.data);
    setLoading(false);
  }, [groupId]);

  const loadExpenses = useCallback(async (force = false) => {
    if (!groupId || (!force && loadedTabsRef.current.has('Expenses'))) return;
    expensesControllerRef.current?.abort();
    const controller = new AbortController();
    expensesControllerRef.current = controller;

    const result = await getGroupExpenses(groupId, 200, expenseCategory, expenseScope, paidByFilter, controller.signal);
    if (isAbortError(result.error) || controller.signal.aborted || result.error) return;
    setExpenses(result.data || []);
    loadedTabsRef.current.add('Expenses');
  }, [expenseCategory, expenseScope, groupId, paidByFilter]);

  const loadFinancial = useCallback(async (force = false) => {
    if (!groupId || (!force && loadedTabsRef.current.has('Balances'))) return;
    financialControllerRef.current?.abort();
    const controller = new AbortController();
    financialControllerRef.current = controller;

    const result = await getGroupFinancialSummary(groupId, controller.signal);
    if (isAbortError(result.error) || controller.signal.aborted || !result.data) return;
    setBalances(result.data.balances || []);
    setDebts({ simplified: result.data.simplified || [], direct: result.data.direct || [] });
    setFamilies(result.data.families || []);
    setFamilyBalances(result.data.family_balances || []);
    setFamilyDebts({
      simplified: result.data.family_simplified || [],
      direct: result.data.family_direct || [],
    });
    loadedTabsRef.current.add('Balances');
  }, [groupId]);

  const loadMembers = useCallback(async (force = false) => {
    if (!groupId) return;

    const cached = getCachedGroupMembers(groupId);
    if (cached && cached.length > 0) {
      setMembers(cached);
    }

    if (!force && loadedTabsRef.current.has('Members') && cached && cached.length > 0) return;

    membersControllerRef.current?.abort();
    const controller = new AbortController();
    membersControllerRef.current = controller;

    const result = await getGroupMembers(groupId, controller.signal, force);
    if (isAbortError(result.error) || controller.signal.aborted || result.error) return;
    setMembers(result.data || []);
    loadedTabsRef.current.add('Members');
  }, [groupId]);

  const loadTrip = useCallback(async (force = false) => {
    if (!groupId || overview?.type !== 'Trip') return;

    const cached = getCachedTrip(groupId);
    if (cached && !force) {
      setTrip(cached);
    }

    setTripLoading(!cached);
    const result = await getTrip(groupId, force);
    setTripLoading(false);

    if (result.error) {
      if (!cached && result.error.status !== 404) {
        console.log('Failed to load trip:', result.error.message);
      }
      return;
    }

    setTrip(result.data);
  }, [groupId, overview?.type]);

  const loadActivity = useCallback(async (force = false) => {
    if (!groupId || (!force && loadedTabsRef.current.has('Activity'))) return;
    activityControllerRef.current?.abort();
    const controller = new AbortController();
    activityControllerRef.current = controller;

    const result = await getGroupHistory(groupId, 100, controller.signal);
    if (isAbortError(result.error) || controller.signal.aborted || !result.data) return;
    setActivityExpenses(result.data.expenses || []);
    setSettlements(result.data.settlements || []);
    setExpenseActivities(result.data.activities || []);
    loadedTabsRef.current.add('Activity');
  }, [groupId]);

  useFocusEffect(
    useCallback(() => {
      if (!groupId) {
        setLoading(false);
        return;
      }

      loadOverview(true);
      void loadTrip(false);
      void loadMembers(false);
      void loadFinancial(true);

      // Invalidate tabs cache so subsequent tab navigation fetches fresh data
      loadedTabsRef.current.clear();

      if (tab === 'Expenses') void loadExpenses(true);
      else if (tab === 'Activity') void loadActivity(true);

      supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user?.id) setMyUserId(data.session.user.id);
      });

      return () => {
        overviewControllerRef.current?.abort();
        expensesControllerRef.current?.abort();
        financialControllerRef.current?.abort();
        activityControllerRef.current?.abort();
        membersControllerRef.current?.abort();
      };
    }, [groupId, loadOverview, loadTrip, tab, loadExpenses, loadFinancial, loadActivity]),
  );

  useEffect(() => {
    void initOfflineQueue();
  }, []);

  useEffect(() => {
    const initial = route.params?.initialTab as Tab | undefined;
    if (initial === 'Journey' && overview?.type === 'Trip') {
      setTab('Journey');
    } else if (initial && initial !== 'Journey') {
      setTab(initial);
    }
  }, [overview?.type, route.params?.initialTab]);

  useEffect(() => {
    if (tab === 'Journey') {
      void loadTrip(false);
    } else if (tab === 'Expenses') {
      loadExpenses(loadedTabsRef.current.has('Expenses'));
    } else if (tab === 'Balances') {
      loadFinancial(false);
    } else if (tab === 'Members') {
      loadMembers(false);
    } else if (tab === 'Activity') {
      loadActivity(false);
    }
  }, [
    tab,
    expenseCategory,
    expenseScope,
    loadActivity,
    loadExpenses,
    loadFinancial,
    loadMembers,
  ]);

  const refreshActiveData = useCallback(async () => {
    if (!groupId) return;
    invalidateGroupOverview(groupId);
    await loadOverview(true);
    if (tab === 'Expenses') await loadExpenses(true);
    if (tab === 'Balances' || tab === 'Overview' || tab === 'Members') await loadFinancial(true);
    if (tab === 'Members') await loadMembers(true);
    if (tab === 'Activity') await loadActivity(true);
  }, [groupId, loadActivity, loadExpenses, loadFinancial, loadMembers, loadOverview, tab]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshActiveData();
    } finally {
      setRefreshing(false);
    }
  }, [refreshActiveData]);

  // Real-time synchronization: listen for remote expenses, settlements, and member changes
  useEffect(() => {
    if (!groupId) return;
    return subscribeToGroupRealtime(groupId, () => {
      void refreshActiveData();
    });
  }, [groupId, refreshActiveData]);

  const currentUserId = myUserId || overview?.current_user_balance?.user_id || null;

  const categoryAnalytics = useMemo(() => {
    const totalGroupSpend = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    if (totalGroupSpend <= 0) return { total: 0, items: [] };

    const grouped: Record<string, number> = {};
    for (const exp of expenses) {
      const cat = exp.category || 'Other';
      grouped[cat] = (grouped[cat] || 0) + (Number(exp.amount) || 0);
    }

    const items = Object.entries(grouped)
      .map(([cat, amount]) => {
        const percentage = Math.round((amount / totalGroupSpend) * 100);
        return {
          category: cat,
          amount,
          percentage,
        };
      })
      .sort((a, b) => b.amount - a.amount);

    return { total: totalGroupSpend, items };
  }, [expenses]);

  const effectiveBudget = overview?.budget ?? trip?.budget ?? null;
  const totalGroupSpend = useMemo(() => {
    if (expenses.length > 0) return categoryAnalytics.total;
    return balances.reduce((sum, b) => sum + (Number(b.total_paid) || 0), 0);
  }, [expenses.length, categoryAnalytics.total, balances]);
  const canEditBudget = overview?.role === 'owner' || overview?.role === 'admin' || overview?.is_owner === true;

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m) => {
      if (m.user_id) {
        map.set(m.user_id, m.display_name?.trim() || m.full_name?.trim() || 'Member');
      }
    });
    return map;
  }, [members]);

  const visibleExpenses = useMemo(() => {
    let list = expenses;

    if (paidByFilter) {
      list = list.filter((e) => e.paid_by === paidByFilter);
    }

    if (expenseCategory && expenseCategory !== 'All') {
      list = list.filter((e) => (e.category || '').toLowerCase() === expenseCategory.toLowerCase());
    }

    const query = expenseSearchQuery.trim().toLowerCase();
    if (query) {
      list = list.filter((e) => {
        const titleMatch = (e.title || '').toLowerCase().includes(query);
        const noteMatch = (e.notes || '').toLowerCase().includes(query);
        const categoryMatch = (e.category || '').toLowerCase().includes(query);
        const payerName = e.paid_by ? (memberMap.get(e.paid_by) || '') : '';
        const payerMatch = payerName.toLowerCase().includes(query);
        const amountMatch = String(e.amount || '').includes(query);
        return titleMatch || noteMatch || categoryMatch || payerMatch || amountMatch;
      });
    }

    return list;
  }, [expenses, paidByFilter, expenseCategory, expenseSearchQuery, memberMap]);

  const currentBalance = overview?.current_user_balance || null;
  const useFamilyView = families.length > 0 && groupByFamily;
  const visibleDebts: Debt[] = tab === 'Overview'
    ? overview?.top_debts || []
    : simplifyDebts
      ? debts.simplified
      : debts.direct;
  const visibleFamilyDebts: FamilyDebt[] = useMemo(() => {
    const list = simplifyDebts ? familyDebts.simplified : familyDebts.direct;
    return tab === 'Overview' ? list.slice(0, 4) : list;
  }, [familyDebts.direct, familyDebts.simplified, simplifyDebts, tab]);

  const familyColorMap = useMemo(() => buildFamilyColorMap(families), [families]);

  const memberFamilyBadgeMap = useMemo(() => {
    const map = new Map<string, { name: string; isHead: boolean; family: GroupFamily; color?: FamilyColorTheme }>();
    for (const fam of families) {
      const color = familyColorMap.get(fam.id);
      for (const fm of fam.members) {
        map.set(fm.user_id, {
          name: fam.name,
          isHead: Boolean(fam.head_user_id && fm.user_id === fam.head_user_id),
          family: fam,
          color,
        });
      }
    }
    return map;
  }, [families, familyColorMap]);

  const toggleFamilyBalanceExpanded = (entityId: string) => {
    void hapticSelection();
    setExpandedFamilyBalances((prev) => ({
      ...prev,
      [entityId]: !prev[entityId],
    }));
  };

  const openSettlement = (debt: Debt) => {
    hapticMedium();
    setSelectedFamilyDebt(null);
    setSelectedDebt(debt);
    setSettleAmount(Number(debt.amount).toFixed(2));
    setSettleNote('');
    setShowSettle(true);
  };

  const openFamilySettlement = (fd: FamilyDebt) => {
    hapticMedium();
    setSelectedDebt(null);
    setSelectedFamilyDebt(fd);
    setSettleAmount(Number(fd.amount).toFixed(2));
    setSettleNote('');
    setShowSettle(true);
  };

  const closeSettlement = () => {
    if (settling) return;
    setShowSettle(false);
    setSelectedDebt(null);
    setSelectedFamilyDebt(null);
    setSettleAmount('');
    setSettleNote('');
  };

  const submitSettlementWithValues = async (amount: number, note: string) => {
    if (!groupId || !selectedDebt) return;
    if (!Number.isFinite(amount) || amount <= 0) {
      const msg = 'Please enter a valid settlement amount.';
      Alert.alert('Invalid amount', msg);
      throw new Error(msg);
    }
    if (amount - Number(selectedDebt.amount) > 0.005) {
      const msg = `Amount cannot exceed the outstanding balance of ${money(selectedDebt.amount, currency)}.`;
      Alert.alert('Invalid amount', msg);
      throw new Error(msg);
    }

    setSettling(true);
    const result = await recordSettlement({
      groupId,
      fromUserId: selectedDebt.from_user_id,
      toUserId: selectedDebt.to_user_id,
      amount,
      note,
    });
    setSettling(false);

    if (result.error) {
      await hapticWarning();
      const friendlyMsg = result.error.message || 'Unable to record payment. Please try again.';
      Alert.alert('Unable to record payment', friendlyMsg);
      throw new Error(friendlyMsg);
    }

    await hapticSuccess();

    // Immediately push new settlement into state so Activity and Overview show it with zero delay
    if (result.data) {
      const newSt: GroupSettlement = {
        ...result.data,
        from_name: result.data.from_name || selectedDebt.from_name || memberMap.get(selectedDebt.from_user_id) || 'Member',
        to_name: result.data.to_name || selectedDebt.to_name || memberMap.get(selectedDebt.to_user_id) || 'Member',
      };
      setSettlements((prev) => [newSt, ...prev.filter((s) => s.id !== newSt.id)]);
    }

    closeSettlement();

    // Clear tabs cache so navigating to Balances or Activity fetches fresh state
    loadedTabsRef.current.delete('Activity');
    loadedTabsRef.current.delete('Balances');
    loadedTabsRef.current.delete('Expenses');

    // Invalidate group overview cache and refresh active overview and history in parallel
    invalidateGroupOverview(groupId);
    await Promise.all([
      loadOverview(true),
      loadFinancial(true),
      loadActivity(true),
    ]);
  };

  const submitFamilySettlementWithValues = async (payload: {
    payerUserId: string;
    amount: number;
    note: string;
  }) => {
    if (!groupId || !selectedFamilyDebt) return;
    if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
      throw new Error('Please enter a valid settlement amount.');
    }
    if (payload.amount - Number(selectedFamilyDebt.amount) > 0.005) {
      throw new Error(
        `Amount cannot exceed the outstanding balance of ${money(selectedFamilyDebt.amount, currency)}.`,
      );
    }

    setSettling(true);
    const result = await recordFamilySettlement({
      groupId,
      fromFamilyId: selectedFamilyDebt.from_family_id || null,
      fromUserId: selectedFamilyDebt.from_is_family ? null : selectedFamilyDebt.from_user_id,
      toFamilyId: selectedFamilyDebt.to_family_id || null,
      toUserId: selectedFamilyDebt.to_is_family ? null : selectedFamilyDebt.to_user_id,
      payerUserId: payload.payerUserId,
      amount: payload.amount,
      note: payload.note,
    });
    setSettling(false);

    if (result.error) {
      await hapticWarning();
      throw new Error(result.error.message || 'Unable to record group settlement.');
    }

    await hapticSuccess();
    if (result.data && result.data.length > 0) {
      const createdIds = new Set(result.data.map((r) => r.id));
      setSettlements((prev) => [...result.data!, ...prev.filter((s) => !createdIds.has(s.id))]);
    }

    closeSettlement();
    loadedTabsRef.current.delete('Activity');
    loadedTabsRef.current.delete('Balances');
    loadedTabsRef.current.delete('Expenses');
    invalidateGroupOverview(groupId);
    await Promise.all([
      loadOverview(true),
      loadFinancial(true),
      loadActivity(true),
    ]);
  };

  const handleCreateFamily = async (payload: FamilyMutationPayload) => {
    if (!groupId) return;
    const res = await createGroupFamily(groupId, payload);
    if (res.error) throw res.error;
    await loadFinancial(true);
    await loadOverview(true);
  };

  const handleUpdateFamily = async (familyId: string, payload: FamilyMutationPayload) => {
    if (!groupId) return;
    const res = await updateGroupFamily(groupId, familyId, payload);
    if (res.error) throw res.error;
    await loadFinancial(true);
    await loadOverview(true);
  };

  const handleDeleteFamily = async (familyId: string) => {
    if (!groupId) return;
    const res = await deleteGroupFamily(groupId, familyId);
    if (res.error) throw res.error;
    await loadFinancial(true);
    await loadOverview(true);
  };

  const handleDeleteBatchSettlement = async () => {
    if (!groupId || !selectedBatchCard?.batchId) return;
    setDeletingBatch(true);
    const res = await deleteSettlementBatch(groupId, selectedBatchCard.batchId);
    setDeletingBatch(false);
    if (res.error) {
      await hapticWarning();
      Alert.alert('Unable to delete', res.error.message || 'Could not delete settlement.');
      return;
    }
    await hapticSuccess();
    const batchId = selectedBatchCard.batchId;
    setSelectedBatchCard(null);
    setSettlements((prev) => prev.filter((s) => s.settlement_batch_id !== batchId));
    loadedTabsRef.current.delete('Balances');
    loadedTabsRef.current.delete('Activity');
    invalidateGroupOverview(groupId);
    await Promise.all([loadOverview(true), loadFinancial(true), loadActivity(true)]);
  };

  const openBudgetModal = () => {
    void hapticSelection();
    setBudgetError(null);
    setBudgetInput(effectiveBudget != null && Number(effectiveBudget) > 0 ? String(Number(effectiveBudget)) : '');
    setShowBudgetModal(true);
  };

  const handleSaveBudget = async (clearTarget = false) => {
    if (!groupId) return;
    setBudgetError(null);
    let nextBudget: number | null = null;
    if (!clearTarget) {
      const clean = budgetInput.trim();
      if (clean) {
        const parsed = Number(clean);
        if (!Number.isFinite(parsed) || parsed < 0) {
          setBudgetError('Enter a valid positive budget limit or leave it blank.');
          return;
        }
        nextBudget = parsed > 0 ? Math.round(parsed * 100) / 100 : null;
      }
    }

    setSavingBudget(true);
    const res = await updateGroupBudget(groupId, nextBudget);
    setSavingBudget(false);
    if (res.error) {
      await hapticWarning();
      setBudgetError(res.error.message || 'Could not update budget limit.');
      return;
    }

    await hapticSuccess();
    setOverview((prev) => (prev ? { ...prev, budget: nextBudget } : prev));
    setTrip((prev) => (prev ? { ...prev, budget: nextBudget } : prev));
    setShowBudgetModal(false);
    void loadOverview(true);
    void loadTrip(true);
  };

  const handleAddMember = async (email: string) => {
    if (!groupId) return;
    const result = await addGroupMember(groupId, email);
    if (result.error) {
      throw result.error;
    }
    await refreshActiveData();
    await loadMembers(true);
  };

  const handleBatchAddMembers = async (names: string[]) => {
    if (!groupId) return;
    const result = await batchAddMembers(groupId, names);
    if (result.error) {
      throw result.error;
    }
    await refreshActiveData();
    await loadMembers(true);
  };

  const handleRemoveMember = (member: GroupMember) => {
    if (!groupId || !member.user_id) return;
    showConfirm({
      title: 'Remove member?',
      message: `Remove ${displayMember(member)} from ${groupName}? Existing expenses remain intact.`,
      confirmText: 'Remove',
      destructive: true,
      onConfirm: async () => {
        const result = await removeGroupMemberFromGroup(groupId, member.id);
        if (result.error) {
          showAlert(
            'Unable to remove member',
            result.error.message || 'Could not remove member. Ensure their outstanding balance is completely settled first.',
          );
          return;
        }
        await refreshActiveData();
      },
    });
  };

  const settlementName = useMemo(
    () => selectedDebt ? `${selectedDebt.from_name} → ${selectedDebt.to_name}` : '',
    [selectedDebt],
  );

  type ActivityTimelineItem =
    | { kind: 'expense'; id: string; timestamp: number; dateStr: string; expense: any }
    | { kind: 'activity'; id: string; timestamp: number; dateStr: string; activity: ExpenseActivityRecord }
    | { kind: 'settlement'; id: string; timestamp: number; dateStr: string; card: GroupedSettlementCard<GroupSettlement> };

  const resolveMemberName = useCallback(
    (uid: string, fallback?: string | null) => fallback || memberMap.get(uid) || 'Member',
    [memberMap],
  );

  const buildMergedTimeline = useCallback(
    (
      expList: any[],
      auditList: ExpenseActivityRecord[],
      settlementList: GroupSettlement[],
      filterMode: 'All' | 'Expenses' | 'Settlements',
    ): ActivityTimelineItem[] => {
      const items: ActivityTimelineItem[] = [];
      const activeExpIds = new Set(expList.map((e) => e.id));

      if (filterMode === 'All' || filterMode === 'Expenses') {
        expList.forEach((exp) => {
          const dateVal = exp.expense_date || exp.created_at;
          const ts = dateVal ? new Date(dateVal).getTime() : 0;
          items.push({
            kind: 'expense',
            id: exp.id,
            timestamp: Number.isNaN(ts) ? 0 : ts,
            dateStr: dateVal || '',
            expense: exp,
          });
        });

        auditList.forEach((act) => {
          const isRedundantCreated =
            act.action === 'created' &&
            Boolean(act.expense_id && activeExpIds.has(act.expense_id));
          if (isRedundantCreated) return;
          const ts = act.created_at ? new Date(act.created_at).getTime() : 0;
          items.push({
            kind: 'activity',
            id: act.id,
            timestamp: Number.isNaN(ts) ? 0 : ts,
            dateStr: act.created_at || '',
            activity: act,
          });
        });
      }

      if (filterMode === 'All' || filterMode === 'Settlements') {
        const groupedCards = groupActivitySettlements(settlementList, resolveMemberName);
        groupedCards.forEach((card) => {
          const ts = card.createdAt ? new Date(card.createdAt).getTime() : 0;
          items.push({
            kind: 'settlement',
            id: card.key,
            timestamp: Number.isNaN(ts) ? 0 : ts,
            dateStr: card.createdAt || '',
            card,
          });
        });
      }

      return items.sort((a, b) => b.timestamp - a.timestamp);
    },
    [resolveMemberName],
  );

  const activityTimeline = useMemo(
    () => buildMergedTimeline(activityExpenses, expenseActivities, settlements, activityFilter),
    [buildMergedTimeline, activityExpenses, expenseActivities, settlements, activityFilter],
  );

  const activityCounts = useMemo(() => {
    const activeExpIds = new Set(activityExpenses.map((e) => e.id));
    const auditCount = expenseActivities.filter(
      (act) => !(act.action === 'created' && act.expense_id && activeExpIds.has(act.expense_id)),
    ).length;
    const expTotal = activityExpenses.length + auditCount;
    const stTotal = groupActivitySettlements(settlements, resolveMemberName).length;
    return { All: expTotal + stTotal, Expenses: expTotal, Settlements: stTotal };
  }, [activityExpenses, expenseActivities, settlements, resolveMemberName]);

  const overviewRecentActivity = useMemo(() => {
    const recentSts = (overview?.recent_settlements && overview.recent_settlements.length > 0)
      ? (overview.recent_settlements as GroupSettlement[])
      : settlements;
    const recentAudits =
      (overview?.recent_activities && overview.recent_activities.length > 0)
        ? overview.recent_activities
        : expenseActivities;
    return buildMergedTimeline(
      overview?.recent_expenses || [],
      recentAudits,
      recentSts,
      'All',
    ).slice(0, 6);
  }, [
    buildMergedTimeline,
    overview?.recent_expenses,
    overview?.recent_activities,
    overview?.recent_settlements,
    expenseActivities,
    settlements,
  ]);

  const renderGroupedSettlementCard = (
    card: GroupedSettlementCard<GroupSettlement>,
    keyPrefix = 'st',
  ) => {
    const settlement = card.primarySettlement;
    const isPayer = card.isBatch
      ? card.legs.some((l) => l.from_user_id === currentUserId || l.paid_by_user_id === currentUserId)
      : settlement.from_user_id === currentUserId;
    const isRecipient = card.isBatch
      ? card.legs.some((l) => l.to_user_id === currentUserId)
      : settlement.to_user_id === currentUserId;

    let title = `${card.fromLabel} paid ${card.toLabel}`;
    if (card.isBatch && card.paidByLabel) {
      title = `${card.paidByLabel} settled ${card.fromLabel} → ${card.toLabel}`;
    } else if (!card.isBatch) {
      if (isPayer && isRecipient) title = 'Self payment';
      else if (isPayer) title = `You paid ${card.toLabel}`;
      else if (isRecipient) title = `${card.fromLabel} paid you`;
    }

    const dateLabel = formatActivityDate(card.createdAt);
    const batchSummary = card.isBatch
      ? card.legs
          .map((leg) => `${leg.from_name || resolveMemberName(leg.from_user_id)} ${money(leg.amount, currency)}`)
          .join(' • ')
      : '';

    return (
      <Pressable
        key={`${keyPrefix}-${card.key}`}
        style={styles.settlementTimelineCard}
        onPress={() => {
          if (card.isBatch) {
            setSelectedBatchCard(card);
          } else {
            navigation.navigate('SettlementDetails', {
              groupId,
              settlementId: settlement.id,
            });
          }
        }}
      >
        <View style={[styles.settlementIconBox, card.isBatch && styles.batchSettlementIconBox]}>
          <Ionicons name={card.isBatch ? 'people' : 'swap-horizontal'} size={20} color="#10B981" />
        </View>
        <View style={styles.flexOne}>
          <View style={styles.settlementHeaderRow}>
            <Text style={styles.settlementTitle} numberOfLines={1}>
              {title}
            </Text>
            <View style={styles.settlementBadge}>
              <Text style={styles.settlementBadgeText}>
                {card.isBatch ? 'GROUP SETTLED' : 'SETTLED'}
              </Text>
            </View>
          </View>
          <View style={styles.settlementMetaRow}>
            <Text style={styles.settlementDate}>{dateLabel}</Text>
            {Boolean(card.note) && (
              <Text style={styles.settlementNote} numberOfLines={1}>
                {' '}• {card.note}
              </Text>
            )}
          </View>
          {Boolean(batchSummary) && (
            <Text style={styles.batchBreakdownMeta} numberOfLines={1}>
              {batchSummary}
            </Text>
          )}
        </View>
        <View style={styles.settlementAmountBox}>
          <Text
            style={[
              styles.settlementAmount,
              isRecipient && styles.settlementAmountPositive,
              isPayer && styles.settlementAmountNegative,
            ]}
          >
            {isRecipient ? `+${money(card.totalAmount, currency)}` : money(card.totalAmount, currency)}
          </Text>
          <Ionicons name="chevron-forward" size={13} color="#64748B" style={{ alignSelf: 'flex-end', marginTop: 3 }} />
        </View>
      </Pressable>
    );
  };

  const renderDebtCards = (emptyTitle: string) => {
    if (useFamilyView) {
      if (visibleFamilyDebts.length === 0) {
        return (
          <View style={styles.emptyCard}>
            <Ionicons name="checkmark-circle-outline" size={30} color="#00E5FF" />
            <Text style={styles.emptyCardTitle}>{emptyTitle}</Text>
          </View>
        );
      }
      return visibleFamilyDebts.map((fd) => {
        const summaryText = fd.from_is_family || fd.from_members.length > 1
          ? formatFamilyBreakdownSummary(fd.from_members, currency)
          : '';
        const fromFamColor = fd.from_family_id ? familyColorMap.get(fd.from_family_id) : undefined;
        return (
          <View
            key={`${fd.from_entity_id}-${fd.to_entity_id}`}
            style={[
              styles.debtCard,
              fromFamColor ? { borderColor: fromFamColor.border } : null,
            ]}
          >
            <View style={styles.debtInfo}>
              <View style={styles.familyDebtTitleRow}>
                {fd.from_is_family && (
                  <Ionicons name="people" size={13} color={fromFamColor?.accent || '#C084FC'} />
                )}
                <Text style={styles.debtNames} numberOfLines={1}>
                  {fd.from_name} → {fd.to_name}
                </Text>
              </View>
              <Text style={styles.debtAmount}>{money(fd.amount, currency)}</Text>
              {summaryText ? (
                <Text style={styles.debtBreakdownText} numberOfLines={2}>
                  {summaryText}
                </Text>
              ) : null}
            </View>
            {canWriteMoney && (
              <Pressable style={styles.smallButton} onPress={() => openFamilySettlement(fd)}>
                <Text style={styles.smallButtonText}>Settle Up</Text>
              </Pressable>
            )}
          </View>
        );
      });
    }

    if (visibleDebts.length === 0) {
      return (
        <View style={styles.emptyCard}>
          <Ionicons name="checkmark-circle-outline" size={30} color="#00E5FF" />
          <Text style={styles.emptyCardTitle}>{emptyTitle}</Text>
        </View>
      );
    }

    return visibleDebts.map((debt) => (
      <View key={`${debt.from_user_id}-${debt.to_user_id}`} style={styles.debtCard}>
        <View style={styles.debtInfo}>
          <Text style={styles.debtNames}>{debt.from_name} → {debt.to_name}</Text>
          <Text style={styles.debtAmount}>{money(debt.amount, currency)}</Text>
        </View>
        {canWriteMoney && (
          <Pressable style={styles.smallButton} onPress={() => openSettlement(debt)}>
            <Text style={styles.smallButtonText}>Settle Up</Text>
          </Pressable>
        )}
      </View>
    ));
  };

  if (!groupId) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>Group unavailable</Text>
        </View>

    </SafeAreaView>
    );
  }

  return (
    <>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <StatusBar barStyle="light-content" backgroundColor="#06090F" />
        <View style={styles.container}>
          <View style={styles.header}>
            <Pressable style={styles.headerButton} onPress={() => navigation.goBack()} hitSlop={10}>
              <Ionicons name="arrow-back" size={23} color="#FFFFFF" />
            </Pressable>
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle} numberOfLines={1}>{groupName}</Text>
              <Text style={styles.headerSubtitle}>{currency} • {role}</Text>
            </View>
            <View style={styles.headerActions}>
              <Pressable
                style={styles.headerButton}
                onPress={() => {
                  hapticSelection();
                  setShowExportModal(true);
                }}
                hitSlop={10}
                accessibilityLabel="Export Statement"
              >
                <Ionicons name="download-outline" size={20} color="#00E5FF" />
              </Pressable>
              {Platform.OS === 'web' && (
                <Pressable
                  style={[styles.headerButton, refreshing && styles.disabledButton]}
                  onPress={() => void handleRefresh()}
                  disabled={refreshing}
                  hitSlop={10}
                >
                  <Ionicons name="refresh" size={20} color={refreshing ? '#64748B' : '#00E5FF'} />
                </Pressable>
              )}
              <Pressable
                style={styles.headerButton}
                onPress={() => navigation.navigate('GroupSettings', { groupId, groupName })}
                hitSlop={10}
              >
                <Ionicons name="settings-outline" size={21} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>

          <OfflineStatusBar />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} bounces={false} style={styles.tabsContainer} contentContainerStyle={styles.tabs}>
            {([
              ['Overview', 'home-outline'],
              ...(overview?.type === 'Trip' ? [['Journey', 'map-outline']] : []),
              ['Checklist', 'checkbox-outline'],
              ['Expenses', 'receipt-outline'],
              ['Balances', 'cash-outline'],
              ['Members', 'people-outline'],
              ['Activity', 'time-outline'],
            ] as Array<[Tab, keyof typeof Ionicons.glyphMap]>).map(([item, icon], index, items) => (
              <Pressable
                key={item}
                style={[styles.tab, index < items.length - 1 && styles.tabSpacing, tab === item && styles.tabActive]}
                onPress={() => {
                  hapticSelection();
                  setTab(item);
                }}
              >
                <Ionicons name={icon} size={15} color={tab === item ? '#00E5FF' : '#94A3B8'} />
                <Text style={[styles.tabText, tab === item && styles.tabTextActive]}>{item}</Text>
              </Pressable>
            ))}
          </ScrollView>

          <UniversalScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            refreshing={refreshing}
            onRefresh={handleRefresh}
            refreshTintColor="#00E5FF"
          >
            {tab === 'Journey' && (
              <>
                <View style={styles.journeyHero}>
                  <View style={styles.journeyHeroIcon}>
                    <Ionicons name="map-outline" size={24} color="#00E5FF" />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={styles.journeyEyebrow}>TRIP PLANNING</Text>
                    <Text style={styles.journeyTitle}>Plan the road, keep spending separate</Text>
                    <Text style={styles.journeySubtitle}>
                      Journey planning is optional. You can add expenses anytime, even without setting up a journey.
                    </Text>
                  </View>
                </View>

                {tripLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color="#00E5FF" />
                    <Text style={styles.emptyCardTitle}>Loading journey…</Text>
                  </View>
                ) : !trip ? (
                  <View style={styles.emptyCard}>
                    <View style={styles.journeyEmptyIcon}>
                      <Ionicons name="map-outline" size={27} color="#00E5FF" />
                    </View>
                    <Text style={styles.emptyCardTitle}>Journey is not set up yet</Text>
                    <Text style={styles.emptyCardText}>
                      Add dates and stops when you are ready. Your group's Expenses tab remains available independently.
                    </Text>
                    <Pressable
                      style={styles.primaryJourneyButton}
                      onPress={() => navigation.navigate('TripDetails', { groupId, groupName })}
                    >
                      <Ionicons name="sparkles-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.primaryJourneyButtonText}>Set up Journey</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <View style={styles.journeySummaryCard}>
                      <View style={styles.journeySummaryTop}>
                        <View style={styles.flexOne}>
                          <Text style={styles.journeySummaryTitle}>Journey plan</Text>
                          <Text style={styles.journeySummaryMeta}>
                            {trip.start_date && trip.end_date
                              ? `${formatTripDate(trip.start_date)} → ${formatTripDate(trip.end_date)}`
                              : trip.start_date
                                ? `Starts ${formatTripDate(trip.start_date)}`
                                : 'Dates not set'}
                          </Text>
                        </View>
                        <View style={styles.tripPill}>
                          <Ionicons name="airplane-outline" size={13} color="#FFFFFF" />
                          <Text style={styles.tripPillText}>Trip</Text>
                        </View>
                      </View>

                      <View style={styles.journeyStatsRow}>
                        <View style={styles.journeyStat}>
                          <Text style={styles.journeyStatValue}>{getTripDayCount(trip) ?? '—'}</Text>
                          <Text style={styles.journeyStatLabel}>days</Text>
                        </View>
                        <View style={styles.journeyStat}>
                          <Text style={styles.journeyStatValue}>{trip.stops.length}</Text>
                          <Text style={styles.journeyStatLabel}>stops</Text>
                        </View>
                        <View style={styles.journeyStat}>
                          <Text style={styles.journeyStatValue}>
                            {trip.stops.filter((stop) => stop.latitude != null && stop.longitude != null).length}
                          </Text>
                          <Text style={styles.journeyStatLabel}>mapped</Text>
                        </View>
                      </View>

                      {!!trip.notes?.trim() && (
                        <View style={styles.tripNoteBox}>
                          <Ionicons name="document-text-outline" size={16} color="#64748B" />
                          <Text style={styles.tripNoteText}>{trip.notes.trim()}</Text>
                        </View>
                      )}

                      <View style={{ marginTop: 12 }}>
                        <BudgetMeterCard
                          budget={effectiveBudget}
                          spent={totalGroupSpend}
                          currency={currency}
                          label="Trip Budget Plan"
                          canEdit={canEditBudget}
                          onPressEdit={openBudgetModal}
                        />
                      </View>
                    </View>

                    <View style={styles.journeyActionsRow}>
                      <Pressable
                        style={styles.primaryJourneyButtonFlex}
                        onPress={() => navigation.navigate('TripDetails', { groupId, groupName })}
                      >
                        <Ionicons name="create-outline" size={17} color="#FFFFFF" />
                        <Text style={styles.primaryJourneyButtonText}>Plan itinerary</Text>
                      </Pressable>
                      <Pressable
                        style={styles.secondaryJourneyButtonFlex}
                        onPress={() => navigation.navigate('TripMap', { groupId, groupName })}
                      >
                        <Ionicons name="map-outline" size={17} color="#CBD5E1" />
                        <Text style={styles.secondaryJourneyButtonText}>Open map</Text>
                      </Pressable>
                    </View>

                    <View style={styles.sectionHeader}>
                      <View>
                        <Text style={styles.sectionTitle}>Upcoming itinerary</Text>
                        <Text style={styles.sectionSubtitle}>Stops grouped by journey day</Text>
                      </View>
                      <Pressable onPress={() => setTab('Expenses')}>
                        <Text style={styles.linkText}>View expenses</Text>
                      </Pressable>
                    </View>

                    {trip.stops.length === 0 ? (
                      <View style={styles.emptyCard}>
                        <Ionicons name="location-outline" size={28} color="#64748B" />
                        <Text style={styles.emptyCardTitle}>No stops yet</Text>
                        <Text style={styles.emptyCardText}>Add your starting point, stays and destination in the Journey planner.</Text>
                      </View>
                    ) : (
                      <View>
                        {(() => {
                          const allDays = Array.from(new Set(trip.stops.map((stop) => stop.day_number))).sort((a, b) => a - b);
                          const visibleDays = showAllDays ? allDays : allDays.slice(0, 3);
                          const hasMoreDays = allDays.length > 3;

                          return (
                            <>
                              {visibleDays.map((dayNumber) => {
                                const dayStops = trip.stops
                                  .filter((stop) => stop.day_number === dayNumber)
                                  .sort((a, b) => a.sequence - b.sequence);
                                const isExpanded = !!expandedDays[dayNumber];
                                const visibleStops = isExpanded ? dayStops : dayStops.slice(0, 3);
                                const hasMoreStops = dayStops.length > 3;

                                return (
                                  <View key={`day-${dayNumber}`} style={styles.dayPreviewCard}>
                                    <View style={styles.dayPreviewHeaderRow}>
                                      <View>
                                        <Text style={styles.dayPreviewTitle}>{`Day ${dayNumber}`}</Text>
                                        <Text style={styles.dayPreviewDate}>
                                          {trip.start_date ? formatTripDate(addDaysIso(trip.start_date, dayNumber - 1)) : 'Date not set'}
                                        </Text>
                                      </View>
                                      <View style={styles.dayPreviewBadge}>
                                        <Text style={styles.dayPreviewBadgeText}>
                                          {dayStops.length} {dayStops.length === 1 ? 'place' : 'places'}
                                        </Text>
                                      </View>
                                    </View>

                                    {visibleStops.map((stop, stopIndex) => (
                                      <View key={stop.id} style={styles.dayPreviewStop}>
                                        <View style={styles.dayPreviewDot}>
                                          <Text style={styles.dayPreviewDotText}>{stopIndex + 1}</Text>
                                        </View>
                                        <View style={styles.flexOne}>
                                          <Text style={styles.dayPreviewStopName}>{stop.name}</Text>
                                          <Text style={styles.dayPreviewStopMeta}>
                                            {stop.label || stop.stop_type}
                                          </Text>
                                        </View>
                                      </View>
                                    ))}

                                    {hasMoreStops && (
                                      <Pressable
                                        style={styles.expandStopsPill}
                                        onPress={() => toggleDayExpanded(dayNumber)}
                                      >
                                        <Text style={styles.expandStopsText}>
                                          {isExpanded ? 'Show less' : `+${dayStops.length - 3} more places`}
                                        </Text>
                                        <Ionicons
                                          name={isExpanded ? 'chevron-up' : 'chevron-down'}
                                          size={13}
                                          color="#00E5FF"
                                        />
                                      </Pressable>
                                    )}
                                  </View>
                                );
                              })}

                              {hasMoreDays && (
                                <Pressable
                                  style={styles.expandDaysButton}
                                  onPress={() => setShowAllDays((prev) => !prev)}
                                >
                                  <Ionicons
                                    name={showAllDays ? 'chevron-up' : 'chevron-down'}
                                    size={15}
                                    color="#00E5FF"
                                  />
                                  <Text style={styles.expandDaysText}>
                                    {showAllDays
                                      ? 'Show fewer days'
                                      : `Show all ${allDays.length} days (+${allDays.length - 3} more)`}
                                  </Text>
                                </Pressable>
                              )}
                            </>
                          );
                        })()}
                      </View>
                    )}

                    <Pressable style={styles.expensesShortcutCard} onPress={() => setTab('Expenses')}>
                      <View style={styles.expensesShortcutIcon}>
                        <Ionicons name="receipt-outline" size={20} color="#00E5FF" />
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.expensesShortcutTitle}>Trip expenses live with the group</Text>
                        <Text style={styles.expensesShortcutSubtitle}>Record costs without requiring a journey plan.</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color="#64748B" />
                    </Pressable>
                  </>
                )}
              </>
            )}

            {tab === 'Overview' && (
              <>
                <View style={styles.heroCard}>
                  <Text style={styles.heroLabel}>Your balance</Text>
                  {overview ? (
                    <Text style={styles.heroAmount}>{money(currentBalance?.net_balance || 0, currency)}</Text>
                  ) : (
                    <ActivityIndicator size="small" color="#00E5FF" style={styles.heroLoader} />
                  )}
                  <Text style={styles.heroHint}>
                    {overview && currentBalance
                      ? Number(currentBalance.net_balance) > 0.005
                        ? 'You are owed'
                        : Number(currentBalance.net_balance) < -0.005
                          ? 'You owe'
                          : 'You are settled'
                      : overview ? 'No balance yet' : 'Loading your balance…'}
                  </Text>
                </View>

                <View style={styles.statRow}>
                  <View style={styles.statCard}>
                    <Text style={styles.statLabel}>Paid</Text>
                    <Text style={styles.statValue}>{overview ? money(currentBalance?.total_paid || 0, currency) : '—'}</Text>
                  </View>
                  <View style={styles.statCard}>
                    <Text style={styles.statLabel}>Your share</Text>
                    <Text style={styles.statValue}>{overview ? money(currentBalance?.total_owed || 0, currency) : '—'}</Text>
                  </View>
                </View>

                <BudgetMeterCard
                  budget={effectiveBudget}
                  spent={totalGroupSpend}
                  currency={currency}
                  label="Group Budget Plan"
                  canEdit={canEditBudget}
                  onPressEdit={openBudgetModal}
                />

                <View style={styles.sectionHeader}>
                  <View>
                    <View style={styles.sectionTitleWithTag}>
                      <Text style={styles.sectionTitle}>You need to settle</Text>
                      {useFamilyView && (
                        <View style={styles.familyModeTag}>
                          <Ionicons name="people" size={10} color="#C084FC" />
                          <Text style={styles.familyModeTagText}>By Group</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.sectionSubtitle}>
                      {(useFamilyView ? visibleFamilyDebts : visibleDebts).length} outstanding relationship{(useFamilyView ? visibleFamilyDebts : visibleDebts).length === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <Pressable onPress={() => setTab('Balances')}><Text style={styles.linkText}>View all</Text></Pressable>
                </View>

                {!overview ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color="#00E5FF" />
                    <Text style={styles.emptyCardTitle}>Loading balances…</Text>
                  </View>
                ) : renderDebtCards('Everyone is settled')}

                <View style={styles.sectionHeader}>
                  <View>
                    <Text style={styles.sectionTitle}>Recent activity</Text>
                    <Text style={styles.sectionSubtitle}>Latest in this group</Text>
                  </View>
                  <Pressable onPress={() => setTab('Activity')}><Text style={styles.linkText}>View all activity</Text></Pressable>
                </View>

                {!overview ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color="#00E5FF" />
                    <Text style={styles.emptyCardTitle}>Loading recent activity…</Text>
                  </View>
                ) : overviewRecentActivity.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="receipt-outline" size={28} color="#64748B" />
                    <Text style={styles.emptyCardTitle}>No activity yet</Text>
                  </View>
                ) : overviewRecentActivity.map((item) => {
                  if (item.kind === 'expense') {
                    const expense = item.expense;
                    const payerName = expense.paid_by === currentUserId
                      ? 'You'
                      : (expense.paid_by ? memberMap.get(expense.paid_by) : null);
                    return (
                      <ExpenseCard
                        key={`overview-expense-${expense.id}`}
                        expense={{ ...expense, category: expense.category as ExpenseCategory }}
                        currency={currency}
                        payerName={payerName}
                      />
                    );
                  }
                  if (item.kind === 'activity') {
                    return (
                      <ExpenseActivityCard
                        key={`overview-act-${item.activity.id}`}
                        activity={item.activity}
                        currency={currency}
                        dateLabel={formatActivityDate(item.activity.created_at)}
                        onPress={
                          item.activity.action !== 'deleted' && item.activity.expense_id
                            ? () =>
                                navigation.navigate('ExpenseDetails', {
                                  expenseId: item.activity.expense_id,
                                  groupId,
                                })
                            : undefined
                        }
                      />
                    );
                  }
                  return renderGroupedSettlementCard(item.card, 'overview-st');
                })}
              </>
            )}

            {tab === 'Checklist' && (
              <ChecklistView
                groupId={groupId}
                members={members}
                currentUserId={currentUserId}
                groupType={overview?.type}
              />
            )}

            {tab === 'Expenses' && (
              <>
                <View style={styles.sectionHeader}>
                  <View>
                    <Text style={styles.sectionTitle}>Expenses</Text>
                    <Text style={styles.sectionSubtitle}>
                      {visibleExpenses.length} {visibleExpenses.length === 1 ? 'expense' : 'expenses'} • {money(categoryAnalytics.total, currency)}
                    </Text>
                  </View>
                  <Pressable
                    style={[styles.analyticsToggleBtn, showCategoryAnalytics && styles.analyticsToggleBtnActive]}
                    onPress={() => setShowCategoryAnalytics((prev) => !prev)}
                  >
                    <Ionicons
                      name={showCategoryAnalytics ? 'pie-chart' : 'pie-chart-outline'}
                      size={14}
                      color={showCategoryAnalytics ? '#06090F' : '#00E5FF'}
                    />
                    <Text style={[styles.analyticsToggleText, showCategoryAnalytics && styles.analyticsToggleTextActive]}>
                      {showCategoryAnalytics ? 'Hide Chart' : 'Analytics'}
                    </Text>
                  </Pressable>
                </View>

                {/* Live Expense Search Bar */}
                <View style={styles.expenseSearchBar}>
                  <Ionicons name="search" size={15} color="#64748B" style={styles.expenseSearchIcon} />
                  <TextInput
                    value={expenseSearchQuery}
                    onChangeText={setExpenseSearchQuery}
                    placeholder="Search by title, note, payer or amount..."
                    placeholderTextColor="#64748B"
                    style={styles.expenseSearchInput}
                    returnKeyType="search"
                  />
                  {Boolean(expenseSearchQuery) && (
                    <Pressable hitSlop={8} onPress={() => setExpenseSearchQuery('')} style={styles.expenseSearchClear}>
                      <Ionicons name="close-circle" size={16} color="#94A3B8" />
                    </Pressable>
                  )}
                </View>

                {/* Visual Spending Analytics Card */}
                {showCategoryAnalytics && categoryAnalytics.total > 0 && (
                  <View style={styles.analyticsCard}>
                    <View style={styles.analyticsHeaderRow}>
                      <View>
                        <Text style={styles.analyticsTitle}>Spending by Category</Text>
                        <Text style={styles.analyticsSubtitle}>
                          {money(categoryAnalytics.total, currency)} across {expenses.length} group expenses
                        </Text>
                      </View>
                      <Pressable hitSlop={8} onPress={() => setShowCategoryAnalytics(false)}>
                        <Ionicons name="close" size={18} color="#64748B" />
                      </Pressable>
                    </View>

                    {/* Segmented multi-color proportion bar */}
                    <View style={styles.stackedBarWrap}>
                      {categoryAnalytics.items.map((item, idx) => (
                        <View
                          key={item.category}
                          style={[
                            styles.stackedBarSegment,
                            {
                              flex: Math.max(0.01, item.amount),
                              backgroundColor: getCategoryColor(item.category, idx),
                            },
                          ]}
                        />
                      ))}
                    </View>

                    {/* Category Breakdown Rows */}
                    <View style={styles.analyticsGrid}>
                      {categoryAnalytics.items.map((item, idx) => {
                        const color = getCategoryColor(item.category, idx);
                        const isFiltered = expenseCategory === item.category;
                        return (
                          <Pressable
                            key={item.category}
                            style={[styles.analyticsRow, isFiltered && styles.analyticsRowFiltered]}
                            onPress={() => setExpenseCategory(isFiltered ? 'All' : item.category as ExpenseCategory)}
                          >
                            <View style={[styles.analyticsIconBox, { backgroundColor: `${color}18`, borderColor: `${color}35` }]}>
                              <Ionicons name={EXPENSE_CATEGORY_ICONS[item.category as ExpenseCategory] || 'receipt-outline'} size={13} color={color} />
                            </View>
                            <View style={styles.flexOne}>
                              <Text style={styles.analyticsCatName}>{item.category}</Text>
                              <Text style={styles.analyticsPercentage}>{item.percentage}%</Text>
                            </View>
                            <Text style={styles.analyticsAmount}>{money(item.amount, currency)}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )}

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  <Pressable
                    style={[styles.filterChip, expenseScope === 'all' && !paidByFilter && styles.filterChipActive]}
                    onPress={() => {
                      setExpenseScope('all');
                      setPaidByFilter(null);
                    }}
                  >
                    <Text style={[styles.filterChipText, expenseScope === 'all' && !paidByFilter && styles.filterChipTextActive]}>
                      All group
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[styles.filterChip, expenseScope === 'mine' && !paidByFilter && styles.filterChipActive]}
                    onPress={() => {
                      setExpenseScope('mine');
                      setPaidByFilter(null);
                    }}
                  >
                    <Text style={[styles.filterChipText, expenseScope === 'mine' && !paidByFilter && styles.filterChipTextActive]}>
                      Mine
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.filterChip,
                      Boolean(paidByFilter) && styles.filterChipActive,
                    ]}
                    onPress={() => {
                      if (members.length === 0) {
                        void loadMembers(true);
                      }
                      setShowPaidByModal(true);
                    }}
                  >
                    <Ionicons
                      name="wallet-outline"
                      size={13}
                      color={Boolean(paidByFilter) ? '#FFFFFF' : '#94A3B8'}
                    />
                    <Text
                      style={[
                        styles.filterChipText,
                        Boolean(paidByFilter) && styles.filterChipTextActive,
                      ]}
                    >
                      {paidByFilter
                        ? ` Paid by: ${paidByFilter === currentUserId ? 'You' : (memberMap.get(paidByFilter) || 'Member')} ▾`
                        : ' Paid by ▾'}
                    </Text>
                    {Boolean(paidByFilter) && (
                      <Pressable
                        hitSlop={8}
                        onPress={(e) => {
                          e.stopPropagation?.();
                          setPaidByFilter(null);
                        }}
                        style={{ marginLeft: 6 }}
                      >
                        <Ionicons name="close-circle" size={14} color="#FFFFFF" />
                      </Pressable>
                    )}
                  </Pressable>
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  <Pressable style={[styles.filterChip, expenseCategory === 'All' && styles.filterChipActive]} onPress={() => setExpenseCategory('All')}>
                    <Text style={[styles.filterChipText, expenseCategory === 'All' && styles.filterChipTextActive]}>All</Text>
                  </Pressable>
                  {EXPENSE_CATEGORIES.map((item) => (
                    <Pressable key={item} style={[styles.filterChip, expenseCategory === item && styles.filterChipActive]} onPress={() => setExpenseCategory(item)}>
                      <Ionicons name={EXPENSE_CATEGORY_ICONS[item]} size={13} color={expenseCategory === item ? '#FFFFFF' : '#94A3B8'} />
                      <Text style={[styles.filterChipText, expenseCategory === item && styles.filterChipTextActive]}> {item}</Text>
                    </Pressable>
                  ))}
                </ScrollView>

                {/* Active filter status pill */}
                {(Boolean(expenseSearchQuery) || Boolean(paidByFilter) || expenseCategory !== 'All') && (
                  <View style={styles.activeFilterNotice}>
                    <Text style={styles.activeFilterNoticeText}>
                      Showing {visibleExpenses.length} of {expenses.length} expenses
                    </Text>
                    <Pressable
                      onPress={() => {
                        setExpenseSearchQuery('');
                        setPaidByFilter(null);
                        setExpenseCategory('All');
                      }}
                    >
                      <Text style={styles.activeFilterResetText}>Reset filters</Text>
                    </Pressable>
                  </View>
                )}

                {loading && expenses.length === 0 ? (
                  <View style={styles.skeletonContainer}>
                    <SkeletonLoader height={72} borderRadius={16} style={{ marginBottom: 10 }} />
                    <SkeletonLoader height={72} borderRadius={16} style={{ marginBottom: 10 }} />
                    <SkeletonLoader height={72} borderRadius={16} style={{ marginBottom: 10 }} />
                  </View>
                ) : visibleExpenses.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="receipt-outline" size={30} color="#64748B" />
                    <Text style={styles.emptyCardTitle}>
                      {expenseSearchQuery.trim()
                        ? `No expenses matching "${expenseSearchQuery.trim()}"`
                        : 'No expenses found'}
                    </Text>
                    {expenseSearchQuery.trim() && (
                      <Pressable style={styles.clearSearchBtn} onPress={() => setExpenseSearchQuery('')}>
                        <Text style={styles.clearSearchBtnText}>Clear search</Text>
                      </Pressable>
                    )}
                  </View>
                ) : (
                  visibleExpenses.map((expense) => {
                    const payerName = expense.paid_by === currentUserId
                      ? 'You'
                      : (expense.paid_by ? memberMap.get(expense.paid_by) : null);
                    return (
                      <ExpenseCard
                        key={expense.id}
                        expense={expense}
                        currency={currency}
                        payerName={payerName}
                      />
                    );
                  })
                )}
              </>
            )}

            {tab === 'Balances' && (
              <>
                <View style={styles.balanceModeCard}>
                  <View style={styles.balanceModeText}><Text style={styles.sectionTitle}>Simplify Debts</Text><Text style={styles.sectionSubtitle}>{simplifyDebts ? 'Show the minimum set of payments' : 'Show direct payer-to-member relationships'}</Text></View>
                  <Switch value={simplifyDebts} onValueChange={setSimplifyDebts} trackColor={{ false: '#334155', true: '#00E5FF' }} thumbColor="#FFFFFF" />
                </View>

                {families.length > 0 ? (
                  <View style={styles.balanceModeCard}>
                    <View style={styles.balanceModeText}>
                      <View style={styles.sectionTitleWithTag}>
                        <Text style={styles.sectionTitle}>Group by Member Group</Text>
                        <View style={styles.familyModeTag}>
                          <Text style={styles.familyModeTagText}>{families.length} {families.length === 1 ? 'group' : 'groups'}</Text>
                        </View>
                      </View>
                      <Text style={styles.sectionSubtitle}>
                        {groupByFamily
                          ? 'Combine member group totals so 1 person settles for everyone in that group'
                          : 'Viewing individual member balances'}
                      </Text>
                    </View>
                    <Switch
                      value={groupByFamily}
                      onValueChange={(v) => {
                        void hapticSelection();
                        setGroupByFamily(v);
                      }}
                      trackColor={{ false: '#334155', true: '#A855F7' }}
                      thumbColor="#FFFFFF"
                    />
                  </View>
                ) : (
                  <Pressable
                    style={styles.optionalFamilyBanner}
                    onPress={() => {
                      setEditingFamily(null);
                      setShowManageFamily(true);
                    }}
                  >
                    <View style={styles.optionalFamilyIcon}>
                      <Ionicons name="people-outline" size={16} color="#C084FC" />
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.optionalFamilyTitle}>Want combined settlements? Group members</Text>
                      <Text style={styles.optionalFamilySubtitle}>
                        Keep splitting per person, then optionally combine balances into groups to pay in 1 transfer.
                      </Text>
                    </View>
                    <Text style={styles.optionalFamilyCta}>Setup</Text>
                  </Pressable>
                )}

                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>
                    {useFamilyView ? 'Group & member balances' : 'Member balances'}
                  </Text>
                  {families.length > 0 && (
                    <Pressable
                      onPress={() => {
                        setEditingFamily(null);
                        setShowManageFamily(true);
                      }}
                    >
                      <Text style={styles.linkText}>Manage groups</Text>
                    </Pressable>
                  )}
                </View>

                <View style={styles.balanceList}>
                  {useFamilyView ? (
                    familyBalances.map((fb) => {
                      const net = Number(fb.net_balance);
                      const isExpanded = Boolean(expandedFamilyBalances[fb.entity_id]);
                      const netText = Math.abs(net) < 0.005 ? 'Settled' : net > 0 ? `+${net.toFixed(2)}` : net.toFixed(2);
                      const famColor = fb.is_family && fb.family_id ? familyColorMap.get(fb.family_id) : undefined;
                      return (
                        <View
                          key={fb.entity_id}
                          style={[
                            styles.balanceCard,
                            styles.familyBalanceCard,
                            famColor ? { borderColor: famColor.border } : null,
                          ]}
                        >
                          <Pressable
                            style={styles.familyBalanceHeader}
                            onPress={() => fb.is_family && toggleFamilyBalanceExpanded(fb.entity_id)}
                            disabled={!fb.is_family}
                          >
                            <View style={styles.balanceIdentity}>
                              <View
                                style={[
                                  styles.avatar,
                                  fb.is_family && styles.familyAvatar,
                                  famColor ? { backgroundColor: famColor.bg } : null,
                                ]}
                              >
                                {fb.is_family ? (
                                  <Ionicons name="people" size={16} color={famColor?.accent || '#C084FC'} />
                                ) : (
                                  <Text style={styles.avatarText}>{(fb.name || 'M').charAt(0).toUpperCase()}</Text>
                                )}
                              </View>
                              <View style={styles.flexOne}>
                                <View style={styles.familyBalanceNameRow}>
                                  <Text style={styles.balanceName} numberOfLines={1}>{fb.name}</Text>
                                  {fb.is_family && (
                                    <Text style={styles.familyMemberCount}>({fb.members.length})</Text>
                                  )}
                                </View>
                                <Text style={styles.balanceMeta}>
                                  Paid {money(fb.total_paid, currency)} • Share {money(fb.total_owed, currency)}
                                </Text>
                              </View>
                            </View>
                            <View style={styles.familyBalanceRight}>
                              <Text style={[styles.balanceNet, net > 0.005 ? styles.positive : net < -0.005 ? styles.negative : styles.settled]}>
                                {netText}
                              </Text>
                              {fb.is_family && (
                                <Ionicons
                                  name={isExpanded ? 'chevron-up' : 'chevron-down'}
                                  size={14}
                                  color="#64748B"
                                />
                              )}
                            </View>
                          </Pressable>

                          {fb.is_family && isExpanded && (
                            <View style={styles.familyNestedMembers}>
                              {fb.members.map((m) => {
                                const mNet = Number(m.net_balance);
                                return (
                                  <View key={m.user_id} style={styles.familyNestedRow}>
                                    <View style={styles.flexOne}>
                                      <Text style={styles.familyNestedName}>
                                        {m.name}{m.user_id === fb.head_user_id ? ' (Lead)' : ''}
                                      </Text>
                                      <Text style={styles.familyNestedMeta}>
                                        Paid {money(m.total_paid, currency)} • Share {money(m.total_owed, currency)}
                                      </Text>
                                    </View>
                                    <Text
                                      style={[
                                        styles.familyNestedNet,
                                        mNet > 0.005 ? styles.positive : mNet < -0.005 ? styles.negative : styles.settled,
                                      ]}
                                    >
                                      {Math.abs(mNet) < 0.005 ? 'Settled' : mNet > 0 ? `+${mNet.toFixed(2)}` : mNet.toFixed(2)}
                                    </Text>
                                  </View>
                                );
                              })}
                            </View>
                          )}
                        </View>
                      );
                    })
                  ) : (
                    balances.map((balance) => {
                      const net = Number(balance.net_balance);
                      return (
                        <View key={balance.user_id} style={styles.balanceCard}>
                          <View style={styles.balanceIdentity}>
                            <View style={styles.avatar}><Text style={styles.avatarText}>{(balance.full_name || 'M').charAt(0).toUpperCase()}</Text></View>
                            <View style={styles.flexOne}>
                              <Text style={styles.balanceName} numberOfLines={1}>{balance.full_name || 'Member'}</Text>
                              <Text style={styles.balanceMeta}>Paid {money(balance.total_paid, currency)} • Share {money(balance.total_owed, currency)}</Text>
                            </View>
                          </View>
                          <Text style={[styles.balanceNet, net > 0.005 ? styles.positive : net < -0.005 ? styles.negative : styles.settled]}>{displayBalance(balance)}</Text>
                        </View>
                      );
                    })
                  )}
                </View>

                <View style={styles.sectionHeader}>
                  <View>
                    <Text style={styles.sectionTitle}>Who owes whom</Text>
                    <Text style={styles.sectionSubtitle}>
                      {(useFamilyView ? visibleFamilyDebts : visibleDebts).length} relationship{(useFamilyView ? visibleFamilyDebts : visibleDebts).length === 1 ? '' : 's'}
                    </Text>
                  </View>
                </View>
                {renderDebtCards('No outstanding debts')}
              </>
            )}

            {tab === 'Members' && (
              <>
                <View style={styles.sectionHeader}>
                  <View><Text style={styles.sectionTitle}>Members</Text><Text style={styles.sectionSubtitle}>{members.filter((member) => member.status === 'active').length} active</Text></View>
                  <View style={styles.memberActionGroup}>
                    <Pressable
                      style={styles.familyManageBtn}
                      onPress={() => {
                        setEditingFamily(null);
                        setShowManageFamily(true);
                      }}
                    >
                      <Ionicons name="people-outline" size={15} color="#C084FC" />
                      <Text style={styles.familyManageBtnText}>
                        {families.length > 0 ? `Groups (${families.length})` : 'Groups'}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.shareLinkButton}
                      onPress={() => void shareGroupInvite(groupId, groupName)}
                    >
                      <Ionicons name="link-outline" size={16} color="#00E5FF" />
                      <Text style={styles.shareLinkButtonText}>Share</Text>
                    </Pressable>
                    {canManageMembers && (
                      <Pressable style={styles.addButton} onPress={() => setShowAddMember(true)}>
                        <Ionicons name="add" size={18} color="#FFFFFF" />
                        <Text style={styles.addButtonText}>Add</Text>
                      </Pressable>
                    )}
                  </View>
                </View>

                {families.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.familySummaryStrip}>
                    {families.map((fam) => {
                      const famColor = familyColorMap.get(fam.id);
                      return (
                        <Pressable
                          key={fam.id}
                          style={[
                            styles.familyStripChip,
                            famColor ? { backgroundColor: famColor.bg, borderColor: famColor.border } : null,
                          ]}
                          onPress={() => {
                            setEditingFamily(fam);
                            setShowManageFamily(true);
                          }}
                        >
                          <Ionicons name="people" size={12} color={famColor?.accent || '#C084FC'} />
                          <Text
                            style={[
                              styles.familyStripChipText,
                              famColor ? { color: famColor.text } : null,
                            ]}
                          >
                            {fam.name} ({fam.members.length})
                          </Text>
                          <Ionicons name="pencil-outline" size={11} color="#94A3B8" />
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}

                {members.map((member) => {
                  const badge = member.user_id ? memberFamilyBadgeMap.get(member.user_id) || null : null;
                  return (
                    <MemberCard
                      key={member.id}
                      member={member as any}
                      isOwner={member.role === 'owner'}
                      familyBadge={badge ? { name: badge.name, isHead: badge.isHead, color: badge.color } : null}
                      onRemove={canManageMembers && member.status === 'active' && member.role !== 'owner' && !(role === 'admin' && member.role === 'admin') ? () => handleRemoveMember(member) : undefined}
                    />
                  );
                })}
              </>
            )}

            {tab === 'Activity' && (
              <>
                <View style={styles.sectionHeader}>
                  <View>
                    <Text style={styles.sectionTitle}>Activity</Text>
                    <Text style={styles.sectionSubtitle}>Expenses, edits, deletions &amp; settlements</Text>
                  </View>
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {(['All', 'Expenses', 'Settlements'] as Array<'All' | 'Expenses' | 'Settlements'>).map((item) => {
                    const count = activityCounts[item];
                    const active = activityFilter === item;
                    return (
                      <Pressable
                        key={item}
                        style={[styles.filterChip, active && styles.filterChipActive]}
                        onPress={() => setActivityFilter(item)}
                      >
                        <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                          {item} ({count})
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {activityTimeline.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="time-outline" size={30} color="#64748B" />
                    <Text style={styles.emptyCardTitle}>No activity yet</Text>
                  </View>
                ) : (
                  activityTimeline.map((item) => {
                    if (item.kind === 'expense') {
                      const expense = item.expense;
                      const payerName = expense.paid_by === currentUserId
                        ? 'You'
                        : (expense.paid_by ? memberMap.get(expense.paid_by) : null);
                      return (
                        <ExpenseCard
                          key={`expense-${expense.id}`}
                          expense={expense}
                          currency={currency}
                          payerName={payerName}
                        />
                      );
                    }
                    if (item.kind === 'activity') {
                      const isDeletableCheck = item.activity.action !== 'deleted' && Boolean(item.activity.expense_id);
                      return (
                        <ExpenseActivityCard
                          key={`activity-${item.activity.id}`}
                          activity={item.activity}
                          currency={currency}
                          dateLabel={formatActivityDate(item.activity.created_at)}
                          onPress={
                            isDeletableCheck
                              ? () =>
                                  navigation.navigate('ExpenseDetails', {
                                    expenseId: item.activity.expense_id,
                                    groupId,
                                  })
                              : undefined
                          }
                        />
                      );
                    }
                    return renderGroupedSettlementCard(item.card, 'activity-st');
                  })
                )}
              </>
            )}
          </UniversalScrollView>

          {canWriteMoney && (tab === 'Overview' || tab === 'Expenses') && (
            <Pressable style={styles.fab} onPress={() => navigation.navigate('AddExpense', { groupId, groupName })}>
              <Ionicons name="add" size={30} color="#FFFFFF" />
            </Pressable>
          )}
        </View>
      </SafeAreaView>

      <AddMemberModal
        visible={showAddMember}
        onClose={() => setShowAddMember(false)}
        onAdd={async (email: string) => { await handleAddMember(email); setShowAddMember(false); }}
        onBatchAdd={async (names: string[]) => { await handleBatchAddMembers(names); setShowAddMember(false); }}
        groupId={groupId}
        groupName={groupName}
      />

      <PaidByPickerModal
        visible={showPaidByModal}
        onClose={() => setShowPaidByModal(false)}
        members={members}
        currentUserId={currentUserId}
        selectedMemberId={paidByFilter}
        onSelectMember={(memberId) => setPaidByFilter(memberId)}
      />

      <SettleUpModal
        visible={showSettle}
        onClose={closeSettlement}
        debt={selectedDebt}
        familyDebt={selectedFamilyDebt}
        familyHeadUserId={
          selectedFamilyDebt?.from_family_id
            ? families.find((f) => f.id === selectedFamilyDebt.from_family_id)?.head_user_id || null
            : null
        }
        currentUserId={currentUserId}
        currency={currency}
        submitting={settling}
        onSubmit={submitSettlementWithValues}
        onSubmitFamily={submitFamilySettlementWithValues}
        groupName={groupName || overview?.name}
      />

      <ManageFamilyModal
        visible={showManageFamily}
        onClose={() => {
          setShowManageFamily(false);
          setEditingFamily(null);
        }}
        members={members}
        families={families}
        initialEditFamily={editingFamily}
        canWrite={canWriteMoney}
        onCreateFamily={handleCreateFamily}
        onUpdateFamily={handleUpdateFamily}
        onDeleteFamily={handleDeleteFamily}
      />

      <Modal
        visible={Boolean(selectedBatchCard)}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingBatch && setSelectedBatchCard(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => !deletingBatch && setSelectedBatchCard(null)}
          />
          {selectedBatchCard && (
            <View style={styles.batchModalCard}>
              <View style={styles.batchModalHeader}>
                <View style={styles.flexOne}>
                  <Text style={styles.batchModalEyebrow}>GROUP SETTLEMENT RECORD</Text>
                  <Text style={styles.batchModalTitle}>
                    {selectedBatchCard.fromLabel} → {selectedBatchCard.toLabel}
                  </Text>
                  <Text style={styles.batchModalMeta}>
                    {selectedBatchCard.paidByLabel ? `Paid by ${selectedBatchCard.paidByLabel} • ` : ''}
                    {formatActivityDate(selectedBatchCard.createdAt)}
                  </Text>
                </View>
                <Pressable onPress={() => !deletingBatch && setSelectedBatchCard(null)} hitSlop={10}>
                  <Ionicons name="close" size={22} color="#FFFFFF" />
                </Pressable>
              </View>

              <Text style={styles.batchModalAmount}>
                {money(selectedBatchCard.totalAmount, currency)}
              </Text>
              {Boolean(selectedBatchCard.note) && (
                <Text style={styles.batchModalNote}>Note: {selectedBatchCard.note}</Text>
              )}

              <View style={styles.batchLegsList}>
                {selectedBatchCard.legs.map((leg) => (
                  <View key={leg.id} style={styles.batchLegRow}>
                    <Text style={styles.batchLegText} numberOfLines={1}>
                      {leg.from_name || resolveMemberName(leg.from_user_id)} → {leg.to_name || resolveMemberName(leg.to_user_id)}
                    </Text>
                    <Text style={styles.batchLegAmt}>{money(leg.amount, currency)}</Text>
                  </View>
                ))}
              </View>

              {(role === 'owner' ||
                selectedBatchCard.primarySettlement.created_by === currentUserId) && (
                <Pressable
                  style={styles.batchDeleteBtn}
                  onPress={() => void handleDeleteBatchSettlement()}
                  disabled={deletingBatch}
                >
                  {deletingBatch ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="trash-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.batchDeleteBtnText}>Delete Entire Group Settlement</Text>
                    </>
                  )}
                </Pressable>
              )}
            </View>
          )}
        </View>
      </Modal>

      <Modal
        visible={showBudgetModal}
        transparent
        animationType="fade"
        onRequestClose={() => !savingBudget && setShowBudgetModal(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => !savingBudget && setShowBudgetModal(false)}
          />
          <View style={[styles.batchModalCard, { borderColor: 'rgba(0, 229, 255, 0.35)' }]}>
            <View style={styles.batchModalHeader}>
              <View style={styles.flexOne}>
                <Text style={[styles.batchModalEyebrow, { color: '#00E5FF' }]}>GROUP BUDGET PLAN</Text>
                <Text style={styles.batchModalTitle}>Set Spending Limit ({currency})</Text>
                <Text style={styles.batchModalMeta}>
                  Track progress as expenses are added. Current spent: {money(totalGroupSpend, currency)}.
                </Text>
              </View>
              <Pressable onPress={() => !savingBudget && setShowBudgetModal(false)} hitSlop={10}>
                <Ionicons name="close" size={22} color="#FFFFFF" />
              </Pressable>
            </View>

            {budgetError ? (
              <Text style={{ color: '#FCA5A5', fontSize: 12, fontWeight: '600', marginBottom: 8 }}>
                {budgetError}
              </Text>
            ) : null}

            <TextInput
              value={budgetInput}
              onChangeText={(txt) => {
                setBudgetError(null);
                setBudgetInput(txt.replace(/[^0-9.]/g, ''));
              }}
              placeholder={`e.g. ${getCurrencySymbol(currency)}25000`}
              placeholderTextColor="#64748B"
              keyboardType="decimal-pad"
              editable={!savingBudget}
              style={{
                backgroundColor: '#06090F',
                color: '#FFFFFF',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: 'rgba(0, 229, 255, 0.3)',
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 18,
                fontWeight: '800',
                marginTop: 4,
                marginBottom: 14,
              }}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              {effectiveBudget != null && Number(effectiveBudget) > 0 && (
                <Pressable
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 13,
                    borderRadius: 13,
                    borderWidth: 1,
                    borderColor: 'rgba(239, 68, 68, 0.4)',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    justifyContent: 'center',
                  }}
                  onPress={() => void handleSaveBudget(true)}
                  disabled={savingBudget}
                >
                  <Text style={{ color: '#FCA5A5', fontSize: 13, fontWeight: '800' }}>Remove</Text>
                </Pressable>
              )}
              <Pressable
                style={{
                  flex: 1,
                  backgroundColor: '#00E5FF',
                  borderRadius: 13,
                  paddingVertical: 13,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => void handleSaveBudget(false)}
                disabled={savingBudget}
              >
                {savingBudget ? (
                  <ActivityIndicator size="small" color="#06090F" />
                ) : (
                  <Text style={{ color: '#06090F', fontSize: 13.5, fontWeight: '900' }}>
                    Save Budget Plan
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <ExportStatementModal
        visible={showExportModal}
        onClose={() => setShowExportModal(false)}
        groupId={groupId}
        group={overview}
        expenses={expenses}
        settlements={settlements}
        members={members}
        balances={balances}
        debts={debts}
        families={families}
        familyBalances={familyBalances}
        familyDebts={familyDebts}
        initialGroupByFamily={groupByFamily}
        initialSimplifyDebts={simplifyDebts}
      />
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#06090F' },
  container: { flex: 1, backgroundColor: '#06090F' },
  header: { minHeight: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: 'rgba(255, 255, 255, 0.06)', backgroundColor: '#06090F' },
  headerButton: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0E1524', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  headerCenter: { flex: 1, paddingHorizontal: 12 },
  headerTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', letterSpacing: 0.2 },
  headerSubtitle: { color: '#64748B', fontSize: 11, marginTop: 4, textTransform: 'capitalize', fontWeight: '600' },
  tabsContainer: { height: 56, flexGrow: 0, flexShrink: 0, borderBottomWidth: 1, borderBottomColor: 'rgba(255, 255, 255, 0.06)' },
  tabs: { flexDirection: 'row', flexGrow: 0, alignSelf: 'flex-start', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  tab: { height: 38, paddingHorizontal: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexGrow: 0, flexShrink: 0, alignSelf: 'flex-start', gap: 6, backgroundColor: '#0E1524', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  tabSpacing: { marginRight: 8 },
  tabActive: { backgroundColor: 'rgba(0, 229, 255, 0.12)', borderColor: 'rgba(0, 229, 255, 0.45)' },
  tabText: { color: '#94A3B8', fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#00E5FF', fontWeight: '800' },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 120 },
  heroCard: { backgroundColor: '#0B101E', borderRadius: 22, padding: 22, marginBottom: 14, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.09)', shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.4, shadowRadius: 16, elevation: 8 },
  heroLabel: { color: '#94A3B8', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' },
  heroAmount: { color: '#FFFFFF', fontSize: 34, fontWeight: '900', marginTop: 8, letterSpacing: -0.5 },
  heroHint: { color: '#64748B', marginTop: 5, fontSize: 12, fontWeight: '500' },
  heroLoader: { marginTop: 10 },
  statRow: { flexDirection: 'row', gap: 12, marginBottom: 22 },
  statCard: { flex: 1, backgroundColor: '#0E1524', borderRadius: 18, padding: 16, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  statLabel: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  statValue: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', marginTop: 7 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, marginTop: 6 },
  sectionTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.2 },
  sectionSubtitle: { color: '#64748B', fontSize: 11, marginTop: 4 },
  linkText: { color: '#00E5FF', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  debtCard: { backgroundColor: '#0E1524', borderRadius: 16, padding: 15, marginBottom: 10, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  debtInfo: { flex: 1, minWidth: 0 },
  debtNames: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  debtAmount: { color: '#FFFFFF', fontSize: 17, fontWeight: '900', marginTop: 6 },
  smallButton: { backgroundColor: '#00E5FF', borderRadius: 11, paddingHorizontal: 12, paddingVertical: 9, marginLeft: 10 },
  smallButtonText: { color: '#06090F', fontSize: 11, fontWeight: '900', letterSpacing: 0.6 },
  emptyCard: { backgroundColor: '#0E1524', borderRadius: 18, padding: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 14, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  emptyCardTitle: { color: '#FFFFFF', fontWeight: '800', marginTop: 9 },
  filterRow: { paddingBottom: 10 },
  filterChip: { backgroundColor: '#0E1524', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginRight: 8, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  filterChipActive: { backgroundColor: 'rgba(0, 229, 255, 0.15)', borderColor: '#00E5FF' },
  filterChipText: { color: '#94A3B8', fontSize: 11, fontWeight: '700' },
  filterChipTextActive: { color: '#00E5FF', fontWeight: '800' },
  balanceModeCard: { backgroundColor: '#0E1524', borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  balanceModeText: { flex: 1, paddingRight: 16 },
  balanceList: { marginTop: 10, marginBottom: 18 },
  balanceCard: { backgroundColor: '#0E1524', borderRadius: 16, padding: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  balanceIdentity: { flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 },
  avatar: { width: 40, height: 40, borderRadius: 13, backgroundColor: 'rgba(0, 229, 255, 0.12)', alignItems: 'center', justifyContent: 'center', marginRight: 11, borderWidth: 1, borderColor: 'rgba(0, 229, 255, 0.3)' },
  avatarText: { color: '#00E5FF', fontWeight: '900' },
  balanceName: { color: '#FFFFFF', fontWeight: '800' },
  balanceMeta: { color: '#64748B', fontSize: 10, marginTop: 4 },
  balanceNet: { fontWeight: '900', marginLeft: 10 },
  positive: { color: '#00F5A0' },
  negative: { color: '#FF4B72' },
  settled: { color: '#94A3B8' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  memberActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shareLinkButton: { backgroundColor: 'rgba(0, 229, 255, 0.12)', borderWidth: 1, borderColor: '#00E5FF', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 5 },
  shareLinkButtonText: { color: '#00E5FF', fontWeight: '800', fontSize: 12 },
  addButton: { backgroundColor: '#00E5FF', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 5 },
  addButtonText: { color: '#06090F', fontWeight: '900', fontSize: 12 },
  settlementTimelineCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.22)',
  },
  settlementIconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.28)',
  },
  settlementHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 6,
  },
  settlementTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
    flex: 1,
  },
  settlementBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.35)',
    marginLeft: 6,
  },
  settlementBadgeText: {
    color: '#10B981',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  settlementMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    flexWrap: 'wrap',
  },
  settlementDate: {
    color: '#94A3B8',
    fontSize: 11,
  },
  settlementNote: {
    color: '#64748B',
    fontSize: 11,
    flexShrink: 1,
  },
  settlementAmountBox: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    marginLeft: 10,
  },
  settlementAmount: {
    color: '#10B981',
    fontWeight: '900',
    fontSize: 15,
  },
  settlementAmountPositive: {
    color: '#10B981',
  },
  settlementAmountNegative: {
    color: '#E2E8F0',
  },
  activityCard: { backgroundColor: '#0E1524', borderRadius: 16, padding: 15, marginBottom: 10, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  activityIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#06090F', alignItems: 'center', justifyContent: 'center', marginRight: 12, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  activityTitle: { color: '#FFFFFF', fontWeight: '800' },
  activityMeta: { color: '#64748B', fontSize: 11, marginTop: 4 },
  activityAmount: { color: '#FFFFFF', fontWeight: '900' },
  flexOne: { flex: 1, minWidth: 0 },
  fab: { position: 'absolute', right: 20, bottom: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: '#00E5FF', justifyContent: 'center', alignItems: 'center', elevation: 10, shadowColor: '#00E5FF', shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  settleSheet: { backgroundColor: '#0B101E', padding: 22, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderTopWidth: 1, borderTopColor: 'rgba(0, 229, 255, 0.3)' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 },
  modalTitle: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  modalSubtitle: { color: '#94A3B8', marginTop: 5, fontSize: 13 },
  inputLabel: { color: '#CBD5E1', fontWeight: '800', marginBottom: 8 },
  input: { backgroundColor: '#0E1524', borderRadius: 14, color: '#FFFFFF', paddingHorizontal: 15, paddingVertical: 14, marginBottom: 7, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  outstandingText: { color: '#64748B', fontSize: 12, marginBottom: 16 },
  primaryButton: { backgroundColor: '#00E5FF', borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 6, shadowColor: '#00E5FF', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.35, shadowRadius: 8 },
  primaryButtonText: { color: '#06090F', fontWeight: '900', letterSpacing: 0.8 },
  cancelButton: { alignItems: 'center', paddingVertical: 15 },
  cancelButtonText: { color: '#94A3B8', fontWeight: '700' },
  disabledButton: { opacity: 0.6 },
  journeyHero: { backgroundColor: '#0E1524', borderRadius: 20, padding: 17, marginBottom: 14, flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  journeyHeroIcon: { width: 46, height: 46, borderRadius: 14, backgroundColor: '#06090F', alignItems: 'center', justifyContent: 'center', marginRight: 12, borderWidth: 1, borderColor: 'rgba(0, 229, 255, 0.3)' },
  journeyEyebrow: { color: '#00E5FF', fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  journeyTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '900', marginTop: 4 },
  journeySubtitle: { color: '#94A3B8', fontSize: 11, lineHeight: 17, marginTop: 6 },
  journeySummaryCard: { backgroundColor: '#0E1524', borderRadius: 20, padding: 17, marginBottom: 14, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  journeySummaryTop: { flexDirection: 'row', alignItems: 'flex-start' },
  journeySummaryTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  journeySummaryMeta: { color: '#94A3B8', fontSize: 11, marginTop: 5 },
  tripPill: { backgroundColor: '#00E5FF', borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 5 },
  tripPillText: { color: '#06090F', fontSize: 10, fontWeight: '900' },
  journeyStatsRow: { flexDirection: 'row', marginTop: 16, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.06)', paddingTop: 14 },
  journeyStat: { flex: 1 },
  journeyStatValue: { color: '#FFFFFF', fontSize: 19, fontWeight: '900' },
  journeyStatLabel: { color: '#64748B', fontSize: 10, marginTop: 3 },
  tripNoteBox: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#06090F', borderRadius: 13, padding: 11, marginTop: 14, gap: 8 },
  tripNoteText: { color: '#94A3B8', fontSize: 11, lineHeight: 16, flex: 1 },
  journeyActionsRow: { flexDirection: 'row', gap: 10, marginBottom: 22 },
  primaryJourneyButton: { marginTop: 14, minHeight: 46, paddingHorizontal: 15, borderRadius: 13, backgroundColor: '#00E5FF', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7 },
  primaryJourneyButtonFlex: { flex: 1, minHeight: 46, borderRadius: 13, backgroundColor: '#00E5FF', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7 },
  primaryJourneyButtonText: { color: '#06090F', fontSize: 12, fontWeight: '900', letterSpacing: 0.6 },
  secondaryJourneyButtonFlex: { flex: 1, minHeight: 46, borderRadius: 13, backgroundColor: '#0E1524', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.1)', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7 },
  secondaryJourneyButtonText: { color: '#CBD5E1', fontSize: 12, fontWeight: '800' },
  journeyEmptyIcon: { width: 52, height: 52, borderRadius: 17, backgroundColor: '#06090F', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  emptyCardText: { color: '#94A3B8', fontSize: 11, lineHeight: 17, textAlign: 'center', marginTop: 6 },
  dayPreviewCard: { backgroundColor: '#0E1524', borderRadius: 17, padding: 15, marginBottom: 10, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  dayPreviewHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  dayPreviewBadge: { backgroundColor: 'rgba(0, 229, 255, 0.08)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(0, 229, 255, 0.22)' },
  dayPreviewBadgeText: { color: '#00E5FF', fontSize: 10, fontWeight: '800' },
  dayPreviewTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  dayPreviewDate: { color: '#00E5FF', fontSize: 10, fontWeight: '800', marginTop: 3 },
  dayPreviewStop: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  dayPreviewDot: { width: 28, height: 28, borderRadius: 10, backgroundColor: '#06090F', alignItems: 'center', justifyContent: 'center', marginRight: 10, borderWidth: 1, borderColor: 'rgba(0, 229, 255, 0.3)' },
  dayPreviewDotText: { color: '#00E5FF', fontSize: 10, fontWeight: '900' },
  dayPreviewStopName: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  dayPreviewStopMeta: { color: '#64748B', fontSize: 10, marginTop: 3, textTransform: 'capitalize' },
  expandStopsPill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 10, backgroundColor: 'rgba(0, 229, 255, 0.06)', borderWidth: 1, borderColor: 'rgba(0, 229, 255, 0.2)' },
  expandStopsText: { color: '#00E5FF', fontSize: 11, fontWeight: '800' },
  expandDaysButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, marginTop: 4, marginBottom: 8, borderRadius: 12, backgroundColor: '#0E1524', borderWidth: 1, borderColor: '#1E293B' },
  expandDaysText: { color: '#00E5FF', fontSize: 12, fontWeight: '800' },
  journeyMoreText: { color: '#64748B', fontSize: 10, textAlign: 'center', marginVertical: 4 },
  expensesShortcutCard: { backgroundColor: '#0E1524', borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'center', marginTop: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  expensesShortcutIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#06090F', alignItems: 'center', justifyContent: 'center', marginRight: 11, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.08)' },
  expensesShortcutTitle: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  expensesShortcutSubtitle: { color: '#64748B', fontSize: 10, lineHeight: 15, marginTop: 3 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  loadingText: { color: '#94A3B8', marginTop: 12 },
  emptyTitle: { color: '#FFFFFF', fontWeight: '900', fontSize: 20 },
  expenseSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0E1524',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 12,
    marginBottom: 12,
    height: 44,
  },
  expenseSearchIcon: {
    marginRight: 8,
  },
  expenseSearchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 0,
  },
  expenseSearchClear: {
    padding: 4,
  },
  analyticsToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 229, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
  },
  analyticsToggleBtnActive: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
  },
  analyticsToggleText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  analyticsToggleTextActive: {
    color: '#06090F',
  },
  analyticsCard: {
    backgroundColor: '#0E1524',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
  },
  analyticsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  analyticsTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  analyticsSubtitle: {
    color: '#64748B',
    fontSize: 10,
    marginTop: 2,
    fontWeight: '700',
  },
  stackedBarWrap: {
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    marginBottom: 14,
  },
  stackedBarSegment: {
    height: '100%',
  },
  analyticsGrid: {
    gap: 8,
  },
  analyticsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: '#06090F',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.04)',
  },
  analyticsRowFiltered: {
    borderColor: '#00E5FF',
    backgroundColor: 'rgba(0, 229, 255, 0.06)',
  },
  analyticsIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  analyticsCatName: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  analyticsPercentage: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '700',
  },
  analyticsAmount: {
    color: '#00E5FF',
    fontSize: 12,
    fontWeight: '900',
  },
  activeFilterNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0, 229, 255, 0.05)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.15)',
  },
  activeFilterNoticeText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  activeFilterResetText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  skeletonContainer: {
    marginTop: 4,
  },
  clearSearchBtn: {
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 229, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.3)',
  },
  clearSearchBtnText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  budgetGaugeWrap: {
    backgroundColor: '#06090F',
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  budgetGaugeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  budgetGaugeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  budgetGaugeTitle: { color: '#CBD5E1', fontSize: 12, fontWeight: '800' },
  budgetGaugeAmount: { color: '#00E5FF', fontSize: 12, fontWeight: '900' },
  budgetGaugeTrack: {
    height: 6,
    backgroundColor: '#1E293B',
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 6,
  },
  budgetGaugeFill: { height: '100%', borderRadius: 3 },
  budgetGaugeRemaining: { color: '#94A3B8', fontSize: 10.5, fontWeight: '600' },
  sectionTitleWithTag: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  familyModeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(168, 85, 247, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.35)',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  familyModeTagText: { color: '#C084FC', fontSize: 10, fontWeight: '800' },
  familyDebtTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  debtBreakdownText: { color: '#94A3B8', fontSize: 11.5, marginTop: 4, lineHeight: 16 },
  optionalFamilyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(168, 85, 247, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.25)',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  optionalFamilyIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(168, 85, 247, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionalFamilyTitle: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  optionalFamilySubtitle: { color: '#94A3B8', fontSize: 10.5, marginTop: 2, lineHeight: 14 },
  optionalFamilyCta: { color: '#C084FC', fontSize: 11.5, fontWeight: '900' },
  familyBalanceCard: { flexDirection: 'column', alignItems: 'stretch' },
  familyBalanceHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  familyAvatar: { backgroundColor: 'rgba(168, 85, 247, 0.15)', borderColor: 'rgba(168, 85, 247, 0.35)' },
  familyBalanceNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  familyMemberCount: { color: '#94A3B8', fontSize: 11, fontWeight: '700' },
  familyBalanceRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  familyNestedMembers: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    gap: 8,
  },
  familyNestedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
  },
  familyNestedName: { color: '#E2E8F0', fontSize: 12.5, fontWeight: '700' },
  familyNestedMeta: { color: '#64748B', fontSize: 10, marginTop: 2 },
  familyNestedNet: { fontSize: 12, fontWeight: '800', marginLeft: 10 },
  familyManageBtn: {
    backgroundColor: 'rgba(168, 85, 247, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.35)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  familyManageBtnText: { color: '#C084FC', fontWeight: '800', fontSize: 12 },
  familySummaryStrip: { gap: 8, paddingBottom: 12 },
  familyStripChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0E1524',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.3)',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  familyStripChipText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  batchSettlementIconBox: {
    backgroundColor: 'rgba(168, 85, 247, 0.14)',
    borderColor: 'rgba(168, 85, 247, 0.35)',
  },
  batchBreakdownMeta: { color: '#94A3B8', fontSize: 10.5, marginTop: 4 },
  batchModalCard: {
    backgroundColor: '#0E1524',
    margin: 18,
    marginBottom: 28,
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.35)',
  },
  batchModalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  batchModalEyebrow: { color: '#C084FC', fontSize: 9.5, fontWeight: '900', letterSpacing: 1 },
  batchModalTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '900', marginTop: 2 },
  batchModalMeta: { color: '#94A3B8', fontSize: 11, marginTop: 4 },
  batchModalAmount: { color: '#10B981', fontSize: 28, fontWeight: '900', marginBottom: 4 },
  batchModalNote: { color: '#CBD5E1', fontSize: 12, marginBottom: 12 },
  batchLegsList: {
    backgroundColor: '#06090F',
    borderRadius: 12,
    padding: 12,
    gap: 8,
    marginTop: 6,
    marginBottom: 14,
  },
  batchLegRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  batchLegText: { color: '#E2E8F0', fontSize: 12.5, fontWeight: '600', flex: 1 },
  batchLegAmt: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  batchDeleteBtn: {
    backgroundColor: '#EF4444',
    borderRadius: 13,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  batchDeleteBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
});
