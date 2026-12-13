import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Gift,
  Lock,
  ShieldCheck,
  Tag,
  XCircle,
} from 'lucide-react';
import { webApi } from '../../api';
import { useCustomer } from './CustomerContext';

export const CheckoutPaymentPage: React.FC = () => {
  const {
    route,
    draft,
    updateDraft,
    navigate,
    sessionId,
    customerProfile,
    promos,
    formatPrice,
    refreshCustomerData,
    showToast,
  } = useCustomer();

  const schedule = draft.schedule;
  const [couponInput, setCouponInput] = useState(draft.coupon?.code || '');
  const [couponError, setCouponError] = useState('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [lastVerifyResult, setLastVerifyResult] = useState<any>(null);

  const seatBreakdown = useMemo(() => {
    if (!schedule) return [];
    const outList = draft.selectedSeats.map((label) => {
      const seat = draft.seatLayout.find((s) => s.seatNumber === label);
      return {
        label: `Outbound • ${label}`,
        price: Number(seat?.price ?? schedule.price ?? 0),
      };
    });
    const retList =
      draft.returnSchedule && draft.returnSelectedSeats.length > 0
        ? draft.returnSelectedSeats.map((label) => {
            const seat = draft.returnSeatLayout.find((s) => s.seatNumber === label);
            return {
              label: `Return • ${label}`,
              price: Number(seat?.price ?? draft.returnSchedule.price ?? 0),
            };
          })
        : [];
    return [...outList, ...retList];
  }, [
    schedule,
    draft.selectedSeats,
    draft.seatLayout,
    draft.returnSchedule,
    draft.returnSelectedSeats,
    draft.returnSeatLayout,
  ]);

  const seatSubtotal = seatBreakdown.reduce((s, x) => s + x.price, 0);

  const selectedAddOns = useMemo(() => {
    if (!schedule) return [];
    const catalog: any[] = schedule.supportedAddOns || [];
    const seatCount = Math.max(1, draft.selectedSeats.length);
    return draft.selectedAddOnIds
      .filter((id) => id !== 'addon-insurance')
      .map((id) => catalog.find((a) => a.id === id))
      .filter((a) => Boolean(a) && a.id !== 'addon-insurance' && a.category !== 'insurance')
      .map((a) => ({
        ...a,
        totalPrice: Number(a.price || 0) * (a.perSeat ? seatCount : 1),
      }));
  }, [schedule, draft.selectedAddOnIds, draft.selectedSeats.length]);

  const addOnsTotal = selectedAddOns.reduce((s, a) => s + a.totalPrice, 0);
  const couponDiscount =
    draft.coupon?.code && Number(draft.coupon.discountAmount) > 0
      ? Number(draft.coupon.discountAmount)
      : 0;
  const loyaltyDiscount =
    draft.redeemPoints && customerProfile?.pointsBalance
      ? Math.min(Math.floor(customerProfile.pointsBalance * 0.5), 150)
      : 0;
  const taxableSubtotal = Math.max(
    0,
    seatSubtotal + addOnsTotal - couponDiscount - loyaltyDiscount
  );
  const taxAmount = Math.round(taxableSubtotal * 0.05);
  const convenienceFee = Math.max(
    15,
    10 * Math.max(1, draft.selectedSeats.length + draft.returnSelectedSeats.length)
  );
  const finalPayable = Math.max(1, taxableSubtotal + taxAmount + convenienceFee);

  if (!schedule) return null;
  const currencyCode = schedule.currency || 'INR';

  const handleApplyCoupon = async (overrideCode?: string) => {
    const code = (overrideCode ?? couponInput).trim().toUpperCase();
    if (!code) {
      updateDraft({ coupon: null });
      setCouponError('');
      return;
    }
    setApplyingCoupon(true);
    setCouponError('');
    try {
      const res = await webApi.validateCoupon(code, seatSubtotal);
      if (!res.valid || !res.discountAmount || res.discountAmount <= 0) {
        updateDraft({ coupon: null });
        setCouponError('Invalid or Expired Coupon Code');
        return;
      }
      updateDraft({
        coupon: { code: res.code, discountAmount: res.discountAmount, title: res.title },
      });
      setCouponInput(res.code);
      setCouponError('');
      showToast(`Coupon ${res.code} applied! Saved ${formatPrice(res.discountAmount, currencyCode)}.`);
    } catch (e: any) {
      updateDraft({ coupon: null });
      const raw = String(e?.message || '');
      setCouponError(
        /minimum ticket spend|redeem/i.test(raw) ? raw : 'Invalid or Expired Coupon Code'
      );
    } finally {
      setApplyingCoupon(false);
    }
  };

  const effectiveName = (draft.contactName || draft.seatPassengers[0]?.name || '').trim();
  const effectiveEmail = (draft.contactEmail || '').trim();
  const effectivePhone = (draft.contactPhone || '').trim();
  const missingDetailsReason = (() => {
    if (effectiveName.length < 2) return 'Customer full name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
      return 'A valid customer email address is required.';
    }
    if (effectivePhone.replace(/\D/g, '').length < 8) {
      return 'A valid mobile number (at least 8 digits) is required.';
    }
    if (!draft.boardingPoint || !draft.droppingPoint) {
      return 'Boarding and dropping points must be selected.';
    }
    if (!draft.seatPassengers.length) {
      return 'Passenger manifest is required.';
    }
    for (const p of draft.seatPassengers) {
      if (!p.name || p.name.trim().length < 2) {
        return `Full name for Seat ${p.seat} is required.`;
      }
      const ageNum = Number(p.age);
      if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) {
        return `Valid age (1–120) for Seat ${p.seat} is required.`;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((p.email || '').trim())) {
        return `Valid email address for Seat ${p.seat} is required.`;
      }
      if ((p.phone || '').replace(/\D/g, '').length < 8) {
        return `Valid mobile number (min 8 digits) for Seat ${p.seat} is required.`;
      }
    }
    return '';
  })();

  const handleCreateOrder = async () => {
    if (missingDetailsReason) {
      setPaymentError(missingDetailsReason);
      return;
    }
    setCreatingOrder(true);
    setPaymentError('');
    setPaymentMessage('');
    try {
      const validPromoCode =
        draft.coupon?.code && Number(draft.coupon.discountAmount) > 0
          ? draft.coupon.code
          : undefined;
      const idempotencyKey = `web-${sessionId}-${schedule.id}-${draft.selectedSeats.join('-')}-${
        validPromoCode || 'none'
      }-${draft.redeemPoints ? 'pts' : 'nopts'}`;
      const res = await webApi.createPaymentOrder({
        holdId: draft.hold?.id,
        sessionId,
        scheduleId: schedule.id,
        outboundSeats: draft.selectedSeats,
        returnScheduleId: draft.returnSchedule?.id,
        returnSeats: draft.returnSelectedSeats.length ? draft.returnSelectedSeats : undefined,
        boardingPoint: draft.boardingPoint,
        droppingPoint: draft.droppingPoint,
        returnBoardingPoint: draft.returnBoardingPoint || draft.returnSchedule?.originTerminal,
        returnDroppingPoint: draft.returnDroppingPoint || draft.returnSchedule?.destinationTerminal,
        seatPassengers: draft.seatPassengers.map((p) => ({
          seat: p.seat,
          name: p.name,
          age: String(p.age),
          gender: p.gender,
          email: p.email?.trim(),
          phone: p.phone?.trim(),
        })),
        selectedAddOnIds: draft.selectedAddOnIds.filter((id) => id !== 'addon-insurance'),
        passengerName: draft.contactName || draft.seatPassengers[0]?.name,
        passengerEmail: draft.contactEmail,
        passengerPhone: `${draft.contactCountryCode}${draft.contactPhone.replace(/^\+/, '')}`,
        nationality: draft.nationality,
        idType: draft.idType,
        idNumber: draft.idNumber,
        specialInstructions: draft.specialInstructions,
        paymentMethod: draft.paymentMethod,
        promoCode: validPromoCode,
        redeemPoints: draft.redeemPoints,
        idempotencyKey,
      });

      updateDraft({ paymentOrder: res.order });
      navigate('payment');
    } catch (e: any) {
      setPaymentError(e?.message || 'Could not initialize backend payment order.');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleVerifyOutcome = async (outcome: 'succeeded' | 'failed' | 'pending') => {
    if (!draft.paymentOrder) return;
    setVerifying(true);
    setPaymentError('');
    setPaymentMessage('');
    try {
      const res = await webApi.verifyPaymentOrder({
        orderId: draft.paymentOrder.orderId || draft.paymentOrder.id,
        signature: draft.paymentOrder.signature,
        outcome,
        failureReason: outcome === 'failed' ? 'Customer simulated bank decline' : undefined,
      });
      setLastVerifyResult(res);
      updateDraft({ paymentOrder: res.order });

      if (outcome === 'succeeded' && res.booking) {
        updateDraft({ confirmedBooking: res.booking, hold: null });
        await refreshCustomerData();
        showToast(
          res.duplicateCallback
            ? `Idempotent check: booking ${res.booking.pnr} already verified without duplicate charge.`
            : `Payment verified! Booking ${res.booking.pnr} confirmed.`
        );
        navigate('confirmation');
      } else if (outcome === 'pending') {
        setPaymentMessage(
          `Order ${res.order.orderId || res.order.id} is PENDING bank webhook confirmation. Seats stay protected until settled.`
        );
      } else {
        setPaymentError(
          `Payment marked FAILED (${res.order.failureReason}). Temporary seat hold was released cleanly so seats return to inventory.`
        );
        updateDraft({ hold: null });
      }
    } catch (e: any) {
      setPaymentError(e?.message || 'Gateway verification failed');
    } finally {
      setVerifying(false);
    }
  };

  const isPaymentStep = route === 'payment' && draft.paymentOrder;

  return (
    <div style={{ maxWidth: 1150, margin: '24px auto', padding: '0 20px 60px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <button
          className="btn-outline"
          onClick={() => navigate(isPaymentStep ? 'checkout' : 'addons')}
        >
          <ArrowLeft size={16} /> Back
        </button>
        <div>
          <h2 style={{ margin: 0, fontSize: 22 }}>
            {isPaymentStep ? 'Secure Gateway Payment & Verification' : 'Booking Summary & Checkout'}
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            {isPaymentStep
              ? 'Backend HMAC-signed payment order verification & idempotent settlement'
              : 'Review itemized fares, taxes, coupons & create secure backend payment order'}
          </p>
        </div>
      </div>

      {paymentError && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: 14,
            background: '#fef2f2',
            borderColor: '#fecaca',
            color: '#b91c1c',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <XCircle size={18} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>{paymentError}</span>
        </div>
      )}

      {paymentMessage && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: 14,
            background: '#fffbeb',
            borderColor: '#fde68a',
            color: '#92400e',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <AlertCircle size={18} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>{paymentMessage}</span>
        </div>
      )}

      <div className="results-grid-shell">
        {/* Left column */}
        <div style={{ display: 'grid', gap: 16 }}>
          {!isPaymentStep ? (
            <>
              {/* Journey & Passenger Overview */}
              <div className="card" style={{ padding: 20 }}>
                <h3 style={{ marginTop: 0 }}>Trip & Traveler Review</h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 12,
                    fontSize: 13,
                  }}
                >
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>
                      OPERATOR & COACH
                    </div>
                    <strong>{schedule.operatorName}</strong>
                    <div>{schedule.busType}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>
                      ROUTE & POINTS
                    </div>
                    <strong>
                      {schedule.origin} → {schedule.destination}
                    </strong>
                    <div style={{ fontSize: 12 }}>
                      Board: {draft.boardingPoint} • Drop: {draft.droppingPoint}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 700 }}>
                      PASSENGERS ({draft.seatPassengers.length})
                    </div>
                    {draft.seatPassengers.map((p) => (
                      <div key={p.seat}>
                        Seat <strong>{p.seat}</strong>: {p.name} ({p.age}/{p.gender}) • {p.email} • {p.phone}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Coupon & Loyalty */}
              <div className="card" style={{ padding: 20 }}>
                <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Tag size={17} color="#0f766e" /> Promo Coupon & Rewards
                </h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <input
                    value={couponInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase();
                      setCouponInput(next);
                      setCouponError('');
                      if (!next.trim() || (draft.coupon && next.trim() !== draft.coupon.code)) {
                        updateDraft({ coupon: null });
                      }
                    }}
                    placeholder="Enter coupon code (e.g., SAFAR10)"
                    style={{
                      flex: 1,
                      minWidth: 200,
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--border)',
                    }}
                  />
                  {draft.coupon && couponDiscount > 0 ? (
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        updateDraft({ coupon: null });
                        setCouponInput('');
                        setCouponError('');
                      }}
                    >
                      Remove ({draft.coupon.code})
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={applyingCoupon || !couponInput.trim()}
                      onClick={() => handleApplyCoupon()}
                    >
                      {applyingCoupon ? 'Validating...' : 'Apply Coupon'}
                    </button>
                  )}
                </div>

                {couponError && (
                  <div style={{ fontSize: 12, color: '#dc2626', marginBottom: 8 }}>{couponError}</div>
                )}

                {promos.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {promos.slice(0, 4).map((p: any) => (
                      <button
                        key={p.code}
                        type="button"
                        className="pill"
                        style={{
                          background: '#ecfdf5',
                          color: '#065f46',
                          border: '1px solid #a7f3d0',
                          cursor: 'pointer',
                        }}
                        onClick={() => handleApplyCoupon(p.code)}
                      >
                        {p.code} • {p.discountPercent}% OFF
                      </button>
                    ))}
                  </div>
                )}

                {customerProfile && customerProfile.pointsBalance > 0 && (
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      marginTop: 14,
                      padding: 12,
                      borderRadius: 10,
                      background: '#f8fafc',
                      border: '1px solid var(--border)',
                      cursor: 'pointer',
                      fontSize: 13,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={draft.redeemPoints}
                      onChange={(e) => updateDraft({ redeemPoints: e.target.checked })}
                    />
                    <Gift size={16} color="#0f766e" />
                    <span>
                      Redeem SafarGo Loyalty Points ({customerProfile.pointsBalance} pts available • Save up to{' '}
                      {formatPrice(Math.min(Math.floor(customerProfile.pointsBalance * 0.5), 150), currencyCode)})
                    </span>
                  </label>
                )}
              </div>
            </>
          ) : (
            /* Step 8: Payment Gateway Order Settlement Panel */
            <div className="card" style={{ padding: 22 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Lock size={18} color="#0f766e" /> SafarGo Payment Gateway Order
                </h3>
                <span className="pill" style={{ background: '#0f172a', color: '#fff' }}>
                  {draft.paymentOrder.orderId || draft.paymentOrder.id}
                </span>
              </div>

              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: '#f8fafc',
                  border: '1px solid var(--border)',
                  display: 'grid',
                  gap: 6,
                  fontSize: 13,
                  marginBottom: 16,
                }}
              >
                <div>
                  <strong>Gateway Status:</strong>{' '}
                  <span style={{ textTransform: 'uppercase', fontWeight: 800 }}>
                    {draft.paymentOrder.status}
                  </span>
                </div>
                <div>
                  <strong>Payable Order Total:</strong>{' '}
                  {formatPrice(draft.paymentOrder.amount, currencyCode)} ({draft.paymentOrder.paymentMethod.toUpperCase()})
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                  <strong>Backend HMAC Signature:</strong> {draft.paymentOrder.signature}
                </div>
                {lastVerifyResult?.duplicateCallback && (
                  <div style={{ color: '#0f766e', fontWeight: 700 }}>
                    Idempotent Callback Replay Protected: duplicate settlement skipped safely.
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gap: 10 }}>
                <button
                  className="btn-primary"
                  style={{ width: '100%', justifyContent: 'center', padding: '14px 18px', fontSize: 15 }}
                  disabled={verifying}
                  onClick={() => handleVerifyOutcome('succeeded')}
                >
                  <CheckCircle2 size={18} />
                  {verifying
                    ? 'Verifying Signature with Backend...'
                    : `Authorize & Pay ${formatPrice(draft.paymentOrder.amount, currencyCode)} Now`}
                </button>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={verifying}
                    onClick={() => handleVerifyOutcome('pending')}
                  >
                    Simulate Pending Bank Status
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ color: '#b91c1c', borderColor: '#fecaca' }}
                    disabled={verifying}
                    onClick={() => handleVerifyOutcome('failed')}
                  >
                    Simulate Failed Payment (Releases Hold)
                  </button>
                </div>

                {draft.paymentOrder.status === 'failed' && (
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => navigate('seats')}
                  >
                    Re-select Seats & Try Again
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Itemized Fare Breakdown */}
        <aside className="card" style={{ padding: 20, position: 'sticky', top: 82 }}>
          <h3 style={{ marginTop: 0 }}>Fare Breakdown</h3>
          <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
            {seatBreakdown.map((s) => (
              <div key={s.label} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Seat {s.label}</span>
                <span>{formatPrice(s.price, currencyCode)}</span>
              </div>
            ))}
            {selectedAddOns.map((a) => (
              <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', color: '#0f766e' }}>
                <span>{a.title}</span>
                <span>+{formatPrice(a.totalPrice, currencyCode)}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
              <span>GST / Taxes (5%)</span>
              <span>{formatPrice(taxAmount, currencyCode)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
              <span>Platform Convenience Fee</span>
              <span>{formatPrice(convenienceFee, currencyCode)}</span>
            </div>
            {couponDiscount > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669', fontWeight: 700 }}>
                <span>Coupon ({draft.coupon?.code})</span>
                <span>-{formatPrice(couponDiscount, currencyCode)}</span>
              </div>
            )}
            {loyaltyDiscount > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669', fontWeight: 700 }}>
                <span>Loyalty Points Redeemed</span>
                <span>-{formatPrice(loyaltyDiscount, currencyCode)}</span>
              </div>
            )}

            <div
              style={{
                borderTop: '2px solid var(--border)',
                paddingTop: 12,
                marginTop: 4,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <strong style={{ fontSize: 15 }}>Total Payable</strong>
              <strong style={{ fontSize: 22, color: 'var(--primary)' }}>
                {formatPrice(finalPayable, currencyCode)}
              </strong>
            </div>
          </div>

          {!isPaymentStep && (
            <>
              {missingDetailsReason && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 10,
                    borderRadius: 10,
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#B91C1C',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  {missingDetailsReason}{' '}
                  <button
                    type="button"
                    onClick={() => navigate('passengers')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#0F766E',
                      fontWeight: 800,
                      textDecoration: 'underline',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    Complete Passenger Details →
                  </button>
                </div>
              )}
              <button
                className="btn-primary"
                style={{ width: '100%', justifyContent: 'center', marginTop: 14, padding: '13px 16px' }}
                disabled={creatingOrder || Boolean(missingDetailsReason)}
                onClick={handleCreateOrder}
              >
                <ShieldCheck size={17} />
                {creatingOrder ? 'Creating Secure Order...' : 'Proceed to Gateway Payment'}
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
