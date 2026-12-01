import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';

import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { calculateManualExchange } from '../../utils/currencyConversion';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_ICONS, ExpenseCategory } from '../../constants/expenseCategories';
import { hapticSelection, hapticSuccess, hapticWarning } from '../../utils/haptics';
import {
  getGroupMembers,
  GroupMember,
} from '../../services/memberService';
import { getGroupFamilies, GroupFamily } from '../../services/familyService';
import { getFamilyColorTheme } from '../../utils/familyBalances';
import { createExpense } from '../../services/expenseService';
import { getCurrentUser } from '../../services/authService';
import { getGroupSettings } from '../../services/groupService';
import { getTrip, TripStop } from '../../services/tripService';
import ExpenseLocationPicker from '../../components/ExpenseLocationPicker';
import ExpenseDatePicker from '../../components/ExpenseDatePicker';
import {
  buildDefaultInputs,
  calculateSplits,
  scaleExactSplitsForPayer,
  sharesTotal,
  SplitInput,
  SplitType,
  validateSplit,
} from '../../utils/expenseCalculation';

const SPLIT_OPTIONS: Array<{
  type: SplitType;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { type: 'Equal', label: 'Equal', icon: 'people-outline' },
  { type: 'Exact', label: 'Exact', icon: 'cash-outline' },
  { type: 'Percentage', label: '%', icon: 'pie-chart-outline' },
  { type: 'Shares', label: 'Shares', icon: 'grid-outline' },
];

export default function AddExpenseScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();

  const groupId = route.params?.groupId as string | undefined;
  const groupName = route.params?.groupName as string | undefined;
  const duplicateFrom = route.params?.duplicateFrom as {
    title?: string;
    amount?: number;
    category?: ExpenseCategory;
    splitType?: SplitType;
    paidBy?: string;
    notes?: string | null;
    locationName?: string | null;
    splits?: Array<{ userId: string; value: number }>;
  } | undefined;

  const [title, setTitle] = useState(duplicateFrom?.title || '');
  const [amountText, setAmountText] = useState(duplicateFrom?.amount ? String(duplicateFrom.amount) : '');
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [families, setFamilies] = useState<GroupFamily[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [splitType, setSplitType] = useState<SplitType>(duplicateFrom?.splitType || 'Equal');
  const [splitInputs, setSplitInputs] = useState<SplitInput[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [payerId, setPayerId] = useState<string | null>(duplicateFrom?.paidBy || null);
  const [isMultiPayer, setIsMultiPayer] = useState(false);
  const [payerContributions, setPayerContributions] = useState<Record<string, string>>({});
  const [payerPickerVisible, setPayerPickerVisible] = useState(false);
  const [categoryPickerVisible, setCategoryPickerVisible] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>(duplicateFrom?.category || 'Other');
  const [notes, setNotes] = useState(duplicateFrom?.notes || '');
  const [currency, setCurrency] = useState('INR');
  const [tripStops, setTripStops] = useState<TripStop[]>([]);
  const [locationName, setLocationName] = useState(duplicateFrom?.locationName || '');
  const [journeyStopId, setJourneyStopId] = useState<string | null>(null);
  const [locationLatitude, setLocationLatitude] = useState<number | null>(null);
  const [locationLongitude, setLocationLongitude] = useState<number | null>(null);
  const [expenseDate, setExpenseDate] = useState<Date>(new Date());
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [saving, setSaving] = useState(false);
  const [valuesCustomized, setValuesCustomized] = useState(false);
  const [showTaxTip, setShowTaxTip] = useState(false);
  const [tipPercent, setTipPercent] = useState<number | null>(null);
  const [taxPercent, setTaxPercent] = useState<number | null>(null);
  const [receiptAttached, setReceiptAttached] = useState(false);
  const [receiptName, setReceiptName] = useState<string | null>(null);

  // Manual Multi-Currency Converter
  const [showCurrencyConverter, setShowCurrencyConverter] = useState(false);
  const [foreignCurrency, setForeignCurrency] = useState('USD');
  const [foreignAmountText, setForeignAmountText] = useState('');
  const [customExchangeRate, setCustomExchangeRate] = useState('');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoadingMembers(true);

      if (!groupId) {
        if (!cancelled) {
          setMembers([]);
          setSelectedIds([]);
          setSplitInputs([]);
          setCurrentUserId(null);
          setPayerId(null);
          setCurrency('INR');
          setTripStops([]);
          setLocationName('');
          setJourneyStopId(null);
          setLocationLatitude(null);
          setLocationLongitude(null);
          setLoadingMembers(false);
        }
        return;
      }

      const [userResult, memberResult, groupResult, familyResult] = await Promise.all([
        getCurrentUser(),
        getGroupMembers(groupId),
        getGroupSettings(groupId),
        getGroupFamilies(groupId),
      ]);

      if (cancelled) return;
      setFamilies(familyResult.data || []);

      const userId = userResult.data.user?.id || null;
      setCurrentUserId(userId);
      setTripStops([]);
      if (!duplicateFrom?.locationName) {
        setLocationName('');
      }
      setJourneyStopId(null);
      setLocationLatitude(null);
      setLocationLongitude(null);
      if (groupResult?.data?.currency) {
        setCurrency(groupResult.data.currency);
      }
      if (groupResult?.data?.type === 'Trip') {
        const tripResult = await getTrip(groupId);
        if (!cancelled && tripResult.data) {
          setTripStops(tripResult.data.stops || []);
        }
      }
      if (duplicateFrom?.paidBy) {
        setPayerId(duplicateFrom.paidBy);
      } else {
        setPayerId(userId);
      }
      if (duplicateFrom?.category) {
        setCategory(duplicateFrom.category);
      } else {
        setCategory('Other');
      }

      if (memberResult.error) {
        setMembers([]);
        setSelectedIds([]);
        setSplitInputs([]);
        setLoadingMembers(false);
        Alert.alert(
          'Unable to load members',
          memberResult.error.message
        );
        return;
      }

      const activeMembers = (memberResult.data || []).filter(
        (member) => member.status === 'active' && !!member.user_id
      );

      const ids = activeMembers
        .map((member) => member.user_id as string)
        .filter(Boolean);

      setMembers(activeMembers);

      if (duplicateFrom?.splits && duplicateFrom.splits.length > 0) {
        const validSplitUserIds = duplicateFrom.splits
          .map((s) => s.userId)
          .filter((id) => ids.includes(id));
        if (validSplitUserIds.length > 0) {
          setSelectedIds(validSplitUserIds);
          setSplitInputs(duplicateFrom.splits.filter((s) => ids.includes(s.userId)));
          setValuesCustomized(true);
        } else {
          setSelectedIds(ids);
          setSplitInputs(buildDefaultInputs(splitType, duplicateFrom.amount || 0, ids));
          setValuesCustomized(false);
        }
      } else {
        setSelectedIds(ids);
        setSplitInputs(buildDefaultInputs(splitType, duplicateFrom?.amount || 0, ids));
        setValuesCustomized(false);
      }
      setLoadingMembers(false);
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [groupId]);

  const applyTaxTip = (baseAmount: number, tipPct: number | null, taxPct: number | null) => {
    let finalAmt = baseAmount;
    if (tipPct && tipPct > 0) finalAmt += (baseAmount * tipPct) / 100;
    if (taxPct && taxPct > 0) finalAmt += (baseAmount * taxPct) / 100;
    return Number(finalAmt.toFixed(2));
  };

  const amount = useMemo(() => {
    const normalized = amountText.replace(/,/g, '').trim();
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [amountText]);

  const convertedTotal = useMemo(() => {
    return calculateManualExchange(foreignAmountText, customExchangeRate);
  }, [foreignAmountText, customExchangeRate]);

  const applyConvertedAmount = () => {
    if (convertedTotal > 0) {
      setAmountText(String(convertedTotal));
      setShowCurrencyConverter(false);
      hapticSuccess();
    }
  };

  const multiPayerTotal = useMemo(() => {
    return Object.values(payerContributions).reduce((sum, val) => {
      const n = parseFloat(val) || 0;
      return sum + (n > 0 ? n : 0);
    }, 0);
  }, [payerContributions]);

  const selectedMembers = useMemo(
    () =>
      members.filter(
        (member) =>
          !!member.user_id && selectedIds.includes(member.user_id)
      ),
    [members, selectedIds]
  );

  const payer = useMemo(
    () =>
      members.find((member) => member.user_id === payerId) || null,
    [members, payerId]
  );

  const payerName = useMemo(() => {
    if (isMultiPayer) {
      const activeCount = Object.values(payerContributions).filter((v) => (parseFloat(v) || 0) > 0).length;
      return activeCount > 0 ? `Multiple people (${activeCount} payers)` : 'Multiple people paid';
    }
    if (!payer) {
      return currentUserId ? 'You' : 'Select member';
    }
    return payer.display_name?.trim() || payer.full_name?.trim() || 'Member';
  }, [currentUserId, isMultiPayer, payer, payerContributions]);

  const effectiveInputs = useMemo(() => {
    const byId = new Map(
      splitInputs.map((input) => [input.userId, input.value])
    );

    return selectedIds.map((userId) => ({
      userId,
      value: byId.get(userId) ?? (splitType === 'Shares' ? 1 : 0),
    }));
  }, [selectedIds, splitInputs, splitType]);

  const calculatedSplits = useMemo(
    () => calculateSplits(splitType, amount, effectiveInputs),
    [splitType, amount, effectiveInputs]
  );

  const sharesByUserId = useMemo(
    () =>
      Object.fromEntries(
        calculatedSplits.map((share) => [share.userId, share.amount])
      ) as Record<string, number>,
    [calculatedSplits]
  );

  const splitError = useMemo(
    () => validateSplit(splitType, amount, effectiveInputs),
    [splitType, amount, effectiveInputs]
  );

  const selectedTotal = useMemo(
    () => sharesTotal(calculatedSplits),
    [calculatedSplits]
  );

  useEffect(() => {
    if (valuesCustomized || selectedIds.length === 0) {
      return;
    }

    setSplitInputs(buildDefaultInputs(splitType, amount, selectedIds));
  }, [amount, selectedIds, splitType, valuesCustomized]);

  const toggleMember = (userId: string) => {
    setSelectedIds((current) => {
      const next = current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId];

      setSplitInputs(buildDefaultInputs(splitType, amount, next));
      setValuesCustomized(false);
      return next;
    });
  };

  const toggleFamilySelection = (family: GroupFamily) => {
    void hapticSelection();
    const activeSet = new Set(members.map((m) => m.user_id).filter(Boolean) as string[]);
    const famIds = family.members.map((m) => m.user_id).filter((id) => activeSet.has(id));
    if (famIds.length === 0) return;

    setSelectedIds((current) => {
      const allSelected = famIds.every((id) => current.includes(id));
      const next = allSelected
        ? current.filter((id) => !famIds.includes(id))
        : Array.from(new Set([...current, ...famIds]));
      setSplitInputs(buildDefaultInputs(splitType, amount, next));
      setValuesCustomized(false);
      return next;
    });
  };

  const selectAllParticipants = () => {
    void hapticSelection();
    const allIds = members.map((m) => m.user_id).filter(Boolean) as string[];
    const allAlready = allIds.length > 0 && allIds.every((id) => selectedIds.includes(id));
    const next = allAlready ? [] : allIds;
    setSelectedIds(next);
    setSplitInputs(buildDefaultInputs(splitType, amount, next));
    setValuesCustomized(false);
  };

  const changeSplitType = (type: SplitType) => {
    setSplitType(type);
    setSplitInputs(buildDefaultInputs(type, amount, selectedIds));
    setValuesCustomized(false);
  };

  const updateSplitValue = (userId: string, text: string) => {
    if (splitType === 'Shares') {
      const cleaned = text.replace(/[^0-9]/g, '');
      const value = cleaned ? Number(cleaned) : 0;

      setSplitInputs((current) =>
        current.map((input) =>
          input.userId === userId ? { ...input, value } : input
        )
      );
      setValuesCustomized(true);
      return;
    }

    const cleaned = text.replace(/[^0-9.]/g, '');
    const parts = cleaned.split('.');
    const normalized = parts.length > 2
      ? `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}`
      : cleaned;
    const decimalIndex = normalized.indexOf('.');
    const limited =
      decimalIndex >= 0
        ? normalized.slice(0, decimalIndex + 3)
        : normalized;
    const value = limited ? Number(limited) : 0;

    setSplitInputs((current) =>
      current.map((input) =>
        input.userId === userId ? { ...input, value } : input
      )
    );
    setValuesCustomized(true);
  };

  const validateAmount = () => {
    const normalized = amountText.replace(/,/g, '').trim();

    if (!normalized) {
      return 'Enter an expense amount.';
    }

    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
      return 'Enter a valid amount with up to 2 decimal places.';
    }

    if (amount <= 0) {
      return 'Amount must be greater than 0.';
    }

    return null;
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const amountError = validateAmount();

    if (!groupId) {
      Alert.alert('Unable to save', 'Group information is missing.');
      return;
    }

    if (!cleanTitle) {
      hapticWarning();
      Alert.alert('Expense title required', 'Enter a title for this expense.');
      return;
    }

    if (cleanTitle.length > 120) {
      Alert.alert(
        'Title too long',
        'Keep the expense title within 120 characters.'
      );
      return;
    }

    if (amountError) {
      Alert.alert('Invalid amount', amountError);
      return;
    }

    if (!currentUserId) {
      Alert.alert('Not signed in', 'Please sign in again and retry.');
      return;
    }

    if (!isMultiPayer) {
      if (!payerId) {
        Alert.alert('Select payer', 'Choose which group member paid this expense.');
        return;
      }

      if (!members.some((member) => member.user_id === payerId)) {
        Alert.alert(
          'Invalid payer',
          'The selected payer is not an active member of this group.'
        );
        return;
      }
    }

    if (selectedIds.length === 0) {
      Alert.alert(
        'Select members',
        'Select at least one active group member for the split.'
      );
      return;
    }

    if (splitError) {
      Alert.alert('Invalid split', splitError);
      return;
    }

    const total = selectedTotal;
    if (total !== Number(amount.toFixed(2))) {
      Alert.alert(
        'Split calculation error',
        'The split does not add up to the expense amount. Please try again.'
      );
      return;
    }

    if (isMultiPayer) {
      const activePayers = Object.entries(payerContributions)
        .map(([uId, val]) => ({ userId: uId, amount: parseFloat(val) || 0 }))
        .filter((p) => p.amount > 0.005);

      if (activePayers.length === 0) {
        Alert.alert('No contributions entered', 'Please enter how much each person paid.');
        return;
      }

      const totalContrib = activePayers.reduce((s, p) => s + p.amount, 0);
      if (Math.abs(totalContrib - amount) > 0.02) {
        Alert.alert(
          'Contribution mismatch',
          `The sum of payer contributions (${formatCurrency(totalContrib, currency)}) must equal the total expense amount (${formatCurrency(amount, currency)}).`
        );
        return;
      }

      setSaving(true);
      for (const p of activePayers) {
        const payerMember = members.find((m) => m.user_id === p.userId);
        const payerLabel = payerMember ? displayName(payerMember) : 'Payer';

        const scaledSplits =
          splitType === 'Exact'
            ? scaleExactSplitsForPayer(effectiveInputs, Number(p.amount.toFixed(2)))
            : effectiveInputs.map((item) => ({
                userId: item.userId,
                value: item.value,
              }));

        const { error } = await createExpense({
          groupId,
          title: activePayers.length > 1 ? `${cleanTitle} (${payerLabel} paid ${formatCurrency(p.amount, currency)})` : cleanTitle,
          amount: Number(p.amount.toFixed(2)),
          paidBy: p.userId,
          splitType,
          category,
          splits: scaledSplits,
          notes: notes.trim() || null,
          locationName: locationName.trim() || null,
          journeyStopId,
          latitude: locationLatitude,
          longitude: locationLongitude,
          expenseDate: expenseDate.toISOString(),
        });

        if (error) {
          setSaving(false);
          Alert.alert('Unable to save expense', error.message);
          return;
        }
      }

      setSaving(false);
      hapticSuccess();
      navigation.goBack();
      return;
    }

    setSaving(true);

    const { error } = await createExpense({
      groupId,
      title: cleanTitle,
      amount: Number(amount.toFixed(2)),
      paidBy: payerId!,
      splitType,
      category,
      splits: effectiveInputs,
      notes: notes.trim() || null,
      locationName: locationName.trim() || null,
      journeyStopId,
      latitude: locationLatitude,
      longitude: locationLongitude,
      expenseDate: expenseDate.toISOString(),
    });

    setSaving(false);

    if (error) {
      console.log(`Failed to create ${splitType} expense:`, error.message);
      Alert.alert('Unable to save expense', error.message);
      return;
    }

    hapticSuccess();
    navigation.goBack();
  };

  const displayName = (member: GroupMember) =>
    member.display_name?.trim() || member.full_name?.trim() || 'Member';

  const renderValueEditor = (member: GroupMember) => {
    const userId = member.user_id as string;
    const input = effectiveInputs.find((item) => item.userId === userId);
    const amountValue = sharesByUserId[userId] ?? 0;

    if (!input) return null;

    if (splitType === 'Equal') {
      return (
        <Text style={styles.shareAmount}>
          {formatCurrency(amountValue, currency)}
        </Text>
      );
    }

    return (
      <View style={styles.valueEditorContainer}>
        <View style={styles.valueInputRow}>
          {splitType === 'Exact' ? (
            <Text style={styles.valuePrefix}>{getCurrencySymbol(currency)}</Text>
          ) : null}

          <TextInput
            value={String(input.value || 0)}
            onChangeText={(text) => updateSplitValue(userId, text)}
            keyboardType={splitType === 'Shares' ? 'number-pad' : 'decimal-pad'}
            inputMode={splitType === 'Shares' ? 'numeric' : 'decimal'}
            style={styles.valueInput}
            selectTextOnFocus
            maxLength={splitType === 'Shares' ? 4 : 10}
          />

          {splitType === 'Percentage' ? (
            <Text style={styles.valueSuffix}>%</Text>
          ) : null}

          {splitType === 'Shares' ? (
            <Text style={styles.valueSuffix}>share</Text>
          ) : null}
        </View>

        <Text style={styles.calculatedAmount}>
          {formatCurrency(amountValue, currency)}
        </Text>
      </View>
    );
  };

  return (
    <>
      <StatusBar barStyle="light-content" backgroundColor="#06090F" />

      <SafeAreaView
        style={styles.safeArea}
        edges={['top', 'bottom', 'left', 'right']}
      >
        <View style={styles.container}>
          <View style={styles.header}>
            <Pressable
              style={styles.backButton}
              onPress={() => navigation.goBack()}
              hitSlop={10}
            >
              <Ionicons name="arrow-back" size={23} color="#FFFFFF" />
            </Pressable>

            <View style={styles.headerTextContainer}>
              <Text style={styles.headerTitle}>Add Expense</Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {groupName || 'Group'}
              </Text>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.section}>
              <Text style={styles.label}>Expense title</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="e.g. Dinner at the hotel"
                placeholderTextColor="#64748B"
                style={styles.input}
                maxLength={120}
                returnKeyType="next"
              />
            </View>

            <View style={styles.section}>
              <View style={styles.amountLabelRow}>
                <Text style={styles.label}>Amount</Text>
                <Pressable
                  style={styles.currencyToggleInlineBtn}
                  onPress={() => {
                    hapticSelection();
                    setShowCurrencyConverter((prev) => !prev);
                  }}
                >
                  <Ionicons name="globe-outline" size={13} color="#00E5FF" />
                  <Text style={styles.currencyToggleInlineText}>
                    {showCurrencyConverter ? 'Close Converter' : 'Convert Foreign'}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.amountInputWrapper}>
                <Text style={styles.currency}>{getCurrencySymbol(currency)}</Text>
                <TextInput
                  value={amountText}
                  onChangeText={setAmountText}
                  placeholder="0.00"
                  placeholderTextColor="#64748B"
                  style={styles.amountInput}
                  keyboardType="decimal-pad"
                  inputMode="decimal"
                />
              </View>
              <Text style={styles.helperText}>Group currency: {currency}</Text>

              {showCurrencyConverter && (
                <View style={styles.converterCard}>
                  <View style={styles.converterHeader}>
                    <View style={styles.converterHeaderTitleRow}>
                      <Ionicons name="calculator-outline" size={15} color="#00E5FF" />
                      <Text style={styles.converterTitle}>Manual Currency Converter</Text>
                    </View>
                    <Text style={styles.converterSubtitle}>
                      Enter custom exchange rate. 100% private, zero external API requests.
                    </Text>
                  </View>

                  <View style={styles.converterCurrenciesRow}>
                    {['USD', 'EUR', 'GBP', 'THB', 'AED', 'SGD', 'JPY'].map((curr) => {
                      const isActive = foreignCurrency === curr;
                      return (
                        <Pressable
                          key={curr}
                          style={[styles.converterCurrChip, isActive && styles.converterCurrChipActive]}
                          onPress={() => {
                            hapticSelection();
                            setForeignCurrency(curr);
                          }}
                        >
                          <Text style={[styles.converterCurrText, isActive && styles.converterCurrTextActive]}>
                            {curr}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <View style={styles.converterInputsRow}>
                    <View style={styles.converterInputCol}>
                      <Text style={styles.converterInputLabel}>Foreign ({foreignCurrency})</Text>
                      <TextInput
                        value={foreignAmountText}
                        onChangeText={setForeignAmountText}
                        placeholder="e.g. 500"
                        placeholderTextColor="#64748B"
                        style={styles.converterTextInput}
                        keyboardType="decimal-pad"
                        inputMode="decimal"
                      />
                    </View>

                    <View style={styles.converterInputCol}>
                      <Text style={styles.converterInputLabel}>Rate (1 {foreignCurrency} = ? {currency})</Text>
                      <TextInput
                        value={customExchangeRate}
                        onChangeText={setCustomExchangeRate}
                        placeholder="e.g. 86.50"
                        placeholderTextColor="#64748B"
                        style={styles.converterTextInput}
                        keyboardType="decimal-pad"
                        inputMode="decimal"
                      />
                    </View>
                  </View>

                  {convertedTotal > 0 && (
                    <View style={styles.converterResultBox}>
                      <View style={styles.converterResultTextRow}>
                        <Text style={styles.converterResultFormula}>
                          {foreignAmountText} {foreignCurrency} × {customExchangeRate}
                        </Text>
                        <Text style={styles.converterResultTotal}>
                          = {formatCurrency(convertedTotal, currency)}
                        </Text>
                      </View>
                      <Pressable style={styles.applyConvertedBtn} onPress={applyConvertedAmount}>
                        <Ionicons name="checkmark-circle" size={16} color="#06090F" />
                        <Text style={styles.applyConvertedBtnText}>
                          Apply {formatCurrency(convertedTotal, currency)}
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              )}
            </View>

            <View style={styles.section}>
              <Text style={styles.label}>Paid by</Text>
              <Pressable
                style={styles.payerSelector}
                onPress={() => setPayerPickerVisible(true)}
                disabled={loadingMembers || members.length === 0}
              >
                <View style={styles.payerSelectorIcon}>
                  <Ionicons name="wallet-outline" size={20} color="#00E5FF" />
                </View>
                <View style={styles.payerSelectorInfo}>
                  <Text style={styles.payerSelectorName} numberOfLines={1}>
                    {payerName}
                  </Text>
                  <Text style={styles.payerSelectorMeta}>
                    {isMultiPayer
                      ? `${Object.values(payerContributions).filter((v) => (parseFloat(v) || 0) > 0).length} people contributed`
                      : payerId === currentUserId
                        ? 'You paid this expense'
                        : 'Another group member paid this expense'}
                  </Text>
                </View>
                <Ionicons name="chevron-down" size={20} color="#94A3B8" />
              </Pressable>
              <Text style={styles.helperText}>
                The payer can be different from the people sharing the expense.
              </Text>
            </View>

            <View style={styles.section}>
              <Text style={styles.label}>Category</Text>
              <Pressable
                style={styles.categorySelector}
                onPress={() => setCategoryPickerVisible(true)}
                disabled={saving}
              >
                <View style={styles.categorySelectorIcon}>
                  <Ionicons name={EXPENSE_CATEGORY_ICONS[category]} size={19} color="#00E5FF" />
                </View>
                <View style={styles.payerSelectorInfo}>
                  <Text style={styles.payerSelectorName}>{category}</Text>
                  <Text style={styles.payerSelectorMeta}>Used for filtering and summaries</Text>
                </View>
                <Ionicons name="chevron-down" size={20} color="#94A3B8" />
              </Pressable>
            </View>

            <ExpenseLocationPicker
              stops={tripStops}
              selectedStopId={journeyStopId}
              locationName={locationName}
              onSelectStop={(stop) => {
                setJourneyStopId(stop.id);
                setLocationName(stop.name);
                setLocationLatitude(stop.latitude ?? null);
                setLocationLongitude(stop.longitude ?? null);
              }}
              onManualChange={(value) => {
                setJourneyStopId(null);
                setLocationName(value);
                setLocationLatitude(null);
                setLocationLongitude(null);
              }}
              onClear={() => {
                setJourneyStopId(null);
                setLocationName('');
                setLocationLatitude(null);
                setLocationLongitude(null);
              }}
              disabled={saving}
            />

            <ExpenseDatePicker
              value={expenseDate}
              onChange={setExpenseDate}
              disabled={saving}
            />

            <View style={styles.section}>
              <Text style={styles.label}>Notes (Optional)</Text>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                placeholder="Add invoice number, receipt note, or context..."
                placeholderTextColor="#64748B"
                style={[styles.input, { minHeight: 68, textAlignVertical: 'top', paddingTop: 12 }]}
                multiline
                maxLength={500}
                editable={!saving}
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.label}>Split type</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.splitSelector}
              >
                {SPLIT_OPTIONS.map((option) => {
                  const active = splitType === option.type;

                  return (
                    <Pressable
                      key={option.type}
                      onPress={() => changeSplitType(option.type)}
                      style={[
                        styles.splitOption,
                        active && styles.splitOptionActive,
                      ]}
                    >
                      <Ionicons
                        name={option.icon}
                        size={17}
                        color={active ? '#FFFFFF' : '#94A3B8'}
                      />
                      <Text
                        style={[
                          styles.splitOptionText,
                          active && styles.splitOptionTextActive,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Text style={styles.helperText}>
                {splitType === 'Equal'
                  ? 'Everyone selected shares the expense equally.'
                  : splitType === 'Exact'
                    ? 'Enter the exact amount each person owes.'
                    : splitType === 'Percentage'
                      ? 'Enter each person’s percentage. Total must be 100%.'
                      : 'Assign whole-number shares to each person.'}
              </Text>
            </View>

            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionHeaderText}>
                  <Text style={styles.label}>Participants</Text>
                  <Text style={styles.helperText}>
                    Select the active members who should share this expense.
                  </Text>
                </View>
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>
                    {selectedIds.length}
                  </Text>
                </View>
              </View>

              {families.length > 0 && members.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.familyQuickSelectRow}
                >
                  <Pressable
                    style={[
                      styles.familyQuickChip,
                      members.length > 0 && selectedIds.length === members.length && styles.familyQuickChipActive,
                    ]}
                    onPress={selectAllParticipants}
                  >
                    <Ionicons
                      name="people"
                      size={12}
                      color={selectedIds.length === members.length ? '#06090F' : '#00E5FF'}
                    />
                    <Text
                      style={[
                        styles.familyQuickChipText,
                        selectedIds.length === members.length && styles.familyQuickChipTextActive,
                      ]}
                    >
                      All ({members.length})
                    </Text>
                  </Pressable>
                  {families.map((fam, famIdx) => {
                    const activeFamIds = fam.members.map((m) => m.user_id).filter((id) =>
                      members.some((mem) => mem.user_id === id),
                    );
                    const allFamSelected =
                      activeFamIds.length > 0 && activeFamIds.every((id) => selectedIds.includes(id));
                    const famColor = getFamilyColorTheme(famIdx);
                    return (
                      <Pressable
                        key={fam.id}
                        style={[
                          styles.familyQuickChip,
                          { borderColor: famColor.border },
                          allFamSelected && {
                            backgroundColor: famColor.bg,
                            borderColor: famColor.accent,
                          },
                        ]}
                        onPress={() => toggleFamilySelection(fam)}
                      >
                        <Ionicons
                          name="people"
                          size={12}
                          color={allFamSelected ? '#FFFFFF' : famColor.accent}
                        />
                        <Text
                          style={[
                            styles.familyQuickChipText,
                            { color: allFamSelected ? '#FFFFFF' : famColor.text },
                          ]}
                        >
                          {fam.name} ({activeFamIds.length})
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {loadingMembers ? (
                <View style={styles.loadingCard}>
                  <ActivityIndicator color="#00E5FF" />
                  <Text style={styles.loadingText}>Loading members…</Text>
                </View>
              ) : members.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons
                    name="people-outline"
                    size={25}
                    color="#00E5FF"
                  />
                  <Text style={styles.emptyTitle}>
                    No active members found
                  </Text>
                  <Text style={styles.emptyText}>
                    Add or accept group members before creating an expense.
                  </Text>
                </View>
              ) : (
                <View style={styles.memberList}>
                  {members.map((member) => {
                    const userId = member.user_id as string;
                    const selected = selectedIds.includes(userId);
                    const isCurrentUser = userId === currentUserId;

                    return (
                      <View
                        key={member.id}
                        style={[
                          styles.memberRow,
                          selected && styles.memberRowSelected,
                        ]}
                      >
                        <Pressable
                          style={styles.memberMain}
                          onPress={() => toggleMember(userId)}
                        >
                          <View style={styles.avatar}>
                            <Text style={styles.avatarText}>
                              {displayName(member).charAt(0).toUpperCase()}
                            </Text>
                          </View>

                          <View style={styles.memberInfo}>
                            <Text style={styles.memberName} numberOfLines={1}>
                              {displayName(member)}
                            </Text>
                            {isCurrentUser ? (
                              <Text style={styles.memberMeta}>You</Text>
                            ) : null}
                          </View>

                          <View
                            style={[
                              styles.checkCircle,
                              selected && styles.checkCircleSelected,
                            ]}
                          >
                            {selected ? (
                              <Ionicons
                                name="checkmark"
                                size={16}
                                color="#FFFFFF"
                              />
                            ) : null}
                          </View>
                        </Pressable>

                        {selected ? renderValueEditor(member) : null}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>

            <View style={styles.summaryCard}>
              <View style={styles.summaryTextWrap}>
                <Text style={styles.summaryLabel}>
                  {selectedMembers.length}{' '}
                  {selectedMembers.length === 1 ? 'person' : 'people'}
                </Text>
                <Text style={styles.summaryTitle}>
                  {splitType} split
                </Text>
                <Text
                  style={[
                    styles.summaryStatus,
                    splitError ? styles.summaryStatusError : null,
                  ]}
                >
                  {splitError || `Total: ${formatCurrency(selectedTotal, currency)}`}
                </Text>
              </View>

              <Text style={styles.summaryAmount}>
                {formatCurrency(amount, currency)}
              </Text>
            </View>

            <Pressable
              style={[
                styles.saveButton,
                (saving || loadingMembers || !!splitError) &&
                  styles.saveButtonDisabled,
              ]}
              onPress={handleSave}
              disabled={saving || loadingMembers || !!splitError}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={21}
                    color="#FFFFFF"
                  />
                  <Text style={styles.saveButtonText}>Save Expense</Text>
                </>
              )}
            </Pressable>
          </ScrollView>
        </View>
      </SafeAreaView>

      <Modal
        visible={categoryPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCategoryPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.modalDismissArea} onPress={() => setCategoryPickerVisible(false)} />
          <View style={styles.payerModalCard}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Expense category</Text>
                <Text style={styles.modalSubtitle}>Choose a category for filtering and reports.</Text>
              </View>
              <Pressable style={styles.modalCloseButton} onPress={() => setCategoryPickerVisible(false)}>
                <Ionicons name="close" size={20} color="#CBD5E1" />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.payerList}>
              {EXPENSE_CATEGORIES.map((item) => {
                const selected = item === category;
                return (
                  <Pressable
                    key={item}
                    style={[styles.payerRow, selected && styles.payerRowSelected]}
                    onPress={() => { setCategory(item); setCategoryPickerVisible(false); }}
                    disabled={saving}
                  >
                    <View style={styles.categorySelectorIcon}>
                      <Ionicons name={EXPENSE_CATEGORY_ICONS[item]} size={19} color="#00E5FF" />
                    </View>
                    <View style={styles.memberInfo}>
                      <Text style={styles.memberName}>{item}</Text>
                    </View>
                    {selected ? <View style={styles.payerCheck}><Ionicons name="checkmark" size={17} color="#FFFFFF" /></View> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={payerPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPayerPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalDismissArea}
            onPress={() => setPayerPickerVisible(false)}
          />
          <View style={styles.payerModalCard}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Paid by</Text>
                <Text style={styles.modalSubtitle}>
                  {isMultiPayer
                    ? 'Enter each person’s contribution'
                    : 'Select the active member who paid this expense.'}
                </Text>
              </View>
              <Pressable
                style={styles.modalCloseButton}
                onPress={() => setPayerPickerVisible(false)}
              >
                <Ionicons name="close" size={20} color="#CBD5E1" />
              </Pressable>
            </View>

            {/* Payer Mode Switcher */}
            <View style={styles.payerModeSwitch}>
              <Pressable
                style={[styles.payerModeBtn, !isMultiPayer && styles.payerModeBtnActive]}
                onPress={() => setIsMultiPayer(false)}
              >
                <Ionicons name="person-outline" size={14} color={!isMultiPayer ? '#06090F' : '#94A3B8'} />
                <Text style={[styles.payerModeText, !isMultiPayer && styles.payerModeTextActive]}>Single Payer</Text>
              </Pressable>
              <Pressable
                style={[styles.payerModeBtn, isMultiPayer && styles.payerModeBtnActive]}
                onPress={() => {
                  setIsMultiPayer(true);
                  if (Object.keys(payerContributions).length === 0 && payerId && amount > 0) {
                    setPayerContributions({ [payerId]: amount.toFixed(2) });
                  }
                }}
              >
                <Ionicons name="people-outline" size={14} color={isMultiPayer ? '#06090F' : '#94A3B8'} />
                <Text style={[styles.payerModeText, isMultiPayer && styles.payerModeTextActive]}>Multiple People Paid</Text>
              </Pressable>
            </View>

            {isMultiPayer ? (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.payerList}
              >
                <Text style={styles.multiPayerInstruction}>
                  Enter the exact amount paid by each person. Total must sum to {formatCurrency(amount, currency)}.
                </Text>
                {members.map((member) => {
                  const userId = member.user_id as string;
                  const currentVal = payerContributions[userId] || '';
                  return (
                    <View key={member.id} style={styles.multiPayerRow}>
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{displayName(member).charAt(0).toUpperCase()}</Text>
                      </View>
                      <View style={styles.memberInfo}>
                        <Text style={styles.memberName} numberOfLines={1}>{displayName(member)}</Text>
                        {userId === currentUserId ? (
                          <Text style={styles.memberMeta}>You</Text>
                        ) : null}
                      </View>
                      <View style={styles.multiPayerInputWrap}>
                        <Text style={styles.currencyPrefix}>{currency}</Text>
                        <TextInput
                          value={currentVal}
                          onChangeText={(text) => {
                            const clean = text.replace(/[^0-9.]/g, '');
                            setPayerContributions((prev) => ({
                              ...prev,
                              [userId]: clean,
                            }));
                          }}
                          placeholder="0.00"
                          placeholderTextColor="#64748B"
                          keyboardType="decimal-pad"
                          style={styles.multiPayerInput}
                        />
                      </View>
                    </View>
                  );
                })}

                <View style={styles.multiPayerFooter}>
                  <View style={styles.multiPayerSummaryRow}>
                    <Text style={styles.multiPayerSummaryLabel}>Total Contributed:</Text>
                    <Text style={styles.multiPayerSummaryValue}>{formatCurrency(multiPayerTotal, currency)}</Text>
                  </View>
                  <View style={styles.multiPayerSummaryRow}>
                    <Text style={styles.multiPayerSummaryLabel}>Expense Amount:</Text>
                    <Text style={styles.multiPayerSummaryValue}>{formatCurrency(amount, currency)}</Text>
                  </View>
                  {Math.abs(multiPayerTotal - amount) > 0.01 ? (
                    <Text style={styles.multiPayerDiffError}>
                      {multiPayerTotal > amount
                        ? `Over by ${formatCurrency(multiPayerTotal - amount, currency)}`
                        : `Remaining: ${formatCurrency(amount - multiPayerTotal, currency)}`}
                    </Text>
                  ) : (
                    <Text style={styles.multiPayerMatchSuccess}>✓ Sum matches total expense</Text>
                  )}

                  <Pressable
                    style={[
                      styles.confirmMultiPayerBtn,
                      Math.abs(multiPayerTotal - amount) > 0.01 && styles.disabledButton,
                    ]}
                    onPress={() => {
                      if (Math.abs(multiPayerTotal - amount) <= 0.01) {
                        setPayerPickerVisible(false);
                      }
                    }}
                    disabled={Math.abs(multiPayerTotal - amount) > 0.01}
                  >
                    <Text style={styles.confirmMultiPayerBtnText}>Done</Text>
                  </Pressable>
                </View>
              </ScrollView>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.payerList}
              >
                {members.map((member) => {
                  const userId = member.user_id as string;
                  const selected = userId === payerId;

                  return (
                    <Pressable
                      key={member.id}
                      style={[
                        styles.payerRow,
                        selected && styles.payerRowSelected,
                      ]}
                      onPress={() => {
                        setPayerId(userId);
                        setIsMultiPayer(false);
                        setPayerPickerVisible(false);
                      }}
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>
                          {displayName(member).charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <View style={styles.memberInfo}>
                        <Text style={styles.memberName} numberOfLines={1}>
                          {displayName(member)}
                        </Text>
                        {userId === currentUserId ? (
                          <Text style={styles.memberMeta}>You</Text>
                        ) : null}
                      </View>
                      {selected ? (
                        <View style={styles.payerCheck}>
                          <Ionicons name="checkmark" size={17} color="#FFFFFF" />
                        </View>
                      ) : (
                        <View style={styles.payerEmptyCheck} />
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#06090F',
  },
  container: {
    flex: 1,
    backgroundColor: '#06090F',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 18,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#0E1524',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  headerTextContainer: {
    flex: 1,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 25,
    fontWeight: '700',
  },
  headerSubtitle: {
    color: '#94A3B8',
    fontSize: 14,
    marginTop: 4,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  section: {
    marginBottom: 22,
  },
  label: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 9,
  },
  input: {
    minHeight: 54,
    backgroundColor: '#0E1524',
    borderRadius: 16,
    paddingHorizontal: 16,
    color: '#FFFFFF',
    fontSize: 16,
  },
  amountInputWrapper: {
    minHeight: 64,
    backgroundColor: '#0E1524',
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  currency: {
    color: '#00E5FF',
    fontSize: 28,
    fontWeight: '800',
    marginRight: 8,
  },
  amountInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '700',
    paddingVertical: 10,
  },
  helperText: {
    color: '#64748B',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
  },
  categorySelector: {
    minHeight: 64,
    backgroundColor: '#0E1524',
    borderRadius: 16,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
  },
  categorySelectorIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: '#0F3333',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  payerSelector: {
    minHeight: 72,
    borderRadius: 18,
    backgroundColor: '#0E1524',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  payerSelectorIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#06090F',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  payerSelectorInfo: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  payerSelectorName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  payerSelectorMeta: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 3,
  },
  splitSelector: {
    gap: 9,
    paddingBottom: 1,
  },
  splitOption: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: '#0E1524',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: '#0E1524',
  },
  splitOptionActive: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
  },
  splitOptionText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
  splitOptionTextActive: {
    color: '#FFFFFF',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionHeaderText: {
    flex: 1,
    paddingRight: 12,
  },
  countBadge: {
    minWidth: 32,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  memberList: {
    gap: 10,
  },
  memberRow: {
    borderRadius: 18,
    backgroundColor: '#0E1524',
    padding: 12,
  },
  memberRowSelected: {
    borderWidth: 1,
    borderColor: '#00E5FF',
  },
  memberMain: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#06090F',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  avatarText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 17,
  },
  memberInfo: {
    flex: 1,
    minWidth: 0,
  },
  memberName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  memberMeta: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 3,
  },
  shareAmount: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 8,
  },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleSelected: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
  },
  valueEditorContainer: {
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#334155',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  valueInputRow: {
    minHeight: 42,
    minWidth: 120,
    borderRadius: 12,
    backgroundColor: '#06090F',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
  },
  valuePrefix: {
    color: '#00E5FF',
    fontSize: 15,
    fontWeight: '800',
    marginRight: 5,
  },
  valueInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    paddingVertical: 7,
    minWidth: 55,
  },
  valueSuffix: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 4,
  },
  calculatedAmount: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '800',
    marginLeft: 12,
  },
  loadingCard: {
    minHeight: 94,
    borderRadius: 18,
    backgroundColor: '#0E1524',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  loadingText: {
    color: '#94A3B8',
    fontSize: 13,
  },
  emptyCard: {
    borderRadius: 18,
    backgroundColor: '#0E1524',
    padding: 22,
    alignItems: 'center',
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginTop: 9,
  },
  emptyText: {
    color: '#94A3B8',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 6,
  },
  summaryCard: {
    minHeight: 94,
    borderRadius: 18,
    backgroundColor: '#0E1524',
    paddingHorizontal: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  summaryTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  summaryLabel: {
    color: '#64748B',
    fontSize: 12,
  },
  summaryTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginTop: 3,
  },
  summaryStatus: {
    color: '#94A3B8',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  summaryStatusError: {
    color: '#F87171',
  },
  summaryAmount: {
    color: '#00E5FF',
    fontSize: 18,
    fontWeight: '800',
  },
  saveButton: {
    minHeight: 56,
    borderRadius: 17,
    backgroundColor: '#00E5FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  saveButtonDisabled: {
    opacity: 0.5,
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  modalDismissArea: {
    flex: 1,
  },
  payerModalCard: {
    maxHeight: '75%',
    backgroundColor: '#06090F',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
  },
  modalHandle: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#334155',
    marginBottom: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '800',
  },
  modalSubtitle: {
    color: '#64748B',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
    maxWidth: 280,
  },
  modalCloseButton: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: '#0E1524',
    alignItems: 'center',
    justifyContent: 'center',
  },
  payerList: {
    gap: 9,
    paddingTop: 4,
    paddingBottom: 8,
  },
  payerRow: {
    minHeight: 62,
    borderRadius: 17,
    backgroundColor: '#0E1524',
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  payerRowSelected: {
    borderWidth: 1,
    borderColor: '#00E5FF',
  },
  payerCheck: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  payerEmptyCheck: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#475569',
  },
  payerModeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#06090F',
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  payerModeBtn: {
    flex: 1,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
  },
  payerModeBtnActive: {
    backgroundColor: '#00E5FF',
  },
  payerModeText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  payerModeTextActive: {
    color: '#06090F',
    fontWeight: '900',
  },
  multiPayerInstruction: {
    color: '#94A3B8',
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  multiPayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  multiPayerInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#06090F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2A3A50',
    paddingHorizontal: 10,
    width: 124,
    height: 40,
  },
  currencyPrefix: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
    marginRight: 4,
  },
  multiPayerInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'right',
    paddingVertical: 0,
  },
  multiPayerFooter: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  multiPayerSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  multiPayerSummaryLabel: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
  },
  multiPayerSummaryValue: {
    color: '#00E5FF',
    fontSize: 13,
    fontWeight: '900',
  },
  multiPayerDiffError: {
    color: '#F87171',
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'right',
    marginBottom: 8,
  },
  multiPayerMatchSuccess: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'right',
    marginBottom: 8,
  },
  confirmMultiPayerBtn: {
    backgroundColor: '#00E5FF',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 6,
  },
  confirmMultiPayerBtnText: {
    color: '#06090F',
    fontSize: 13,
    fontWeight: '900',
  },
  disabledButton: {
    opacity: 0.45,
  },
  amountLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  currencyToggleInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0, 229, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  currencyToggleInlineText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '700',
  },
  converterCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
    padding: 14,
    marginTop: 10,
  },
  converterHeader: {
    marginBottom: 10,
  },
  converterHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  converterTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  converterSubtitle: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '500',
  },
  converterCurrenciesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  converterCurrChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  converterCurrChipActive: {
    backgroundColor: 'rgba(0, 229, 255, 0.16)',
    borderColor: '#00E5FF',
  },
  converterCurrText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  converterCurrTextActive: {
    color: '#00E5FF',
  },
  converterInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  converterInputCol: {
    flex: 1,
  },
  converterInputLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 5,
  },
  converterTextInput: {
    backgroundColor: '#06090F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2A3A50',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  converterResultBox: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  converterResultTextRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  converterResultFormula: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
  },
  converterResultTotal: {
    color: '#00E5FF',
    fontSize: 14,
    fontWeight: '900',
  },
  applyConvertedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#00E5FF',
    borderRadius: 10,
    paddingVertical: 9,
  },
  applyConvertedBtnText: {
    color: '#06090F',
    fontSize: 12,
    fontWeight: '800',
  },
  familyQuickSelectRow: {
    gap: 8,
    paddingBottom: 10,
  },
  familyQuickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0E1524',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  familyQuickChipActive: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
  },
  familyQuickChipFamilyActive: {
    backgroundColor: '#7E22CE',
    borderColor: '#A855F7',
  },
  familyQuickChipText: {
    color: '#CBD5E1',
    fontSize: 11.5,
    fontWeight: '700',
  },
  familyQuickChipTextActive: {
    color: '#06090F',
    fontWeight: '900',
  },
  familyQuickChipFamilyTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});