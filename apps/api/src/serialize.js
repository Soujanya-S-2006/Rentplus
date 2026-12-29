import { db } from './db.js';
import { availabilityState, computeTrust, getUser, parseJsonArray } from './utils.js';

let _ratingStmt;
let _reportsStmt;
function ratingStmt() { return (_ratingStmt ??= db.prepare('SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE property_id = ?')); }
function reportsStmt() { return (_reportsStmt ??= db.prepare("SELECT COUNT(*) AS n FROM reports WHERE property_id = ? AND status = 'open'")); }

export function serializeProperty(row) {
  if (!row) return null;
  const owner = getUser(row.owner_id);
  const r = ratingStmt().get(row.id);
  const ratingAvg = r.avg ? Number(r.avg) : 0;
  const ratingCount = r.n;
  const openReports = reportsStmt().get(row.id).n;
  const trust = computeTrust(row, owner, ratingAvg, ratingCount, openReports);
  return {
    ...row,
    amenities: parseJsonArray(row.amenities),
    photos: parseJsonArray(row.photos),
    meals_included: Boolean(row.meals_included),
    verification_status: row.verification_status || 'APPROVED',
    verification_reason: row.verification_reason || null,
    // Privacy: never expose owner's personal name or contact details on listings.
    owner: owner ? { id: owner.id, kyc_status: owner.kyc_status, member_since: owner.created_at, status: owner.status } : null,
    rating: { average: Math.round(ratingAvg * 10) / 10, count: ratingCount },
    availability: availabilityState(row.availability_confirmed_at),
    open_reports: openReports,
    trust,
  };
}
