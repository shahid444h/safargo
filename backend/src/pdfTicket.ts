import fs from 'fs';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { Booking, JourneyLeg, SeatQrTicket } from './types';

function resolveSystemFonts(): { regular: string; bold: string; hasUnicodeTtf: boolean } {
  const candidates: [string, string][] = [
    ['C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\arialbd.ttf'],
    ['C:\\Windows\\Fonts\\segoeui.ttf', 'C:\\Windows\\Fonts\\segoeuib.ttf'],
    ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'],
  ];
  for (const [reg, bold] of candidates) {
    if (fs.existsSync(reg) && fs.existsSync(bold)) {
      return { regular: reg, bold, hasUnicodeTtf: true };
    }
  }
  return { regular: 'Helvetica', bold: 'Helvetica-Bold', hasUnicodeTtf: false };
}

/**
 * Normalizes punctuation, Unicode arrows/bullets, ICU narrow no-break spaces (\u202f),
 * and strips any unrenderable control/symbol characters so area locations, routes,
 * and timestamps never render as unknown boxes in PDF viewers.
 */
function pdfText(value: unknown, hasUnicodeTtf = false): string {
  const raw = String(value ?? '');
  let s = raw
    .replace(/[\u202F\u00A0\u2007\u2060]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u2192\u2794\u27A1]/g, 'to')
    .replace(/[\u2190]/g, '<-')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2022\u25CF\u00B7]/g, '|')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!hasUnicodeTtf) {
    // Strictly clean to ASCII-printable when built-in Type1 Helvetica fallback is used
    s = s.replace(/[^\x20-\x7E]/g, '');
  } else {
    // Strip emoji / astral plane pictographs not covered by standard UI fonts
    s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function fmtDate(iso?: string): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return pdfText(iso);
  return pdfText(
    d.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  );
}

function fmtTime(iso?: string): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return pdfText(iso);
  return pdfText(
    d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  );
}

function fmtMoney(amount: number | undefined, currency = 'INR'): string {
  const n = Number(amount ?? 0);
  return `${pdfText(currency) || 'INR'} ${n.toFixed(2)}`;
}

export interface ResolvedSeatTicketEntry {
  legType: 'outbound' | 'return';
  leg: JourneyLeg;
  ticket: SeatQrTicket;
}

export function resolveLegTickets(
  booking: Booking,
  leg: JourneyLeg,
  legType: 'outbound' | 'return'
): ResolvedSeatTicketEntry[] {
  const tickets: SeatQrTicket[] =
    leg.seatQrTickets && leg.seatQrTickets.length > 0
      ? leg.seatQrTickets
      : leg.seats.map((seat) => {
          const sp = leg.seatPassengers?.find((p) => p.seat === seat);
          const ticketId = `SG-TK-${booking.pnr.replace(/^SG-/, '')}-${
            legType === 'return' ? 'R-' : ''
          }${seat}`;
          return {
            ticketId,
            seat,
            passengerName: sp?.name || booking.passengerName,
            passengerEmail: sp?.email || booking.passengerEmail,
            passengerPhone: sp?.phone || booking.passengerPhone,
            checkedIn: Boolean(leg.checkedIn),
            checkedInAt: leg.checkedInAt,
            qrCodePayload: JSON.stringify({
              app: 'SafarGo',
              pnr: booking.pnr,
              bookingId: booking.id,
              ticketId,
              leg: legType,
              seat,
              scheduleId: leg.scheduleId,
              passenger: sp?.name || booking.passengerName,
            }),
          };
        });

  return tickets.map((ticket) => ({ legType, leg, ticket }));
}

export function collectAllBookingSeatEntries(booking: Booking): ResolvedSeatTicketEntry[] {
  const out = resolveLegTickets(booking, booking.outbound, 'outbound');
  const ret = booking.returnLeg
    ? resolveLegTickets(booking, booking.returnLeg, 'return')
    : [];
  return [...out, ...ret];
}

export function selectIndividualSeatTicket(
  booking: Booking,
  selector?: {
    ticketId?: string;
    seat?: string;
    leg?: 'outbound' | 'return';
  }
): ResolvedSeatTicketEntry {
  const all = collectAllBookingSeatEntries(booking);
  if (all.length === 0) {
    throw new Error('No seat tickets exist on this booking.');
  }

  const wantedTicketId = selector?.ticketId?.trim();
  const wantedSeat = selector?.seat?.trim();
  const wantedLeg = selector?.leg;

  if (wantedTicketId) {
    const found = all.find((e) => e.ticket.ticketId === wantedTicketId);
    if (!found) {
      throw new Error(`Ticket ${wantedTicketId} not found on booking ${booking.pnr}.`);
    }
    return found;
  }

  if (wantedSeat) {
    const candidates = wantedLeg ? all.filter((e) => e.legType === wantedLeg) : all;
    const found = candidates.find(
      (e) => e.ticket.seat.toUpperCase() === wantedSeat.toUpperCase()
    );
    if (!found) {
      throw new Error(`Seat ${wantedSeat} not found on booking ${booking.pnr}.`);
    }
    return found;
  }

  if (all.length === 1) {
    return all[0];
  }

  throw new Error(
    `Booking ${booking.pnr} has ${all.length} seats. Each seat generates a separate PDF - specify ticketId or seat.`
  );
}

/**
 * Generates an official single-seat PDF boarding ticket containing ONLY that
 * passenger/seat's ticket information and a large high-contrast square QR code.
 */
export async function generateSingleSeatTicketPdf(
  booking: Booking,
  selector?: {
    ticketId?: string;
    seat?: string;
    leg?: 'outbound' | 'return';
  },
  currency = 'INR'
): Promise<{
  buffer: Buffer;
  filename: string;
  seat: string;
  ticketId: string;
}> {
  const entry = selectIndividualSeatTicket(booking, selector);
  const { legType, leg, ticket } = entry;
  const fonts = resolveSystemFonts();
  const txt = (v: unknown) => pdfText(v, fonts.hasUnicodeTtf);

  const qrPayload = ticket.qrCodePayload || ticket.ticketId || `${booking.pnr}:${ticket.seat}`;
  const qrPng = await QRCode.toBuffer(qrPayload, {
    type: 'png',
    width: 440,
    margin: 4,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });

  const sp = leg.seatPassengers?.find((p) => p.seat === ticket.seat);
  const passengerName = txt(ticket.passengerName || sp?.name || booking.passengerName);
  const passengerEmail = txt(ticket.passengerEmail || sp?.email || booking.passengerEmail || 'N/A');
  const passengerPhone = txt(ticket.passengerPhone || sp?.phone || booking.passengerPhone || 'N/A');
  const passengerMeta = [sp?.age ? `${txt(sp.age)} yrs` : '', sp?.gender ? txt(sp.gender) : '']
    .filter(Boolean)
    .join(' | ');

  const allEntries = collectAllBookingSeatEntries(booking);
  const totalSeatsCount = Math.max(1, allEntries.length);
  const perSeatFare = Math.round((leg.fare / Math.max(1, leg.seats.length)) * 100) / 100;
  const perSeatTotalPaid =
    Math.round((booking.totalPaid / totalSeatsCount) * 100) / 100;

  const ticketStatus =
    booking.status === 'CANCELLED'
      ? 'CANCELLED'
      : booking.status === 'REJECTED'
        ? 'REJECTED'
        : ticket.checkedIn || ticket.checkInStatus === 'ONBOARDED'
          ? 'ONBOARDED'
          : txt(booking.status.toUpperCase());

  const statusColor =
    ticketStatus === 'CANCELLED' || ticketStatus === 'REJECTED'
      ? '#DC2626'
      : ticketStatus === 'ONBOARDED'
        ? '#16A34A'
        : '#0F766E';

  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    info: {
      Title: `SafarGo Ticket ${txt(booking.pnr)} - Seat ${txt(ticket.seat)}`,
      Author: 'SafarGo Mobility Pvt. Ltd.',
      Subject: `Official Single-Seat Boarding Pass - ${txt(booking.pnr)} Seat ${txt(ticket.seat)}`,
    },
  });

  let fontRegular = 'Helvetica';
  let fontBold = 'Helvetica-Bold';
  if (fonts.hasUnicodeTtf) {
    try {
      doc.registerFont('SafarGoRegular', fonts.regular);
      doc.registerFont('SafarGoBold', fonts.bold);
      fontRegular = 'SafarGoRegular';
      fontBold = 'SafarGoBold';
    } catch {
      fontRegular = 'Helvetica';
      fontBold = 'Helvetica-Bold';
    }
  }

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageWidth = doc.page.width - 72;

  // 1. SafarGo Company Banner Header
  doc.roundedRect(36, 34, pageWidth, 94, 8).fill('#0F172A');
  doc.rect(36, 122, pageWidth, 6).fill('#0F766E');

  doc
    .fillColor('#FFFFFF')
    .font(fontBold)
    .fontSize(22)
    .text('SafarGo', 52, 46);
  doc
    .fillColor('#99F6E4')
    .font(fontRegular)
    .fontSize(9.5)
    .text(
      `Simply. Tap. Book. Go.  |  Individual ${legType.toUpperCase()} Seat E-Ticket`,
      52,
      72
    );
  doc
    .fillColor('#CBD5E1')
    .fontSize(8)
    .text(
      'SafarGo Mobility Pvt. Ltd. | GSTIN: 36AABCS1429B1Z5 | Financial District, Hyderabad\nHelpline: +91 40 4800 0190 | Support: support@safargo.in | https://safargo.in',
      52,
      89,
      { width: pageWidth - 210 }
    );

  // Prominent Seat & PNR Box (Top Right)
  doc.roundedRect(doc.page.width - 212, 44, 160, 70, 6).fill('#1E293B');
  doc
    .fillColor('#94A3B8')
    .font(fontBold)
    .fontSize(7.5)
    .text('SEAT NUMBER', doc.page.width - 200, 51);
  doc
    .fillColor('#34D399')
    .font(fontBold)
    .fontSize(17)
    .text(txt(ticket.seat), doc.page.width - 200, 61);
  doc
    .fillColor('#FFFFFF')
    .font(fontBold)
    .fontSize(9)
    .text(`PNR: ${txt(booking.pnr)}`, doc.page.width - 135, 64, { width: 78 });
  doc
    .fillColor('#E2E8F0')
    .font(fontRegular)
    .fontSize(7.5)
    .text(`Booking: ${txt(booking.id)}`, doc.page.width - 200, 84, { width: 142 })
    .text(`Status: ${ticketStatus}`, doc.page.width - 200, 96, { width: 142 });

  let y = 142;

  // 2. Passenger & Individual Ticket Identity Box
  doc.roundedRect(36, y, pageWidth, 84, 6).fillAndStroke('#F8FAFC', '#CBD5E1');
  doc.rect(36, y, 5, 84).fill(statusColor);

  doc
    .fillColor('#0F172A')
    .font(fontBold)
    .fontSize(9.5)
    .text('PASSENGER & INDIVIDUAL SEAT TICKET DETAILS', 50, y + 10);

  doc.font(fontBold).fontSize(11).fillColor('#0F172A');
  doc.text(passengerName, 50, y + 27, { width: 255 });
  doc.font(fontRegular).fontSize(8.5).fillColor('#334155');
  doc.text(
    `Seat: ${txt(ticket.seat)}${passengerMeta ? `  |  Profile: ${passengerMeta}` : ''}`,
    50,
    y + 43,
    { width: 255 }
  );
  doc.text(`Mobile: ${passengerPhone}`, 50, y + 56, { width: 255 });
  doc.text(`Email: ${passengerEmail}`, 50, y + 68, { width: 255 });

  doc.font(fontRegular).fontSize(8.5).fillColor('#334155');
  doc.text(`Ticket ID: ${txt(ticket.ticketId)}`, 310, y + 27, { width: 235 });
  doc.text(
    `Issued On: ${fmtDate(booking.createdAt)} at ${fmtTime(booking.createdAt)}`,
    310,
    y + 41,
    { width: 235 }
  );
  doc.text(
    `Payment Txn: ${txt(booking.paymentTransactionId || booking.paymentOrderId || 'VERIFIED')}`,
    310,
    y + 54,
    { width: 235 }
  );
  doc
    .font(fontBold)
    .fillColor(statusColor)
    .text(`Ticket Status: ${ticketStatus}`, 310, y + 67, { width: 235 });

  y += 98;

  // 3. Bus Operator, Schedule & Boarding / Destination Locations
  const originLabel = txt(leg.origin);
  const destinationLabel = txt(leg.destination);
  const boardingLabel = txt(leg.boardingPoint || leg.originTerminal);
  const droppingLabel = txt(leg.droppingPoint || leg.destinationTerminal);

  const diffMs = Math.max(
    0,
    new Date(leg.arrivalTime).getTime() - new Date(leg.departureTime).getTime()
  );
  const durMins = Math.round(diffMs / 60000);

  doc.roundedRect(36, y, pageWidth, 134, 6).fillAndStroke('#FFFFFF', '#CBD5E1');
  doc.rect(36, y, 5, 134).fill('#0F766E');

  doc
    .fillColor('#0F766E')
    .font(fontBold)
    .fontSize(9)
    .text(`${legType.toUpperCase()} JOURNEY  |  ${txt(leg.operatorName)}`, 50, y + 10);
  doc
    .fillColor('#475569')
    .font(fontRegular)
    .fontSize(8.5)
    .text(
      `Coach: ${txt(leg.busName)}  |  Vehicle Reg: ${txt(leg.busNumber)}  |  Assigned Seat: ${txt(ticket.seat)}`,
      50,
      y + 24
    );

  doc
    .fillColor('#0F172A')
    .font(fontBold)
    .fontSize(13)
    .text(`${originLabel}  to  ${destinationLabel}`, 50, y + 42, { width: pageWidth - 32 });

  doc.font(fontBold).fontSize(8.5).fillColor('#1E293B');
  doc.text(`Travel Date: ${fmtDate(leg.departureTime)}`, 50, y + 64, { width: 175 });
  doc.text(`Departure: ${fmtTime(leg.departureTime)}`, 225, y + 64, { width: 145 });
  doc.text(
    `Arrival: ${fmtTime(leg.arrivalTime)} (${Math.floor(durMins / 60)}h ${durMins % 60}m)`,
    370,
    y + 64,
    { width: 175 }
  );

  doc.font(fontRegular).fontSize(8.5).fillColor('#334155');
  doc.text(
    `Boarding Location:\n${boardingLabel}`,
    50,
    y + 84,
    { width: pageWidth / 2 - 22 }
  );
  doc.text(
    `Dropping Location:\n${droppingLabel}`,
    50 + pageWidth / 2 - 6,
    y + 84,
    { width: pageWidth / 2 - 22 }
  );

  y += 148;

  // 4. Fare Summary for This Seat Ticket
  doc.roundedRect(36, y, pageWidth, 48, 6).fillAndStroke('#F0FDFA', '#99F6E4');
  doc
    .fillColor('#0F766E')
    .font(fontBold)
    .fontSize(8.5)
    .text('SEAT FARE & PAYMENT DETAILS', 50, y + 8);
  doc.font(fontRegular).fontSize(8.5).fillColor('#1E293B');
  doc.text(`Seat Base Fare: ${fmtMoney(perSeatFare, currency)}`, 50, y + 24);
  doc.text(
    `Seat Share Paid: ${fmtMoney(perSeatTotalPaid, currency)}`,
    215,
    y + 24
  );
  doc.text(
    `Booking Total (${totalSeatsCount} Seat${totalSeatsCount > 1 ? 's' : ''}): ${fmtMoney(
      booking.totalPaid,
      currency
    )}`,
    370,
    y + 24
  );

  y += 62;

  // 5. Large, Crisp Square Boarding QR Pass Card
  const qrCardHeight = 196;
  doc.roundedRect(36, y, pageWidth, qrCardHeight, 8).fillAndStroke('#FFFFFF', '#94A3B8');
  doc.rect(36, y, pageWidth, 26).fill('#0F172A');
  doc
    .fillColor('#FFFFFF')
    .font(fontBold)
    .fontSize(9.5)
    .text(
      `OFFICIAL BOARDING PASS QR  |  SEAT ${txt(ticket.seat)}  |  ${passengerName.toUpperCase()}`,
      50,
      y + 8,
      { width: pageWidth - 28 }
    );

  const qrBoxSize = 162;
  const qrSize = 150;
  const qrX = doc.page.width - 36 - qrBoxSize - 14;
  const qrY = y + 30;
  doc.roundedRect(qrX, qrY, qrBoxSize, qrBoxSize, 6).fillAndStroke('#FFFFFF', '#CBD5E1');
  doc.image(qrPng, qrX + (qrBoxSize - qrSize) / 2, qrY + (qrBoxSize - qrSize) / 2, {
    fit: [qrSize, qrSize],
  });

  const leftColWidth = qrX - 56;
  doc.fillColor('#0F172A').font(fontBold).fontSize(10.5);
  doc.text(`Present This QR Pass at Boarding`, 50, y + 38, { width: leftColWidth });

  doc.font(fontRegular).fontSize(8.8).fillColor('#334155');
  doc.text(`- Ticket Reference: ${txt(ticket.ticketId)}`, 50, y + 58, { width: leftColWidth });
  doc.text(`- Assigned Seat: ${txt(ticket.seat)} (${txt(leg.busNumber)})`, 50, y + 74, {
    width: leftColWidth,
  });
  doc.text(
    `- Valid Date & Departure: ${fmtDate(leg.departureTime)} at ${fmtTime(leg.departureTime)}`,
    50,
    y + 90,
    { width: leftColWidth }
  );
  doc.text(
    `- Valid Boarding Point: ${boardingLabel}`,
    50,
    y + 106,
    { width: leftColWidth }
  );

  if (ticketStatus === 'ONBOARDED') {
    doc
      .font(fontBold)
      .fillColor('#16A34A')
      .fontSize(9)
      .text(
        `ONBOARDED - Checked in at ${fmtTime(ticket.checkedInAt)}${
          ticket.checkInLocation ? ` (${txt(ticket.checkInLocation)})` : ''
        }`,
        50,
        y + 132,
        { width: leftColWidth }
      );
  } else {
    doc
      .font(fontBold)
      .fillColor(statusColor)
      .fontSize(8.5)
      .text(
        ticketStatus === 'CANCELLED' || ticketStatus === 'REJECTED'
          ? `TICKET ${ticketStatus} - NOT VALID FOR BOARDING`
          : 'SINGLE-SCAN SECURITY: Valid for one-time boarding verification only.',
        50,
        y + 132,
        { width: leftColWidth }
      );
  }

  doc
    .font(fontRegular)
    .fontSize(7.8)
    .fillColor('#64748B')
    .text(
      `PNR ${txt(booking.pnr)} | Scan verified by SafarGo Bus Captain`,
      50,
      y + 162,
      { width: leftColWidth }
    );

  // 6. Terms & Contact Information Footer
  doc.roundedRect(36, 706, pageWidth, 88, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
  doc
    .fillColor('#0F172A')
    .font(fontBold)
    .fontSize(8.2)
    .text('IMPORTANT TRAVEL TERMS & CONTACT INFORMATION', 48, 714);
  doc
    .fillColor('#475569')
    .font(fontRegular)
    .fontSize(7.6)
    .text(
      '1. Please arrive at your selected boarding point at least 15 minutes prior to scheduled departure and carry a valid government photo ID matching the passenger name above.\n' +
        '2. This PDF ticket is exclusively valid for the passenger and seat number printed above. Duplicate scans are automatically rejected at boarding.\n' +
        '3. Cancellations made 24+ hours before departure qualify for free cancellation; refunds require SafarGo Admin approval before payout.\n' +
        '4. 24x7 SafarGo Passenger Care: support@safargo.in | +91 40 4800 0190 | SafarGo Mobility Pvt. Ltd.',
      48,
      728,
      { width: pageWidth - 24, lineGap: 2 }
    );

  doc.end();
  return {
    buffer: await done,
    filename: `SafarGo-Ticket-${txt(booking.pnr)}-Seat-${txt(ticket.seat)}.pdf`,
    seat: ticket.seat,
    ticketId: ticket.ticketId,
  };
}

export async function generateOperatorStatementPdf(input: {
  operatorName: string;
  operatorCode: string;
  currency: string;
  generatedAt: string;
  moneySummary: {
    grossTicketSales: number;
    commissionRatePct: number;
    safarGoCommission: number;
    refundDeductions: number;
    penalties: number;
    operatorNetEarnings: number;
    alreadyPaid: number;
    remainingPayable: number;
  };
  rows: {
    dateTime: string;
    transactionId: string;
    eventType: string;
    tripLabel: string;
    grossAmount: number;
    commissionAmount: number;
    refundAmount: number;
    netOperatorAmount: number;
    amountPaid: number;
    status: string;
    remainingBalanceAfter: number;
  }[];
}): Promise<{ buffer: Buffer; filename: string }> {
  const fonts = resolveSystemFonts();
  const fontRegular = fonts.regular;
  const fontBold = fonts.bold;
  const txt = (v: unknown) => pdfText(v, fonts.hasUnicodeTtf);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    info: {
      Title: `SafarGo Payment Statement - ${txt(input.operatorName)}`,
      Author: 'SafarGo Finance Engine',
    },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageWidth = doc.page.width - 72;
  doc.rect(0, 0, doc.page.width, 82).fill('#0F172A');
  doc
    .fillColor('#FFFFFF')
    .font(fontBold)
    .fontSize(20)
    .text('SafarGo Operator Payment Statement', 36, 22);
  doc
    .fillColor('#94A3B8')
    .font(fontRegular)
    .fontSize(10)
    .text(
      `${txt(input.operatorName)} (${txt(input.operatorCode)}) | Currency: ${txt(input.currency)} | Generated ${txt(fmtDate(input.generatedAt))}`,
      36,
      50
    );

  let y = 98;
  doc.roundedRect(36, y, pageWidth, 88, 6).fillAndStroke('#F8FAFC', '#CBD5E1');
  const m = input.moneySummary;
  const cur = txt(input.currency);
  const kpis: [string, string][] = [
    ['Gross Ticket Sales', `${cur} ${m.grossTicketSales.toLocaleString()}`],
    [`Platform Commission (${m.commissionRatePct}%)`, `- ${cur} ${m.safarGoCommission.toLocaleString()}`],
    ['Refunds / Penalties', `${cur} ${(m.refundDeductions + m.penalties).toLocaleString()}`],
    ['Operator Net Earnings', `${cur} ${m.operatorNetEarnings.toLocaleString()}`],
    ['Already Paid Out', `${cur} ${m.alreadyPaid.toLocaleString()}`],
    ['Remaining Payable Balance', `${cur} ${m.remainingPayable.toLocaleString()}`],
  ];
  kpis.forEach(([label, val], idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const kx = 48 + col * (pageWidth / 3);
    const ky = y + 12 + row * 38;
    doc.fillColor('#64748B').font(fontRegular).fontSize(8).text(label, kx, ky);
    doc
      .fillColor(idx === 5 ? '#0F766E' : '#0F172A')
      .font(fontBold)
      .fontSize(11)
      .text(val, kx, ky + 12);
  });

  y += 106;
  doc
    .fillColor('#0F172A')
    .font(fontBold)
    .fontSize(11)
    .text(`Transaction & Settlement Ledger (${input.rows.length} entries)`, 36, y);
  y += 18;

  // Table header
  doc.rect(36, y, pageWidth, 22).fill('#0F766E');
  doc.fillColor('#FFFFFF').font(fontBold).fontSize(7.5);
  doc.text('DATE', 42, y + 7, { width: 64 });
  doc.text('TXN / TYPE', 108, y + 7, { width: 92 });
  doc.text('TRIP / ROUTE', 202, y + 7, { width: 120 });
  doc.text('NET EARN', 324, y + 7, { width: 58, align: 'right' });
  doc.text('PAID', 384, y + 7, { width: 54, align: 'right' });
  doc.text('BAL AFTER', 440, y + 7, { width: 62, align: 'right' });
  doc.text('STATUS', 506, y + 7, { width: 48, align: 'right' });
  y += 24;

  const maxRows = input.rows.slice(0, 60);
  for (let i = 0; i < maxRows.length; i++) {
    if (y > 760) {
      doc.addPage();
      y = 40;
    }
    const r = maxRows[i];
    if (i % 2 === 1) {
      doc.rect(36, y, pageWidth, 22).fill('#F8FAFC');
    }
    doc.fillColor('#0F172A').font(fontRegular).fontSize(7.2);
    doc.text(txt(new Date(r.dateTime).toLocaleDateString('en-IN')), 42, y + 6, { width: 64 });
    doc.text(`${txt(r.transactionId).slice(0, 12)}\n${txt(r.eventType)}`, 108, y + 2, { width: 92 });
    doc.text(txt(r.tripLabel).slice(0, 28), 202, y + 6, { width: 120 });
    doc.text(`${r.netOperatorAmount >= 0 ? '+' : ''}${r.netOperatorAmount}`, 324, y + 6, {
      width: 58,
      align: 'right',
    });
    doc.text(`${r.amountPaid}`, 384, y + 6, { width: 54, align: 'right' });
    doc.text(`${r.remainingBalanceAfter}`, 440, y + 6, { width: 62, align: 'right' });
    doc.text(txt(r.status).toUpperCase(), 506, y + 6, { width: 48, align: 'right' });
    y += 22;
  }

  doc.end();
  return {
    buffer: await done,
    filename: `SafarGo-Statement-${txt(input.operatorCode || 'Operator')}-${new Date()
      .toISOString()
      .slice(0, 10)}.pdf`,
  };
}
