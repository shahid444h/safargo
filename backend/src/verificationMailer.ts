import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';

export interface VerificationDispatch {
  id: string;
  channel: 'sms' | 'email';
  target: string;
  purpose:
    | 'register_mobile'
    | 'login_otp'
    | 'verify_email'
    | 'reset_password'
    | 'operator_signup'
    | 'operator_login_otp';
  subject: string;
  expiresAt: string;
  createdAt: string;
  provider: 'twilio_verify' | 'twilio' | 'resend' | 'brevo' | 'smtp' | 'email_webhook' | 'sandbox_outbox';
  // Stored ONLY in local sandbox file when no live external gateway is configured;
  // never written to stdout logs or returned in HTTP responses.
  code: string;
}

const OUTBOX_FILE = path.resolve(__dirname, '../data/sandbox-verification-outbox.json');

export function maskTarget(target: string, channel: 'sms' | 'email'): string {
  if (channel === 'email' || target.includes('@')) {
    const [local = '', domain = ''] = target.split('@');
    const vis = local.slice(0, Math.min(2, local.length));
    return `${vis}${'*'.repeat(Math.max(2, local.length - vis.length))}@${domain}`;
  }
  const clean = target.trim();
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)} ${'*'.repeat(Math.max(3, clean.length - 6))}${clean.slice(-2)}`;
}

export function isTwilioSmsEnabled(): boolean {
  return (
    process.env.DISABLE_TWILIO_SMS_OTP !== 'true' &&
    process.env.ENABLE_TWILIO_SMS_OTP === 'true'
  );
}

export function getConfiguredSmsProvider(): 'twilio_verify' | 'twilio' | 'sandbox_outbox' {
  if (!isTwilioSmsEnabled()) {
    return 'sandbox_outbox';
  }
  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_VERIFY_SERVICE_SID
  ) {
    return 'twilio_verify';
  }
  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_MESSAGING_SERVICE_SID)
  ) {
    return 'twilio';
  }
  return 'sandbox_outbox';
}

interface SmtpTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddr: string;
}

function resolveSmtpConfig(): SmtpTransportOptions | null {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  const user = process.env.SMTP_USER.trim();
  const pass = process.env.SMTP_PASS.trim();
  const host =
    process.env.SMTP_HOST?.trim() ||
    (user.toLowerCase().endsWith('@gmail.com') ? 'smtp.gmail.com' : '');
  if (!host) {
    throw new Error('SMTP_HOST is required in backend/.env for custom email domains.');
  }
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === 'true'
    : port === 465;
  const rawFrom = process.env.SMTP_FROM?.trim();
  const fromAddr = rawFrom
    ? rawFrom.includes('@')
      ? rawFrom
      : `${rawFrom} <${user}>`
    : `SafarGo <${user}>`;
  return { host, port, secure, user, pass, fromAddr };
}

async function sendViaSmtpWithFallback(mail: {
  to: string;
  subject: string;
  text: string;
}) {
  const cfg = resolveSmtpConfig();
  if (!cfg) return null;

  const attemptSend = async (port: number, secure: boolean) => {
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port,
      secure,
      auth: { user: cfg.user, pass: cfg.pass },
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 5000,
    });
    return transporter.sendMail({
      from: cfg.fromAddr,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
  };

  try {
    const info = await attemptSend(cfg.port, cfg.secure);
    return { info, fromAddr: cfg.fromAddr };
  } catch (err) {
    const code = (err as { code?: string }).code || '';
    const msg = (err as Error).message || '';
    const isNetworkBlock =
      code === 'ETIMEDOUT' ||
      code === 'ECONNREFUSED' ||
      code === 'ESOCKET' ||
      /timeout|greeting/i.test(msg);
    // Retry via STARTTLS port 587 if port 465 is blocked/timed out on cloud hosts
    if (cfg.port === 465 && isNetworkBlock) {
      try {
        const info = await attemptSend(587, false);
        return { info, fromAddr: cfg.fromAddr };
      } catch (err587) {
        const code587 = (err587 as { code?: string }).code || '';
        const msg587 = (err587 as Error).message || '';
        if (
          code587 === 'ETIMEDOUT' ||
          code587 === 'ECONNREFUSED' ||
          code587 === 'ESOCKET' ||
          /timeout|greeting/i.test(msg587)
        ) {
          throw new Error(
            'Email delivery timed out because outbound SMTP ports (465/587) are blocked by the host network. Set RESEND_API_KEY, BREVO_API_KEY, or SAFARGO_EMAIL_WEBHOOK_URL (HTTPS) on the backend.'
          );
        }
        throw err587;
      }
    }
    if (isNetworkBlock) {
      throw new Error(
        'Email delivery timed out because outbound SMTP is blocked by the host network. Set RESEND_API_KEY, BREVO_API_KEY, or SAFARGO_EMAIL_WEBHOOK_URL (HTTPS) on the backend.'
      );
    }
    throw err;
  }
}

type HttpsEmailProvider = 'resend' | 'brevo' | 'email_webhook';

function hasConfiguredHttpsEmailRelay(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() ||
      process.env.BREVO_API_KEY?.trim() ||
      process.env.SAFARGO_EMAIL_WEBHOOK_URL?.trim()
  );
}

async function sendViaHttpsEmailRelay(mail: {
  to: string;
  subject: string;
  text: string;
  purpose: string;
  code?: string;
}): Promise<HttpsEmailProvider | null> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const configuredFrom = (
        process.env.RESEND_FROM ||
        process.env.SMTP_FROM ||
        ''
      ).trim();
      const fromAddr = configuredFrom.includes('@')
        ? configuredFrom
        : 'SafarGo <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddr,
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(`Resend email failed (${res.status}): ${errBody.message || 'HTTP error'}`);
      }
      return 'resend';
    } finally {
      clearTimeout(timer);
    }
  }

  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (brevoKey) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const senderEmail = (
        process.env.BREVO_FROM_EMAIL ||
        process.env.SMTP_USER ||
        'noreply@safargo.in'
      )
        .trim()
        .replace(/^.*<([^>]+)>.*$/, '$1');
      const senderName = process.env.BREVO_FROM_NAME?.trim() || 'SafarGo';
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: mail.to }],
          subject: mail.subject,
          textContent: mail.text,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(`Brevo email failed (${res.status}): ${errBody.message || 'HTTP error'}`);
      }
      return 'brevo';
    } finally {
      clearTimeout(timer);
    }
  }

  const webhookUrl = process.env.SAFARGO_EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify({
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          purpose: mail.purpose,
          ...(mail.code ? { code: mail.code } : {}),
        }),
        signal: ctrl.signal,
      });
      if (res.ok) return 'email_webhook';
      throw new Error(`Email webhook failed (HTTP ${res.status})`);
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export function getConfiguredEmailProvider():
  | 'resend'
  | 'brevo'
  | 'email_webhook'
  | 'smtp'
  | 'sandbox_outbox' {
  if (process.env.RESEND_API_KEY?.trim()) return 'resend';
  if (process.env.BREVO_API_KEY?.trim()) return 'brevo';
  if (process.env.SAFARGO_EMAIL_WEBHOOK_URL?.trim()) return 'email_webhook';
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  return 'sandbox_outbox';
}

export async function dispatchVerificationCode(payload: {
  channel: 'sms' | 'email';
  target: string;
  purpose: VerificationDispatch['purpose'];
  code: string;
  expiresAt: string;
  writeSandbox?: boolean;
}): Promise<'twilio_verify' | 'twilio' | 'resend' | 'brevo' | 'smtp' | 'email_webhook' | 'sandbox_outbox'> {
  const { channel, target, purpose, code, expiresAt, writeSandbox = true } = payload;

  const subjectMap: Record<VerificationDispatch['purpose'], string> = {
    register_mobile: 'SafarGo Mobile Verification Code',
    login_otp: 'SafarGo Sign-In Verification Code',
    verify_email: 'SafarGo Email Verification Code',
    reset_password: 'SafarGo Password Reset Code',
    operator_signup: 'SafarGo Operator Dispatch Verification Code',
    operator_login_otp: 'SafarGo Operator Sign-In Code',
  };
  const subject = subjectMap[purpose];
  const messageText = `Your SafarGo verification code is ${code}. It expires in 5 minutes. Do not share this code with anyone.`;

  // 1. Live Twilio Verify v2 Service (only active when explicitly enabled)
  if (
    channel === 'sms' &&
    isTwilioSmsEnabled() &&
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_VERIFY_SERVICE_SID
  ) {
    const sid = process.env.TWILIO_ACCOUNT_SID.trim();
    const token = process.env.TWILIO_AUTH_TOKEN.trim();
    const serviceSid = process.env.TWILIO_VERIFY_SERVICE_SID.trim();
    const form = new URLSearchParams({
      To: target,
      Channel: 'sms',
    });

    const res = await fetch(
      `https://verify.twilio.com/v2/Services/${encodeURIComponent(serviceSid)}/Verifications`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );
    const body = (await res.json().catch(() => ({}))) as {
      sid?: string;
      status?: string;
      code?: number;
      message?: string;
    };
    if (!res.ok) {
      throw new Error(
        `Twilio Verify failed${body.code ? ` (${body.code})` : ''}: ${body.message || `HTTP ${res.status}`}`
      );
    }
    return 'twilio_verify';
  }

  // 2. Live Twilio Programmable SMS Gateway (only active when explicitly enabled)
  if (
    channel === 'sms' &&
    isTwilioSmsEnabled() &&
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_MESSAGING_SERVICE_SID)
  ) {
    const sid = process.env.TWILIO_ACCOUNT_SID.trim();
    const token = process.env.TWILIO_AUTH_TOKEN.trim();
    const form = new URLSearchParams({
      To: target,
      Body: messageText,
    });
    if (process.env.TWILIO_MESSAGING_SERVICE_SID?.trim()) {
      form.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID.trim());
    } else if (process.env.TWILIO_FROM_NUMBER?.trim()) {
      form.set('From', process.env.TWILIO_FROM_NUMBER.trim());
    }

    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );
    const body = (await res.json().catch(() => ({}))) as {
      sid?: string;
      code?: number;
      message?: string;
    };
    if (!res.ok) {
      throw new Error(
        `Twilio SMS failed${body.code ? ` (${body.code})` : ''}: ${body.message || `HTTP ${res.status}`}`
      );
    }
    return 'twilio';
  }

  // 3. HTTPS Email Relays (Resend / Brevo / Webhook over port 443 — cloud-safe, never blocked by Railway)
  if (channel === 'email' && hasConfiguredHttpsEmailRelay()) {
    const msgRef = Math.random().toString(36).slice(2, 6).toUpperCase();
    const relayProvider = await sendViaHttpsEmailRelay({
      to: target,
      subject: `${subject} (#${msgRef})`,
      text: `Hello,\n\nYour SafarGo verification code is ${code}.\nPlease enter this 6-digit code in the SafarGo app (valid for 5 minutes).\n\nReference: #${msgRef}`,
      purpose,
      code,
    });
    if (relayProvider) {
      console.info(
        `[SafarGo ${relayProvider.toUpperCase()}] delivered ref=#${msgRef} to=${maskTarget(target, 'email')}`
      );
      return relayProvider;
    }
  }

  // 4. Live SMTP Email (local / dedicated hosts allowing TCP 465/587)
  if (channel === 'email' && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const msgRef = Math.random().toString(36).slice(2, 6).toUpperCase();
    // Unique subject ref prevents Gmail from grouping/hiding new OTPs inside older filtered threads
    const sent = await sendViaSmtpWithFallback({
      to: target,
      subject: `${subject} (#${msgRef})`,
      text: `Hello,\n\nYour SafarGo verification code is ${code}.\nPlease enter this 6-digit code in the SafarGo app (valid for 5 minutes).\n\nReference: #${msgRef}`,
    });
    if (sent) {
      if (sent.info.rejected && sent.info.rejected.length > 0) {
        throw new Error(`SMTP rejected recipient: ${sent.info.rejected.join(', ')}`);
      }
      console.info(
        `[SafarGo SMTP] delivered ref=#${msgRef} to=${maskTarget(target, 'email')} from=${sent.fromAddr} resp="${sent.info.response}"`
      );
      return 'smtp';
    }
  }

  // 4. Local server-side outbox file for local/offline verification testing
  //    (disabled in unit tests when writeSandbox=false; never sent over HTTP or stdout logs)
  if (writeSandbox && process.env.NODE_ENV !== 'production') {
    try {
      fs.mkdirSync(path.dirname(OUTBOX_FILE), { recursive: true });
      let existing: VerificationDispatch[] = [];
      if (fs.existsSync(OUTBOX_FILE)) {
        try {
          existing = JSON.parse(fs.readFileSync(OUTBOX_FILE, 'utf8'));
          if (!Array.isArray(existing)) existing = [];
        } catch {
          existing = [];
        }
      }
      existing.unshift({
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        channel,
        target,
        purpose,
        subject,
        expiresAt,
        createdAt: new Date().toISOString(),
        provider: 'sandbox_outbox',
        code,
      });
      fs.writeFileSync(OUTBOX_FILE, JSON.stringify(existing.slice(0, 50), null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  return 'sandbox_outbox';
}

export async function checkTwilioVerificationCode(
  target: string,
  code: string
): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const serviceSid = process.env.TWILIO_VERIFY_SERVICE_SID?.trim();
  if (!sid || !token || !serviceSid) {
    throw new Error('Twilio Verify service is not configured.');
  }

  const form = new URLSearchParams({
    To: target,
    Code: code,
  });

  const res = await fetch(
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(serviceSid)}/VerificationCheck`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    }
  );
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    valid?: boolean;
    code?: number;
    message?: string;
  };

  if (res.status === 404) {
    const err = new Error('Verification code expired or not found. Please request a new OTP.');
    (err as any).status = 410;
    throw err;
  }
  if (res.status === 429) {
    const err = new Error('Too many verification attempts. Please request a new OTP.');
    (err as any).status = 429;
    throw err;
  }
  if (!res.ok) {
    throw new Error(
      `Twilio Verify check failed${body.code ? ` (${body.code})` : ''}: ${body.message || `HTTP ${res.status}`}`
    );
  }
  return Boolean(body.valid || body.status === 'approved');
}

async function deliverTransactionalEmail(input: {
  to: string;
  subject: string;
  text: string;
  purpose: string;
  writeSandbox?: boolean;
}): Promise<{
  sent: boolean;
  provider: 'resend' | 'brevo' | 'email_webhook' | 'smtp' | 'sandbox_outbox';
  subject: string;
  message: string;
}> {
  const cleanTo = (input.to || '').trim();
  const { subject, text: message, purpose, writeSandbox = true } = input;

  if (!cleanTo || !cleanTo.includes('@')) {
    return { sent: false, provider: 'sandbox_outbox', subject, message };
  }

  if (hasConfiguredHttpsEmailRelay()) {
    const relayProvider = await sendViaHttpsEmailRelay({
      to: cleanTo,
      subject,
      text: message,
      purpose,
    });
    if (relayProvider) {
      return { sent: true, provider: relayProvider, subject, message };
    }
  }

  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    const sent = await sendViaSmtpWithFallback({
      to: cleanTo,
      subject,
      text: message,
    });
    if (sent) {
      if (sent.info.rejected && sent.info.rejected.length > 0) {
        throw new Error(`SMTP rejected ${purpose} email: ${sent.info.rejected.join(', ')}`);
      }
      return { sent: true, provider: 'smtp', subject, message };
    }
  }

  if (writeSandbox && process.env.NODE_ENV !== 'production') {
    try {
      fs.mkdirSync(path.dirname(OUTBOX_FILE), { recursive: true });
      let existing: any[] = [];
      if (fs.existsSync(OUTBOX_FILE)) {
        try {
          existing = JSON.parse(fs.readFileSync(OUTBOX_FILE, 'utf8'));
          if (!Array.isArray(existing)) existing = [];
        } catch {
          existing = [];
        }
      }
      existing.unshift({
        id: `${purpose}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        channel: 'email',
        target: cleanTo,
        purpose,
        subject,
        message,
        createdAt: new Date().toISOString(),
        provider: 'sandbox_outbox',
      });
      fs.writeFileSync(OUTBOX_FILE, JSON.stringify(existing.slice(0, 50), null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  return { sent: true, provider: 'sandbox_outbox', subject, message };
}

export async function sendOnboardingConfirmationEmail(payload: {
  to: string;
  passengerName: string;
  bookingId?: string;
  pnr: string;
  seat: string;
  operatorName: string;
  busNumber: string;
  route: string;
  boardingPoint: string;
  checkedInAt: string;
  checkInLocation?: string;
  writeSandbox?: boolean;
}): Promise<{
  sent: boolean;
  provider: 'resend' | 'brevo' | 'smtp' | 'email_webhook' | 'sandbox_outbox';
  subject: string;
  message: string;
}> {
  const onboardingLocation = (payload.checkInLocation || payload.boardingPoint || 'Boarding Terminal').trim();
  const subject = 'SafarGo – Passenger Successfully Onboarded';
  const message =
    `Hello ${payload.passengerName},\n\n` +
    `You have successfully onboarded your SafarGo bus.\n\n` +
    `Booking ID: ${payload.bookingId || payload.pnr}\n` +
    `Booking Reference (PNR): ${payload.pnr}\n` +
    `Seat Number: ${payload.seat}\n` +
    `Bus & Operator: ${payload.operatorName} (${payload.busNumber})\n` +
    `Route: ${payload.route}\n` +
    `Boarding Point: ${payload.boardingPoint}\n` +
    `Onboarding Date & Time: ${new Date(payload.checkedInAt).toLocaleString()}\n` +
    `Onboarding Location: ${onboardingLocation}\n\n` +
    `Have a safe journey with SafarGo!\n`;

  return deliverTransactionalEmail({
    to: payload.to,
    subject,
    text: message,
    purpose: 'onboarding_confirmed',
    writeSandbox: payload.writeSandbox,
  });
}

export async function sendOperatorReviewEscalationEmail(payload: {
  to: string;
  operatorName: string;
  reviewId: string;
  passengerName: string;
  rating: number;
  comment: string;
  attentionReason?: string;
  createdAt: string;
  escalatedAt: string;
  customNote?: string;
  writeSandbox?: boolean;
}): Promise<{
  sent: boolean;
  provider: 'resend' | 'brevo' | 'smtp' | 'email_webhook' | 'sandbox_outbox';
  subject: string;
  message: string;
}> {
  const subject = `SafarGo Urgent Action Required – ${payload.rating}★ Passenger Review Needs Immediate Response`;
  const message =
    `Hello ${payload.operatorName},\n\n` +
    `SafarGo Quality & Compliance has escalated an unresponded passenger review that requires your immediate attention.\n\n` +
    `Review ID: ${payload.reviewId}\n` +
    `Passenger: ${payload.passengerName}\n` +
    `Rating: ${payload.rating} / 5 Stars\n` +
    `Passenger Comment: "${payload.comment || '(No written comment)'}"\n` +
    `Flag Reason: ${payload.attentionReason || 'Low star rating requiring immediate operator response'}\n` +
    `Submitted At: ${new Date(payload.createdAt).toLocaleString()}\n` +
    `Escalated At: ${new Date(payload.escalatedAt).toLocaleString()}\n` +
    (payload.customNote ? `SafarGo Admin Note: ${payload.customNote}\n` : '') +
    `\nPlease log in to your SafarGo Operator Dashboard or Operator Mobile App immediately to investigate and submit an official response to this passenger.\n`;

  return deliverTransactionalEmail({
    to: payload.to,
    subject,
    text: message,
    purpose: 'review_escalation',
    writeSandbox: payload.writeSandbox,
  });
}
