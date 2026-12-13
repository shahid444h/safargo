import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { COLORS } from '../theme';

interface CalendarModalProps {
  visible: boolean;
  title?: string;
  selectedDate: string; // YYYY-MM-DD
  minDate?: string; // YYYY-MM-DD
  onSelectDate: (isoDate: string) => void;
  onClose: () => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getTodayIso(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export const CalendarModal: React.FC<CalendarModalProps> = ({
  visible,
  title = 'Select Date',
  selectedDate,
  minDate,
  onSelectDate,
  onClose,
}) => {
  const todayIso = getTodayIso();
  const effectiveMin = minDate && minDate > todayIso ? minDate : todayIso;

  const parseMonth = (iso: string) => {
    const parts = iso.split('-').map(Number);
    if (parts.length === 3 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      return { year: parts[0], month: parts[1] - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  };

  const [viewMonth, setViewMonth] = useState(() => parseMonth(selectedDate || todayIso));

  useEffect(() => {
    if (visible) {
      setViewMonth(parseMonth(selectedDate || effectiveMin));
    }
  }, [visible, selectedDate, effectiveMin]);

  const cells = useMemo(() => {
    const firstDay = new Date(viewMonth.year, viewMonth.month, 1).getDay();
    const daysInMonth = new Date(viewMonth.year, viewMonth.month + 1, 0).getDate();
    const grid: (null | { day: number; iso: string; disabled: boolean })[] = [];

    for (let i = 0; i < firstDay; i += 1) {
      grid.push(null);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const iso = toIsoDate(viewMonth.year, viewMonth.month, d);
      grid.push({
        day: d,
        iso,
        disabled: iso < effectiveMin,
      });
    }
    while (grid.length % 7 !== 0) {
      grid.push(null);
    }
    return grid;
  }, [viewMonth, effectiveMin]);

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const quickDates = useMemo(() => {
    const base = new Date();
    const addDays = (n: number) => {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
      return toIsoDate(d.getFullYear(), d.getMonth(), d.getDate());
    };
    return [
      { label: 'Today', iso: addDays(0) },
      { label: 'Tomorrow', iso: addDays(1) },
      { label: '+7 Days', iso: addDays(7) },
      { label: '+14 Days', iso: addDays(14) },
    ].filter((q) => q.iso >= effectiveMin);
  }, [effectiveMin]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="calendar" size={20} color={COLORS.primary} />
              <Text style={styles.title}>{title}</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color={COLORS.text} />
            </TouchableOpacity>
          </View>

          {/* Month Navigation */}
          <View style={styles.monthBar}>
            <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(-1)}>
              <Ionicons name="chevron-back" size={20} color={COLORS.text} />
            </TouchableOpacity>
            <Text style={styles.monthTitle}>
              {MONTHS[viewMonth.month]} {viewMonth.year}
            </Text>
            <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(1)}>
              <Ionicons name="chevron-forward" size={20} color={COLORS.text} />
            </TouchableOpacity>
          </View>

          {/* Weekday Headers */}
          <View style={styles.weekRow}>
            {WEEKDAYS.map((w) => (
              <Text key={w} style={styles.weekCell}>
                {w}
              </Text>
            ))}
          </View>

          {/* Day Grid */}
          <View style={styles.grid}>
            {cells.map((cell, idx) => {
              if (!cell) {
                return <View key={`empty-${idx}`} style={styles.dayCellWrap} />;
              }
              const isSelected = cell.iso === selectedDate;
              const isToday = cell.iso === todayIso;
              return (
                <View key={cell.iso} style={styles.dayCellWrap}>
                  <TouchableOpacity
                    disabled={cell.disabled}
                    style={[
                      styles.dayCell,
                      isToday && !isSelected && styles.dayToday,
                      isSelected && styles.daySelected,
                      cell.disabled && styles.dayDisabled,
                    ]}
                    onPress={() => {
                      onSelectDate(cell.iso);
                      onClose();
                    }}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isToday && !isSelected && { color: COLORS.primary, fontWeight: '800' },
                        isSelected && { color: '#FFFFFF', fontWeight: '800' },
                        cell.disabled && { color: '#CBD5E1' },
                      ]}
                    >
                      {cell.day}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          {/* Quick Select Shortcuts */}
          <View style={styles.quickRow}>
            {quickDates.map((q) => (
              <TouchableOpacity
                key={q.label}
                style={[
                  styles.quickBtn,
                  selectedDate === q.iso && styles.quickBtnActive,
                ]}
                onPress={() => {
                  onSelectDate(q.iso);
                  onClose();
                }}
              >
                <Text
                  style={[
                    styles.quickText,
                    selectedDate === q.iso && { color: '#FFFFFF' },
                  ]}
                >
                  {q.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    padding: 18,
  },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 22,
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
  },
  monthBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  navBtn: {
    padding: 4,
    borderRadius: 8,
    backgroundColor: COLORS.card,
  },
  monthTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  weekCell: {
    width: '14.285%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCellWrap: {
    width: '14.285%',
    aspectRatio: 1,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCell: {
    width: '100%',
    height: '100%',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayToday: {
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primaryLight,
  },
  daySelected: {
    backgroundColor: COLORS.primary,
  },
  dayDisabled: {
    opacity: 0.45,
  },
  dayText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.text,
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  quickBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  quickBtnActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  quickText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
});
