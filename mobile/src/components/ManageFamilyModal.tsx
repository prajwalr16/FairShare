import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GroupMember } from '../services/memberService';
import { FamilyMutationPayload, GroupFamily } from '../services/familyService';
import { buildFamilyColorMap } from '../utils/familyBalances';
import { hapticSelection, hapticSuccess, hapticWarning } from '../utils/haptics';

interface ManageFamilyModalProps {
  visible: boolean;
  onClose: () => void;
  members: GroupMember[];
  families: GroupFamily[];
  initialEditFamily?: GroupFamily | null;
  canWrite: boolean;
  onCreateFamily: (payload: FamilyMutationPayload) => Promise<void>;
  onUpdateFamily: (familyId: string, payload: FamilyMutationPayload) => Promise<void>;
  onDeleteFamily: (familyId: string) => Promise<void>;
}

function getMemberName(m: GroupMember): string {
  return m.display_name?.trim() || m.full_name?.trim() || 'Member';
}

export function ManageFamilyModal({
  visible,
  onClose,
  members,
  families,
  initialEditFamily = null,
  canWrite,
  onCreateFamily,
  onUpdateFamily,
  onDeleteFamily,
}: ManageFamilyModalProps) {
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = Math.max(400, Math.round(windowHeight * 0.90));

  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingFamilyId, setEditingFamilyId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [headUserId, setHeadUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deletingFamily, setDeletingFamily] = useState<GroupFamily | null>(null);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active' && Boolean(m.user_id)),
    [members],
  );

  // Map userId -> family owning that user (for conflict indicator)
  const membershipLookup = useMemo(() => {
    const map = new Map<string, GroupFamily>();
    for (const fam of families) {
      for (const fm of fam.members) {
        map.set(fm.user_id, fam);
      }
    }
    return map;
  }, [families]);

  const familyColorMap = useMemo(() => buildFamilyColorMap(families), [families]);

  useEffect(() => {
    if (!visible) return;
    setErrorMsg(null);
    setDeletingFamily(null);

    if (initialEditFamily) {
      setMode('form');
      setEditingFamilyId(initialEditFamily.id);
      setName(initialEditFamily.name);
      const famIds = initialEditFamily.members.map((m) => m.user_id);
      setSelectedIds(famIds);
      setHeadUserId(initialEditFamily.head_user_id || famIds[0] || null);
    } else if (families.length === 0 && canWrite) {
      setMode('form');
      setEditingFamilyId(null);
      setName('');
      setSelectedIds([]);
      setHeadUserId(null);
    } else {
      setMode('list');
      setEditingFamilyId(null);
      setName('');
      setSelectedIds([]);
      setHeadUserId(null);
    }
  }, [visible, initialEditFamily, families.length, canWrite]);

  const startCreate = () => {
    void hapticSelection();
    setErrorMsg(null);
    setEditingFamilyId(null);
    setName('');
    setSelectedIds([]);
    setHeadUserId(null);
    setMode('form');
  };

  const startEdit = (fam: GroupFamily) => {
    void hapticSelection();
    setErrorMsg(null);
    setEditingFamilyId(fam.id);
    setName(fam.name);
    const famIds = fam.members.map((m) => m.user_id);
    setSelectedIds(famIds);
    setHeadUserId(fam.head_user_id || famIds[0] || null);
    setMode('form');
  };

  const toggleMember = (userId: string) => {
    void hapticSelection();
    setErrorMsg(null);
    setSelectedIds((prev) => {
      if (prev.includes(userId)) {
        const next = prev.filter((id) => id !== userId);
        if (headUserId === userId) {
          setHeadUserId(next[0] || null);
        }
        return next;
      }
      const next = [...prev, userId];
      if (!headUserId || !next.includes(headUserId)) {
        setHeadUserId(userId);
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (selectedIds.length === 0) {
      await hapticWarning();
      setErrorMsg('Select at least one member for this family.');
      return;
    }
    if (!headUserId || !selectedIds.includes(headUserId)) {
      await hapticWarning();
      setErrorMsg('Please select a Family Head / Default Payer.');
      return;
    }

    const cleanName = name.trim();
    setBusy(true);
    setErrorMsg(null);
    try {
      const payload: FamilyMutationPayload = {
        name: cleanName || null,
        member_user_ids: selectedIds,
        head_user_id: headUserId,
      };
      if (editingFamilyId) {
        await onUpdateFamily(editingFamilyId, payload);
      } else {
        await onCreateFamily(payload);
      }
      await hapticSuccess();
      setMode('list');
      setEditingFamilyId(null);
      if (families.length === 0) {
        onClose();
      }
    } catch (err: any) {
      await hapticWarning();
      setErrorMsg(err?.message || 'Unable to save family. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingFamily) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onDeleteFamily(deletingFamily.id);
      await hapticSuccess();
      setDeletingFamily(null);
    } catch (err: any) {
      await hapticWarning();
      setErrorMsg(err?.message || 'Unable to delete family.');
    } finally {
      setBusy(false);
    }
  };

  const selectedMemberObjects = useMemo(
    () => activeMembers.filter((m) => m.user_id && selectedIds.includes(m.user_id)),
    [activeMembers, selectedIds],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close family modal" />

        <KeyboardAvoidingView
          style={[styles.keyboardWrapper, { maxHeight: sheetMaxHeight }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.sheet, { maxHeight: sheetMaxHeight }]}>
            <View style={styles.dragHandle} />

            <View style={styles.header}>
              <View style={styles.headerInfo}>
                <Text style={styles.eyebrow}>OPTIONAL HOUSEHOLD GROUPING</Text>
                <Text style={styles.title}>
                  {mode === 'list'
                    ? 'Family Groups'
                    : editingFamilyId
                      ? 'Edit Family'
                      : 'Create Family'}
                </Text>
                <Text style={styles.subtitle}>
                  Combine individual balances under a family head so 1 person can settle for the whole household.
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color="#94A3B8" />
              </Pressable>
            </View>

            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled={true}
            >
              {errorMsg ? (
                <View style={styles.errorBanner}>
                  <Ionicons name="alert-circle" size={16} color="#EF4444" />
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              ) : null}

              {deletingFamily ? (
                <View style={styles.confirmCard}>
                  <Ionicons name="warning-outline" size={26} color="#F59E0B" />
                  <Text style={styles.confirmTitle}>Disband "{deletingFamily.name}"?</Text>
                  <Text style={styles.confirmText}>
                    Members will return to standalone individual balances. All expenses and past settlements remain untouched.
                  </Text>
                  <View style={styles.confirmActions}>
                    <Pressable
                      style={styles.confirmCancelBtn}
                      onPress={() => setDeletingFamily(null)}
                      disabled={busy}
                    >
                      <Text style={styles.confirmCancelText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      style={styles.confirmDeleteBtn}
                      onPress={() => void confirmDelete()}
                      disabled={busy}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.confirmDeleteText}>Disband Family</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : mode === 'list' ? (
                <>
                  {families.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Ionicons name="home-outline" size={30} color="#00E5FF" />
                      <Text style={styles.emptyTitle}>No families configured yet</Text>
                      <Text style={styles.emptyText}>
                        Splits still happen across every individual member. Create optional families if parents want to settle combined household totals together.
                      </Text>
                    </View>
                  ) : (
                    families.map((fam) => {
                      const famColor = familyColorMap.get(fam.id);
                      return (
                        <View
                          key={fam.id}
                          style={[
                            styles.familyCard,
                            famColor ? { borderColor: famColor.border } : null,
                          ]}
                        >
                          <View style={styles.familyCardTop}>
                            <View
                              style={[
                                styles.familyIcon,
                                famColor ? { backgroundColor: famColor.bg } : null,
                              ]}
                            >
                              <Ionicons
                                name="home"
                                size={16}
                                color={famColor?.accent || '#00E5FF'}
                              />
                            </View>
                            <View style={styles.flexOne}>
                              <Text style={styles.familyName}>{fam.name}</Text>
                              <Text style={styles.familyMeta}>
                                {fam.members.length} member{fam.members.length === 1 ? '' : 's'}
                                {fam.head_name ? ` • Head: ${fam.head_name}` : ''}
                              </Text>
                            </View>
                            {canWrite && (
                              <View style={styles.familyActions}>
                                <Pressable style={styles.iconActionBtn} onPress={() => startEdit(fam)}>
                                  <Ionicons name="pencil" size={14} color="#00E5FF" />
                                </Pressable>
                                <Pressable
                                  style={[styles.iconActionBtn, styles.iconDeleteBtn]}
                                  onPress={() => setDeletingFamily(fam)}
                                >
                                  <Ionicons name="trash-outline" size={14} color="#FF4B72" />
                                </Pressable>
                              </View>
                            )}
                          </View>

                          <View style={styles.memberPillsWrap}>
                            {fam.members.map((m) => (
                              <View
                                key={m.user_id}
                                style={[styles.memberChip, m.is_head && styles.memberChipHead]}
                              >
                                {m.is_head && <Ionicons name="star" size={10} color="#F59E0B" />}
                                <Text style={styles.memberChipText}>{m.full_name || 'Member'}</Text>
                              </View>
                            ))}
                          </View>
                        </View>
                      );
                    })
                  )}

                  {canWrite && (
                    <Pressable style={styles.primaryBtn} onPress={startCreate}>
                      <Ionicons name="add-circle-outline" size={18} color="#06090F" />
                      <Text style={styles.primaryBtnText}>Create New Family</Text>
                    </Pressable>
                  )}
                </>
              ) : (
                <>
                  {families.length > 0 && (
                    <Pressable
                      style={styles.backToListBtn}
                      onPress={() => {
                        setErrorMsg(null);
                        setMode('list');
                      }}
                    >
                      <Ionicons name="arrow-back" size={14} color="#00E5FF" />
                      <Text style={styles.backToListText}>All Families ({families.length})</Text>
                    </Pressable>
                  )}

                  <Text style={styles.label}>FAMILY NAME (OPTIONAL)</Text>
                  <TextInput
                    value={name}
                    onChangeText={(txt) => {
                      setName(txt);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder={(() => {
                      const headObj = selectedMemberObjects.find((m) => m.user_id === headUserId);
                      return headObj
                        ? `Auto: ${getMemberName(headObj)}'s Family (or type custom)`
                        : "Leave blank to auto-name from Family Head";
                    })()}
                    placeholderTextColor="#64748B"
                    style={styles.textInput}
                    maxLength={80}
                  />

                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.label}>SELECT FAMILY MEMBERS</Text>
                    <Text style={styles.countPill}>{selectedIds.length} selected</Text>
                  </View>

                  <View style={styles.membersList}>
                    {activeMembers.map((member) => {
                      const uid = member.user_id as string;
                      const isSelected = selectedIds.includes(uid);
                      const ownerFamily = membershipLookup.get(uid);
                      const blockedByOther = Boolean(ownerFamily && ownerFamily.id !== editingFamilyId);

                      return (
                        <Pressable
                          key={uid}
                          style={[
                            styles.memberRow,
                            isSelected && styles.memberRowSelected,
                            blockedByOther && styles.memberRowDisabled,
                          ]}
                          onPress={() => {
                            if (!blockedByOther) toggleMember(uid);
                          }}
                          disabled={blockedByOther}
                        >
                          <View style={styles.memberAvatar}>
                            <Text style={styles.memberAvatarText}>
                              {getMemberName(member).charAt(0).toUpperCase()}
                            </Text>
                          </View>
                          <View style={styles.flexOne}>
                            <View style={styles.memberTitleRow}>
                              <Text style={styles.memberRowName} numberOfLines={1}>
                                {getMemberName(member)}
                              </Text>
                              {member.is_placeholder ? (
                                <View style={styles.virtualTag}>
                                  <Text style={styles.virtualTagText}>Virtual</Text>
                                </View>
                              ) : null}
                            </View>
                            {blockedByOther && ownerFamily ? (
                              <Text
                                style={[
                                  styles.assignedElsewhereText,
                                  familyColorMap.get(ownerFamily.id)
                                    ? { color: familyColorMap.get(ownerFamily.id)!.text }
                                    : null,
                                ]}
                              >
                                Already in {ownerFamily.name}
                              </Text>
                            ) : null}
                          </View>

                          <View
                            style={[
                              styles.checkbox,
                              isSelected && styles.checkboxChecked,
                              blockedByOther && styles.checkboxDisabled,
                            ]}
                          >
                            {isSelected ? (
                              <Ionicons name="checkmark" size={14} color="#06090F" />
                            ) : blockedByOther ? (
                              <Ionicons name="lock-closed" size={12} color="#64748B" />
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>

                  {selectedMemberObjects.length > 0 && (
                    <View style={styles.headSection}>
                      <Text style={styles.label}>FAMILY HEAD / DEFAULT PAYER * (REQUIRED)</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.headChipsRow}
                      >
                        {selectedMemberObjects.map((m) => {
                          const uid = m.user_id as string;
                          const isHead = headUserId === uid;
                          return (
                            <Pressable
                              key={uid}
                              style={[styles.headChip, isHead && styles.headChipActive]}
                              onPress={() => {
                                void hapticSelection();
                                setErrorMsg(null);
                                setHeadUserId(uid);
                              }}
                            >
                              <Ionicons
                                name={isHead ? 'star' : 'star-outline'}
                                size={13}
                                color={isHead ? '#06090F' : '#F59E0B'}
                              />
                              <Text style={[styles.headChipText, isHead && styles.headChipTextActive]}>
                                {getMemberName(m)}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  )}

                  <Pressable
                    style={[styles.primaryBtn, busy && styles.disabledBtn]}
                    onPress={() => void handleSave()}
                    disabled={busy}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color="#06090F" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {editingFamilyId ? 'Save Family Changes' : 'Save Family'}
                      </Text>
                    )}
                  </Pressable>
                </>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.75)', justifyContent: 'flex-end' },
  keyboardWrapper: { width: '100%', flexShrink: 1, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#0B101E',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0, 229, 255, 0.3)',
    paddingTop: 10,
    overflow: 'hidden',
    width: '100%',
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#334155',
    alignSelf: 'center',
    marginBottom: 10,
    flexShrink: 0,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingBottom: 12,
    flexShrink: 0,
    gap: 10,
  },
  headerInfo: { flex: 1 },
  eyebrow: { color: '#00E5FF', fontSize: 9.5, fontWeight: '900', letterSpacing: 1 },
  title: { color: '#FFFFFF', fontSize: 20, fontWeight: '900', marginTop: 2 },
  subtitle: { color: '#94A3B8', fontSize: 11.5, lineHeight: 16, marginTop: 4 },
  closeBtn: { padding: 6, borderRadius: 16, backgroundColor: '#1E293B' },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0, width: '100%' },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 28 },
  flexOne: { flex: 1, minWidth: 0 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  errorText: { color: '#FCA5A5', fontSize: 12, fontWeight: '600', flex: 1 },
  emptyBox: {
    alignItems: 'center',
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  emptyTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', marginTop: 8 },
  emptyText: { color: '#94A3B8', fontSize: 12, textAlign: 'center', lineHeight: 17, marginTop: 6 },
  familyCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
  },
  familyCardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  familyIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 229, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  familyName: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  familyMeta: { color: '#94A3B8', fontSize: 11, marginTop: 2 },
  familyActions: { flexDirection: 'row', gap: 6 },
  iconActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(0, 229, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconDeleteBtn: { backgroundColor: 'rgba(255, 75, 114, 0.12)' },
  memberPillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#06090F',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  memberChipHead: { borderColor: 'rgba(245, 158, 11, 0.4)', backgroundColor: 'rgba(245, 158, 11, 0.08)' },
  memberChipText: { color: '#CBD5E1', fontSize: 11, fontWeight: '700' },
  backToListBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginBottom: 10,
    paddingVertical: 4,
  },
  backToListText: { color: '#00E5FF', fontSize: 12, fontWeight: '800' },
  label: {
    color: '#64748B',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 7,
    marginTop: 6,
  },
  textInput: {
    backgroundColor: '#0E1524',
    color: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 6,
  },
  countPill: { color: '#00E5FF', fontSize: 11, fontWeight: '800' },
  membersList: { gap: 6, marginBottom: 12 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#0E1524',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  memberRowSelected: {
    borderColor: 'rgba(0, 229, 255, 0.45)',
    backgroundColor: '#131D31',
  },
  memberRowDisabled: { opacity: 0.5 },
  memberAvatar: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#06090F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberAvatarText: { color: '#00E5FF', fontSize: 13, fontWeight: '800' },
  memberTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  memberRowName: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700', flexShrink: 1 },
  virtualTag: {
    backgroundColor: 'rgba(0, 229, 255, 0.12)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  virtualTagText: { color: '#00E5FF', fontSize: 9.5, fontWeight: '800' },
  assignedElsewhereText: { color: '#F59E0B', fontSize: 10.5, fontWeight: '700', marginTop: 2 },
  memberEmailText: { color: '#64748B', fontSize: 10.5, marginTop: 1 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: '#00E5FF', borderColor: '#00E5FF' },
  checkboxDisabled: { borderColor: '#334155', backgroundColor: '#0B101E' },
  headSection: { marginBottom: 14 },
  headChipsRow: { gap: 8, paddingVertical: 4 },
  headChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0E1524',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  headChipActive: { backgroundColor: '#F59E0B', borderColor: '#F59E0B' },
  headChipText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  headChipTextActive: { color: '#06090F', fontWeight: '900' },
  primaryBtn: {
    backgroundColor: '#00E5FF',
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  primaryBtnText: { color: '#06090F', fontSize: 14, fontWeight: '900' },
  disabledBtn: { opacity: 0.6 },
  confirmCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  confirmTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '900', marginTop: 8, textAlign: 'center' },
  confirmText: { color: '#94A3B8', fontSize: 12, textAlign: 'center', lineHeight: 17, marginTop: 6 },
  confirmActions: { flexDirection: 'row', gap: 10, marginTop: 16, width: '100%' },
  confirmCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#1E293B',
    alignItems: 'center',
  },
  confirmCancelText: { color: '#CBD5E1', fontSize: 13, fontWeight: '700' },
  confirmDeleteBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#EF4444',
    alignItems: 'center',
  },
  confirmDeleteText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
});
