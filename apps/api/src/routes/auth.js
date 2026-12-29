
import { Router } from 'express';
import { db } from '../db.js';
import { issueTokens, requireAuth, revokeRefreshToken, rotateRefreshToken, revokeAllUserTokens } from '../auth.js';
import { HttpError, ah, cleanText, getUser, isEmail, isPhone, isStrongPassword, newId, normalizeEmail, normalizePhone, publicUser, sha256 } from '../utils.js';
import { hashPassword, verifyPassword } from '../services/password.js';
import { createEmailVerification, consumeEmailVerificationToken, verifyEmailOtp, createMobileOtp, verifyMobileOtp, createPasswordResetToken, consumePasswordResetToken } from '../services/verification.js';
import { audit } from '../services/audit.js';
import { config } from '../config.js';
import { logAdminLogin, getMfa, createMfaChallenge, consumeMfaChallenge, peekMfaChallenge, beginMfaEnrollment, verifyMfaCode, generateRecoveryCodes, consumeRecoveryCode, markMfaEnabled, disableMfa } from '../services/adminSecurity.js';
import { decryptTotpSecret, generateTotpSecret, hotp, encryptTotpSecret } from '../services/totp.js';
import { isLoopback } from '../middleware/security.js';

const localSandbox = (req) => config.demoMode && isLoopback(req);
const currentTotp = (userId) => {
  const mfa = getMfa(userId);
  if (!mfa?.secret_encrypted) return null;
  return hotp(decryptTotpSecret(mfa.secret_encrypted), Math.floor(Date.now() / 30000));
};

const r = Router();
function meta(req){ return { ip: req.ip, userAgent: req.headers['user-agent'] }; }
function mask(v) {
  const s = String(v||'');
  if (s.includes('@')) { const [a,b]=s.split('@'); return `${a.slice(0,2)}***@${b}`; }
  return s.length > 4 ? `${'*'.repeat(Math.max(0,s.length-4))}${s.slice(-4)}` : '***';
}
function ensureRecentPassword(req, password) {
  return verifyPassword(String(password||''), req.user.password_hash);
}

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
  if (!phone || !isPhone(phone)) throw new HttpError(400, 'A valid mobile number is required');
  if (!isStrongPassword(password)) throw new HttpError(400, 'Password must be at least 8 characters and include a letter and a number');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) throw new HttpError(409, 'An account with this email already exists');
  const id = newId();
  db.prepare(`INSERT INTO users (id, name, email, phone, password_hash, role, status, kyc_status, password_changed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', 'none', datetime('now'), datetime('now'), datetime('now'))`).run(id, name, email, phone, await hashPassword(password), requestedRole);
  const user = getUser(id);
  // Email OTP (plus verification link) and mobile OTP are sent at registration.
  // No session is issued until the email OTP is confirmed.
  const emailVerification = await createEmailVerification(user.id, email).catch((e) => ({
    delivery: { provider: config.emailProvider, sandbox: !!config.demoMode, delivered: false, failed: true, message: e.message || 'Email OTP could not be sent.' },
  }));
  const phoneVerification = await createMobileOtp(user.id, phone).catch((e) => ({
    delivery: { provider: config.smsProvider, sandbox: !!config.demoMode, delivered: false, failed: true, message: e.message || 'Mobile OTP could not be sent.' },
  }));
  audit(req, { actor: user, action: 'auth.register', targetType: 'user', targetId: user.id, after: { role: user.role, email } });
  res.status(201).json({
    user: publicUser(user),
    needsVerification: true,
    message: 'Account created. Enter the 6-digit OTP sent to your email to verify your account before signing in.',
    verification: { email: emailVerification.delivery, mobile: phoneVerification.delivery, sandbox: !!config.demoMode },
  });
}));

r.post('/login', ah(async (req, res) => {
  const identifier = cleanText(req.body?.identifier || req.body?.email || req.body?.username, 120);
  const email = normalizeEmail(identifier);
  const password = String(req.body?.password || '');
  let user = null;
  if (email && isEmail(email)) user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user && identifier) user = db.prepare('SELECT * FROM users WHERE username = ?').get(identifier);
  const invalid = () => new HttpError(401, 'Incorrect credentials');
  if (!user) {
    throw invalid();
  }
  if (user.status === 'suspended') {
    if (user.role === 'admin') logAdminLogin({ userId:user.id, email: user.email, success:false, stage:'password', reason:'suspended', req });
    throw new HttpError(403, 'Your account has been suspended. Contact support.');
  }
  if (user.locked_until && new Date(String(user.locked_until).replace(' ', 'T') + 'Z').getTime() > Date.now()) {
    if (user.role === 'admin') logAdminLogin({ userId:user.id, email: user.email, success:false, stage:'password', reason:'locked', req });
    throw new HttpError(423, 'Account temporarily locked due to failed login attempts. Try again later or reset your password.');
  }
  // Auto-clear expired lockout state.
  if (user.locked_until) db.prepare("UPDATE users SET failed_login_count=0, locked_until=NULL, updated_at=datetime('now') WHERE id=?").run(user.id);
  const v = await verifyPassword(password, user.password_hash);
  if (!v.ok) {
    const failed = (user.failed_login_count || 0) + 1;
    const maxAttempts = user.role === 'admin' ? config.adminLoginMaxAttempts : config.loginMaxAttempts;
    const lockMinutes = user.role === 'admin' ? config.adminLoginLockMinutes : config.loginLockMinutes;
    const lock = failed >= maxAttempts;
    db.prepare(`UPDATE users SET failed_login_count = ?, locked_until = ${lock ? "datetime('now', ?)" : 'NULL'}, updated_at = datetime('now') WHERE id = ?`)
      .run(failed, ...(lock ? [`+${lockMinutes} minutes`] : []), user.id);
    audit(req, { actor: { id: user.id, role: user.role }, action: 'auth.login_failed', targetType: 'user', targetId: user.id, after: { failed, locked: lock } });
    if (user.role === 'admin') logAdminLogin({ userId:user.id, email: user.email, success:false, stage:'password', reason: lock ? 'locked_after_failures' : 'bad_password', req });
    throw invalid();
  }
  const newHash = v.needsRehash ? await hashPassword(password) : null;
  db.prepare(`UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_at = datetime('now')${newHash ? ', password_hash = ?' : ''} WHERE id = ?`)
    .run(...(newHash ? [newHash] : []), user.id);
  const fresh = getUser(user.id);

  if (fresh.role === 'admin') {
    // Mandatory MFA for admins: never issue full session here.
    const mfa = getMfa(fresh.id);
    const challengeToken = createMfaChallenge(fresh.id, { minutes: 10 });
    logAdminLogin({ userId:fresh.id, email: fresh.email, success:true, stage:'password', reason: mfa?.enabled ? 'mfa_required' : 'mfa_enrollment_required', req });
    audit(req, { actor: fresh, action: 'auth.admin_password_verified', targetType: 'user', targetId: fresh.id, after: { mfaEnabled: !!mfa?.enabled } });
    return res.json({
      mfaRequired: !!mfa?.enabled,
      mfaEnrollmentRequired: !mfa?.enabled,
      challengeToken,
      admin: true,
      methods: ['totp', 'recovery_code'],
      // Sandbox localhost convenience: show the current code so admins can sign in without an external authenticator app.
      ...(localSandbox(req) && mfa?.enabled ? { sandbox_mfa_code: currentTotp(fresh.id) } : {}),
      message: mfa?.enabled ? 'Password verified. Enter your authenticator code to continue.' : 'Password verified. MFA enrollment is required before admin access.',
    });
  }

  if (!fresh.email_verified_at) {
    audit(req, { actor: fresh, action: 'auth.login_email_unverified', targetType: 'user', targetId: fresh.id });
    throw new HttpError(403, 'Verify your email using the OTP sent to your email before signing in.', { emailVerificationRequired: true, email_masked: mask(fresh.email) });
  }
  db.prepare("UPDATE users SET last_login_at = datetime('now'), updated_at=datetime('now') WHERE id=?").run(fresh.id);
  audit(req, { actor: fresh, action: 'auth.login', targetType: 'user', targetId: fresh.id });
  res.json({ user: publicUser(getUser(fresh.id)), ...issueTokens(fresh, meta(req)) });
}));

r.post('/admin/mfa/verify', ah(async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || '');
  const code = String(req.body?.code || '').trim();
  const method = req.body?.method === 'recovery_code' ? 'recovery_code' : 'totp';
  const challenge = peekMfaChallenge(challengeToken);
  const admin = getUser(challenge.user_id);
  if (!admin || admin.role !== 'admin') throw new HttpError(401, 'Admin account not found');
  if (admin.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
  const mfa = getMfa(admin.id);
  if (!mfa?.enabled) throw new HttpError(400, 'MFA enrollment is required before admin access.');
  // consume challenge first? no - consume only after success to avoid lockout by typo; but we should limit attempts via rate limiter.
  let ok = false;
  if (method === 'recovery_code') {
    ok = consumeRecoveryCode(admin.id, code);
    if (ok) audit(req, { actor: admin, action: 'auth.admin_mfa_recovery_used', targetType:'user', targetId: admin.id });
  } else {
    const r = verifyMfaCode(admin.id, code);
    ok = !!r.ok;
    if (r.replay) throw new HttpError(401, 'That authenticator code was already used. Wait for a new code.');
  }
  if (!ok) {
    logAdminLogin({ userId: admin.id, email: admin.email, success:false, stage:'mfa', reason:'invalid_code', req });
    audit(req, { actor: admin, action: 'auth.admin_mfa_failed', targetType:'user', targetId: admin.id, after:{method} });
    throw new HttpError(401, 'Invalid authenticator code.');
  }
  consumeMfaChallenge(challengeToken);
  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_count=0, locked_until=NULL, updated_at=datetime('now') WHERE id=?").run(admin.id);
  const fresh = getUser(admin.id);
  logAdminLogin({ userId: fresh.id, email: fresh.email, success:true, stage:'mfa', reason:'verified', req });
  audit(req, { actor: fresh, action: 'auth.admin_login', targetType:'user', targetId: fresh.id, after:{mfa:true} });
  res.json({ user: publicUser(fresh), ...issueTokens(fresh, meta(req)) });
}));

// MFA enrollment (after password step, before full session). Requires password-verified challenge token.
r.post('/admin/mfa/enroll/begin', ah(async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || '');
  const challenge = peekMfaChallenge(challengeToken);
  const admin = getUser(challenge.user_id);
  if (!admin || admin.role !== 'admin') throw new HttpError(401, 'Admin account not found');
  if (admin.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
  const mfa = getMfa(admin.id);
  if (mfa?.enabled) throw new HttpError(400, 'MFA is already enabled.');
  const enrollment = await beginMfaEnrollment(admin.id, admin.email);
  audit(req, { actor: admin, action: 'auth.admin_mfa_enroll_begin', targetType:'user', targetId: admin.id });
  res.json({ ok: true, ...enrollment, ...(localSandbox(req) ? { sandbox_totp_code: currentTotp(admin.id) } : {}) });
}));

r.post('/admin/mfa/enroll/confirm', ah(async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || '');
  const code = String(req.body?.code || '').trim();
  const challenge = peekMfaChallenge(challengeToken);
  const admin = getUser(challenge.user_id);
  if (!admin || admin.role !== 'admin') throw new HttpError(401, 'Admin account not found');
  if (admin.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
  const mfa = getMfa(admin.id);
  if (!mfa || !mfa.secret_encrypted) throw new HttpError(400, 'Start MFA enrollment first.');
  if (mfa.enabled) throw new HttpError(400, 'MFA is already enabled.');
  const v = verifyMfaCode(admin.id, code);
  if (!v.ok) throw new HttpError(400, 'Invalid authenticator code. Scan the QR code and try again.');
  markMfaEnabled(admin.id);
  const recoveryCodes = generateRecoveryCodes(admin.id, 8);
  consumeMfaChallenge(challengeToken);
  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_count=0, locked_until=NULL, updated_at=datetime('now') WHERE id=?").run(admin.id);
  const fresh = getUser(admin.id);
  logAdminLogin({ userId:fresh.id, email:fresh.email, success:true, stage:'mfa_enrolled', reason:'enrolled', req });
  audit(req, { actor: fresh, action: 'auth.admin_mfa_enabled', targetType:'user', targetId: fresh.id });
  res.json({ user: publicUser(fresh), ...issueTokens(fresh, meta(req)), recoveryCodes, message: 'MFA enabled. Save your recovery codes securely; they are shown only once.' });
}));

// Localhost-only admin enrollment for non-demo admins.
// Uses the enrollment password ubdtcse135 (config.adminEnrollPassword) as both
// the enrollment key and the new admin's password. Never enabled in production.
r.post('/admin/enroll', ah(async (req, res) => {
  if (!localSandbox(req)) throw new HttpError(403, 'Admin enrollment is available only on localhost in sandbox mode. Use create-admin on a server.');
  const enrollPassword = String(req.body?.enrollPassword || '');
  if (enrollPassword !== config.adminEnrollPassword) throw new HttpError(403, 'Invalid admin enrollment password');
  const name = cleanText(req.body?.name, 80);
  const email = normalizeEmail(req.body?.email);
  const phone = normalizePhone(req.body?.phone);
  const password = String(req.body?.password || config.adminEnrollPassword);
  if (!name || !isEmail(email)) throw new HttpError(400, 'A name and valid email are required');
  if (!isPhone(phone)) throw new HttpError(400, 'A valid mobile number is required');
  if (password !== config.adminEnrollPassword) throw new HttpError(400, `Admin password on localhost must be ${config.adminEnrollPassword}`);
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'An account with this email already exists');
  const id = newId();
  db.prepare(`INSERT INTO users (id, name, email, phone, password_hash, role, status, kyc_status, email_verified_at, password_changed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'admin', 'active', 'verified', datetime('now'), datetime('now'), datetime('now'), datetime('now'))`)
    .run(id, name, email, phone, await hashPassword(password));
  const secret = generateTotpSecret();
  db.prepare(`INSERT INTO admin_mfa (user_id, secret_encrypted, enabled, enrolled_at, created_at, updated_at) VALUES (?, ?, 1, datetime('now'), datetime('now'), datetime('now'))`)
    .run(id, encryptTotpSecret(secret));
  const recoveryCodes = generateRecoveryCodes(id, 8);
  const admin = getUser(id);
  logAdminLogin({ userId: id, email, success: true, stage: 'mfa_enrolled', reason: 'local_admin_enroll', req });
  audit(req, { actor: admin, action: 'auth.admin_enrolled_local', targetType: 'user', targetId: id });
  res.status(201).json({
    user: publicUser(admin),
    ...issueTokens(admin, meta(req)),
    recoveryCodes,
    sandbox_mfa_code: hotp(secret, Math.floor(Date.now() / 30000)),
    message: `Admin enrolled. Sign in with ${email} / ${config.adminEnrollPassword} and the sandbox authenticator code shown here.`,
  });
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
  db.prepare("UPDATE users SET token_version = token_version + 1, updated_at=datetime('now') WHERE id=?").run(req.user.id);
  audit(req, { action: 'auth.logout_all', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true });
});

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

r.patch('/me', requireAuth, ah(async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const phone = normalizePhone(req.body?.phone);
  if (req.body?.role || req.body?.status || req.body?.kyc_status) throw new HttpError(403, 'Not allowed');
  if (req.body?.phone !== undefined && !isPhone(phone)) throw new HttpError(400, 'A valid mobile number is required');
  if (phone && phone !== req.user.phone) {
    // changing phone resets verification
    db.prepare("UPDATE users SET name = COALESCE(?, name), phone = ?, phone_verified_at = NULL, updated_at = datetime('now') WHERE id = ?").run(name || null, phone, req.user.id);
  } else {
    db.prepare("UPDATE users SET name = COALESCE(?, name), updated_at = datetime('now') WHERE id = ?").run(name || null, req.user.id);
  }
  res.json({ user: publicUser(getUser(req.user.id)) });
}));

// Email/mobile verification
r.post('/verify/request', requireAuth, ah(async (req, res) => {
  const channel = req.body?.channel === 'mobile' ? 'mobile' : 'email';
  const destination = channel === 'email' ? normalizeEmail(req.body?.destination || req.user.email) : normalizePhone(req.body?.destination || req.user.phone);
  if (!destination) throw new HttpError(400, channel === 'email' ? 'Email is required' : 'Mobile number is required');
  if (channel === 'email' && destination !== normalizeEmail(req.user.email)) throw new HttpError(400, 'Email must match your account email');
  if (channel === 'mobile' && req.user.phone && destination !== normalizePhone(req.user.phone)) throw new HttpError(400, 'Mobile number must match your account phone');
  const out = channel === 'email' ? await createEmailVerification(req.user.id, destination) : await createMobileOtp(req.user.id, destination);
  audit(req, { action: 'auth.verification_requested', targetType: 'user', targetId: req.user.id, after: { channel } });
  res.json({ ok: true, channel, destination_masked: out.destination_masked || mask(destination), expires_at: out.expiresAt, delivery: out.delivery });
}));

r.post('/verify/confirm', requireAuth, ah(async (req, res) => {
  const channel = req.body?.channel === 'mobile' ? 'mobile' : 'email';
  const destination = channel === 'email' ? normalizeEmail(req.body?.destination || req.user.email) : normalizePhone(req.body?.destination || req.user.phone);
  const code = String(req.body?.code || req.body?.token || '').trim();
  if (!destination || !code) throw new HttpError(400, 'Destination and code/token are required');
  if (channel === 'email') {
    if (/^\d{6}$/.test(code)) verifyEmailOtp(req.user.id, destination, code);
    else {
      const row = db.prepare('SELECT * FROM email_verification_tokens WHERE token_hash = ?').get(sha256(code));
      if (!row || row.user_id !== req.user.id) throw new HttpError(400, 'Invalid or expired verification token.');
      consumeEmailVerificationToken(code);
    }
  } else {
    verifyMobileOtp(req.user.id, destination, code);
  }
  audit(req, { action: 'auth.verification_confirmed', targetType: 'user', targetId: req.user.id, after: { channel } });
  res.json({ ok: true, user: publicUser(getUser(req.user.id)) });
}));

// Public email OTP confirmation (6-digit code sent to email, or single-use verification link/token).
// Non-admin users are signed in immediately after verifying their email.
r.post('/verify/email/confirm', ah(async (req, res) => {
  const code = String(req.body?.code || req.body?.token || '').trim();
  if (!code) throw new HttpError(400, 'Verification OTP or token is required');
  let userId;
  if (/^\d{6}$/.test(code)) {
    const email = normalizeEmail(req.body?.email);
    if (!isEmail(email)) throw new HttpError(400, 'Account email is required to confirm an OTP');
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || user.role === 'admin') throw new HttpError(400, 'Invalid or expired verification code.');
    verifyEmailOtp(user.id, email, code);
    userId = user.id;
  } else {
    const row = consumeEmailVerificationToken(code);
    userId = row.user_id;
  }
  const user = getUser(userId);
  if (user?.status === 'suspended') throw new HttpError(403, 'Your account has been suspended. Contact support.');
  audit(req, { actor: { id: userId }, action: 'auth.email_verified', targetType:'user', targetId: userId });
  if (user && user.role !== 'admin' && user.email_verified_at) {
    db.prepare("UPDATE users SET last_login_at = datetime('now'), updated_at=datetime('now') WHERE id=?").run(user.id);
    const fresh = getUser(user.id);
    audit(req, { actor: fresh, action: 'auth.login', targetType:'user', targetId: fresh.id, after: { via: 'email_otp' } });
    return res.json({ ok: true, message: 'Email verified successfully. You are now signed in.', user: publicUser(fresh), ...issueTokens(fresh, meta(req)) });
  }
  res.json({ ok: true, message: 'Email verified successfully. You can sign in.' });
}));

// Public resend of email OTP for unverified accounts (generic response to avoid account enumeration).
r.post('/verify/email/resend', ah(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email && isEmail(email) ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
  let delivery = { provider: config.emailProvider, sandbox: !!config.demoMode, delivered: false, message: 'If an unverified account exists, a new OTP has been sent to its email.' };
  if (user && user.role !== 'admin' && user.status !== 'suspended' && !user.email_verified_at) {
    try {
      const out = await createEmailVerification(user.id, user.email);
      delivery = out.delivery;
      audit(req, { actor: { id: user.id }, action: 'auth.email_otp_resent', targetType: 'user', targetId: user.id });
    } catch (e) {
      delivery = { provider: config.emailProvider, sandbox: !!config.demoMode, delivered: false, failed: true, message: e.message || 'Email OTP could not be sent.' };
    }
  }
  res.json({ ok: true, message: 'If an unverified account exists, a new OTP has been sent to its email.', delivery });
}));

r.post('/forgot-password', ah(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email && isEmail(email) ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null;
  let delivery = { provider: config.emailProvider, sandbox: !!config.demoMode, delivered: false, message: 'If the account exists, a reset token was generated.' };
  if (user) {
    const out = createPasswordResetToken(user.id);
    // In production with real email configured, send reset link/token by email.
    if (!config.demoMode && config.emailProvider !== 'mock') {
      try {
        const resetUrl = `${config.publicWebUrl.replace(/\/$/,'')}/reset-password?token=${encodeURIComponent(out.token)}`;
        await (await import('../services/email.js')).sendEmail({ to: user.email, subject: 'Reset your RentPlus password', text: `Reset your password: ${resetUrl}\nThis link expires in ${config.passwordResetMinutes} minutes.`, html: `<p>Reset your RentPlus password:</p><p><a href="${resetUrl}">Reset password</a></p>` });
        delivery = { provider: config.emailProvider, sandbox: false, delivered: true, message: 'Password reset email sent if account exists.' };
      } catch (e) {
        if (config.isProd) { /* don't leak */ }
        delivery = { provider: config.emailProvider, sandbox: false, delivered: false, message: 'Password reset could not be delivered. Contact support.' };
      }
    } else {
      delivery = out.delivery;
    }
    audit(req, { actor: { id: user.id, role: user.role }, action: 'auth.password_reset_requested', targetType: 'user', targetId: user.id });
  }
  // In sandbox mode always return a neutral response shape; demo token is included only when demo mode is on and no real delivery was made.
  if (!config.demoMode) delete delivery.demo_reset_token;
  res.json({ ok: true, message: 'If an account exists for that email, password reset instructions were generated.', delivery });
}));

r.post('/reset-password', ah(async (req, res) => {
  const token = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  if (!token) throw new HttpError(400, 'Reset token is required');
  if (!isStrongPassword(password)) throw new HttpError(400, 'Password must be at least 8 characters and include a letter and a number');
  const userId = consumePasswordResetToken(token);
  db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), failed_login_count = 0, locked_until = NULL, token_version = token_version + 1, updated_at = datetime('now') WHERE id = ?")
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
  db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), token_version = token_version + 1, updated_at = datetime('now') WHERE id = ?").run(await hashPassword(next), req.user.id);
  revokeAllUserTokens(req.user.id);
  audit(req, { action: 'auth.password_changed', targetType: 'user', targetId: req.user.id });
  res.json({ ok: true, message: 'Password changed. Please sign in again.' });
}));

export default r;
