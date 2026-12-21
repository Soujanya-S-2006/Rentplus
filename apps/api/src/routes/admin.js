import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { serializeProperty } from '../serialize.js';
import { runDuplicateCheck } from './properties.js';
import { HttpError, ah, publicUser } from '../utils.js';
import { aiHealth } from '../ai.js';

const r = Router();
r.use(requireAuth, requireRole('admin'));

r.get('/stats', ah(async (_req, res) => {
  const count = (sql) => db.prepare(sql).get().n;
  res.json({
    users: count('SELECT COUNT(*) AS n FROM users'),
    tenants: count("SELECT COUNT(*) AS n FROM users WHERE role = 'tenant'"),
    owners: count("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'"),
    pending_kyc: count("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND kyc_status = 'pending'"),
    listings: count('SELECT COUNT(*) AS n FROM properties'),
    active_listings: count("SELECT COUNT(*) AS n FROM properties WHERE status = 'active'"),
    open_reports: count("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    ai_service: await aiHealth(),
  });
}));

r.get('/owners', (_req, res) => {
  const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM properties p WHERE p.owner_id = u.id) AS listings
    FROM users u WHERE u.role = 'owner' ORDER BY CASE u.kyc_status WHEN 'pending' THEN 0 ELSE 1 END, u.created_at DESC`).all();
  res.json({ items: rows.map((u) => ({ ...publicUser(u), listings: u.listings })) });
});

r.patch('/owners/:id', (req, res) => {
  const status = req.body?.kyc_status;
  if (!['verified', 'rejected', 'pending'].includes(status)) throw new HttpError(400, 'Invalid verification status');
  const info = db.prepare("UPDATE users SET kyc_status = ? WHERE id = ? AND role = 'owner'").run(status, req.params.id);
  if (!info.changes) throw new HttpError(404, 'Owner not found');
  res.json({ ok: true });
});

r.get('/reports', (_req, res) => {
  const rows = db.prepare(`SELECT r.*, p.title AS property_title, u.name AS reporter_name
    FROM reports r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = r.user_id
    ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC`).all();
  res.json({ items: rows });
});

r.patch('/reports/:id', (req, res) => {
  const status = req.body?.status;
  if (!['open', 'resolved', 'dismissed'].includes(status)) throw new HttpError(400, 'Invalid report status');
  const info = db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, req.params.id);
  if (!info.changes) throw new HttpError(404, 'Report not found');
  res.json({ ok: true });
});

r.get('/properties', (_req, res) => {
  const rows = db.prepare('SELECT * FROM properties ORDER BY created_at DESC').all();
  res.json({ items: rows.map(serializeProperty) });
});

r.post('/properties/:id/duplicate-check', ah(async (req, res) => {
  const exists = db.prepare('SELECT id FROM properties WHERE id = ?').get(req.params.id);
  if (!exists) throw new HttpError(404, 'Listing not found');
  res.json(await runDuplicateCheck(req.params.id));
}));

export default r;
