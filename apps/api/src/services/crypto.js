
import crypto from 'node:crypto';
import { config } from '../config.js';

function key() {
  // Derive a stable 32-byte key from configured secret material.
  return crypto.createHash('sha256').update(String(config.mfaEncryptionKey || config.jwtRefreshSecret)).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

export function decryptSecret(payload) {
  const buf = Buffer.from(String(payload || ''), 'base64url');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

export function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString('hex'); }
export function randomDigits(n = 6) { let s=''; while(s.length<n) s += Math.floor(Math.random()*10).toString(); return s.slice(0,n); }
