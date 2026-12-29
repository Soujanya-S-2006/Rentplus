import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const API_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

dotenv.config({ path: path.join(API_ROOT, '.env') });
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const env = process.env;

function resolvePath(p, fallback) {
  const value = p || fallback;
  return path.isAbsolute(value) ? value : path.resolve(API_ROOT, value);
}

const nodeEnv = env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

function requiredSecret(name, devFallback) {
  const v = env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set to a strong random value (>=32 chars) in production`);
  return devFallback;
}

export const config = {
  nodeEnv,
  isProd,
  port: Number(env.PORT || 4000),
  corsOrigin: (env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  publicWebUrl: env.PUBLIC_WEB_URL || 'http://localhost:5173',
  dbPath: resolvePath(env.SQLITE_DB_PATH, './data/rentplus.db'),
  uploadDir: resolvePath(env.UPLOAD_DIR, './uploads'),
  privateUploadDir: resolvePath(env.PRIVATE_UPLOAD_DIR, './uploads/private'),
  publicUploadDir: resolvePath(env.PUBLIC_UPLOAD_DIR, './uploads/public'),
  jwtAccessSecret: requiredSecret('JWT_ACCESS_SECRET', 'dev-access-secret-change-me-please-32chars'),
  jwtRefreshSecret: requiredSecret('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me-please-32chars'),
  jwtAccessExpiresIn: env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN || '7d',
  aiServiceUrl: env.AI_SERVICE_URL || 'http://127.0.0.1:8000',
  aiServiceApiKey: env.AI_SERVICE_API_KEY || 'rentplus-internal-dev-key',
  availabilityWindowDays: Number(env.AVAILABILITY_WINDOW_DAYS || 7),
  availabilityGraceHours: Number(env.AVAILABILITY_GRACE_HOURS || 72),
  rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  rateLimitMax: Number(env.RATE_LIMIT_MAX || 300),
  authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX || 20),
  otpRateLimitMax: Number(env.OTP_RATE_LIMIT_MAX || 8),
  loginMaxAttempts: Number(env.LOGIN_MAX_ATTEMPTS || 8),
  loginLockMinutes: Number(env.LOGIN_LOCK_MINUTES || 15),
  passwordResetMinutes: Number(env.PASSWORD_RESET_MINUTES || 30),
  otpExpiryMinutes: Number(env.OTP_EXPIRY_MINUTES || 10),
  otpMaxAttempts: Number(env.OTP_MAX_ATTEMPTS || 5),
  emailVerifyMinutes: Number(env.EMAIL_VERIFY_MINUTES || 60 * 24),
  // Provider adapters. In production, configure real providers; demo mode is sandbox-only.
  emailProvider: String(env.EMAIL_PROVIDER || (isProd ? 'smtp' : 'mock')).trim().toLowerCase(), // mock | smtp
  smsProvider: env.SMS_PROVIDER || (isProd ? 'twilio' : 'mock'),   // mock | twilio
  otpProvider: env.OTP_PROVIDER || (isProd ? 'twilio' : 'mock'),   // legacy alias
  ekycProvider: env.EKYC_PROVIDER || 'mock',
  storageProvider: env.STORAGE_PROVIDER || 'local',
  demoMode: String(env.DEMO_MODE ?? (isProd ? 'false' : 'true')) === 'true',
  allowDemoSeed: String(env.ALLOW_DEMO_SEED ?? (isProd ? 'false' : 'true')) === 'true',
  maxUploadBytes: Number(env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),

  // Email (SMTP): EMAIL_PROVIDER=smtp and SMTP_HOST enable real delivery.
  smtpHost: env.SMTP_HOST || '',
  smtpPort: Number(env.SMTP_PORT || 587),
  smtpSecure: env.SMTP_SECURE !== undefined ? String(env.SMTP_SECURE) === 'true' : Number(env.SMTP_PORT || 587) === 465,
  smtpUser: env.SMTP_USER || '',
  smtpPass: env.SMTP_PASS || '',
  smtpReplyTo: env.SMTP_REPLY_TO || '',
  smtpConnectionTimeoutMs: Number(env.SMTP_CONNECTION_TIMEOUT_MS || 10000),
  smtpTlsRejectUnauthorized: String(env.SMTP_TLS_REJECT_UNAUTHORIZED ?? 'true') !== 'false',
  smtpDebug: String(env.SMTP_DEBUG || 'false') === 'true' && !isProd,
  emailFrom: env.EMAIL_FROM || 'RentPlus <no-reply@rentplus.local>',

  // SMS (Twilio)
  twilioAccountSid: env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: env.TWILIO_AUTH_TOKEN || '',
  twilioFrom: env.TWILIO_FROM || '',

  // Admin/MFA
  mfaIssuer: env.MFA_ISSUER || 'RentPlus Admin',
  mfaEncryptionKey: env.MFA_ENCRYPTION_KEY || env.JWT_REFRESH_SECRET || 'dev-mfa-key-change-me-please-32chars',
  adminLoginMaxAttempts: Number(env.ADMIN_LOGIN_MAX_ATTEMPTS || 5),
  adminLoginLockMinutes: Number(env.ADMIN_LOGIN_LOCK_MINUTES || 30),
  demoAdminTotpSecret: env.DEMO_ADMIN_TOTP_SECRET || '',
  // Local admin enrollment password (used to enroll non-demo admins on localhost).
  adminEnrollPassword: env.ADMIN_ENROLL_PASSWORD || 'ubdtcse135',
};

// Real SMTP delivery is active only when EMAIL_PROVIDER=smtp and SMTP_HOST is configured.
// Otherwise all email flows use the clearly labeled sandbox/mock adapter.
config.smtpConfigured = config.emailProvider === 'smtp' && !!config.smtpHost;
config.smtpIsLocal = ['127.0.0.1', 'localhost', '::1'].includes(config.smtpHost);

// Credentials are required for any non-local SMTP relay (e.g. Gmail). Local catchers
// (Mailpit/MailHog on 127.0.0.1) may run without authentication for development.
const smtpMissing = [];
if (config.smtpConfigured && !config.smtpIsLocal) {
  if (!config.smtpUser) smtpMissing.push('SMTP_USER');
  if (!config.smtpPass) smtpMissing.push('SMTP_PASS');
  if (!config.emailFrom || !config.emailFrom.includes('@') || config.emailFrom.endsWith('@rentplus.local')) {
    smtpMissing.push('EMAIL_FROM (a real sender address)');
  }
}
config.smtpCredentialError = smtpMissing.length
  ? `SMTP requires email credentials: ${smtpMissing.join(', ')}. For Gmail use SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_SECURE=false, SMTP_USER=<your gmail>, SMTP_PASS=<16-char App Password>, EMAIL_FROM=<your gmail>.`
  : '';

for (const dir of [config.uploadDir, config.privateUploadDir, config.publicUploadDir, path.dirname(config.dbPath)]) {
  fs.mkdirSync(dir, { recursive: true });
}
