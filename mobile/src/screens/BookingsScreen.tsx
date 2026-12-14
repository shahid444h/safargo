import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { QrTicketModal } from '../components/QrTicketModal';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { triggerLocalPush } from '../services/notifications';
import { COLORS, SHADOW } from '../theme';
import { Booking, Review, Schedule } from '../types';
import { formatShortDate, formatTime } from '../utils/format';

const CANCEL_REASONS = [
  'Change of travel plans',
  'Found better departure timing',
  'Booked wrong date / seat by mistake',
  'Personal / family emergency',
  'Other',
];

export const BookingsScreen: React.FC = () => {
  const {
    authRole,
    openAuthPrompt,
    bookings,
    t,
    refreshSync,
    openLiveTracking,
    openExploreWithRoute,
    cancellationPolicy,
    reviewBookingTarget,
    clearReviewBookingTarget,
    registerBackHandler,
  } = useApp();
  const [tab, setTab] = useState<'upcoming' | 'completed' | 'cancelled'>('upcoming');
  const [qrBooking, setQrBooking] = useState<Booking | null>(null);
  const [reviewTarget, setReviewTarget] = useState<Booking | null>(null);
  const [viewedReviewInfo, setViewedReviewInfo] = useState<{
    booking: Booking;
    rating: number;
    comment: string;
    operatorResponse?: string;
  } | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [promptDismissedIds, setPromptDismissedIds] = useState<string[]>([]);
  const autoPromptedReviewRef = useRef<Set<string>>(new Set());

  // Customer Cancellation Modal & Suggested Alternatives State
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [cancelCategory, setCancelCategory] = useState<string>(CANCEL_REASONS[0]);
  const [cancelDetails, setCancelDetails] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelPreview, setCancelPreview] = useState<{
    hoursToDeparture: number;
    isPenaltyFree24h: boolean;
    feePercent: number;
    cancellationFee: number;
    refundAmount: number;
    policySummary: string;
    alternatives: Schedule[];
  } | null>(null);
  const [postCancelAlternatives, setPostCancelAlternatives] = useState<{
    pnr: string;
    origin: string;
    destination: string;
    refundAmount: number;
    alternatives: Schedule[];
  } | null>(null);

  useEffect(() => {
    return registerBackHandler(() => {
      if (qrBooking !== null) {
        setQrBooking(null);
        return true;
      }
      if (postCancelAlternatives !== null) {
        setPostCancelAlternatives(null);
        return true;
      }
      if (cancelTarget !== null) {
        setCancelTarget(null);
        return true;
      }
      if (viewedReviewInfo !== null) {
        setViewedReviewInfo(null);
        return true;
      }
      if (reviewTarget !== null) {
        setReviewTarget(null);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, qrBooking, postCancelAlternatives, cancelTarget, viewedReviewInfo, reviewTarget]);

  useEffect(() => {
    safargoApi
      .getReviews()
      .then((res) => setReviews(res.reviews))
      .catch(() => {});
  }, [bookings.length]);

  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      const isCompleted =
        b.status === 'COMPLETED' || b.tripLifecycleState === 'completed';
      if (tab === 'upcoming') {
        return (
          (b.status === 'CONFIRMED' ||
            b.status === 'PENDING_OPERATOR' ||
            b.status === 'ONBOARDED') &&
          !isCompleted
        );
      }
      if (tab === 'completed') return isCompleted;
      return b.status === 'CANCELLED' || b.status === 'REJECTED';
    });
  }, [bookings, tab]);

  const unreviewedCompleted = useMemo(() => {
    const reviewedBookingIds = new Set(reviews.map((r) => r.bookingId).filter(Boolean));
    return bookings.find((b) => {
      if (b.status === 'CANCELLED' || b.status === 'REJECTED') return false;
      if ((b as any).hasReview || reviewedBookingIds.has(b.id) || promptDismissedIds.includes(b.id)) {
        return false;
      }
      return b.status === 'COMPLETED' || b.tripLifecycleState === 'completed';
    });
  }, [bookings, reviews, promptDismissedIds]);

  useEffect(() => {
    if (!reviewBookingTarget) return;
    const b = bookings.find((item) => item.id === reviewBookingTarget.bookingId);
    if (!b) return;
    const rev = reviews.find((r) => r.bookingId === b.id) || b.existingReview;
    const isCompleted = b.status === 'COMPLETED' || b.tripLifecycleState === 'completed';
    if (rev) {
      setTab('completed');
      setViewedReviewInfo({
        booking: b,
        rating: rev.rating,
        comment: rev.comment || '',
        operatorResponse: rev.operatorResponse,
      });
    } else if (isCompleted) {
      setTab('completed');
      setRating(5);
      setComment('');
      setReviewTarget(b);
    } else {
      Alert.alert(
        'Trip In Progress',
        'You can rate and review this journey as soon as your trip is completed.'
      );
    }
    clearReviewBookingTarget();
  }, [reviewBookingTarget, bookings, reviews, clearReviewBookingTarget]);

  useEffect(() => {
    if (
      authRole === 'passenger' &&
      unreviewedCompleted &&
      !reviewTarget &&
      !cancelTarget &&
      !qrBooking &&
      !autoPromptedReviewRef.current.has(unreviewedCompleted.id)
    ) {
      autoPromptedReviewRef.current.add(unreviewedCompleted.id);
      setRating(5);
      setComment('');
      setReviewTarget(unreviewedCompleted);
    }
  }, [authRole, unreviewedCompleted, reviewTarget, cancelTarget, qrBooking]);

  const openCancelFlow = async (booking: Booking) => {
    setCancelTarget(booking);
    setCancelCategory(CANCEL_REASONS[0]);
    setCancelDetails('');
    setCancelLoading(true);
    try {
      const preview = await safargoApi.getCancellationPreview(booking.id);
      setCancelPreview(preview);
    } catch {
      const hoursToDep =
        (new Date(booking.outbound.departureTime).getTime() - Date.now()) / 3_600_000;
      const freeHrs = cancellationPolicy.customerFreeCancelHours ?? 24;
      const urgentHrs = Math.min(freeHrs, cancellationPolicy.customerUrgentCancelHours ?? 4);
      const isFree = hoursToDep >= freeHrs;
      const feePct = isFree
        ? 0
        : hoursToDep >= urgentHrs
          ? cancellationPolicy.customerLateCancelFeePct ?? 30
          : cancellationPolicy.customerUrgentCancelFeePct ?? 50;
      const feeAmt = Math.round((booking.totalPaid * feePct) / 100);
      setCancelPreview({
        hoursToDeparture: Math.round(hoursToDep * 10) / 10,
        isPenaltyFree24h: isFree,
        feePercent: feePct,
        cancellationFee: feeAmt,
        refundAmount: Math.max(0, booking.totalPaid - feeAmt),
        policySummary: isFree
          ? `${freeHrs}+ hours before departure: 0 extra cancellation fee.`
          : `Under ${freeHrs}h to departure: ${feePct}% fee applies.`,
        alternatives: [],
      });
    } finally {
      setCancelLoading(false);
    }
  };

  const confirmCancellation = async () => {
    if (!cancelTarget) return;
    const reasonText =
      cancelCategory === 'Other'
        ? cancelDetails.trim()
        : cancelDetails.trim()
          ? `${cancelCategory} — ${cancelDetails.trim()}`
          : cancelCategory;
    if (!reasonText) {
      Alert.alert('Reason Required', 'Please share your reason for cancelling this ticket.');
      return;
    }
    setCancelLoading(true);
    try {
      const res = await safargoApi.cancelBooking(cancelTarget.id, {
        reason: reasonText,
        category: cancelCategory,
      });
      await refreshSync();
      triggerLocalPush(
        `Cancellation Submitted • ${cancelTarget.pnr}`,
        `Refund request INR ${res.booking.refundAmount} is pending Admin approval.`
      );
      setPostCancelAlternatives({
        pnr: cancelTarget.pnr,
        origin: cancelTarget.outbound.origin,
        destination: cancelTarget.outbound.destination,
        refundAmount: res.booking.refundAmount ?? 0,
        alternatives: res.alternatives ?? [],
      });
      setCancelTarget(null);
      setCancelPreview(null);
    } catch (err) {
      Alert.alert('Cancellation Error', (err as Error).message);
    } finally {
      setCancelLoading(false);
    }
  };

  const handleSubmitReview = async () => {
    if (!reviewTarget) return;
    try {
      const res = await safargoApi.addReview({
        operatorId: reviewTarget.outbound.operatorId,
        bookingId: reviewTarget.id,
        scheduleId: reviewTarget.outbound.scheduleId,
        passengerName: reviewTarget.passengerName,
        rating,
        comment: comment.trim(),
      });
      setReviews((prev) => [res.review, ...prev]);
      setReviewTarget(null);
      setComment('');
      await refreshSync();
      Alert.alert(
        'Thank You!',
        res.review.requiresAttention
          ? 'Your feedback has been flagged for priority operator response.'
          : 'Your review has been published.'
      );
    } catch (err) {
      Alert.alert('Error', (err as Error).message);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{t.tabTrips}</Text>
        <View style={styles.tabRow}>
          {(['upcoming', 'completed', 'cancelled'] as const).map((k) => (
            <TouchableOpacity
              key={k}
              style={[styles.tabBtn, tab === k && styles.tabBtnActive]}
              onPress={() => setTab(k)}
            >
              <Text style={[styles.tabText, tab === k && styles.tabTextActive]}>
                {t[k]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {authRole === 'passenger' && unreviewedCompleted && (
          <View style={styles.reviewPromptCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.reviewPromptEyebrow}>HOW WAS YOUR RIDE?</Text>
              <Text style={styles.reviewPromptTitle}>
                Rate {unreviewedCompleted.outbound.operatorName} ({unreviewedCompleted.outbound.origin} →{' '}
                {unreviewedCompleted.outbound.destination})
              </Text>
              <Text style={styles.reviewPromptSub}>
                Share a quick rating &amp; comments so SafarGo &amp; operators keep quality high.
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <TouchableOpacity
                style={styles.qrBtn}
                onPress={() => {
                  setReviewTarget(unreviewedCompleted);
                  setRating(5);
                }}
              >
                <Ionicons name="star" size={14} color="#FFFFFF" />
                <Text style={styles.qrBtnText}>Review</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() =>
                  setPromptDismissedIds((prev) => [...prev, unreviewedCompleted.id])
                }
              >
                <Text style={{ fontSize: 11, color: COLORS.textMuted, textAlign: 'center' }}>
                  Later
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!authRole ? (
          <View style={styles.emptyCard}>
            <Ionicons name="lock-closed-outline" size={38} color={COLORS.primary} />
            <Text style={[styles.emptyText, { fontSize: 16, fontWeight: '800', color: COLORS.navy }]}>
              Sign in to view your tickets &amp; QR passes
            </Text>
            <TouchableOpacity
              style={{
                backgroundColor: COLORS.primary,
                paddingHorizontal: 20,
                paddingVertical: 11,
                borderRadius: 12,
                marginTop: 6,
              }}
              onPress={() => openAuthPrompt('login')}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>Sign In / Create Account</Text>
            </TouchableOpacity>
          </View>
        ) : filtered.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="ticket-outline" size={36} color={COLORS.textMuted} />
            <Text style={styles.emptyText}>No {t[tab].toLowerCase()} bookings</Text>
          </View>
        ) : (
          filtered.map((b) => (
            <View key={b.id} style={styles.card}>
              <View style={styles.topRow}>
                <Text style={styles.pnr}>
                  {b.pnr} • {b.tripType === 'round-trip' ? 'Round-Trip' : 'One-Way'}
                </Text>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor:
                        b.status === 'CANCELLED'
                          ? COLORS.dangerLight
                          : COLORS.primaryLight,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusText,
                      {
                        color:
                          b.status === 'CANCELLED'
                            ? COLORS.danger
                            : COLORS.primaryDark,
                      },
                    ]}
                  >
                    {b.status}
                  </Text>
                </View>
              </View>

              <Text style={styles.route}>
                {b.outbound.origin} → {b.outbound.destination}
              </Text>
              <Text style={styles.meta}>
                {b.outbound.operatorName} • {formatShortDate(b.outbound.departureTime)} at{' '}
                {formatTime(b.outbound.departureTime)}
              </Text>
              <Text style={styles.meta}>
                Seats: {b.outbound.seats.join(', ')}
                {b.returnLeg ? ` | Return Seats: ${b.returnLeg.seats.join(', ')}` : ''}
              </Text>

              {b.status === 'CANCELLED' && b.refundAmount !== undefined && (
                <View style={styles.refundBannerBox}>
                  <Text style={styles.refundBanner}>
                    {b.refundStatus === 'refunded'
                      ? `Refunded INR ${b.refundAmount} (Approved)`
                      : b.refundStatus === 'rejected'
                        ? 'Refund Request Declined by Admin'
                        : `Refund INR ${b.refundAmount} (Pending Admin Approval)`}
                    {b.cancellationFee ? ` • Fee INR ${b.cancellationFee}` : ''}
                  </Text>
                  {b.cancelledBy === 'operator' && (
                    <TouchableOpacity
                      style={styles.altQuickBtn}
                      onPress={() =>
                        openExploreWithRoute(
                          b.outbound.origin,
                          b.outbound.destination,
                          b.outbound.departureTime.slice(0, 10)
                        )
                      }
                    >
                      <Text style={styles.altQuickBtnText}>Book Alternative Bus →</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {(() => {
                const rev = reviews.find((r) => r.bookingId === b.id);
                if (!rev) return null;
                return (
                  <View style={styles.reviewRespBox}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: COLORS.navy }}>
                      Your Rating: {'★'.repeat(rev.rating)} ({rev.rating}/5)
                      {rev.comment ? ` — "${rev.comment}"` : ''}
                    </Text>
                    {rev.operatorResponse && (
                      <Text style={{ fontSize: 11.5, color: '#166534', marginTop: 4 }}>
                        Operator Reply: "{rev.operatorResponse}"
                      </Text>
                    )}
                  </View>
                );
              })()}

              <View style={styles.footerRow}>
                <Text style={styles.total}>INR {b.totalPaid}</Text>
                <View style={styles.actions}>
                  {b.status !== 'CANCELLED' && b.status !== 'REJECTED' && (
                    <TouchableOpacity
                      style={styles.qrBtn}
                      onPress={() => setQrBooking(b)}
                    >
                      <Ionicons name="qr-code" size={16} color="#FFFFFF" />
                      <Text style={styles.qrBtnText}>
                        QR ({b.outbound.seats.length})
                      </Text>
                    </TouchableOpacity>
                  )}
                  {b.isLiveTrip || b.tripLifecycleState === 'in_progress' ? (
                    <View
                      style={[
                        styles.statusPill,
                        { backgroundColor: '#FEE2E2', flexDirection: 'row', alignItems: 'center', gap: 4 },
                      ]}
                    >
                      <Ionicons name="radio" size={12} color="#DC2626" />
                      <Text style={[styles.statusText, { color: '#DC2626' }]}>
                        LIVE NOW
                      </Text>
                    </View>
                  ) : null}
                  {tab === 'upcoming' &&
                    b.status !== 'CANCELLED' &&
                    b.status !== 'REJECTED' && (
                      <TouchableOpacity
                        style={[
                          styles.rateBtn,
                          (b.isLiveTrip || b.tripLifecycleState === 'in_progress') && {
                            backgroundColor: '#FEF2F2',
                            borderColor: '#FCA5A5',
                          },
                        ]}
                        onPress={() => openLiveTracking(b.outbound.scheduleId)}
                      >
                        <Ionicons
                          name="navigate"
                          size={14}
                          color={
                            b.isLiveTrip || b.tripLifecycleState === 'in_progress'
                              ? '#DC2626'
                              : COLORS.primaryDark
                          }
                        />
                        <Text
                          style={[
                            styles.rateBtnText,
                            {
                              color:
                                b.isLiveTrip || b.tripLifecycleState === 'in_progress'
                                  ? '#DC2626'
                                  : COLORS.primaryDark,
                            },
                          ]}
                        >
                          {b.isLiveTrip || b.tripLifecycleState === 'in_progress'
                            ? 'Track Live Bus'
                            : 'Track Bus'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  {(b.status === 'CONFIRMED' || b.status === 'PENDING_OPERATOR') &&
                    !b.isLiveTrip &&
                    b.tripLifecycleState !== 'in_progress' &&
                    b.tripLifecycleState !== 'completed' &&
                    !b.outbound?.checkedIn &&
                    !b.outbound?.seatQrTickets?.some((t) => t.checkedIn) &&
                    new Date(b.outbound.departureTime).getTime() > Date.now() && (
                      <TouchableOpacity
                        style={styles.cancelBtn}
                        onPress={() => openCancelFlow(b)}
                      >
                        <Text style={styles.cancelBtnText}>{t.cancelBooking}</Text>
                      </TouchableOpacity>
                    )}
                  {(b.status === 'COMPLETED' || b.tripLifecycleState === 'completed') &&
                    !reviews.some((r) => r.bookingId === b.id) &&
                    !b.hasReview && (
                      <TouchableOpacity
                        style={styles.rateBtn}
                        onPress={() => {
                          setReviewTarget(b);
                          setRating(5);
                        }}
                      >
                        <Ionicons name="star" size={14} color={COLORS.amber} />
                        <Text style={styles.rateBtnText}>{t.rateTrip}</Text>
                      </TouchableOpacity>
                    )}
                </View>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <QrTicketModal
        visible={qrBooking !== null}
        booking={qrBooking}
        onClose={() => setQrBooking(null)}
      />

      <Modal
        visible={reviewTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setReviewTarget(null)}
      >
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              Rate Your Journey
            </Text>
            {reviewTarget && (
              <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 11, marginTop: 8, borderWidth: 1, borderColor: '#E2E8F0', gap: 3 }}>
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                  {reviewTarget.outbound.operatorName} • {reviewTarget.outbound.busNumber}
                </Text>
                <Text style={{ fontSize: 12.5, color: '#334155', fontWeight: '600' }}>
                  {reviewTarget.outbound.origin} → {reviewTarget.outbound.destination}
                </Text>
                <Text style={{ fontSize: 11.5, color: '#64748B' }}>
                  {formatShortDate(reviewTarget.outbound.departureTime)} • PNR {reviewTarget.pnr} • Seats: {reviewTarget.outbound.seats.join(', ')}
                </Text>
              </View>
            )}
            <Text style={{ fontSize: 12, color: COLORS.textMuted, marginTop: 8 }}>
              Share your experience to help fellow passengers and improve bus quality.
            </Text>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((n) => (
                <TouchableOpacity key={n} onPress={() => setRating(n)}>
                  <Ionicons
                    name={n <= rating ? 'star' : 'star-outline'}
                    size={32}
                    color={COLORS.amber}
                  />
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.textArea}
              multiline
              placeholder="Comments (optional) — boarding, comfort, punctuality, AC..."
              placeholderTextColor="#64748B"
              value={comment}
              onChangeText={setComment}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.cancelBtn, { flex: 1, alignItems: 'center' }]}
                onPress={() => setReviewTarget(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.qrBtn, { flex: 1, justifyContent: 'center' }]}
                onPress={handleSubmitReview}
              >
                <Text style={styles.qrBtnText}>Submit Review</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Already Submitted Review Viewer Modal */}
      <Modal
        visible={viewedReviewInfo !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setViewedReviewInfo(null)}
      >
        <View style={styles.overlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Your Submitted Review</Text>
            {viewedReviewInfo && (
              <View style={{ gap: 10, marginTop: 10 }}>
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 11, borderWidth: 1, borderColor: '#E2E8F0', gap: 3 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                    {viewedReviewInfo.booking.outbound.operatorName} • {viewedReviewInfo.booking.outbound.busNumber}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: '#334155', fontWeight: '600' }}>
                    {viewedReviewInfo.booking.outbound.origin} → {viewedReviewInfo.booking.outbound.destination}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: '#64748B' }}>
                    {formatShortDate(viewedReviewInfo.booking.outbound.departureTime)} • PNR {viewedReviewInfo.booking.pnr}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Ionicons
                      key={n}
                      name={n <= viewedReviewInfo.rating ? 'star' : 'star-outline'}
                      size={24}
                      color={COLORS.amber}
                    />
                  ))}
                  <Text style={{ marginLeft: 8, fontWeight: '800', color: '#0F172A' }}>
                    {viewedReviewInfo.rating} / 5
                  </Text>
                </View>
                <Text style={{ fontSize: 13.5, color: '#334155', lineHeight: 19 }}>
                  {viewedReviewInfo.comment ? `"${viewedReviewInfo.comment}"` : 'No written comment added.'}
                </Text>
                {viewedReviewInfo.operatorResponse && (
                  <View style={{ backgroundColor: '#DCFCE7', padding: 10, borderRadius: 10 }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#166534' }}>
                      Operator Reply: &ldquo;{viewedReviewInfo.operatorResponse}&rdquo;
                    </Text>
                  </View>
                )}
              </View>
            )}
            <TouchableOpacity
              style={[styles.qrBtn, { justifyContent: 'center', marginTop: 14 }]}
              onPress={() => setViewedReviewInfo(null)}
            >
              <Text style={styles.qrBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Customer Cancellation Reason + 24h Fee + Alternatives Modal */}
      <Modal
        visible={cancelTarget !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setCancelTarget(null)}
      >
        <View style={styles.overlay}>
          <View style={[styles.modalCard, { maxHeight: '88%' }]}>
            <Text style={styles.modalTitle}>
              Cancel Booking • {cancelTarget?.pnr}
            </Text>
            <ScrollView style={{ marginTop: 10 }}>
              {cancelLoading && !cancelPreview ? (
                <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 20 }} />
              ) : (
                cancelPreview && (
                  <View
                    style={[
                      styles.policyBanner,
                      {
                        backgroundColor: cancelPreview.isPenaltyFree24h
                          ? '#DCFCE7'
                          : COLORS.amberLight,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: '800',
                        color: cancelPreview.isPenaltyFree24h ? '#166534' : '#92400E',
                      }}
                    >
                      {cancelPreview.policySummary}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: COLORS.text, marginTop: 4 }}>
                      Paid: INR {cancelTarget?.totalPaid} • Cancellation Fee: INR{' '}
                      {cancelPreview.cancellationFee} • Estimated Refund: INR{' '}
                      {cancelPreview.refundAmount}
                    </Text>
                  </View>
                )
              )}

              <Text style={styles.fieldLabel}>Reason for cancellation (required for Admin &amp; Operator):</Text>
              <View style={styles.reasonChipWrap}>
                {CANCEL_REASONS.map((r) => {
                  const active = cancelCategory === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      onPress={() => setCancelCategory(r)}
                      style={[styles.reasonChip, active && styles.reasonChipActive]}
                    >
                      <Text
                        style={[
                          styles.reasonChipText,
                          active && { color: '#FFFFFF', fontWeight: '700' },
                        ]}
                      >
                        {r}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TextInput
                style={[styles.textArea, { height: 74, marginTop: 8 }]}
                multiline
                placeholder="Additional details (optional unless Other selected)..."
                placeholderTextColor="#64748B"
                value={cancelDetails}
                onChangeText={setCancelDetails}
              />

              {cancelPreview && cancelPreview.alternatives.length > 0 && (
                <View style={{ marginBottom: 12 }}>
                  <Text style={styles.fieldLabel}>
                    Suggested Alternative Trips ({cancelPreview.alternatives.length} across operators):
                  </Text>
                  {cancelPreview.alternatives.slice(0, 3).map((alt) => (
                    <TouchableOpacity
                      key={alt.id}
                      style={styles.altCard}
                      onPress={() => {
                        setCancelTarget(null);
                        openExploreWithRoute(
                          alt.origin,
                          alt.destination,
                          alt.departureTime.slice(0, 10),
                          alt
                        );
                      }}
                    >
                      {alt.busImages?.[0] && (
                        <Image
                          source={{ uri: alt.busImages[0] }}
                          style={{ width: 46, height: 34, borderRadius: 6, marginRight: 8 }}
                          resizeMode="cover"
                        />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '800', fontSize: 12.5, color: COLORS.text }}>
                          {alt.operator.name} ({alt.busClass})
                        </Text>
                        <Text style={{ fontSize: 11, color: COLORS.textMuted }}>
                          {formatShortDate(alt.departureTime)} • {formatTime(alt.departureTime)} •{' '}
                          {alt.availableSeats} seats left
                        </Text>
                      </View>
                      <Text style={{ fontWeight: '800', color: COLORS.primaryDark }}>
                        {alt.currency || 'INR'} {alt.price}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity
                style={[styles.cancelBtn, { flex: 1, alignItems: 'center', borderColor: COLORS.border }]}
                onPress={() => setCancelTarget(null)}
              >
                <Text style={{ color: COLORS.text, fontWeight: '700', fontSize: 12 }}>
                  Keep Ticket
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.qrBtn,
                  { flex: 1, justifyContent: 'center', backgroundColor: COLORS.danger },
                ]}
                onPress={confirmCancellation}
                disabled={cancelLoading}
              >
                <Text style={styles.qrBtnText}>
                  {cancelLoading ? 'Processing...' : 'Confirm Cancel'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Post-Cancellation Alternative Trips Suggestion Modal */}
      <Modal
        visible={postCancelAlternatives !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPostCancelAlternatives(null)}
      >
        <View style={styles.overlay}>
          <View style={[styles.modalCard, { maxHeight: '85%' }]}>
            <Text style={styles.modalTitle}>
              Cancelled {postCancelAlternatives?.pnr} • Refund INR{' '}
              {postCancelAlternatives?.refundAmount} (Pending Admin Approval)
            </Text>
            <Text style={{ fontSize: 12.5, color: COLORS.textMuted, marginTop: 4, marginBottom: 10 }}>
              Need another bus for {postCancelAlternatives?.origin} →{' '}
              {postCancelAlternatives?.destination}? Pick an available trip from another date/time or operator:
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              {postCancelAlternatives?.alternatives.length ? (
                postCancelAlternatives.alternatives.map((alt) => (
                  <TouchableOpacity
                    key={alt.id}
                    style={styles.altCard}
                    onPress={() => {
                      const target = postCancelAlternatives;
                      setPostCancelAlternatives(null);
                      openExploreWithRoute(
                        alt.origin || target.origin,
                        alt.destination || target.destination,
                        alt.departureTime.slice(0, 10),
                        alt
                      );
                    }}
                  >
                    {alt.busImages?.[0] && (
                      <Image
                        source={{ uri: alt.busImages[0] }}
                        style={{ width: 54, height: 40, borderRadius: 8, marginRight: 10 }}
                        resizeMode="cover"
                      />
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', fontSize: 13, color: COLORS.text }}>
                        {alt.operator.name} • {alt.busClass}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: COLORS.textMuted }}>
                        {formatShortDate(alt.departureTime)} at {formatTime(alt.departureTime)} •{' '}
                        {alt.availableSeats} seats left
                      </Text>
                    </View>
                    <Text style={{ fontWeight: '800', color: COLORS.primary }}>
                      {alt.currency || 'INR'} {alt.price} →
                    </Text>
                  </TouchableOpacity>
                ))
              ) : (
                <Text style={{ fontSize: 12.5, color: COLORS.textMuted }}>
                  Tap Browse Trips below to search alternative dates or operators.
                </Text>
              )}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.cancelBtn, { flex: 1, alignItems: 'center', borderColor: COLORS.border }]}
                onPress={() => setPostCancelAlternatives(null)}
              >
                <Text style={{ color: COLORS.text, fontWeight: '700', fontSize: 12 }}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.qrBtn, { flex: 1, justifyContent: 'center' }]}
                onPress={() => {
                  const p = postCancelAlternatives!;
                  setPostCancelAlternatives(null);
                  openExploreWithRoute(p.origin, p.destination);
                }}
              >
                <Text style={styles.qrBtnText}>Search Other Dates</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    backgroundColor: '#06101E',
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  title: { fontSize: 23, fontWeight: '900', color: '#FFFFFF', marginBottom: 12 },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, backgroundColor: 'rgba(255,255,255,0.08)', padding: 4, borderRadius: 14 },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: 'transparent',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#0D9488' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#CBD5E1' },
  tabTextActive: { color: '#FFFFFF', fontWeight: '800' },
  body: { padding: 16, gap: 12 },
  emptyCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 32,
    alignItems: 'center',
  },
  emptyText: { marginTop: 8, color: COLORS.textMuted, fontWeight: '600' },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    borderLeftWidth: 4,
    borderLeftColor: '#0D9488',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...SHADOW,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  pnr: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted },
  statusPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  statusText: { fontSize: 11, fontWeight: '700' },
  route: { fontSize: 17, fontWeight: '800', color: COLORS.text },
  meta: { fontSize: 13, color: COLORS.textMuted, marginTop: 3 },
  refundBanner: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.primaryDark,
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  total: { fontSize: 20, fontWeight: '800', color: COLORS.text },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', flexShrink: 1, justifyContent: 'flex-end' },
  qrBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  qrBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  cancelBtn: {
    borderWidth: 1,
    borderColor: COLORS.danger,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  cancelBtnText: { color: COLORS.danger, fontWeight: '700', fontSize: 12 },
  rateBtn: {
    backgroundColor: COLORS.amberLight,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  rateBtnText: { color: '#92400E', fontWeight: '700', fontSize: 12 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { backgroundColor: COLORS.card, borderRadius: 20, padding: 18 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: COLORS.text },
  starsRow: { flexDirection: 'row', gap: 10, marginVertical: 14 },
  textArea: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 12,
    height: 90,
    textAlignVertical: 'top',
    marginBottom: 14,
  },
  reviewPromptCard: {
    backgroundColor: COLORS.amberLight,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  reviewPromptEyebrow: { fontSize: 10, fontWeight: '800', color: '#92400E' },
  reviewPromptTitle: { fontSize: 13.5, fontWeight: '800', color: COLORS.navy, marginTop: 2 },
  reviewPromptSub: { fontSize: 11.5, color: '#78350F', marginTop: 2 },
  refundBannerBox: { marginTop: 8, gap: 6 },
  altQuickBtn: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.navy,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  altQuickBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  reviewRespBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
  },
  policyBanner: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 6,
  },
  reasonChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reasonChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  reasonChipActive: {
    backgroundColor: COLORS.navy,
    borderColor: COLORS.navy,
  },
  reasonChipText: { fontSize: 11.5, color: COLORS.text },
  altCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    marginBottom: 6,
  },
});
