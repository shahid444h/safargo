import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { COLORS, SHADOW } from '../theme';
import { BusInteriorElement, Schedule, SeatLayoutItem } from '../types';
import { formatTime } from '../utils/format';

interface Props {
  visible: boolean;
  schedule: Schedule | null;
  titleOverride?: string;
  ctaLabel?: string;
  initialBoardingPoint?: string;
  initialDroppingPoint?: string;
  onClose: () => void;
  onConfirmSeats: (
    seats: string[],
    fare: number,
    boardingPoint?: string,
    droppingPoint?: string
  ) => void;
}

export const SeatMapModal: React.FC<Props> = ({
  visible,
  schedule,
  titleOverride,
  ctaLabel,
  initialBoardingPoint,
  initialDroppingPoint,
  onClose,
  onConfirmSeats,
}) => {
  const { sessionId, t } = useApp();
  const [seats, setSeats] = useState<SeatLayoutItem[]>([]);
  const [layoutElements, setLayoutElements] = useState<BusInteriorElement[]>([]);
  const [gridCols, setGridCols] = useState<number>(5);
  const [selected, setSelected] = useState<string[]>([]);
  const [activeDeck, setActiveDeck] = useState<'lower' | 'upper'>('lower');
  const [busPhotos, setBusPhotos] = useState<string[]>([]);
  const [boardingPoint, setBoardingPoint] = useState<string>('');
  const [droppingPoint, setDroppingPoint] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const hasUpperDeck = useMemo(
    () =>
      seats.some((s) => s.deck === 'upper') ||
      layoutElements.some((el) => el.deck === 'upper'),
    [seats, layoutElements]
  );

  const deckSeats = useMemo(
    () => seats.filter((s) => (s.deck ?? 'lower') === activeDeck),
    [seats, activeDeck]
  );

  const deckElements = useMemo(
    () => layoutElements.filter((el) => (el.deck ?? 'lower') === activeDeck),
    [layoutElements, activeDeck]
  );

  const maxCol = useMemo(() => {
    const sMax = deckSeats.reduce((m, s) => Math.max(m, s.col), 0);
    const eMax = deckElements.reduce((m, e) => Math.max(m, e.col), 0);
    return Math.max(gridCols - 1, sMax, eMax, 3);
  }, [deckSeats, deckElements, gridCols]);

  const boardingOptions = useMemo(() => {
    if (!schedule) return [];
    const pts = [
      ...(schedule.boardingPoints ?? []),
      schedule.originTerminal,
      ...schedule.stops.slice(0, 1).map((s) => `${s.city} (${s.terminal})`),
    ];
    return Array.from(new Set(pts.filter(Boolean)));
  }, [schedule]);

  const droppingOptions = useMemo(() => {
    if (!schedule) return [];
    const pts = [
      ...(schedule.droppingPoints ?? []),
      schedule.destinationTerminal,
      ...schedule.stops.slice(-1).map((s) => `${s.city} (${s.terminal})`),
    ];
    return Array.from(new Set(pts.filter(Boolean)));
  }, [schedule]);

  useEffect(() => {
    if (!visible || !schedule) return;
    setSelected([]);
    setActiveDeck('lower');
    setBusPhotos(Array.isArray(schedule.busImages) ? schedule.busImages : []);
    const matchedBoard = initialBoardingPoint
      ? boardingOptions.find((b) => b.toLowerCase().includes(initialBoardingPoint.toLowerCase()))
      : undefined;
    const matchedDrop = initialDroppingPoint
      ? droppingOptions.find((d) => d.toLowerCase().includes(initialDroppingPoint.toLowerCase()))
      : undefined;
    setBoardingPoint(
      matchedBoard ||
        (schedule.boardingPoints && schedule.boardingPoints[0]) ||
        schedule.originTerminal
    );
    setDroppingPoint(
      matchedDrop ||
        (schedule.droppingPoints && schedule.droppingPoints[0]) ||
        schedule.destinationTerminal
    );
    setLoading(true);
    safargoApi
      .getSeats(schedule.id, sessionId)
      .then((res) => {
        setSeats(res.seats);
        setLayoutElements(res.layoutElements ?? []);
        if (res.cols) setGridCols(res.cols);
        if (Array.isArray((res as any).schedule?.busImages)) {
          setBusPhotos((res as any).schedule.busImages);
        }
      })
      .catch((err) => Alert.alert('Seat Load Error', (err as Error).message))
      .finally(() => setLoading(false));
  }, [visible, schedule, sessionId, initialBoardingPoint, initialDroppingPoint, boardingOptions, droppingOptions]);

  const rowNumbers = useMemo(() => {
    const set = new Set<number>();
    deckSeats.forEach((s) => set.add(s.row));
    deckElements.forEach((e) => set.add(e.row));
    return Array.from(set).sort((a, b) => a - b);
  }, [deckSeats, deckElements]);

  const totalFare = useMemo(() => {
    if (!schedule) return 0;
    return selected.reduce((sum, num) => {
      const seat = seats.find((s) => s.seatNumber === num);
      const seatPrice =
        seat?.price ?? Math.round(schedule.price * (seat?.priceMultiplier ?? 1));
      return sum + seatPrice;
    }, 0);
  }, [selected, seats, schedule]);

  if (!schedule) return null;

  const toggleSeat = (item: SeatLayoutItem) => {
    const heldByOther =
      item.status === 'reserved' && item.heldBySessionId !== sessionId;
    if (item.status === 'booked' || heldByOther) return;

    setSelected((prev) => {
      if (prev.includes(item.seatNumber)) {
        return prev.filter((s) => s !== item.seatNumber);
      }
      if (prev.length >= 6) {
        Alert.alert('Seat Limit', 'You can select up to 6 seats per booking.');
        return prev;
      }
      return [...prev, item.seatNumber];
    });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>
                {titleOverride || `${schedule.origin} → ${schedule.destination}`}
              </Text>
              <Text style={styles.subtitle}>
                {schedule.operator.name} • {formatTime(schedule.departureTime)} •{' '}
                {schedule.busClass} ({schedule.busNumber})
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, { backgroundColor: COLORS.seatAvailable }]} />
              <Text style={styles.legendText}>Available</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, { backgroundColor: COLORS.seatSelected }]} />
              <Text style={styles.legendText}>Selected</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, { backgroundColor: COLORS.seatReserved }]} />
              <Text style={styles.legendText}>Held (5m)</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendBox, { backgroundColor: COLORS.seatBooked }]} />
              <Text style={styles.legendText}>Booked</Text>
            </View>
          </View>

          {loading ? (
            <View style={styles.loader}>
              <ActivityIndicator size="large" color={COLORS.primary} />
            </View>
          ) : (
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={styles.deckContainer}
              keyboardShouldPersistTaps="handled"
            >
              {hasUpperDeck && (
                <View style={styles.deckTabs}>
                  {(['lower', 'upper'] as const).map((deck) => (
                    <TouchableOpacity
                      key={deck}
                      style={[
                        styles.deckTabBtn,
                        activeDeck === deck && styles.deckTabBtnActive,
                      ]}
                      onPress={() => setActiveDeck(deck)}
                    >
                      <Text
                        style={[
                          styles.deckTabText,
                          activeDeck === deck && { color: '#FFFFFF' },
                        ]}
                      >
                        {deck === 'lower' ? 'Lower Deck' : 'Upper Deck'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <View style={styles.busShell}>
                <View style={styles.windshieldBar} />
                <View style={styles.driverRow}>
                  <Text style={styles.frontNote}>
                    {hasUpperDeck
                      ? `${activeDeck === 'upper' ? 'UPPER' : 'LOWER'} DECK (${deckSeats.length} berths/seats)`
                      : `COACH INTERIOR (${deckSeats.length} seats)`}
                  </Text>
                  <View style={styles.driverBadge}>
                    <Ionicons name="compass-outline" size={14} color={COLORS.navy} />
                    <Text style={styles.driverText}>Captain Front</Text>
                  </View>
                </View>

                {rowNumbers.map((rNum) => {
                  const colsArray = Array.from({ length: maxCol + 1 }, (_, i) => i);
                  return (
                    <View key={rNum} style={styles.seatRow}>
                      {colsArray.map((colIdx) => {
                        const seat = deckSeats.find(
                          (s) => s.row === rNum && s.col === colIdx
                        );
                        if (seat) return renderSeat(seat);
                        const el = deckElements.find(
                          (e) => e.row === rNum && e.col === colIdx
                        );
                        return renderLayoutElement(el, rNum, colIdx);
                      })}
                    </View>
                  );
                })}
              </View>

              {selected.length > 0 && (
                <View style={styles.selectedSummaryBox}>
                  <Text style={styles.selectedSummaryTitle}>
                    Selected: {selected.join(', ')}
                  </Text>
                  <Text style={styles.selectedSummarySub}>
                    {selected
                      .map((num) => {
                        const s = seats.find((x) => x.seatNumber === num);
                        const p =
                          s?.price ??
                          Math.round(schedule.price * (s?.priceMultiplier ?? 1));
                        return `${num} (${schedule.currency || 'INR'} ${p})`;
                      })
                      .join(' • ')}
                  </Text>
                </View>
              )}

              <View style={styles.pointCard}>
                <Text style={styles.pointTitle}>Boarding Point</Text>
                <View style={styles.pointWrap}>
                  {boardingOptions.map((pt) => {
                    const active = (boardingPoint || schedule.originTerminal) === pt;
                    return (
                      <TouchableOpacity
                        key={pt}
                        style={[styles.pointChip, active && styles.pointChipActive]}
                        onPress={() => setBoardingPoint(pt)}
                      >
                        <Text style={[styles.pointChipText, active && { color: '#FFFFFF' }]}>
                          {pt}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={[styles.pointTitle, { marginTop: 12 }]}>Dropping Point</Text>
                <View style={styles.pointWrap}>
                  {droppingOptions.map((pt) => {
                    const active = (droppingPoint || schedule.destinationTerminal) === pt;
                    return (
                      <TouchableOpacity
                        key={pt}
                        style={[styles.pointChip, active && styles.pointChipActive]}
                        onPress={() => setDroppingPoint(pt)}
                      >
                        <Text style={[styles.pointChipText, active && { color: '#FFFFFF' }]}>
                          {pt}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {busPhotos.length > 0 && (
                <View style={{ width: '100%', maxWidth: 360, marginTop: 14 }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.primaryDark, marginBottom: 8 }}>
                    Coach Photos ({busPhotos.length})
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ height: 96, flexGrow: 0 }}
                    contentContainerStyle={{ gap: 8, alignItems: 'center' }}
                  >
                    {busPhotos.map((uri, idx) => (
                      <Image
                        key={idx}
                        source={{ uri }}
                        style={{ width: 148, height: 92, borderRadius: 10, backgroundColor: '#E2E8F0' }}
                        resizeMode="cover"
                      />
                    ))}
                  </ScrollView>
                </View>
              )}
            </ScrollView>
          )}

          <View style={styles.footer}>
            <View>
              <Text style={styles.footerLabel}>
                {selected.length ? `Seats: ${selected.join(', ')}` : 'Tap seats to select'}
              </Text>
              <Text style={styles.footerPrice}>
                {schedule.currency || 'INR'} {totalFare}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.confirmBtn,
                !selected.length && styles.confirmBtnDisabled,
              ]}
              disabled={!selected.length}
              onPress={() =>
                onConfirmSeats(
                  selected,
                  totalFare,
                  boardingPoint || schedule.originTerminal,
                  droppingPoint || schedule.destinationTerminal
                )
              }
            >
              <Text style={styles.confirmBtnText}>
                {ctaLabel || t.checkout}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  function renderLayoutElement(
    el: BusInteriorElement | undefined,
    rNum: number,
    colIdx: number
  ) {
    if (!el || el.cellType === 'aisle' || el.cellType === 'space') {
      return (
        <View key={`el-${rNum}-${colIdx}`} style={styles.aisleGap}>
          {el?.cellType === 'aisle' && rNum > 0 ? (
            <Text style={styles.aisleRowNum}>{rNum}</Text>
          ) : null}
        </View>
      );
    }
    if (el.cellType === 'driver') {
      return (
        <View key={`el-${rNum}-${colIdx}`} style={[styles.structCell, styles.structDriver]}>
          <Ionicons name="compass" size={15} color="#FFFFFF" />
          <Text style={styles.structDriverTxt}>Driver</Text>
        </View>
      );
    }
    if (el.cellType === 'door') {
      return (
        <View key={`el-${rNum}-${colIdx}`} style={[styles.structCell, styles.structDoor]}>
          <Ionicons name="enter-outline" size={14} color="#92400E" />
          <Text style={styles.structDoorTxt}>Door</Text>
        </View>
      );
    }
    if (el.cellType === 'emergency_exit') {
      return (
        <View key={`el-${rNum}-${colIdx}`} style={[styles.structCell, styles.structExit]}>
          <Ionicons name="exit-outline" size={14} color="#991B1B" />
          <Text style={styles.structExitTxt}>Exit</Text>
        </View>
      );
    }
    return <View key={`el-${rNum}-${colIdx}`} style={styles.aisleGap} />;
  }

  function renderSeat(item: SeatLayoutItem) {
    const isSelected = selected.includes(item.seatNumber);
    const heldByOther =
      item.status === 'reserved' && item.heldBySessionId !== sessionId;
    const isBooked = item.status === 'booked';
    const isSleeper =
      item.cellType === 'sleeper_single' ||
      item.cellType === 'sleeper_double' ||
      item.type === 'sleeper' ||
      item.type === 'upper_berth' ||
      item.type === 'lower_berth';
    const isSemi = item.cellType === 'semi_sleeper' || item.type === 'recliner';
    const seatPrice =
      item.price ?? Math.round(schedule!.price * item.priceMultiplier);

    const bg = isSelected
      ? COLORS.seatSelected
      : isBooked
        ? COLORS.seatBooked
        : heldByOther
          ? COLORS.seatReserved
          : isSleeper
            ? COLORS.sleeperBg
            : isSemi
              ? COLORS.semiBg
              : COLORS.seatAvailable;

    return (
      <TouchableOpacity
        key={item.seatNumber}
        style={[
          styles.seat,
          isSleeper && styles.sleeperSeat,
          isSemi && styles.semiSeat,
          { backgroundColor: bg },
          isSelected && { borderColor: COLORS.primaryDark },
        ]}
        disabled={isBooked || heldByOther}
        onPress={() => toggleSeat(item)}
      >
        <Text
          style={[
            styles.seatText,
            isSelected && { color: '#FFFFFF' },
            (isBooked || heldByOther) && { color: '#64748B' },
          ]}
        >
          {item.seatNumber}
        </Text>
        <Text
          style={[
            styles.seatPriceText,
            isSelected && { color: '#CCFBF1' },
            (isBooked || heldByOther) && { color: '#64748B' },
          ]}
        >
          {isBooked
            ? item.blockedByOperator
              ? 'Blocked'
              : 'Sold'
            : `${schedule!.currency || 'INR'} ${seatPrice}`}
        </Text>
      </TouchableOpacity>
    );
  }
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 18,
    backgroundColor: COLORS.navy,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  title: { fontSize: 17, fontWeight: '800', color: '#FFFFFF' },
  subtitle: { fontSize: 12, color: '#99F6E4', marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  legendRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 12,
    backgroundColor: COLORS.card,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendBox: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  legendText: { fontSize: 11, color: COLORS.textMuted, fontWeight: '600' },
  loader: { height: 280, justifyContent: 'center', alignItems: 'center' },
  deckContainer: { padding: 16, alignItems: 'center' },
  busShell: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
    padding: 16,
    borderWidth: 2,
    borderTopWidth: 8,
    borderColor: '#94A3B8',
    borderTopColor: COLORS.navy,
    ...SHADOW,
  },
  windshieldBar: {
    height: 10,
    marginHorizontal: 14,
    marginBottom: 10,
    borderRadius: 8,
    backgroundColor: '#BAE6FD',
  },
  driverRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  frontNote: { fontSize: 11, color: COLORS.primary, fontWeight: '600' },
  driverBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.bg,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  driverText: { fontSize: 11, fontWeight: '600', color: COLORS.textMuted },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  pair: { flexDirection: 'row', gap: 10 },
  aisleLabel: { fontSize: 11, color: COLORS.textMuted, fontWeight: '600' },
  seat: {
    width: 48,
    height: 44,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    paddingBottom: 26,
    backgroundColor: COLORS.card,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  footerLabel: { fontSize: 12, color: COLORS.textMuted },
  footerPrice: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  confirmBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 14,
  },
  confirmBtnDisabled: { backgroundColor: '#94A3B8' },
  confirmBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  pointCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 14,
    marginTop: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  pointTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 8,
  },
  pointWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pointChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  pointChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  pointChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.text,
  },
  deckTabs: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
    width: '100%',
    maxWidth: 340,
  },
  deckTabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  deckTabBtnActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  deckTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  aisleGap: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aisleRowNum: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  sleeperSeat: {
    height: 64,
    borderTopWidth: 5,
    borderBottomWidth: 1.5,
    borderColor: COLORS.sleeperBorder,
  },
  semiSeat: {
    borderBottomWidth: 5,
    borderColor: COLORS.semiBorder,
  },
  structCell: {
    width: 48,
    height: 38,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  structDriver: {
    backgroundColor: COLORS.navy,
  },
  structDriverTxt: { fontSize: 8.5, fontWeight: '700', color: '#FFFFFF' },
  structDoor: {
    backgroundColor: COLORS.amberLight,
    borderWidth: 1,
    borderColor: COLORS.amber,
  },
  structDoorTxt: { fontSize: 8.5, fontWeight: '700', color: '#92400E' },
  structExit: {
    backgroundColor: COLORS.dangerLight,
    borderWidth: 1,
    borderColor: COLORS.danger,
  },
  structExitTxt: { fontSize: 8.5, fontWeight: '700', color: '#991B1B' },
  selectedSummaryBox: {
    width: '100%',
    maxWidth: 360,
    marginTop: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: COLORS.primaryLight,
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  selectedSummaryTitle: { fontSize: 13, fontWeight: '800', color: COLORS.primaryDark },
  selectedSummarySub: { fontSize: 11.5, color: COLORS.text, marginTop: 2 },
  seatPriceText: {
    fontSize: 9,
    fontWeight: '700',
    color: COLORS.primaryDark,
    marginTop: 1,
  },
});
