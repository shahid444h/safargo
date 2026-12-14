import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { toFriendlyErrorMessage } from '../utils/errors';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { COLORS, SHADOW } from '../theme';
import { Booking, SeatQrTicket } from '../types';
import { formatShortDate, formatTime } from '../utils/format';

interface Props {
  visible: boolean;
  booking: Booking | null;
  onClose: () => void;
}

export const QrTicketModal: React.FC<Props> = ({ visible, booking, onClose }) => {
  const { t } = useApp();
  const [selectedLeg, setSelectedLeg] = useState<'outbound' | 'return'>('outbound');
  const [selectedSeatIdx, setSelectedSeatIdx] = useState(0);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [savedPdfFile, setSavedPdfFile] = useState<{
    uri: string;
    filename: string;
    seat: string;
  } | null>(null);

  useEffect(() => {
    setSelectedSeatIdx(0);
    setSavedPdfFile(null);
  }, [booking?.id, selectedLeg, visible]);

  const leg = useMemo(() => {
    if (!booking) return null;
    return selectedLeg === 'return' && booking.returnLeg
      ? booking.returnLeg
      : booking.outbound;
  }, [booking, selectedLeg]);

  const seatTickets: SeatQrTicket[] = useMemo(() => {
    if (!booking || !leg) return [];
    if (leg.seatQrTickets && leg.seatQrTickets.length > 0) {
      return leg.seatQrTickets;
    }
    return leg.seats.map((seat) => {
      const sp = leg.seatPassengers?.find((p) => p.seat === seat);
      return {
        ticketId: `SG-TK-${booking.pnr.replace(/^SG-/, '')}-${seat}`,
        seat,
        passengerName: sp?.name || booking.passengerName,
        checkedIn: leg.checkedIn,
        checkedInAt: leg.checkedInAt,
        qrCodePayload: JSON.stringify({
          app: 'SafarGo',
          pnr: booking.pnr,
          bookingId: booking.id,
          leg: selectedLeg,
          seat,
          scheduleId: leg.scheduleId,
          passenger: sp?.name || booking.passengerName,
        }),
      };
    });
  }, [booking, leg, selectedLeg]);

  if (!booking || !leg) return null;

  const activeSeatTicket = seatTickets[selectedSeatIdx] ?? seatTickets[0];

  const handleShareTicket = async () => {
    const tk = activeSeatTicket;
    if (!tk) return;
    try {
      await Share.share({
        message: [
          `SafarGo Individual Seat E-Ticket • PNR ${booking.pnr}`,
          `Seat ${tk.seat} • ${tk.passengerName || booking.passengerName}`,
          `Ticket ID: ${tk.ticketId}`,
          `${leg.operatorName} (${leg.busNumber})`,
          `Route: ${leg.origin} -> ${leg.destination}`,
          `Boarding: ${leg.boardingPoint || leg.originTerminal}`,
          `Drop-off: ${leg.droppingPoint || leg.destinationTerminal}`,
          `Departure: ${formatShortDate(leg.departureTime)} at ${formatTime(leg.departureTime)}`,
          `Status: ${tk.checkedIn ? 'ONBOARDED' : booking.status}`,
        ].join('\n'),
      });
    } catch {
      // cancelled share sheet
    }
  };

  const handleDownloadPdf = async () => {
    const tk = activeSeatTicket;
    if (!tk || downloadingPdf) return;
    const filename = `SafarGo-Ticket-${booking.pnr}-Seat-${tk.seat}.pdf`;
    const pdfUrl = safargoApi.getBookingPdfUrl(
      booking.id,
      tk.ticketId,
      tk.seat,
      selectedLeg
    );

    setDownloadingPdf(true);
    try {
      if (Platform.OS === 'web') {
        const res = await fetch(pdfUrl);
        if (!res.ok) {
          throw new Error(toFriendlyErrorMessage(null, 'pdf', res.status));
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
        setSavedPdfFile({ uri: objectUrl, filename, seat: tk.seat });
        Alert.alert('PDF Downloaded', `${filename} has been downloaded.`);
        return;
      }

      const destination = new File(Paths.document, filename);
      const downloaded = await File.downloadFileAsync(pdfUrl, destination, {
        idempotent: true,
      });
      setSavedPdfFile({ uri: downloaded.uri, filename, seat: tk.seat });

      const canPreviewInApp = await File.canPreview(downloaded).catch(() => false);
      if (canPreviewInApp) {
        await File.preview(downloaded, { title: filename, mimeType: 'application/pdf' });
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle: `Save ${filename}`,
        });
      } else {
        Alert.alert('PDF Saved in App', `Saved locally as ${filename}`);
      }
    } catch (err) {
      Alert.alert('PDF Download Failed', (err as Error).message || 'Could not download PDF ticket.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>{t.qrTicket}</Text>
              <Text style={styles.subtitle}>PNR: {booking.pnr}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={COLORS.text} />
            </TouchableOpacity>
          </View>

          {booking.returnLeg && (
            <View style={styles.legTabs}>
              <TouchableOpacity
                onPress={() => setSelectedLeg('outbound')}
                style={[
                  styles.legTab,
                  selectedLeg === 'outbound' && styles.legTabActive,
                ]}
              >
                <Text
                  style={[
                    styles.legTabText,
                    selectedLeg === 'outbound' && styles.legTabTextActive,
                  ]}
                >
                  Outbound ({booking.outbound.origin} → {booking.outbound.destination})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setSelectedLeg('return')}
                style={[
                  styles.legTab,
                  selectedLeg === 'return' && styles.legTabActive,
                ]}
              >
                <Text
                  style={[
                    styles.legTabText,
                    selectedLeg === 'return' && styles.legTabTextActive,
                  ]}
                >
                  Return ({booking.returnLeg.origin} → {booking.returnLeg.destination})
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.ticketCard}>
              <View style={styles.operatorBanner}>
                <Text style={styles.operatorName}>{leg.operatorName}</Text>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor:
                        booking.status === 'CANCELLED' || booking.status === 'REJECTED'
                          ? COLORS.dangerLight
                          : activeSeatTicket?.checkedIn || leg.checkedIn || booking.status === 'ONBOARDED'
                            ? '#DCFCE7'
                            : COLORS.primaryLight,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusText,
                      {
                        color:
                          booking.status === 'CANCELLED' || booking.status === 'REJECTED'
                            ? COLORS.danger
                            : activeSeatTicket?.checkedIn || leg.checkedIn || booking.status === 'ONBOARDED'
                              ? '#166534'
                              : COLORS.primaryDark,
                      },
                    ]}
                  >
                    {activeSeatTicket?.checkedIn || leg.checkedIn || booking.status === 'ONBOARDED'
                      ? 'ONBOARDED'
                      : booking.status}
                  </Text>
                </View>
              </View>

              <View style={styles.routeRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.city}>{leg.origin}</Text>
                  <Text style={styles.time}>{formatTime(leg.departureTime)}</Text>
                  <Text style={styles.terminal}>{leg.originTerminal}</Text>
                </View>
                <Ionicons name="bus" size={24} color={COLORS.primary} />
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                  <Text style={styles.city}>{leg.destination}</Text>
                  <Text style={styles.time}>{formatTime(leg.arrivalTime)}</Text>
                  <Text style={styles.terminal}>{leg.destinationTerminal}</Text>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.metaGrid}>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Passenger</Text>
                  <Text style={styles.metaValue}>{booking.passengerName}</Text>
                </View>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Date</Text>
                  <Text style={styles.metaValue}>
                    {formatShortDate(leg.departureTime)}
                  </Text>
                </View>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Seats</Text>
                  <Text style={styles.metaValue}>{leg.seats.join(', ')}</Text>
                </View>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Bus</Text>
                  <Text style={styles.metaValue}>{leg.busNumber}</Text>
                </View>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Boarding Point</Text>
                  <Text style={styles.metaValue}>
                    {leg.boardingPoint || leg.originTerminal}
                  </Text>
                </View>
                <View style={styles.metaCell}>
                  <Text style={styles.metaLabel}>Dropping Point</Text>
                  <Text style={styles.metaValue}>
                    {leg.droppingPoint || leg.destinationTerminal}
                  </Text>
                </View>
              </View>

              {leg.seatPassengers && leg.seatPassengers.length > 0 && (
                <View style={styles.paxManifestBox}>
                  <Text style={styles.metaLabel}>Passenger Manifest</Text>
                  {leg.seatPassengers.map((sp) => (
                    <Text key={sp.seat} style={styles.paxManifestLine}>
                      Seat {sp.seat}: {sp.name}
                      {sp.age ? `, ${sp.age}y` : ''}
                      {sp.gender ? ` (${sp.gender})` : ''}
                    </Text>
                  ))}
                </View>
              )}

              <View style={styles.fareBreakdownBox}>
                <Text style={styles.fareBreakdownTitle}>
                  Fare Paid: INR {booking.totalPaid}
                </Text>
                <Text style={styles.fareBreakdownSub}>
                  Subtotal INR {booking.subtotal}
                  {booking.discountAmount > 0 ? ` • Discount -INR ${booking.discountAmount}` : ''}
                  {booking.pointsEarned > 0 ? ` • +${booking.pointsEarned} pts` : ''}
                </Text>
              </View>

              <View style={styles.qrWrapper}>
                {seatTickets.length > 1 && (
                  <View style={{ width: '100%', marginBottom: 12 }}>
                    <Text style={[styles.metaLabel, { textAlign: 'center', marginBottom: 8 }]}>
                      1 Unique QR Per Seat ({selectedSeatIdx + 1} of {seatTickets.length} Passes)
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 8, paddingHorizontal: 4 }}
                    >
                      {seatTickets.map((tk, idx) => {
                        const active = idx === selectedSeatIdx;
                        return (
                          <TouchableOpacity
                            key={tk.ticketId}
                            onPress={() => setSelectedSeatIdx(idx)}
                            style={[
                              styles.seatPassChip,
                              active && styles.seatPassChipActive,
                              tk.checkedIn && styles.seatPassChipBoarded,
                            ]}
                          >
                            <Text
                              style={[
                                styles.seatPassChipText,
                                active && { color: '#FFFFFF' },
                              ]}
                            >
                              Seat {tk.seat} {tk.checkedIn ? '✓' : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                {activeSeatTicket && (
                  <>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 10,
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.navy }}>
                        Seat {activeSeatTicket.seat} • {activeSeatTicket.passengerName || booking.passengerName}
                      </Text>
                      {activeSeatTicket.checkedIn && (
                        <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                          <Text style={{ fontSize: 10, fontWeight: '800', color: '#166534' }}>
                            BOARDED
                          </Text>
                        </View>
                      )}
                    </View>
                    <View
                      style={{
                        padding: 14,
                        backgroundColor: '#FFFFFF',
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        marginBottom: 4,
                      }}
                    >
                      <QRCode
                        value={activeSeatTicket.qrCodePayload}
                        size={200}
                        color={COLORS.text}
                        backgroundColor="#FFFFFF"
                      />
                    </View>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: COLORS.primaryDark, marginTop: 8 }}>
                      Ticket ID: {activeSeatTicket.ticketId}
                    </Text>
                    <Text style={styles.scanHint}>{t.scanInstruction}</Text>
                  </>
                )}
              </View>
            </View>

            <TouchableOpacity
              style={[
                styles.scanBtn,
                { backgroundColor: COLORS.primary, opacity: downloadingPdf ? 0.65 : 1 },
              ]}
              disabled={downloadingPdf}
              onPress={handleDownloadPdf}
            >
              {downloadingPdf ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="document-text-outline" size={18} color="#FFFFFF" />
              )}
              <Text style={styles.scanBtnText}>
                {downloadingPdf
                  ? `Downloading Seat ${activeSeatTicket?.seat} PDF...`
                  : `Download PDF (Seat ${activeSeatTicket?.seat})`}
              </Text>
            </TouchableOpacity>

            {savedPdfFile && savedPdfFile.seat === activeSeatTicket?.seat && (
              <View
                style={{
                  backgroundColor: '#ECFDF5',
                  borderColor: '#86EFAC',
                  borderWidth: 1,
                  borderRadius: 12,
                  padding: 10,
                  marginTop: 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#166534', flex: 1 }}>
                  ✓ Saved in app: {savedPdfFile.filename}
                </Text>
                {Platform.OS !== 'web' && (
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#16A34A',
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 8,
                    }}
                    onPress={async () => {
                      if (await Sharing.isAvailableAsync()) {
                        await Sharing.shareAsync(savedPdfFile.uri, {
                          mimeType: 'application/pdf',
                          UTI: 'com.adobe.pdf',
                          dialogTitle: savedPdfFile.filename,
                        });
                      }
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 11.5 }}>
                      Save / Open
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            <TouchableOpacity
              style={styles.scanBtn}
              onPress={handleShareTicket}
            >
              <Ionicons name="share-social-outline" size={18} color="#FFFFFF" />
              <Text style={styles.scanBtnText}>
                Share Seat {activeSeatTicket?.seat} Ticket
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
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
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 18,
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textMuted, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legTabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
  },
  legTab: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  legTabActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  legTabText: { fontSize: 12, fontWeight: '600', color: COLORS.textMuted },
  legTabTextActive: { color: '#FFFFFF' },
  body: { padding: 16 },
  ticketCard: {
    backgroundColor: COLORS.card,
    borderRadius: 20,
    padding: 18,
    ...SHADOW,
  },
  operatorBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  operatorName: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  statusText: { fontSize: 11, fontWeight: '700' },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  city: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  time: { fontSize: 14, fontWeight: '600', color: COLORS.primary, marginTop: 2 },
  terminal: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  divider: {
    borderBottomWidth: 1,
    borderStyle: 'dashed',
    borderColor: COLORS.border,
    marginVertical: 16,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  metaCell: { width: '46%' },
  metaLabel: { fontSize: 11, color: COLORS.textMuted, textTransform: 'uppercase' },
  metaValue: { fontSize: 14, fontWeight: '600', color: COLORS.text, marginTop: 2 },
  qrWrapper: {
    alignItems: 'center',
    marginTop: 18,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  scanHint: {
    fontSize: 12,
    color: COLORS.textMuted,
    textAlign: 'center',
    marginTop: 12,
    paddingHorizontal: 12,
  },
  scanBtn: {
    marginTop: 14,
    backgroundColor: COLORS.primaryDark,
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  scanBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  paxManifestBox: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
  },
  paxManifestLine: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.text,
    marginTop: 4,
  },
  fareBreakdownBox: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: COLORS.primaryLight,
  },
  fareBreakdownTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.primaryDark,
  },
  fareBreakdownSub: {
    fontSize: 11,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  seatPassChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  seatPassChipActive: {
    backgroundColor: COLORS.navy,
    borderColor: COLORS.navy,
  },
  seatPassChipBoarded: {
    borderColor: '#16A34A',
  },
  seatPassChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
});
