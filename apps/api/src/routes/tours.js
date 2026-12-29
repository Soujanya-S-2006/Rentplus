import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';
import { HttpError } from '../utils.js';

const r = Router();
r.use(requireAuth);

const SELECT = `SELECT t.*, p.title AS property_title, p.locality AS property_locality, p.owner_id
  FROM tours t JOIN properties p ON p.id = t.property_id`;

// Tours I requested (as a tenant) and tours requested on my listings (as an owner).
// Privacy: only role labels are exposed, never tenant/owner names, phones, or emails.
r.get('/', (req, res) => {
  const shape = (t, role) => ({ ...t, tenant_name: role === 'owner' ? 'Tenant' : 'You', owner_name: role === 'owner' ? 'You' : 'Property owner' });
  const requested = db.prepare(`${SELECT} WHERE t.tenant_id = ? ORDER BY t.scheduled_at ASC`).all(req.user.id).map((t) => shape(t, 'tenant'));
  const incoming = db.prepare(`${SELECT} WHERE p.owner_id = ? ORDER BY t.scheduled_at ASC`).all(req.user.id).map((t) => shape(t, 'owner'));
  res.json({ requested, incoming });
});

r.patch('/:id', (req, res) => {
  const t = db.prepare(`${SELECT} WHERE t.id = ?`).get(req.params.id);
  if (!t) throw new HttpError(404, 'Tour not found');
  const status = req.body?.status;
  if (t.owner_id === req.user.id && ['confirmed', 'declined'].includes(status)) {
    db.prepare('UPDATE tours SET status = ? WHERE id = ?').run(status, t.id);
  } else if (t.tenant_id === req.user.id && status === 'declined') {
    db.prepare("UPDATE tours SET status = 'declined' WHERE id = ?").run(t.id); // tenant cancels
  } else {
    throw new HttpError(403, 'You cannot change this tour');
  }
  res.json({ ok: true });
});

export default r;
