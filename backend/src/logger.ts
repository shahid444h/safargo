import os from 'os';

const REDACT_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'secret',
  'paymentsigningsecret',
  'otp',
  'code',
  'authorization',
  'cookie',
  'cvv',
  'cardnumber',
  'database_url',
  'twilio_auth_token',
  'smtp_pass',
  'resend_api_key',
  'brevo_api_key',
  's3_secret_access_key',
]);

const INSTANCE_ID =
  process.env.RAILWAY_REPLICA_ID ||
  process.env.RAILWAY_DEPLOYMENT_ID?.slice(0, 8) ||
  `${os.hostname()}-${process.pid}`;

function redactValue(key: string, val: unknown, depth = 0): unknown {
  if (depth > 5) return '[max-depth]';
  if (REDACT_KEYS.has(key.toLowerCase())) {
    return '[REDACTED]';
  }
  if (typeof val === 'string') {
    // Mask embedded Postgres credentials if any URL string appears
    if (/postgres(ql)?:\/\/[^@]+@/i.test(val)) {
      return val.replace(/(:\/\/[^:]+:)[^@]+(@)/i, '$1[REDACTED]$2');
    }
    if (/^Bearer\s+/i.test(val)) {
      return 'Bearer [REDACTED]';
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.slice(0, 30).map((item) => redactValue(key, item, depth + 1));
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = redactValue(k, v, depth + 1);
    }
    return out;
  }
  return val;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

function emit(level: LogLevel, event: string, meta?: Record<string, unknown>) {
  if (process.env.NODE_ENV === 'test' && process.env.SAFARGO_TEST_LOGS !== 'true') {
    return;
  }
  const safeMeta = meta
    ? (redactValue('', meta, 0) as Record<string, unknown>)
    : {};
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'safargo-backend',
    instanceId: INSTANCE_ID,
    event,
    ...safeMeta,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  instanceId: INSTANCE_ID,
  info: (event: string, meta?: Record<string, unknown>) => emit('info', event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => emit('warn', event, meta),
  error: (event: string, meta?: Record<string, unknown>) => emit('error', event, meta),
  debug: (event: string, meta?: Record<string, unknown>) => emit('debug', event, meta),
};
