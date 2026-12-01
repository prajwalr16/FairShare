import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatCurrency } from '../utils/currency';
import type { ExpenseActivityRecord } from '../services/groupService';

type Props = {
  activity: ExpenseActivityRecord;
  currency?: string | null;
  dateLabel?: string;
  onPress?: () => void;
};

const ACTION_CONFIG: Record<
  string,
  {
    icon: keyof typeof Ionicons.glyphMap;
    badge: string;
    color: string;
    bg: string;
    border: string;
  }
> = {
  created: {
    icon: 'add-circle-outline',
    badge: 'ADDED EXPENSE',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.12)',
    border: 'rgba(16, 185, 129, 0.35)',
  },
  edited: {
    icon: 'create-outline',
    badge: 'EDITED EXPENSE',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.12)',
    border: 'rgba(245, 158, 11, 0.38)',
  },
  deleted: {
    icon: 'trash-outline',
    badge: 'DELETED EXPENSE',
    color: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.12)',
    border: 'rgba(239, 68, 68, 0.38)',
  },
};

export default function ExpenseActivityCard({
  activity,
  currency = 'INR',
  dateLabel,
  onPress,
}: Props) {
  const cfg = ACTION_CONFIG[activity.action] || ACTION_CONFIG.edited;
  const isDeleted = activity.action === 'deleted';
  const prevAmountNum =
    activity.previous_amount != null ? Number(activity.previous_amount) : null;
  const showPrevAmount =
    activity.action === 'edited' &&
    prevAmountNum !== null &&
    Number.isFinite(prevAmountNum) &&
    Math.abs(prevAmountNum - Number(activity.amount)) > 0.005;

  return (
    <Pressable
      style={[styles.card, { borderColor: cfg.border }]}
      onPress={onPress}
      disabled={!onPress}
    >
      <View style={[styles.iconBox, { backgroundColor: cfg.bg, borderColor: cfg.border }]}>
        <Ionicons name={cfg.icon} size={18} color={cfg.color} />
      </View>

      <View style={styles.flexOne}>
        <View style={styles.topRow}>
          <Text
            style={[styles.title, isDeleted && styles.deletedTitle]}
            numberOfLines={1}
          >
            {activity.title}
          </Text>
          <View style={[styles.badge, { backgroundColor: cfg.bg, borderColor: cfg.border }]}>
            <Text style={[styles.badgeText, { color: cfg.color }]}>{cfg.badge}</Text>
          </View>
        </View>

        <Text style={styles.metaText} numberOfLines={2}>
          {dateLabel ? `${dateLabel} • ` : ''}
          By {activity.actor_name || 'Member'}
          {activity.details ? ` • ${activity.details}` : ''}
        </Text>
      </View>

      <View style={styles.amountCol}>
        <Text style={[styles.amount, isDeleted && styles.deletedAmount]}>
          {formatCurrency(activity.amount, currency)}
        </Text>
        {showPrevAmount ? (
          <Text style={styles.prevAmount}>
            was {formatCurrency(prevAmountNum, currency)}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#0E1524',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 10,
    borderWidth: 1,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 3,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
  },
  deletedTitle: {
    color: '#FCA5A5',
    textDecorationLine: 'line-through',
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  metaText: {
    color: '#94A3B8',
    fontSize: 11,
    lineHeight: 15,
  },
  amountCol: {
    alignItems: 'flex-end',
  },
  amount: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  deletedAmount: {
    color: '#FCA5A5',
    textDecorationLine: 'line-through',
  },
  prevAmount: {
    color: '#64748B',
    fontSize: 10,
    textDecorationLine: 'line-through',
    marginTop: 2,
  },
});
