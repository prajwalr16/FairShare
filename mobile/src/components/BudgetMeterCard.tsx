import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatCurrency } from '../utils/currency';

type BudgetMeterCardProps = {
  budget?: number | string | null;
  spent: number;
  currency: string;
  label?: string;
  canEdit?: boolean;
  onPressEdit?: () => void;
  compact?: boolean;
};

export function BudgetMeterCard({
  budget,
  spent,
  currency,
  label = 'Budget Plan',
  canEdit = false,
  onPressEdit,
  compact = false,
}: BudgetMeterCardProps) {
  const numericBudget = budget != null ? Number(budget) : 0;
  const hasBudget = Number.isFinite(numericBudget) && numericBudget > 0;
  const safeSpent = Number.isFinite(spent) ? Math.max(0, spent) : 0;

  if (!hasBudget) {
    if (compact || !canEdit || !onPressEdit) return null;
    return (
      <Pressable style={styles.emptyCard} onPress={onPressEdit}>
        <View style={styles.emptyIconBox}>
          <Ionicons name="speedometer-outline" size={18} color="#00E5FF" />
        </View>
        <View style={styles.flexOne}>
          <Text style={styles.emptyTitle}>Set Budget Plan (Optional)</Text>
          <Text style={styles.emptySubtitle}>
            Track spending against a live meter with over-budget warnings.
          </Text>
        </View>
        <View style={styles.setBtn}>
          <Text style={styles.setBtnText}>Set Limit</Text>
        </View>
      </Pressable>
    );
  }

  const ratio = safeSpent / numericBudget;
  const pct = Math.round(ratio * 100);
  const fillPct = Math.min(100, Math.max(safeSpent > 0 ? 3 : 0, pct));
  const isOver = safeSpent > numericBudget;
  const isNear = !isOver && ratio >= 0.8;
  const barColor = isOver ? '#EF4444' : isNear ? '#F59E0B' : '#00E5FF';

  if (compact) {
    return (
      <View style={styles.compactWrap}>
        <View style={styles.compactHeader}>
          <Text style={styles.compactLabel}>Budget</Text>
          <Text style={[styles.compactPct, isOver && styles.overText, isNear && styles.nearText]}>
            {formatCurrency(safeSpent, currency)} / {formatCurrency(numericBudget, currency)} ({pct}%)
          </Text>
        </View>
        <View style={styles.compactTrack}>
          <View style={[styles.fill, { width: `${fillPct}%`, backgroundColor: barColor }]} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.card, isOver && styles.cardOver]}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Ionicons
            name={isOver ? 'warning' : 'pie-chart-outline'}
            size={15}
            color={barColor}
          />
          <Text style={styles.title}>{label}</Text>
          <View style={[styles.pctPill, { borderColor: `${barColor}55`, backgroundColor: `${barColor}1A` }]}>
            <Text style={[styles.pctPillText, { color: barColor }]}>{pct}%</Text>
          </View>
        </View>

        <View style={styles.rightHeader}>
          {canEdit && onPressEdit ? (
            <Pressable style={styles.editBtn} onPress={onPressEdit} hitSlop={8}>
              <Ionicons name="pencil-outline" size={12} color="#00E5FF" />
              <Text style={styles.editBtnText}>Edit</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Text style={styles.amountsLine}>
        <Text style={[styles.spentText, { color: barColor }]}>
          {formatCurrency(safeSpent, currency)}
        </Text>
        <Text style={styles.limitText}> of {formatCurrency(numericBudget, currency)}</Text>
      </Text>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${fillPct}%`, backgroundColor: barColor }]} />
      </View>

      <Text style={[styles.statusText, isOver && styles.overText]}>
        {isOver
          ? `Over budget by ${formatCurrency(safeSpent - numericBudget, currency)}`
          : `${pct}% spent • ${formatCurrency(Math.max(0, numericBudget - safeSpent), currency)} remaining`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  card: {
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  cardOver: {
    borderColor: 'rgba(239, 68, 68, 0.45)',
    backgroundColor: 'rgba(239, 68, 68, 0.06)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    color: '#CBD5E1',
    fontSize: 12.5,
    fontWeight: '800',
  },
  pctPill: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  pctPillText: {
    fontSize: 10,
    fontWeight: '900',
  },
  rightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    backgroundColor: 'rgba(0, 229, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
  },
  editBtnText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  amountsLine: {
    marginBottom: 8,
  },
  spentText: {
    fontSize: 15,
    fontWeight: '900',
  },
  limitText: {
    color: '#94A3B8',
    fontSize: 12.5,
    fontWeight: '600',
  },
  track: {
    height: 8,
    backgroundColor: '#1E293B',
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 7,
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  statusText: {
    color: '#94A3B8',
    fontSize: 11.5,
    fontWeight: '600',
  },
  overText: {
    color: '#FCA5A5',
    fontWeight: '700',
  },
  nearText: {
    color: '#FCD34D',
  },
  emptyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: '#0E1524',
    borderRadius: 16,
    padding: 13,
    marginBottom: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(0, 229, 255, 0.35)',
  },
  emptyIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(0, 229, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  emptySubtitle: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },
  setBtn: {
    backgroundColor: 'rgba(0, 229, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.4)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  setBtnText: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  compactWrap: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.05)',
  },
  compactHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  compactLabel: {
    color: '#94A3B8',
    fontSize: 10.5,
    fontWeight: '700',
  },
  compactPct: {
    color: '#CBD5E1',
    fontSize: 10.5,
    fontWeight: '700',
  },
  compactTrack: {
    height: 5,
    backgroundColor: '#1E293B',
    borderRadius: 3,
    overflow: 'hidden',
  },
});
