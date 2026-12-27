import argon2 from 'argon2';
import bcrypt from 'bcryptjs';

export async function hashPassword(password) {
  return argon2.hash(String(password), { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(password, hash) {
  const stored = String(hash || '');
  if (!stored) return { ok: false, needsRehash: false };
  if (stored.startsWith('$argon2')) {
    try {
      return { ok: await argon2.verify(stored, String(password)), needsRehash: false };
    } catch {
      return { ok: false, needsRehash: false };
    }
  }
  // Legacy bcrypt hashes (existing DB users). Rehash on successful login.
  const ok = await bcrypt.compare(String(password), stored);
  return { ok, needsRehash: ok };
}
