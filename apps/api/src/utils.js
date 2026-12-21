import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';

export const newId = () => crypto.randomUUID();
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Wrap async route handlers so thrown errors reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function parseJsonArray(v) {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

/** SQLite datetime('now') strings are UTC without a zone marker. */
export function parseDbDate(s) {
  if (!s) return null;
  return new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export function availabilityState(confirmedAt) {
  const d = parseDbDate(confirmedAt);
  if (!d) return { state: 'stale', label: 'Availability not confirmed' };
  const ageHours = (Date.now() - d.getTime()) / 36e5;
  const windowHours = config.availabilityWindowDays * 24;
  if (ageHours <= windowHours) return { state: 'fresh', label: 'Recently confirmed available' };
  if (ageHours <= windowHours + config.availabilityGraceHours)
    return { state: 'grace', label: 'Confirmation due soon' };
  return { state: 'stale', label: 'Availability may be outdated' };
}

/** Explainable 0–100 trust score. */
export function computeTrust(property, owner, ratingAvg, ratingCount, openReports) {
  const items = [];
  const add = (key, label, points, max) => items.push({ key, label, points, max });

  const kyc = owner?.kyc_status;
  add('owner_verified', kyc === 'verified' ? 'Owner identity verified (eKYC)' : kyc === 'pending' ? 'Owner verification pending' : 'Owner not verified',
    kyc === 'verified' ? 30 : kyc === 'pending' ? 10 : 0, 30);

  const avail = availabilityState(property.availability_confirmed_at);
  add('availability', avail.label, avail.state === 'fresh' ? 20 : avail.state === 'grace' ? 10 : 0, 20);

  const photos = parseJsonArray(property.photos).length;
  add('photos', `${photos} photo${photos === 1 ? '' : 's'} uploaded`, photos >= 3 ? 10 : photos >= 1 ? 5 : 0, 10);

  const detailed = (property.description || '').length >= 80 && property.lat != null && property.lng != null;
  add('details', detailed ? 'Detailed description and map location' : 'Description or map location missing', detailed ? 10 : 4, 10);

  let ratingPts = 8;
  let ratingLabel = 'No reviews yet';
  if (ratingCount > 0) {
    ratingPts = ratingAvg >= 4 ? 15 : ratingAvg >= 3 ? 9 : 3;
    ratingLabel = `Rated ${ratingAvg.toFixed(1)} from ${ratingCount} review${ratingCount === 1 ? '' : 's'}`;
  }
  add('reviews', ratingLabel, ratingPts, 15);

  add('reports', openReports ? `${openReports} open tenant report${openReports === 1 ? '' : 's'}` : 'No open tenant reports',
    openReports ? 0 : 15, 15);

  const score = items.reduce((s, i) => s + i.points, 0);
  const level = score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
  return { score, level, breakdown: items };
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, kyc_status: u.kyc_status, created_at: u.created_at };
}

export function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}
