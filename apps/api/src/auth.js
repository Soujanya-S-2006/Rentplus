import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError, getUser, newId, sha256 } from './utils.js';

function parseDurationMs(s) {
  const m = /^(\d+)\s*([smhd])$/.exec(String(s).trim());
  if (!m) return 7 * 864e5;
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]];
}

export function issueTokens(user) {
  const accessToken = jwt.sign({ sub: user.id, role: user.role }, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessExpiresIn,
  });
  const tokenId = newId();
  const refreshToken = jwt.sign({ sub: user.id, jti: tokenId }, config.jwtRefreshSecret, {
    expiresIn: config.jwtRefreshExpiresIn,
  });
  const expiresAt = new Date(Date.now() + parseDurationMs(config.jwtRefreshExpiresIn)).toISOString();
  db.prepare('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)').run(
    tokenId, user.id, sha256(refreshToken), expiresAt,
  );
  return { accessToken, refreshToken };
}

/** Rotating refresh: the old token is revoked and a new pair is issued. */
export function rotateRefreshToken(refreshToken) {
  let payload;
  try {
    payload = jwt.verify(refreshToken, config.jwtRefreshSecret);
  } catch {
    throw new HttpError(401, 'Invalid or expired refresh token');
  }
  const row = db.prepare('SELECT * FROM refresh_tokens WHERE id = ?').get(payload.jti);
  if (!row || row.revoked || row.token_hash !== sha256(refreshToken)) {
    // Possible token reuse: revoke every session of this user.
    if (row) db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?').run(row.user_id);
    throw new HttpError(401, 'Refresh token no longer valid');
  }
  db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?').run(row.id);
  const user = getUser(payload.sub);
  if (!user) throw new HttpError(401, 'User not found');
  return { user, tokens: issueTokens(user) };
}

export function revokeRefreshToken(refreshToken) {
  try {
    const payload = jwt.verify(refreshToken, config.jwtRefreshSecret);
    db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?').run(payload.jti);
  } catch {
    /* ignore */
  }
}

function readUser(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtAccessSecret);
    return getUser(payload.sub) || null;
  } catch {
    return undefined; // token present but invalid/expired
  }
}

export function optionalAuth(req, _res, next) {
  const u = readUser(req);
  req.user = u || null;
  next();
}

export function requireAuth(req, _res, next) {
  const u = readUser(req);
  if (u === undefined) return next(new HttpError(401, 'Session expired'));
  if (!u) return next(new HttpError(401, 'Please sign in'));
  req.user = u;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, 'Not allowed for your account type'));
  next();
};
