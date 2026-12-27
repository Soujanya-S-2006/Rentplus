
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, newId, nowIso, sha256 } from '../utils.js';
import { encryptTotpSecret, decryptTotpSecret, generateTotpSecret, otpauthUrl, verifyTotp } from './totp.js';
import { audit } from './audit.js';

function nowPlusMinutes(min){ return new Date(Date.now()+min*60*1000).toISOString().replace('T',' ').slice(0,19); }
function isExpired(ts){ return new Date(String(ts).replace(' ','T')+'Z').getTime() < Date.now(); }

export function logAdminLogin({ userId=null, email=null, success=false, stage, reason=null, req=null }) {
  db.prepare(`INSERT INTO admin_login_history (id,user_id,email,success,stage,reason,ip,user_agent,created_at)
    VALUES (?,?,?,?,?,?,?,?,datetime('now'))`).run(newId(), userId, email, success?1:0, stage, reason, req?.ip || null, String(req?.headers?.['user-agent']||'').slice(0,300)||null);
  db.prepare(`INSERT INTO security_events (id,user_id,actor_role,event_type,severity,details_json,ip,user_agent,created_at)
    VALUES (?,?,?,?,?,?,?,?,datetime('now'))`).run(newId(), userId, 'admin', `admin_login_${stage}`, success?'info':'warn', JSON.stringify({success,stage,reason,email}), req?.ip||null, String(req?.headers?.['user-agent']||'').slice(0,300)||null);
}

export function getMfa(userId) {
  return db.prepare('SELECT * FROM admin_mfa WHERE user_id = ?').get(userId);
}

export function createMfaChallenge(userId, { minutes = 10 } = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("UPDATE admin_mfa_challenges SET used_at=datetime('now') WHERE user_id=? AND used_at IS NULL").run(userId);
  db.prepare(`INSERT INTO admin_mfa_challenges (id,user_id,challenge_hash,expires_at,created_at) VALUES (?,?,?,?,datetime('now'))`)
    .run(newId(), userId, sha256(token), nowPlusMinutes(minutes));
  return token;
}

export function getMfaChallenge(token) {
  const row = db.prepare(`SELECT * FROM admin_mfa_challenges WHERE challenge_hash=? ORDER BY created_at DESC LIMIT 1`).get(sha256(String(token||'')));
  if (!row) throw new HttpError(401, 'MFA session is invalid or expired. Please sign in again.');
  if (row.used_at) throw new HttpError(401, 'MFA session already used. Please sign in again.');
  if (isExpired(row.expires_at)) throw new HttpError(401, 'MFA session expired. Please sign in again.');
  return row;
}

export function consumeMfaChallenge(token) {
  const row = getMfaChallenge(token);
  db.prepare("UPDATE admin_mfa_challenges SET used_at=datetime('now') WHERE id=? AND used_at IS NULL").run(row.id);
  return row;
}

export function peekMfaChallenge(token) {
  return getMfaChallenge(token);
}

export async function beginMfaEnrollment(userId, email) {
  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret);
  const existing = getMfa(userId);
  if (existing && existing.enabled) throw new HttpError(400, 'MFA is already enabled. Disable it with a verified code before re-enrolling.');
  if (existing) {
    db.prepare("UPDATE admin_mfa SET secret_encrypted=?, enabled=0, enrolled_at=NULL, last_used_counter=NULL, updated_at=datetime('now') WHERE user_id=?").run(encrypted, userId);
  } else {
    db.prepare(`INSERT INTO admin_mfa (user_id,secret_encrypted,enabled,created_at,updated_at) VALUES (?,?,0,datetime('now'),datetime('now'))`).run(userId, encrypted);
  }
  const url = otpauthUrl({ issuer: config.mfaIssuer, account: email, secret });
  const qrDataUrl = await QRCode.toDataURL(url);
  return { otpauthUrl: url, qrDataUrl, secretMasked: `${secret.slice(0,4)}...${secret.slice(-4)}` };
}

export function verifyMfaCode(userId, code) {
  const mfa = getMfa(userId);
  if (!mfa || !mfa.secret_encrypted) throw new HttpError(400, 'MFA is not configured for this admin account.');
  const secret = decryptTotpSecret(mfa.secret_encrypted);
  const result = verifyTotp(secret, code, { window: 1 });
  if (!result.ok) return { ok: false };
  // replay protection: reject same/older counter
  if (mfa.last_used_counter != null && result.counter <= Number(mfa.last_used_counter)) return { ok: false, replay: true };
  db.prepare("UPDATE admin_mfa SET last_used_counter=?, updated_at=datetime('now') WHERE user_id=?").run(result.counter, userId);
  return { ok: true };
}

export function generateRecoveryCodes(userId, count = 8) {
  const codes = [];
  db.prepare('DELETE FROM admin_recovery_codes WHERE user_id = ? AND used_at IS NULL').run(userId);
  for (let i=0;i<count;i++) {
    const code = crypto.randomBytes(5).toString('hex').toUpperCase().match(/.{1,5}/g).join('-'); // 10 chars grouped
    codes.push(code);
    db.prepare(`INSERT INTO admin_recovery_codes (id,user_id,code_hash,created_at) VALUES (?,?,?,datetime('now'))`).run(newId(), userId, sha256(code));
  }
  return codes;
}

export function consumeRecoveryCode(userId, code) {
  const normalized = String(code||'').trim().toUpperCase();
  const rows = db.prepare('SELECT * FROM admin_recovery_codes WHERE user_id=? AND used_at IS NULL').all(userId);
  const match = rows.find(r => r.code_hash === sha256(normalized));
  if (!match) return false;
  db.prepare("UPDATE admin_recovery_codes SET used_at=datetime('now') WHERE id=? AND used_at IS NULL").run(match.id);
  return true;
}

export function markMfaEnabled(userId) {
  db.prepare("UPDATE admin_mfa SET enabled=1, enrolled_at=datetime('now'), updated_at=datetime('now') WHERE user_id=?").run(userId);
}

export function disableMfa(userId) {
  db.prepare('DELETE FROM admin_mfa WHERE user_id=?').run(userId);
  db.prepare('DELETE FROM admin_recovery_codes WHERE user_id=?').run(userId);
}
