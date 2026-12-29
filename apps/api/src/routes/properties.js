import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { db } from '../db.js';
import { optionalAuth, requireAuth, requireRole } from '../auth.js';
import { checkDuplicates, predictRent, propertyToRentRequest } from '../ai.js';
import { serializeProperty } from '../serialize.js';
import { HttpError, ah, cleanText, newId, safeFilename, sha256, containsOffPlatformContact, OFF_PLATFORM_MESSAGE } from '../utils.js';

function assertNoOffPlatformContact(text) {
  if (containsOffPlatformContact(text)) throw new HttpError(400, OFF_PLATFORM_MESSAGE);
}
import { config } from '../config.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notifications.js';

const r = Router();
const TYPES = ['house', 'apartment', 'villa', 'studio', 'hostel', 'pg', 'lease'];
const FURNISHING = ['furnished', 'semi_furnished', 'unfurnished'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 6 } });
const ALLOWED = new Map([['application/pdf','pdf'],['image/jpeg','jpg'],['image/png','png'],['image/webp','webp']]);
function detectMime(buf, declared) {
  if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return ALLOWED.has(declared) ? declared : null;
}

function getPropertyOr404(id) {
  const row = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Listing not found');
  return row;
}
function canManage(user, row) { return user && (user.role === 'admin' || user.id === row.owner_id); }
function isPublic(row) { return row.status === 'active' && row.verification_status === 'APPROVED'; }
function ensureOwnerCanSubmit(user) {
  if (user.role === 'admin') return;
  if (user.role !== 'owner') throw new HttpError(403, 'Only owners can submit properties');
  if (user.kyc_status !== 'verified') throw new HttpError(403, 'Owner KYC must be VERIFIED before submitting a property for verification.');
}

// ---------- Listing search (public: APPROVED + active only) ----------
r.get('/', optionalAuth, (req, res) => {
  const { q, type, min, max, bhk, furnishing, gender, sort } = req.query;
  const where = ["status = 'active'", "verification_status = 'APPROVED'"];
  const params = {};
  const query = String(q || '').trim().slice(0, 100);
  if (query) {
    // Search all user-visible listing text; multi-word queries match in any order.
    const fields = "COALESCE(title,'') || ' ' || COALESCE(locality,'') || ' ' || COALESCE(address,'') || ' ' || COALESCE(description,'') || ' ' || COALESCE(city,'') || ' ' || COALESCE(property_type,'') || ' ' || COALESCE(sharing_type,'') || ' ' || COALESCE(amenities,'')";
    const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');
    const tokens = escapeLike(query).split(/\s+/).filter(Boolean).slice(0, 8);
    tokens.forEach((tok, i) => {
      const key = `q${i}`;
      where.push(`(${fields}) LIKE @${key} ESCAPE '\\'`);
      params[key] = `%${tok}%`;
    });
  }
  if (type) { const types = String(type).split(',').filter((t) => TYPES.includes(t)); if (types.length) where.push(`property_type IN (${types.map((t) => `'${t}'`).join(',')})`); }
  const num = (v) => { if (v === undefined || String(v).trim() === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
  const minVal = num(min); const maxVal = num(max); const bhkVal = num(bhk);
  if (minVal !== null) { where.push('rent >= @min'); params.min = minVal; }
  if (maxVal !== null) { where.push('rent <= @max'); params.max = maxVal; }
  if (bhkVal !== null) { if (bhkVal >= 4) where.push('bhk >= 4'); else { where.push('bhk = @bhk'); params.bhk = bhkVal; } }
  if (furnishing && FURNISHING.includes(furnishing)) { where.push('furnishing = @furnishing'); params.furnishing = furnishing; }
  if (gender && ['male', 'female'].includes(gender)) { where.push("(gender_pref = @gender OR gender_pref = 'any')"); params.gender = gender; }
  const rows = db.prepare(`SELECT * FROM properties WHERE ${where.join(' AND ')} ORDER BY created_at DESC`).all(params);
  let items = rows.map(serializeProperty);
  if (sort === 'rent_asc') items.sort((a, b) => a.rent - b.rent);
  else if (sort === 'rent_desc') items.sort((a, b) => b.rent - a.rent);
  else if (sort === 'trust') items.sort((a, b) => b.trust.score - a.trust.score);
  else if (sort === 'rating') items.sort((a, b) => b.rating.average - a.rating.average);
  res.json({ items, total: items.length, query });
});

r.post('/estimate', ah(async (req, res) => { res.json(await predictRent(propertyToRentRequest(req.body || {}))); }));

// ---------- Owner: my listings ----------
r.get('/mine', requireAuth, requireRole('owner', 'admin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM properties WHERE owner_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ items: rows.map(serializeProperty) });
});

// ---------- Listing detail ----------
r.get('/:id', optionalAuth, ah(async (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!isPublic(row) && !canManage(req.user, row) && req.user?.role !== 'admin') throw new HttpError(404, 'Listing not found');
  const p = serializeProperty(row);
  p.fair_rent = row.property_type === 'lease' && row.lump_sum ? null : await predictRent(propertyToRentRequest(p));
  // Privacy: never expose owner contact details (phone/email) or KYC docs to tenants or other owners.
  // All communication must happen inside RentPlus (chat, Q&A, in-portal video call).
  // expose property verification docs only to owner/admin
  if (canManage(req.user, row)) {
    p.verification_documents = db.prepare('SELECT id, doc_type, original_name, mime_type, size_bytes, created_at FROM property_documents WHERE property_id = ? ORDER BY created_at DESC').all(row.id);
    p.verification_history = db.prepare(`SELECT h.*, u.name as actor_name FROM property_verification_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.property_id=? ORDER BY h.created_at DESC`).all(row.id);
  }
  res.json(p);
}));

function cleanPropertyInput(body, partial = false) {
  const b = body || {};
  const out = {};
  const str = (k, max = 2000) => { if (b[k] !== undefined) out[k] = b[k] === null ? null : cleanText(b[k], max); };
  const int = (k) => { if (b[k] !== undefined && b[k] !== '' && b[k] !== null) out[k] = Math.max(0, Math.round(Number(b[k]) || 0)); else if (b[k] === '' || b[k] === null) out[k] = null; };
  const num = (k) => { if (b[k] !== undefined && b[k] !== '' && b[k] !== null) out[k] = Number(b[k]); else if (b[k] === '' || b[k] === null) out[k] = null; };
  str('title', 140); str('description', 4000); str('locality', 80); str('address', 300); str('city', 60);
  str('video_url', 500); str('sharing_type', 20); str('gender_pref', 10); str('curfew', 40); str('lease_type', 20);
  int('rent'); int('deposit'); int('bhk'); int('area_sqft');
  for (const k of ['rent', 'deposit', 'bhk', 'area_sqft']) if (out[k] === null) out[k] = 0;
  int('open_beds'); int('lease_duration_months'); int('lock_in_months'); int('lump_sum');
  num('lat'); num('lng');
  if (b.property_type !== undefined) { if (!TYPES.includes(b.property_type)) throw new HttpError(400, 'Unknown property type'); out.property_type = b.property_type; }
  if (b.furnishing !== undefined) { if (!FURNISHING.includes(b.furnishing)) throw new HttpError(400, 'Unknown furnishing value'); out.furnishing = b.furnishing; }
  if (b.meals_included !== undefined) out.meals_included = b.meals_included ? 1 : 0;
  if (b.amenities !== undefined) out.amenities = JSON.stringify((Array.isArray(b.amenities) ? b.amenities : String(b.amenities).split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 30));
  if (b.photos !== undefined) out.photos = JSON.stringify((Array.isArray(b.photos) ? b.photos : String(b.photos).split(/\s*\n\s*|,\s*/)).map((s) => String(s).trim()).filter((s) => /^https?:\/\//i.test(s) || /^\/demo\/(?:real\/)?[A-Za-z0-9._-]+\.(?:jpg|jpeg|png|webp|svg)$/i.test(s)).slice(0, 20));
  if (b.status !== undefined) {
    // Owners may only set rental lifecycle for APPROVED properties; they cannot self-approve verification.
    if (!['active', 'hidden', 'rented'].includes(b.status)) throw new HttpError(400, 'Unknown status');
    out.status = b.status;
  }
  if (out.lat != null && (out.lat < -90 || out.lat > 90)) throw new HttpError(400, 'Latitude is out of range');
  if (out.lng != null && (out.lng < -180 || out.lng > 180)) throw new HttpError(400, 'Longitude is out of range');
  if (!partial) {
    if (!out.title) throw new HttpError(400, 'Title is required');
    if (!out.property_type) throw new HttpError(400, 'Property type is required');
    if (!out.locality) throw new HttpError(400, 'Locality is required');
    if (out.rent == null) out.rent = 0;
    if (out.rent === 0 && !(out.property_type === 'lease' && out.lump_sum)) throw new HttpError(400, 'Monthly rent is required (or a lump-sum amount for a lease)');
  }
  return out;
}

async function runDuplicateCheck(id) {
  const me = db.prepare('SELECT p.*, u.phone AS owner_phone FROM properties p JOIN users u ON u.id = p.owner_id WHERE p.id = ?').get(id);
  const candidates = db.prepare('SELECT p.*, u.phone AS owner_phone FROM properties p JOIN users u ON u.id = p.owner_id WHERE p.id != ? AND p.locality = ?').all(id, me.locality);
  return checkDuplicates({ property_id: me.id, address: me.address, title: me.title, description: me.description, owner_phone: me.owner_phone || '', candidates: candidates.map((c) => ({ property_id: c.id, title: c.title, description: c.description, address: c.address, locality: c.locality, owner_phone: c.owner_phone || '', lat: c.lat || 0, lng: c.lng || 0 })) });
}

// ---------- Create / update / submit / confirm availability ----------
r.post('/', requireAuth, requireRole('owner', 'admin'), upload.array('documents', 6), ah(async (req, res) => {
  if (req.user.role === 'owner') ensureOwnerCanSubmit(req.user);
  const data = cleanPropertyInput(req.body);
  const submitForVerification = String(req.body?.submit_for_verification ?? 'true') !== 'false';
  const verificationStatus = req.user.role === 'admin' ? (req.body?.verification_status === 'APPROVED' ? 'APPROVED' : 'APPROVED') : (submitForVerification ? 'PENDING_VERIFICATION' : 'DRAFT');
  const id = newId();
  const row = {
    id, owner_id: req.user.id, description: '', city: 'Bengaluru', address: '', lat: null, lng: null, deposit: 0, bhk: 1, area_sqft: 0,
    furnishing: 'semi_furnished', amenities: '[]', photos: '[]', video_url: null, sharing_type: null, gender_pref: null, meals_included: 0,
    open_beds: null, curfew: null, lease_type: null, lease_duration_months: null, lock_in_months: null, lump_sum: null,
    ...data,
    status: 'hidden', // never public before admin approval
    verification_status: verificationStatus,
    verification_submitted_at: submitForVerification ? new Date().toISOString().slice(0,19).replace('T',' ') : null,
  };
  // Only admin-created records may be pre-approved.
  if (req.user.role === 'admin' && row.verification_status === 'APPROVED') {
    row.status = data.status && ['active','hidden','rented'].includes(data.status) ? data.status : 'active';
  } else {
    row.verification_status = verificationStatus === 'DRAFT' ? 'DRAFT' : 'PENDING_VERIFICATION';
    row.status = 'hidden';
  }
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO properties (${cols.join(',')}, availability_confirmed_at, created_at, updated_at) VALUES (${cols.map((c) => '@' + c).join(',')}, datetime('now'), datetime('now'), datetime('now'))`).run(row);
  savePropertyDocs(req, row.id, req.user.id);
  db.prepare(`INSERT INTO property_verification_history (id, property_id, actor_user_id, action, from_status, to_status, created_at) VALUES (?, ?, ?, ?, NULL, ?, datetime('now'))`)
    .run(newId(), row.id, req.user.id, submitForVerification ? 'submitted' : 'created_draft', row.verification_status);
  audit(req, { action: 'property.created', targetType: 'property', targetId: row.id, after: { verification_status: row.verification_status } });
  if (row.verification_status === 'PENDING_VERIFICATION') notify(req.user.id, { type: 'property_submitted', title: 'Property submitted for verification', body: `"${row.title}" was submitted and is pending admin review.`, data: { propertyId: row.id } });
  const duplicate = await runDuplicateCheck(id);
  res.status(201).json({ property: serializeProperty(getPropertyOr404(id)), duplicate_check: duplicate });
}));

r.patch('/:id', requireAuth, upload.array('documents', 6), ah(async (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'You can only edit your own listings');
  const data = cleanPropertyInput(req.body, true);
  // Owners cannot self-approve. Any material edit to an approved/rejected listing by owner moves it back to pending review when resubmitted.
  if (req.user.role !== 'admin') {
    delete data.verification_status; delete data.verification_reason; delete data.verification_reviewed_by; delete data.verification_reviewed_at;
    if (['APPROVED','REJECTED'].includes(row.verification_status) && Object.keys(data).some((k) => !['status'].includes(k))) {
      data.verification_status = 'PENDING_VERIFICATION';
      data.verification_reason = null;
      data.verification_submitted_at = new Date().toISOString().slice(0,19).replace('T',' ');
      data.status = 'hidden';
    }
    // owner may toggle active/rented only when approved
    if (data.status && row.verification_status !== 'APPROVED' && data.verification_status !== 'APPROVED') {
      if (data.status === 'active') data.status = 'hidden'; // cannot go public before approval
    }
  }
  const keys = Object.keys(data);
  if (keys.length) db.prepare(`UPDATE properties SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at=datetime('now') WHERE id = @id`).run({ ...data, id: row.id });
  savePropertyDocs(req, row.id, row.owner_id);
  if (data.verification_status === 'PENDING_VERIFICATION' && row.verification_status !== 'PENDING_VERIFICATION') {
    db.prepare(`INSERT INTO property_verification_history (id, property_id, actor_user_id, action, from_status, to_status, created_at) VALUES (?, ?, ?, 'resubmitted', ?, 'PENDING_VERIFICATION', datetime('now'))`).run(newId(), row.id, req.user.id, row.verification_status);
    notify(row.owner_id, { type: 'property_submitted', title: 'Property resubmitted for verification', body: `"${row.title}" was resubmitted and is pending admin review.`, data: { propertyId: row.id } });
  }
  audit(req, { action: 'property.updated', targetType: 'property', targetId: row.id, before: { verification_status: row.verification_status }, after: { verification_status: data.verification_status || row.verification_status } });
  res.json(serializeProperty(getPropertyOr404(row.id)));
}));

function savePropertyDocs(req, propertyId, ownerId) {
  const files = req.files || [];
  for (const f of files) {
    const mime = detectMime(f.buffer, f.mimetype);
    if (!mime) throw new HttpError(400, `Unsupported file type: ${f.originalname}`);
    const ext = ALLOWED.get(mime) || 'bin';
    const id = newId();
    const key = `property/${ownerId}/${propertyId}/${id}.${ext}`;
    const full = path.join(config.privateUploadDir, key);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, f.buffer);
    const docType = pickDocType(f.fieldname, f.originalname);
    db.prepare(`INSERT INTO property_documents (id, property_id, owner_id, doc_type, original_name, storage_key, mime_type, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .run(id, propertyId, ownerId, docType, safeFilename(f.originalname), key, mime, f.size, sha256(f.buffer));
  }
}
function pickDocType(fieldname, name) {
  const s = `${fieldname} ${name}`.toLowerCase();
  if (s.includes('auth')) return 'rental_authorization';
  if (s.includes('support')) return 'supporting';
  return 'ownership_proof';
}

r.get('/:id/documents/:docId', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row) && req.user.role !== 'admin') throw new HttpError(403, 'Not allowed');
  const doc = db.prepare('SELECT * FROM property_documents WHERE id=? AND property_id=?').get(req.params.docId, row.id);
  if (!doc) throw new HttpError(404, 'Document not found');
  const full = path.join(config.privateUploadDir, doc.storage_key);
  if (!fs.existsSync(full)) throw new HttpError(404, 'File missing');
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
  fs.createReadStream(full).pipe(res);
});

r.post('/:id/confirm-availability', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'Only the owner can confirm availability');
  if (row.verification_status !== 'APPROVED') throw new HttpError(400, 'Property must be admin-approved before it can be made active.');
  db.prepare("UPDATE properties SET availability_confirmed_at = datetime('now'), status = 'active', updated_at=datetime('now') WHERE id = ?").run(row.id);
  audit(req, { action: 'property.confirmed_availability', targetType: 'property', targetId: row.id });
  res.json(serializeProperty(getPropertyOr404(row.id)));
});

r.delete('/:id', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'You can only delete your own listings');
  db.prepare('DELETE FROM properties WHERE id = ?').run(row.id);
  audit(req, { action: 'property.deleted', targetType: 'property', targetId: row.id, before: { title: row.title } });
  res.json({ ok: true });
});

// ---------- Reviews ----------
r.get('/:id/reviews', (req, res) => {
  getPropertyOr404(req.params.id);
  // Show role labels, never the reviewer's personal name/contact details.
  const rows = db.prepare(`SELECT r.*, CASE WHEN r.user_id = p.owner_id THEN 'Property owner' ELSE 'Verified tenant' END AS user_name
    FROM reviews r JOIN properties p ON p.id = r.property_id WHERE r.property_id = ? ORDER BY r.created_at DESC`).all(req.params.id);
  res.json({ items: rows });
});
r.post('/:id/reviews', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!isPublic(row)) throw new HttpError(400, 'Reviews are available only for approved listings');
  if (row.owner_id === req.user.id) throw new HttpError(400, 'You cannot review your own listing');
  const rating = Math.round(Number(req.body?.rating));
  if (!(rating >= 1 && rating <= 5)) throw new HttpError(400, 'Rating must be between 1 and 5 stars');
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  assertNoOffPlatformContact(text);
  db.prepare(`INSERT INTO reviews (id, property_id, user_id, rating, text) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(property_id, user_id) DO UPDATE SET rating = excluded.rating, text = excluded.text, created_at = datetime('now')`).run(newId(), row.id, req.user.id, rating, text);
  res.status(201).json({ ok: true });
});
r.post('/:id/reviews/:reviewId/reply', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'Only the owner can reply to reviews');
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  assertNoOffPlatformContact(text);
  const info = db.prepare('UPDATE reviews SET owner_reply = ? WHERE id = ? AND property_id = ?').run(text || null, req.params.reviewId, row.id);
  if (!info.changes) throw new HttpError(404, 'Review not found');
  res.json({ ok: true });
});

// ---------- Public comments / Q&A ----------
// Tenants ask questions; ONLY the property owner may answer them.
r.get('/:id/comments', (req, res) => {
  getPropertyOr404(req.params.id);
  const rows = db.prepare(`SELECT c.*, CASE WHEN c.user_id = p.owner_id THEN 'Property owner' ELSE 'Tenant' END AS user_name, (c.user_id = p.owner_id) AS is_owner
    FROM comments c JOIN properties p ON p.id = c.property_id
    WHERE c.property_id = ? ORDER BY c.created_at ASC`).all(req.params.id);
  const top = rows.filter((c) => !c.parent_id).map((c) => ({ ...c, is_owner: Boolean(c.is_owner), replies: [] }));
  const byId = Object.fromEntries(top.map((c) => [c.id, c]));
  for (const c of rows) if (c.parent_id && byId[c.parent_id]) byId[c.parent_id].replies.push({ ...c, is_owner: Boolean(c.is_owner) });
  res.json({ items: top.reverse() });
});
r.post('/:id/comments', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!isPublic(row) && !canManage(req.user, row)) throw new HttpError(403, 'Comments are available only on approved listings');
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  if (!text) throw new HttpError(400, 'Comment cannot be empty');
  assertNoOffPlatformContact(text);
  let parentId = req.body?.parent_id || null;
  if (parentId) {
    // Only the listing owner can answer questions. Admins do not answer owner Q&A.
    if (row.owner_id !== req.user.id) throw new HttpError(403, 'Only the property owner can answer questions');
    const parent = db.prepare('SELECT * FROM comments WHERE id = ? AND property_id = ?').get(parentId, row.id);
    if (!parent) throw new HttpError(404, 'Parent comment not found');
    if (parent.parent_id) parentId = parent.parent_id;
  } else if (row.owner_id === req.user.id) {
    throw new HttpError(403, 'Owners cannot ask questions on their own listing');
  }
  db.prepare('INSERT INTO comments (id, property_id, user_id, parent_id, text) VALUES (?, ?, ?, ?, ?)').run(newId(), row.id, req.user.id, parentId, text);
  res.status(201).json({ ok: true });
});
r.delete('/:id/comments/:commentId', requireAuth, (req, res) => {
  const c = db.prepare('SELECT * FROM comments WHERE id = ? AND property_id = ?').get(req.params.commentId, req.params.id);
  if (!c) throw new HttpError(404, 'Comment not found');
  if (c.user_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'You can only delete your own comments');
  db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
  res.json({ ok: true });
});

// ---------- Tours / Reports ----------
r.post('/:id/tours', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!isPublic(row)) throw new HttpError(400, 'This property is not available for tours');
  if (row.owner_id === req.user.id) throw new HttpError(400, 'You cannot book a tour of your own listing');
  const mode = req.body?.mode === 'video' ? 'video' : 'in_person';
  const when = new Date(req.body?.scheduled_at);
  if (Number.isNaN(when.getTime())) throw new HttpError(400, 'Please choose a date and time');
  if (when.getTime() < Date.now() - 6e4) throw new HttpError(400, 'Please choose a time in the future');
  const note = String(req.body?.note || '').trim().slice(0, 500) || null;
  assertNoOffPlatformContact(note);
  const id = newId();
  db.prepare('INSERT INTO tours (id, property_id, tenant_id, mode, scheduled_at, note) VALUES (?, ?, ?, ?, ?, ?)').run(id, row.id, req.user.id, mode, when.toISOString(), note);
  notify(row.owner_id, { type: 'tour_requested', title: 'New tour request', body: `A tenant requested a ${mode.replace('_',' ')} tour for "${row.title}".`, data: { propertyId: row.id, tourId: id } });
  res.status(201).json({ id, status: 'pending' });
});

r.post('/:id/report', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  const reasons = ['not_available', 'misleading', 'fake_owner', 'broker', 'scam', 'other'];
  const reason = reasons.includes(req.body?.reason) ? req.body.reason : 'other';
  db.prepare('INSERT INTO reports (id, property_id, user_id, reason, details) VALUES (?, ?, ?, ?, ?)').run(newId(), row.id, req.user.id, reason, String(req.body?.details || '').trim().slice(0, 1000) || null);
  res.status(201).json({ ok: true });
});

export { runDuplicateCheck };
export default r;
