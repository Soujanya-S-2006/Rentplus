import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';

export const newId = () => crypto.randomUUID();
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function parseJsonArray(v) {
  try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}

export function parseDbDate(s) {
  if (!s) return null;
  return new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export function cleanText(v, max = 2000) {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s.slice(0, max);
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}
export function normalizePhone(phone) {
  const s = String(phone || '').trim().replace(/[^\d+]/g, '');
  return s || null;
}
export function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '')); }
export function isPhone(v) {
  const s = normalizePhone(v);
  return !!s && /^\+?\d{8,15}$/.test(s);
}
export function isStrongPassword(v) {
  const s = String(v || '');
  return s.length >= 8 && s.length <= 128 && /[A-Za-z]/.test(s) && /\d/.test(s);
}

export function availabilityState(confirmedAt) {
  const d = parseDbDate(confirmedAt);
  if (!d) return { state: 'stale', label: 'Availability not confirmed' };
  const ageHours = (Date.now() - d.getTime()) / 36e5;
  const windowHours = config.availabilityWindowDays * 24;
  if (ageHours <= windowHours) return { state: 'fresh', label: 'Recently confirmed available' };
  if (ageHours <= windowHours + config.availabilityGraceHours) return { state: 'grace', label: 'Confirmation due soon' };
  return { state: 'stale', label: 'Availability may be outdated' };
}

export function computeTrust(property, owner, ratingAvg, ratingCount, openReports) {
  const items = [];
  const add = (key, label, points, max) => items.push({ key, label, points, max });
  const kyc = owner?.kyc_status;
  add('owner_verified', kyc === 'verified' ? 'Owner identity verified (KYC reviewed)' : kyc === 'pending' ? 'Owner verification pending' : 'Owner not verified',
    kyc === 'verified' ? 30 : kyc === 'pending' ? 10 : 0, 30);
  const avail = availabilityState(property.availability_confirmed_at);
  add('availability', avail.label, avail.state === 'fresh' ? 20 : avail.state === 'grace' ? 10 : 0, 20);
  const photos = parseJsonArray(property.photos).length;
  add('photos', `${photos} photo${photos === 1 ? '' : 's'} uploaded`, photos >= 3 ? 10 : photos >= 1 ? 5 : 0, 10);
  const detailed = (property.description || '').length >= 80 && property.lat != null && property.lng != null;
  add('details', detailed ? 'Detailed description and map location' : 'Description or map location missing', detailed ? 10 : 4, 10);
  let ratingPts = 8;
  let ratingLabel = 'No reviews yet';
  if (ratingCount > 0) { ratingPts = ratingAvg >= 4 ? 15 : ratingAvg >= 3 ? 9 : 3; ratingLabel = `Rated ${ratingAvg.toFixed(1)} from ${ratingCount} review${ratingCount === 1 ? '' : 's'}`; }
  add('reviews', ratingLabel, ratingPts, 15);
  add('reports', openReports ? `${openReports} open tenant report${openReports === 1 ? '' : 's'}` : 'No open tenant reports', openReports ? 0 : 15, 15);
  const score = items.reduce((s, i) => s + i.points, 0);
  const level = score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
  return { score, level, breakdown: items };
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, status: u.status || 'active', kyc_status: u.kyc_status, email_verified_at: u.email_verified_at || null, phone_verified_at: u.phone_verified_at || null, created_at: u.created_at };
}

export function getUser(id) { return db.prepare('SELECT * FROM users WHERE id = ?').get(id); }

export function safeFilename(name) {
  return String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'file';
}

// Privacy guard: owners and tenants may communicate only through RentPlus.
// Reject messages/comments/notes that try to exchange phone numbers, emails,
// external links or social-media handles so no personal contact details leak.
export function containsOffPlatformContact(value) {
  const s = String(value || '');
  if (!s) return false;
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) return true;
  if (/(https?:\/\/|www\.|wa\.me\/|t\.me\/|telegram\.me\/|instagram\.com\/|facebook\.com\/|snapchat\.com\/)/i.test(s)) return true;
  if (/\b(whatsapp|telegram|instagram|snapchat|call\s+me\s+(at|on)|reach\s+me\s+(at|on)|my\s+(phone|mobile|contact)\s*(number|no\.?)?)\b/i.test(s)) return true;
  const digitRuns = s.match(/\+?\d[\d\s().-]{6,}\d/g) || [];
  for (const run of digitRuns) {
    const digits = run.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) return true;
  }
  return false;
}

export const OFF_PLATFORM_MESSAGE = 'Sharing personal contact details, phone numbers, emails or outside links is not allowed. Please communicate only through RentPlus.';
