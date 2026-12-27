import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { HttpError, ah, cleanText, newId, nowIso, safeFilename, sha256 } from '../utils.js';
import { config } from '../config.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notifications.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 5 } });
const ALLOWED = new Map([['application/pdf','pdf'],['image/jpeg','jpg'],['image/png','png'],['image/webp','webp']]);

function detectMime(buf, declared) {
  if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return ALLOWED.has(declared) ? declared : null;
}
function getOrCreateKyc(userId) {
  let row = db.prepare('SELECT * FROM owner_kyc WHERE user_id = ?').get(userId);
  if (!row) {
    const id = newId();
    db.prepare(`INSERT INTO owner_kyc (id, user_id, full_legal_name, status, created_at, updated_at) VALUES (?, ?, ?, 'NOT_SUBMITTED', datetime('now'), datetime('now'))`).run(id, userId, db.prepare('SELECT name FROM users WHERE id = ?').get(userId)?.name || 'Owner');
    row = db.prepare('SELECT * FROM owner_kyc WHERE id = ?').get(id);
  }
  return row;
}
function kycPayload(row) {
  const documents = db.prepare('SELECT id, doc_type, original_name, mime_type, size_bytes, created_at FROM kyc_documents WHERE owner_kyc_id = ? ORDER BY created_at DESC').all(row.id);
  const history = db.prepare(`SELECT h.*, u.name AS actor_name FROM kyc_verification_history h LEFT JOIN users u ON u.id = h.actor_user_id WHERE h.owner_kyc_id = ? ORDER BY h.created_at DESC`).all(row.id);
  return { ...row, documents, history };
}

r.get('/me/kyc', requireAuth, requireRole('owner'), (req, res) => {
  res.json({ kyc: kycPayload(getOrCreateKyc(req.user.id)), demo: true, note: 'Sandbox/manual review mode. Do not upload real Aadhaar or PAN numbers.' });
});

// Backward-compatible sandbox endpoint (legacy UI). Prefer POST /api/owner/me/kyc.
r.post('/kyc', requireAuth, requireRole('owner'), (req, res) => {
  if (!req.body?.consent) throw new HttpError(400, 'Consent under the DPDP Act 2023 is required');
  const row = getOrCreateKyc(req.user.id);
  if (row.status !== 'VERIFIED') {
    db.prepare("UPDATE owner_kyc SET status='PENDING', consent=1, consent_at=datetime('now'), submitted_at=datetime('now'), updated_at=datetime('now') WHERE id=?").run(row.id);
    db.prepare("UPDATE users SET kyc_status='pending', updated_at=datetime('now') WHERE id=?").run(req.user.id);
    db.prepare(`INSERT INTO kyc_verification_history (id, owner_kyc_id, actor_user_id, action, from_status, to_status, metadata_json, created_at) VALUES (?, ?, ?, 'submitted_legacy', ?, 'PENDING', ?, datetime('now'))`).run(newId(), row.id, req.user.id, row.status, JSON.stringify({ legacy: true }));
  }
  res.json({ ok: true, kyc_status: getOrCreateKyc(req.user.id).status === 'VERIFIED' ? 'verified' : 'pending', sandbox: true, message: 'Legacy sandbox submission recorded. Use the full KYC form for document review.' });
});


r.post('/me/kyc', requireAuth, requireRole('owner'), upload.array('documents', 5), ah(async (req, res) => {
  const b = req.body || {};
  const fullLegalName = cleanText(b.full_legal_name || req.user.name, 120);
  const address = cleanText(b.address, 500);
  const contactPhone = cleanText(b.contact_phone || req.user.phone, 40) || null;
  const contactEmail = cleanText(b.contact_email || req.user.email, 120) || null;
  const identityDocType = cleanText(b.identity_doc_type, 60) || null;
  const addressDocType = cleanText(b.address_doc_type, 60) || null;
  const ownershipDocType = cleanText(b.ownership_doc_type, 60) || null;
  const consent = String(b.consent) === 'true' || b.consent === true;
  if (!fullLegalName || !address) throw new HttpError(400, 'Full legal name and address are required');
  if (!consent) throw new HttpError(400, 'Consent is required for KYC review (DPDP Act 2023).');
  const blob = `${fullLegalName} ${address} ${identityDocType} ${addressDocType} ${ownershipDocType}`;
  if (/\b\d{4}\s?\d{4}\s?\d{4}\b/.test(blob) || /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(blob)) throw new HttpError(400, 'Do not enter real Aadhaar/PAN numbers in demo mode. Use masked/sample identifiers only.');

  const row = getOrCreateKyc(req.user.id);
  const from = row.status;
  db.prepare(`UPDATE owner_kyc SET full_legal_name=?, contact_email=?, contact_phone=?, address=?, identity_doc_type=?, address_doc_type=?, ownership_doc_type=?, consent=1, consent_at=datetime('now'), status='PENDING', rejection_reason=NULL, submitted_at=datetime('now'), updated_at=datetime('now') WHERE id=?`)
    .run(fullLegalName, contactEmail, contactPhone, address, identityDocType, addressDocType, ownershipDocType, row.id);

  const files = req.files || [];
  for (const f of files) {
    const mime = detectMime(f.buffer, f.mimetype);
    if (!mime) throw new HttpError(400, `Unsupported file type: ${f.originalname}`);
    const ext = ALLOWED.get(mime) || 'bin';
    const id = newId();
    const key = `kyc/${req.user.id}/${id}.${ext}`;
    const full = path.join(config.privateUploadDir, key);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, f.buffer);
    const docType = pickDocType(f.fieldname, f.originalname);
    db.prepare(`INSERT INTO kyc_documents (id, owner_kyc_id, user_id, doc_type, original_name, storage_key, mime_type, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .run(id, row.id, req.user.id, docType, safeFilename(f.originalname), key, mime, f.size, sha256(f.buffer));
  }
  db.prepare("UPDATE users SET kyc_status='pending', updated_at=datetime('now') WHERE id=?").run(req.user.id);
  db.prepare(`INSERT INTO kyc_verification_history (id, owner_kyc_id, actor_user_id, action, from_status, to_status, metadata_json, created_at) VALUES (?, ?, ?, 'submitted', ?, 'PENDING', ?, datetime('now'))`)
    .run(newId(), row.id, req.user.id, from, JSON.stringify({ docs: files.length }));
  audit(req, { action: 'kyc.submitted', targetType: 'owner_kyc', targetId: row.id, before: { status: from }, after: { status: 'PENDING', docs: files.length } });
  notify(req.user.id, { type: 'kyc_submitted', title: 'KYC submitted', body: 'Your owner verification was submitted for manual review (sandbox mode).', data: { kycId: row.id } });
  res.json({ ok: true, kyc: kycPayload(getOrCreateKyc(req.user.id)) });
}));

function pickDocType(fieldname, name) {
  const s = `${fieldname} ${name}`.toLowerCase();
  if (s.includes('identity') || s.includes('id')) return 'identity';
  if (s.includes('address')) return 'address';
  if (s.includes('auth')) return 'rental_authorization';
  if (s.includes('owner') || s.includes('property') || s.includes('deed') || s.includes('tax')) return 'ownership_proof';
  return 'other';
}

r.get('/me/kyc/documents/:docId', requireAuth, requireRole('owner'), (req, res) => {
  const doc = db.prepare(`SELECT d.* FROM kyc_documents d JOIN owner_kyc k ON k.id = d.owner_kyc_id WHERE d.id = ? AND k.user_id = ?`).get(req.params.docId, req.user.id);
  if (!doc) throw new HttpError(404, 'Document not found');
  const full = path.join(config.privateUploadDir, doc.storage_key);
  if (!fs.existsSync(full)) throw new HttpError(404, 'File missing');
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
  fs.createReadStream(full).pipe(res);
});

export default r;
