import { Router } from 'express';
import { db } from '../db.js';
import { optionalAuth, requireAuth, requireRole } from '../auth.js';
import { checkDuplicates, predictRent, propertyToRentRequest } from '../ai.js';
import { serializeProperty } from '../serialize.js';
import { HttpError, ah, newId, getUser } from '../utils.js';

const r = Router();

const TYPES = ['house', 'apartment', 'villa', 'studio', 'hostel', 'pg', 'lease'];
const FURNISHING = ['furnished', 'semi_furnished', 'unfurnished'];

function getPropertyOr404(id) {
  const row = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Listing not found');
  return row;
}

function canManage(user, row) {
  return user && (user.role === 'admin' || user.id === row.owner_id);
}

// ---------- Listing search ----------
r.get('/', optionalAuth, (req, res) => {
  const { q, type, min, max, bhk, furnishing, gender, sort } = req.query;
  const where = ["status = 'active'"];
  const params = {};
  if (q) {
    where.push('(title LIKE @q OR locality LIKE @q OR address LIKE @q OR description LIKE @q)');
    params.q = `%${q}%`;
  }
  if (type) {
    const types = String(type).split(',').filter((t) => TYPES.includes(t));
    if (types.length) where.push(`property_type IN (${types.map((t) => `'${t}'`).join(',')})`);
  }
  if (min) { where.push('rent >= @min'); params.min = Number(min); }
  if (max) { where.push('rent <= @max'); params.max = Number(max); }
  if (bhk) {
    if (Number(bhk) >= 4) where.push('bhk >= 4');
    else { where.push('bhk = @bhk'); params.bhk = Number(bhk); }
  }
  if (furnishing && FURNISHING.includes(furnishing)) { where.push('furnishing = @furnishing'); params.furnishing = furnishing; }
  if (gender && ['male', 'female'].includes(gender)) { where.push("(gender_pref = @gender OR gender_pref = 'any')"); params.gender = gender; }

  const rows = db.prepare(`SELECT * FROM properties WHERE ${where.join(' AND ')} ORDER BY created_at DESC`).all(params);
  let items = rows.map(serializeProperty);
  if (sort === 'rent_asc') items.sort((a, b) => a.rent - b.rent);
  else if (sort === 'rent_desc') items.sort((a, b) => b.rent - a.rent);
  else if (sort === 'trust') items.sort((a, b) => b.trust.score - a.trust.score);
  else if (sort === 'rating') items.sort((a, b) => b.rating.average - a.rating.average);
  res.json({ items, total: items.length });
});

// ---------- Fair-rent estimate for any form values (used by the add-listing form) ----------
r.post('/estimate', ah(async (req, res) => {
  res.json(await predictRent(propertyToRentRequest(req.body || {})));
}));

// ---------- Owner: my listings ----------
r.get('/mine', requireAuth, requireRole('owner', 'admin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM properties WHERE owner_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ items: rows.map(serializeProperty) });
});

// ---------- Listing detail ----------
r.get('/:id', optionalAuth, ah(async (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (row.status === 'hidden' && !canManage(req.user, row)) throw new HttpError(404, 'Listing not found');
  const p = serializeProperty(row);
  p.fair_rent = row.property_type === 'lease' && row.lump_sum ? null : await predictRent(propertyToRentRequest(p));
  if (req.user) {
    const owner = getUser(row.owner_id);
    p.owner.phone = owner?.phone || null; // contact only for signed-in users
  }
  res.json(p);
}));

function cleanPropertyInput(body, partial = false) {
  const b = body || {};
  const out = {};
  const str = (k, max = 2000) => { if (b[k] !== undefined) out[k] = b[k] === null ? null : String(b[k]).trim().slice(0, max); };
  const int = (k) => { if (b[k] !== undefined && b[k] !== '' && b[k] !== null) out[k] = Math.max(0, Math.round(Number(b[k]) || 0)); else if (b[k] === '' || b[k] === null) out[k] = null; };
  const num = (k) => { if (b[k] !== undefined && b[k] !== '' && b[k] !== null) out[k] = Number(b[k]); else if (b[k] === '' || b[k] === null) out[k] = null; };

  str('title', 140); str('description', 4000); str('locality', 80); str('address', 300); str('city', 60);
  str('video_url', 500); str('sharing_type', 20); str('gender_pref', 10); str('curfew', 40); str('lease_type', 20);
  int('rent'); int('deposit'); int('bhk'); int('area_sqft');
  for (const k of ['rent', 'deposit', 'bhk', 'area_sqft']) if (out[k] === null) out[k] = 0; // NOT NULL columns
  int('open_beds'); int('lease_duration_months'); int('lock_in_months'); int('lump_sum');
  num('lat'); num('lng');
  if (b.property_type !== undefined) {
    if (!TYPES.includes(b.property_type)) throw new HttpError(400, 'Unknown property type');
    out.property_type = b.property_type;
  }
  if (b.furnishing !== undefined) {
    if (!FURNISHING.includes(b.furnishing)) throw new HttpError(400, 'Unknown furnishing value');
    out.furnishing = b.furnishing;
  }
  if (b.meals_included !== undefined) out.meals_included = b.meals_included ? 1 : 0;
  if (b.amenities !== undefined) out.amenities = JSON.stringify((Array.isArray(b.amenities) ? b.amenities : String(b.amenities).split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 30));
  if (b.photos !== undefined) out.photos = JSON.stringify((Array.isArray(b.photos) ? b.photos : String(b.photos).split(/\s*\n\s*|,\s*/)).map((s) => String(s).trim()).filter((s) => /^https?:\/\//i.test(s)).slice(0, 20));
  if (b.status !== undefined) {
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
  return checkDuplicates({
    property_id: me.id, address: me.address, title: me.title, description: me.description, owner_phone: me.owner_phone || '',
    candidates: candidates.map((c) => ({ property_id: c.id, title: c.title, description: c.description, address: c.address, locality: c.locality, owner_phone: c.owner_phone || '', lat: c.lat || 0, lng: c.lng || 0 })),
  });
}

// ---------- Create / update / confirm availability ----------
r.post('/', requireAuth, requireRole('owner', 'admin'), ah(async (req, res) => {
  const data = cleanPropertyInput(req.body);
  const id = newId();
  const row = {
    id, owner_id: req.user.id, description: '', city: 'Bengaluru', address: '', lat: null, lng: null, deposit: 0, bhk: 1, area_sqft: 0,
    furnishing: 'semi_furnished', amenities: '[]', photos: '[]', video_url: null, sharing_type: null, gender_pref: null, meals_included: 0,
    open_beds: null, curfew: null, lease_type: null, lease_duration_months: null, lock_in_months: null, lump_sum: null, status: 'active',
    ...data,
  };
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO properties (${cols.join(',')}, availability_confirmed_at) VALUES (${cols.map((c) => '@' + c).join(',')}, datetime('now'))`).run(row);
  const duplicate = await runDuplicateCheck(id);
  res.status(201).json({ property: serializeProperty(getPropertyOr404(id)), duplicate_check: duplicate });
}));

r.patch('/:id', requireAuth, ah(async (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'You can only edit your own listings');
  const data = cleanPropertyInput(req.body, true);
  const keys = Object.keys(data);
  if (keys.length) db.prepare(`UPDATE properties SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...data, id: row.id });
  res.json(serializeProperty(getPropertyOr404(row.id)));
}));

r.post('/:id/confirm-availability', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'Only the owner can confirm availability');
  db.prepare("UPDATE properties SET availability_confirmed_at = datetime('now'), status = 'active' WHERE id = ?").run(row.id);
  res.json(serializeProperty(getPropertyOr404(row.id)));
});

r.delete('/:id', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'You can only delete your own listings');
  db.prepare('DELETE FROM properties WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ---------- Reviews ----------
r.get('/:id/reviews', (req, res) => {
  getPropertyOr404(req.params.id);
  const rows = db.prepare(`SELECT r.*, u.name AS user_name FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.property_id = ? ORDER BY r.created_at DESC`).all(req.params.id);
  res.json({ items: rows });
});

r.post('/:id/reviews', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (row.owner_id === req.user.id) throw new HttpError(400, 'You cannot review your own listing');
  const rating = Math.round(Number(req.body?.rating));
  if (!(rating >= 1 && rating <= 5)) throw new HttpError(400, 'Rating must be between 1 and 5 stars');
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  db.prepare(`INSERT INTO reviews (id, property_id, user_id, rating, text) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(property_id, user_id) DO UPDATE SET rating = excluded.rating, text = excluded.text, created_at = datetime('now')`).run(
    newId(), row.id, req.user.id, rating, text,
  );
  res.status(201).json({ ok: true });
});

r.post('/:id/reviews/:reviewId/reply', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (!canManage(req.user, row)) throw new HttpError(403, 'Only the owner can reply to reviews');
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  const info = db.prepare('UPDATE reviews SET owner_reply = ? WHERE id = ? AND property_id = ?').run(text || null, req.params.reviewId, row.id);
  if (!info.changes) throw new HttpError(404, 'Review not found');
  res.json({ ok: true });
});

// ---------- Public comments / Q&A ----------
r.get('/:id/comments', (req, res) => {
  getPropertyOr404(req.params.id);
  const rows = db.prepare(`SELECT c.*, u.name AS user_name, u.role AS user_role, (u.id = p.owner_id) AS is_owner
    FROM comments c JOIN users u ON u.id = c.user_id JOIN properties p ON p.id = c.property_id
    WHERE c.property_id = ? ORDER BY c.created_at ASC`).all(req.params.id);
  const top = rows.filter((c) => !c.parent_id).map((c) => ({ ...c, is_owner: Boolean(c.is_owner), replies: [] }));
  const byId = Object.fromEntries(top.map((c) => [c.id, c]));
  for (const c of rows) if (c.parent_id && byId[c.parent_id]) byId[c.parent_id].replies.push({ ...c, is_owner: Boolean(c.is_owner) });
  res.json({ items: top.reverse() });
});

r.post('/:id/comments', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  if (!text) throw new HttpError(400, 'Comment cannot be empty');
  let parentId = req.body?.parent_id || null;
  if (parentId) {
    const parent = db.prepare('SELECT * FROM comments WHERE id = ? AND property_id = ?').get(parentId, row.id);
    if (!parent) throw new HttpError(404, 'Parent comment not found');
    if (parent.parent_id) parentId = parent.parent_id; // keep threads one level deep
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

// ---------- Tours ----------
r.post('/:id/tours', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  if (row.owner_id === req.user.id) throw new HttpError(400, 'You cannot book a tour of your own listing');
  const mode = req.body?.mode === 'video' ? 'video' : 'in_person';
  const when = new Date(req.body?.scheduled_at);
  if (Number.isNaN(when.getTime())) throw new HttpError(400, 'Please choose a date and time');
  if (when.getTime() < Date.now() - 6e4) throw new HttpError(400, 'Please choose a time in the future');
  const id = newId();
  db.prepare('INSERT INTO tours (id, property_id, tenant_id, mode, scheduled_at, note) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, row.id, req.user.id, mode, when.toISOString(), String(req.body?.note || '').trim().slice(0, 500) || null,
  );
  res.status(201).json({ id, status: 'pending' });
});

// ---------- Reports ----------
r.post('/:id/report', requireAuth, (req, res) => {
  const row = getPropertyOr404(req.params.id);
  const reasons = ['not_available', 'misleading', 'fake_owner', 'broker', 'scam', 'other'];
  const reason = reasons.includes(req.body?.reason) ? req.body.reason : 'other';
  db.prepare('INSERT INTO reports (id, property_id, user_id, reason, details) VALUES (?, ?, ?, ?, ?)').run(
    newId(), row.id, req.user.id, reason, String(req.body?.details || '').trim().slice(0, 1000) || null,
  );
  res.status(201).json({ ok: true });
});

export { runDuplicateCheck };
export default r;
