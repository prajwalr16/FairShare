import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GroupBalance, GroupDebt, GroupOverview } from '../services/groupService';
import { GroupMember, getGroupMembers } from '../services/memberService';
import { FamilyBalance, FamilyDebt, GroupFamily } from '../services/familyService';
import { getGroupFinancialSummary } from '../services/financialService';
import { getGroupExpenses } from '../services/expenseService';
import { GroupSettlement, getGroupSettlements } from '../services/settlementService';
import {
  ExportExpenseItem,
  StatementData,
  buildNormalizedStatement,
  downloadGroupCsv,
  downloadGroupExcel,
  exportPrintableStatement,
} from '../utils/statementExport';
import { hapticMedium, hapticSelection, hapticSuccess } from '../utils/haptics';

interface ExportStatementModalProps {
  visible: boolean;
  onClose: () => void;
  groupId: string;
  group: GroupOverview | null;
  expenses: ExportExpenseItem[];
  settlements: GroupSettlement[];
  members?: GroupMember[];
  balances?: GroupBalance[];
  debts?: { simplified: GroupDebt[]; direct: GroupDebt[] };
  families?: GroupFamily[];
  familyBalances?: FamilyBalance[];
  familyDebts?: { simplified: FamilyDebt[]; direct: FamilyDebt[] };
  initialGroupByFamily?: boolean;
  initialSimplifyDebts?: boolean;
}

export function ExportStatementModal({
  visible,
  onClose,
  groupId,
  group,
  expenses,
  settlements,
  members = [],
  balances = [],
  debts = { simplified: [], direct: [] },
  families = [],
  familyBalances = [],
  familyDebts = { simplified: [], direct: [] },
  initialGroupByFamily = true,
  initialSimplifyDebts = true,
}: ExportStatementModalProps) {
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = Math.max(360, Math.round(windowHeight * 0.88));

  const [syncingData, setSyncingData] = useState(false);
  const [fullExpenses, setFullExpenses] = useState<ExportExpenseItem[]>(expenses);
  const [fullSettlements, setFullSettlements] = useState<GroupSettlement[]>(settlements);
  const [fullMembers, setFullMembers] = useState<GroupMember[]>(members);
  const [fullBalances, setFullBalances] = useState<GroupBalance[]>(balances);
  const [fullDebts, setFullDebts] = useState(debts);
  const [fullFamilies, setFullFamilies] = useState<GroupFamily[]>(families);
  const [fullFamilyBalances, setFullFamilyBalances] = useState<FamilyBalance[]>(familyBalances);
  const [fullFamilyDebts, setFullFamilyDebts] = useState(familyDebts);

  const [groupByFamily, setGroupByFamily] = useState(initialGroupByFamily);
  const [simplifyDebts, setSimplifyDebts] = useState(initialSimplifyDebts);
  const [dateRangeMode, setDateRangeMode] = useState<'all' | 'month' | '30d' | 'custom'>('all');
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');

  const [activeAction, setActiveAction] = useState<'excel' | 'csv' | 'pdf' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusIsError, setStatusIsError] = useState(false);

  // Reset baseline & sync unfiltered data whenever modal opens
  useEffect(() => {
    if (!visible) return;
    setFullExpenses(expenses);
    setFullSettlements(settlements);
    setFullMembers(members);
    setFullBalances(balances);
    setFullDebts(debts);
    setFullFamilies(families);
    setFullFamilyBalances(familyBalances);
    setFullFamilyDebts(familyDebts);
    setGroupByFamily(initialGroupByFamily);
    setSimplifyDebts(initialSimplifyDebts);
    setDateRangeMode('all');
    setFromDateInput('');
    setToDateInput('');
    setStatusMessage(null);
    setStatusIsError(false);

    if (!groupId) return;
    let cancelled = false;
    const controller = new AbortController();

    const syncFullSnapshot = async () => {
      setSyncingData(true);
      try {
        const [expRes, stRes, finRes, memRes] = await Promise.all([
          getGroupExpenses(groupId, undefined, 'All', 'all', controller.signal),
          getGroupSettlements(groupId),
          getGroupFinancialSummary(groupId, controller.signal),
          getGroupMembers(groupId, controller.signal),
        ]);
        if (cancelled) return;

        if (!expRes.error && Array.isArray(expRes.data)) {
          setFullExpenses(expRes.data);
        }
        if (!stRes.error && Array.isArray(stRes.data)) {
          setFullSettlements(stRes.data);
        }
        if (!finRes.error && finRes.data) {
          setFullBalances(finRes.data.balances || []);
          setFullDebts({
            simplified: finRes.data.simplified || [],
            direct: finRes.data.direct || [],
          });
          setFullFamilies(finRes.data.families || []);
          setFullFamilyBalances(finRes.data.family_balances || []);
          setFullFamilyDebts({
            simplified: finRes.data.family_simplified || [],
            direct: finRes.data.family_direct || [],
          });
        }
        if (!memRes.error && Array.isArray(memRes.data)) {
          setFullMembers(memRes.data);
        }
      } catch {
        // Keep cached/prop data seamlessly on offline fallback
      } finally {
        if (!cancelled) setSyncingData(false);
      }
    };

    void syncFullSnapshot();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visible, groupId]);

  const hasFamilies = useMemo(
    () =>
      fullFamilies.length > 0 ||
      fullFamilyBalances.some((fb) => fb.is_family) ||
      fullFamilyDebts.simplified.length > 0 ||
      fullFamilyDebts.direct.length > 0,
    [fullFamilies.length, fullFamilyBalances, fullFamilyDebts.direct.length, fullFamilyDebts.simplified.length],
  );

  const effectiveDateRange = useMemo(() => {
    const today = new Date();
    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (dateRangeMode === 'month') {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      return { fromDate: toIso(start), toDate: toIso(today) };
    }
    if (dateRangeMode === '30d') {
      const start = new Date(today.getTime() - 29 * 86400000);
      return { fromDate: toIso(start), toDate: toIso(today) };
    }
    if (dateRangeMode === 'custom') {
      const isoRx = /^\d{4}-\d{2}-\d{2}$/;
      return {
        fromDate: isoRx.test(fromDateInput.trim()) ? fromDateInput.trim() : null,
        toDate: isoRx.test(toDateInput.trim()) ? toDateInput.trim() : null,
      };
    }
    return { fromDate: null, toDate: null };
  }, [dateRangeMode, fromDateInput, toDateInput]);

  const statementPayload: StatementData | null = useMemo(() => {
    if (!group) return null;
    return {
      group,
      expenses: fullExpenses,
      settlements: fullSettlements,
      members: fullMembers,
      balances: fullBalances,
      simplifiedDebts: fullDebts.simplified,
      directDebts: fullDebts.direct,
      familyBalances: fullFamilyBalances,
      familySimplifiedDebts: fullFamilyDebts.simplified,
      familyDirectDebts: fullFamilyDebts.direct,
      options: {
        groupByFamily: hasFamilies ? groupByFamily : false,
        simplifyDebts,
        fromDate: effectiveDateRange.fromDate,
        toDate: effectiveDateRange.toDate,
      },
    };
  }, [
    effectiveDateRange.fromDate,
    effectiveDateRange.toDate,
    fullBalances,
    fullDebts.direct,
    fullDebts.simplified,
    fullExpenses,
    fullFamilyBalances,
    fullFamilyDebts.direct,
    fullFamilyDebts.simplified,
    fullMembers,
    fullSettlements,
    group,
    groupByFamily,
    hasFamilies,
    simplifyDebts,
  ]);

  const previewSummary = useMemo(
    () => (statementPayload ? buildNormalizedStatement(statementPayload) : null),
    [statementPayload],
  );

  if (!group || !statementPayload || !previewSummary) return null;

  const setFeedback = (message: string, isError = false) => {
    setStatusMessage(message);
    setStatusIsError(isError);
  };

  // Fire haptic without awaiting before browser blob/popup triggers so user gesture stays intact
  const handleExportExcel = async () => {
    void hapticMedium();
    setActiveAction('excel');
    setFeedback('Preparing Excel report...');
    try {
      const ok = await downloadGroupExcel(statementPayload);
      if (ok) {
        void hapticSuccess();
        setFeedback(
          Platform.OS === 'web'
            ? 'Excel workbook (.xlsx) downloaded!'
            : 'Statement ready in share sheet!',
        );
        setTimeout(() => {
          setStatusMessage(null);
          onClose();
        }, 1100);
      } else {
        setFeedback('Could not export Excel file. Please try CSV or check browser permissions.', true);
      }
    } catch (err: any) {
      setFeedback(err?.message || 'Error generating Excel workbook.', true);
    } finally {
      setActiveAction(null);
    }
  };

  const handleExportCsv = async () => {
    void hapticMedium();
    setActiveAction('csv');
    setFeedback('Preparing CSV spreadsheet...');
    try {
      const ok = await downloadGroupCsv(statementPayload);
      if (ok) {
        void hapticSuccess();
        setFeedback(
          Platform.OS === 'web'
            ? 'CSV statement (.csv) downloaded!'
            : 'CSV ready in share sheet!',
        );
        setTimeout(() => {
          setStatusMessage(null);
          onClose();
        }, 1100);
      } else {
        setFeedback('Failed to export CSV. Please check storage or browser download permissions.', true);
      }
    } catch (err: any) {
      setFeedback(err?.message || 'Error exporting statement. Please try again.', true);
    } finally {
      setActiveAction(null);
    }
  };

  const handlePrintPdf = async () => {
    void hapticMedium();
    setActiveAction('pdf');
    setFeedback(Platform.OS === 'web' ? 'Opening printable PDF report...' : 'Preparing executive report...');
    try {
      const method = await exportPrintableStatement(statementPayload);
      if (method === 'popup' || method === 'iframe' || method === 'download' || method === 'share') {
        void hapticSuccess();
        const msg =
          method === 'download'
            ? 'Downloaded printable HTML report (open and print to Save as PDF).'
            : method === 'iframe'
            ? 'Print / Save as PDF dialog opened!'
            : method === 'share'
            ? 'Executive report shared!'
            : 'Statement opened in a new tab — click Print / Save as PDF.';
        setFeedback(msg);
        setTimeout(() => {
          setStatusMessage(null);
          onClose();
        }, 1200);
      } else {
        setFeedback('Unable to open print preview or download report on this device.', true);
      }
    } catch (err: any) {
      setFeedback(err?.message || 'Unable to generate PDF statement.', true);
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={[styles.sheet, { maxHeight: sheetMaxHeight }]}>
          <View style={styles.dragHandle} />
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Text style={styles.title}>Export Statement</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {group.name} &bull; Expenses, Locations &amp; Balances
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void hapticSelection();
                onClose();
              }}
              hitSlop={10}
            >
              <Ionicons name="close" size={24} color="#FFFFFF" />
            </Pressable>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Preview pill + Sync indicator */}
            <View style={styles.previewBanner}>
              <View style={styles.previewLeft}>
                {syncingData ? (
                  <ActivityIndicator size="small" color="#00E5FF" />
                ) : (
                  <Ionicons name="checkmark-circle" size={16} color="#10B981" />
                )}
                <Text style={styles.previewText}>
                  {syncingData
                    ? 'Syncing latest expenses & balances...'
                    : `${previewSummary.expenseRows.length} expenses • ${previewSummary.settlementRows.length} settlements • ${previewSummary.debtRows.length} to pay`}
                </Text>
              </View>
              <Text style={styles.previewSubtext}>
                Includes Paid By, Where Spent, Balances &amp; Who Owes Whom
              </Text>
            </View>

            {/* Export Filters matching UI */}
            <View style={styles.filtersCard}>
              <Text style={styles.filtersHeading}>Export Filters</Text>

              {hasFamilies && (
                <View style={styles.filterRow}>
                  <View style={styles.filterTextWrap}>
                    <Text style={styles.filterTitle}>Group by Member Group</Text>
                    <Text style={styles.filterDesc}>
                      {groupByFamily
                        ? 'Combine balances & show member group breakdowns'
                        : 'Export individual member balances & debts'}
                    </Text>
                  </View>
                  <Switch
                    value={groupByFamily}
                    onValueChange={(val) => {
                      void hapticSelection();
                      setGroupByFamily(val);
                    }}
                    trackColor={{ false: '#334155', true: '#A855F7' }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              )}

              <View style={[styles.filterRow, hasFamilies && styles.filterRowBorder]}>
                <View style={styles.filterTextWrap}>
                  <Text style={styles.filterTitle}>Simplify Debts</Text>
                  <Text style={styles.filterDesc}>
                    {simplifyDebts
                      ? 'Minimum transfers needed to settle all balances'
                      : 'Direct pairwise who-owes-whom relationships'}
                  </Text>
                </View>
                <Switch
                  value={simplifyDebts}
                  onValueChange={(val) => {
                    void hapticSelection();
                    setSimplifyDebts(val);
                  }}
                  trackColor={{ false: '#334155', true: '#00E5FF' }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <View style={styles.filterRowBorder}>
                <Text style={styles.filterTitle}>Date Range</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, marginTop: 8 }}
                >
                  {([
                    ['all', 'All Time'],
                    ['month', 'This Month'],
                    ['30d', 'Last 30 Days'],
                    ['custom', 'Custom'],
                  ] as const).map(([modeKey, label]) => {
                    const active = dateRangeMode === modeKey;
                    return (
                      <Pressable
                        key={modeKey}
                        onPress={() => {
                          void hapticSelection();
                          setDateRangeMode(modeKey);
                        }}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: active ? '#00E5FF' : 'rgba(255,255,255,0.1)',
                          backgroundColor: active ? 'rgba(0,229,255,0.14)' : '#06090F',
                        }}
                      >
                        <Text
                          style={{
                            color: active ? '#00E5FF' : '#94A3B8',
                            fontSize: 11,
                            fontWeight: active ? '800' : '600',
                          }}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {dateRangeMode === 'custom' && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                    <TextInput
                      value={fromDateInput}
                      onChangeText={setFromDateInput}
                      placeholder="From YYYY-MM-DD"
                      placeholderTextColor="#64748B"
                      style={{
                        flex: 1,
                        backgroundColor: '#06090F',
                        color: '#FFFFFF',
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: 'rgba(255,255,255,0.1)',
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        fontSize: 12,
                      }}
                    />
                    <TextInput
                      value={toDateInput}
                      onChangeText={setToDateInput}
                      placeholder="To YYYY-MM-DD"
                      placeholderTextColor="#64748B"
                      style={{
                        flex: 1,
                        backgroundColor: '#06090F',
                        color: '#FFFFFF',
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: 'rgba(255,255,255,0.1)',
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        fontSize: 12,
                      }}
                    />
                  </View>
                )}
              </View>
            </View>

            <View style={styles.optionsContainer}>
              {/* Excel Option */}
              <Pressable
                style={[styles.optionCard, activeAction !== null && styles.optionDisabled]}
                onPress={handleExportExcel}
                disabled={activeAction !== null}
              >
                <View style={styles.iconBoxExcel}>
                  <Ionicons name="grid-outline" size={23} color="#22C55E" />
                </View>
                <View style={styles.optionTextContainer}>
                  <Text style={styles.optionTitle}>
                    {Platform.OS === 'web' ? 'Download Excel Workbook (.xlsx)' : 'Share Excel-Ready Report'}
                  </Text>
                  <Text style={styles.optionDescription}>
                    Multi-tab OOXML Excel (.xlsx) with Summary, Who Owes Whom, Locations &amp; Expenses
                  </Text>
                </View>
                {activeAction === 'excel' ? (
                  <ActivityIndicator size="small" color="#22C55E" />
                ) : (
                  <Ionicons name="download-outline" size={20} color="#64748B" />
                )}
              </Pressable>

              {/* CSV Option */}
              <Pressable
                style={[styles.optionCard, activeAction !== null && styles.optionDisabled]}
                onPress={handleExportCsv}
                disabled={activeAction !== null}
              >
                <View style={styles.iconBoxCsv}>
                  <Ionicons name="document-text-outline" size={23} color="#10B981" />
                </View>
                <View style={styles.optionTextContainer}>
                  <Text style={styles.optionTitle}>
                    {Platform.OS === 'web' ? 'Download CSV Spreadsheet (.csv)' : 'Share CSV Data'}
                  </Text>
                  <Text style={styles.optionDescription}>
                    UTF-8 BOM CSV with Who Owes Whom, Where Spent &amp; itemized activity ledger
                  </Text>
                </View>
                {activeAction === 'csv' ? (
                  <ActivityIndicator size="small" color="#10B981" />
                ) : (
                  <Ionicons name="download-outline" size={20} color="#64748B" />
                )}
              </Pressable>

              {/* Printable PDF / Share Report Option */}
              <Pressable
                style={[styles.optionCard, activeAction !== null && styles.optionDisabled]}
                onPress={handlePrintPdf}
                disabled={activeAction !== null}
              >
                <View style={styles.iconBoxPdf}>
                  <Ionicons name={Platform.OS === 'web' ? 'print-outline' : 'share-social-outline'} size={23} color="#00E5FF" />
                </View>
                <View style={styles.optionTextContainer}>
                  <Text style={styles.optionTitle}>
                    {Platform.OS === 'web' ? 'Print / Save as PDF Report' : 'Share Executive Report'}
                  </Text>
                  <Text style={styles.optionDescription}>
                    {Platform.OS === 'web'
                      ? 'Clean print-ready report with KPI cards, location & category analytics, and payment plan'
                      : 'Human-readable summary with balances, who owes whom & expenses'}
                  </Text>
                </View>
                {activeAction === 'pdf' ? (
                  <ActivityIndicator size="small" color="#00E5FF" />
                ) : (
                  <Ionicons name="chevron-forward" size={20} color="#64748B" />
                )}
              </Pressable>
            </View>

            {statusMessage && (
              <Text style={[styles.statusText, statusIsError && styles.statusTextError]}>
                {statusMessage}
              </Text>
            )}
          </ScrollView>

          <Pressable
            style={styles.cancelButton}
            onPress={() => {
              void hapticSelection();
              onClose();
            }}
          >
            <Text style={styles.cancelButtonText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  sheet: {
    backgroundColor: '#0B101E',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0, 229, 255, 0.3)',
  },
  dragHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(148, 163, 184, 0.35)',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  headerLeft: {
    flex: 1,
    paddingRight: 10,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '900',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 3,
  },
  bodyScroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  bodyContent: {
    paddingBottom: 6,
  },
  previewBanner: {
    backgroundColor: '#0E1524',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
    padding: 12,
    marginBottom: 12,
    gap: 4,
  },
  previewLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '800',
    flex: 1,
  },
  previewSubtext: {
    color: '#64748B',
    fontSize: 11,
  },
  filtersCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    padding: 14,
    marginBottom: 12,
    gap: 10,
  },
  filtersHeading: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  filterRowBorder: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    paddingTop: 10,
  },
  filterTextWrap: {
    flex: 1,
  },
  filterTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  filterDesc: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  optionsContainer: {
    gap: 10,
    marginBottom: 10,
  },
  optionCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  optionDisabled: {
    opacity: 0.6,
  },
  iconBoxExcel: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconBoxCsv: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconBoxPdf: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 229, 255, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionTextContainer: {
    flex: 1,
  },
  optionTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  optionDescription: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },
  statusText: {
    color: '#00E5FF',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 8,
    fontWeight: '700',
  },
  statusTextError: {
    color: '#FB7185',
  },
  cancelButton: {
    paddingVertical: 11,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    marginTop: 4,
  },
  cancelButtonText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '700',
  },
});
