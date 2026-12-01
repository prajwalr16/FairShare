import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  TextInput,
  ActivityIndicator,
  Platform,
  Image,
  ScrollView,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { GroupDebt as Debt } from '../services/groupService';
import type { FamilyDebt } from '../services/familyService';
import {
  calculateFamilySettlePreview,
  formatFamilyBreakdownSummary,
  resolveDefaultFamilyPayer,
} from '../utils/familyBalances';
import { formatCurrency } from '../utils/currency';
import {
  buildUpiUri,
  getUpiQrCodeUrl,
  getUpiQrCodeFallbackUrl,
  isValidUpiId,
  openUpiApp,
  openDirectUpiApp,
  openWhatsAppReminder,
  SupportedUpiApp,
  COMMON_UPI_HANDLES,
} from '../utils/upi';
import { hapticMedium, hapticSelection, hapticSuccess, hapticWarning } from '../utils/haptics';

interface SettleUpModalProps {
  visible: boolean;
  onClose: () => void;
  debt: Debt | null;
  familyDebt?: FamilyDebt | null;
  familyHeadUserId?: string | null;
  currentUserId?: string | null;
  currency: string;
  submitting: boolean;
  onSubmit: (amount: number, note: string) => Promise<void>;
  onSubmitFamily?: (payload: { payerUserId: string; amount: number; note: string }) => Promise<void>;
  groupName?: string;
}

export function SettleUpModal({
  visible,
  onClose,
  debt,
  familyDebt = null,
  familyHeadUserId = null,
  currentUserId = null,
  currency,
  submitting,
  onSubmit,
  onSubmitFamily,
  groupName,
}: SettleUpModalProps) {
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = Math.max(360, Math.round(windowHeight * 0.90));
  const scrollViewRef = useRef<ScrollView>(null);
  const upiCardYRef = useRef(0);
  const qrLocalYRef = useRef(0);

  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [upiId, setUpiId] = useState('');
  const [selectedPayerId, setSelectedPayerId] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [useFallbackQr, setUseFallbackQr] = useState(false);
  const [upiStatus, setUpiStatus] = useState<string | null>(null);

  const activeTarget = familyDebt || debt;
  const payeeKey = activeTarget
    ? (activeTarget.to_user_id || activeTarget.to_name.toLowerCase().replace(/\s+/g, ''))
    : '';

  useEffect(() => {
    if (!showQr) return;
    const timer = setTimeout(() => {
      const targetY = Math.max(0, upiCardYRef.current + qrLocalYRef.current - 16);
      scrollViewRef.current?.scrollTo({ y: targetY, animated: true });
    }, 90);
    return () => clearTimeout(timer);
  }, [showQr]);

  useEffect(() => {
    const target = familyDebt || debt;
    if (target) {
      setAmount(Number(target.amount).toFixed(2));
      setNote(
        familyDebt
          ? `${familyDebt.from_name} settlement`
          : (currency || 'INR').trim().toUpperCase() === 'INR'
          ? 'UPI settlement'
          : 'Settlement payment',
      );
      setShowQr(false);
      setUseFallbackQr(false);
      setUpiStatus(null);

      if (familyDebt) {
        setSelectedPayerId(
          resolveDefaultFamilyPayer(
            familyDebt.from_members,
            familyHeadUserId,
            currentUserId,
          ),
        );
      } else {
        setSelectedPayerId(debt?.from_user_id || '');
      }

      // Restore previously saved real UPI ID for this payee if available
      const key = target.to_user_id || target.to_name.toLowerCase().replace(/\s+/g, '');
      void AsyncStorage.getItem(`fairshare:upi_vpa:${key}`).then(saved => {
        if (saved && isValidUpiId(saved)) {
          setUpiId(saved);
        } else {
          setUpiId('');
        }
      });
    } else {
      setAmount('');
      setNote('');
      setUpiId('');
      setSelectedPayerId('');
    }
  }, [debt, familyDebt, familyHeadUserId, currentUserId]);

  if (!activeTarget) return null;

  const numAmount = Number(amount.replace(/,/g, '').trim()) || 0;
  const payeeName = activeTarget.to_name || (activeTarget as any).to_user_name || 'Member';
  const isFamilyMode = Boolean(familyDebt);
  const familyPreviewMembers = familyDebt
    ? calculateFamilySettlePreview(numAmount, familyDebt.from_members)
    : [];
  const breakdownSummary = familyDebt
    ? formatFamilyBreakdownSummary(
        familyPreviewMembers.map((m) => ({ ...m, contribution_amount: m.previewAmount })),
        currency,
      )
    : '';
  const isINR = (currency || 'INR').toUpperCase() === 'INR';
  const isUpiValid = isValidUpiId(upiId);

  const upiUri = buildUpiUri({
    payeeUpiId: upiId.trim(),
    payeeName,
    amount: numAmount,
    note: note || 'FairShare settlement',
  });

  const handleUpiChange = (text: string) => {
    setUpiId(text);
    setUseFallbackQr(false);
    if (isValidUpiId(text) && payeeKey) {
      void AsyncStorage.setItem(`fairshare:upi_vpa:${payeeKey}`, text.trim());
    }
  };

  const handleApplyHandle = (suffix: string) => {
    const raw = upiId.trim();
    const prefix = raw.includes('@') ? raw.split('@')[0] : (raw || activeTarget.to_name.toLowerCase().replace(/\s+/g, ''));
    const complete = `${prefix.trim()}${suffix}`;
    setUpiId(complete);
    setUseFallbackQr(false);
    if (isValidUpiId(complete) && payeeKey) {
      void AsyncStorage.setItem(`fairshare:upi_vpa:${payeeKey}`, complete);
    }
  };

  const handlePayUpi = async () => {
    await hapticMedium();
    if (numAmount <= 0) {
      setUpiStatus('Enter a valid amount first');
      return;
    }

    if (!isUpiValid) {
      setShowQr(true);
      setUpiStatus('Enter payee’s actual UPI ID (e.g. 9876543210@paytm) to proceed');
      return;
    }

    if (Platform.OS === 'web') {
      setShowQr(true);
      setUpiStatus('Scan QR code with Google Pay, PhonePe, or Paytm on your phone');
      return;
    }

    const opened = await openUpiApp({
      payeeUpiId: upiId.trim(),
      payeeName,
      amount: numAmount,
      note: note || 'FairShare settlement',
    });

    if (!opened) {
      setShowQr(true);
      setUpiStatus('UPI app not found. Scan the QR code below.');
    } else {
      setUpiStatus('Payment initiated in UPI app. Record payment below once done.');
    }
  };

  const handlePayDirect = async (app: SupportedUpiApp) => {
    await hapticMedium();
    if (numAmount <= 0) {
      setUpiStatus('Enter a valid amount first');
      return;
    }

    if (!isUpiValid) {
      setShowQr(true);
      setUpiStatus('Enter payee’s actual UPI ID (e.g. 9876543210@paytm) to proceed');
      return;
    }

    if (Platform.OS === 'web') {
      setShowQr(true);
      setUpiStatus('Scan QR code with Google Pay, PhonePe, or Paytm on your phone');
      return;
    }

    const appName = app === 'gpay' ? 'Google Pay' : app === 'phonepe' ? 'PhonePe' : app === 'paytm' ? 'Paytm' : 'UPI';
    const opened = await openDirectUpiApp(app, {
      payeeUpiId: upiId.trim(),
      payeeName,
      amount: numAmount,
      note: note || 'FairShare settlement',
    });

    if (!opened) {
      setShowQr(true);
      setUpiStatus(`${appName} not found. Scan the QR code below.`);
    } else {
      setUpiStatus(`Payment initiated in ${appName}. Record payment below once done.`);
    }
  };

  const handleSendReminder = async () => {
    await hapticMedium();
    const sent = await openWhatsAppReminder({
      payeeName,
      amount: numAmount,
      currency,
      groupName,
      payeeUpiId: isUpiValid ? upiId.trim() : undefined,
      breakdownText: breakdownSummary || undefined,
    });
    if (sent) {
      setUpiStatus('WhatsApp opened with payment reminder.');
    }
  };

  const handleSubmit = async () => {
    if (numAmount <= 0) {
      await hapticWarning();
      setUpiStatus('Please enter a valid settlement amount.');
      return;
    }
    if (numAmount - Number(activeTarget.amount) > 0.005) {
      await hapticWarning();
      setUpiStatus(`Amount cannot exceed the outstanding balance (${formatCurrency(activeTarget.amount, currency)}).`);
      return;
    }
    try {
      if (isFamilyMode && familyDebt && onSubmitFamily) {
        const payer = selectedPayerId || familyDebt.from_user_id;
        await onSubmitFamily({ payerUserId: payer, amount: numAmount, note });
      } else {
        await onSubmit(numAmount, note);
      }
      await hapticSuccess();
    } catch (err: any) {
      await hapticWarning();
      setUpiStatus(err?.message || 'Unable to record payment.');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            hapticSelection();
            onClose();
          }}
          accessibilityLabel="Close settle up modal"
        />

        <KeyboardAvoidingView
          style={[styles.keyboardWrapper, { maxHeight: sheetMaxHeight }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.settleSheet, { maxHeight: sheetMaxHeight }]}>
            <View style={styles.dragHandle} />

            {/* Pinned Header */}
            <View style={styles.modalHeader}>
              <View style={styles.headerTitleCol}>
                <Text style={styles.modalTitle}>
                  {isFamilyMode ? 'Settle Group Debt' : 'Settle Up'}
                </Text>
                <Text style={styles.modalSubtitle}>
                  {isFamilyMode && familyDebt ? (
                    <>
                      <Text style={styles.familyHighlight}>{familyDebt.from_name}</Text> → Pay to{' '}
                      <Text style={styles.highlightName}>{payeeName}</Text>
                    </>
                  ) : (
                    <>
                      Pay to <Text style={styles.highlightName}>{payeeName}</Text>
                    </>
                  )}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  hapticSelection();
                  onClose();
                }}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color="#FFFFFF" />
              </Pressable>
            </View>

            {/* Scrollable Body (supports QR code expansion, small viewports, Web & Native) */}
            <ScrollView
              ref={scrollViewRef}
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetScrollContent}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled={true}
            >
              {/* Member Group Breakdown & Representative Payer Selection */}
              {isFamilyMode && familyDebt && (
                <View style={styles.familyBreakdownCard}>
                  <View style={styles.familyBreakdownHeader}>
                    <View style={styles.familyBreakdownTitleRow}>
                      <Ionicons name="people" size={15} color="#A855F7" />
                      <Text style={styles.familyBreakdownTitle}>
                        {familyDebt.from_name} Breakdown
                      </Text>
                    </View>
                    <Text style={styles.familyBreakdownTotal}>
                      {formatCurrency(numAmount, currency)}
                    </Text>
                  </View>

                  <View style={styles.breakdownRows}>
                    {familyPreviewMembers.map((m) => (
                      <View key={m.user_id} style={styles.breakdownRow}>
                        <View style={styles.breakdownNameWrap}>
                          <Text style={styles.breakdownMemberName} numberOfLines={1}>
                            {m.name}
                          </Text>
                          {m.isInternalCredit && (
                            <View style={styles.creditOffsetPill}>
                              <Text style={styles.creditOffsetText}>
                                Credit +{formatCurrency(Math.abs(Number(m.net_balance)), currency)}
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text
                          style={[
                            styles.breakdownAmount,
                            m.isInternalCredit && styles.breakdownCreditAmount,
                          ]}
                        >
                          {m.isInternalCredit
                            ? 'Offset'
                            : formatCurrency(m.previewAmount, currency)}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <Text style={styles.payerPickerLabel}>WHO IS PAYING ON BEHALF OF GROUP?</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.payerChipsRow}
                  >
                    {familyDebt.from_members.map((m) => {
                      const active = selectedPayerId === m.user_id;
                      return (
                        <Pressable
                          key={m.user_id}
                          style={[styles.payerChip, active && styles.payerChipActive]}
                          onPress={() => {
                            void hapticSelection();
                            setSelectedPayerId(m.user_id);
                          }}
                        >
                          <Ionicons
                            name={active ? 'checkmark-circle' : 'person-outline'}
                            size={13}
                            color={active ? '#06090F' : '#CBD5E1'}
                          />
                          <Text style={[styles.payerChipText, active && styles.payerChipTextActive]}>
                            {m.name}
                            {m.user_id === familyHeadUserId ? ' (Lead)' : ''}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* Amount input */}
              <Text style={styles.inputLabel}>Settlement Amount ({currency})</Text>
              <View style={styles.amountInputContainer}>
                <TextInput
                  value={amount}
                  onChangeText={setAmount}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor="#64748B"
                  style={styles.amountInput}
                />
              </View>
              <Text style={styles.outstandingText}>
                Outstanding Balance: {formatCurrency(activeTarget.amount, currency)}
              </Text>

              {/* Pay with UPI section (for INR) */}
              {isINR && (
                <View
                  style={styles.upiCard}
                  onLayout={(e) => {
                    upiCardYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <View style={styles.upiRow}>
                    <View style={styles.upiHeaderInfo}>
                      <Ionicons name="flash" size={18} color="#00E5FF" />
                      <Text style={styles.upiTitle}>Instant UPI Settlement</Text>
                    </View>
                    <Pressable
                      style={styles.qrToggle}
                      onPress={() => {
                        hapticSelection();
                        setShowQr(!showQr);
                      }}
                    >
                      <Ionicons
                        name={showQr ? 'eye-off-outline' : 'qr-code-outline'}
                        size={16}
                        color="#00E5FF"
                      />
                      <Text style={styles.qrToggleText}>{showQr ? 'Hide QR' : 'QR Code'}</Text>
                    </Pressable>
                  </View>

                  <View style={styles.upiInputRow}>
                    <Text style={styles.upiPrefix}>VPA:</Text>
                    <TextInput
                      value={upiId}
                      onChangeText={handleUpiChange}
                      placeholder="payee@okhdfcbank or 9876543210@paytm"
                      placeholderTextColor="#64748B"
                      style={styles.upiInput}
                      autoCapitalize="none"
                    />
                    {isUpiValid && (
                      <Ionicons name="checkmark-circle" size={18} color="#10B981" />
                    )}
                  </View>

                  {/* Quick bank handle autocomplete chips */}
                  <View style={styles.handleChipsWrapper}>
                    <Text style={styles.handleChipsLabel}>Quick handle:</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.handleChipsContainer}
                    >
                      {COMMON_UPI_HANDLES.map(handle => (
                        <Pressable
                          key={handle}
                          style={styles.handleChip}
                          onPress={() => handleApplyHandle(handle)}
                        >
                          <Text style={styles.handleChipText}>{handle}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>

                  <View style={styles.upiAppsSection}>
                    <Text style={styles.upiAppsTitle}>1-Tap Pay via Installed UPI App:</Text>
                    <View style={styles.upiAppsRow}>
                      <Pressable style={styles.appPayButton} onPress={() => void handlePayDirect('gpay')}>
                        <Ionicons name="card-outline" size={14} color="#38BDF8" />
                        <Text style={styles.appPayText}>GPay</Text>
                      </Pressable>
                      <Pressable style={styles.appPayButton} onPress={() => void handlePayDirect('phonepe')}>
                        <Ionicons name="flash-outline" size={14} color="#A855F7" />
                        <Text style={styles.appPayText}>PhonePe</Text>
                      </Pressable>
                      <Pressable style={styles.appPayButton} onPress={() => void handlePayDirect('paytm')}>
                        <Ionicons name="wallet-outline" size={14} color="#00E5FF" />
                        <Text style={styles.appPayText}>Paytm</Text>
                      </Pressable>
                      <Pressable style={styles.appPayButton} onPress={() => void handlePayDirect('generic')}>
                        <Ionicons name="open-outline" size={14} color="#CBD5E1" />
                        <Text style={styles.appPayText}>Any App</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.qrToggleRow}>
                    <Pressable
                      style={styles.qrToggleBtn}
                      onPress={() => setShowQr((prev) => !prev)}
                    >
                      <Ionicons name={showQr ? 'chevron-up' : 'qr-code-outline'} size={15} color="#00E5FF" />
                      <Text style={styles.qrToggleText}>{showQr ? 'Hide QR Code' : 'Show Scannable QR Code'}</Text>
                    </Pressable>
                  </View>

                  {showQr && (
                    <View
                      style={isUpiValid ? styles.qrContainer : styles.qrPlaceholderContainer}
                      onLayout={(e) => {
                        qrLocalYRef.current = e.nativeEvent.layout.y;
                      }}
                    >
                      {isUpiValid ? (
                        <>
                          <Image
                            source={{ uri: useFallbackQr ? getUpiQrCodeFallbackUrl(upiUri, 240) : getUpiQrCodeUrl(upiUri, 240) }}
                            style={styles.qrImage}
                            resizeMode="contain"
                            onError={() => setUseFallbackQr(true)}
                          />
                          <View style={styles.verifiedBadge}>
                            <Ionicons name="checkmark-circle" size={14} color="#15803D" />
                            <Text style={styles.verifiedText}>Valid UPI QR • {upiId.trim()}</Text>
                          </View>
                          <Text style={styles.qrSubtext}>Scan with Google Pay, PhonePe, Paytm, or BHIM</Text>
                        </>
                      ) : (
                        <View style={styles.qrPlaceholder}>
                          <Ionicons name="qr-code-outline" size={36} color="#00E5FF" />
                          <Text style={styles.qrPlaceholderTitle}>Enter Payee’s UPI ID</Text>
                          <Text style={styles.qrPlaceholderText}>
                            Type payee’s VPA above (e.g. 9876543210@paytm or name@okaxis) to generate a scannable payment QR code.
                          </Text>
                        </View>
                      )}
                    </View>
                  )}

                  {upiStatus && <Text style={styles.upiStatusText}>{upiStatus}</Text>}
                </View>
              )}

              {/* Universal Payment Reminder (available across all currencies) */}
              <View style={{ marginBottom: 14 }}>
                <Pressable
                  style={[styles.whatsAppBtn, { justifyContent: 'center', paddingVertical: 11 }]}
                  onPress={handleSendReminder}
                >
                  <Ionicons name="logo-whatsapp" size={16} color="#25D366" />
                  <Text style={styles.whatsAppText}>Send Payment Reminder ({currency})</Text>
                </Pressable>
                {!isINR && upiStatus ? (
                  <Text style={styles.upiStatusText}>{upiStatus}</Text>
                ) : null}
              </View>

              {/* Note Input */}
              <Text style={styles.inputLabel}>Note (Optional)</Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder={isINR ? 'UPI payment / cash' : 'Bank transfer / cash / card'}
                placeholderTextColor="#64748B"
                style={styles.input}
                maxLength={200}
              />

              {/* Action buttons */}
              <Pressable
                style={[styles.primaryButton, submitting && styles.disabledButton]}
                onPress={handleSubmit}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Record Settlement in App</Text>
                )}
              </Pressable>

              <Pressable
                style={styles.cancelButton}
                onPress={() => {
                  hapticSelection();
                  onClose();
                }}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  keyboardWrapper: {
    width: '100%',
    flexShrink: 1,
    justifyContent: 'flex-end',
  },
  settleSheet: {
    backgroundColor: '#0B101E',
    paddingTop: 10,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0, 229, 255, 0.3)',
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
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 22,
    paddingBottom: 12,
    flexShrink: 0,
  },
  sheetScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    width: '100%',
  },
  sheetScrollContent: {
    paddingHorizontal: 22,
    paddingBottom: 28,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
  },
  modalSubtitle: {
    color: '#94A3B8',
    fontSize: 13,
    marginTop: 3,
  },
  highlightName: {
    color: '#00E5FF',
    fontWeight: '800',
  },
  inputLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 6,
    marginTop: 8,
  },
  amountInputContainer: {
    backgroundColor: '#0E1524',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: 4,
  },
  amountInput: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '900',
  },
  outstandingText: {
    color: '#64748B',
    fontSize: 12,
    marginBottom: 14,
  },
  upiCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
    padding: 14,
    marginBottom: 14,
  },
  upiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  upiHeaderInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  upiTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  qrToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 229, 255, 0.1)',
  },
  qrToggleText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '700',
  },
  upiInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#06090F',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    marginBottom: 10,
  },
  upiPrefix: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
    marginRight: 6,
  },
  upiInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    padding: 0,
  },
  upiButton: {
    backgroundColor: '#00E5FF',
    borderRadius: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  upiButtonText: {
    color: '#06090F',
    fontSize: 13,
    fontWeight: '800',
  },
  handleChipsWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    gap: 6,
  },
  handleChipsLabel: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  handleChipsContainer: {
    gap: 6,
  },
  handleChip: {
    backgroundColor: '#06090F',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  handleChipText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '700',
  },
  qrContainer: {
    alignItems: 'center',
    marginTop: 12,
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  qrPlaceholderContainer: {
    marginTop: 12,
  },
  qrImage: {
    width: 200,
    height: 200,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '800',
  },
  qrSubtext: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 6,
    textAlign: 'center',
  },
  qrPlaceholder: {
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#0E1524',
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(0, 229, 255, 0.35)',
    width: '100%',
  },
  qrPlaceholderTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginTop: 8,
  },
  qrPlaceholderText: {
    color: '#94A3B8',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 17,
  },
  upiStatusText: {
    color: '#00E5FF',
    fontSize: 11,
    marginTop: 8,
    textAlign: 'center',
  },
  upiAppsSection: {
    marginTop: 10,
    marginBottom: 6,
  },
  upiAppsTitle: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '800',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  upiAppsRow: {
    flexDirection: 'row',
    gap: 7,
  },
  appPayButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    backgroundColor: '#06090F',
    borderWidth: 1,
    borderColor: '#243147',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  appPayText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  qrToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  qrToggleBtn: {
    flex: 1.4,
    minHeight: 38,
    borderRadius: 11,
    backgroundColor: 'rgba(0, 229, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  whatsAppBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 11,
    backgroundColor: 'rgba(37, 211, 102, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(37, 211, 102, 0.3)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  whatsAppText: {
    color: '#25D366',
    fontSize: 11,
    fontWeight: '800',
  },
  input: {
    backgroundColor: '#0E1524',
    color: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 16,
  },
  primaryButton: {
    backgroundColor: '#10B981',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  disabledButton: {
    opacity: 0.6,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  cancelButton: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
  },
  headerTitleCol: {
    flex: 1,
    paddingRight: 10,
  },
  familyHighlight: {
    color: '#C084FC',
    fontWeight: '800',
  },
  familyBreakdownCard: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.3)',
    padding: 14,
    marginBottom: 12,
  },
  familyBreakdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  familyBreakdownTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  familyBreakdownTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
  },
  familyBreakdownTotal: {
    color: '#00E5FF',
    fontSize: 14,
    fontWeight: '900',
  },
  breakdownRows: {
    gap: 6,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    marginBottom: 10,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  breakdownNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  breakdownMemberName: {
    color: '#CBD5E1',
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  creditOffsetPill: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  creditOffsetText: {
    color: '#10B981',
    fontSize: 10,
    fontWeight: '800',
  },
  breakdownAmount: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  breakdownCreditAmount: {
    color: '#10B981',
  },
  payerPickerLabel: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 7,
  },
  payerChipsRow: {
    gap: 7,
  },
  payerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#06090F',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  payerChipActive: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
  },
  payerChipText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '700',
  },
  payerChipTextActive: {
    color: '#06090F',
    fontWeight: '900',
  },
});
