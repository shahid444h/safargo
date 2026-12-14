import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { triggerLocalPush } from '../services/notifications';
import { COLORS } from '../theme';
import { Booking, Schedule, SeatHold } from '../types';
import { formatCountdown } from '../utils/format';

interface Props {
  visible: boolean;
  hold: SeatHold | null;
  outboundSchedule: Schedule | null;
  outboundSeats: string[];
  outboundFare: number;
  outboundBoardingPoint?: string;
  outboundDroppingPoint?: string;
  returnSchedule: Schedule | null;
  returnSeats: string[];
  returnFare: number;
  returnBoardingPoint?: string;
  returnDroppingPoint?: string;
  onDismiss: () => void;
  onCancelHold: () => void;
  onSuccess: (booking: Booking) => void;
}

export const CheckoutModal: React.FC<Props> = ({
  visible,
  hold,
  outboundSchedule,
  outboundSeats,
  outboundFare,
  outboundBoardingPoint,
  outboundDroppingPoint,
  returnSchedule,
  returnSeats,
  returnFare,
  returnBoardingPoint,
  returnDroppingPoint,
  onDismiss,
  onCancelHold,
  onSuccess,
}) => {
  const { sessionId, loyalty, promos, t, refreshSync, setActiveHold, markSearchBooked } = useApp();

  const [name, setName] = useState(loyalty?.name || '');
  const [phone, setPhone] = useState(loyalty?.phone || '');
  const [email, setEmail] = useState(loyalty?.email || '');
  const [seatPassengers, setSeatPassengers] = useState<
    {
      seat: string;
      name: string;
      age: string;
      gender: 'M' | 'F';
      email: string;
      phone: string;
    }[]
  >([]);
  const [promoCode, setPromoCode] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<string | undefined>();
  const [serverPromoDiscount, setServerPromoDiscount] = useState<number>(0);
  const [promoError, setPromoError] = useState<string>('');
  const [validatingPromo, setValidatingPromo] = useState(false);
  const [nationality, setNationality] = useState('Indian');
  const [redeemPoints, setRedeemPoints] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [countdown, setCountdown] = useState('05:00');

  // Clear stale coupon state whenever hold changes
  useEffect(() => {
    setPromoCode('');
    setAppliedPromo(undefined);
    setServerPromoDiscount(0);
    setPromoError('');
  }, [hold?.id]);

  useEffect(() => {
    if (!visible) return;
    if (!name && loyalty?.name) setName(loyalty.name);
    if (!phone && loyalty?.phone) setPhone(loyalty.phone);
    if (!email && loyalty?.email) setEmail(loyalty.email);
    setSeatPassengers((prev) => {
      if (
        prev.length === outboundSeats.length &&
        prev.every((p, idx) => p.seat === outboundSeats[idx])
      ) {
        return prev;
      }
      return outboundSeats.map((seat, idx) => ({
        seat,
        name: idx === 0 ? loyalty?.name || '' : '',
        age: '',
        gender: 'M',
        email: idx === 0 ? loyalty?.email || '' : '',
        phone: idx === 0 ? loyalty?.phone || '' : '',
      }));
    });
  }, [visible, outboundSeats, loyalty?.name, loyalty?.phone, loyalty?.email]);

  useEffect(() => {
    if (!visible || !hold) return;
    const tick = () => {
      const text = formatCountdown(hold.expiresAt);
      setCountdown(text);
      if (text === '00:00') {
        setActiveHold(null);
        refreshSync();
        Alert.alert(
          'Reservation Expired',
          'Your 5-minute seat hold expired and seats were automatically released.'
        );
        onCancelHold();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [visible, hold, onCancelHold, refreshSync, setActiveHold]);

  if (!outboundSchedule || !hold) return null;

  const subtotal = outboundFare + returnFare;
  const promoDiscount = appliedPromo && serverPromoDiscount > 0 ? serverPromoDiscount : 0;

  const availablePts = loyalty?.points ?? 0;
  const maxUsablePts = Math.floor(availablePts / 50) * 50;
  const pointsDiscount = redeemPoints ? Math.min(Math.max(0, subtotal - promoDiscount), maxUsablePts / 50) : 0;
  const taxableAmount = Math.max(0, subtotal - promoDiscount - pointsDiscount);
  const taxAmount = Math.round(taxableAmount * 0.05);
  const convenienceFee = Math.max(
    15,
    10 * Math.max(1, outboundSeats.length + returnSeats.length)
  );
  const finalTotal = Math.max(1, taxableAmount + taxAmount + convenienceFee);

  const detailsValidationError = (() => {
    if (name.trim().length < 2) return 'Enter contact full name (min 2 chars).';
    if (phone.replace(/\D/g, '').length < 8) return 'Enter valid mobile number (min 8 digits).';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return 'Enter a valid email address.';
    }
    if (!nationality.trim()) return 'Enter passenger nationality.';
    for (const sp of seatPassengers) {
      if (!sp.name.trim() || sp.name.trim().length < 2) {
        return `Enter full name for Seat ${sp.seat}.`;
      }
      const ageNum = Number(sp.age);
      if (!sp.age.trim() || !Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) {
        return `Enter valid age (1-120) for Seat ${sp.seat}.`;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((sp.email || '').trim())) {
        return `Enter valid email address for Seat ${sp.seat}.`;
      }
      if ((sp.phone || '').replace(/\D/g, '').length < 8) {
        return `Enter valid mobile number (min 8 digits) for Seat ${sp.seat}.`;
      }
    }
    return '';
  })();

  const handleClearPromo = () => {
    setPromoCode('');
    setAppliedPromo(undefined);
    setServerPromoDiscount(0);
    setPromoError('');
  };

  const handleApplyPromo = async () => {
    const clean = promoCode.trim().toUpperCase();
    if (!clean) {
      handleClearPromo();
      return;
    }
    setValidatingPromo(true);
    setPromoError('');
    try {
      const res = await safargoApi.validateCoupon(clean, subtotal);
      if (!res?.valid || !res?.discountAmount || res.discountAmount <= 0) {
        setAppliedPromo(undefined);
        setServerPromoDiscount(0);
        setPromoError('Invalid or Expired Coupon Code');
        return;
      }
      setAppliedPromo(res.code);
      setServerPromoDiscount(res.discountAmount);
      setPromoError('');
      Alert.alert('Coupon Applied', `${res.code}: Saved INR ${res.discountAmount}`);
    } catch (e: any) {
      setAppliedPromo(undefined);
      setServerPromoDiscount(0);
      const rawMsg = String(e?.message || '');
      const msg =
        /minimum ticket spend|redeem/i.test(rawMsg)
          ? rawMsg
          : 'Invalid or Expired Coupon Code';
      setPromoError(msg);
      Alert.alert('Invalid Coupon', msg);
    } finally {
      setValidatingPromo(false);
    }
  };

  const handlePay = async () => {
    if (detailsValidationError) {
      Alert.alert('Complete Mandatory Details', detailsValidationError);
      return;
    }
    setSubmitting(true);
    try {
      const orderRes = await safargoApi.createPaymentOrder({
        holdId: hold.id,
        sessionId,
        scheduleId: outboundSchedule.id,
        outboundSeats,
        returnScheduleId: returnSchedule?.id,
        returnSeats: returnSeats.length ? returnSeats : undefined,
        passengerName: name.trim(),
        passengerEmail: email.trim(),
        passengerPhone: phone.trim(),
        nationality,
        selectedAddOnIds: [],
        boardingPoint: outboundBoardingPoint || outboundSchedule.originTerminal,
        droppingPoint: outboundDroppingPoint || outboundSchedule.destinationTerminal,
        seatPassengers: seatPassengers.map((sp, idx) => ({
          seat: sp.seat,
          name: sp.name.trim() || (idx === 0 ? name.trim() : `${name.trim()} (${sp.seat})`),
          age: sp.age.trim() || undefined,
          gender: sp.gender,
          email: sp.email.trim(),
          phone: sp.phone.trim(),
        })),
        paymentMethod: 'upi',
        promoCode: appliedPromo && promoDiscount > 0 ? appliedPromo : undefined,
        redeemPoints: redeemPoints ? maxUsablePts : 0,
        idempotencyKey: `mob-${hold.id}-${outboundSeats.join('-')}-${
          appliedPromo && promoDiscount > 0 ? appliedPromo : 'none'
        }-${redeemPoints ? 'pts' : 'nopts'}`,
      });

      const verifyRes = await safargoApi.verifyPaymentOrder({
        orderId: orderRes.order.orderId || orderRes.order.id,
        signature: orderRes.order.signature,
        outcome: 'succeeded',
      });

      const confirmed = verifyRes.booking;
      if (!confirmed) throw new Error('Booking confirmation was not returned.');

      setActiveHold(null);
      markSearchBooked(
        undefined,
        outboundSchedule.origin,
        outboundSchedule.destination,
        outboundSchedule.departureTime?.slice(0, 10)
      );
      await refreshSync();
      triggerLocalPush(
        `Ticket Confirmed • ${confirmed.pnr}`,
        `${outboundSchedule.origin} → ${outboundSchedule.destination} QR pass ready. +${confirmed.pointsEarned} SafarGo pts earned!`
      );
      onSuccess(confirmed);
    } catch (err) {
      Alert.alert('Checkout Failed', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onDismiss}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity onPress={onDismiss} hitSlop={8}>
                <Ionicons name="arrow-back" size={20} color={COLORS.text} />
              </TouchableOpacity>
              <Text style={styles.title}>{t.checkout}</Text>
            </View>
            <TouchableOpacity onPress={onCancelHold}>
              <Text style={styles.releaseLink}>Release Seats</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.timerBanner}>
            <Ionicons name="time-outline" size={18} color="#92400E" />
            <Text style={styles.timerText}>
              {t.holdBanner} • Auto-release in <Text style={styles.timerBold}>{countdown}</Text>
            </Text>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.summaryCard}>
              <Text style={styles.sectionTitle}>Journey Summary</Text>
              <Text style={styles.routeLine}>
                Outbound: {outboundSchedule.origin} → {outboundSchedule.destination} ({outboundSeats.join(', ')}) — {outboundSchedule.currency || 'INR'} {outboundFare}
              </Text>
              <Text style={styles.pointSubLine}>
                Boarding: {outboundBoardingPoint || outboundSchedule.originTerminal} • Drop: {outboundDroppingPoint || outboundSchedule.destinationTerminal}
              </Text>
              {returnSchedule && (
                <>
                  <Text style={styles.routeLine}>
                    Return: {returnSchedule.origin} → {returnSchedule.destination} ({returnSeats.join(', ')}) — {returnSchedule.currency || 'INR'} {returnFare}
                  </Text>
                  {(returnBoardingPoint || returnDroppingPoint) && (
                    <Text style={styles.pointSubLine}>
                      Return Boarding: {returnBoardingPoint || returnSchedule.originTerminal} • Drop: {returnDroppingPoint || returnSchedule.destinationTerminal}
                    </Text>
                  )}
                </>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{t.passengerDetails} (Contact)</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder={t.fullName}
                placeholderTextColor="#64748B"
              />
              <TextInput
                style={styles.input}
                value={phone}
                onChangeText={setPhone}
                placeholder="+91 98765 43210"
                placeholderTextColor="#64748B"
                keyboardType="phone-pad"
              />
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder={t.email}
                placeholderTextColor="#64748B"
                keyboardType="email-address"
              />

              <Text style={[styles.sectionTitle, { marginTop: 6 }]}>
                Seat Passenger Manifest
              </Text>
              {seatPassengers.map((sp, index) => (
                <View key={sp.seat} style={{ marginBottom: 10 }}>
                  <View style={styles.seatPaxRow}>
                    <View style={styles.seatBadge}>
                      <Text style={styles.seatBadgeText}>{sp.seat}</Text>
                    </View>
                    <TextInput
                      style={[styles.input, { flex: 1, marginBottom: 0 }]}
                      value={sp.name}
                      onChangeText={(val) =>
                        setSeatPassengers((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, name: val } : item))
                        )
                      }
                      placeholder={`Passenger ${index + 1} name *`}
                      placeholderTextColor="#64748B"
                    />
                    <TextInput
                      style={[styles.input, { width: 54, marginBottom: 0, textAlign: 'center' }]}
                      value={sp.age}
                      onChangeText={(val) =>
                        setSeatPassengers((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, age: val } : item))
                        )
                      }
                      placeholder="Age"
                      placeholderTextColor="#64748B"
                      keyboardType="number-pad"
                      maxLength={3}
                    />
                    <TouchableOpacity
                      style={styles.genderToggle}
                      onPress={() =>
                        setSeatPassengers((prev) =>
                          prev.map((item, i) =>
                            i === index
                              ? { ...item, gender: item.gender === 'M' ? 'F' : 'M' }
                              : item
                          )
                        )
                      }
                    >
                      <Text style={styles.genderText}>{sp.gender}</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.seatPaxRow, { marginTop: 6, marginBottom: 0 }]}>
                    <TextInput
                      style={[styles.input, { flex: 1, marginBottom: 0 }]}
                      value={sp.email}
                      onChangeText={(val) =>
                        setSeatPassengers((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, email: val } : item))
                        )
                      }
                      placeholder="Passenger Email *"
                      placeholderTextColor="#64748B"
                      keyboardType="email-address"
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={[styles.input, { flex: 1, marginBottom: 0 }]}
                      value={sp.phone}
                      onChangeText={(val) =>
                        setSeatPassengers((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, phone: val } : item))
                        )
                      }
                      placeholder="Mobile Number *"
                      placeholderTextColor="#64748B"
                      keyboardType="phone-pad"
                    />
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Discounts & Loyalty</Text>
              <View style={styles.promoRow}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  value={promoCode}
                  onChangeText={(txt) => {
                    setPromoCode(txt);
                    setPromoError('');
                    if (!txt.trim() || (appliedPromo && txt.trim().toUpperCase() !== appliedPromo)) {
                      setAppliedPromo(undefined);
                      setServerPromoDiscount(0);
                    }
                  }}
                  placeholder="Try SAFAR15 or ROUNDTRIP20"
                  placeholderTextColor="#64748B"
                  autoCapitalize="characters"
                />
                {appliedPromo && promoDiscount > 0 ? (
                  <TouchableOpacity
                    style={[styles.applyBtn, { backgroundColor: COLORS.danger }]}
                    onPress={handleClearPromo}
                  >
                    <Text style={styles.applyBtnText}>Remove</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[styles.applyBtn, validatingPromo && { opacity: 0.7 }]}
                    disabled={validatingPromo}
                    onPress={handleApplyPromo}
                  >
                    <Text style={styles.applyBtnText}>
                      {validatingPromo ? '...' : t.apply}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
              {promoError ? (
                <Text style={{ color: COLORS.danger, fontSize: 12, fontWeight: '700', marginTop: 6 }}>
                  {promoError}
                </Text>
              ) : null}
              {appliedPromo && promoDiscount > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                  <Text style={styles.promoApplied}>
                    Code {appliedPromo} applied (-INR {promoDiscount})
                  </Text>
                  <TouchableOpacity onPress={handleClearPromo}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.danger }}>
                      Remove
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              <TextInput
                style={[styles.input, { marginTop: 10 }]}
                value={nationality}
                onChangeText={setNationality}
                placeholder="Nationality (e.g. Indian)"
                placeholderTextColor="#64748B"
              />

              <Text style={styles.pointsSub}>
                Taxes (5% GST): {outboundSchedule.currency || 'INR'} {taxAmount} • Platform Fee: {outboundSchedule.currency || 'INR'} {convenienceFee}
              </Text>

              <View style={styles.pointsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pointsTitle}>{t.redeemPoints}</Text>
                  <Text style={styles.pointsSub}>
                    Balance: {availablePts} pts (50 pts = INR 1)
                  </Text>
                </View>
                <Switch
                  value={redeemPoints}
                  onValueChange={setRedeemPoints}
                  disabled={maxUsablePts < 50}
                  trackColor={{ true: COLORS.primary }}
                />
              </View>
            </View>
          </ScrollView>

          {detailsValidationError ? (
            <View
              style={{
                backgroundColor: '#FEF2F2',
                borderTopWidth: 1,
                borderTopColor: '#FECACA',
                paddingHorizontal: 16,
                paddingVertical: 8,
              }}
            >
              <Text style={{ color: '#B91C1C', fontSize: 12, fontWeight: '700' }}>
                Required before payment: {detailsValidationError}
              </Text>
            </View>
          ) : null}
          <View style={styles.footer}>
            <View>
              <Text style={styles.totalLabel}>Total Payable</Text>
              <Text style={styles.totalPrice}>{outboundSchedule.currency || 'INR'} {finalTotal}</Text>
            </View>
            <TouchableOpacity
              style={[
                styles.payBtn,
                (submitting || Boolean(detailsValidationError)) && { opacity: 0.45 },
              ]}
              onPress={handlePay}
              disabled={submitting || Boolean(detailsValidationError)}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.payBtnText}>{t.confirmPay}</Text>
              )}
            </TouchableOpacity>
          </View>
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
    maxHeight: '94%',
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
  releaseLink: { fontSize: 13, fontWeight: '700', color: COLORS.danger },
  timerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.amberLight,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  timerText: { fontSize: 13, color: '#92400E', fontWeight: '500' },
  timerBold: { fontWeight: '800', fontSize: 14 },
  body: { padding: 16, gap: 12 },
  summaryCard: {
    backgroundColor: COLORS.primaryLight,
    borderRadius: 16,
    padding: 14,
  },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 10,
  },
  routeLine: { fontSize: 13, color: COLORS.primaryDark, fontWeight: '600', marginBottom: 4 },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
    marginBottom: 10,
  },
  promoRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  applyBtn: {
    backgroundColor: COLORS.primaryDark,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
  },
  applyBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  promoApplied: { fontSize: 12, color: COLORS.accent, fontWeight: '700', marginTop: 8 },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  pointsTitle: { fontSize: 14, fontWeight: '600', color: COLORS.text },
  pointsSub: { fontSize: 12, color: COLORS.textMuted },
  payGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  payChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  payChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  payChipText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    padding: 16,
    paddingBottom: 26,
    backgroundColor: COLORS.card,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  totalLabel: { fontSize: 12, color: COLORS.textMuted },
  totalPrice: { fontSize: 24, fontWeight: '800', color: COLORS.text },
  payBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 14,
  },
  payBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  pointSubLine: { fontSize: 11, color: COLORS.textMuted, marginBottom: 6 },
  seatPaxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  seatBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatBadgeText: { fontSize: 12, fontWeight: '800', color: COLORS.primaryDark },
  genderToggle: {
    width: 36,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  genderText: { fontSize: 13, fontWeight: '800', color: COLORS.text },
});
