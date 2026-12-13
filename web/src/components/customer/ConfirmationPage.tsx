import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Download,
  MapPin,
  Printer,
  Share2,
  Ticket,
} from 'lucide-react';
import { webApi } from '../../api';
import { useCustomer } from './CustomerContext';

export const ConfirmationPage: React.FC = () => {
  const { draft, navigate, formatPrice, resetBookingFlow, showToast } = useCustomer();
  const booking = draft.confirmedBooking;
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => {
    if (!booking) return;
    const outList: any[] =
      booking.outbound?.seatQrTickets ||
      booking.seatQrTickets ||
      (booking.outbound?.seats || booking.outboundSeats || []).map((seat: string) => ({
        seat,
        qrCodePayload: `${booking.pnr || booking.id}:${seat}`,
        passengerName: booking.passengerName,
      }));
    const retList: any[] =
      booking.returnLeg?.seatQrTickets ||
      (booking.returnLeg?.seats || []).map((seat: string) => ({
        seat,
        qrCodePayload: `${booking.pnr}-R:${seat}`,
        passengerName: booking.passengerName,
        isReturn: true,
      }));

    const combined = [
      ...outList.map((t) => ({ ...t, key: `out-${t.seat || t.seatNumber}` })),
      ...retList.map((t) => ({ ...t, key: `ret-${t.seat || t.seatNumber}`, isReturn: true })),
    ];

    Promise.all(
      combined.map(async (t) => {
        const url = await QRCode.toDataURL(
          t.qrCodePayload || t.qrCodeData || t.qrToken || `${booking.pnr}-${t.seat || t.seatNumber}`,
          { width: 220, margin: 3, errorCorrectionLevel: 'H' }
        );
        return [t.key, url] as const;
      })
    ).then((entries) => {
      setQrMap(Object.fromEntries(entries));
    });
  }, [booking]);

  if (!booking) return null;
  const currencyCode = booking.currency || 'INR';

  const outTickets: any[] =
    booking.outbound?.seatQrTickets ||
    booking.seatQrTickets ||
    (booking.outbound?.seats || booking.outboundSeats || []).map((seat: string) => ({
      seat,
      passengerName: booking.passengerName,
    }));
  const retTickets: any[] = booking.returnLeg?.seatQrTickets || [];
  const allTickets = [
    ...outTickets.map((t) => ({
      ...t,
      key: `out-${t.seat || t.seatNumber}`,
      legLabel: 'Outbound',
      legType: 'outbound' as const,
    })),
    ...retTickets.map((t) => ({
      ...t,
      key: `ret-${t.seat || t.seatNumber}`,
      legLabel: 'Return',
      legType: 'return' as const,
    })),
  ];

  const downloadSeatPdf = async (t: any) => {
    const seatNum = t.seat || t.seatNumber || '1';
    const blob = await webApi.downloadBookingTicketPdf(booking.id, {
      ticketId: t.ticketId,
      seat: seatNum,
      leg: t.legType,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SafarGo-Ticket-${booking.pnr}-Seat-${seatNum}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return seatNum;
  };

  const handleDownloadPdf = async () => {
    if (allTickets.length === 0) return;
    setDownloadingPdf(true);
    try {
      if (allTickets.length === 1) {
        const seatNum = await downloadSeatPdf(allTickets[0]);
        showToast(`Downloaded individual PDF for Seat ${seatNum}.`);
      } else {
        for (const t of allTickets) {
          await downloadSeatPdf(t);
          await new Promise((r) => setTimeout(r, 220));
        }
        showToast(`Downloaded ${allTickets.length} individual seat PDF tickets.`);
      }
    } catch (err) {
      showToast((err as Error).message || 'Could not download ticket PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleShareSingleSeat = async (t: any) => {
    const seatNum = t.seat || t.seatNumber;
    const legObj = t.legType === 'return' ? booking.returnLeg : booking.outbound;
    const text = `SafarGo Seat Ticket • PNR ${booking.pnr} • Seat ${seatNum} (${
      t.passengerName || booking.passengerName
    }) • Ticket ${t.ticketId || ''} • ${legObj?.origin || booking.origin} to ${
      legObj?.destination || booking.destination
    }`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `SafarGo Ticket ${booking.pnr} • Seat ${seatNum}`, text });
      } else {
        await navigator.clipboard.writeText(text);
        showToast(`Seat ${seatNum} ticket summary copied.`);
      }
    } catch {
      showToast('Share cancelled.');
    }
  };

  const handleShare = async () => {
    const text = `SafarGo Bus Ticket • PNR ${booking.pnr} • ${booking.origin} to ${booking.destination} • Seats: ${(booking.outboundSeats || []).join(', ')}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `SafarGo Ticket ${booking.pnr}`, text });
      } else {
        await navigator.clipboard.writeText(text);
        showToast('Ticket summary copied to clipboard.');
      }
    } catch {
      showToast('Share cancelled.');
    }
  };

  return (
    <div style={{ maxWidth: 960, margin: '24px auto', padding: '0 20px 60px' }}>
      <div
        className="card"
        style={{
          padding: 24,
          background: 'linear-gradient(135deg, #064e3b, #0f766e)',
          color: '#fff',
          marginBottom: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <CheckCircle2 size={28} color="#6ee7b7" />
            <h2 style={{ margin: 0, fontSize: 24 }}>Booking Confirmed!</h2>
          </div>
          <p style={{ margin: 0, opacity: 0.9, fontSize: 14 }}>
            Your payment was verified on the backend and seat QR passes are ready for boarding.
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 11, opacity: 0.8 }}>PNR REFERENCE</div>
          <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: '0.06em' }}>{booking.pnr}</div>
          <span className="pill" style={{ background: '#ecfdf5', color: '#065f46' }}>
            {booking.status.toUpperCase()}
          </span>
        </div>
      </div>

      {/* Actions */}
      <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
        <button className="btn-primary" disabled={downloadingPdf} onClick={handleDownloadPdf}>
          <Download size={16} />{' '}
          {downloadingPdf
            ? 'Generating PDF(s)...'
            : allTickets.length === 1
            ? `Download PDF (Seat ${allTickets[0].seat || allTickets[0].seatNumber})`
            : `Download All ${allTickets.length} Separate PDFs`}
        </button>
        <button className="btn-outline" onClick={() => window.print()}>
          <Printer size={16} /> Print Ticket
        </button>
        <button className="btn-outline" onClick={handleShare}>
          <Share2 size={16} /> Share Ticket
        </button>
        <button className="btn-outline" onClick={() => navigate('my-bookings')}>
          <Ticket size={16} /> View in My Bookings
        </button>
        <button
          className="btn-outline"
          onClick={() => {
            resetBookingFlow();
            navigate('home');
          }}
        >
          Book Another Trip
        </button>
      </div>

      {/* Printable Ticket Details */}
      <div className="card" style={{ padding: 24, marginBottom: 20 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 16,
            paddingBottom: 16,
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>OUTBOUND JOURNEY</div>
            <strong style={{ fontSize: 16 }}>
              {booking.outbound?.operatorName || booking.operatorName}
            </strong>
            <div style={{ fontSize: 13 }}>
              {booking.outbound?.origin || booking.origin} → {booking.outbound?.destination || booking.destination}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Seats: {(booking.outbound?.seats || booking.outboundSeats || []).join(', ')}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>BOARDING &amp; DROPPING</div>
            <div style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
              <MapPin size={13} color="#0f766e" /> <strong>Board:</strong>{' '}
              {booking.outbound?.boardingPoint || booking.boardingPoint}
            </div>
            <div style={{ fontSize: 13 }}>
              <strong>Drop:</strong> {booking.outbound?.droppingPoint || booking.droppingPoint}
            </div>
            {booking.returnLeg && (
              <div style={{ fontSize: 12, marginTop: 6, color: '#0f766e', fontWeight: 700 }}>
                Return: {booking.returnLeg.operatorName} • {booking.returnLeg.origin} →{' '}
                {booking.returnLeg.destination} ({booking.returnLeg.seats.join(', ')})
              </div>
            )}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>TAX INVOICE &amp; PAYMENT</div>
            <strong style={{ fontSize: 18, color: 'var(--primary)' }}>
              {formatPrice(booking.totalPaid, currencyCode)}
            </strong>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Txn: {booking.paymentTransactionId || booking.paymentOrderId || 'Verified'}
              {booking.taxAmount ? ` • GST: ${formatPrice(booking.taxAmount, currencyCode)}` : ''}
            </div>
          </div>
        </div>

        <h3 style={{ marginTop: 18 }}>
          Individual Per-Seat Boarding QR Tickets ({allTickets.length})
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
            gap: 14,
          }}
        >
          {allTickets.map((t) => (
            <div
              key={t.key}
              style={{
                padding: 16,
                borderRadius: 14,
                border: '1px solid var(--border)',
                textAlign: 'center',
                background: '#f8fafc',
              }}
            >
              <span className="pill" style={{ background: '#0f172a', color: '#fff', marginBottom: 8 }}>
                {t.legLabel} • Seat {t.seat || t.seatNumber}
              </span>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>
                {t.passengerName || booking.passengerName}
              </div>
              {qrMap[t.key] && (
                <div
                  style={{
                    display: 'inline-block',
                    padding: 10,
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 12,
                    margin: '0 auto 10px',
                  }}
                >
                  <img
                    src={qrMap[t.key]}
                    alt={`QR Seat ${t.seat || t.seatNumber}`}
                    style={{ width: 156, height: 156, display: 'block' }}
                  />
                </div>
              )}
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10 }}>
                {t.ticketId || booking.pnr} • {t.checkedIn ? 'ONBOARDED' : 'Ready to Board'}
              </div>
              <div className="no-print" style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '6px 10px', fontSize: 11.5 }}
                  onClick={async () => {
                    try {
                      const seatNum = await downloadSeatPdf(t);
                      showToast(`Downloaded PDF for Seat ${seatNum}.`);
                    } catch (err) {
                      showToast((err as Error).message || 'Could not download seat PDF.');
                    }
                  }}
                >
                  <Download size={13} /> PDF (Seat {t.seat || t.seatNumber})
                </button>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ padding: '6px 10px', fontSize: 11.5 }}
                  onClick={() => handleShareSingleSeat(t)}
                >
                  <Share2 size={13} /> Share
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
