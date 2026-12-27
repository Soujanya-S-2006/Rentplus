import { Router } from 'express';
import { db } from '../db.js';
import { issueTokens, requireAuth, revokeRefreshToken, rotateRefreshToken, revokeAllUserTokens } from '../auth.js';
import { HttpError, ah, cleanText, getUser, isEmail, isStrongPassword, newId, normalizeEmail, normalizePhone, publicUser } from '../utils.js';
import { hashPassword, verifyPassword } from '../services/password.js';
import { createOtp, verifyOtp, createPasswordResetToken, consumePasswordResetToken } from '../services/verification.js';
import { audit } from '../services/audit.js';
import { config } from '../config.js';

const r = Router();

function meta(req){ return { ip: req.ip, userAgent: req.headers['user-agent'] }; }

r.post('/register', ah(async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const email = normalizeEmail(req.body?.email);
  const phone = normalizePhone(req.body?.phone);
  const password = String(req.body?.password || '');
  const requestedRole = req.body?.role === 'owner' ? 'owner' : 'tenant';
  // Never allow public admin registration / role escalation.
  if (req.body?.role && !['owner','tenant'].includes(req.body.role)) throw new HttpError(400, 'Invalid role');
  if (!name || !email || !password) throw new HttpError(400, 'Name, email and password are required');
  if (!isEmail(email)) throw new HttpError(400, 'Please enter a valid email');
  if (!isStrongPassword(password)) throw new HttpError(400, 'Password must be at least 8 characters and include a letter and a number');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) throw new HttpError(409, 'An account with this email already exists');
  const id = newId();
  db.prepare(`INSERT INTO users (id, name, email, phone, password_hash, role, status, kyc_status, password_changed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'), datetime('now'))`).run(
    id, name, email, phone, await hashPassword(password), requestedRole, requestedRole === 'owner' ? 'none' : 'none');
  const user = getUser(id);
  // Sandbox verification delivery (no real email/SMS sent)
  const emailVerification = createOtp(user.id, 'email', email);
  const phoneVerification = phone ? createOtp(user.id, 'mobile', phone) : null;
  audit(req, { actor: user, action: 'auth.register', targetType: 'user', targetId: user.id, after: { role: user.role, email } });
  res.status(201).json({ user: publicUser(user), ...issueTokens(user, meta(req)), verification: { email: emailVerification.delivery, mobile: phoneVerification?.delivery || null, sandbox: true } });
}));

r.post('/login', ah(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  // generic message to avoid account enumeration
  const invalid = () => new HttpError(401, 'Incorrect email or password');
  if (!user) throw invalid();
  if (user.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
  if (user.locked_until && new Date(String(user.locked_until).replace(' ', 'T') + 'Z').getTime() > Date.now()) {
    throw new HttpError(423, 'Account temporarily locked due to failed login attempts. Try again later or reset your password.');
  }
  const v = await verifyPassword(password, user.password_hash);
  if (!v.ok) {
    const failed = (user.failed_login_count || 0) + 1;
    const lock = failed >= config.loginMaxAttempts;
    db.prepare(`UPDATE users SET failed_login_count = ?, locked_until = ${lock ? "datetime('now', ?)" : 'NULL'}, updated_at = datetime('now') WHERE id = ?`)
      .run(failed, ...(lock ? [`+${config.loginLockMinutes} minutes`] : []), user.id);
    audit(req, { actor: { id: user.id, role: user.role }, action: 'auth.login_failed', targetType: 'user', targetId: user.id, after: { failed, locked: lock } });
    throw invalid();
  }
  const newHash = v.needsRehash ? await hashPassword(password) : null;
  db.prepare(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now')${newHash ? ', password_hash = ?' : ''} WHERE id = ?`)
    .run(...(newHash ? [newHash] : []), user.id);
  const fresh = getUser(user.id);
  audit(req, { actor: fresh, action: 'auth.login', targetType: 'user', targetId: fresh.id });
  res.json({ user: publicUser(fresh), ...issueTokens(fresh, meta(req)) });
}));

r.post('/refresh', ah(async (req, res) => {
  const { user, tokens } = rotateRefreshToken(req.body?.refreshToken || '', meta(req));
  res.json({ user: publicUser(user), ...tokens });
}));

r.post('/logout', (req, res) => {
  if (req.body?.refreshToken) revokeRefreshToken(req.body.refreshToken);
  res.json({ ok: true });
});

r.post('/logout-all', requireAuth, (req, res) => {
  revokeAllUserTokens(req.user.id);
  audit(req, { action: 'auth.logout_all', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true });
});

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

r.patch('/me', requireAuth, ah(async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const phone = normalizePhone(req.body?.phone);
  db.prepare("UPDATE users SET name = COALESCE(?, name), phone = COALESCE(?, phone), updated_at = datetime('now') WHERE id = ?").run(name || null, phone, req.user.id);
  res.json({ user: publicUser(getUser(req.user.id)) });
}));

r.post('/verify/request', requireAuth, ah(async (req, res) => {
  const channel = req.body?.channel === 'mobile' ? 'mobile' : 'email';
  const destination = channel === 'email' ? normalizeEmail(req.body?.destination || req.user.email) : normalizePhone(req.body?.destination || req.user.phone);
  if (!destination) throw new HttpError(400, channel === 'email' ? 'Email is required' : 'Mobile number is required');
  if (channel === 'email' && destination !== normalizeEmail(req.user.email)) throw new HttpError(400, 'Email must match your account email');
  if (channel === 'mobile' && req.user.phone && destination !== normalizePhone(req.user.phone)) throw new HttpError(400, 'Mobile number must match your account phone');
  const out = createOtp(req.user.id, channel, destination);
  audit(req, { action: 'auth.verification_requested', targetType: 'user', targetId: req.user.id, after: { channel } });
  res.json({ ok: true, channel, destination_masked: mask(destination), expires_at: out.expiresAt, delivery: out.delivery });
}));

r.post('/verify/confirm', requireAuth, ah(async (req, res) => {
  const channel = req.body?.channel === 'mobile' ? 'mobile' : 'email';
  const destination = channel === 'email' ? normalizeEmail(req.body?.destination || req.user.email) : normalizePhone(req.body?.destination || req.user.phone);
  const code = String(req.body?.code || '').trim();
  if (!destination || !code) throw new HttpError(400, 'Destination and code are required');
  verifyOtp(req.user.id, channel, destination, code);
  audit(req, { action: 'auth.verification_confirmed', targetType: 'user', targetId: req.user.id, after: { channel } });
  res.json({ ok: true, user: publicUser(getUser(req.user.id)) });
}));

r.post('/forgot-password', ah(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  // Always respond generically
  const user = email && isEmail(email) ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
  let delivery = { provider: 'mock', sandbox: true, delivered: false, message: 'If the account exists, a reset token was generated (sandbox).' };
  if (user) {
    const out = createPasswordResetToken(user.id);
    delivery = out.delivery;
    audit(req, { actor: { id: user.id, role: user.role }, action: 'auth.password_reset_requested', targetType: 'user', targetId: user.id });
  }
  res.json({ ok: true, message: 'If an account exists for that email, password reset instructions were generated.', delivery });
}));

r.post('/reset-password', ah(async (req, res) => {
  const token = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  if (!token) throw new HttpError(400, 'Reset token is required');
  if (!isStrongPassword(password)) throw new HttpError(400, 'Password must be at least 8 characters and include a letter and a number');
  const userId = consumePasswordResetToken(token);
  db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), failed_login_count = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?")
    .run(await hashPassword(password), userId);
  revokeAllUserTokens(userId);
  audit(req, { actor: { id: userId }, action: 'auth.password_reset', targetType: 'user', targetId: userId });
  res.json({ ok: true, message: 'Password reset successful. Please sign in.' });
}));

r.post('/change-password', requireAuth, ah(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const next = String(req.body?.newPassword || '');
  if (!isStrongPassword(next)) throw new HttpError(400, 'New password must be at least 8 characters and include a letter and a number');
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(await hashPassword(next), req.user.id);
  revokeAllUserTokens(req.user.id);
  audit(req, { action: 'auth.password_changed', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true, message: 'Password changed. Please sign in again.' });
}));

function mask(v) {
  const s = String(v);
  if (s.includes('@')) { const [a,b]=s.split('@'); return `${a.slice(0,2)}***@${b}`; }
  return s.length > 4 ? `${'*'.repeat(Math.max(0,s.length-4))}${s.slice(-4)}` : '***';
}

export default r;
