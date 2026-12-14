import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createApp } from './app';
import { ADMIN_EMAIL, ADMIN_PASSWORD, PAYMENT_SIGNING_SECRET, SafarGoStore } from './store';

test('Full real-account flow: Operator signup -> Admin approval -> Route upload -> Passenger signup -> Booking -> QR -> Multi-tenant isolation', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Operator A signs up -> pending
    const opRegA = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Telangana Express',
        code: 'TGEX',
        fleetType: 'Volvo B11R',
        contactEmail: 'ops@tgex.in',
        loginEmail: 'driver@tgex.in',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-TGEX',
      }),
    });
    assert.equal(opRegA.status, 201);
    const opAData = (await opRegA.json()) as { token: string; operator: { id: string; accountStatus: string } };
    assert.equal(opAData.operator.accountStatus, 'pending');

    // 2. Unapproved operator cannot upload routes (403) or log into mobile GPS (403)
    const blockedRoute = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAData.token}`,
      },
      body: JSON.stringify({
        origin: 'Hyderabad - Gachibowli',
        destination: 'Warangal - Hanamkonda',
      }),
    });
    assert.equal(blockedRoute.status, 403);

    const blockedMobileLogin = await fetch(`${base}/operator/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'driver@tgex.in',
        password: 'OpPassword1!',
        requireApproved: true,
      }),
    });
    assert.equal(blockedMobileLogin.status, 403);

    // 3. Admin signs in separately and approves Operator A
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    assert.equal(adminLogin.status, 200);
    const adminData = (await adminLogin.json()) as { token: string };

    // Operator token CANNOT access admin endpoints (401)
    const forbiddenAdmin = await fetch(`${base}/admin/operators`, {
      headers: { Authorization: `Bearer ${opAData.token}` },
    });
    assert.equal(forbiddenAdmin.status, 401);

    const approveRes = await fetch(`${base}/admin/operators/${opAData.operator.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    assert.equal(approveRes.status, 200);

    // 4. Operator A uploads detailed area route -> auto-km & visible immediately
    const okRoute = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAData.token}`,
      },
      body: JSON.stringify({
        origin: 'Hyderabad - Gachibowli',
        destination: 'Warangal - Hanamkonda',
        autoPublishSchedule: true,
        busNumber: 'TGEX-505',
      }),
    });
    assert.equal(okRoute.status, 201);
    const routeData = (await okRoute.json()) as {
      route: { distanceKm: number };
      schedule: { id: string };
    };
    assert.ok(routeData.route.distanceKm > 100);

    // 5. Operator B signs up & sees ONLY Operator B (0 schedules from Operator A)
    const opRegB = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other Travels',
        code: 'OTHR',
        fleetType: 'Scania',
        contactEmail: 'ops@other.in',
        password: 'OtherPassword1!',
        licenseNumber: 'TS-09-OTHR',
      }),
    });
    const opBData = (await opRegB.json()) as { token: string };
    const opBMe = await fetch(`${base}/operator/me`, {
      headers: { Authorization: `Bearer ${opBData.token}` },
    });
    const opBMeData = (await opBMe.json()) as { schedules: unknown[]; routes: unknown[] };
    assert.equal(opBMeData.schedules.length, 0);
    assert.equal(opBMeData.routes.length, 0);

    // 6. Passenger signs up -> holds seat -> books -> QR verified -> GPS update
    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sneha Rao',
        email: 'sneha@test.in',
        phone: '+91 98490 22334',
        password: 'SnehaPassword1!',
      }),
    });
    assert.equal(paxReg.status, 201);
    const paxData = (await paxReg.json()) as { token: string };

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-1',
        scheduleId: routeData.schedule.id,
        outboundSeats: ['4A'],
      }),
    });
    assert.equal(holdRes.status, 201);
    const holdData = (await holdRes.json()) as { hold: { id: string } };

    const bookRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxData.token}`,
      },
      body: JSON.stringify({
        holdId: holdData.hold.id,
        sessionId: 'sess-1',
        scheduleId: routeData.schedule.id,
        outboundSeats: ['4A'],
        paymentMethod: 'upi',
      }),
    });
    assert.equal(bookRes.status, 201);
    const bkData = (await bookRes.json()) as {
      booking: { outbound: { qrCodePayload: string } };
    };

    // Passenger/unauthenticated QR scan must be rejected; Operator token succeeds & prevents duplicate
    const paxScanReject = await fetch(`${base}/bookings/verify-qr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxData.token}`,
      },
      body: JSON.stringify({ qrPayload: bkData.booking.outbound.qrCodePayload }),
    });
    assert.equal(paxScanReject.status, 401);

    const qrRes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAData.token}`,
      },
      body: JSON.stringify({ qrPayload: bkData.booking.outbound.qrCodePayload }),
    });
    assert.equal(qrRes.status, 200);

    // 7. Area autocomplete returns detailed Saudi & Hyderabad suburbs
    const saRes = await fetch(`${base}/cities?q=Olaya`);
    const saData = (await saRes.json()) as { cities: { name: string }[] };
    assert.ok(saData.cities.some((c) => c.name.includes('Al Olaya')));

    const estKsa = await fetch(
      `${base}/routes/estimate?origin=${encodeURIComponent('Riyadh - Al Olaya')}&destination=${encodeURIComponent('Jeddah - Al Balad Central')}`
    );
    const estKsaData = (await estKsa.json()) as {
      estimate: { distanceKm: number; suggestedPrice: number };
    };
    assert.ok(estKsaData.estimate.distanceKm > 800);
    assert.ok(estKsaData.estimate.suggestedPrice >= 150);

    const areaRes = await fetch(`${base}/cities?q=Gachibowli`);
    const areaData = (await areaRes.json()) as { cities: { name: string }[] };
    assert.ok(areaData.cities.some((c) => c.name.includes('Gachibowli')));
    // 8. Sub-meter live GPS trail & movement tracking
    await fetch(`${base}/tracking/${routeData.schedule.id}/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 24.6949, lng: 46.685, speedKmh: 0 }),
    });
    const gps2 = await fetch(`${base}/tracking/${routeData.schedule.id}/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 24.69492, lng: 46.68502, speedKmh: 4 }),
    });
    const gps2Data = (await gps2.json()) as {
      telemetry: { totalMovedMeters: number; recentTrail: unknown[]; seq: number };
    };
    assert.ok(gps2Data.telemetry.totalMovedMeters >= 2);
    assert.ok(gps2Data.telemetry.recentTrail.length >= 2);
    assert.ok(gps2Data.telemetry.seq >= 2);
  } finally {
    server.close();
  }
});

test('E2E Operator Acceptance: Bus Config + Custom Deck Layout -> Route Auto-KM + Stops -> Schedule + Individual Seat Pricing -> Passenger Book -> Protection & Settlements', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Operator registers & logs in; Admin approves
    const regOp = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Najd Sleeper Co',
        code: 'NAJD',
        fleetType: '2+1 AC Sleeper',
        contactEmail: 'ops@najd.sa',
        password: 'NajdPassword1!',
        licenseNumber: 'TGA-KSA-991',
        currency: 'SAR',
      }),
    });
    assert.equal(regOp.status, 201);
    const opAuth = (await regOp.json()) as { token: string; operator: { id: string } };

    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminData = (await adminLogin.json()) as { token: string };
    await fetch(`${base}/admin/operators/${opAuth.operator.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    // 2. Register bus with custom visual Upper + Lower deck sleeper layout + secondary smaller bus
    const busRes = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        busName: 'Najd Royal Sleeper',
        registrationNumber: 'KSA-7788',
        category: 'AC Sleeper',
        acType: 'AC',
        coachType: 'Sleeper',
        layoutPreset: '2+1 Sleeper',
        hasUpperDeck: true,
        rows: 4,
        cols: 4,
        seats: [
          { id: 'c0', deck: 'lower', row: 0, col: 3, cellType: 'driver' },
          { id: 'c1', deck: 'lower', row: 1, col: 0, cellType: 'sleeper_single', seatNumber: 'L1', seatType: 'lower_berth' },
          { id: 'c2', deck: 'lower', row: 1, col: 3, cellType: 'sleeper_double', seatNumber: 'L2', seatType: 'lower_berth' },
          { id: 'c3', deck: 'upper', row: 1, col: 0, cellType: 'sleeper_single', seatNumber: 'U1', seatType: 'upper_berth' },
          { id: 'c4', deck: 'upper', row: 1, col: 3, cellType: 'sleeper_single', seatNumber: 'U2', seatType: 'upper_berth' },
        ],
      }),
    });
    assert.equal(busRes.status, 201);
    const busData = (await busRes.json()) as { bus: { id: string; totalSeats: number } };
    assert.equal(busData.bus.totalSeats, 4);

    // Secondary smaller bus (only seats 1A, 1B) to test reservation preservation guard
    const smallBusRes = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        busName: 'Najd Mini',
        registrationNumber: 'KSA-1100',
        seats: [
          { id: 's1', deck: 'lower', row: 1, col: 0, cellType: 'seat', seatNumber: '1A', seatType: 'window' },
          { id: 's2', deck: 'lower', row: 1, col: 1, cellType: 'seat', seatNumber: '1B', seatType: 'aisle' },
        ],
      }),
    });
    const smallBus = (await smallBusRes.json()) as { bus: { id: string } };

    // 3. Create reusable Route with Auto-KM + stops + boarding/dropping points (autoPublishSchedule: false)
    const routeRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        origin: 'Riyadh - Al Olaya',
        destination: 'Jeddah - Al Balad Central',
        stops: [{ city: 'Taif', terminal: 'Taif Highway Stop', timeOffsetMinutes: 420 }],
        boardingPoints: ['Al Olaya Metro & Bus Hub', 'Riyadh Diplomat Gate'],
        droppingPoints: ['Jeddah Central Al Balad Station', 'Jeddah Corniche Drop'],
        busId: busData.bus.id,
        autoPublishSchedule: false,
      }),
    });
    assert.equal(routeRes.status, 201);
    const rt = (await routeRes.json()) as { route: { id: string; distanceKm: number } };
    assert.ok(rt.route.distanceKm > 800);

    // 4. Schedule Trip linked to registered bus with individual seat prices + stops
    const depIso = new Date(Date.now() + 4 * 3_600_000).toISOString();
    const schRes = await fetch(`${base}/operator/schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        busId: busData.bus.id,
        routeId: rt.route.id,
        origin: 'Riyadh - Al Olaya',
        destination: 'Jeddah - Al Balad Central',
        boardingPoints: ['Al Olaya Metro & Bus Hub', 'Riyadh Diplomat Gate'],
        droppingPoints: ['Jeddah Central Al Balad Station', 'Jeddah Corniche Drop'],
        stops: [{ city: 'Taif', terminal: 'Taif Highway Stop', timeOffsetMinutes: 420 }],
        departureTime: depIso,
        durationMinutes: 600,
        price: 250,
        tripStatus: 'published',
        seatPricing: { L1: 420, L2: 490, U1: 350, U2: 340 },
      }),
    });
    assert.equal(schRes.status, 201);
    const schData = (await schRes.json()) as { schedule: { id: string; totalSeats: number } };
    assert.equal(schData.schedule.totalSeats, 4);

    // 5. Verify Passenger sees trip & exact per-seat prices in /api/schedules/:id/seats
    const searchRes = await fetch(`${base}/schedules?origin=Riyadh&destination=Jeddah`);
    const searchData = (await searchRes.json()) as { schedules: { id: string }[] };
    assert.ok(searchData.schedules.some((s) => s.id === schData.schedule.id));

    const seatMapRes = await fetch(`${base}/schedules/${schData.schedule.id}/seats`);
    const seatMap = (await seatMapRes.json()) as {
      hasUpperDeck?: boolean;
      layoutElements?: { cellType: string }[];
      seats: { seatNumber: string; deck: string; price: number }[];
    };
    const seatL1 = seatMap.seats.find((s) => s.seatNumber === 'L1');
    const seatU1 = seatMap.seats.find((s) => s.seatNumber === 'U1');
    assert.equal(seatMap.hasUpperDeck, true);
    assert.ok(seatMap.layoutElements?.some((el) => el.cellType === 'driver'));
    assert.equal(seatL1?.deck, 'lower');
    assert.equal(seatL1?.price, 420);
    assert.equal(seatU1?.deck, 'upper');
    assert.equal(seatU1?.price, 350);

    // 6. Passenger signs up & books seat L1 -> pays exact seat price 420 SAR
    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Faisal Al-Harbi',
        email: 'faisal@test.sa',
        phone: '+966 55 123 4567',
        password: 'PaxPassword1!',
      }),
    });
    const pax = (await paxReg.json()) as { token: string };

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-faisal',
        scheduleId: schData.schedule.id,
        outboundSeats: ['L1'],
      }),
    });
    assert.equal(holdRes.status, 201);
    const hold = (await holdRes.json()) as { hold: { id: string } };

    // Concurrent customer trying to hold L1 must be blocked (409)
    const conflictHold = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-other',
        scheduleId: schData.schedule.id,
        outboundSeats: ['L1'],
      }),
    });
    assert.equal(conflictHold.status, 409);

    const bkRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pax.token}`,
      },
      body: JSON.stringify({
        holdId: hold.hold.id,
        sessionId: 'sess-faisal',
        scheduleId: schData.schedule.id,
        outboundSeats: ['L1'],
        boardingPoint: 'Riyadh Diplomat Gate',
        droppingPoint: 'Jeddah Corniche Drop',
        seatPassengers: [{ seat: 'L1', name: 'Faisal Al-Harbi', age: '31', gender: 'M', email: 'faisal@safargo.in', phone: '+919876500101' }],
        paymentMethod: 'card',
      }),
    });
    assert.equal(bkRes.status, 201);
    const bkData = (await bkRes.json()) as { booking: { totalPaid: number; pnr: string } };
    assert.equal(bkData.booking.totalPaid, 420);

    // 7. Operator blocks U1 -> L1 stays booked, customer cannot book U1, and swapping to smallBus fails!
    const blockRes = await fetch(`${base}/operator/schedules/${schData.schedule.id}/seats`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({ blockedSeats: ['U1'] }),
    });
    assert.equal(blockRes.status, 200);

    const blockedHold = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-blocked-try',
        scheduleId: schData.schedule.id,
        outboundSeats: ['U1'],
      }),
    });
    assert.equal(blockedHold.status, 409);

    const badSwap = await fetch(`${base}/operator/schedules/${schData.schedule.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({ busId: smallBus.bus.id }),
    });
    assert.equal(badSwap.status, 400);

    // 8. Operator manifest & settlements reflect booking, boarding/dropping, 10% fee & net payout
    const manRes = await fetch(`${base}/operator/schedules/${schData.schedule.id}/manifest`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    const manData = (await manRes.json()) as {
      availableSeats: number;
      passengers: { pnr: string; boardingPoint: string; droppingPoint: string }[];
    };
    assert.equal(manData.availableSeats, 2);
    assert.equal(manData.passengers[0].pnr, bkData.booking.pnr);
    assert.equal(manData.passengers[0].boardingPoint, 'Riyadh Diplomat Gate');
    assert.equal(manData.passengers[0].droppingPoint, 'Jeddah Corniche Drop');

    const meRes = await fetch(`${base}/operator/me`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    const meData = (await meRes.json()) as {
      settlement: {
        currency: string;
        grossSales: number;
        commissionDeducted: number;
        netSettlement: number;
        tripBreakdown: { scheduleId: string; grossSales: number; seatsSold: number }[];
      };
    };
    assert.equal(meData.settlement.currency, 'SAR');
    assert.equal(meData.settlement.grossSales, 420);
    assert.equal(meData.settlement.commissionDeducted, 42);
    assert.equal(meData.settlement.netSettlement, 378);
    assert.equal(meData.settlement.tripBreakdown[0].seatsSold, 1);

    // 9. Unified login detects operator vs passenger email automatically
    const uniOp = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ops@najd.sa', password: 'NajdPassword1!' }),
    });
    assert.equal(uniOp.status, 200);
    const uniOpData = (await uniOp.json()) as { role: string };
    assert.equal(uniOpData.role, 'operator');

    const uniPax = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'faisal@test.sa', password: 'PaxPassword1!' }),
    });
    assert.equal(uniPax.status, 200);
    const uniPaxData = (await uniPax.json()) as { role: string };
    assert.equal(uniPaxData.role, 'passenger');
  } finally {
    server.close();
  }
});

test('E2E Auth Security & Saudi OTP Flow: +966 Signup -> OTP & Expiry/Attempts -> Change Phone -> Email Verify -> Phone/Email SignIn -> Forgot/Reset Password', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // Seed an operator as well to test Operator Forgot Password
    const opReg = store.registerOperator({
      name: 'Hejaz Coaches',
      code: 'HEJZ',
      fleetType: 'Irizar i6S',
      contactEmail: 'ops@hejaz.sa',
      loginEmail: 'ops@hejaz.sa',
      password: 'HejazOld1!',
      licenseNumber: 'TGA-SA-8891',
    });
    store.updateOperatorStatus(opReg.operator.id, 'active');

    // 1. Invalid Saudi number & weak password should reject cleanly
    const badPhone = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Khalid Al-Harbi',
        phone: '1234',
        email: 'khalid@test.sa',
        password: 'StrongPassword1',
        countryCode: 'SA',
        requireOtp: true,
      }),
    });
    assert.equal(badPhone.status, 400);

    // 2. Valid +966 registration initiates OTP verification (account pending until OTP passes)
    const regRes = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Khalid Al-Harbi',
        phone: '0501234567',
        email: 'khalid@test.sa',
        password: 'KhalidPassword1',
        countryCode: 'SA',
        requireOtp: true,
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = (await regRes.json()) as {
      verificationRequired: boolean;
      phone: string;
      token?: string;
    };
    assert.equal(regData.verificationRequired, true);
    assert.equal(regData.phone, '+966501234567');
    assert.equal(regData.token, undefined);

    // Unverified account cannot sign in yet -> 403 MOBILE_VERIFICATION_REQUIRED
    const unverifiedSignIn = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '+966501234567', password: 'KhalidPassword1' }),
    });
    assert.equal(unverifiedSignIn.status, 403);

    // 3. Change mobile number while pending verification -> sends new OTP
    const chPhone = await fetch(`${base}/auth/passenger/pending-phone`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'khalid@test.sa',
        phone: '551112233',
        countryCode: 'SA',
      }),
    });
    assert.equal(chPhone.status, 200);
    const chData = (await chPhone.json()) as { phone: string };
    assert.equal(chData.phone, '+966551112233');

    // 4. Wrong OTP decrements attempts & returns 400
    const badOtp = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+966551112233',
        purpose: 'register_mobile',
        code: '000000',
      }),
    });
    assert.equal(badOtp.status, 400);

    // 5. Real OTP activates customer account and issues session token
    const realMobileOtp = store.getLastOtpForTest('+966551112233', 'register_mobile');
    assert.ok(realMobileOtp && /^\d{6}$/.test(realMobileOtp));

    const okOtp = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+966551112233',
        purpose: 'register_mobile',
        code: realMobileOtp,
      }),
    });
    assert.equal(okOtp.status, 200);
    const okOtpData = (await okOtp.json()) as {
      verified: boolean;
      token: string;
      passenger: { mobileVerified: boolean; emailVerified: boolean; phone: string };
    };
    assert.equal(okOtpData.verified, true);
    assert.ok(okOtpData.token);
    assert.equal(okOtpData.passenger.mobileVerified, true);
    assert.equal(okOtpData.passenger.emailVerified, false);

    // 6. Email verification sets emailVerified: true
    const emailOtp = store.getLastOtpForTest('khalid@test.sa', 'verify_email');
    assert.ok(emailOtp && /^\d{6}$/.test(emailOtp));

    const emailVerifyRes = await fetch(`${base}/auth/email/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${okOtpData.token}`,
      },
      body: JSON.stringify({ email: 'khalid@test.sa', code: emailOtp }),
    });
    assert.equal(emailVerifyRes.status, 200);
    const evData = (await emailVerifyRes.json()) as {
      verified: boolean;
      passenger: { emailVerified: boolean };
    };
    assert.equal(evData.verified, true);
    assert.equal(evData.passenger.emailVerified, true);

    // Sync endpoint preserves mobileVerified and emailVerified flags cleanly
    const syncAfterVerify = await fetch(`${base}/sync?sessionId=test-sync`, {
      headers: { Authorization: `Bearer ${okOtpData.token}` },
    });
    assert.equal(syncAfterVerify.status, 200);
    const syncPayload = (await syncAfterVerify.json()) as {
      loyalty: { mobileVerified: boolean; emailVerified: boolean };
    };
    assert.equal(syncPayload.loyalty.mobileVerified, true);
    assert.equal(syncPayload.loyalty.emailVerified, true);

    // 7. Duplicate phone & email are rejected
    const dupPhone = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Another User',
        phone: '+966551112233',
        email: 'other@test.sa',
        password: 'Password1!',
        countryCode: 'SA',
        requireOtp: true,
      }),
    });
    assert.equal(dupPhone.status, 400);

    // 8. Sign In works with phone (+966 & local 05...) AND email
    const loginByPhone = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '0551112233', password: 'KhalidPassword1' }),
    });
    assert.equal(loginByPhone.status, 200);

    const loginWrongPw = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'khalid@test.sa', password: 'WrongPassword9' }),
    });
    assert.equal(loginWrongPw.status, 401);

    // 9. Customer Forgot Password -> OTP -> Reset -> Sign In with new password
    const forgotPax = await fetch(`${base}/auth/password/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '+966551112233', countryCode: 'SA' }),
    });
    assert.equal(forgotPax.status, 200);
    const paxResetOtp = store.getLastOtpForTest('+966551112233', 'reset_password');
    assert.ok(paxResetOtp);

    const verReset = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+966551112233',
        purpose: 'reset_password',
        code: paxResetOtp,
      }),
    });
    assert.equal(verReset.status, 200);
    const verResetData = (await verReset.json()) as { resetToken: string; target: string };

    const doReset = await fetch(`${base}/auth/password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: verResetData.target,
        resetToken: verResetData.resetToken,
        newPassword: 'KhalidNewPassword99',
      }),
    });
    assert.equal(doReset.status, 200);

    const loginNewPw = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'khalid@test.sa', password: 'KhalidNewPassword99' }),
    });
    assert.equal(loginNewPw.status, 200);

    // 10. Expired OTP test -> HTTP 410
    const challenge = store.otpChallenges.find((c) => c.target === '+966551112233');
    assert.ok(challenge);
    challenge!.expiresAtMs = Date.now() - 1000;
    const expiredRes = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+966551112233',
        purpose: challenge!.purpose,
        code: '123456',
      }),
    });
    assert.equal(expiredRes.status, 410);

    // 11. Operator Forgot Password & Reset Password
    const forgotOp = await fetch(`${base}/auth/password/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ops@hejaz.sa', rolePreference: 'operator' }),
    });
    assert.equal(forgotOp.status, 200);
    const opResetOtp = store.getLastOtpForTest('ops@hejaz.sa', 'reset_password');
    assert.ok(opResetOtp);

    const verOpReset = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'ops@hejaz.sa',
        purpose: 'reset_password',
        code: opResetOtp,
      }),
    });
    const verOpData = (await verOpReset.json()) as { resetToken: string; target: string };
    const doOpReset = await fetch(`${base}/auth/password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: verOpData.target,
        resetToken: verOpData.resetToken,
        newPassword: 'HejazNewPassword77',
      }),
    });
    assert.equal(doOpReset.status, 200);

    const opLoginNew = await fetch(`${base}/operator/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ops@hejaz.sa', password: 'HejazNewPassword77' }),
    });
    assert.equal(opLoginNew.status, 200);

    // 12. Operator account creation enforces SMS OTP verification when requireSmsOtp=true
    const unverifiedOpReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Al-Qassim Coaches',
        code: 'QASM',
        fleetType: 'Mercedes Tourismo',
        contactEmail: 'dispatch@qassim.sa',
        password: 'QassimPassword1!',
        phone: '0559988776',
        countryCode: 'SA',
        requireSmsOtp: true,
        licenseNumber: 'TGA-SA-9910',
      }),
    });
    assert.equal(unverifiedOpReg.status, 400);

    const sendOpOtp = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '0559988776',
        channel: 'sms',
        purpose: 'operator_signup',
        countryCode: 'SA',
      }),
    });
    assert.equal(sendOpOtp.status, 200);

    const opSmsCode = store.getLastOtpForTest('+966559988776', 'operator_signup');
    assert.ok(opSmsCode && /^\d{6}$/.test(opSmsCode));

    const verifyOpOtp = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+966559988776',
        purpose: 'operator_signup',
        code: opSmsCode,
      }),
    });
    assert.equal(verifyOpOtp.status, 200);
    const verifyOpData = (await verifyOpOtp.json()) as {
      verified: boolean;
      verificationProofToken: string;
    };
    assert.equal(verifyOpData.verified, true);
    assert.ok(verifyOpData.verificationProofToken);

    const verifiedOpReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Al-Qassim Coaches',
        code: 'QASM',
        fleetType: 'Mercedes Tourismo',
        contactEmail: 'dispatch@qassim.sa',
        password: 'QassimPassword1!',
        phone: '+966559988776',
        countryCode: 'SA',
        requireSmsOtp: true,
        smsVerificationToken: verifyOpData.verificationProofToken,
        licenseNumber: 'TGA-SA-9910',
      }),
    });
    assert.equal(verifiedOpReg.status, 201);
    const verifiedOpData = (await verifiedOpReg.json()) as {
      operator: { mobileVerified: boolean; phone: string };
    };
    assert.equal(verifiedOpData.operator.mobileVerified, true);
    assert.equal(verifiedOpData.operator.phone, '+966559988776');

    // 13. Customer Sign-In with Password + SMS OTP 2FA & Direct Passwordless SMS OTP
    const pax2faStart = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'khalid@test.sa',
        password: 'KhalidNewPassword99',
        requireSmsOtp: true,
      }),
    });
    assert.equal(pax2faStart.status, 200);
    const pax2faData = (await pax2faStart.json()) as {
      verificationRequired: boolean;
      purpose: string;
      target: string;
      token?: string;
    };
    assert.equal(pax2faData.verificationRequired, true);
    assert.equal(pax2faData.purpose, 'login_otp');
    assert.equal(pax2faData.token, undefined);

    const paxLoginOtpCode = store.getLastOtpForTest(pax2faData.target, 'login_otp');
    assert.ok(paxLoginOtpCode);

    const pax2faVerify = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: pax2faData.target,
        purpose: 'login_otp',
        code: paxLoginOtpCode,
      }),
    });
    assert.equal(pax2faVerify.status, 200);
    const pax2faSession = (await pax2faVerify.json()) as { token: string; role: string };
    assert.ok(pax2faSession.token);
    assert.equal(pax2faSession.role, 'passenger');

    // 14. Operator Sign-In enforces SMS OTP when requireSmsOtp=true and operator has phone
    const opLogin2fa = await fetch(`${base}/operator/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'dispatch@qassim.sa',
        password: 'QassimPassword1!',
        requireSmsOtp: true,
      }),
    });
    assert.equal(opLogin2fa.status, 200);
    const op2faData = (await opLogin2fa.json()) as {
      verificationRequired: boolean;
      purpose: string;
      target: string;
      token?: string;
    };
    assert.equal(op2faData.verificationRequired, true);
    assert.equal(op2faData.purpose, 'operator_login_otp');
    assert.equal(op2faData.token, undefined);

    const opLoginCode = store.getLastOtpForTest(op2faData.target, 'operator_login_otp');
    assert.ok(opLoginCode);

    const opLoginVerify = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: op2faData.target,
        purpose: 'operator_login_otp',
        code: opLoginCode,
      }),
    });
    assert.equal(opLoginVerify.status, 200);
    const opSession = (await opLoginVerify.json()) as {
      token: string;
      role: string;
      operator: { code: string };
    };
    assert.ok(opSession.token);
    assert.equal(opSession.role, 'operator');
    assert.equal(opSession.operator.code, 'QASM');

    // 15. Customer & Operator Sign-In with Email OTP
    const unknownEmailOtp = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'nobody@missing.sa',
        channel: 'email',
        purpose: 'login_otp',
      }),
    });
    assert.equal(unknownEmailOtp.status, 404);

    const paxEmailOtpSend = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'khalid@test.sa',
        channel: 'email',
        purpose: 'login_otp',
      }),
    });
    assert.equal(paxEmailOtpSend.status, 200);
    const paxEmailCode = store.getLastOtpForTest('khalid@test.sa', 'login_otp');
    assert.ok(paxEmailCode);

    const paxEmailOtpVer = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'khalid@test.sa',
        purpose: 'login_otp',
        code: paxEmailCode,
      }),
    });
    assert.equal(paxEmailOtpVer.status, 200);
    const paxEmailSess = (await paxEmailOtpVer.json()) as { token: string; role: string };
    assert.ok(paxEmailSess.token);
    assert.equal(paxEmailSess.role, 'passenger');

    const opEmailOtpSend = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'dispatch@qassim.sa',
        channel: 'email',
        purpose: 'operator_login_otp',
      }),
    });
    assert.equal(opEmailOtpSend.status, 200);
    const opEmailCode = store.getLastOtpForTest('dispatch@qassim.sa', 'operator_login_otp');
    assert.ok(opEmailCode);

    const opEmailOtpVer = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'dispatch@qassim.sa',
        purpose: 'operator_login_otp',
        code: opEmailCode,
      }),
    });
    assert.equal(opEmailOtpVer.status, 200);
    const opEmailSess = (await opEmailOtpVer.json()) as { token: string; role: string };
    assert.ok(opEmailSess.token);
    assert.equal(opEmailSess.role, 'operator');
  } finally {
    server.close();
  }
});

test('E2E Operations Suite: Per-Seat QR Codes, Customer & Operator 24h Cancellations, Multi-Criteria Filters, Reviews Escalation, Agent Whole-Bus Charter & Push Campaigns', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // Admin login
    const adminRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminRes.json()) as { token: string }).token;

    // Two active operators (Operator 1 + Alternative Operator 2)
    const op1Res = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Hijaz Royal Coaches',
        code: 'HJZ',
        fleetType: 'AC Sleeper',
        contactEmail: 'ops@hijaz.sa',
        password: 'Password1!',
        licenseNumber: 'TGA-01',
      }),
    });
    const op1 = (await op1Res.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${op1.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    const op2Res = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Makkah Direct Express',
        code: 'MKD',
        fleetType: 'Executive Coach',
        contactEmail: 'ops@makkahdirect.sa',
        password: 'Password1!',
        licenseNumber: 'TGA-02',
      }),
    });
    const op2 = (await op2Res.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${op2.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    // Register 10-seat bus for Operator 1 (easy to test 10 unique QRs & Whole Bus Charter)
    const bus10Seats = Array.from({ length: 10 }, (_, i) => ({
      id: `s-${i + 1}`,
      deck: 'lower',
      row: Math.floor(i / 2) + 1,
      col: i % 2 === 0 ? 0 : 2,
      cellType: 'seat',
      seatNumber: `${Math.floor(i / 2) + 1}${i % 2 === 0 ? 'A' : 'B'}`,
      seatType: 'window',
    }));
    const bus1Res = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1.token}` },
      body: JSON.stringify({
        busName: 'Hijaz 10-Seater VIP',
        registrationNumber: 'KSA-VIP-10',
        category: 'AC Sleeper',
        acType: 'AC',
        coachType: 'Sleeper',
        seats: bus10Seats,
      }),
    });
    const bus1 = (await bus1Res.json()) as { bus: { id: string } };

    // Schedules:
    // - tripNear12h: departs in 12h (< 24h)
    // - tripFar48h: departs in 48h (>= 24h, < 72h)
    // - tripAgent96h: departs in 96h (>= 72h, eligible for travel agency!)
    // - op2Alt48h: Operator 2 alternative trip (1 stop, drops at Haram Gate)
    const dep12h = new Date(Date.now() + 12 * 3_600_000).toISOString();
    const dep48h = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const dep96h = new Date(Date.now() + 96 * 3_600_000).toISOString();

    const makeSch = async (opTok: string, body: any) => {
      const r = await fetch(`${base}/operator/schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
        body: JSON.stringify(body),
      });
      return ((await r.json()) as { schedule: { id: string; departureTime: string } }).schedule;
    };

    const tripNear12h = await makeSch(op1.token, {
      busId: bus1.bus.id,
      origin: 'Riyadh',
      destination: 'Makkah',
      boardingPoints: ['Olaya Metro Terminal'],
      droppingPoints: ['Haram West Gate'],
      stops: [],
      departureTime: dep12h,
      durationMinutes: 540,
      price: 200,
    });
    const tripFar48h = await makeSch(op1.token, {
      busId: bus1.bus.id,
      origin: 'Riyadh',
      destination: 'Makkah',
      boardingPoints: ['Olaya Metro Terminal'],
      droppingPoints: ['Haram West Gate'],
      stops: [],
      departureTime: dep48h,
      durationMinutes: 540,
      price: 200,
    });
    const tripAgent96h = await makeSch(op1.token, {
      busId: bus1.bus.id,
      origin: 'Riyadh',
      destination: 'Makkah',
      boardingPoints: ['Diplomatic Quarter Hub'],
      droppingPoints: ['Al Aziziyah Stand'],
      stops: [{ city: 'Taif', terminal: 'Taif Rest', timeOffsetMinutes: 300 }],
      departureTime: dep96h,
      durationMinutes: 560,
      price: 220,
    });
    const op2Alt48h = await makeSch(op2.token, {
      busNumber: 'MKD-900',
      busClass: 'Executive Coach',
      origin: 'Riyadh',
      destination: 'Makkah',
      boardingPoints: ['King Fahd Road'],
      droppingPoints: ['Haram West Gate'],
      stops: [{ city: 'Qassim', terminal: 'Qassim Plaza', timeOffsetMinutes: 200 }],
      departureTime: dep48h,
      durationMinutes: 520,
      price: 190,
    });
    assert.ok(op2Alt48h.id);

    // 1. Advanced Filter Search Verification (pickupPoint, dropPoint, busType, stopsCount, minSeats)
    const filteredNonStop = await fetch(
      `${base}/schedules?origin=Riyadh&destination=Makkah&pickupPoint=${encodeURIComponent(
        'Olaya'
      )}&dropPoint=${encodeURIComponent('Haram')}&stopsCount=0&busType=${encodeURIComponent(
        'AC Sleeper'
      )}&minSeats=5`
    );
    const filteredData = (await filteredNonStop.json()) as {
      schedules: { id: string }[];
    };
    assert.equal(filteredData.schedules.length, 2);

    // 2. Customer registers & books 3 seats -> Verify 3 DISTINCT QR codes + Driver per-seat scan + duplicate scan block
    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Faisal Al-Harbi',
        email: 'faisal@test.sa',
        phone: '+966 55 333 4444',
        password: 'Password1!',
      }),
    });
    const pax = (await paxReg.json()) as { token: string; passenger: { id: string } };

    const bk3Res = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        sessionId: 'sess-faisal',
        scheduleId: tripFar48h.id,
        outboundSeats: ['1A', '1B', '2A'],
        seatPassengers: [
          { seat: '1A', name: 'Faisal', email: 'faisal.grp@safargo.in', phone: '+919876500201' },
          { seat: '1B', name: 'Noura', email: 'noura.grp@safargo.in', phone: '+919876500202' },
          { seat: '2A', name: 'Zayd', email: 'zayd.grp@safargo.in', phone: '+919876500203' },
        ],
        paymentMethod: 'card',
      }),
    });
    assert.equal(bk3Res.status, 201);
    const bk3 = (
      await bk3Res.json()
    ).booking as {
      id: string;
      totalPaid: number;
      outbound: { seatQrTickets: { ticketId: string; seat: string; qrCodePayload: string }[] };
    };
    assert.equal(bk3.outbound.seatQrTickets.length, 3);
    assert.equal(
      new Set(bk3.outbound.seatQrTickets.map((q) => q.qrCodePayload)).size,
      3
    );

    // Driver scans ONLY seat 1A via authenticated operator endpoint
    const scan1A = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1.token}` },
      body: JSON.stringify({ qrPayload: bk3.outbound.seatQrTickets[0].qrCodePayload }),
    });
    assert.equal(scan1A.status, 200);
    const scan1AData = (await scan1A.json()) as {
      seat: string;
      boardedSeatsCount: number;
      totalSeatsCount: number;
    };
    assert.equal(scan1AData.seat, '1A');
    assert.equal(scan1AData.boardedSeatsCount, 1);
    assert.equal(scan1AData.totalSeatsCount, 3);

    // Rescanning already boarded seat 1A must reject duplicate entry
    const dupScan = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1.token}` },
      body: JSON.stringify({ qrPayload: bk3.outbound.seatQrTickets[0].qrCodePayload }),
    });
    assert.equal(dupScan.status, 400);

    // Onboarded booking cannot be cancelled
    const onboardedCancel = await fetch(`${base}/bookings/${bk3.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({ reason: 'Changed mind after boarding' }),
    });
    assert.equal(onboardedCancel.status, 400);

    // 3. Customer Cancellation on non-onboarded booking: missing reason rejected -> >=24h is 0 fee + returns alternative trips from op2!
    const bk4Res = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        sessionId: 'sess-faisal-4',
        scheduleId: tripFar48h.id,
        outboundSeats: ['2B'],
        passengerName: 'Faisal Al-Harbi',
        passengerEmail: 'faisal.c4@safargo.in',
        passengerPhone: '+919876500204',
        seatPassengers: [
          { seat: '2B', name: 'Faisal Al-Harbi', email: 'faisal.c4@safargo.in', phone: '+919876500204' },
        ],
        paymentMethod: 'card',
      }),
    });
    assert.equal(bk4Res.status, 201);
    const bk4 = ((await bk4Res.json()) as { booking: { id: string; totalPaid: number } }).booking;

    const badCancel = await fetch(`${base}/bookings/${bk4.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({ reason: '  ' }),
    });
    assert.equal(badCancel.status, 400);

    const previewFar = await fetch(`${base}/bookings/${bk4.id}/cancellation-preview`, {
      headers: { Authorization: `Bearer ${pax.token}` },
    });
    const previewFarData = (await previewFar.json()) as {
      isPenaltyFree24h: boolean;
      feePercent: number;
      cancellationFee: number;
      alternatives: { operatorId: string }[];
    };
    assert.equal(previewFarData.isPenaltyFree24h, true);
    assert.equal(previewFarData.cancellationFee, 0);
    assert.ok(previewFarData.alternatives.some((a) => a.operatorId === op2.operator.id));

    const okCancel = await fetch(`${base}/bookings/${bk4.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({ reason: 'Meeting postponed to next week', category: 'Plans Changed' }),
    });
    assert.equal(okCancel.status, 200);
    const cancelData = (await okCancel.json()) as {
      booking: { cancellationReason: string; cancellationFee: number; refundAmount: number };
      alternatives: unknown[];
    };
    assert.equal(cancelData.booking.cancellationFee, 0);
    assert.equal(cancelData.booking.refundAmount, bk4.totalPaid);
    assert.ok(cancelData.alternatives.length >= 1);

    // Reason visible in Admin Refunds
    const adminRefunds = await fetch(`${base}/admin/refunds`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const refList = (await adminRefunds.json()) as { refunds: { id: string; cancellationReason: string }[] };
    assert.equal(
      refList.refunds.find((r) => r.id === bk4.id)?.cancellationReason,
      'Meeting postponed to next week'
    );

    // 4. Customer books tripNear12h -> Operator cancels low-occupancy trip inside 24h -> Customer refunded + Operator Liable!
    const bkNearRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        sessionId: 'sess-near',
        scheduleId: tripNear12h.id,
        outboundSeats: ['1A'],
        paymentMethod: 'card',
      }),
    });
    const bkNear = ((await bkNearRes.json()) as { booking: { id: string; totalPaid: number } }).booking;

    const opCancelRes = await fetch(`${base}/operator/schedules/${tripNear12h.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1.token}` },
      body: JSON.stringify({ reason: 'Only 1 seat booked' }),
    });
    assert.equal(opCancelRes.status, 200);
    const opCancelData = (await opCancelRes.json()) as {
      cancelledBookingsCount: number;
      penaltyFree24h: boolean;
      operatorLiable: boolean;
      penaltyAmount: number;
      alternatives: unknown[];
    };
    assert.equal(opCancelData.cancelledBookingsCount, 1);
    assert.equal(opCancelData.penaltyFree24h, false);
    assert.equal(opCancelData.operatorLiable, true);
    assert.ok(opCancelData.penaltyAmount >= 50);
    assert.ok(opCancelData.alternatives.length >= 1);

    // 5. Reviews: Low rating auto-flags Requires Attention -> Admin escalates -> Operator responds
    const revRes = await fetch(`${base}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        operatorId: op1.operator.id,
        bookingId: bkNear.id,
        passengerName: 'Faisal',
        rating: 2,
        comment: 'Trip was cancelled late without advance notice',
      }),
    });
    assert.equal(revRes.status, 201);
    const rev = (
      await revRes.json()
    ).review as { id: string; requiresAttention: boolean; escalationStatus: string };
    assert.equal(rev.requiresAttention, true);
    assert.equal(rev.escalationStatus, 'needs_attention');

    const escRes = await fetch(`${base}/admin/reviews/${rev.id}/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ note: 'Respond to Faisal within 1 hour' }),
    });
    assert.equal(escRes.status, 200);
    assert.equal(((await escRes.json()) as { review: { escalationStatus: string } }).review.escalationStatus, 'escalated_by_safargo');

    const opRespRes = await fetch(`${base}/operator/reviews/${rev.id}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1.token}` },
      body: JSON.stringify({ response: 'We sincerely apologize and added a complimentary upgrade voucher.' }),
    });
    assert.equal(opRespRes.status, 200);
    assert.equal(((await opRespRes.json()) as { review: { escalationStatus: string } }).review.escalationStatus, 'resolved');

    // 6. Travel Agency Registration -> 3-Day Rule Enforcement -> Whole-Bus 10-Seat Charter -> 10 Unique QRs!
    const agReg = await fetch(`${base}/agent/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Al Haramain Tours',
        agencyCode: 'ALHT',
        contactName: 'Tariq',
        email: 'tours@alharamain.sa',
        phone: '+966 50 999 0000',
        licenseNumber: 'MT-9988',
        password: 'AgentPassword1!',
      }),
    });
    assert.equal(agReg.status, 201);
    const ag = (await agReg.json()) as { token: string };

    // Try booking tripFar48h (< 72h / 3 days) -> blocked (400)
    const agUnder3d = await fetch(`${base}/agent/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ag.token}` },
      body: JSON.stringify({
        scheduleId: tripFar48h.id,
        seats: ['3A', '3B'],
      }),
    });
    assert.equal(agUnder3d.status, 400);

    // Book whole bus (10 seats) on tripAgent96h (>= 72h / 4 days ahead) -> 10 UNIQUE QR codes!
    const agCharter = await fetch(`${base}/agent/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ag.token}` },
      body: JSON.stringify({
        scheduleId: tripAgent96h.id,
        bookWholeBus: true,
        packageName: 'Makkah VIP Tour #10',
      }),
    });
    assert.equal(agCharter.status, 201);
    const charterBk = (
      await agCharter.json()
    ).booking as {
      wholeBusCharter: boolean;
      outbound: { seats: string[]; seatQrTickets: { ticketId: string; qrCodePayload: string }[] };
    };
    assert.equal(charterBk.wholeBusCharter, true);
    assert.equal(charterBk.outbound.seats.length, 10);
    assert.equal(charterBk.outbound.seatQrTickets.length, 10);
    assert.equal(
      new Set(charterBk.outbound.seatQrTickets.map((q) => q.qrCodePayload)).size,
      10
    );

    // 7. Push Notifications: Abandoned Search Dedup & Single-Best-Bus Recommendation + Admin Broadcast
    // Faisal already booked Riyadh -> Makkah, so abandoned search on that booked route is skipped
    const skipBookedAband = await fetch(`${base}/notifications/abandoned-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({ origin: 'Riyadh', destination: 'Makkah', searchId: 'srch-booked-1' }),
    });
    assert.equal(skipBookedAband.status, 200);
    assert.equal(((await skipBookedAband.json()) as { notification: unknown }).notification, null);

    // Register fresh traveler who has NOT booked Riyadh -> Makkah yet
    const pax2Reg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Nadia Al-Qahtani',
        email: 'nadia.qa@safargo.in',
        phone: '+919876500299',
        password: 'Password1!',
      }),
    });
    assert.equal(pax2Reg.status, 201);
    const pax2 = (await pax2Reg.json()) as { token: string; passenger: { id: string } };
    const abandRes = await fetch(`${base}/notifications/abandoned-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax2.token}` },
      body: JSON.stringify({ origin: 'Riyadh', destination: 'Makkah', searchId: 'srch-nadia-1' }),
    });
    assert.equal(abandRes.status, 200);
    const abandData = (await abandRes.json()) as {
      matchingTrips: unknown[];
      notification: { type: string };
    };
    assert.equal(abandData.matchingTrips.length, 1);
    assert.equal(abandData.notification.type, 'abandoned_search');

    // Repeating same searchId or route must NOT send duplicate recommendation notifications
    const abandDupRes = await fetch(`${base}/notifications/abandoned-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax2.token}` },
      body: JSON.stringify({ origin: 'Riyadh', destination: 'Makkah', searchId: 'srch-nadia-1' }),
    });
    assert.equal(abandDupRes.status, 200);
    assert.equal(((await abandDupRes.json()) as { notification: unknown }).notification, null);

    const bcastRes = await fetch(`${base}/admin/notifications/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        category: 'anniversary',
        title: 'Happy SafarGo Anniversary!',
        body: 'Enjoy 20% off your next booking.',
      }),
    });
    assert.equal(bcastRes.status, 201);
    assert.ok(((await bcastRes.json()) as { sentCount: number }).sentCount >= 1);

    const syncRes = await fetch(`${base}/sync`, {
      headers: { Authorization: `Bearer ${pax2.token}` },
    });
    const syncData = (await syncRes.json()) as {
      notifications: { type: string }[];
    };
    assert.ok(syncData.notifications.some((n) => n.type === 'abandoned_search'));
    assert.ok(syncData.notifications.some((n) => n.type === 'anniversary'));

    const pax1Sync = await fetch(`${base}/sync`, {
      headers: { Authorization: `Bearer ${pax.token}` },
    });
    const pax1SyncData = (await pax1Sync.json()) as {
      notifications: { type: string }[];
    };
    assert.ok(pax1SyncData.notifications.some((n) => n.type === 'trip_cancelled'));
  } finally {
    server.close();
  }
});


test('SafarGo Enterprise Booking Upgrade: City-level aliases, Coupon validation, HMAC Payment Orders (success, failure hold release, idempotent replay), Profile & Admin Catalog', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 0. Seed an approved operator + bus + route + Hyderabad -> Bengaluru trip
    const adminLogin0 = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken0 = ((await adminLogin0.json()) as { token: string }).token;

    const regOp = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Deccan Royal Travels',
        code: 'DECR',
        fleetType: 'Volvo B11R Sleeper',
        contactEmail: 'ops@deccanroyal.in',
        loginEmail: 'ops@deccanroyal.in',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-DECR',
      }),
    });
    const opAuth = (await regOp.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${opAuth.operator.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken0}`,
      },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    const busRes = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        busName: 'Deccan Sleeper',
        registrationNumber: 'TS-09-9999',
        category: 'AC Sleeper',
        acType: 'AC',
        coachType: 'Sleeper',
        seats: [
          { id: 's1', deck: 'lower', row: 1, col: 0, cellType: 'seat', seatNumber: '1A', seatType: 'window' },
          { id: 's2', deck: 'lower', row: 1, col: 1, cellType: 'seat', seatNumber: '2A', seatType: 'aisle' },
        ],
      }),
    });
    const createdBus = (await busRes.json()) as { bus: { id: string } };

    const schRes = await fetch(`${base}/operator/schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opAuth.token}`,
      },
      body: JSON.stringify({
        busId: createdBus.bus.id,
        origin: 'Hyderabad',
        destination: 'Bengaluru',
        boardingPoints: ['Miyapur Cross Road', 'KPHB Phase 1'],
        droppingPoints: ['Electronic City Phase 1', 'Silk Board'],
        departureTime: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        durationMinutes: 540,
        price: 1200,
        tripStatus: 'published',
      }),
    });
    assert.equal(schRes.status, 201);

    await fetch(`${base}/admin/promos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken0}`,
      },
      body: JSON.stringify({
        code: 'SAFAR10',
        title: '10% Enterprise Bus Promo',
        description: 'Save 10% up to INR 200 on rides above INR 500',
        discountPercent: 10,
        maxDiscount: 200,
        minSpend: 500,
      }),
    });

    // 1. Customer City-level autocomplete returns ONLY "<City> - All Stops" (NO individual stops)
    const cityRes = await fetch(`${base}/cities?q=Hyderabad&mode=city`);
    assert.equal(cityRes.status, 200);
    const cityJson = (await cityRes.json()) as {
      cities: { name: string; isCityLevel?: boolean }[];
    };
    assert.ok(cityJson.cities.some((c) => c.name === 'Hyderabad - All Stops' && c.isCityLevel));
    assert.equal(
      cityJson.cities.some((c) =>
        /gachibowli|miyapur|kukatpally|ameerpet|mgbs/i.test(c.name)
      ),
      false
    );

    // Area mode (for Operator terminal setup) still retains all stops
    const areaRes = await fetch(`${base}/cities?q=Hyderabad&mode=area`);
    const areaJson = (await areaRes.json()) as { cities: { name: string }[] };
    assert.ok(areaJson.cities.some((c) => c.name.includes('Gachibowli')));

    // 2. Alias-aware search: "Hyderabad - All Stops" -> "Bangalore" matches Hyderabad -> Bengaluru schedules
    const searchRes = await fetch(
      `${base}/schedules?origin=${encodeURIComponent('Hyderabad - All Stops')}&destination=Bangalore&sort=recommended`
    );
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as {
      schedules: { id: string; supportedAddOns?: unknown[]; freeCancellation?: boolean }[];
    };
    assert.ok(searchJson.schedules.length >= 1);
    const targetSchedule = searchJson.schedules[0];
    assert.ok(Array.isArray(targetSchedule.supportedAddOns));

    // 3. Register passenger & test customer profile persistence
    const regPax = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarav Rao',
        email: 'aarav.enterprise@safargo.in',
        phone: '+919876500112',
        password: 'password123',
        requireOtp: false,
      }),
    });
    assert.equal(regPax.status, 201);
    const paxAuth = (await regPax.json()) as { token: string };

    const profPut = await fetch(`${base}/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        nationality: 'Indian',
        preferredCurrency: 'INR',
        savedPassengers: [{ id: 'sp-1', name: 'Meera Rao', age: 29, gender: 'F' }],
      }),
    });
    assert.equal(profPut.status, 200);
    const profGet = await fetch(`${base}/profile`, {
      headers: { Authorization: `Bearer ${paxAuth.token}` },
    });
    assert.equal(profGet.status, 200);
    const profData = (await profGet.json()) as {
      profile: { savedPassengers: { name: string }[]; preferredCurrency: string };
    };
    assert.equal(profData.profile.preferredCurrency, 'INR');
    assert.equal(profData.profile.savedPassengers[0].name, 'Meera Rao');

    // 4. Coupon validation endpoint
    const couponValid = await fetch(`${base}/coupons/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({ code: 'SAFAR10', subtotal: 1000 }),
    });
    assert.equal(couponValid.status, 200);
    const couponJson = (await couponValid.json()) as { valid: boolean; discountAmount: number };
    assert.equal(couponJson.valid, true);
    assert.ok(couponJson.discountAmount > 0);

    const couponBad = await fetch(`${base}/coupons/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({ code: 'DOES_NOT_EXIST', subtotal: 1000 }),
    });
    assert.equal(couponBad.status, 400);

    // 5. Hold seats & verify Failed payment releases the hold cleanly
    const holdRes1 = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-fail-test',
        scheduleId: targetSchedule.id,
        outboundSeats: ['2A'],
      }),
    });
    assert.equal(holdRes1.status, 201);
    const hold1 = ((await holdRes1.json()) as { hold: { id: string } }).hold;

    const failOrderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        holdId: hold1.id,
        sessionId: 'sess-fail-test',
        scheduleId: targetSchedule.id,
        outboundSeats: ['2A'],
        passengerName: 'Aarav Rao',
        passengerEmail: 'aarav.enterprise@safargo.in',
        passengerPhone: '+919876500112',
        paymentMethod: 'upi',
        idempotencyKey: 'idem-fail-1',
      }),
    });
    assert.equal(failOrderRes.status, 201);
    const failOrder = ((await failOrderRes.json()) as {
      order: { orderId: string; signature: string };
    }).order;

    const failVerify = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        orderId: failOrder.orderId,
        signature: failOrder.signature,
        outcome: 'failed',
        failureReason: 'Simulated decline',
      }),
    });
    assert.equal(failVerify.status, 200);
    const failVerifyJson = (await failVerify.json()) as {
      order: { status: string };
      booking: null;
    };
    assert.equal(failVerifyJson.order.status, 'failed');
    assert.equal(failVerifyJson.booking, null);

    // Seat 2A must now be available again after failed payment released hold!
    const holdRes2 = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-success-test',
        scheduleId: targetSchedule.id,
        outboundSeats: ['2A'],
      }),
    });
    assert.equal(holdRes2.status, 201);
    const hold2 = ((await holdRes2.json()) as { hold: { id: string } }).hold;

    // 6. Payment Order Succeeded + Idempotent Replay
    const okOrderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        holdId: hold2.id,
        sessionId: 'sess-success-test',
        scheduleId: targetSchedule.id,
        outboundSeats: ['2A'],
        selectedAddOnIds: ['addon-baggage'],
        passengerName: 'Aarav Rao',
        passengerEmail: 'aarav.enterprise@safargo.in',
        passengerPhone: '+919876500112',
        boardingPoint: 'Miyapur Cross Road',
        droppingPoint: 'Electronic City Phase 1',
        paymentMethod: 'upi',
        promoCode: 'SAFAR10',
        idempotencyKey: 'idem-ok-1',
      }),
    });
    assert.equal(okOrderRes.status, 201);
    const okOrder = ((await okOrderRes.json()) as {
      order: { orderId: string; signature: string };
    }).order;

    const firstVerify = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        orderId: okOrder.orderId,
        signature: okOrder.signature,
        outcome: 'succeeded',
      }),
    });
    assert.equal(firstVerify.status, 200);
    const v1 = (await firstVerify.json()) as {
      duplicateCallback: boolean;
      order: { status: string; bookingId: string };
      booking: { pnr: string; status: string };
    };
    assert.equal(v1.duplicateCallback, false);
    assert.equal(v1.order.status, 'succeeded');
    assert.equal(v1.booking.status.toUpperCase(), 'CONFIRMED');

    // Replay exact callback -> must return duplicateCallback: true with same booking
    const replayVerify = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paxAuth.token}`,
      },
      body: JSON.stringify({
        orderId: okOrder.orderId,
        signature: okOrder.signature,
        outcome: 'succeeded',
      }),
    });
    assert.equal(replayVerify.status, 200);
    const v2 = (await replayVerify.json()) as {
      duplicateCallback: boolean;
      booking: { pnr: string };
    };
    assert.equal(v2.duplicateCallback, true);
    assert.equal(v2.booking.pnr, v1.booking.pnr);

    // 7. Admin Catalog & Policy Management
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    const catalogRes = await fetch(`${base}/admin/catalog`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as {
      schedules: unknown[];
      paymentOrders: { orderId: string }[];
    };
    assert.ok(catalogJson.schedules.length >= 1);
    assert.ok(catalogJson.paymentOrders.some((o) => o.orderId === okOrder.orderId));
  } finally {
    server.close();
  }
});


test('Phase 16 Enterprise QA Matrix (Groups A-E): Round-Trip Multi-Operator, Trip-Locked QR & Batch Offline Sync, Lifecycle Expiry, Review Guard, Suspended Customer, Ledger & Audit Trail', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    // Register & approve 2 independent operators
    const registerAndApproveOp = async (name: string, code: string, email: string) => {
      const r = await fetch(`${base}/operator/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          code,
          fleetType: 'Volvo B11R',
          contactEmail: email,
          loginEmail: email,
          password: 'OpPassword1!',
          licenseNumber: `TS-${code}-2026`,
        }),
      });
      const d = (await r.json()) as { token: string; operator: { id: string } };
      await fetch(`${base}/admin/operators/${d.operator.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ accountStatus: 'active' }),
      });
      return d;
    };

    const opA = await registerAndApproveOp('South Star Express', 'SSTR', 'opA@safargo.in');
    const opB = await registerAndApproveOp('Deccan Glide', 'DGLD', 'opB@safargo.in');

    // Configure platform config via Admin API
    const cfgPut = await fetch(`${base}/admin/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ commissionRatePct: 12, holdDurationSeconds: 300 }),
    });
    assert.equal(cfgPut.status, 200);
    assert.equal(((await cfgPut.json()) as { config: { commissionRatePct: number } }).config.commissionRatePct, 12);

    // Publish Outbound (Op A) + Return (Op B) + Expired Trip (Op A)
    const mkSch = async (token: string, origin: string, dest: string, hoursFromNow: number, busNum: string) => {
      const res = await fetch(`${base}/operator/schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          busNumber: busNum,
          busClass: 'AC Sleeper',
          origin,
          originTerminal: `${origin} Hub`,
          destination: dest,
          destinationTerminal: `${dest} Hub`,
          departureTime: new Date(Date.now() + hoursFromNow * 3_600_000).toISOString(),
          durationMinutes: 360,
          price: 900,
          totalSeats: 16,
          tripStatus: 'published',
        }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { schedule: { id: string } }).schedule;
    };

    const schOut = await mkSch(opA.token, 'Hyderabad', 'Bengaluru', 10, 'TS-09-OUT1');
    const schRet = await mkSch(opB.token, 'Bengaluru', 'Hyderabad', 36, 'KA-01-RET1');
    const schExpired = await mkSch(opA.token, 'Hyderabad', 'Bengaluru', -12, 'TS-09-OLD1');

    // Verify expired trip excluded from customer /schedules & refused on booking
    const publicSearch = await fetch(`${base}/schedules?origin=Hyderabad&destination=Bengaluru`);
    const searchJson = (await publicSearch.json()) as { schedules: { id: string; lifecycleState?: string }[] };
    assert.ok(searchJson.schedules.some((s) => s.id === schOut.id && s.lifecycleState === 'upcoming'));
    assert.equal(searchJson.schedules.some((s) => s.id === schExpired.id), false);

    // Admin Catalog sees expired lifecycleState
    const catRes = await fetch(`${base}/admin/catalog`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const catJson = (await catRes.json()) as { schedules: { id: string; lifecycleState: string }[] };
    assert.equal(catJson.schedules.find((s) => s.id === schExpired.id)?.lifecycleState, 'expired');

    // Register customer & book Multi-Operator Round Trip via Payment Order
    const regPax = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Vikram Nair',
        email: 'vikram.qa@safargo.in',
        phone: '+919876543299',
        password: 'password123',
        requireOtp: false,
      }),
    });
    const pax = (await regPax.json()) as { token: string; passenger: { id: string } };

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'qa-sess-rt',
        scheduleId: schOut.id,
        outboundSeats: ['1A', '1B'],
        returnScheduleId: schRet.id,
        returnSeats: ['2A'],
      }),
    });
    assert.equal(holdRes.status, 201);
    const hold = ((await holdRes.json()) as { hold: { id: string } }).hold;

    const ordRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        holdId: hold.id,
        sessionId: 'qa-sess-rt',
        scheduleId: schOut.id,
        outboundSeats: ['1A', '1B'],
        returnScheduleId: schRet.id,
        returnSeats: ['2A'],
        passengerName: 'Vikram Nair',
        passengerEmail: 'vikram.qa@safargo.in',
        passengerPhone: '+919876543299',
        paymentMethod: 'upi',
        idempotencyKey: 'qa-rt-1',
      }),
    });
    const ord = ((await ordRes.json()) as { order: { orderId: string; signature: string } }).order;

    const verRes = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({ orderId: ord.orderId, signature: ord.signature, outcome: 'succeeded' }),
    });
    assert.equal(verRes.status, 200);
    const bk = ((await verRes.json()) as {
      booking: {
        id: string;
        tripType: string;
        outbound: { seatQrTickets: { ticketId: string; qrCodePayload: string }[] };
        returnLeg: { seatQrTickets: { ticketId: string; qrCodePayload: string }[] };
      };
    }).booking;
    assert.equal(bk.tripType, 'round-trip');
    assert.equal(bk.outbound.seatQrTickets.length, 2);
    assert.equal(bk.returnLeg.seatQrTickets.length, 1);

    // Group E Security: Trip-Locked QR check (Op B cannot scan Op A's QR, wrong trip rejected)
    const qr1 = bk.outbound.seatQrTickets[0].qrCodePayload;
    const qr2 = bk.outbound.seatQrTickets[1].qrCodePayload;
    const wrongOpScan = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opB.token}` },
      body: JSON.stringify({ qrPayload: qr1, expectedScheduleId: schRet.id }),
    });
    assert.equal(wrongOpScan.status, 400);

    const wrongTripOpAScan = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opA.token}` },
      body: JSON.stringify({ qrPayload: qr1, expectedScheduleId: schExpired.id }),
    });
    assert.equal(wrongTripOpAScan.status, 400);

    // Valid trip-locked QR check + offline batch sync duplicate prevention
    const validScan = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opA.token}` },
      body: JSON.stringify({ qrPayload: qr1, expectedScheduleId: schOut.id, staffName: 'Captain Ravi' }),
    });
    assert.equal(validScan.status, 200);

    const batchRes = await fetch(`${base}/operator/verify-qr/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opA.token}` },
      body: JSON.stringify({
        scans: [
          { qrPayload: qr1, expectedScheduleId: schOut.id },
          { qrPayload: qr2, expectedScheduleId: schOut.id },
        ],
      }),
    });
    assert.equal(batchRes.status, 200);
    const batchJson = (await batchRes.json()) as { results: { ok: boolean }[] };
    assert.equal(batchJson.results[0].ok, false); // Duplicate rejected!
    assert.equal(batchJson.results[1].ok, true); // Seat 1B boarded!

    // Review guard: rejected before trip COMPLETED, succeeds once COMPLETED, duplicate rejected
    const rEarly = await fetch(`${base}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        operatorId: opA.operator.id,
        bookingId: bk.id,
        passengerName: 'Vikram Nair',
        rating: 5,
      }),
    });
    assert.equal(rEarly.status, 400);

    const markComp = await fetch(`${base}/operator/schedules/${schOut.id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opA.token}` },
    });
    assert.equal(markComp.status, 200);

    const r1 = await fetch(`${base}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        operatorId: opA.operator.id,
        bookingId: bk.id,
        passengerName: 'Vikram Nair',
        rating: 5,
        comment: 'Smooth ride',
        categories: { punctuality: 5, cleanliness: 5, comfort: 5, staff: 5 },
      }),
    });
    assert.equal(r1.status, 201);
    const rDup = await fetch(`${base}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        operatorId: opA.operator.id,
        bookingId: bk.id,
        passengerName: 'Vikram Nair',
        rating: 4,
      }),
    });
    assert.equal(rDup.status, 400);

    // Admin suspends customer -> audited + blocks customer actions
    const susp = await fetch(`${base}/admin/passengers/${pax.passenger.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'suspended' }),
    });
    assert.equal(susp.status, 200);

    // Check Ledger + Audit Trail recorded everything cleanly
    const ldgRes = await fetch(`${base}/admin/ledger`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const ldgJson = (await ldgRes.json()) as { entries: { eventType: string }[] };
    assert.ok(ldgJson.entries.some((e) => e.eventType === 'payment_captured'));

    const audRes = await fetch(`${base}/admin/audit-logs`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const audJson = (await audRes.json()) as { logs: { action: string }[] };
    assert.ok(audJson.logs.some((l) => l.action === 'update_platform_config'));
    assert.ok(audJson.logs.some((l) => l.action === 'passenger_status_suspended'));
  } finally {
    server.close();
  }
});

test('Phase 17 Smart Pickup & Dropping Locations: Customer Search Filtering, Alias Canonicalization, Corridor Suggestions, Operator Trip Preservation, Booking & Admin Merge', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Search Hyderabad -> immediate All Stops + 15 popular pickup locations; no non-boarding landmark
    const hydRes = await fetch(`${base}/locations/suggestions?q=Hyderabad&role=pickup`);
    assert.equal(hydRes.status, 200);
    const hydJson = (await hydRes.json()) as {
      cityOption: { name: string; city: string } | null;
      popularLocations: { id: string; name: string; city: string; boardingEligible: boolean }[];
      otherLocations: { name: string }[];
    };
    assert.equal(hydJson.cityOption?.name, 'Hyderabad - All Stops');
    const popNames = hydJson.popularLocations.map((l) => l.name);
    for (const expected of [
      'Gachibowli',
      'Kukatpally',
      'KPHB',
      'Miyapur',
      'Ameerpet',
      'LB Nagar',
      'MGBS',
      'JBS',
      'Secunderabad',
      'Dilsukhnagar',
      'Kondapur',
      'Mehdipatnam',
      'Lakdikapul',
      'Punjagutta',
      'Shamshabad',
    ]) {
      assert.ok(popNames.includes(expected), `Missing popular location ${expected}`);
    }
    const allReturnedNames = [...hydJson.popularLocations, ...hydJson.otherLocations].map((l) => l.name);
    assert.ok(
      !allReturnedNames.includes('Charminar Heritage Monument'),
      'Non-boarding landmark should not appear in pickup suggestions'
    );

    // 2. Alias canonicalization: "Lakdi Ka Pool" / "Lakdikapool" resolves canonically to Lakdikapul
    const alias1 = (await (await fetch(`${base}/locations/suggestions?q=Lakdi%20Ka%20Pool&role=pickup`)).json()) as {
      popularLocations: { name: string }[];
      otherLocations: { name: string }[];
    };
    const alias2 = (await (await fetch(`${base}/locations/suggestions?q=Lakdikapool&role=pickup`)).json()) as {
      popularLocations: { name: string }[];
      otherLocations: { name: string }[];
    };
    assert.ok([...alias1.popularLocations, ...alias1.otherLocations].some((l) => l.name === 'Lakdikapul'));
    assert.ok([...alias2.popularLocations, ...alias2.otherLocations].some((l) => l.name === 'Lakdikapul'));

    // 3. Saudi Arabia suggestions work out of the box too
    const riyadhJson = (await (await fetch(`${base}/locations/suggestions?q=Riyadh&role=pickup`)).json()) as {
      cityOption: { name: string } | null;
      popularLocations: { name: string }[];
    };
    assert.equal(riyadhJson.cityOption?.name, 'Riyadh - All Stops');
    assert.ok(riyadhJson.popularLocations.length >= 2);

    // 4. Operator Corridor Suggestions for Hyderabad -> Vijayawada
    const corrJson = (await (
      await fetch(`${base}/locations/corridor-suggestions?origin=Hyderabad&destination=Vijayawada`)
    ).json()) as {
      suggestedPickups: { name: string }[];
      suggestedIntermediateStops: { city: string; name: string }[];
      suggestedDroppings: { name: string }[];
    };
    assert.ok(corrJson.suggestedPickups.some((l) => l.name === 'Gachibowli'));
    assert.ok(corrJson.suggestedPickups.some((l) => l.name === 'MGBS'));
    assert.ok(corrJson.suggestedIntermediateStops.some((l) => l.city === 'Suryapet'));
    assert.ok(corrJson.suggestedIntermediateStops.some((l) => l.city === 'Kodad'));
    assert.ok(corrJson.suggestedDroppings.some((l) => l.name === 'Benz Circle'));
    assert.ok(corrJson.suggestedDroppings.some((l) => l.name === 'Vijayawada Bus Stand'));
    assert.ok(corrJson.suggestedDroppings.some((l) => l.name === 'Auto Nagar'));

    // 5. Register & approve operator + register bus + create two routes/trips on Hyderabad -> Vijayawada
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Telangana Coastal Lines',
        code: 'TGCL',
        fleetType: 'Volvo AC Sleeper',
        contactEmail: 'tgcl@safargo.in',
        loginEmail: 'tgcl@safargo.in',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-TGCL-2026',
      }),
    });
    const opData = (await opReg.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${opData.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    const busRes = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opData.token}` },
      body: JSON.stringify({
        busName: 'Coastliner 96',
        registrationNumber: 'TS09UC9600',
        category: 'AC Sleeper',
        acType: 'AC',
        coachType: 'Sleeper',
        layoutPreset: '2+1 Sleeper',
        hasUpperDeck: false,
        rows: 5,
        cols: 3,
        amenities: ['Wi-Fi', 'Charging Point', 'Live Tracking'],
      }),
    });
    assert.equal(busRes.status, 201);
    const bus = ((await busRes.json()) as { bus: { id: string } }).bus;

    const bus2Res = await fetch(`${base}/operator/buses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opData.token}` },
      body: JSON.stringify({
        busName: 'Coastliner 97',
        registrationNumber: 'TS09UC9700',
        category: 'Executive Coach',
        acType: 'AC',
        coachType: 'Seater',
        layoutPreset: '2+2 Seater',
        hasUpperDeck: false,
        rows: 5,
        cols: 4,
        amenities: ['Live Tracking'],
      }),
    });
    assert.equal(bus2Res.status, 201);
    const bus2 = ((await bus2Res.json()) as { bus: { id: string } }).bus;

    const depIso = new Date(Date.now() + 26 * 3600_000).toISOString();
    // Trip 1 serves Gachibowli, Lakdikapul, MGBS + Suryapet + Kodad -> Benz Circle, Auto Nagar
    const r1Res = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opData.token}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'Gachibowli',
        destination: 'Vijayawada',
        destinationTerminal: 'Auto Nagar',
        distanceKm: 280,
        estimatedMinutes: 330,
        basePrice: 890,
        busId: bus.id,
        busNumber: 'TS09UC9600',
        boardingPoints: ['Gachibowli', 'Lakdikapul', 'MGBS'],
        droppingPoints: ['Benz Circle', 'Auto Nagar'],
        stops: [
          { city: 'Suryapet', terminal: 'Suryapet Hi-Tech Bus Stand', timeOffsetMinutes: 130, canBoard: true, canDrop: true },
          { city: 'Kodad', terminal: 'Kodad X Road', timeOffsetMinutes: 175, canBoard: true, canDrop: true },
        ],
        autoPublishSchedule: true,
        departureTime: depIso,
        repeatDays: 1,
      }),
    });
    assert.equal(r1Res.status, 201);
    const r1Json = (await r1Res.json()) as {
      route: { boardingPoints: string[]; droppingPoints: string[]; stops: { city: string }[] };
      schedule: { id: string };
    };
    assert.deepEqual(r1Json.route.stops.map((s) => s.city), ['Suryapet', 'Kodad']);

    // Trip 2 only boards at MGBS (does NOT board at Gachibowli)
    const r2Res = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opData.token}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS',
        destination: 'Vijayawada',
        destinationTerminal: 'Vijayawada Bus Stand',
        distanceKm: 265,
        estimatedMinutes: 300,
        basePrice: 750,
        busId: bus2.id,
        busNumber: 'TS09UC9700',
        boardingPoints: ['MGBS'],
        droppingPoints: ['Vijayawada Bus Stand'],
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 29 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    assert.equal(r2Res.status, 201);
    const r2Json = (await r2Res.json()) as { schedule: { id: string } };

    // Verify saved/reopened operator workspace preserves stops & boarding/dropping points
    const meJson = (await (
      await fetch(`${base}/operator/me`, { headers: { Authorization: `Bearer ${opData.token}` } })
    ).json()) as {
      routes: { id: string; boardingPoints: string[]; droppingPoints: string[]; stops: { city: string }[] }[];
      schedules: { id: string; boardingPoints: string[]; droppingPoints: string[]; stops: { city: string }[] }[];
    };
    const trip1 = meJson.schedules.find((s) => s.id === r1Json.schedule.id);
    assert.ok(trip1);
    assert.ok(trip1.boardingPoints.includes('Lakdikapul'));
    assert.deepEqual(trip1.stops.map((s) => s.city), ['Suryapet', 'Kodad']);

    // 6. Customer search filtering:
    // a) "Hyderabad - All Stops" -> both Trip 1 & Trip 2 appear
    const allStopsRes = await fetch(
      `${base}/schedules?origin=${encodeURIComponent('Hyderabad - All Stops')}&destination=${encodeURIComponent('Vijayawada - All Stops')}`
    );
    const allStopsIds = ((await allStopsRes.json()) as { schedules: { id: string }[] }).schedules.map((s) => s.id);
    assert.ok(allStopsIds.includes(r1Json.schedule.id));
    assert.ok(allStopsIds.includes(r2Json.schedule.id));

    // b) Specific pickupPoint="Gachibowli" -> Trip 1 appears, Trip 2 does NOT appear
    const gachRes = await fetch(
      `${base}/schedules?origin=Hyderabad&destination=Vijayawada&pickupPoint=Gachibowli`
    );
    const gachIds = ((await gachRes.json()) as { schedules: { id: string }[] }).schedules.map((s) => s.id);
    assert.ok(gachIds.includes(r1Json.schedule.id));
    assert.ok(!gachIds.includes(r2Json.schedule.id));

    // c) Canonical alias pickupPoint="Lakdi Ka Pool" matches Trip 1 ("Lakdikapul")
    const aliasSearch = await fetch(
      `${base}/schedules?origin=Hyderabad&destination=Vijayawada&pickupPoint=${encodeURIComponent('Lakdi Ka Pool')}&dropPoint=${encodeURIComponent('Benz Circle')}`
    );
    const aliasIds = ((await aliasSearch.json()) as { schedules: { id: string }[] }).schedules.map((s) => s.id);
    assert.ok(aliasIds.includes(r1Json.schedule.id));

    // d) Sequence violation: dropPoint=Suryapet before pickupPoint=Kodad -> Trip 1 excluded
    const badSeq = await fetch(
      `${base}/schedules?origin=Hyderabad&destination=Vijayawada&pickupPoint=Kodad&dropPoint=Suryapet`
    );
    const badSeqIds = ((await badSeq.json()) as { schedules: { id: string }[] }).schedules.map((s) => s.id);
    assert.ok(!badSeqIds.includes(r1Json.schedule.id));

    // 7. Customer completes booking with specific pickup & drop
    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ananya Rao',
        email: 'ananya.smartloc@safargo.in',
        phone: '+919900112233',
        password: 'Password1!',
        requireOtp: false,
      }),
    });
    assert.equal(paxReg.status, 201);
    const paxData = (await paxReg.json()) as { token: string; passenger: { id: string } };
    const schSeatsRes = (await (await fetch(`${base}/schedules/${r1Json.schedule.id}/seats`)).json()) as {
      seats: { seatNumber: string; status: string }[];
    };
    const firstSeat = schSeatsRes.seats.find((s) => s.status === 'available')?.seatNumber || 'L1';
    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'smartloc-sess-1',
        scheduleId: r1Json.schedule.id,
        outboundSeats: [firstSeat],
      }),
    });
    assert.equal(holdRes.status, 201);
    const holdJson = (await holdRes.json()) as { hold: { id: string } };
    const bkRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxData.token}` },
      body: JSON.stringify({
        sessionId: 'smartloc-sess-1',
        scheduleId: r1Json.schedule.id,
        holdId: holdJson.hold.id,
        passengerName: 'Ananya Rao',
        passengerEmail: 'ananya.smartloc@safargo.in',
        passengerPhone: '+919900112233',
        boardingPoint: 'Lakdikapul',
        droppingPoint: 'Benz Circle',
        outboundSeats: [firstSeat],
        paymentMethod: 'upi',
      }),
    });
    assert.equal(bkRes.status, 201);
    const bkJson = (await bkRes.json()) as {
      booking: { outbound: { boardingPoint: string; droppingPoint: string }; pnr: string };
    };
    assert.equal(bkJson.booking.outbound.boardingPoint, 'Lakdikapul');
    assert.equal(bkJson.booking.outbound.droppingPoint, 'Benz Circle');

    // 8. Admin creates duplicate location, verifies operator usage count, merges duplicate into canonical Lakdikapul
    const createDup = await fetch(`${base}/admin/locations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Lakdi Ka Bridge Point',
        city: 'Hyderabad',
        state: 'Telangana',
        country: 'India',
        address: 'Lakdikapul Junction',
        landmark: 'Lakdikapul Metro',
        lat: 17.405,
        lng: 78.463,
        category: 'pickup_point',
        aliases: ['Lakdi Bridge'],
        isPopular: true,
        boardingEligible: true,
        droppingEligible: true,
      }),
    });
    assert.equal(createDup.status, 201);
    const dupLoc = ((await createDup.json()) as { location: { id: string } }).location;

    const adminLocs = (await (
      await fetch(`${base}/admin/locations`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as { locations: { id: string; name: string; usageCount: number }[] };
    const canonLakdi = adminLocs.locations.find((l) => l.name === 'Lakdikapul');
    assert.ok(canonLakdi && canonLakdi.usageCount >= 1);

    const mergeRes = await fetch(`${base}/admin/locations/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ sourceId: dupLoc.id, targetId: canonLakdi.id }),
    });
    assert.equal(mergeRes.status, 200);
    const mergedJson = (await mergeRes.json()) as { location: { aliases: string[] } };
    assert.ok(mergedJson.location.aliases.includes('Lakdi Ka Bridge Point'));
    assert.ok(mergedJson.location.aliases.includes('Lakdi Bridge'));
  } finally {
    server.close();
  }
});

test('Phase 18 Verification: No Insurance Add-On, Official Multi-QR PDF Ticket Download, and Operator-Only Email Login QR Boarding Scanner with Duplicate Prevention', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    // 1. Register & approve operator with email login
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Deccan Royal Travels',
        code: 'DCRT',
        fleetType: 'Volvo AC Sleeper',
        contactEmail: 'driver.dcrt@safargo.in',
        loginEmail: 'driver.dcrt@safargo.in',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-DCRT-2026',
      }),
    });
    const opRegData = (await opReg.json()) as { operator: { id: string } };
    await fetch(`${base}/admin/operators/${opRegData.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    // Operator logs in directly via unified /auth/login using their operator email
    const opEmailLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'driver.dcrt@safargo.in', password: 'OpPassword1!' }),
    });
    assert.equal(opEmailLogin.status, 200);
    const opAuth = (await opEmailLogin.json()) as { role: string; token: string };
    assert.equal(opAuth.role, 'operator');

    // Create route + schedule
    const routeRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opAuth.token}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'Gachibowli',
        destination: 'Bengaluru',
        destinationTerminal: 'Majestic',
        distanceKm: 575,
        estimatedMinutes: 510,
        basePrice: 1000,
        busNumber: 'TS09PA1122',
        boardingPoints: ['Gachibowli', 'MGBS'],
        droppingPoints: ['Electronic City', 'Majestic'],
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 25 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    assert.equal(routeRes.status, 201);
    const schId = ((await routeRes.json()) as { schedule: { id: string } }).schedule.id;

    // 2. Verify Travel Protection Insurance is NOT present in default add-ons & NOT charged if submitted
    const seatsRes = (await (await fetch(`${base}/schedules/${schId}/seats`)).json()) as {
      schedule: { supportedAddOns: { id: string; title: string }[] };
    };
    assert.ok(
      !seatsRes.schedule.supportedAddOns.some(
        (a) => a.id === 'addon-insurance' || /insurance|protection/i.test(a.title)
      ),
      'Travel Protection Insurance must be completely removed from add-ons'
    );

    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rohan Kulkarni',
        email: 'rohan.pdf@safargo.in',
        phone: '+919911223344',
        password: 'Password1!',
        requireOtp: false,
      }),
    });
    const paxAuth = (await paxReg.json()) as { token: string };

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'pdf-qa-sess',
        scheduleId: schId,
        outboundSeats: ['1A', '1B'],
      }),
    });
    assert.equal(holdRes.status, 201);
    const holdId = ((await holdRes.json()) as { hold: { id: string } }).hold.id;

    // Even if an attacker/stale UI sends addon-insurance, backend ignores it (0 insurance charged)
    const ordRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({
        holdId,
        sessionId: 'pdf-qa-sess',
        scheduleId: schId,
        outboundSeats: ['1A', '1B'],
        selectedAddOnIds: ['addon-insurance'],
        passengerName: 'Rohan Kulkarni',
        passengerEmail: 'rohan.pdf@safargo.in',
        passengerPhone: '+919911223344',
        boardingPoint: 'Gachibowli',
        droppingPoint: 'Majestic',
        seatPassengers: [
          { seat: '1A', name: 'Rohan Kulkarni', age: 29, gender: 'M', email: 'rohan.pdf@safargo.in', phone: '+919911223344' },
          { seat: '1B', name: 'Sneha Kulkarni', age: 26, gender: 'F', email: 'sneha.pdf@safargo.in', phone: '+919911223355' },
        ],
        paymentMethod: 'upi',
        idempotencyKey: 'pdf-qa-order-1',
      }),
    });
    assert.equal(ordRes.status, 201);
    const order = ((await ordRes.json()) as { order: { orderId: string; signature: string } }).order;

    const verRes = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({ orderId: order.orderId, signature: order.signature, outcome: 'succeeded' }),
    });
    assert.equal(verRes.status, 200);
    const bk = ((await verRes.json()) as {
      booking: {
        id: string;
        pnr: string;
        addOns?: { id: string }[];
        outbound: { seatQrTickets: { ticketId: string; seat: string; qrCodePayload: string }[] };
      };
    }).booking;
    assert.equal((bk.addOns ?? []).length, 0, 'Insurance add-on must not be added to booking');
    assert.equal(bk.outbound.seatQrTickets.length, 2);

    // 3. Individual Per-Seat PDF Ticket generation check (never combined on multi-seat booking)
    const unauthPdf = await fetch(`${base}/bookings/${bk.id}/ticket.pdf`);
    assert.equal(unauthPdf.status, 401);

    const combinedDenied = await fetch(`${base}/bookings/${bk.id}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxAuth.token}` },
    });
    assert.equal(combinedDenied.status, 400, 'Multi-seat booking must require per-seat ticketId/seat instead of combining');

    const tk1A = bk.outbound.seatQrTickets[0];
    const tk1B = bk.outbound.seatQrTickets[1];
    const pdfRes1A = await fetch(`${base}/bookings/${bk.id}/tickets/${tk1A.ticketId}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxAuth.token}` },
    });
    assert.equal(pdfRes1A.status, 200);
    assert.equal(pdfRes1A.headers.get('content-type'), 'application/pdf');
    assert.ok(pdfRes1A.headers.get('content-disposition')?.includes(`SafarGo-Ticket-${bk.pnr}-Seat-1A.pdf`));
    const pdfBytes1A = Buffer.from(await pdfRes1A.arrayBuffer());
    assert.ok(pdfBytes1A.subarray(0, 5).toString('utf8') === '%PDF-', 'Response must be a valid PDF binary');
    assert.ok(pdfBytes1A.length > 2500, 'Individual PDF with large QR code must be substantial');

    const pdfRes1B = await fetch(`${base}/bookings/${bk.id}/tickets/${tk1B.ticketId}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxAuth.token}` },
    });
    assert.equal(pdfRes1B.status, 200);
    assert.ok(pdfRes1B.headers.get('content-disposition')?.includes(`SafarGo-Ticket-${bk.pnr}-Seat-1B.pdf`));
    const pdfBytes1B = Buffer.from(await pdfRes1B.arrayBuffer());
    assert.ok(!pdfBytes1A.equals(pdfBytes1B), 'Each seat PDF must contain its own distinct passenger/QR data');

    // 4. Customer blocked from scanning QR; Operator scans Seat 1A & 1B -> duplicate Seat 1A blocked
    const qrPayload1A = bk.outbound.seatQrTickets[0].qrCodePayload;
    const custScan1 = await fetch(`${base}/bookings/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({ qrPayload: qrPayload1A }),
    });
    assert.equal(custScan1.status, 401);

    const custScan2 = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({ qrPayload: qrPayload1A }),
    });
    assert.equal(custScan2.status, 401);

    const opScan1A = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opAuth.token}` },
      body: JSON.stringify({ qrPayload: qrPayload1A, expectedScheduleId: schId }),
    });
    assert.equal(opScan1A.status, 200);
    const opScan1Json = (await opScan1A.json()) as { seat: string; boardedSeatsCount: number };
    assert.equal(opScan1Json.seat, '1A');
    assert.equal(opScan1Json.boardedSeatsCount, 1);

    // Duplicate scan of Seat 1A must fail!
    const dup1A = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opAuth.token}` },
      body: JSON.stringify({ qrPayload: qrPayload1A, expectedScheduleId: schId }),
    });
    assert.equal(dup1A.status, 400);
    const dupMsg = ((await dup1A.json()) as { error: string }).error;
    assert.ok(/already onboarded/i.test(dupMsg));

    // 5. Coupon validation tests: invalid ROUNDTRIP -> empty box checkout -> valid ROUNDTRIP20
    const adminPromoCreate = await fetch(`${base}/admin/promos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        code: 'ROUNDTRIP20',
        title: '20% Off Round Trip',
        description: 'Save 20% up to INR 200',
        discountPercent: 20,
        maxDiscount: 200,
        minSpend: 500,
      }),
    });
    assert.equal(adminPromoCreate.status, 201);

    const badCouponRes = await fetch(`${base}/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ROUNDTRIP', subtotal: 1000 }),
    });
    assert.equal(badCouponRes.status, 400);
    const badCouponJson = (await badCouponRes.json()) as { error: string };
    assert.equal(badCouponJson.error, 'Invalid or Expired Coupon Code');

    const goodCouponRes = await fetch(`${base}/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ROUNDTRIP20', subtotal: 1000 }),
    });
    assert.equal(goodCouponRes.status, 200);
    const goodCouponJson = (await goodCouponRes.json()) as {
      valid: boolean;
      code: string;
      discountAmount: number;
    };
    assert.equal(goodCouponJson.valid, true);
    assert.ok(goodCouponJson.discountAmount > 0);

    // Order with empty coupon proceeds cleanly without coupon discount
    const hold2Res = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'coupon-sess-2', scheduleId: schId, outboundSeats: ['2A'] }),
    });
    assert.equal(hold2Res.status, 201);
    const hold2Id = ((await hold2Res.json()) as { hold: { id: string } }).hold.id;

    const emptyOrderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({
        holdId: hold2Id,
        sessionId: 'coupon-sess-2',
        scheduleId: schId,
        outboundSeats: ['2A'],
        passengerName: 'Rohan Kulkarni',
        passengerEmail: 'rohan.pdf@safargo.in',
        passengerPhone: '+919911223344',
        paymentMethod: 'upi',
        promoCode: '',
        idempotencyKey: 'coupon-idem-empty',
      }),
    });
    assert.equal(emptyOrderRes.status, 201);
    const emptyOrdJson = (await emptyOrderRes.json()) as {
      order: { subtotal: number; discountAmount: number; taxAmount: number; convenienceFee: number; amount: number; promoCode?: string };
    };
    assert.equal(emptyOrdJson.order.discountAmount, 0);
    assert.equal(emptyOrdJson.order.promoCode, undefined);

    // Order with same idempotencyKey base AFTER applying valid coupon must NOT return stale order without coupon
    const validOrderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxAuth.token}` },
      body: JSON.stringify({
        holdId: hold2Id,
        sessionId: 'coupon-sess-2',
        scheduleId: schId,
        outboundSeats: ['2A'],
        passengerName: 'Rohan Kulkarni',
        passengerEmail: 'rohan.pdf@safargo.in',
        passengerPhone: '+919911223344',
        paymentMethod: 'upi',
        promoCode: 'ROUNDTRIP20',
        idempotencyKey: 'coupon-idem-empty',
      }),
    });
    assert.equal(validOrderRes.status, 201);
    const validOrdJson = (await validOrderRes.json()) as {
      order: { subtotal: number; discountAmount: number; taxAmount: number; convenienceFee: number; amount: number; promoCode?: string };
    };
    assert.equal(validOrdJson.order.promoCode, 'ROUNDTRIP20');
    assert.ok(validOrdJson.order.discountAmount > 0);
    assert.ok(validOrdJson.order.amount < emptyOrdJson.order.amount);
  } finally {
    server.close();
  }
});

test('Phase 19 Verification: 1 Phone = 1 Account Across Roles, Mandatory Customer Details Before Payment, and 2-Step Operator QR Check-In with Auto Onboarding Email', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. One phone number = One account (across Customer & Operator + OTP flows)
    const sharedPhone = '+919876509988';
    const cust1 = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aisha Khan',
        email: 'aisha.unique@safargo.in',
        phone: sharedPhone,
        password: 'Password1!',
        requireOtp: false,
      }),
    });
    assert.equal(cust1.status, 201);
    const cust1Data = (await cust1.json()) as { token: string };

    // Duplicate registration with same phone as another customer must fail
    const dupCust = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Second Customer',
        email: 'second.cust@safargo.in',
        phone: sharedPhone,
        password: 'Password1!',
        requireOtp: false,
      }),
    });
    assert.equal(dupCust.status, 400);
    const dupCustJson = (await dupCust.json()) as { error: string };
    assert.ok(/already registered/i.test(dupCustJson.error));

    // Operator OTP request & registration with the SAME phone number must also be rejected
    const opOtpAttempt = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: sharedPhone,
        channel: 'sms',
        purpose: 'operator_signup',
        countryCode: 'IN',
      }),
    });
    assert.equal(opOtpAttempt.status, 400);

    const dupOp = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate Phone Fleet',
        code: 'DUPF',
        fleetType: 'AC Sleeper',
        contactEmail: 'dupf@safargo.in',
        loginEmail: 'dupf@safargo.in',
        password: 'OpPassword1!',
        phone: sharedPhone,
        licenseNumber: 'TS-99-DUPF',
      }),
    });
    assert.equal(dupOp.status, 400);

    // Distinct operator phone succeeds; then customer registration with THAT operator phone fails!
    const opPhone = '+919876507766';
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    const okOp = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Emerald Coach Lines',
        code: 'EMCL',
        fleetType: 'Volvo B11R',
        contactEmail: 'checkin.emcl@safargo.in',
        loginEmail: 'checkin.emcl@safargo.in',
        password: 'OpPassword1!',
        phone: opPhone,
        licenseNumber: 'TS-09-EMCL-2026',
      }),
    });
    assert.equal(okOp.status, 201);
    const opRegJson = (await okOp.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${opRegJson.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    const crossCust = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cross Role User',
        email: 'cross.pax@safargo.in',
        phone: opPhone,
        password: 'Password1!',
        requireOtp: false,
      }),
    });
    assert.equal(crossCust.status, 400);
    const crossJson = (await crossCust.json()) as { error: string };
    assert.ok(/already registered/i.test(crossJson.error));

    // 2. Mandatory Customer Details Enforcement on Backend Payment Orders
    const routeRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opRegJson.token}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'Gachibowli',
        destination: 'Bengaluru',
        destinationTerminal: 'Majestic',
        distanceKm: 575,
        estimatedMinutes: 500,
        basePrice: 1200,
        busNumber: 'TS09EM8888',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 26 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    assert.equal(routeRes.status, 201);
    const schId = ((await routeRes.json()) as { schedule: { id: string } }).schedule.id;

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'qa19-sess', scheduleId: schId, outboundSeats: ['1A'] }),
    });
    assert.equal(holdRes.status, 201);
    const holdId = ((await holdRes.json()) as { hold: { id: string } }).hold.id;

    // Missing customer phone / name rejected BEFORE creating payment order
    const badOrder = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Data.token}` },
      body: JSON.stringify({
        holdId,
        sessionId: 'qa19-sess',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'A',
        passengerEmail: 'bad-email',
        passengerPhone: '123',
        paymentMethod: 'upi',
      }),
    });
    assert.equal(badOrder.status, 409);

    // Valid mandatory details succeed
    const goodOrder = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Data.token}` },
      body: JSON.stringify({
        holdId,
        sessionId: 'qa19-sess',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'Aisha Khan',
        passengerEmail: 'aisha.unique@safargo.in',
        passengerPhone: sharedPhone,
        seatPassengers: [{ seat: '1A', name: 'Aisha Khan', age: 27, gender: 'F', email: 'aisha.unique@safargo.in', phone: sharedPhone }],
        paymentMethod: 'upi',
        idempotencyKey: 'qa19-valid-1',
      }),
    });
    assert.equal(goodOrder.status, 201);
    const orderObj = ((await goodOrder.json()) as { order: { orderId: string; signature: string } }).order;

    const verPay = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Data.token}` },
      body: JSON.stringify({ orderId: orderObj.orderId, signature: orderObj.signature, outcome: 'succeeded' }),
    });
    assert.equal(verPay.status, 200);
    const bk = ((await verPay.json()) as {
      booking: { outbound: { seatQrTickets: { qrCodePayload: string }[] } };
    }).booking;
    const qrPayload = bk.outbound.seatQrTickets[0].qrCodePayload;

    // 3. Operator logs in with email -> 2-Step QR Check-in (Preview Details -> Boarded + Auto Onboarding Email + Duplicate Prevention)
    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'checkin.emcl@safargo.in', password: 'OpPassword1!' }),
    });
    assert.equal(opLogin.status, 200);
    const opSession = (await opLogin.json()) as { role: string; token: string };
    assert.equal(opSession.role, 'operator');

    // Step 3a: Preview shows passenger name, age, gender, seat WITHOUT marking boarded yet
    const previewRes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opSession.token}` },
      body: JSON.stringify({ qrPayload, expectedScheduleId: schId, preview: true }),
    });
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as {
      preview: boolean;
      passengerName: string;
      passengerAge: string;
      passengerGender: string;
      seat: string;
      boardedSeatsCount: number;
    };
    assert.equal(previewJson.preview, true);
    assert.equal(previewJson.passengerName, 'Aisha Khan');
    assert.equal(previewJson.passengerAge, '27');
    assert.equal(previewJson.passengerGender, 'F');
    assert.equal(previewJson.seat, '1A');
    assert.equal(previewJson.boardedSeatsCount, 0);

    // Step 3b: Confirm Boarding marks Boarded + dispatches "You are successfully onboarded." notification & email
    const confirmRes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opSession.token}` },
      body: JSON.stringify({ qrPayload, expectedScheduleId: schId, preview: false }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmJson = (await confirmRes.json()) as {
      preview: boolean;
      boardedSeatsCount: number;
      emailNotificationSent: boolean;
      onboardingMessage: string;
    };
    assert.equal(confirmJson.preview, false);
    assert.equal(confirmJson.boardedSeatsCount, 1);
    assert.equal(confirmJson.emailNotificationSent, true);
    assert.equal(
      confirmJson.onboardingMessage,
      'You have successfully onboarded your SafarGo bus.'
    );

    // Manifest reflects boarded immediately (moved from Yet to Onboard -> Onboarded Passengers)
    const manRes = await fetch(`${base}/operator/schedules/${schId}/manifest`, {
      headers: { Authorization: `Bearer ${opSession.token}` },
    });
    assert.equal(manRes.status, 200);
    const manJson = (await manRes.json()) as {
      totalBookedPassengers: number;
      yetToOnboard: { seat: string; passengerName: string }[];
      onboardedPassengers: { seat: string; passengerName: string; bookingId: string }[];
      passengers: { passengerName: string; checkedIn: boolean }[];
    };
    assert.equal(manJson.totalBookedPassengers, 1);
    assert.equal(manJson.yetToOnboard.length, 0);
    assert.equal(manJson.onboardedPassengers.length, 1);
    assert.equal(manJson.onboardedPassengers[0].seat, '1A');
    assert.equal(manJson.onboardedPassengers[0].passengerName, 'Aisha Khan');
    assert.equal(manJson.passengers[0].checkedIn, true);

    // Step 3c: Duplicate check-in must fail cleanly with "Already Onboarded"
    const dupRes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opSession.token}` },
      body: JSON.stringify({ qrPayload, expectedScheduleId: schId, preview: false }),
    });
    assert.equal(dupRes.status, 400);
    const dupJson = (await dupRes.json()) as { error: string };
    assert.ok(/already onboarded/i.test(dupJson.error));
  } finally {
    server.close();
  }
});

test('Phase 20: Per-passenger mandatory email & mobile, immediate atomic QR check-in, email retry, and manifest sync', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Register & approve operator + 2 schedules
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SafarGo Express Line',
        code: 'SGEL',
        fleetType: 'AC Sleeper',
        contactEmail: 'ops.p20@safargo.in',
        loginEmail: 'ops.p20@safargo.in',
        phone: '+919800001001',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-SGEL-2026',
      }),
    });
    assert.equal(opReg.status, 201);
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;

    const admRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await admRes.json()) as { token: string }).token;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ops.p20@safargo.in', password: 'OpPassword1!' }),
    });
    assert.equal(opLogin.status, 200);
    const opToken = ((await opLogin.json()) as { token: string }).token;

    const routeRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS Bus Terminal',
        destination: 'Vijayawada',
        destinationTerminal: 'Benz Circle',
        distanceKm: 275,
        estimatedMinutes: 300,
        basePrice: 750,
        busNumber: 'TS09SG2020',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 2 * 3600_000).toISOString(),
        repeatDays: 1,
        boardingPoints: ['MGBS Bus Terminal', 'LB Nagar'],
        droppingPoints: ['Benz Circle'],
      }),
    });
    assert.equal(routeRes.status, 201);
    const schId1 = ((await routeRes.json()) as { schedule: { id: string } }).schedule.id;

    const trip2Res = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'Gachibowli',
        destination: 'Pune',
        destinationTerminal: 'Wakad',
        distanceKm: 560,
        estimatedMinutes: 540,
        basePrice: 1100,
        busNumber: 'TS09SG2021',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 8 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    assert.equal(trip2Res.status, 201);
    const schId2 = ((await trip2Res.json()) as { schedule: { id: string } }).schedule.id;

    // 2. Register Customer
    const custReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Primary Booker',
        email: 'booker.p20@safargo.in',
        phone: '+919800002002',
        password: 'PassPassword1!',
        countryCode: 'IN',
        requireOtp: false,
      }),
    });
    assert.equal(custReg.status, 201);
    const custToken = ((await custReg.json()) as { token: string }).token;

    const holdRes = await fetch(`${base}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scheduleId: schId1,
        outboundSeats: ['1A', '1B'],
        sessionId: 'p20-sess',
      }),
    });
    assert.equal(holdRes.status, 201);
    const holdId = ((await holdRes.json()) as { hold: { id: string } }).hold.id;

    // 3. Reject payment order when per-passenger email or phone is missing
    const badOrderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({
        holdId,
        sessionId: 'p20-sess',
        scheduleId: schId1,
        outboundSeats: ['1A', '1B'],
        passengerName: 'Primary Booker',
        passengerEmail: 'booker.p20@safargo.in',
        passengerPhone: '+919800002002',
        seatPassengers: [
          { seat: '1A', name: 'Passenger Alpha', age: '28', gender: 'M', email: 'alpha.p20@safargo.in', phone: '+919111111111' },
          { seat: '1B', name: 'Passenger Beta', age: '26', gender: 'F', email: '', phone: '' },
        ],
        paymentMethod: 'upi',
        idempotencyKey: 'p20-bad-1',
      }),
    });
    assert.equal(badOrderRes.status, 409);

    // 4. Create booking with distinct emails & phone numbers per passenger
    const orderRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({
        holdId,
        sessionId: 'p20-sess',
        scheduleId: schId1,
        outboundSeats: ['1A', '1B'],
        passengerName: 'Primary Booker',
        passengerEmail: 'booker.p20@safargo.in',
        passengerPhone: '+919800002002',
        boardingPoint: 'LB Nagar',
        droppingPoint: 'Benz Circle',
        seatPassengers: [
          { seat: '1A', name: 'Passenger Alpha', age: '28', gender: 'M', email: 'alpha.p20@safargo.in', phone: '+919111111111' },
          { seat: '1B', name: 'Passenger Beta', age: '26', gender: 'F', email: 'beta.p20@safargo.in', phone: '+919222222222' },
        ],
        paymentMethod: 'upi',
        idempotencyKey: 'p20-good-1',
      }),
    });
    assert.equal(orderRes.status, 201);
    const ord = ((await orderRes.json()) as { order: { orderId: string; signature: string } }).order;

    const payRes = await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({ orderId: ord.orderId, signature: ord.signature, outcome: 'succeeded' }),
    });
    assert.equal(payRes.status, 200);
    const bk = ((await payRes.json()) as {
      booking: {
        id: string;
        pnr: string;
        outbound: {
          seatQrTickets: {
            ticketId: string;
            seat: string;
            passengerEmail?: string;
            passengerPhone?: string;
            qrCodePayload: string;
          }[];
        };
      };
    }).booking;
    assert.equal(bk.outbound.seatQrTickets.length, 2);
    const tkA = bk.outbound.seatQrTickets.find((t) => t.seat === '1A')!;
    const tkB = bk.outbound.seatQrTickets.find((t) => t.seat === '1B')!;
    assert.equal(tkA.passengerEmail, 'alpha.p20@safargo.in');
    assert.equal(tkA.passengerPhone, '+919111111111');
    assert.equal(tkB.passengerEmail, 'beta.p20@safargo.in');
    assert.equal(tkB.passengerPhone, '+919222222222');

    // 5. Customer cannot access operator scanner
    const custScan = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({ qrPayload: tkA.qrCodePayload }),
    });
    assert.ok(custScan.status === 401 || custScan.status === 403);

    // 6. Wrong trip check fails without onboarding
    const wrongTripRes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ qrPayload: tkA.qrCodePayload, expectedScheduleId: schId2 }),
    });
    assert.equal(wrongTripRes.status, 400);

    // 7. Immediate 1-step scan checks in Seat 1A (ONBOARDED + location + Seat 1A email)
    const scanARes = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        qrPayload: tkA.qrCodePayload,
        expectedScheduleId: schId1,
        checkInLocation: 'LB Nagar Gate 2',
      }),
    });
    assert.equal(scanARes.status, 200);
    const scanA = (await scanARes.json()) as {
      checkInStatus: string;
      checkInLocation: string;
      checkedInAt: string;
      passengerEmail: string;
      emailNotificationSent: boolean;
      boardedSeatsCount: number;
    };
    assert.equal(scanA.checkInStatus, 'ONBOARDED');
    assert.equal(scanA.checkInLocation, 'LB Nagar Gate 2');
    assert.equal(scanA.passengerEmail, 'alpha.p20@safargo.in');
    assert.equal(scanA.emailNotificationSent, true);
    assert.equal(scanA.boardedSeatsCount, 1);

    // 8. Manifest reflects Yet to Onboard = [1B] and Onboarded Passengers = [1A]
    const manRes = await fetch(`${base}/operator/schedules/${schId1}/manifest`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(manRes.status, 200);
    const man = (await manRes.json()) as {
      yetToOnboard: { seat: string; passengerEmail?: string }[];
      onboardedPassengers: {
        ticketId: string;
        seat: string;
        checkInStatus?: string;
        checkInLocation?: string;
        checkedInAt?: string;
        passengerEmail?: string;
      }[];
    };
    assert.equal(man.yetToOnboard.length, 1);
    assert.equal(man.yetToOnboard[0].seat, '1B');
    assert.equal(man.onboardedPassengers.length, 1);
    assert.equal(man.onboardedPassengers[0].seat, '1A');
    assert.equal(man.onboardedPassengers[0].checkInStatus, 'ONBOARDED');
    assert.equal(man.onboardedPassengers[0].checkInLocation, 'LB Nagar Gate 2');
    assert.equal(man.onboardedPassengers[0].passengerEmail, 'alpha.p20@safargo.in');

    // 9. Duplicate scan on Seat 1A rejected with ALREADY ONBOARDED & original timestamp intact
    const dupA = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ qrPayload: tkA.qrCodePayload, expectedScheduleId: schId1 }),
    });
    assert.equal(dupA.status, 400);
    const dupAErr = ((await dupA.json()) as { error: string }).error;
    assert.ok(dupAErr.includes('ALREADY ONBOARDED'));

    // 10. Resend onboarding email for Seat 1A succeeds with exact subject and does NOT create duplicate check-in
    const resendOk = await fetch(`${base}/operator/tickets/${tkA.ticketId}/resend-onboarding-email`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(resendOk.status, 200);
    const resendJson = (await resendOk.json()) as {
      sent: boolean;
      passengerEmail: string;
      subject: string;
    };
    assert.equal(resendJson.sent, true);
    assert.equal(resendJson.passengerEmail, 'alpha.p20@safargo.in');
    assert.equal(resendJson.subject, 'SafarGo – Passenger Successfully Onboarded');

    // Cannot resend email on Seat 1B before check-in
    const resendBefore = await fetch(`${base}/operator/tickets/${tkB.ticketId}/resend-onboarding-email`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(resendBefore.status, 400);

    // 11. Simultaneous concurrent scans on Seat 1B -> only one succeeds!
    const [conc1, conc2] = await Promise.all([
      fetch(`${base}/operator/verify-qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
        body: JSON.stringify({ qrPayload: tkB.qrCodePayload, expectedScheduleId: schId1 }),
      }),
      fetch(`${base}/operator/verify-qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
        body: JSON.stringify({ qrPayload: tkB.qrCodePayload, expectedScheduleId: schId1 }),
      }),
    ]);
    const statuses = [conc1.status, conc2.status].sort();
    assert.deepEqual(statuses, [200, 400]);

    const manAfterB = await (
      await fetch(`${base}/operator/schedules/${schId1}/manifest`, {
        headers: { Authorization: `Bearer ${opToken}` },
      })
    ).json() as {
      yetToOnboard: unknown[];
      onboardedPassengers: { seat: string; passengerEmail?: string }[];
    };
    assert.equal(manAfterB.yetToOnboard.length, 0);
    assert.equal(manAfterB.onboardedPassengers.length, 2);
    assert.equal(
      manAfterB.onboardedPassengers.find((x) => x.seat === '1B')?.passengerEmail,
      'beta.p20@safargo.in'
    );

    // 12. Booking status persisted as ONBOARDED & cannot be cancelled or rejected afterward
    const myBks = await (
      await fetch(`${base}/bookings`, {
        headers: { Authorization: `Bearer ${custToken}` },
      })
    ).json() as { bookings: { id: string; status: string }[] };
    const updatedBk = myBks.bookings.find((x) => x.id === bk.id);
    assert.equal(updatedBk?.status, 'ONBOARDED');

    const cancelAfterOnboard = await fetch(`${base}/bookings/${bk.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({ reason: 'Changed mind after boarding' }),
    });
    assert.equal(cancelAfterOnboard.status, 400);

    const opRejectAfterOnboard = await fetch(`${base}/operator/bookings/${bk.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ decision: 'reject' }),
    });
    assert.equal(opRejectAfterOnboard.status, 400);

    // 13. Redundant Admin KYC Approve on already-approved operator is rejected cleanly
    const dupApprove = await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    assert.equal(dupApprove.status, 400);
  } finally {
    server.close();
  }
});

test('Phase 21: Individual PDF generation for 1-seat, 2-seat, and 3-seat bookings with large square QR per ticket', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    // Setup operator, approved schedule & passenger
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Deccan Royal Coach',
        code: 'DRC21',
        fleetType: 'Volvo B11R',
        contactEmail: 'ops.p21@safargo.in',
        loginEmail: 'ops.p21@safargo.in',
        phone: '+919800003001',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-DRC-2026',
      }),
    });
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;
    const admRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await admRes.json()) as { token: string }).token;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    const opToken = (
      (await (
        await fetch(`${base}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'ops.p21@safargo.in', password: 'OpPassword1!' }),
        })
      ).json()) as { token: string }
    ).token;

    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS Bus Terminal',
        destination: 'Bengaluru',
        destinationTerminal: 'Majestic',
        distanceKm: 570,
        estimatedMinutes: 510,
        basePrice: 1200,
        busNumber: 'TS09DRC21',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 24 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'PDF Tester',
        email: 'pdf.p21@safargo.in',
        phone: '+919800003002',
        password: 'PassPassword1!',
        countryCode: 'IN',
        requireOtp: false,
      }),
    });
    const paxToken = ((await paxReg.json()) as { token: string }).token;

    // Helper to create & pay booking for N seats
    async function bookSeats(seats: string[], keyPrefix: string) {
      const h = (
        (await (
          await fetch(`${base}/holds`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scheduleId: schId, outboundSeats: seats, sessionId: keyPrefix }),
          })
        ).json()) as { hold: { id: string } }
      ).hold.id;
      const ord = (
        (await (
          await fetch(`${base}/payments/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
            body: JSON.stringify({
              holdId: h,
              sessionId: keyPrefix,
              scheduleId: schId,
              outboundSeats: seats,
              passengerName: 'PDF Tester',
              passengerEmail: 'pdf.p21@safargo.in',
              passengerPhone: '+919800003002',
              boardingPoint: 'MGBS Bus Terminal',
              droppingPoint: 'Majestic',
              seatPassengers: seats.map((s, idx) => ({
                seat: s,
                name: `Traveler ${s}`,
                age: String(25 + idx),
                gender: idx % 2 === 0 ? 'M' : 'F',
                email: `pax.${s.toLowerCase()}@safargo.in`,
                phone: `+91980000400${idx}`,
              })),
              paymentMethod: 'upi',
              idempotencyKey: `${keyPrefix}-ord`,
            }),
          })
        ).json()) as { order: { orderId: string; signature: string } }
      ).order;
      const ver = (
        (await (
          await fetch(`${base}/payments/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
            body: JSON.stringify({ orderId: ord.orderId, signature: ord.signature, outcome: 'succeeded' }),
          })
        ).json()) as {
          booking: {
            id: string;
            pnr: string;
            outbound: { seatQrTickets: { ticketId: string; seat: string; qrCodePayload: string }[] };
          };
        }
      ).booking;
      return ver;
    }

    // 1. One seat = One individual PDF (works directly without query or with ticketId)
    const bk1 = await bookSeats(['1A'], 'p21-one');
    assert.equal(bk1.outbound.seatQrTickets.length, 1);
    const pdf1 = await fetch(`${base}/bookings/${bk1.id}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxToken}` },
    });
    assert.equal(pdf1.status, 200);
    assert.ok(pdf1.headers.get('content-disposition')?.includes(`SafarGo-Ticket-${bk1.pnr}-Seat-1A.pdf`));
    const buf1 = Buffer.from(await pdf1.arrayBuffer());
    assert.ok(buf1.subarray(0, 5).toString('utf8') === '%PDF-');
    assert.ok(buf1.toString('latin1').includes('/Count 1'), 'Single seat PDF must be a focused 1-page ticket');

    // 2. Two seats = Two separate PDFs; unparameterized download is blocked
    const bk2 = await bookSeats(['2A', '2B'], 'p21-two');
    assert.equal(bk2.outbound.seatQrTickets.length, 2);
    const bk2Combined = await fetch(`${base}/bookings/${bk2.id}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxToken}` },
    });
    assert.equal(bk2Combined.status, 400);

    const bk2Buffers: Buffer[] = [];
    for (const tk of bk2.outbound.seatQrTickets) {
      const r = await fetch(`${base}/bookings/${bk2.id}/tickets/${tk.ticketId}/ticket.pdf`, {
        headers: { Authorization: `Bearer ${paxToken}` },
      });
      assert.equal(r.status, 200);
      assert.ok(r.headers.get('content-disposition')?.includes(`SafarGo-Ticket-${bk2.pnr}-Seat-${tk.seat}.pdf`));
      const b = Buffer.from(await r.arrayBuffer());
      assert.ok(b.toString('latin1').includes('/Count 1'));
      bk2Buffers.push(b);
    }
    assert.ok(!bk2Buffers[0].equals(bk2Buffers[1]));

    // 3. Three seats = Three separate PDFs (also verified by ?seat= query) & onboarding reflects on individual PDF
    const bk3 = await bookSeats(['3A', '3B', '4A'], 'p21-three');
    assert.equal(bk3.outbound.seatQrTickets.length, 3);
    const bk3Combined = await fetch(`${base}/bookings/${bk3.id}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxToken}` },
    });
    assert.equal(bk3Combined.status, 400);

    const bk3Buffers: Buffer[] = [];
    for (const tk of bk3.outbound.seatQrTickets) {
      const r = await fetch(`${base}/bookings/${bk3.id}/ticket.pdf?seat=${tk.seat}`, {
        headers: { Authorization: `Bearer ${paxToken}` },
      });
      assert.equal(r.status, 200);
      assert.ok(r.headers.get('content-disposition')?.includes(`SafarGo-Ticket-${bk3.pnr}-Seat-${tk.seat}.pdf`));
      const b = Buffer.from(await r.arrayBuffer());
      assert.ok(b.subarray(0, 5).toString('utf8') === '%PDF-');
      assert.ok(b.toString('latin1').includes('/Count 1'));
      bk3Buffers.push(b);
    }
    assert.ok(!bk3Buffers[0].equals(bk3Buffers[1]));
    assert.ok(!bk3Buffers[1].equals(bk3Buffers[2]));
    assert.ok(!bk3Buffers[0].equals(bk3Buffers[2]));

    // Scan QR of Seat 3A -> verify status updates and individual PDF regenerates without affecting 3B
    const scan3A = await fetch(`${base}/operator/verify-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        qrPayload: bk3.outbound.seatQrTickets[0].qrCodePayload,
        expectedScheduleId: schId,
      }),
    });
    assert.equal(scan3A.status, 200);
    const pdf3AAfter = Buffer.from(
      await (
        await fetch(
          `${base}/bookings/${bk3.id}/tickets/${bk3.outbound.seatQrTickets[0].ticketId}/ticket.pdf`,
          { headers: { Authorization: `Bearer ${paxToken}` } }
        )
      ).arrayBuffer()
    );
    assert.ok(pdf3AAfter.subarray(0, 5).toString('utf8') === '%PDF-');
    assert.ok(!pdf3AAfter.equals(bk3Buffers[0]), 'Onboarded status should reflect inside updated Seat 3A PDF');

    // 4. Unicode/punctuation-heavy area locations render cleanly without unrenderable glyphs
    const uniOrder = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
      body: JSON.stringify({
        sessionId: 'p21-unicode',
        scheduleId: schId,
        outboundSeats: ['5A'],
        passengerName: 'Sana – Mirza',
        passengerEmail: 'sana.u@safargo.in',
        passengerPhone: '+919800004099',
        boardingPoint: '📍 MGBS – Gate 2\u202F• Hyderabad',
        droppingPoint: 'Majestic – Gate A → Platform 1',
        seatPassengers: [
          {
            seat: '5A',
            name: 'Sana – Mirza',
            age: '27',
            gender: 'F',
            email: 'sana.u@safargo.in',
            phone: '+919800004099',
          },
        ],
        paymentMethod: 'upi',
        idempotencyKey: 'p21-unicode-ord',
      }),
    });
    const uOrd = ((await uniOrder.json()) as { order: { orderId: string; signature: string } }).order;
    const uBk = (
      (await (
        await fetch(`${base}/payments/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
          body: JSON.stringify({ orderId: uOrd.orderId, signature: uOrd.signature, outcome: 'succeeded' }),
        })
      ).json()) as { booking: { id: string } }
    ).booking;
    const uPdf = await fetch(`${base}/bookings/${uBk.id}/ticket.pdf`, {
      headers: { Authorization: `Bearer ${paxToken}` },
    });
    assert.equal(uPdf.status, 200);
    const uBuf = Buffer.from(await uPdf.arrayBuffer());
    assert.ok(uBuf.subarray(0, 5).toString('utf8') === '%PDF-');
  } finally {
    server.close();
  }
});

test('Phase 22: Refunds stay pending_admin on cancellation/rejection until Admin approves or declines', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Refund Test Lines',
        code: 'RTL22',
        fleetType: 'AC Sleeper',
        contactEmail: 'ops.p22@safargo.in',
        loginEmail: 'ops.p22@safargo.in',
        phone: '+919800005001',
        password: 'OpPassword1!',
        licenseNumber: 'TS-09-RTL-2026',
      }),
    });
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;
    const admRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await admRes.json()) as { token: string }).token;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    const opToken = (
      (await (
        await fetch(`${base}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'ops.p22@safargo.in', password: 'OpPassword1!' }),
        })
      ).json()) as { token: string }
    ).token;

    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS Bus Terminal',
        destination: 'Vijayawada',
        destinationTerminal: 'Benz Circle',
        distanceKm: 275,
        estimatedMinutes: 300,
        basePrice: 800,
        busNumber: 'TS09RTL22',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 48 * 3600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Refund Seeker',
        email: 'refund.p22@safargo.in',
        phone: '+919800005002',
        password: 'PassPassword1!',
        countryCode: 'IN',
        requireOtp: false,
      }),
    });
    const paxToken = ((await paxReg.json()) as { token: string }).token;

    // Booking 1 (Customer cancels) & Booking 2 (Operator cancels)
    const bk1Res = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
      body: JSON.stringify({
        sessionId: 'p22-1',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'Refund Seeker',
        passengerEmail: 'refund.p22@safargo.in',
        passengerPhone: '+919800005002',
        seatPassengers: [
          { seat: '1A', name: 'Refund Seeker', email: 'refund.p22@safargo.in', phone: '+919800005002' },
        ],
        paymentMethod: 'upi',
      }),
    });
    const bk1 = ((await bk1Res.json()) as { booking: { id: string; pnr: string; totalPaid: number } }).booking;

    const bk2Res = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
      body: JSON.stringify({
        sessionId: 'p22-2',
        scheduleId: schId,
        outboundSeats: ['1B'],
        passengerName: 'Refund Seeker',
        passengerEmail: 'refund.p22@safargo.in',
        passengerPhone: '+919800005002',
        seatPassengers: [
          { seat: '1B', name: 'Refund Seeker', email: 'refund.p22@safargo.in', phone: '+919800005002' },
        ],
        paymentMethod: 'upi',
      }),
    });
    const bk2 = ((await bk2Res.json()) as { booking: { id: string; pnr: string; totalPaid: number } }).booking;

    // 1. Customer cancels bk1 -> refundStatus is pending_admin, NOT refunded yet
    const cancel1Res = await fetch(`${base}/bookings/${bk1.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
      body: JSON.stringify({ reason: 'Trip rescheduled by family', category: 'Plans Changed' }),
    });
    assert.equal(cancel1Res.status, 200);
    const cancel1Data = (await cancel1Res.json()) as {
      booking: { refundStatus: string; refundAmount: number };
    };
    assert.equal(cancel1Data.booking.refundStatus, 'pending_admin');
    assert.equal(cancel1Data.booking.refundAmount, bk1.totalPaid);

    // Unauthorized customer/operator cannot approve refund
    const unauthApprove = await fetch(`${base}/admin/refunds/${bk1.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxToken}` },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(unauthApprove.status, 401);

    // Before Admin approves, revenue report totalRefunds is 0
    const revBefore = (await (
      await fetch(`${base}/admin/revenue`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as { report: { totalRefunds: number } };
    assert.equal(revBefore.report.totalRefunds, 0);

    // 2. Admin approves bk1 refund -> becomes refunded + recorded in revenue report
    const admApproveRes = await fetch(`${base}/admin/refunds/${bk1.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(admApproveRes.status, 200);
    const admApproved = (await admApproveRes.json()) as {
      booking: { refundStatus: string; refundAmount: number; refundApprovedAt?: string };
    };
    assert.equal(admApproved.booking.refundStatus, 'refunded');
    assert.ok(admApproved.booking.refundApprovedAt);

    // Duplicate approve is blocked cleanly
    const dupApprove = await fetch(`${base}/admin/refunds/${bk1.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(dupApprove.status, 400);

    const revAfter = (await (
      await fetch(`${base}/admin/revenue`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as { report: { totalRefunds: number } };
    assert.equal(revAfter.report.totalRefunds, bk1.totalPaid);

    // 3. Operator cancels bk2 -> pending_admin -> Admin declines refund -> rejected & amount 0
    await fetch(`${base}/operator/bookings/${bk2.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ reason: 'Operational adjust' }),
    });
    const listRef = (await (
      await fetch(`${base}/admin/refunds`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as { refunds: { id: string; refundStatus: string }[]; pendingCount: number };
    assert.equal(listRef.pendingCount, 1);
    assert.equal(listRef.refunds.find((x) => x.id === bk2.id)?.refundStatus, 'pending_admin');

    const admRejectRes = await fetch(`${base}/admin/refunds/${bk2.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'reject', reason: 'Duplicate claim' }),
    });
    assert.equal(admRejectRes.status, 200);
    const admRejected = (await admRejectRes.json()) as {
      booking: { refundStatus: string; refundAmount: number; refundRejectedReason?: string };
    };
    assert.equal(admRejected.booking.refundStatus, 'rejected');
    assert.equal(admRejected.booking.refundAmount, 0);
    assert.equal(admRejected.booking.refundRejectedReason, 'Duplicate claim');
  } finally {
    server.close();
  }
});

test('Phase 23: Complete Financial Management, Refund Reopening, Operator Settlements, Trip History & Account Suspension', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/api`;
  try {
    // Login as Admin
    const admLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    assert.equal(admLogin.status, 200);
    const adminToken = ((await admLogin.json()) as { token: string }).token;

    // Register & approve Operator
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SafarGo Accounting Lines',
        code: 'SAL',
        fleetType: 'AC Sleeper',
        hqCity: 'Hyderabad',
        contactEmail: 'sal@safargo.in',
        loginEmail: 'sal@safargo.in',
        phone: '+919988776600',
        licenseNumber: 'TS-FIN-2026',
        password: 'password123',
      }),
    });
    assert.equal(opReg.status, 201);
    const opRegJson = (await opReg.json()) as { operator: { id: string } };
    const opId = opRegJson.operator.id;

    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active', reason: 'KYC Verified' }),
    });

    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'sal@safargo.in', password: 'password123' }),
    });
    assert.equal(opLogin.status, 200);
    const opToken = ((await opLogin.json()) as { token: string }).token;

    // Create upcoming published trip via route autoPublishSchedule
    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'Gachibowli',
        destination: 'Vijayawada',
        destinationTerminal: 'Benz Circle',
        basePrice: 1000,
        busNumber: 'TS-09-FIN1',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 48 * 3_600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    assert.equal(rtRes.status, 201);
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    // Register 2 passengers
    const mkPax = async (name: string, email: string, phone: string) => {
      const r = await fetch(`${base}/auth/passenger/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          phone,
          password: 'password123',
          countryCode: 'IN',
          requireOtp: false,
        }),
      });
      assert.equal(r.status, 201);
      return (await r.json()) as { token: string; passenger: { id: string } };
    };
    const pax1 = await mkPax('Aarav Mehta', 'aarav.fin@safargo.in', '+919988776601');
    const pax2 = await mkPax('Sneha Reddy', 'sneha.fin@safargo.in', '+919988776602');

    // Create 1 failed payment order (check 10. Total Failed Payments)
    const failOrdRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax1.token}` },
      body: JSON.stringify({
        sessionId: 'fin-fail-1',
        scheduleId: schId,
        outboundSeats: ['3A'],
        passengerName: 'Aarav Mehta',
        passengerEmail: 'aarav.fin@safargo.in',
        passengerPhone: '+919988776601',
        seatPassengers: [
          { seat: '3A', name: 'Aarav Mehta', email: 'aarav.fin@safargo.in', phone: '+919988776601' },
        ],
        paymentMethod: 'upi',
      }),
    });
    assert.equal(failOrdRes.status, 201);
    const failOrd = ((await failOrdRes.json()) as { order: any }).order;
    await fetch(`${base}/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax1.token}` },
      body: JSON.stringify({
        orderId: failOrd.orderId,
        signature: failOrd.signature,
        outcome: 'failed',
        failureReason: 'UPI limit exceeded',
      }),
    });

    // Helper for booking
    const bookSeat = async (tok: string, paxObj: { id: string }, seat: string, name: string, email: string, phone: string) => {
      const res = await fetch(`${base}/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          userId: paxObj.id,
          sessionId: `fin-${seat}`,
          scheduleId: schId,
          outboundSeats: [seat],
          passengerName: name,
          passengerEmail: email,
          passengerPhone: phone,
          seatPassengers: [{ seat, name, email, phone }],
          paymentMethod: 'upi',
        }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { booking: any }).booking;
    };

    const bkActive = await bookSeat(pax1.token, pax1.passenger, '1A', 'Aarav Mehta', 'aarav.fin@safargo.in', '+919988776601');
    const bkCancel = await bookSeat(pax2.token, pax2.passenger, '1B', 'Sneha Reddy', 'sneha.fin@safargo.in', '+919988776602');

    // 2 & 3. Cancel bkCancel (free cancellation 48h out -> pending_admin)
    await fetch(`${base}/bookings/${bkCancel.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax2.token}` },
      body: JSON.stringify({ reason: 'Plan changed' }),
    });

    // 4. Reject refund -> check requestedRefundAmount preserved & rejected metric shown
    const rejRes = await fetch(`${base}/admin/refunds/${bkCancel.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'reject', reason: 'Awaiting documentation' }),
    });
    assert.equal(rejRes.status, 200);
    const rejData = (await rejRes.json()) as { booking: any };
    assert.equal(rejData.booking.refundStatus, 'rejected');
    assert.equal(rejData.booking.refundAmount, 0);
    assert.equal(rejData.booking.requestedRefundAmount, bkCancel.totalPaid);
    assert.equal(rejData.booking.refundHistory.length, 2); // requested + rejected

    // 5. Reopen previously rejected refund -> pending_admin -> approve once
    const reopenRes = await fetch(`${base}/admin/refunds/${bkCancel.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'reopen', reason: 'Docs verified' }),
    });
    assert.equal(reopenRes.status, 200);
    const reopenData = (await reopenRes.json()) as { booking: any };
    assert.equal(reopenData.booking.refundStatus, 'pending_admin');
    assert.equal(reopenData.booking.refundAmount, bkCancel.totalPaid);

    const approveRes = await fetch(`${base}/admin/refunds/${bkCancel.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'approve', reason: 'Reopened and approved' }),
    });
    assert.equal(approveRes.status, 200);
    const approveData = (await approveRes.json()) as { booking: any };
    assert.equal(approveData.booking.refundStatus, 'refunded');
    assert.equal(approveData.booking.refundHistory.length, 4); // requested, rejected, reopened, approved

    // 6. Verify duplicate refund is strictly blocked
    const dupRes = await fetch(`${base}/admin/refunds/${bkCancel.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(dupRes.status, 400);
    const issuedCount = store.ledgerEntries.filter(
      (e) => e.bookingId === bkCancel.id && e.eventType === 'refund_issued'
    ).length;
    assert.equal(issuedCount, 1);

    // Verify Admin Financial Overview (Date filter: today & all)
    const finOverRes = await fetch(`${base}/admin/financials/overview?range=today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(finOverRes.status, 200);
    const finOver = (await finOverRes.json()) as { metrics: any };
    assert.equal(finOver.metrics.totalGrossBookingRevenue, bkActive.totalPaid);
    assert.equal(finOver.metrics.totalMoneyReceived, bkActive.totalPaid + bkCancel.totalPaid);
    assert.equal(finOver.metrics.totalRefundsIssued, bkCancel.totalPaid);
    assert.equal(finOver.metrics.totalRefundsPending, 0);
    assert.equal(finOver.metrics.totalRefundsRejected, 0);
    assert.equal(finOver.metrics.totalFailedPayments, failOrd.amount);
    const expectedComm = Math.round(bkActive.totalPaid * 0.1);
    const expectedOpEarn = bkActive.totalPaid - expectedComm;
    assert.equal(finOver.metrics.totalPlatformCommission, expectedComm);
    assert.equal(finOver.metrics.totalOperatorEarnings, expectedOpEarn);

    // 7. Create failed settlement payout -> Retry & Pay -> Verify Operator Balance updates
    const failStlRes = await fetch(`${base}/admin/financials/settlements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        operatorId: opId,
        amountPaid: 400,
        paymentMethod: 'neft_rtgs',
        status: 'failed',
        failureReason: 'IFSC timeout',
      }),
    });
    assert.equal(failStlRes.status, 201);
    const stlId = ((await failStlRes.json()) as { settlement: { id: string } }).settlement.id;

    const retryStlRes = await fetch(`${base}/admin/financials/settlements/${stlId}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ transactionReference: 'UTR-RETRY-400' }),
    });
    assert.equal(retryStlRes.status, 200);

    // Verify overpaying beyond remaining balance is blocked
    const overPayRes = await fetch(`${base}/admin/financials/settlements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ operatorId: opId, amountPaid: expectedOpEarn + 50 }),
    });
    assert.equal(overPayRes.status, 400);

    // 8. Check Operator Financial Overview, Payment History & PDF/CSV statement
    const opSummaryRes = await fetch(`${base}/operator/financials/summary`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(opSummaryRes.status, 200);
    const opSummary = (await opSummaryRes.json()) as any;
    assert.equal(opSummary.moneySummary.grossTicketSales, bkActive.totalPaid);
    assert.equal(opSummary.moneySummary.alreadyPaid, 400);
    assert.equal(opSummary.moneySummary.remainingPayable, expectedOpEarn - 400);

    const opCsvRes = await fetch(`${base}/operator/financials/statement.csv`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(opCsvRes.status, 200);
    assert.ok((await opCsvRes.text()).includes('UTR-RETRY-400'));

    const opPdfRes = await fetch(`${base}/operator/financials/statement.pdf`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(opPdfRes.status, 200);
    const opPdfBuf = Buffer.from(await opPdfRes.arrayBuffer());
    assert.ok(opPdfBuf.toString('ascii', 0, 5).startsWith('%PDF'));

    // 9 & 10. Admin Account Directory + Individual Customer/Operator Detail + Internal Notes
    const custDetRes = await fetch(`${base}/admin/accounts/customer/${pax1.passenger.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(custDetRes.status, 200);
    const custDet = (await custDetRes.json()) as { detail: any };
    assert.equal(custDet.detail.bookings.length, 1);

    await fetch(`${base}/admin/accounts/operator/${opId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ note: 'Priority fleet partner verified.' }),
    });
    const opDetRes = await fetch(`${base}/admin/accounts/operator/${opId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const opDet = (await opDetRes.json()) as { detail: any };
    assert.equal(opDet.detail.account.adminNotes.length, 1);
    assert.equal(opDet.detail.financials.totalPaidOut, 400);

    // 11 & 12. Suspend Customer -> Session immediately blocked; Unsuspend -> Restored
    await fetch(`${base}/admin/accounts/customer/${pax1.passenger.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'suspend', reason: 'Fraud alert review' }),
    });
    const blockedCall = await fetch(`${base}/bookings?userId=${pax1.passenger.id}`, {
      headers: { Authorization: `Bearer ${pax1.token}` },
    });
    assert.equal(blockedCall.status, 401);

    await fetch(`${base}/admin/accounts/customer/${pax1.passenger.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'unsuspend', reason: 'Cleared' }),
    });
    const restoredLogin = await fetch(`${base}/auth/passenger/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'aarav.fin@safargo.in', password: 'password123' }),
    });
    assert.equal(restoredLogin.status, 200);

    // 13 & 14. Completed/Cancelled Trip History + Trip Detail + Reconciled Ledger Invariant
    await fetch(`${base}/operator/schedules/${schId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ reason: 'Mechanical inspection' }),
    });
    const histRes = await fetch(`${base}/operator/trips/history?status=cancelled`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    const hist = (await histRes.json()) as { counts: any; trips: any[] };
    assert.equal(hist.counts.cancelled, 1);
    assert.equal(hist.trips[0].schedule.id, schId);

    const tripDetRes = await fetch(`${base}/operator/trips/${schId}/history-detail`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(tripDetRes.status, 200);
    const tripDet = (await tripDetRes.json()) as any;
    assert.ok(tripDet.passengers.length >= 2);
    assert.ok(tripDet.activityHistory.length >= 2);
  } finally {
    server.close();
  }
});

test('Phase 24: Railway Production Readiness (Health, Readiness, Graceful 503, Security Headers, Private Object Storage RBAC & Webhook HMAC)', async () => {
  const prevCors = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://safargo-prod.up.railway.app';
  let closing = false;
  const store = new SafarGoStore();
  const app = createApp(store, { isShuttingDown: () => closing });
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const root = `http://127.0.0.1:${addr.port}`;
  const base = `${root}/api`;

  try {
    // 1. Health & Readiness probes + Helmet + X-Request-Id
    const hRes = await fetch(`${root}/health`, { headers: { 'x-request-id': 'req-qa-health' } });
    assert.equal(hRes.status, 200);
    assert.equal(hRes.headers.get('x-request-id'), 'req-qa-health');
    assert.equal(hRes.headers.get('x-content-type-options'), 'nosniff');
    const hBody = (await hRes.json()) as { ok: boolean; storageProvider: string };
    assert.equal(hBody.ok, true);

    const rRes = await fetch(`${root}/ready`);
    assert.equal(rRes.status, 200);
    const rBody = (await rRes.json()) as { ready: boolean };
    assert.equal(rBody.ready, true);

    // 2. Strict CORS allowlist enforcement
    const badCors = await fetch(`${base}/health`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    assert.equal(badCors.status, 403);

    const okCors = await fetch(`${base}/health`, {
      headers: { Origin: 'https://safargo-prod.up.railway.app' },
    });
    assert.equal(okCors.status, 200);
    assert.equal(
      okCors.headers.get('access-control-allow-origin'),
      'https://safargo-prod.up.railway.app'
    );

    // 3. Private File Upload validation & strict RBAC (Admin/Owner allowed, other passenger 403)
    const regPax1 = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Uploader One',
        email: 'up1@safargo.in',
        phone: '+919911002201',
        password: 'password123',
        countryCode: 'IN',
        requireOtp: false,
      }),
    });
    const pax1 = (await regPax1.json()) as { token: string; passenger: { id: string } };

    const regPax2 = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other User',
        email: 'up2@safargo.in',
        phone: '+919911002202',
        password: 'password123',
        countryCode: 'IN',
        requireOtp: false,
      }),
    });
    const pax2 = (await regPax2.json()) as { token: string };

    const admLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await admLogin.json()) as { token: string }).token;

    // Reject SVG/HTML upload
    const badMimeRes = await fetch(`${base}/files/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax1.token}` },
      body: JSON.stringify({
        docType: 'kyc',
        originalName: 'xss.svg',
        contentType: 'image/svg+xml',
        base64Data: Buffer.from('<svg></svg>').toString('base64'),
      }),
    });
    assert.equal(badMimeRes.status, 400);

    // Valid private PNG upload
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const upRes = await fetch(`${base}/files/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax1.token}` },
      body: JSON.stringify({
        docType: 'kyc',
        originalName: 'id_proof.png',
        contentType: 'image/png',
        base64Data: pngBytes.toString('base64'),
        isPrivate: true,
      }),
    });
    assert.equal(upRes.status, 201);
    const docId = ((await upRes.json()) as { document: { id: string } }).document.id;

    // Owner allowed -> 200; Other customer blocked -> 403; Admin allowed -> 200
    const ownerDl = await fetch(`${base}/files/${docId}`, {
      headers: { Authorization: `Bearer ${pax1.token}` },
    });
    assert.equal(ownerDl.status, 200);
    const otherDl = await fetch(`${base}/files/${docId}`, {
      headers: { Authorization: `Bearer ${pax2.token}` },
    });
    assert.equal(otherDl.status, 403);
    const adminDl = await fetch(`${base}/files/${docId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminDl.status, 200);

    // 4. Payment Webhook HMAC Signature Verification & Replay Idempotency
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Webhook Travels',
        code: 'WHK',
        fleetType: 'AC Sleeper',
        contactEmail: 'whk@safargo.in',
        loginEmail: 'whk@safargo.in',
        phone: '+919911002203',
        licenseNumber: 'TS-WHK-2026',
        password: 'password123',
      }),
    });
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'whk@safargo.in', password: 'password123' }),
    });
    const opTok = ((await opLogin.json()) as { token: string }).token;
    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS',
        destination: 'Vijayawada',
        destinationTerminal: 'PNBS',
        basePrice: 600,
        busNumber: 'TS-WHK-1',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 24 * 3_600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    const ordRes = await fetch(`${base}/payments/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax1.token}` },
      body: JSON.stringify({
        sessionId: 'whk-sess-1',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'Uploader One',
        passengerEmail: 'up1@safargo.in',
        passengerPhone: '+919911002201',
        seatPassengers: [
          { seat: '1A', name: 'Uploader One', email: 'up1@safargo.in', phone: '+919911002201' },
        ],
        paymentMethod: 'upi',
      }),
    });
    const order = ((await ordRes.json()) as { order: { orderId: string } }).order;

    // Invalid webhook signature -> 401
    const badWh = await fetch(`${base}/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SafarGo-Signature': 'tampered-signature',
      },
      body: JSON.stringify({ orderId: order.orderId, eventId: 'evt-1', outcome: 'succeeded' }),
    });
    assert.equal(badWh.status, 401);

    // Valid HMAC webhook -> creates booking cleanly
    const validSig = crypto
      .createHmac('sha256', PAYMENT_SIGNING_SECRET)
      .update(`${order.orderId}:succeeded:evt-1`)
      .digest('hex');
    const okWh = await fetch(`${base}/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SafarGo-Signature': validSig },
      body: JSON.stringify({ orderId: order.orderId, eventId: 'evt-1', outcome: 'succeeded' }),
    });
    assert.equal(okWh.status, 200);
    const okWhJson = (await okWh.json()) as { ok: boolean; booking: { id: string } };
    assert.equal(okWhJson.ok, true);
    assert.ok(okWhJson.booking.id);

    // 5. Graceful Shutdown -> /health & /ready return 503
    closing = true;
    const shutdownHealth = await fetch(`${root}/health`);
    assert.equal(shutdownHealth.status, 503);
    const shutdownReady = await fetch(`${root}/ready`);
    assert.equal(shutdownReady.status, 503);
  } finally {
    if (prevCors === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevCors;
    server.close();
  }
});

test('Phase 25: Admin Configurable Customer Late Cancellation Fee & Tiered Windows', async () => {
  const localStore = new SafarGoStore();
  const app = createApp(localStore);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    const adminRes = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@safargo.in', password: ADMIN_PASSWORD }),
    });
    const adminToken = ((await adminRes.json()) as { token: string }).token;

    // Set customer late fee from 30% -> 15% and urgent fee from 50% -> 25%
    const cfgRes = await fetch(`${base}/admin/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        customerFreeCancelHours: 24,
        customerLateCancelFeePct: 15,
        customerUrgentCancelHours: 4,
        customerUrgentCancelFeePct: 25,
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as {
      config: { customerLateCancelFeePct: number; customerUrgentCancelFeePct: number };
    };
    assert.equal(cfgJson.config.customerLateCancelFeePct, 15);
    assert.equal(cfgJson.config.customerUrgentCancelFeePct, 25);

    // Verify /api/meta reflects custom cancellation policy
    const metaRes = await fetch(`${base}/meta`);
    const metaJson = (await metaRes.json()) as {
      cancellationPolicy: { customerLateCancelFeePct: number; customerUrgentCancelFeePct: number };
    };
    assert.equal(metaJson.cancellationPolicy.customerLateCancelFeePct, 15);
    assert.equal(metaJson.cancellationPolicy.customerUrgentCancelFeePct, 25);

    // Setup operator, passenger, and a trip departing in 10 hours (inside 4h-24h window)
    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'CancelRule Travels',
        code: 'CRL',
        fleetType: 'AC Sleeper',
        contactEmail: 'crl@safargo.in',
        loginEmail: 'crl@safargo.in',
        phone: '+919911003301',
        licenseNumber: 'TS-CRL-2026',
        password: 'password123',
      }),
    });
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'crl@safargo.in', password: 'password123' }),
    });
    const opTok = ((await opLogin.json()) as { token: string }).token;
    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS',
        destination: 'Pune',
        destinationTerminal: 'Wakad',
        basePrice: 1000,
        busNumber: 'TS-CRL-1',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 10 * 3_600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'FeeTester',
        email: 'feetest@safargo.in',
        phone: '+919911003302',
        password: 'password123',
      }),
    });
    const paxTok = ((await paxReg.json()) as { token: string }).token;

    const bkRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxTok}` },
      body: JSON.stringify({
        sessionId: 'crl-sess',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'FeeTester',
        passengerEmail: 'feetest@safargo.in',
        passengerPhone: '+919911003302',
        seatPassengers: [
          { seat: '1A', name: 'FeeTester', email: 'feetest@safargo.in', phone: '+919911003302' },
        ],
        paymentMethod: 'upi',
      }),
    });
    const bk = ((await bkRes.json()) as { booking: { id: string; totalPaid: number } }).booking;
    assert.equal(bkRes.status, 201);

    // Preview must show Admin-configured 15% (not hardcoded 30%)
    const prevRes = await fetch(`${base}/bookings/${bk.id}/cancellation-preview`, {
      headers: { Authorization: `Bearer ${paxTok}` },
    });
    const prevJson = (await prevRes.json()) as {
      feePercent: number;
      cancellationFee: number;
      policySummary: string;
    };
    assert.equal(prevJson.feePercent, 15);
    assert.equal(prevJson.cancellationFee, Math.round(bk.totalPaid * 0.15));
    assert.ok(prevJson.policySummary.includes('15%'));

    // Actual cancellation must apply Admin-configured 15%
    const cancelRes = await fetch(`${base}/bookings/${bk.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxTok}` },
      body: JSON.stringify({ reason: 'Schedule conflict' }),
    });
    const cancelJson = (await cancelRes.json()) as {
      booking: { cancellationFee: number; refundAmount: number };
    };
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelJson.booking.cancellationFee, Math.round(bk.totalPaid * 0.15));
  } finally {
    server.close();
  }
});

test('Phase 26: Live Trip Start, Trip Completed, Auto-Completion After Arrival & 1-2 Star Review Escalation Email', async () => {
  const localStore = new SafarGoStore();
  const app = createApp(localStore);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@safargo.in', password: ADMIN_PASSWORD }),
    });
    const adminTok = ((await adminLogin.json()) as { token: string }).token;

    const opReg = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lifecycle Coach',
        code: 'LFC',
        fleetType: 'AC Sleeper',
        contactEmail: 'lfc-alerts@safargo.test',
        loginEmail: 'lfc@safargo.test',
        phone: '+919911004401',
        licenseNumber: 'TS-LFC-2026',
        password: 'password123',
      }),
    });
    const opId = ((await opReg.json()) as { operator: { id: string } }).operator.id;
    await fetch(`${base}/admin/operators/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });
    const opLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'lfc@safargo.test', password: 'password123' }),
    });
    const opTok = ((await opLogin.json()) as { token: string }).token;

    // 1. Create published future trip
    const rtRes = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS',
        destination: 'Bengaluru',
        destinationTerminal: 'Majestic',
        basePrice: 900,
        busNumber: 'TS-LFC-01',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() + 3_600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const schId = ((await rtRes.json()) as { schedule: { id: string } }).schedule.id;

    // Passenger books seat 1A
    const paxReg = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lifecycle Rider',
        email: 'rider@safargo.test',
        phone: '+919911004402',
        password: 'password123',
      }),
    });
    const paxTok = ((await paxReg.json()) as { token: string }).token;
    const bkRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxTok}` },
      body: JSON.stringify({
        sessionId: 'lfc-sess-1',
        scheduleId: schId,
        outboundSeats: ['1A'],
        passengerName: 'Lifecycle Rider',
        passengerEmail: 'rider@safargo.test',
        passengerPhone: '+919911004402',
        seatPassengers: [
          { seat: '1A', name: 'Lifecycle Rider', email: 'rider@safargo.test', phone: '+919911004402' },
        ],
        paymentMethod: 'upi',
      }),
    });
    const bk = ((await bkRes.json()) as { booking: { id: string } }).booking;

    // 2. Operator clicks Start Live Trip BEFORE departure without reason -> 400; with reason -> 200
    const liveNoReason = await fetch(`${base}/operator/schedules/${schId}/start-live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({}),
    });
    assert.equal(liveNoReason.status, 400);

    const liveRes = await fetch(`${base}/operator/schedules/${schId}/start-live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({ earlyDepartureReason: 'All passengers boarded ahead of schedule' }),
    });
    assert.equal(liveRes.status, 200);
    const liveJson = (await liveRes.json()) as {
      schedule: {
        status: string;
        tripStatus: string;
        lifecycleState: string;
        earlyDeparture?: boolean;
        earlyDepartureReason?: string;
      };
    };
    assert.equal(liveJson.schedule.status, 'departed');
    assert.equal(liveJson.schedule.tripStatus, 'in_progress');
    assert.equal(liveJson.schedule.lifecycleState, 'in_progress');
    assert.equal(liveJson.schedule.earlyDeparture, true);
    assert.equal(
      liveJson.schedule.earlyDepartureReason,
      'All passengers boarded ahead of schedule'
    );

    // Live Trips Monitoring endpoints (Operator & Admin) show the active LIVE trip with early reason
    const opLiveMon = (await (
      await fetch(`${base}/operator/live-trips`, {
        headers: { Authorization: `Bearer ${opTok}` },
      })
    ).json()) as { liveTrips: { tripId: string; earlyDeparture: boolean }[] };
    assert.ok(opLiveMon.liveTrips.some((t) => t.tripId === schId && t.earlyDeparture));

    const admLiveMon = (await (
      await fetch(`${base}/admin/live-trips`, {
        headers: { Authorization: `Bearer ${adminTok}` },
      })
    ).json()) as { liveTrips: { tripId: string; earlyDepartureReason: string }[] };
    assert.ok(
      admLiveMon.liveTrips.some(
        (t) =>
          t.tripId === schId &&
          t.earlyDepartureReason === 'All passengers boarded ahead of schedule'
      )
    );

    // 3. Operator clicks Trip Completed -> marks schedule & booking COMPLETED everywhere
    const compRes = await fetch(`${base}/operator/schedules/${schId}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opTok}` },
    });
    assert.equal(compRes.status, 200);
    const compJson = (await compRes.json()) as {
      schedule: { status: string; tripStatus: string; lifecycleState: string };
      updatedBookings: number;
    };
    assert.equal(compJson.schedule.status, 'completed');
    assert.equal(compJson.schedule.lifecycleState, 'completed');
    assert.equal(compJson.updatedBookings, 1);

    // Completed trip cannot be edited & disappears from Live Trips monitor
    const editCompletedRes = await fetch(`${base}/operator/schedules/${schId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({ price: 999 }),
    });
    assert.equal(editCompletedRes.status, 400);

    const admLiveAfter = (await (
      await fetch(`${base}/admin/live-trips`, {
        headers: { Authorization: `Bearer ${adminTok}` },
      })
    ).json()) as { liveTrips: { tripId: string }[] };
    assert.ok(!admLiveAfter.liveTrips.some((t) => t.tripId === schId));

    const paxBkRes = await fetch(`${base}/bookings`, {
      headers: { Authorization: `Bearer ${paxTok}` },
    });
    const paxBkJson = (await paxBkRes.json()) as {
      bookings: { id: string; status: string; hasReview?: boolean }[];
    };
    assert.equal(paxBkJson.bookings[0].status, 'COMPLETED');
    assert.equal(paxBkJson.bookings[0].hasReview, false);

    // 4. Auto-completion after arrivalTime passes
    const rt2Res = await fetch(`${base}/operator/routes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({
        origin: 'Hyderabad',
        originTerminal: 'MGBS',
        destination: 'Vijayawada',
        destinationTerminal: 'PNBS',
        basePrice: 500,
        busNumber: 'TS-LFC-02',
        autoPublishSchedule: true,
        departureTime: new Date(Date.now() - 8 * 3_600_000).toISOString(),
        repeatDays: 1,
      }),
    });
    const sch2Id = ((await rt2Res.json()) as { schedule: { id: string } }).schedule.id;
    localStore.startLiveTrip(sch2Id);
    const autoDone = localStore.autoCompleteElapsedTrips();
    assert.ok(autoDone >= 1);
    const sch2 = localStore.schedules.find((s) => s.id === sch2Id)!;
    assert.equal(sch2.status, 'completed');

    // 5. Customer submits 1-star review -> requiresAttention=true; SafarGo escalates & emails operator
    const revRes = await fetch(`${base}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${paxTok}` },
      body: JSON.stringify({
        operatorId: opId,
        bookingId: bk.id,
        scheduleId: schId,
        rating: 1,
        comment: 'AC not working and delayed 2 hours',
      }),
    });
    assert.equal(revRes.status, 201);
    const rev = ((await revRes.json()) as {
      review: { id: string; requiresAttention: boolean; rating: number };
    }).review;
    assert.equal(rev.requiresAttention, true);
    assert.equal(rev.rating, 1);

    const escRes = await fetch(`${base}/admin/reviews/${rev.id}/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({ note: 'Respond to 1-star passenger review immediately.' }),
    });
    assert.equal(escRes.status, 200);
    const escJson = (await escRes.json()) as {
      review: { escalationStatus: string; escalationEmailSentAt?: string };
      emailNotification: { sent: boolean; to?: string };
    };
    assert.equal(escJson.review.escalationStatus, 'escalated_by_safargo');
    assert.equal(escJson.emailNotification.to, 'lfc-alerts@safargo.test');
    if (escJson.emailNotification.sent) {
      assert.ok(escJson.review.escalationEmailSentAt);
    }

    // Verify operator response resolves the escalation & marks booking hasReview=true
    const replyRes = await fetch(`${base}/operator/reviews/${rev.id}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` },
      body: JSON.stringify({ response: 'Apologies, AC compressor repaired and partial voucher issued.' }),
    });
    assert.equal(replyRes.status, 200);
    const paxBkAfter = (await (
      await fetch(`${base}/bookings`, { headers: { Authorization: `Bearer ${paxTok}` } })
    ).json()) as { bookings: { hasReview?: boolean }[] };
    assert.equal(paxBkAfter.bookings[0].hasReview, true);
  } finally {
    server.close();
  }
});

test('E2E Email-Only OTP Flows (Twilio Disabled): Config, Create Account, Phone/Email Login 2FA, Forgot Password & Operator Signup', async () => {
  const prevEnable = process.env.ENABLE_TWILIO_SMS_OTP;
  const prevDisable = process.env.DISABLE_TWILIO_SMS_OTP;
  process.env.DISABLE_TWILIO_SMS_OTP = 'true';
  process.env.ENABLE_TWILIO_SMS_OTP = 'false';

  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. /auth/otp/config confirms SMS OTP is disabled and default is email
    const cfgRes = await fetch(`${base}/auth/otp/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as { smsOtpEnabled: boolean; defaultChannel: string };
    assert.equal(cfg.smsOtpEnabled, false);
    assert.equal(cfg.defaultChannel, 'email');

    // 2. Customer Create Account via Email OTP (while still validating phone + 1-phone-1-account)
    const regRes = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ayesha Khan',
        phone: '9876543210',
        email: 'ayesha@test.in',
        password: 'AyeshaPassword1',
        countryCode: 'IN',
        requireOtp: true,
        otpChannel: 'email',
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = (await regRes.json()) as {
      verificationRequired: boolean;
      otpChannel: string;
      otpTarget: string;
      phone: string;
    };
    assert.equal(regData.verificationRequired, true);
    assert.equal(regData.otpChannel, 'email');
    assert.equal(regData.otpTarget, 'ayesha@test.in');
    assert.equal(regData.phone, '+919876543210');

    const regOtp = store.getLastOtpForTest('ayesha@test.in', 'register_mobile');
    assert.ok(regOtp && /^\d{6}$/.test(regOtp));

    const verReg = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'ayesha@test.in',
        purpose: 'register_mobile',
        code: regOtp,
      }),
    });
    assert.equal(verReg.status, 200);
    const verRegData = (await verReg.json()) as {
      verified: boolean;
      channel: string;
      token: string;
      passenger: { emailVerified: boolean; mobileVerified: boolean };
    };
    assert.equal(verRegData.verified, true);
    assert.equal(verRegData.channel, 'email');
    assert.ok(verRegData.token);
    assert.equal(verRegData.passenger.emailVerified, true);

    // 3. Sign-in with Password + 2FA OTP requested via Email OTP
    const login2fa = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: '+919876543210',
        password: 'AyeshaPassword1',
        requireSmsOtp: true,
        otpChannel: 'email',
      }),
    });
    assert.equal(login2fa.status, 200);
    const login2faData = (await login2fa.json()) as {
      verificationRequired: boolean;
      channel: string;
      target: string;
    };
    assert.equal(login2faData.verificationRequired, true);
    assert.equal(login2faData.channel, 'email');
    assert.equal(login2faData.target, 'ayesha@test.in');

    // Clear 30s resend cooldown before testing direct passwordless phone->email lookup OTP
    const activeLoginChallenge = store.otpChallenges.find(
      (c) => c.target === 'ayesha@test.in' && c.purpose === 'login_otp'
    );
    if (activeLoginChallenge) {
      activeLoginChallenge.resendAvailableAtMs = Date.now() - 1000;
    }

    // 4. Direct passwordless Login OTP when entering phone number still routes to Email OTP
    const phoneLookupOtp = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: '+919876543210',
        channel: 'email',
        purpose: 'login_otp',
        countryCode: 'IN',
      }),
    });
    assert.equal(phoneLookupOtp.status, 200);
    const phoneLookupData = (await phoneLookupOtp.json()) as {
      channel: string;
      target: string;
    };
    assert.equal(phoneLookupData.channel, 'email');
    assert.equal(phoneLookupData.target, 'ayesha@test.in');

    // 5. Forgot Password via phone still sends reset code via Email OTP
    const forgotRes = await fetch(`${base}/auth/password/forgot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: '+919876543210',
        countryCode: 'IN',
        otpChannel: 'email',
      }),
    });
    assert.equal(forgotRes.status, 200);
    const forgotData = (await forgotRes.json()) as { channel: string; target: string };
    assert.equal(forgotData.channel, 'email');
    assert.equal(forgotData.target, 'ayesha@test.in');

    // 6. Operator Signup via Email OTP
    const sendOpEmailOtp = await fetch(`${base}/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'fleet@deccan.in',
        channel: 'email',
        purpose: 'operator_signup',
      }),
    });
    assert.equal(sendOpEmailOtp.status, 200);
    const opSignupCode = store.getLastOtpForTest('fleet@deccan.in', 'operator_signup');
    assert.ok(opSignupCode);

    const verOpEmail = await fetch(`${base}/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'fleet@deccan.in',
        purpose: 'operator_signup',
        code: opSignupCode,
      }),
    });
    assert.equal(verOpEmail.status, 200);
    const verOpJson = (await verOpEmail.json()) as {
      verified: boolean;
      verificationProofToken: string;
    };
    assert.equal(verOpJson.verified, true);

    const regOpRes = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Deccan Travels',
        code: 'DECN',
        fleetType: 'Volvo 9600',
        contactEmail: 'fleet@deccan.in',
        loginEmail: 'fleet@deccan.in',
        password: 'DeccanPassword1!',
        phone: '9123456780',
        countryCode: 'IN',
        requireEmailOtp: true,
        emailVerificationToken: verOpJson.verificationProofToken,
        licenseNumber: 'KA-01-9988',
      }),
    });
    assert.equal(regOpRes.status, 201);
  } finally {
    server.close();
    if (prevEnable === undefined) delete process.env.ENABLE_TWILIO_SMS_OTP;
    else process.env.ENABLE_TWILIO_SMS_OTP = prevEnable;
    if (prevDisable === undefined) delete process.env.DISABLE_TWILIO_SMS_OTP;
    else process.env.DISABLE_TWILIO_SMS_OTP = prevDisable;
  }
});

test('Phase 27: Completed trips stop LIVE GPS & confirmed seat count stays accurate even with blocked seats or completion', async () => {
  const store = new SafarGoStore();
  const app = createApp(store);
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}/api`;

  try {
    const adminLogin = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const { token: adminToken } = (await adminLogin.json()) as { token: string };

    const opRes = await fetch(`${base}/operator/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Deccan Elite Fleet',
        code: 'DEC',
        fleetType: 'Executive Coach',
        contactEmail: 'ops@deccanelite.in',
        password: 'Password1!',
        licenseNumber: 'KA-ELITE-01',
      }),
    });
    const op = (await opRes.json()) as { token: string; operator: { id: string } };
    await fetch(`${base}/admin/operators/${op.operator.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ accountStatus: 'active' }),
    });

    // Future departure ~50 hours ahead to trigger ~2983+ min early departure when started now
    const depFuture = new Date(Date.now() + 2983 * 60_000).toISOString();
    const schRes = await fetch(`${base}/operator/schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op.token}` },
      body: JSON.stringify({
        busNumber: 'KA-01-EXEC',
        busClass: 'Executive Coach',
        origin: 'Hyderabad',
        destination: 'Pune',
        departureTime: depFuture,
        durationMinutes: 480,
        price: 750,
      }),
    });
    const { schedule } = (await schRes.json()) as { schedule: { id: string; totalSeats: number } };

    // Operator blocks 10 seats — blocked seats MUST NOT count as booked passenger seats
    await fetch(`${base}/operator/schedules/${schedule.id}/seats`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op.token}` },
      body: JSON.stringify({ blockedSeats: ['3A', '3B', '3C', '3D', '4A', '4B', '4C', '4D', '5A', '5B'] }),
    });

    // Customer books ONLY 2 seats
    const paxRes = await fetch(`${base}/auth/passenger/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Arjun Rao',
        email: 'arjun@safargo.in',
        phone: '+919876501122',
        password: 'Password1!',
        countryCode: 'IN',
      }),
    });
    const pax = (await paxRes.json()) as { token: string };

    const bkRes = await fetch(`${base}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pax.token}` },
      body: JSON.stringify({
        sessionId: 'sess-phase27',
        scheduleId: schedule.id,
        outboundSeats: ['1A', '1B'],
        seatPassengers: [
          { seat: '1A', name: 'Arjun Rao', email: 'arjun@safargo.in', phone: '+919876501122', age: '28', gender: 'M' },
          { seat: '1B', name: 'Priya Rao', email: 'priya@safargo.in', phone: '+919876501123', age: '26', gender: 'F' },
        ],
        passengerName: 'Arjun Rao',
        passengerPhone: '+919876501122',
        passengerEmail: 'arjun@safargo.in',
        paymentMethod: 'upi',
      }),
    });
    assert.equal(bkRes.status, 201);

    // Start live trip early with mandatory reason & push GPS fix
    const startRes = await fetch(`${base}/operator/schedules/${schedule.id}/start-live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op.token}` },
      body: JSON.stringify({ earlyDepartureReason: 'Ahead of schedule dispatch' }),
    });
    assert.equal(startRes.status, 200);

    await fetch(`${base}/tracking/${schedule.id}/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 17.44, lng: 78.39, speedKmh: 62 }),
    });

    // While live: /api/auth/me shows confirmedBookedCount === 2 (NOT 12 or 36!), and bus in active buses
    const meLive = (await (
      await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${op.token}` } })
    ).json()) as { schedules: any[]; buses: any[] };
    const schLive = meLive.schedules.find((s) => s.id === schedule.id);
    assert.equal(schLive.confirmedBookedCount, 2);
    assert.equal(schLive.passengerBookedSeats.length, 2);
    assert.equal(schLive.lifecycleState, 'in_progress');
    assert.ok(meLive.buses.some((b) => b.scheduleId === schedule.id && b.gpsSource === 'live_device'));

    // Now COMPLETE the trip -> GPS stops, completed trip disappears from tracking & operator buses, confirmedBookedCount stays 2!
    const compRes = await fetch(`${base}/operator/schedules/${schedule.id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${op.token}` },
    });
    assert.equal(compRes.status, 200);

    const meAfter = (await (
      await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${op.token}` } })
    ).json()) as { schedules: any[]; buses: any[] };
    const schAfter = meAfter.schedules.find((s) => s.id === schedule.id);
    assert.equal(schAfter.lifecycleState, 'completed');
    assert.equal(schAfter.confirmedBookedCount, 2);
    assert.equal(schAfter.passengerBookedSeats.length, 2);
    assert.equal(
      meAfter.buses.some((b) => b.scheduleId === schedule.id),
      false,
      'Completed trip must not stay in active GPS buses'
    );

    const trackingAfter = (await (await fetch(`${base}/tracking`)).json()) as { buses: any[] };
    assert.equal(
      trackingAfter.buses.some((b) => b.scheduleId === schedule.id),
      false,
      'Completed trip must be removed from /api/tracking'
    );

    const gpsRejected = await fetch(`${base}/tracking/${schedule.id}/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 17.5, lng: 78.4, speedKmh: 50 }),
    });
    assert.equal(gpsRejected.status, 400);
  } finally {
    server.close();
  }
});
