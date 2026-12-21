import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { issueTokens, requireAuth, revokeRefreshToken, rotateRefreshToken } from '../auth.js';
import { HttpError, ah, newId, publicUser } from '../utils.js';

const r = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

r.post('/register', ah(async (req, res) => {
  const { name, email, phone, password, role } = req.body || {};
  if (!name?.trim() || !email?.trim() || !password) throw new HttpError(400, 'Name, email and password are required');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email');
  if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  const finalRole = role === 'owner' ? 'owner' : 'tenant';
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (exists) throw new HttpError(409, 'An account with this email already exists');
  const id = newId();
  db.prepare('INSERT INTO users (id, name, email, phone, password_hash, role, kyc_status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id, name.trim(), email.trim().toLowerCase(), phone?.trim() || null, await bcrypt.hash(password, 10), finalRole,
    finalRole === 'owner' ? 'pending' : 'none',
  );
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.status(201).json({ user: publicUser(user), ...issueTokens(user) });
}));

r.post('/login', ah(async (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
  if (!user || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
    throw new HttpError(401, 'Incorrect email or password');
  }
  res.json({ user: publicUser(user), ...issueTokens(user) });
}));

r.post('/refresh', (req, res) => {
  const { user, tokens } = rotateRefreshToken(req.body?.refreshToken || '');
  res.json({ user: publicUser(user), ...tokens });
});

r.post('/logout', (req, res) => {
  if (req.body?.refreshToken) revokeRefreshToken(req.body.refreshToken);
  res.json({ ok: true });
});

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

r.patch('/me', requireAuth, (req, res) => {
  const { name, phone } = req.body || {};
  db.prepare('UPDATE users SET name = COALESCE(?, name), phone = COALESCE(?, phone) WHERE id = ?').run(
    name?.trim() || null, phone?.trim() || null, req.user.id,
  );
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

export default r;
