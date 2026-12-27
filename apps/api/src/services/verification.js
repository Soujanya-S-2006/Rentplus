
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, newId, nowIso, sha256 } from '../utils.js';
import { sendEmail } from './email.js';
import { sendSms } from './sms.js';

const OTP_EXPIRY_MIN = config.otpExpiryMinutes;
const RESET_EXPIRY_MIN = config.passwordResetMinutes;
const EMAIL_TOKEN_EXPIRY_MIN = config.emailVerifyMinutes;

function nowPlusMinutes(min) { return new Date(Date.now() + min * 60 * 1000).toISOString().replace('T',' ').slice(0,19); }
function isExpired(ts) { return new Date(String(ts).replace(' ', 'T') + 'Z').getTime() < Date.now(); }
function hash(v) { return sha256(String(v)); }
function randomCode() { return String(Math.floor(100000 + Math.random() * 900000)); }
function maskDest(channel, dest) {
  const s = String(dest);
  if (channel === 'email') { const [a,b]=s.split('@'); return `${(a||'').slice(0,2)}***@${b||''}`; }
  return s.length > 4 ? `${'*'.repeat(Math.max(0,s.length-4))}${s.slice(-4)}` : '***';
}

function ensureEmailProviderReadyForProd() {
  if (!config.isProd) return;
  if (config.demoMode) throw new Error('DEMO_MODE must be false in production');
  if (!config.smtpConfigured) throw new Error('SMTP must be configured in production (EMAIL_PROVIDER=smtp, SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM)');
}
function ensureSmsProviderReadyForProd() {
  if (!config.isProd) return;
  if (config.demoMode) throw new Error('DEMO_MODE must be false in production');
  if (config.smsProvider === 'mock' || config.otpProvider === 'mock') throw new Error('Real SMS provider must be configured in production');
}

export async function createEmailVerification(userId, email) {
  ensureEmailProviderReadyForProd();
  // Resend cooldown (skipped in sandbox/demo to keep local testing smooth).
  const latestOtp = db.prepare(`SELECT * FROM email_otp_verifications WHERE user_id=? AND email=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(userId, email);
  if (!config.demoMode && latestOtp && latestOtp.resend_available_at && !isExpired(latestOtp.resend_available_at)) {
    throw new HttpError(429, 'Please wait before requesting another email OTP.');
  }
  const token = crypto.randomBytes(32).toString('hex');
  const code = randomCode();
  const id = newId();
  const expiresAt = nowPlusMinutes(EMAIL_TOKEN_EXPIRY_MIN);
  const otpExpiresAt = nowPlusMinutes(OTP_EXPIRY_MIN);
  const resendAvailableAt = new Date(Date.now() + 60 * 1000).toISOString().replace('T',' ').slice(0,19);
  // invalidate previous unused tokens/OTPs for same user/email
  db.prepare("UPDATE email_verification_tokens SET used_at = datetime('now') WHERE user_id = ? AND email = ? AND used_at IS NULL").run(userId, email);
  db.prepare("UPDATE email_otp_verifications SET used_at = datetime('now') WHERE user_id = ? AND email = ? AND used_at IS NULL").run(userId, email);
  db.prepare(`INSERT INTO email_verification_tokens (id,user_id,email,token_hash,expires_at,created_at) VALUES (?,?,?,?,?,datetime('now'))`).run(id, userId, email, hash(token), expiresAt);
  db.prepare(`INSERT INTO email_otp_verifications (id,user_id,email,code_hash,expires_at,max_attempts,resend_available_at,created_at) VALUES (?,?,?,?,?,?,?,datetime('now'))`)
    .run(newId(), userId, email, hash(code), otpExpiresAt, config.otpMaxAttempts, resendAvailableAt);
  const verifyUrl = `${config.publicWebUrl.replace(/\/$/,'')}/verify?channel=email&token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
  const delivery = await sendEmail({
    to: email,
    subject: 'Your RentPlus email verification OTP',
    text: `Your RentPlus email verification OTP is ${code}. It expires in ${OTP_EXPIRY_MIN} minutes.\nYou can also verify by opening this link: ${verifyUrl} (expires in ${EMAIL_TOKEN_EXPIRY_MIN} minutes).`,
    html: `<p>Your RentPlus email verification OTP is <b>${code}</b>. It expires in ${OTP_EXPIRY_MIN} minutes.</p><p>Or <a href="${verifyUrl}">verify your email by link</a> (expires in ${EMAIL_TOKEN_EXPIRY_MIN} minutes).</p>`,
  });
  // Sandbox only: expose OTP/token when no real email was delivered.
  if (config.demoMode && !delivery.delivered) {
    delivery.demo_code = code;
    delivery.demo_token = token;
  }
  delivery.sandbox = delivery.delivered ? false : (!!delivery.sandbox || config.demoMode);
  return { id, expiresAt, otpExpiresAt, delivery, destination_masked: maskDest('email', email) };
}

export function consumeEmailVerificationToken(token) {
  const row = db.prepare('SELECT * FROM email_verification_tokens WHERE token_hash = ?').get(hash(String(token||'')));
  if (!row) throw new HttpError(400, 'Invalid or expired verification link.');
  if (row.used_at) throw new HttpError(400, 'This verification link was already used.');
  if (isExpired(row.expires_at)) throw new HttpError(400, 'Verification link expired. Request a new one.');
  db.prepare("UPDATE email_verification_tokens SET used_at = datetime('now') WHERE id = ?").run(row.id);
  db.prepare("UPDATE email_otp_verifications SET used_at = datetime('now') WHERE user_id = ? AND email = ? AND used_at IS NULL").run(row.user_id, row.email);
  db.prepare("UPDATE users SET email_verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND email = ?").run(row.user_id, row.email);
  return row;
}

export function verifyEmailOtp(userId, email, code) {
  const row = db.prepare(`SELECT * FROM email_otp_verifications WHERE user_id=? AND email=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(userId, email);
  if (!row) throw new HttpError(400, 'No pending email OTP found. Request a new code.');
  if (row.attempts >= row.max_attempts) throw new HttpError(429, 'Too many invalid attempts. Request a new OTP.');
  if (isExpired(row.expires_at)) throw new HttpError(400, 'Email OTP expired. Request a new code.');
  if (row.code_hash !== hash(String(code||'').trim())) {
    db.prepare('UPDATE email_otp_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw new HttpError(400, 'Invalid verification code.');
  }
  db.prepare("UPDATE email_otp_verifications SET used_at = datetime('now') WHERE id = ?").run(row.id);
  db.prepare("UPDATE email_verification_tokens SET used_at = datetime('now') WHERE user_id = ? AND email = ? AND used_at IS NULL").run(userId, email);
  db.prepare("UPDATE users SET email_verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND email = ?").run(userId, email);
  return true;
}

// Alias for symmetry with mobile OTP flow; issues a fresh email OTP (+ link).
export const createEmailOtp = createEmailVerification;

export async function createMobileOtp(userId, phone) {
  ensureSmsProviderReadyForProd();
  const code = randomCode();
  const id = newId();
  const expiresAt = nowPlusMinutes(OTP_EXPIRY_MIN);
  const resendAvailableAt = new Date(Date.now() + 60 * 1000).toISOString().replace('T',' ').slice(0,19);
  // cooldown: if latest unused exists and resend not available (skip in demo/test for usability)
  const latest = db.prepare(`SELECT * FROM sms_otp_verifications WHERE user_id=? AND phone=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(userId, phone);
  if (!config.demoMode && latest && latest.resend_available_at && !isExpired(latest.resend_available_at)) {
    throw new HttpError(429, 'Please wait before requesting another OTP.');
  }
  // invalidate previous unused OTPs for same destination
  db.prepare("UPDATE sms_otp_verifications SET used_at = datetime('now') WHERE user_id=? AND phone=? AND used_at IS NULL").run(userId, phone);
  db.prepare(`INSERT INTO sms_otp_verifications (id,user_id,phone,code_hash,expires_at,max_attempts,resend_available_at,created_at) VALUES (?,?,?,?,?,?,?,datetime('now'))`)
    .run(id, userId, phone, hash(code), expiresAt, config.otpMaxAttempts, resendAvailableAt);
  const delivery = await sendSms({ to: phone, message: `Your RentPlus verification code is ${code}. It expires in ${OTP_EXPIRY_MIN} minutes.` });
  // Never expose real OTP in production response/logs.
  if (config.demoMode && !delivery.delivered) delivery.demo_code = code;
  delivery.sandbox = !!delivery.sandbox || config.demoMode;
  return { id, expiresAt, delivery, destination_masked: maskDest('mobile', phone) };
}

export function verifyMobileOtp(userId, phone, code) {
  const row = db.prepare(`SELECT * FROM sms_otp_verifications WHERE user_id=? AND phone=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(userId, phone);
  if (!row) throw new HttpError(400, 'No pending OTP found. Request a new code.');
  if (row.attempts >= row.max_attempts) throw new HttpError(429, 'Too many invalid attempts. Request a new code.');
  if (isExpired(row.expires_at)) throw new HttpError(400, 'OTP expired. Request a new code.');
  if (row.code_hash !== hash(String(code||'').trim())) {
    db.prepare('UPDATE sms_otp_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw new HttpError(400, 'Invalid verification code.');
  }
  db.prepare("UPDATE sms_otp_verifications SET used_at = datetime('now') WHERE id = ?").run(row.id);
  db.prepare("UPDATE users SET phone_verified_at = datetime('now'), phone = COALESCE(phone, ?), updated_at = datetime('now') WHERE id = ?").run(phone, userId);
  return true;
}

export function createPasswordResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = nowPlusMinutes(RESET_EXPIRY_MIN);
  db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").run(userId);
  db.prepare('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, datetime(\'now\'))').run(newId(), userId, hash(token), expiresAt);
  const delivery = { provider: config.emailProvider || 'mock', sandbox: !!config.demoMode, delivered: false, message: 'Password reset token generated.' };
  if (config.demoMode) delivery.demo_reset_token = token; // sandbox only
  return { expiresAt, delivery, token };
}

export function consumePasswordResetToken(token) {
  const row = db.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?').get(hash(String(token || '')));
  if (!row || row.used_at) throw new HttpError(400, 'Invalid or already-used reset token.');
  if (isExpired(row.expires_at)) throw new HttpError(400, 'Reset token expired.');
  db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ?").run(row.id);
  return row.user_id;
}

// Backward-compat exports used by old routes (will be replaced)
export function createOtp() { throw new Error('Use createEmailVerification/createMobileOtp'); }
export function verifyOtp() { throw new Error('Use consumeEmailVerificationToken/verifyMobileOtp'); }
