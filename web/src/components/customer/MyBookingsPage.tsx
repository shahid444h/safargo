import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Download,
  MapPin,
  Printer,
  RefreshCw,
  Star,
  Ticket,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { webApi } from '../../api';
import { useCustomer } from './CustomerContext';

export const MyBookingsPage: React.FC = () => {
  const {
    customerToken,
    customerProfile,
    setAuthModalOpen,
    bookings,
    refreshCustomerData,
    urlParams,
    navigate,
    updateDraft,
    formatPrice,
    showToast,
  } = useCustomer();

  const [tab, setTab] = useState<'upcoming' | 'completed' | 'cancelled' | 'profile'>('upcoming');
  const [cancelTarget, setCancelTarget] = useState<any>(null);
  const [cancelPreview, setCancelPreview] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelCategory, setCancelCategory] = useState('Change of plans');
  const [cancelling, setCancelling] = useState(false);
  const [postCancelAlternatives, setPostCancelAlternatives] = useState<{
    pnr: string;
    origin: string;
    destination: string;
    refundAmount: number;
    refundStatus?: string;
    alternatives: any[];
  } | null>(null);

  const [reviewTarget, setReviewTarget] = useState<any>(null);
  const [viewedReviewTarget, setViewedReviewTarget] = useState<any>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewCats, setReviewCats] = useState({
    punctuality: 5,
    cleanliness: 5,
    comfort: 5,
    staff: 5,
  });
  const [reviewComment, setReviewComment] = useState('');
  const [dismissedReviewIds, setDismissedReviewIds] = useState<string[]>([]);
  const [locallyReviewedIds, setLocallyReviewedIds] = useState<string[]>([]);
  const autoPromptedReviewRef = useRef<Set<string>>(new Set());
  const handledDeepLinkRef = useRef<string | null>(null);

  const [newTravelerName, setNewTravelerName] = useState('');
  const [newTravelerAge, setNewTravelerAge] = useState('28');
  const [newTravelerGender, setNewTravelerGender] = useState<'M' | 'F' | 'Other'>('M');

  const nowMs = Date.now();
  const categorized = useMemo(() => {
    const upcoming: any[] = [];
    const completed: any[] = [];
    const cancelled: any[] = [];

    for (const b of bookings) {
      const st = (b.status || '').toLowerCase();
      const depIso = b.outbound?.departureTime || b.departureTime;
      const arrIso = b.outbound?.arrivalTime || b.arrivalTime;
      const isBoarded =
        st === 'onboarded' ||
        st === 'boarded' ||
        st === 'completed' ||
        Boolean(b.outbound?.checkedIn) ||
        Boolean(b.outbound?.seatQrTickets?.some((t: any) => t.checkedIn));
      const arrPast = Boolean(arrIso && new Date(arrIso).getTime() <= nowMs);
      const isPast = arrPast || Boolean(depIso && new Date(depIso).getTime() < nowMs - 2 * 3600000);
      if (st === 'cancelled' || st === 'rejected') {
        cancelled.push(b);
      } else if (isBoarded || isPast) {
        completed.push(b);
      } else {
        upcoming.push(b);
      }
    }
    return { upcoming, completed, cancelled };
  }, [bookings, nowMs]);

  const unreviewedCompleted = useMemo(
    () =>
      categorized.completed.find(
        (b) =>
          !b.hasReview &&
          !locallyReviewedIds.includes(b.id) &&
          !dismissedReviewIds.includes(b.id)
      ),
    [categorized.completed, locallyReviewedIds, dismissedReviewIds]
  );

  const reviewBookingIdParam = urlParams?.get('reviewBookingId') || '';

  // Deep-link handling for reviewBookingId (notification click across any state)
  useEffect(() => {
    const deepId = reviewBookingIdParam;
    if (!customerToken || !deepId || bookings.length === 0) return;
    if (handledDeepLinkRef.current === deepId) return;
    const match = bookings.find(
      (b) => b.id === deepId || b.pnr === deepId || b.outbound?.scheduleId === deepId
    );
    if (!match) return;
    handledDeepLinkRef.current = deepId;
    setTab('completed');
    if (match.hasReview || match.review || locallyReviewedIds.includes(match.id)) {
      setViewedReviewTarget(match);
    } else {
      setReviewTarget(match);
    }
  }, [customerToken, reviewBookingIdParam, bookings, locallyReviewedIds]);

  useEffect(() => {
    if (
      customerToken &&
      unreviewedCompleted &&
      !reviewTarget &&
      !viewedReviewTarget &&
      !cancelTarget &&
      !reviewBookingIdParam &&
      !autoPromptedReviewRef.current.has(unreviewedCompleted.id)
    ) {
      autoPromptedReviewRef.current.add(unreviewedCompleted.id);
      setReviewTarget(unreviewedCompleted);
    }
  }, [customerToken, unreviewedCompleted, reviewTarget, viewedReviewTarget, cancelTarget, reviewBookingIdParam]);

  if (!customerToken) {
    return (
      <div style={{ maxWidth: 680, margin: '48px auto', padding: '0 20px' }}>
        <div className="card" style={{ padding: 36, textAlign: 'center' }}>
          <Ticket size={40} color="#0f766e" style={{ marginBottom: 10 }} />
          <h2 style={{ margin: '0 0 8px' }}>Sign In to Manage Your Journeys</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 18 }}>
            Access upcoming trips, download per-seat QR passes, cancel with transparent refund previews, and manage saved travelers.
          </p>
          <button className="btn-primary" onClick={() => setAuthModalOpen(true)}>
            Sign In / Create Account
          </button>
        </div>
      </div>
    );
  }

  const openAlternativeTrip = (alt: any, fallbackOrigin?: string, fallbackDestination?: string) => {
    const depDate = String(alt.departureTime || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    setCancelTarget(null);
    setPostCancelAlternatives(null);
    updateDraft({
      tripType: 'one-way',
      selectingLeg: 'outbound',
      searchFrom: alt.origin || fallbackOrigin || '',
      searchTo: alt.destination || fallbackDestination || '',
      searchDate: depDate,
      schedule: alt,
      seatLayout: [],
      interiorMeta: null,
      selectedSeats: [],
      hold: null,
      boardingPoint: '',
      droppingPoint: '',
      paymentOrder: null,
      confirmedBooking: null,
    });
    navigate('seats', { scheduleId: alt.id });
  };

  const openCancelDialog = async (b: any) => {
    setCancelTarget(b);
    setCancelPreview(null);
    try {
      const prev = await webApi.getCustomerCancellationPreview(b.id);
      setCancelPreview(prev);
    } catch (e: any) {
      showToast(e?.message || 'Could not compute refund policy preview');
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 4) {
      showToast('Please briefly share a cancellation reason for the operator.');
      return;
    }
    setCancelling(true);
    try {
      const res = await webApi.cancelCustomerBooking(cancelTarget.id, {
        reason: cancelReason.trim(),
        category: cancelCategory,
      });
      const cancelledTarget = cancelTarget;
      await refreshCustomerData();
      setCancelTarget(null);
      setCancelReason('');
      setPostCancelAlternatives({
        pnr: cancelledTarget.pnr,
        origin: cancelledTarget.outbound?.origin || cancelledTarget.origin || '',
        destination: cancelledTarget.outbound?.destination || cancelledTarget.destination || '',
        refundAmount: res.booking.refundAmount ?? 0,
        refundStatus: res.booking.refundStatus,
        alternatives: Array.isArray(res.alternatives) ? res.alternatives : [],
      });
      showToast(
        res.booking.refundStatus === 'refunded'
          ? `Booking cancelled. Refund ₹${res.booking.refundAmount} processed.`
          : `Booking cancelled. Refund request ₹${res.booking.refundAmount} is pending Admin approval.`
      );
    } catch (e: any) {
      showToast(e?.message || 'Cancellation failed');
    } finally {
      setCancelling(false);
    }
  };

  const submitReview = async () => {
    if (!reviewTarget) return;
    try {
      await webApi.addCustomerReview({
        operatorId: reviewTarget.outbound?.operatorId || reviewTarget.operatorId,
        bookingId: reviewTarget.id,
        scheduleId: reviewTarget.outbound?.scheduleId || reviewTarget.scheduleId,
        passengerName: customerProfile?.name || reviewTarget.passengerName,
        rating: reviewRating,
        comment: reviewComment.trim(),
        categories: reviewCats,
      });
      const reviewedBookingId = reviewTarget.id;
      setLocallyReviewedIds((prev) => [...prev, reviewedBookingId]);
      setReviewTarget(null);
      setReviewComment('');
      await refreshCustomerData();
      showToast('Thank you! Your operator review is now published.');
    } catch (e: any) {
      showToast(e?.message || 'Could not submit review');
    }
  };

  const addSavedTraveler = async () => {
    if (!newTravelerName.trim()) return;
    const prev = customerProfile?.savedPassengers || [];
    try {
      await webApi.updateCustomerProfile({
        savedPassengers: [
          ...prev,
          {
            id: `sp-${Date.now()}`,
            name: newTravelerName.trim(),
            age: Number(newTravelerAge) || 28,
            gender: newTravelerGender,
          },
        ],
      });
      setNewTravelerName('');
      await refreshCustomerData();
      showToast('Traveler saved to your profile.');
    } catch (e: any) {
      showToast(e?.message || 'Could not update profile');
    }
  };

  const removeSavedTraveler = async (name: string) => {
    const prev = (customerProfile?.savedPassengers || []).filter((x: any) => x.name !== name);
    await webApi.updateCustomerProfile({ savedPassengers: prev });
    await refreshCustomerData();
  };

  const activeList =
    tab === 'upcoming'
      ? categorized.upcoming
      : tab === 'completed'
      ? categorized.completed
      : categorized.cancelled;

  return (
    <div style={{ maxWidth: 1120, margin: '24px auto', padding: '0 20px 60px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 24 }}>My Bookings & Travel Profile</h2>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            {customerProfile?.name} • Loyalty Points: <strong>{customerProfile?.pointsBalance || 0} pts</strong>
          </p>
        </div>
        <button className="btn-outline" onClick={refreshCustomerData}>
          <RefreshCw size={15} /> Sync Latest Status
        </button>
      </div>

      {/* Post-Ride Automatic Review Prompt Banner */}
      {unreviewedCompleted && (
        <div
          className="card"
          style={{
            marginBottom: 18,
            padding: '14px 18px',
            background: '#FFFBEB',
            border: '1px solid #FDE68A',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <strong style={{ fontSize: 14, color: '#92400E' }}>
              ★ How was your completed trip ({unreviewedCompleted.outbound?.origin} → {unreviewedCompleted.outbound?.destination})?
            </strong>
            <div style={{ fontSize: 12.5, color: '#B45309', marginTop: 2 }}>
              Share your star rating and comments for {unreviewedCompleted.outbound?.operatorName || unreviewedCompleted.operatorName}. 1★/2★ ratings trigger an immediate operator response SLA.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setReviewTarget(unreviewedCompleted)}
            >
              <Star size={14} /> Rate Ride Now
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => setDismissedReviewIds((p) => [...p, unreviewedCompleted.id])}
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 18 }}>
        {[
          { id: 'upcoming', label: `Upcoming (${categorized.upcoming.length})` },
          { id: 'completed', label: `Completed (${categorized.completed.length})` },
          { id: 'cancelled', label: `Cancelled (${categorized.cancelled.length})` },
          { id: 'profile', label: 'Saved Travelers & Favorites' },
        ].map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? 'btn-primary' : 'btn-outline'}
            onClick={() => setTab(t.id as any)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'profile' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <div className="card" style={{ padding: 20 }}>
            <h3 style={{ marginTop: 0 }}>Saved Passenger Profiles</h3>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <input
                value={newTravelerName}
                onChange={(e) => setNewTravelerName(e.target.value)}
                placeholder="Full name"
                style={{ flex: 2, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
              />
              <input
                type="number"
                value={newTravelerAge}
                onChange={(e) => setNewTravelerAge(e.target.value)}
                style={{ width: 64, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
              />
              <select
                value={newTravelerGender}
                onChange={(e) => setNewTravelerGender(e.target.value as any)}
                style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
              >
                <option value="M">M</option>
                <option value="F">F</option>
                <option value="Other">Other</option>
              </select>
              <button className="btn-primary" onClick={addSavedTraveler}>
                <UserPlus size={15} />
              </button>
            </div>

            {(customerProfile?.savedPassengers || []).length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No saved travelers yet.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {(customerProfile.savedPassengers || []).map((sp: any) => (
                  <div
                    key={sp.name}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--surface-soft)',
                    }}
                  >
                    <span>
                      <strong>{sp.name}</strong> ({sp.age} / {sp.gender})
                    </span>
                    <button
                      className="btn-outline"
                      style={{ padding: '4px 8px' }}
                      onClick={() => removeSavedTraveler(sp.name)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 20 }}>
            <h3 style={{ marginTop: 0 }}>Favorite Corridors</h3>
            {(customerProfile?.favoriteRoutes || []).length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Save routes from Search Results to access them in one click.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {(customerProfile.favoriteRoutes || []).map((r: any) => (
                  <button
                    key={`${r.origin}-${r.destination}`}
                    className="btn-outline"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() =>
                      navigate('results', {
                        from: r.origin,
                        to: r.destination,
                        date: new Date().toISOString().slice(0, 10),
                      })
                    }
                  >
                    <span>
                      {r.origin} → {r.destination}
                    </span>
                    <span>Search Buses</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : activeList.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
          No bookings in this category.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {activeList.map((b) => (
            <div key={b.id} className="card" style={{ padding: 18 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span className="pill" style={{ background: '#0f172a', color: '#fff' }}>
                      PNR: {b.pnr}
                    </span>
                    {(() => {
                      const st = (b.status || '').toLowerCase();
                      const isOnboarded =
                        st === 'onboarded' ||
                        st === 'boarded' ||
                        Boolean(b.outbound?.checkedIn) ||
                        Boolean(b.outbound?.seatQrTickets?.some((t: any) => t.checkedIn));
                      const displayStatus = isOnboarded ? 'ONBOARDED' : (b.status || '').toUpperCase();
                      return (
                        <span
                          className="pill"
                          style={{
                            background:
                              st === 'cancelled' || st === 'rejected'
                                ? '#fee2e2'
                                : isOnboarded || ['confirmed', 'completed'].includes(st)
                                ? '#ecfdf5'
                                : '#fef3c7',
                            color:
                              st === 'cancelled' || st === 'rejected'
                                ? '#991b1b'
                                : isOnboarded || ['confirmed', 'completed'].includes(st)
                                ? '#065f46'
                                : '#92400e',
                          }}
                        >
                          {displayStatus}
                        </span>
                      );
                    })()}
                  </div>
                    <h3 style={{ margin: '4px 0', fontSize: 17 }}>
                    {b.outbound?.operatorName || b.operatorName} • {b.outbound?.origin || b.origin} → {b.outbound?.destination || b.destination}
                  </h3>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    <span>
                      <MapPin size={13} /> Board: {b.outbound?.boardingPoint || b.boardingPoint} | Drop: {b.outbound?.droppingPoint || b.droppingPoint}
                    </span>
                    <span>Seats: {(b.outbound?.seats || b.outboundSeats || []).join(', ')}</span>
                    {b.returnLeg && (
                      <span>
                        • Return: {b.returnLeg.origin} → {b.returnLeg.destination} ({b.returnLeg.seats.join(', ')})
                      </span>
                    )}
                    {b.refundStatus && b.refundStatus !== 'none' && (
                      <span
                        style={{
                          color:
                            b.refundStatus === 'refunded'
                              ? '#0f766e'
                              : b.refundStatus === 'rejected'
                                ? '#b91c1c'
                                : '#b45309',
                          fontWeight: 700,
                        }}
                      >
                        Refund: {formatPrice(b.refundAmount || 0, b.currency || 'INR')} (
                        {b.refundStatus === 'pending_admin' || b.refundStatus === 'processing'
                          ? 'Pending Admin Approval'
                          : b.refundStatus === 'refunded'
                            ? 'Approved & Refunded'
                            : 'Declined'}
                        )
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 20, fontWeight: 900, color: 'var(--primary)' }}>
                    {formatPrice(b.totalPaid, b.currency || 'INR')}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {(() => {
                      const outPasses = (
                        b.outbound?.seatQrTickets?.length
                          ? b.outbound.seatQrTickets
                          : (b.outbound?.seats || b.outboundSeats || []).map((s: string) => ({
                              seat: s,
                              ticketId: undefined,
                            }))
                      ).map((t: any) => ({ ...t, leg: 'outbound' as const }));
                      const retPasses = (
                        b.returnLeg?.seatQrTickets?.length
                          ? b.returnLeg.seatQrTickets
                          : (b.returnLeg?.seats || []).map((s: string) => ({
                              seat: s,
                              ticketId: undefined,
                            }))
                      ).map((t: any) => ({ ...t, leg: 'return' as const }));
                      const allPasses = [...outPasses, ...retPasses];

                      const dlOne = async (pass: any) => {
                        const blob = await webApi.downloadBookingTicketPdf(b.id, {
                          ticketId: pass.ticketId,
                          seat: pass.seat,
                          leg: pass.leg,
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `SafarGo-Ticket-${b.pnr}-Seat-${pass.seat}.pdf`;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        URL.revokeObjectURL(url);
                      };

                      if (allPasses.length <= 1) {
                        const single = allPasses[0] || { seat: b.outboundSeats?.[0] || '1', leg: 'outbound' as const };
                        return (
                          <button
                            className="btn-primary"
                            style={{ padding: '7px 12px', fontSize: 12.5 }}
                            onClick={async () => {
                              try {
                                await dlOne(single);
                                showToast(`Downloaded PDF for Seat ${single.seat}.`);
                              } catch (err) {
                                showToast((err as Error).message);
                              }
                            }}
                          >
                            <Download size={14} /> PDF (Seat {single.seat})
                          </button>
                        );
                      }

                      return (
                        <>
                          {allPasses.map((p: any, i: number) => (
                            <button
                              key={`${p.leg}-${p.seat}-${i}`}
                              className="btn-primary"
                              style={{ padding: '7px 10px', fontSize: 12 }}
                              onClick={async () => {
                                try {
                                  await dlOne(p);
                                  showToast(`Downloaded PDF for Seat ${p.seat}.`);
                                } catch (err) {
                                  showToast((err as Error).message);
                                }
                              }}
                            >
                              <Download size={13} /> PDF {p.seat}
                            </button>
                          ))}
                          <button
                            className="btn-outline"
                            style={{ padding: '7px 10px', fontSize: 12 }}
                            onClick={async () => {
                              try {
                                for (const p of allPasses) {
                                  await dlOne(p);
                                  await new Promise((r) => setTimeout(r, 220));
                                }
                                showToast(`Downloaded ${allPasses.length} separate seat PDFs.`);
                              } catch (err) {
                                showToast((err as Error).message);
                              }
                            }}
                          >
                            <Download size={13} /> All ({allPasses.length} PDFs)
                          </button>
                        </>
                      );
                    })()}
                    <button
                      className="btn-outline"
                      onClick={() => {
                        updateDraft({ confirmedBooking: b });
                        navigate('confirmation');
                      }}
                    >
                      <Printer size={14} /> Ticket & QRs
                    </button>
                    {tab === 'upcoming' && (b.outbound?.scheduleId || b.scheduleId) && (
                      <button
                        className={b.isLiveTrip || b.tripLifecycleState === 'in_progress' ? 'btn-primary' : 'btn-outline'}
                        onClick={() =>
                          navigate('live-track', {
                            scheduleId: b.outbound?.scheduleId || b.scheduleId,
                          })
                        }
                      >
                        <MapPin size={14} />{' '}
                        {b.isLiveTrip || b.tripLifecycleState === 'in_progress'
                          ? 'Track Live Bus'
                          : 'Track Bus'}
                      </button>
                    )}
                    {(() => {
                      const st = (b.status || '').toLowerCase();
                      const isBoarded =
                        st === 'onboarded' ||
                        st === 'boarded' ||
                        st === 'completed' ||
                        Boolean(b.isLiveTrip) ||
                        (b.tripLifecycleState || '').toLowerCase() === 'in_progress' ||
                        Boolean(b.outbound?.checkedIn) ||
                        Boolean(b.outbound?.seatQrTickets?.some((t: any) => t.checkedIn));
                      const depIso = b.outbound?.departureTime || b.departureTime;
                      const isDeparted = Boolean(depIso && new Date(depIso).getTime() <= Date.now());
                      const canCancelOrReschedule =
                        tab === 'upcoming' &&
                        st !== 'cancelled' &&
                        st !== 'rejected' &&
                        !isBoarded &&
                        !isDeparted;
                      return (
                        canCancelOrReschedule && (
                          <>
                            <button
                              className="btn-outline"
                              onClick={() =>
                                navigate('results', {
                                  from: `${b.outbound?.origin || b.origin} - All Stops`,
                                  to: `${b.outbound?.destination || b.destination} - All Stops`,
                                  date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
                                })
                              }
                            >
                              <Calendar size={14} /> Reschedule
                            </button>
                            <button
                              className="btn-outline"
                              style={{ color: '#b91c1c', borderColor: '#fecaca' }}
                              onClick={() => openCancelDialog(b)}
                            >
                              Cancel Ticket
                            </button>
                          </>
                        )
                      );
                    })()}
                    {tab === 'completed' &&
                      (b.hasReview || locallyReviewedIds.includes(b.id) ? (
                        <span
                          className="pill green"
                          style={{ padding: '6px 12px', fontSize: 12, fontWeight: 700 }}
                        >
                          ★ Reviewed
                        </span>
                      ) : (
                        <button className="btn-primary" onClick={() => setReviewTarget(b)}>
                          <Star size={14} /> Rate Operator
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Policy-Aware Cancellation Modal */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !cancelling) setCancelTarget(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.6)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 1200,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 480, width: '100%', padding: 24 }}>
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={20} color="#dc2626" /> Cancel Ticket • {cancelTarget.pnr}
            </h3>
            {cancelPreview ? (
              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: 13,
                  display: 'grid',
                  gap: 6,
                  marginBottom: 14,
                }}
              >
                <div>
                  <strong>Hours Before Departure:</strong>{' '}
                  {cancelPreview.hoursToDeparture ?? cancelPreview.hoursRemaining ?? 0} hrs
                </div>
                <div>
                  <strong>Cancellation Policy Fee:</strong>{' '}
                  {cancelPreview.feePercent ?? cancelPreview.extraFeePercent ?? 0}% (
                  {formatPrice(cancelPreview.cancellationFee || 0)})
                </div>
                <div style={{ color: '#059669', fontWeight: 800, fontSize: 15 }}>
                  Eligible Refund: {formatPrice(cancelPreview.refundAmount ?? cancelPreview.estimatedRefund ?? 0)}
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: '#b45309', marginLeft: 6 }}>
                    (Pending Admin Approval)
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {cancelPreview.policySummary ?? cancelPreview.policyText}
                </div>
              </div>
            ) : (
              <p style={{ fontSize: 13 }}>Calculating operator cancellation policy...</p>
            )}

            <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Cancellation Reason Category
            </label>
            <select
              value={cancelCategory}
              onChange={(e) => setCancelCategory(e.target.value)}
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 10 }}
            >
              <option value="Change of plans">Change of plans</option>
              <option value="Medical emergency">Medical emergency</option>
              <option value="Booked another bus / timing">Booked another bus / timing</option>
              <option value="Other">Other</option>
            </select>

            <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Reason Details (Visible to Operator & Admin) *
            </label>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Explain briefly why you are cancelling..."
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 14 }}
            />

            {cancelPreview?.alternatives?.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6, color: '#0F766E' }}>
                  Suggested Alternative Buses ({cancelPreview.alternatives.length}) — Click to Switch & Book
                </div>
                <div style={{ display: 'grid', gap: 8, maxHeight: 160, overflowY: 'auto' }}>
                  {cancelPreview.alternatives.slice(0, 3).map((alt: any) => (
                    <button
                      key={alt.id}
                      type="button"
                      onClick={() =>
                        openAlternativeTrip(
                          alt,
                          cancelTarget.outbound?.origin,
                          cancelTarget.outbound?.destination
                        )
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--surface-soft)',
                        cursor: 'pointer',
                      }}
                    >
                      {alt.busImages?.[0] && (
                        <img
                          src={alt.busImages[0]}
                          alt={alt.busName}
                          style={{ width: 48, height: 34, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                        />
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: 12.5, color: 'var(--text-main)' }}>
                          {alt.operator?.name || alt.busName} • {alt.busClass}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {new Date(alt.departureTime).toLocaleString([], {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}{' '}
                          • {alt.availableSeats} seats left
                        </div>
                      </div>
                      <span style={{ fontWeight: 800, fontSize: 12.5, color: '#0F766E', whiteSpace: 'nowrap' }}>
                        {formatPrice(alt.price, alt.currency)} →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button className="btn-outline" onClick={() => setCancelTarget(null)}>
                Keep Ticket
              </button>
              <button
                className="btn-primary"
                style={{ background: '#dc2626' }}
                disabled={cancelling}
                onClick={confirmCancel}
              >
                {cancelling ? 'Processing Refund...' : 'Confirm Cancellation & Refund'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-Cancellation Alternative Trips Suggestion Modal */}
      {postCancelAlternatives && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPostCancelAlternatives(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.6)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 1250,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 540, width: '100%', padding: 24, maxHeight: '85vh', overflowY: 'auto' }}>
            <h3 style={{ marginTop: 0, marginBottom: 6 }}>
              Booking Cancelled • {postCancelAlternatives.pnr}
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--text-muted)' }}>
              Eligible refund of{' '}
              <strong style={{ color: '#059669' }}>
                {formatPrice(postCancelAlternatives.refundAmount)}
              </strong>{' '}
              ({postCancelAlternatives.refundStatus === 'refunded' ? 'Processed' : 'Pending Admin Approval'}).
              Need another bus for <strong>{postCancelAlternatives.origin} → {postCancelAlternatives.destination}</strong>? Click any trip below to open and book it immediately:
            </p>

            {postCancelAlternatives.alternatives.length > 0 ? (
              <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
                {postCancelAlternatives.alternatives.map((alt: any) => (
                  <button
                    key={alt.id}
                    type="button"
                    onClick={() =>
                      openAlternativeTrip(
                        alt,
                        postCancelAlternatives.origin,
                        postCancelAlternatives.destination
                      )
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 12,
                      border: '1px solid var(--border)',
                      background: 'var(--surface-soft)',
                      cursor: 'pointer',
                    }}
                  >
                    {alt.busImages?.[0] && (
                      <img
                        src={alt.busImages[0]}
                        alt={alt.busName}
                        style={{ width: 72, height: 52, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }}
                      />
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--text-main)' }}>
                        {alt.operator?.name || alt.busName} • {alt.busClass}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        {alt.origin} → {alt.destination}
                      </div>
                      <div style={{ fontSize: 12, color: '#0F766E', fontWeight: 700, marginTop: 2 }}>
                        {new Date(alt.departureTime).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}{' '}
                        • {alt.availableSeats} seats available
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontWeight: 900, fontSize: 15, color: '#0F766E' }}>
                        {formatPrice(alt.price, alt.currency)}
                      </div>
                      <span
                        className="btn-primary"
                        style={{ display: 'inline-block', marginTop: 4, padding: '4px 10px', fontSize: 11.5 }}
                      >
                        Book Trip →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--surface-soft)',
                  fontSize: 13,
                  color: 'var(--text-muted)',
                  marginBottom: 16,
                }}
              >
                No immediate departures on this same day. Search other dates or timings below.
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setPostCancelAlternatives(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  const target = postCancelAlternatives;
                  setPostCancelAlternatives(null);
                  navigate('results', {
                    from: target.origin,
                    to: target.destination,
                    date: new Date().toISOString().slice(0, 10),
                  });
                }}
              >
                Browse All Buses
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rating Modal */}
      {reviewTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.6)',
            backdropFilter: 'blur(4px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 80,
            padding: 16,
          }}
          onClick={() => {
            setDismissedReviewIds((p) => [...p, reviewTarget.id]);
            setReviewTarget(null);
            if (reviewBookingIdParam) navigate('my-bookings');
          }}
        >
          <div className="card" style={{ maxWidth: 460, width: '100%', padding: 24 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0, marginBottom: 6 }}>Rate &amp; Review Your Journey</h3>
            <div style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 12px', marginBottom: 14, fontSize: 12.5 }}>
              <div style={{ fontWeight: 800, color: 'var(--text)' }}>
                {reviewTarget.outbound?.operatorName || reviewTarget.operatorName || 'SafarGo Partner'}
                {reviewTarget.outbound?.busNumber ? ` • ${reviewTarget.outbound.busNumber}` : ''}
              </div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                {reviewTarget.outbound?.origin || reviewTarget.origin} → {reviewTarget.outbound?.destination || reviewTarget.destination}
              </div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                PNR: <strong>{reviewTarget.pnr}</strong> •{' '}
                {(reviewTarget.outbound?.departureTime || reviewTarget.departureTime)
                  ? new Date(reviewTarget.outbound?.departureTime || reviewTarget.departureTime).toLocaleDateString()
                  : 'Completed Ride'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={reviewRating >= n ? 'btn-primary' : 'btn-outline'}
                  onClick={() => setReviewRating(n)}
                >
                  {n} ★
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12, fontSize: 12 }}>
              {(['punctuality', 'cleanliness', 'comfort', 'staff'] as const).map((cat) => (
                <div key={cat} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ textTransform: 'capitalize', fontWeight: 600 }}>{cat}:</span>
                  <select
                    value={reviewCats[cat]}
                    onChange={(e) => setReviewCats((p) => ({ ...p, [cat]: Number(e.target.value) }))}
                    style={{ padding: '4px 6px', borderRadius: 6 }}
                  >
                    {[5, 4, 3, 2, 1].map((v) => (
                      <option key={v} value={v}>{v}★</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <textarea
              rows={3}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="How were the seats, punctuality, AC and crew?"
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 14 }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                className="btn-outline"
                onClick={() => {
                  setDismissedReviewIds((p) => [...p, reviewTarget.id]);
                  setReviewTarget(null);
                  if (reviewBookingIdParam) navigate('my-bookings');
                }}
              >
                Cancel
              </button>
              <button className="btn-primary" onClick={submitReview}>
                Submit Review
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Already Reviewed Read-Only Modal */}
      {viewedReviewTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.6)',
            backdropFilter: 'blur(4px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 80,
            padding: 16,
          }}
          onClick={() => {
            setViewedReviewTarget(null);
            if (reviewBookingIdParam) navigate('my-bookings');
          }}
        >
          <div className="card" style={{ maxWidth: 440, width: '100%', padding: 24 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Your Submitted Review</h3>
              <span className="pill green">Submitted</span>
            </div>
            <div style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 12px', marginBottom: 12, fontSize: 12.5 }}>
              <div style={{ fontWeight: 800 }}>
                {viewedReviewTarget.outbound?.operatorName || viewedReviewTarget.operatorName || 'SafarGo Partner'}
                {viewedReviewTarget.outbound?.busNumber ? ` • ${viewedReviewTarget.outbound.busNumber}` : ''}
              </div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                {viewedReviewTarget.outbound?.origin || viewedReviewTarget.origin} → {viewedReviewTarget.outbound?.destination || viewedReviewTarget.destination}
              </div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                PNR: <strong>{viewedReviewTarget.pnr}</strong>
              </div>
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#d97706', marginBottom: 8 }}>
              {'★'.repeat(Math.max(1, Math.min(5, Number(viewedReviewTarget.review?.rating ?? viewedReviewTarget.reviewRating ?? 5))))}
              {'☆'.repeat(5 - Math.max(1, Math.min(5, Number(viewedReviewTarget.review?.rating ?? viewedReviewTarget.reviewRating ?? 5))))}
              <span style={{ fontSize: 13, color: 'var(--text-muted)', marginLeft: 8 }}>
                {viewedReviewTarget.review?.rating ?? viewedReviewTarget.reviewRating ?? 5}/5 Overall
              </span>
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--text)', background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
              {viewedReviewTarget.review?.comment || viewedReviewTarget.reviewComment || 'You have already rated this completed journey. Thank you for helping SafarGo keep service standards high!'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <button
                className="btn-primary"
                onClick={() => {
                  setViewedReviewTarget(null);
                  if (reviewBookingIdParam) navigate('my-bookings');
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
