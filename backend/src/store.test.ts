import assert from 'node:assert/strict';
import test from 'node:test';
import { HOLD_DURATION_MS, SafarGoStore } from './store';
import {
  checkTwilioVerificationCode,
  dispatchVerificationCode,
} from './verificationMailer';

async function createRealTestScenario(store: SafarGoStore) {
  const opReg = store.registerOperator({
    name: 'Deccan Express',
    code: 'DECX',
    fleetType: 'Volvo B11R',
    contactEmail: 'ops@deccan.in',
    password: 'Password1!',
    licenseNumber: 'TS-09-1001',
  });
  store.updateOperatorStatus(opReg.operator.id, 'active');

  const pax = await store.registerPassenger({
    name: 'Arjun Reddy',
    email: 'arjun@test.in',
    phone: '+91 98490 11111',
    password: 'PaxPassword1!',
  });

  const outRoute = store.addApprovedRoute({
    operatorId: opReg.operator.id,
    origin: 'Hyderabad - Gachibowli',
    destination: 'Bengaluru - Majestic',
    autoPublishSchedule: true,
    busNumber: 'DECX-101',
    departureTime: new Date(Date.now() + 2 * 3_600_000).toISOString(),
  });

  const retRoute = store.addApprovedRoute({
    operatorId: opReg.operator.id,
    origin: 'Bengaluru - Majestic',
    destination: 'Hyderabad - Gachibowli',
    autoPublishSchedule: true,
    busNumber: 'DECX-102',
    departureTime: new Date(Date.now() + 26 * 3_600_000).toISOString(),
  });

  return {
    operator: opReg.operator,
    passenger: pax.passenger,
    outbound: outRoute.schedule!,
    ret: retRoute.schedule!,
  };
}

test('searchSchedules filters real operator-published routes by location, price, and timing', async () => {
  const store = new SafarGoStore();
  const { outbound } = await createRealTestScenario(store);

  const allDays = store.searchSchedules({
    origin: 'Gachibowli',
    destination: 'Bengaluru',
    sort: 'price_asc',
  });
  assert.equal(allDays.length, 14);

  const found = store.searchSchedules({
    origin: 'Gachibowli',
    destination: 'Bengaluru',
    date: outbound.departureTime.slice(0, 10),
    sort: 'price_asc',
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].id, outbound.id);
});

test('5-minute seat hold blocks other sessions and auto-releases when expired', async () => {
  const store = new SafarGoStore();
  const { outbound } = await createRealTestScenario(store);
  const initialAvail = store.getAvailableSeatCount(outbound.id);

  const hold = store.createSeatHold({
    sessionId: 'sess-A',
    scheduleId: outbound.id,
    outboundSeats: ['8A', '8B'],
  });
  assert.equal(hold.status, 'active');
  assert.equal(store.getAvailableSeatCount(outbound.id), initialAvail - 2);

  assert.throws(() => {
    store.createSeatHold({
      sessionId: 'sess-B',
      scheduleId: outbound.id,
      outboundSeats: ['8A'],
    });
  }, /temporarily reserved/);

  const after5Min = new Date(hold.createdAt).getTime() + HOLD_DURATION_MS + 1000;
  const expired = store.releaseExpiredHolds(after5Min);
  assert.equal(expired.length, 1);
  assert.equal(store.getAvailableSeatCount(outbound.id), initialAvail);
});

test('round-trip booking creates QR payloads, awards passenger points, verifies QR check-in, and refunds on cancellation', async () => {
  const store = new SafarGoStore();
  const { passenger, outbound, ret } = await createRealTestScenario(store);

  const hold = store.createSeatHold({
    sessionId: 'sess-rt',
    scheduleId: outbound.id,
    outboundSeats: ['7C'],
    returnScheduleId: ret.id,
    returnSeats: ['7D'],
  });

  const booking = store.createBooking({
    userId: passenger.id,
    holdId: hold.id,
    sessionId: 'sess-rt',
    scheduleId: outbound.id,
    outboundSeats: ['7C'],
    returnScheduleId: ret.id,
    returnSeats: ['7D'],
    passengerName: passenger.name,
    passengerEmail: passenger.email,
    passengerPhone: passenger.phone,
    paymentMethod: 'upi',
  });

  assert.equal(booking.tripType, 'round-trip');
  assert.ok(booking.returnLeg);
  assert.ok(store.getPassengerById(passenger.id)!.points > 0);

  const checkIn = store.verifyQrAndCheckIn(booking.outbound.qrCodePayload);
  assert.equal(checkIn.valid, true);

  // Onboarded ticket cannot be cancelled
  assert.throws(() => {
    store.cancelBooking(booking.id, 'Plans changed', passenger.id);
  }, /onboarded/i);

  // Non-onboarded round-trip booking cancels & refunds cleanly
  const hold2 = store.createSeatHold({
    sessionId: 'sess-rt-2',
    scheduleId: outbound.id,
    outboundSeats: ['8A'],
    returnScheduleId: ret.id,
    returnSeats: ['8B'],
  });
  const booking2 = store.createBooking({
    userId: passenger.id,
    holdId: hold2.id,
    sessionId: 'sess-rt-2',
    scheduleId: outbound.id,
    outboundSeats: ['8A'],
    returnScheduleId: ret.id,
    returnSeats: ['8B'],
    passengerName: passenger.name,
    passengerEmail: passenger.email,
    passengerPhone: passenger.phone,
    paymentMethod: 'upi',
  });
  const cancelled = store.cancelBooking(booking2.id, 'Plans changed', passenger.id);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.refundStatus, 'pending_admin');
  assert.ok((cancelled.refundAmount ?? 0) > 0);

  const approvedRefund = store.decideRefund(booking2.id, 'approve');
  assert.equal(approvedRefund.refundStatus, 'refunded');
  assert.ok((approvedRefund.refundAmount ?? 0) > 0);
});

test('dispatchVerificationCode sends via Twilio Messages API when Twilio credentials are configured and surfaces errors cleanly', async () => {
  const prevSid = process.env.TWILIO_ACCOUNT_SID;
  const prevTok = process.env.TWILIO_AUTH_TOKEN;
  const prevFrom = process.env.TWILIO_FROM_NUMBER;
  const prevEnable = process.env.ENABLE_TWILIO_SMS_OTP;
  const prevDisable = process.env.DISABLE_TWILIO_SMS_OTP;
  const prevFetch = globalThis.fetch;

  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody = '';
  let mockStatus = 201;
  let mockResponse: any = { sid: 'SM123456' };

  process.env.ENABLE_TWILIO_SMS_OTP = 'true';
  delete process.env.DISABLE_TWILIO_SMS_OTP;
  process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_SID';
  process.env.TWILIO_AUTH_TOKEN = 'test_auth_token';
  process.env.TWILIO_FROM_NUMBER = '+15550001111';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuth = ((init?.headers as Record<string, string>) ?? {}).Authorization || '';
    capturedBody = String(init?.body || '');
    return {
      ok: mockStatus >= 200 && mockStatus < 300,
      status: mockStatus,
      json: async () => mockResponse,
    } as Response;
  }) as typeof fetch;

  try {
    const provider = await dispatchVerificationCode({
      channel: 'sms',
      target: '+966501234567',
      purpose: 'register_mobile',
      code: '482910',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(provider, 'twilio');
    assert.equal(
      capturedUrl,
      'https://api.twilio.com/2010-04-01/Accounts/AC_TEST_SID/Messages.json'
    );
    assert.equal(
      capturedAuth,
      `Basic ${Buffer.from('AC_TEST_SID:test_auth_token').toString('base64')}`
    );
    const params = new URLSearchParams(capturedBody);
    assert.equal(params.get('To'), '+966501234567');
    assert.equal(params.get('From'), '+15550001111');
    assert.ok(params.get('Body')?.includes('482910'));

    // Non-2xx Twilio error must throw clearly rather than falling back silently
    mockStatus = 400;
    mockResponse = { code: 21608, message: 'The number +966501234567 is unverified' };
    await assert.rejects(
      () =>
        dispatchVerificationCode({
          channel: 'sms',
          target: '+966501234567',
          purpose: 'register_mobile',
          code: '482910',
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          writeSandbox: false,
        }),
      /Twilio SMS failed \(21608\)/
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevSid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = prevSid;
    if (prevTok === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTok;
    if (prevFrom === undefined) delete process.env.TWILIO_FROM_NUMBER;
    else process.env.TWILIO_FROM_NUMBER = prevFrom;
    if (prevEnable === undefined) delete process.env.ENABLE_TWILIO_SMS_OTP;
    else process.env.ENABLE_TWILIO_SMS_OTP = prevEnable;
    if (prevDisable === undefined) delete process.env.DISABLE_TWILIO_SMS_OTP;
    else process.env.DISABLE_TWILIO_SMS_OTP = prevDisable;
  }
});

test('Twilio Verify v2 dispatches Verification and approves valid VerificationCheck', async () => {
  const prevSid = process.env.TWILIO_ACCOUNT_SID;
  const prevTok = process.env.TWILIO_AUTH_TOKEN;
  const prevVsid = process.env.TWILIO_VERIFY_SERVICE_SID;
  const prevEnable = process.env.ENABLE_TWILIO_SMS_OTP;
  const prevDisable = process.env.DISABLE_TWILIO_SMS_OTP;
  const prevFetch = globalThis.fetch;

  const calls: string[] = [];
  let checkValid = true;

  process.env.ENABLE_TWILIO_SMS_OTP = 'true';
  delete process.env.DISABLE_TWILIO_SMS_OTP;
  process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_SID';
  process.env.TWILIO_AUTH_TOKEN = '0123456789abcdef0123456789abcdef';
  process.env.TWILIO_VERIFY_SERVICE_SID = 'VA_TEST_SERVICE_SID';
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/Verifications')) {
      return {
        ok: true,
        status: 201,
        json: async () => ({ sid: 'VE_TEST', status: 'pending' }),
      } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: checkValid ? 'approved' : 'pending',
        valid: checkValid,
      }),
    } as Response;
  }) as typeof fetch;

  try {
    const provider = await dispatchVerificationCode({
      channel: 'sms',
      target: '+917995634903',
      purpose: 'register_mobile',
      code: '123456',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(provider, 'twilio_verify');
    assert.ok(calls[0].includes('/Services/VA_TEST_SERVICE_SID/Verifications'));

    assert.equal(await checkTwilioVerificationCode('+917995634903', '123456'), true);
    checkValid = false;
    assert.equal(await checkTwilioVerificationCode('+917995634903', '000000'), false);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevSid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = prevSid;
    if (prevTok === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTok;
    if (prevVsid === undefined) delete process.env.TWILIO_VERIFY_SERVICE_SID;
    else process.env.TWILIO_VERIFY_SERVICE_SID = prevVsid;
    if (prevEnable === undefined) delete process.env.ENABLE_TWILIO_SMS_OTP;
    else process.env.ENABLE_TWILIO_SMS_OTP = prevEnable;
    if (prevDisable === undefined) delete process.env.DISABLE_TWILIO_SMS_OTP;
    else process.env.DISABLE_TWILIO_SMS_OTP = prevDisable;
  }
});

test('Twilio SMS OTP stays disabled when DISABLE_TWILIO_SMS_OTP=true even if Twilio keys exist', async () => {
  const prevSid = process.env.TWILIO_ACCOUNT_SID;
  const prevTok = process.env.TWILIO_AUTH_TOKEN;
  const prevVsid = process.env.TWILIO_VERIFY_SERVICE_SID;
  const prevEnable = process.env.ENABLE_TWILIO_SMS_OTP;
  const prevDisable = process.env.DISABLE_TWILIO_SMS_OTP;

  process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_SID';
  process.env.TWILIO_AUTH_TOKEN = 'test_auth_token';
  process.env.TWILIO_VERIFY_SERVICE_SID = 'VA_TEST_SERVICE_SID';
  process.env.DISABLE_TWILIO_SMS_OTP = 'true';
  process.env.ENABLE_TWILIO_SMS_OTP = 'false';

  try {
    const provider = await dispatchVerificationCode({
      channel: 'sms',
      target: '+917995634903',
      purpose: 'register_mobile',
      code: '654321',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(provider, 'sandbox_outbox');
  } finally {
    if (prevSid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = prevSid;
    if (prevTok === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTok;
    if (prevVsid === undefined) delete process.env.TWILIO_VERIFY_SERVICE_SID;
    else process.env.TWILIO_VERIFY_SERVICE_SID = prevVsid;
    if (prevEnable === undefined) delete process.env.ENABLE_TWILIO_SMS_OTP;
    else process.env.ENABLE_TWILIO_SMS_OTP = prevEnable;
    if (prevDisable === undefined) delete process.env.DISABLE_TWILIO_SMS_OTP;
    else process.env.DISABLE_TWILIO_SMS_OTP = prevDisable;
  }
});

test('dispatchVerificationCode delivers Email OTP via HTTPS relays (Resend / Brevo / Webhook) cleanly', async () => {
  const prevResend = process.env.RESEND_API_KEY;
  const prevBrevo = process.env.BREVO_API_KEY;
  const prevWebhook = process.env.SAFARGO_EMAIL_WEBHOOK_URL;
  const prevFetch = globalThis.fetch;

  const calls: { url: string; body: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body || '') });
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg-ok' }),
    } as Response;
  }) as typeof fetch;

  try {
    delete process.env.BREVO_API_KEY;
    delete process.env.SAFARGO_EMAIL_WEBHOOK_URL;
    process.env.RESEND_API_KEY = 're_test_123';
    const p1 = await dispatchVerificationCode({
      channel: 'email',
      target: 'user@example.com',
      purpose: 'register_mobile',
      code: '112233',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(p1, 'resend');
    assert.equal(calls[0].url, 'https://api.resend.com/emails');

    delete process.env.RESEND_API_KEY;
    process.env.BREVO_API_KEY = 'xkeysib-test';
    const p2 = await dispatchVerificationCode({
      channel: 'email',
      target: 'user@example.com',
      purpose: 'login_otp',
      code: '445566',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(p2, 'brevo');
    assert.equal(calls[1].url, 'https://api.brevo.com/v3/smtp/email');

    delete process.env.BREVO_API_KEY;
    process.env.SAFARGO_EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/test/exec';
    const p3 = await dispatchVerificationCode({
      channel: 'email',
      target: 'user@example.com',
      purpose: 'reset_password',
      code: '778899',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      writeSandbox: false,
    });
    assert.equal(p3, 'email_webhook');
    assert.equal(calls[2].url, 'https://script.google.com/macros/s/test/exec');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    if (prevBrevo === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevo;
    if (prevWebhook === undefined) delete process.env.SAFARGO_EMAIL_WEBHOOK_URL;
    else process.env.SAFARGO_EMAIL_WEBHOOK_URL = prevWebhook;
  }
});
