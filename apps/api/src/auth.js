
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError, getUser, newId, nowIso, sha256 } from './utils.js';

function parseDurationMs(s) {
  const m = /^(\d+)\s*([smhd])$/.exec(String(s).trim());
  if (!m) return 7 * 864e5;
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]];
}

export function issueTokens(user, meta = {}) {
  const tv = Number(user.token_version || 0);
  const accessToken = jwt.sign({ sub: user.id, role: user.role, status: user.status || 'active', tv, mfa: user.role === 'admin' ? true : undefined }, config.jwtAccessSecret, { expiresIn: config.jwtAccessExpiresIn });
  const tokenId = newId();
  const refreshToken = jwt.sign({ sub: user.id, jti: tokenId, tv }, config.jwtRefreshSecret, { expiresIn: config.jwtRefreshExpiresIn });
  const expiresAt = new Date(Date.now() + parseDurationMs(config.jwtRefreshExpiresIn)).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(`INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, user_agent, ip, last_used_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`).run(tokenId, user.id, sha256(refreshToken), expiresAt, String(meta.userAgent || '').slice(0, 300) || null, meta.ip || null);
  return { accessToken, refreshToken };
}

export function issueAdminMfaChallengeToken(user) {
  // Short-lived token used ONLY for MFA verification endpoint. Not a full session.
  return jwt.sign({ sub: user.id, role: 'admin', purpose: 'admin_mfa', tv: Number(user.token_version || 0) }, config.jwtAccessSecret, { expiresIn: '10m' });
}
export function verifyAdminMfaChallengeToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtAccessSecret);
    if (payload.purpose !== 'admin_mfa' || payload.role !== 'admin') throw new Error('bad');
    const user = getUser(payload.sub);
    if (!user || user.role !== 'admin') throw new HttpError(401, 'Admin account not found');
    if ((user.token_version || 0) !== (payload.tv || 0)) throw new HttpError(401, 'Session is no longer valid');
    assertAccountActive(user);
    return user;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(401, 'MFA session expired. Please sign in again.');
  }
}

export function rotateRefreshToken(refreshToken, meta = {}) {
  let payload;
  try { payload = jwt.verify(refreshToken, config.jwtRefreshSecret); } catch { throw new HttpError(401, 'Invalid or expired refresh token'); }
  const row = db.prepare('SELECT * FROM refresh_tokens WHERE id = ?').get(payload.jti);
  if (!row || row.revoked || row.token_hash !== sha256(refreshToken)) {
    // Reuse detection: revoke all sessions for this user.
    if (row) db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now') WHERE user_id = ?").run(row.user_id);
    else if (payload?.sub) db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now') WHERE user_id = ?").run(payload.sub);
    throw new HttpError(401, 'Refresh token no longer valid');
  }
  if (new Date(row.expires_at.replace(' ', 'T') + 'Z').getTime() < Date.now()) {
    db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now') WHERE id = ?").run(row.id);
    throw new HttpError(401, 'Refresh token expired');
  }
  db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now'), last_used_at = datetime('now') WHERE id = ?").run(row.id);
  const user = getUser(payload.sub);
  if (!user) throw new HttpError(401, 'User not found');
  if ((user.token_version || 0) !== (payload.tv || 0)) { revokeAllUserTokens(user.id); throw new HttpError(401, 'Session is no longer valid'); }
  assertAccountActive(user);
  const tokens = issueTokens(user, meta);
  const newPayload = jwt.verify(tokens.refreshToken, config.jwtRefreshSecret);
  db.prepare('UPDATE refresh_tokens SET replaced_by = ? WHERE id = ?').run(newPayload.jti, row.id);
  return { user, tokens };
}

export function revokeRefreshToken(refreshToken) {
  try {
    const payload = jwt.verify(refreshToken, config.jwtRefreshSecret);
    db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now') WHERE id = ?").run(payload.jti);
  } catch { /* ignore */ }
}

export function revokeAllUserTokens(userId) {
  db.prepare("UPDATE refresh_tokens SET revoked = 1, revoked_at = datetime('now') WHERE user_id = ? AND revoked = 0").run(userId);
}

function assertAccountActive(user) {
  if (!user) throw new HttpError(401, 'User not found');
  if (user.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
}

function readUser(req) {
  const h = req.headers.authorization || '';
  let token = h.startsWith('Bearer ') ? h.slice(7) : null;
  // Allow token query ONLY for GET document downloads (avoids leaking tokens in logs for mutations).
  if (!token && req.method === 'GET' && req.query?.access_token) token = String(req.query.access_token);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtAccessSecret);
    if (payload.purpose === 'admin_mfa') return undefined; // not a full session
    const user = getUser(payload.sub);
    if (!user) return null;
    if ((user.token_version || 0) !== (payload.tv || 0)) return undefined; // revoked by password/session reset
    return user;
  } catch {
    return undefined;
  }
}

export function optionalAuth(req, _res, next) {
  const u = readUser(req);
  req.user = u && u.status !== 'suspended' ? u : null;
  next();
}

export function requireAuth(req, _res, next) {
  const u = readUser(req);
  if (u === undefined) return next(new HttpError(401, 'Session expired'));
  if (!u) return next(new HttpError(401, 'Please sign in'));
  if (u.status === 'suspended') return next(new HttpError(403, 'Your account has been suspended. Contact support.'));
  req.user = u;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, 'Not allowed for your account type'));
  next();
};

export function requireVerifiedOwner(req, _res, next) {
  if (!req.user || req.user.role !== 'owner') return next(new HttpError(403, 'Owner account required'));
  if (req.user.kyc_status !== 'verified') return next(new HttpError(403, 'Owner KYC verification is required before publishing listings.'));
  next();
}
