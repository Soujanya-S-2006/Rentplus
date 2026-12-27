import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, newId, nowIso, sha256 } from '../utils.js';

export function createOtp(userId, channel, destination) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const id = newId();
  const expiresAt = new Date(Date.now() + config.otpExpiryMinutes * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare('UPDATE contact_verifications SET verified_at = verified_at WHERE user_id = ? AND channel = ? AND verified_at IS NULL').run(userId, channel); // no-op keep history
  db.prepare(`INSERT INTO contact_verifications (id, user_id, channel, destination, code_hash, expires_at, max_attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, userId, channel, destination, sha256(code), expiresAt, config.otpMaxAttempts, nowIso());
  // Sandbox/mock adapter: never send real SMS/email. Return code only in non-production demo mode.
  const delivery = { provider: config.otpProvider, sandbox: true, delivered: false, message: 'Sandbox OTP adapter: no real SMS/email sent.' };
  if (config.demoMode) delivery.demo_code = code;
  return { id, expiresAt, delivery };
}

export function verifyOtp(userId, channel, destination, code) {
  const row = db.prepare(`SELECT * FROM contact_verifications WHERE user_id = ? AND channel = ? AND destination = ? AND verified_at IS NULL ORDER BY created_at DESC LIMIT 1`)
    .get(userId, channel, destination);
  if (!row) throw new HttpError(400, 'No pending verification code found. Request a new code.');
  if (row.attempts >= row.max_attempts) throw new HttpError(429, 'Too many invalid attempts. Request a new code.');
  if (new Date(row.expires_at.replace(' ', 'T') + 'Z').getTime() < Date.now()) throw new HttpError(400, 'Verification code expired. Request a new code.');
  if (row.code_hash !== sha256(String(code || '').trim())) {
    db.prepare('UPDATE contact_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw new HttpError(400, 'Invalid verification code.');
  }
  db.prepare("UPDATE contact_verifications SET verified_at = datetime('now') WHERE id = ?").run(row.id);
  if (channel === 'email') db.prepare("UPDATE users SET email_verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(userId);
  if (channel === 'mobile') db.prepare("UPDATE users SET phone_verified_at = datetime('now'), phone = COALESCE(phone, ?), updated_at = datetime('now') WHERE id = ?").run(destination, userId);
  return true;
}

export function createPasswordResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + config.passwordResetMinutes * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare('UPDATE password_reset_tokens SET used_at = datetime(\'now\') WHERE user_id = ? AND used_at IS NULL').run(userId);
  db.prepare('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), userId, sha256(token), expiresAt, nowIso());
  const delivery = { provider: 'mock', sandbox: true, delivered: false, message: 'Sandbox reset adapter: no real email sent.' };
  if (config.demoMode) delivery.demo_reset_token = token;
  return { expiresAt, delivery };
}

export function consumePasswordResetToken(token) {
  const row = db.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?').get(sha256(String(token || '')));
  if (!row || row.used_at) throw new HttpError(400, 'Invalid or already-used reset token.');
  if (new Date(row.expires_at.replace(' ', 'T') + 'Z').getTime() < Date.now()) throw new HttpError(400, 'Reset token expired.');
  db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ?").run(row.id);
  return row.user_id;
}
