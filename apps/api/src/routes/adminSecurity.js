
import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole, revokeAllUserTokens } from '../auth.js';
import { HttpError, ah, publicUser } from '../utils.js';
import { hashPassword, verifyPassword } from '../services/password.js';
import { audit } from '../services/audit.js';
import { beginMfaEnrollment, getMfa, verifyMfaCode, markMfaEnabled, generateRecoveryCodes, disableMfa } from '../services/adminSecurity.js';

const r = Router();
r.use(requireAuth, requireRole('admin'));

r.get('/security/profile', (req, res) => {
  const mfa = getMfa(req.user.id);
  const recoveryLeft = db.prepare('SELECT COUNT(*) AS n FROM admin_recovery_codes WHERE user_id=? AND used_at IS NULL').get(req.user.id).n;
  res.json({ user: publicUser(req.user), mfa: { enabled: !!mfa?.enabled, enrolled_at: mfa?.enrolled_at || null, recovery_codes_remaining: recoveryLeft } });
});

r.get('/security/sessions', (req, res) => {
  const rows = db.prepare(`SELECT id, user_agent, ip, created_at, last_used_at, expires_at, revoked, revoked_at, replaced_by FROM refresh_tokens WHERE user_id=? ORDER BY created_at DESC LIMIT 50`).all(req.user.id);
  res.json({ items: rows.map(x => ({ ...x, revoked: !!x.revoked, current: false })) });
});

r.post('/security/sessions/revoke-all', (req, res) => {
  revokeAllUserTokens(req.user.id);
  db.prepare("UPDATE users SET token_version = token_version + 1, updated_at=datetime('now') WHERE id=?").run(req.user.id);
  audit(req, { action: 'admin.sessions_revoked_all', targetType:'user', targetId:req.user.id });
  res.json({ ok: true, message: 'All sessions revoked. Please sign in again.' });
});

r.get('/security/login-history', (req, res) => {
  const rows = db.prepare(`SELECT id, success, stage, reason, ip, user_agent, created_at FROM admin_login_history WHERE user_id=? ORDER BY created_at DESC LIMIT 100`).all(req.user.id);
  res.json({ items: rows.map(r => ({...r, success: !!r.success})) });
});

r.get('/security/events', (req, res) => {
  const rows = db.prepare(`SELECT * FROM security_events WHERE user_id=? ORDER BY created_at DESC LIMIT 100`).all(req.user.id);
  res.json({ items: rows });
});

r.post('/security/change-password', ah(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const next = String(req.body?.newPassword || '');
  if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) throw new HttpError(400, 'New password must be at least 8 characters and include a letter and a number');
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  db.prepare("UPDATE users SET password_hash=?, password_changed_at=datetime('now'), token_version=token_version+1, updated_at=datetime('now') WHERE id=?").run(await hashPassword(next), req.user.id);
  revokeAllUserTokens(req.user.id);
  audit(req, { action:'admin.password_changed', targetType:'user', targetId:req.user.id });
  res.json({ ok:true, message:'Password changed. All sessions revoked. Please sign in again.' });
}));

r.post('/security/mfa/begin', ah(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  const enrollment = await beginMfaEnrollment(req.user.id, req.user.email);
  audit(req, { action:'admin.mfa_enroll_begin', targetType:'user', targetId:req.user.id });
  res.json({ ok:true, ...enrollment });
}));

r.post('/security/mfa/confirm', ah(async (req, res) => {
  const code = String(req.body?.code || '').trim();
  const current = String(req.body?.currentPassword || '');
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  const mfa = getMfa(req.user.id);
  if (!mfa || !mfa.secret_encrypted) throw new HttpError(400, 'Start MFA enrollment first.');
  const ok = verifyMfaCode(req.user.id, code);
  if (!ok.ok) throw new HttpError(400, 'Invalid authenticator code.');
  markMfaEnabled(req.user.id);
  const recoveryCodes = generateRecoveryCodes(req.user.id, 8);
  audit(req, { action:'admin.mfa_enabled', targetType:'user', targetId:req.user.id });
  res.json({ ok:true, recoveryCodes, message:'MFA enabled. Save recovery codes now.' });
}));

r.post('/security/mfa/disable', ah(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const code = String(req.body?.code || '').trim();
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  const mfa = getMfa(req.user.id);
  if (!mfa?.enabled) throw new HttpError(400, 'MFA is not enabled.');
  const ok = verifyMfaCode(req.user.id, code);
  if (!ok.ok) throw new HttpError(400, 'Invalid authenticator code.');
  disableMfa(req.user.id);
  audit(req, { action:'admin.mfa_disabled', targetType:'user', targetId:req.user.id });
  res.json({ ok:true, message:'MFA disabled. Re-enrollment will be required at next admin login.' });
}));

r.post('/security/recovery-codes/regenerate', ah(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const code = String(req.body?.code || '').trim();
  const v = await verifyPassword(current, req.user.password_hash);
  if (!v.ok) throw new HttpError(400, 'Current password is incorrect');
  const mfa = getMfa(req.user.id);
  if (!mfa?.enabled) throw new HttpError(400, 'Enable MFA first.');
  const ok = verifyMfaCode(req.user.id, code);
  if (!ok.ok) throw new HttpError(400, 'Invalid authenticator code.');
  const recoveryCodes = generateRecoveryCodes(req.user.id, 8);
  audit(req, { action:'admin.recovery_codes_regenerated', targetType:'user', targetId:req.user.id });
  res.json({ ok:true, recoveryCodes });
}));

export default r;
