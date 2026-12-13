import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Mail,
  MapPin,
  Clock,
  X,
} from 'lucide-react';
import { webApi } from '../api';

interface ScheduleOption {
  id: string;
  busNumber: string;
  busName?: string;
  origin: string;
  originTerminal?: string;
  destination: string;
  departureTime: string;
}

interface Props {
  open: boolean;
  schedules: ScheduleOption[];
  initialScheduleId?: string;
  defaultStaffName?: string;
  onClose: () => void;
  onBoarded?: (scheduleId?: string) => void;
}

interface BoardedResultState {
  pnr: string;
  bookingId?: string;
  ticketId?: string;
  seat?: string;
  passengerName: string;
  passengerEmail?: string;
  passengerPhone?: string;
  busNumber?: string;
  operatorName: string;
  route: string;
  boardingPoint?: string;
  checkedInAt: string;
  checkInLocation?: string;
  boardedSeatsCount?: number;
  totalSeatsCount?: number;
  emailNotificationSent?: boolean;
  emailError?: string;
}

export const OperatorQrScannerModal: React.FC<Props> = ({
  open,
  schedules,
  initialScheduleId,
  defaultStaffName,
  onClose,
  onBoarded,
}) => {
  const [selectedScheduleId, setSelectedScheduleId] = useState(
    initialScheduleId || schedules[0]?.id || ''
  );
  const [checkInLocation, setCheckInLocation] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [emailStatusMsg, setEmailStatusMsg] = useState('');
  const [boardedResult, setBoardedResult] = useState<BoardedResultState | null>(null);
  const [scanError, setScanError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const scanLockRef = useRef(false);

  const activeTrip = schedules.find((s) => s.id === selectedScheduleId);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Sync initial schedule and location default
  useEffect(() => {
    if (!open) {
      stopCamera();
      scanLockRef.current = false;
      return;
    }
    const nextSchId = initialScheduleId || selectedScheduleId || schedules[0]?.id || '';
    setSelectedScheduleId(nextSchId);
    const matched = schedules.find((s) => s.id === nextSchId);
    setCheckInLocation(
      matched?.originTerminal || (matched ? `${matched.origin} Boarding Gate` : 'Boarding Gate')
    );
    setBoardedResult(null);
    setScanError('');
    setEmailStatusMsg('');
    scanLockRef.current = false;
  }, [open, initialScheduleId, schedules, stopCamera]);

  const performImmediateCheckIn = useCallback(
    async (rawPayload: string) => {
      const cleaned = rawPayload.trim();
      if (!cleaned || scanLockRef.current) return;
      scanLockRef.current = true;

      // Immediately close camera & stop viewfinder upon QR capture
      stopCamera();
      setSubmitting(true);
      setScanError('');
      setBoardedResult(null);
      setEmailStatusMsg('');

      try {
        const res = await webApi.verifyOperatorQr(cleaned, {
          expectedScheduleId: selectedScheduleId || undefined,
          staffName: defaultStaffName || 'Bus Captain',
          checkInLocation:
            checkInLocation.trim() ||
            activeTrip?.originTerminal ||
            (activeTrip ? `${activeTrip.origin} Boarding Gate` : 'Boarding Gate'),
          preview: false,
        });
        setBoardedResult({
          pnr: res.pnr,
          bookingId: res.bookingId,
          ticketId: res.ticketId,
          seat: res.seat,
          passengerName: res.passengerName,
          passengerEmail: res.passengerEmail,
          passengerPhone: res.passengerPhone,
          busNumber: res.busNumber,
          operatorName: res.operatorName,
          route: res.route,
          boardingPoint: res.boardingPoint,
          checkedInAt: res.checkedInAt,
          checkInLocation: res.checkInLocation,
          boardedSeatsCount: res.boardedSeatsCount,
          totalSeatsCount: res.totalSeatsCount,
          emailNotificationSent: res.emailNotificationSent,
          emailError: res.emailError,
        });
        setManualInput('');
        onBoarded?.(selectedScheduleId || undefined);
      } catch (err) {
        setScanError((err as Error).message || 'QR verification failed.');
      } finally {
        setSubmitting(false);
        scanLockRef.current = false;
      }
    },
    [selectedScheduleId, defaultStaffName, checkInLocation, activeTrip, stopCamera, onBoarded]
  );

  const startCamera = useCallback(async () => {
    setCameraError('');
    setScanError('');
    setBoardedResult(null);
    setEmailStatusMsg('');
    scanLockRef.current = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera access is not supported in this browser. Use manual QR paste below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);

      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
        }
      }, 60);

      const scanFrame = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!streamRef.current) return;

        if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA && !scanLockRef.current) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height);
            if (decoded?.data) {
              performImmediateCheckIn(decoded.data);
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };

      rafRef.current = requestAnimationFrame(scanFrame);
    } catch (err) {
      setCameraError(
        `Unable to open camera (${(err as Error).message || 'permission denied'}). You can paste or upload a ticket QR payload below.`
      );
      stopCamera();
    }
  }, [performImmediateCheckIn, stopCamera]);

  // Automatically start camera when modal opens cleanly with no result showing
  useEffect(() => {
    if (open && !boardedResult && !scanError && !cameraActive) {
      startCamera();
    }
  }, [open, boardedResult, scanError]);

  const handleRetryEmail = async () => {
    if (!boardedResult?.ticketId) return;
    setResendingEmail(true);
    setEmailStatusMsg('');
    try {
      const res = await webApi.resendOnboardingEmail(boardedResult.ticketId);
      setBoardedResult((prev) =>
        prev
          ? {
              ...prev,
              emailNotificationSent: res.sent,
              emailError: res.sent ? undefined : 'Retry failed',
            }
          : prev
      );
      setEmailStatusMsg(`Confirmation email delivered to ${res.passengerEmail}`);
      onBoarded?.(selectedScheduleId || undefined);
    } catch (err) {
      setEmailStatusMsg((err as Error).message || 'Failed to resend onboarding email.');
    } finally {
      setResendingEmail(false);
    }
  };

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera();
          onClose();
        }
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 620,
          maxHeight: '92vh',
          overflowY: 'auto',
          padding: 22,
          borderRadius: 16,
          background: '#fff',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 14,
          }}
        >
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Camera size={20} color="#0f766e" /> Scan Passenger QR — Trip Check-In
            </h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              Scanning automatically verifies the ticket, marks the passenger ONBOARDED, closes the
              camera, and sends an email confirmation.
            </p>
          </div>
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            style={{ padding: '6px 10px' }}
          >
            <X size={16} /> Close
          </button>
        </div>

        {/* Selected Trip + Check-in Location */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 10,
            marginBottom: 14,
          }}
        >
          <div>
            <label style={{ fontSize: 11.5, fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Assigned Trip *
            </label>
            <select
              value={selectedScheduleId}
              onChange={(e) => {
                setSelectedScheduleId(e.target.value);
                const s = schedules.find((x) => x.id === e.target.value);
                if (s) {
                  setCheckInLocation(s.originTerminal || `${s.origin} Boarding Gate`);
                }
              }}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
            >
              {schedules.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.busNumber} • {s.origin} → {s.destination} (
                  {new Date(s.departureTime).toLocaleDateString()})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11.5, fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Check-In Location *
            </label>
            <input
              value={checkInLocation}
              onChange={(e) => setCheckInLocation(e.target.value)}
              placeholder="e.g. MGBS Platform 4 / Gachibowli Gate"
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
            />
          </div>
        </div>

        {/* Camera Viewfinder */}
        {!boardedResult && !scanError && (
          <div style={{ marginBottom: 14 }}>
            {cameraActive ? (
              <div
                style={{
                  position: 'relative',
                  borderRadius: 12,
                  overflow: 'hidden',
                  background: '#0f172a',
                  border: '2px solid #0f766e',
                }}
              >
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  style={{ width: '100%', maxHeight: 300, objectFit: 'cover', display: 'block' }}
                />
                <canvas ref={canvasRef} style={{ display: 'none' }} />
                <div
                  style={{
                    position: 'absolute',
                    bottom: 8,
                    left: 10,
                    right: 10,
                    background: 'rgba(15,23,42,0.78)',
                    color: '#fff',
                    padding: '6px 10px',
                    borderRadius: 8,
                    fontSize: 12,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span>Point camera at passenger ticket QR code...</span>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ color: '#fff', borderColor: '#fff', padding: '3px 8px', fontSize: 11 }}
                    onClick={stopCamera}
                  >
                    Stop Camera
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{
                  padding: 18,
                  borderRadius: 12,
                  background: '#f8fafc',
                  border: '1px dashed #94a3b8',
                  textAlign: 'center',
                }}
              >
                {cameraError && (
                  <p style={{ color: '#b91c1c', fontSize: 12.5, marginBottom: 10 }}>{cameraError}</p>
                )}
                <button
                  type="button"
                  className="btn-primary"
                  onClick={startCamera}
                  disabled={submitting}
                >
                  <Camera size={16} /> Start Camera Scanner
                </button>
              </div>
            )}
          </div>
        )}

        {/* Submitting feedback */}
        {submitting && (
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: '#eff6ff',
              color: '#1d4ed8',
              fontWeight: 700,
              marginBottom: 12,
              textAlign: 'center',
            }}
          >
            Verifying QR ticket, updating ONBOARDED status & sending confirmation email...
          </div>
        )}

        {/* SUCCESSFULLY ONBOARDED */}
        {boardedResult && (
          <div
            style={{
              padding: 18,
              borderRadius: 14,
              background: '#ecfdf5',
              border: '2px solid #16a34a',
              marginBottom: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <CheckCircle2 size={26} color="#15803d" />
              <div>
                <div style={{ fontWeight: 900, fontSize: 16, color: '#14532d' }}>
                  SUCCESSFULLY ONBOARDED
                </div>
                <div style={{ fontSize: 12.5, color: '#166534' }}>
                  Passenger status saved in database and moved to Onboarded Passengers.
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 8,
                background: '#fff',
                padding: 12,
                borderRadius: 10,
                border: '1px solid #bbf7d0',
                fontSize: 12.5,
              }}
            >
              <div>
                <strong>Passenger:</strong> {boardedResult.passengerName}
              </div>
              <div>
                <strong>Seat Number:</strong> {boardedResult.seat || 'All'}
              </div>
              <div>
                <strong>Booking ID / PNR:</strong> {boardedResult.bookingId || boardedResult.pnr} ({boardedResult.pnr})
              </div>
              <div>
                <strong>Trip:</strong> {boardedResult.busNumber} • {boardedResult.route}
              </div>
              <div>
                <strong>Boarding Point:</strong> {boardedResult.boardingPoint || 'Terminal'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Clock size={13} color="#15803d" />
                <span>
                  <strong>Time:</strong> {new Date(boardedResult.checkedInAt).toLocaleString()}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, gridColumn: '1 / -1' }}>
                <MapPin size={13} color="#15803d" />
                <span>
                  <strong>Check-in Location:</strong>{' '}
                  {boardedResult.checkInLocation || checkInLocation}
                </span>
              </div>
            </div>

            {/* Email Status */}
            <div
              style={{
                marginTop: 10,
                padding: '8px 12px',
                borderRadius: 8,
                background: boardedResult.emailNotificationSent ? '#dcfce7' : '#fef3c7',
                border: `1px solid ${boardedResult.emailNotificationSent ? '#86efac' : '#fcd34d'}`,
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Mail size={14} />
                <span>
                  {boardedResult.emailNotificationSent
                    ? `Confirmation email sent to ${boardedResult.passengerEmail}`
                    : `Email failed (${boardedResult.emailError || 'Relay error'}) for ${boardedResult.passengerEmail || 'passenger'}`}
                </span>
              </div>
              {!boardedResult.emailNotificationSent && boardedResult.ticketId && (
                <button
                  type="button"
                  className="btn-outline"
                  disabled={resendingEmail}
                  onClick={handleRetryEmail}
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                >
                  {resendingEmail ? 'Retrying...' : 'Retry Email'}
                </button>
              )}
            </div>
            {emailStatusMsg && (
              <p style={{ margin: '6px 0 0', fontSize: 12, fontWeight: 600, color: '#0f766e' }}>
                {emailStatusMsg}
              </p>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1 }}
                onClick={startCamera}
              >
                <RefreshCw size={15} /> Scan Next Passenger
              </button>
              <button
                type="button"
                className="btn-outline"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* ALREADY ONBOARDED / ERROR */}
        {scanError && (
          <div
            style={{
              padding: 16,
              borderRadius: 14,
              background: '#fef2f2',
              border: '2px solid #ef4444',
              marginBottom: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <AlertTriangle size={24} color="#b91c1c" />
              <div style={{ fontWeight: 900, fontSize: 15, color: '#991b1b' }}>
                {scanError.toUpperCase().includes('ALREADY ONBOARDED')
                  ? 'ALREADY ONBOARDED'
                  : 'BOARDING VERIFICATION FAILED'}
              </div>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: '#7f1d1d', fontWeight: 600 }}>
              {scanError}
            </p>
            <button type="button" className="btn-primary" onClick={startCamera}>
              <RefreshCw size={15} /> Scan Next Passenger
            </button>
          </div>
        )}

        {/* Fallback Paste QR / Ticket ID */}
        <div
          style={{
            borderTop: '1px solid #e2e8f0',
            paddingTop: 12,
            marginTop: 6,
          }}
        >
          <label style={{ fontSize: 11.5, fontWeight: 700, display: 'block', marginBottom: 4 }}>
            Fallback: Paste Ticket ID or QR Payload
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder='SG-TK-... or {"ticketId":...}'
              style={{
                flex: 1,
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid #cbd5e1',
                fontSize: 12.5,
              }}
            />
            <button
              type="button"
              className="btn-outline"
              disabled={!manualInput.trim() || submitting}
              onClick={() => performImmediateCheckIn(manualInput)}
            >
              Verify & Board
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
