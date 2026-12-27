import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { requireAuth, requireRole, revokeAllUserTokens } from '../auth.js';
import { serializeProperty } from '../serialize.js';
import { runDuplicateCheck } from './properties.js';
import { HttpError, ah, publicUser, safeFilename, newId } from '../utils.js';
import { aiHealth } from '../ai.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notifications.js';
import { config } from '../config.js';

const r = Router();
r.use(requireAuth, requireRole('admin'));

r.get('/stats', ah(async (_req, res) => {
  const count = (sql, params={}) => db.prepare(sql).get(params).n;
  res.json({
    users: count('SELECT COUNT(*) AS n FROM users'),
    tenants: count("SELECT COUNT(*) AS n FROM users WHERE role = 'tenant'"),
    owners: count("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'"),
    verified_owners: count("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND kyc_status = 'verified'"),
    pending_kyc: count("SELECT COUNT(*) AS n FROM owner_kyc WHERE status IN ('PENDING','UNDER_REVIEW')"),
    rejected_kyc: count("SELECT COUNT(*) AS n FROM owner_kyc WHERE status = 'REJECTED'"),
    pending_property_verification: count("SELECT COUNT(*) AS n FROM properties WHERE verification_status IN ('PENDING_VERIFICATION','UNDER_REVIEW')"),
    approved_properties: count("SELECT COUNT(*) AS n FROM properties WHERE verification_status = 'APPROVED'"),
    rejected_properties: count("SELECT COUNT(*) AS n FROM properties WHERE verification_status = 'REJECTED'"),
    listings: count('SELECT COUNT(*) AS n FROM properties'),
    active_listings: count("SELECT COUNT(*) AS n FROM properties WHERE status = 'active' AND verification_status = 'APPROVED'"),
    open_reports: count("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    ai_service: await aiHealth(),
  });
}));

r.get('/owners', (_req, res) => {
  const rows = db.prepare(`SELECT u.*, k.id AS kyc_id, k.status AS kyc_detail_status, k.full_legal_name, k.address, k.submitted_at, k.rejection_reason,
    (SELECT COUNT(*) FROM properties p WHERE p.owner_id = u.id) AS listings
    FROM users u LEFT JOIN owner_kyc k ON k.user_id = u.id WHERE u.role = 'owner'
    ORDER BY CASE k.status WHEN 'PENDING' THEN 0 WHEN 'UNDER_REVIEW' THEN 1 WHEN 'RESUBMISSION_REQUIRED' THEN 2 WHEN 'REJECTED' THEN 3 WHEN 'VERIFIED' THEN 4 ELSE 5 END, u.created_at DESC`).all();
  res.json({ items: rows.map((u) => ({ ...publicUser(u), kyc_id: u.kyc_id, kyc_detail_status: u.kyc_detail_status || 'NOT_SUBMITTED', full_legal_name: u.full_legal_name, address: u.address, submitted_at: u.submitted_at, rejection_reason: u.rejection_reason, listings: u.listings })) });
});

r.get('/kyc/:kycId', (req, res) => {
  const k = db.prepare(`SELECT k.*, u.name AS owner_name, u.email AS owner_email, u.phone AS owner_phone, u.kyc_status AS user_kyc_status FROM owner_kyc k JOIN users u ON u.id=k.user_id WHERE k.id=?`).get(req.params.kycId);
  if (!k) throw new HttpError(404, 'KYC record not found');
  const documents = db.prepare('SELECT id, doc_type, original_name, mime_type, size_bytes, created_at FROM kyc_documents WHERE owner_kyc_id = ? ORDER BY created_at DESC').all(k.id);
  const history = db.prepare(`SELECT h.*, u.name AS actor_name FROM kyc_verification_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.owner_kyc_id=? ORDER BY h.created_at DESC`).all(k.id);
  res.json({ ...k, documents, history });
});

r.get('/kyc/:kycId/documents/:docId', (req, res) => {
  const doc = db.prepare(`SELECT d.* FROM kyc_documents d WHERE d.id = ? AND d.owner_kyc_id = ?`).get(req.params.docId, req.params.kycId);
  if (!doc) throw new HttpError(404, 'Document not found');
  const full = path.join(config.privateUploadDir, doc.storage_key);
  if (!fs.existsSync(full)) throw new HttpError(404, 'File missing');
  audit(req, { action: 'kyc.document_viewed', targetType: 'kyc_document', targetId: doc.id, after: { kycId: req.params.kycId } });
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
  fs.createReadStream(full).pipe(res);
});

r.patch('/kyc/:kycId', ah(async (req, res) => {
  const status = req.body?.status;
  const reason = (req.body?.reason || '').trim().slice(0, 1000) || null;
  const allowed = ['UNDER_REVIEW','VERIFIED','REJECTED','RESUBMISSION_REQUIRED'];
  if (!allowed.includes(status)) throw new HttpError(400, 'Invalid KYC status');
  if (['REJECTED','RESUBMISSION_REQUIRED'].includes(status) && !reason) throw new HttpError(400, 'Reason is required');
  const k = db.prepare('SELECT * FROM owner_kyc WHERE id = ?').get(req.params.kycId);
  if (!k) throw new HttpError(404, 'KYC record not found');
  const before = { status: k.status };
  db.prepare(`UPDATE owner_kyc SET status=?, rejection_reason=?, reviewed_by=?, reviewed_at=datetime('now'), updated_at=datetime('now') WHERE id=?`).run(status, reason, req.user.id, k.id);
  const userKyc = status === 'VERIFIED' ? 'verified' : status === 'PENDING' ? 'pending' : status === 'UNDER_REVIEW' ? 'pending' : 'rejected';
  db.prepare("UPDATE users SET kyc_status=?, updated_at=datetime('now') WHERE id=?").run(userKyc, k.user_id);
  db.prepare(`INSERT INTO kyc_verification_history (id, owner_kyc_id, actor_user_id, action, from_status, to_status, reason, created_at) VALUES (?, ?, ?, 'status_changed', ?, ?, ?, datetime('now'))`)
    .run(newId(), k.id, req.user.id, before.status, status, reason);
  audit(req, { action: 'kyc.reviewed', targetType: 'owner_kyc', targetId: k.id, reason, before, after: { status } });
  notify(k.user_id, { type: 'kyc_status', title: 'KYC status updated', body: `Your owner KYC status is now ${status.replaceAll('_',' ')}.${reason ? ' Reason: ' + reason : ''}`, data: { kycId: k.id, status, reason } });
  res.json({ ok: true });
}));

// Legacy endpoint kept for compatibility with existing UI; maps to KYC record.
r.patch('/owners/:id', ah(async (req, res) => {
  const status = req.body?.kyc_status;
  const map = { verified: 'VERIFIED', rejected: 'REJECTED', pending: 'PENDING' };
  if (!map[status]) throw new HttpError(400, 'Invalid verification status');
  const owner = db.prepare("SELECT * FROM users WHERE id=? AND role='owner'").get(req.params.id);
  if (!owner) throw new HttpError(404, 'Owner not found');
  let k = db.prepare('SELECT * FROM owner_kyc WHERE user_id=?').get(owner.id);
  if (!k) { const id = newId(); db.prepare(`INSERT INTO owner_kyc (id,user_id,full_legal_name,status,created_at,updated_at) VALUES (?,?,?, 'NOT_SUBMITTED',datetime('now'),datetime('now'))`).run(id, owner.id, owner.name); k = db.prepare('SELECT * FROM owner_kyc WHERE id=?').get(id); }
  const reason = req.body?.reason || (status === 'rejected' ? 'Rejected by admin (legacy action)' : null);
  if (['REJECTED','RESUBMISSION_REQUIRED'].includes(map[status]) && !reason) throw new HttpError(400, 'Reason is required');
  const before = { status: k.status };
  db.prepare(`UPDATE owner_kyc SET status=?, rejection_reason=?, reviewed_by=?, reviewed_at=datetime('now'), updated_at=datetime('now') WHERE id=?`).run(map[status], reason, req.user.id, k.id);
  db.prepare("UPDATE users SET kyc_status=?, updated_at=datetime('now') WHERE id=?").run(status, owner.id);
  db.prepare(`INSERT INTO kyc_verification_history (id, owner_kyc_id, actor_user_id, action, from_status, to_status, reason, created_at) VALUES (?, ?, ?, 'status_changed', ?, ?, ?, datetime('now'))`).run(newId(), k.id, req.user.id, before.status, map[status], reason);
  audit(req, { action: 'kyc.reviewed', targetType: 'owner_kyc', targetId: k.id, reason, before, after: { status: map[status] } });
  notify(owner.id, { type: 'kyc_status', title: 'KYC status updated', body: `Your owner KYC status is now ${map[status].replaceAll('_',' ')}.${reason ? ' Reason: '+reason : ''}`, data: { kycId: k.id, status: map[status], reason } });
  res.json({ ok: true });
}));

r.get('/users', (req, res) => {
  const rows = db.prepare(`SELECT id,name,email,phone,role,status,kyc_status,email_verified_at,phone_verified_at,created_at,last_login_at FROM users ORDER BY created_at DESC`).all();
  res.json({ items: rows });
});
r.patch('/users/:id/status', ah(async (req, res) => {
  const status = req.body?.status;
  if (!['active','suspended'].includes(status)) throw new HttpError(400, 'Invalid status');
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw new HttpError(404, 'User not found');
  if (u.role === 'admin') throw new HttpError(400, 'Admin accounts cannot be suspended via this endpoint');
  db.prepare("UPDATE users SET status=?, updated_at=datetime('now') WHERE id=?").run(status, u.id);
  if (status === 'suspended') revokeAllUserTokens(u.id);
  audit(req, { action: 'user.status_changed', targetType: 'user', targetId: u.id, before: { status: u.status }, after: { status }, reason: req.body?.reason || null });
  notify(u.id, { type: 'account_status', title: 'Account status changed', body: `Your account is now ${status}.`, data: { status } });
  res.json({ ok: true });
}));
r.post('/users/:id/revoke-sessions', (req, res) => {
  const u = db.prepare('SELECT id,role FROM users WHERE id=?').get(req.params.id);
  if (!u) throw new HttpError(404, 'User not found');
  revokeAllUserTokens(u.id);
  audit(req, { action: 'user.sessions_revoked', targetType: 'user', targetId: u.id });
  res.json({ ok: true });
});

r.get('/properties', (_req, res) => {
  const rows = db.prepare(`SELECT p.*, u.name as owner_name, u.kyc_status as owner_kyc_status FROM properties p JOIN users u ON u.id=p.owner_id ORDER BY CASE p.verification_status WHEN 'PENDING_VERIFICATION' THEN 0 WHEN 'UNDER_REVIEW' THEN 1 ELSE 2 END, p.created_at DESC`).all();
  res.json({ items: rows.map((p) => ({ ...serializeProperty(p), owner_name: p.owner_name, owner_kyc_status: p.owner_kyc_status, verification_status: p.verification_status, verification_reason: p.verification_reason })) });
});

r.get('/properties/:id/verification', (req, res) => {
  const p = db.prepare('SELECT * FROM properties WHERE id=?').get(req.params.id);
  if (!p) throw new HttpError(404, 'Property not found');
  const docs = db.prepare('SELECT id, doc_type, original_name, mime_type, size_bytes, created_at FROM property_documents WHERE property_id=? ORDER BY created_at DESC').all(p.id);
  const history = db.prepare(`SELECT h.*, u.name AS actor_name FROM property_verification_history h LEFT JOIN users u ON u.id=h.actor_user_id WHERE h.property_id=? ORDER BY h.created_at DESC`).all(p.id);
  res.json({ property: serializeProperty(p), verification: { status: p.verification_status, reason: p.verification_reason, submitted_at: p.verification_submitted_at, reviewed_at: p.verification_reviewed_at }, documents: docs, history });
});

r.get('/property-documents/:docId', (req, res) => {
  const doc = db.prepare('SELECT * FROM property_documents WHERE id=?').get(req.params.docId);
  if (!doc) throw new HttpError(404, 'Document not found');
  const full = path.join(config.privateUploadDir, doc.storage_key);
  if (!fs.existsSync(full)) throw new HttpError(404, 'File missing');
  audit(req, { action: 'property.document_viewed', targetType: 'property_document', targetId: doc.id });
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
  fs.createReadStream(full).pipe(res);
});

r.patch('/properties/:id/verification', ah(async (req, res) => {
  const status = req.body?.status;
  const reason = (req.body?.reason || '').trim().slice(0, 1000) || null;
  const allowed = ['UNDER_REVIEW','APPROVED','REJECTED','SUSPENDED'];
  if (!allowed.includes(status)) throw new HttpError(400, 'Invalid property verification status');
  if (['REJECTED','SUSPENDED'].includes(status) && !reason) throw new HttpError(400, 'Reason is required');
  const p = db.prepare('SELECT * FROM properties WHERE id=?').get(req.params.id);
  if (!p) throw new HttpError(404, 'Property not found');
  const before = { verification_status: p.verification_status, status: p.status };
  db.prepare(`UPDATE properties SET verification_status=?, verification_reason=?, verification_reviewed_by=?, verification_reviewed_at=datetime('now'), updated_at=datetime('now') WHERE id=?`)
    .run(status, reason, req.user.id, p.id);
  if (status === 'APPROVED') db.prepare("UPDATE properties SET status = CASE WHEN status='rented' THEN 'rented' ELSE 'active' END WHERE id=?").run(p.id);
  if (status === 'REJECTED' || status === 'SUSPENDED') db.prepare("UPDATE properties SET status='hidden' WHERE id=?").run(p.id);
  db.prepare(`INSERT INTO property_verification_history (id, property_id, actor_user_id, action, from_status, to_status, reason, created_at) VALUES (?, ?, ?, 'status_changed', ?, ?, ?, datetime('now'))`)
    .run(newId(), p.id, req.user.id, before.verification_status, status, reason);
  audit(req, { action: 'property.reviewed', targetType: 'property', targetId: p.id, reason, before, after: { verification_status: status } });
  notify(p.owner_id, { type: 'property_verification', title: 'Property verification updated', body: `Property "${p.title}" is now ${status.replaceAll('_',' ')}.${reason ? ' Reason: '+reason : ''}`, data: { propertyId: p.id, status, reason } });
  res.json({ ok: true });
}));

r.get('/reports', (_req, res) => {
  const rows = db.prepare(`SELECT r.*, p.title AS property_title, u.name AS reporter_name
    FROM reports r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = r.user_id
    ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC`).all();
  res.json({ items: rows });
});
r.patch('/reports/:id', (req, res) => {
  const status = req.body?.status;
  if (!['open', 'resolved', 'dismissed'].includes(status)) throw new HttpError(400, 'Invalid report status');
  const before = db.prepare('SELECT * FROM reports WHERE id=?').get(req.params.id);
  if (!before) throw new HttpError(404, 'Report not found');
  db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, req.params.id);
  audit(req, { action: 'report.status_changed', targetType: 'report', targetId: req.params.id, before: { status: before.status }, after: { status } });
  res.json({ ok: true });
});

r.post('/properties/:id/duplicate-check', ah(async (req, res) => {
  const exists = db.prepare('SELECT id FROM properties WHERE id = ?').get(req.params.id);
  if (!exists) throw new HttpError(404, 'Listing not found');
  const result = await runDuplicateCheck(req.params.id);
  audit(req, { action: 'property.duplicate_check', targetType: 'property', targetId: req.params.id, after: { status: result.status, score: result.score } });
  res.json(result);
}));

r.get('/audit-logs', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const rows = db.prepare(`SELECT a.*, u.name AS actor_name, u.email AS actor_email FROM admin_audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id ORDER BY a.created_at DESC LIMIT ?`).all(limit);
  res.json({ items: rows });
});

export default r;
