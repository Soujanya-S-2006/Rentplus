import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';
import { HttpError, newId, parseJsonArray, containsOffPlatformContact, OFF_PLATFORM_MESSAGE } from '../utils.js';

function assertNoOffPlatformContact(text) {
  if (containsOffPlatformContact(text)) throw new HttpError(400, OFF_PLATFORM_MESSAGE);
}

const r = Router();
r.use(requireAuth);

function getConversationFor(user, id) {
  const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  if (!c || (c.tenant_id !== user.id && c.owner_id !== user.id)) throw new HttpError(404, 'Conversation not found');
  return c;
}

r.get('/conversations', (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, p.title AS property_title, p.photos AS property_photos, p.locality AS property_locality,
      (SELECT text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_text,
      (SELECT created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_at,
      (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id != @me AND m.read_at IS NULL) AS unread
    FROM conversations c
    JOIN properties p ON p.id = c.property_id
    WHERE c.tenant_id = @me OR c.owner_id = @me
    ORDER BY COALESCE(last_at, c.created_at) DESC`).all({ me: req.user.id });
  res.json({
    items: rows.map((c) => ({
      id: c.id,
      property_id: c.property_id,
      property_title: c.property_title,
      property_locality: c.property_locality,
      property_photo: parseJsonArray(c.property_photos)[0] || null,
      other_name: c.tenant_id === req.user.id ? 'Property owner' : 'Tenant',
      my_role: c.tenant_id === req.user.id ? 'tenant' : 'owner',
      last_text: c.last_text,
      last_at: c.last_at || c.created_at,
      unread: c.unread,
    })),
  });
});

r.get('/unread', (req, res) => {
  const n = db.prepare(`SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE (c.tenant_id = @me OR c.owner_id = @me) AND m.sender_id != @me AND m.read_at IS NULL`).get({ me: req.user.id }).n;
  res.json({ unread: n });
});

r.post('/conversations', (req, res) => {
  const p = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.body?.property_id);
  if (!p) throw new HttpError(404, 'Listing not found');
  const isPublic = p.status === 'active' && p.verification_status === 'APPROVED';
  const canManage = req.user.role === 'admin' || req.user.id === p.owner_id;
  if (!isPublic && !canManage) throw new HttpError(404, 'Listing not found');
  if (p.owner_id === req.user.id) throw new HttpError(400, 'This is your own listing');
  let c = db.prepare('SELECT * FROM conversations WHERE property_id = ? AND tenant_id = ?').get(p.id, req.user.id);
  if (!c) {
    const id = newId();
    db.prepare('INSERT INTO conversations (id, property_id, tenant_id, owner_id) VALUES (?, ?, ?, ?)').run(id, p.id, req.user.id, p.owner_id);
    c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  }
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  assertNoOffPlatformContact(text);
  if (text) db.prepare('INSERT INTO messages (id, conversation_id, sender_id, text) VALUES (?, ?, ?, ?)').run(newId(), c.id, req.user.id, text);
  res.status(201).json({ id: c.id });
});

r.get('/conversations/:id/messages', (req, res) => {
  const c = getConversationFor(req.user, req.params.id);
  db.prepare("UPDATE messages SET read_at = datetime('now') WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL").run(c.id, req.user.id);
  const items = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC').all(c.id);
  res.json({ items: items.map((m) => ({ ...m, mine: m.sender_id === req.user.id })) });
});

r.post('/conversations/:id/messages', (req, res) => {
  const c = getConversationFor(req.user, req.params.id);
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  if (!text) throw new HttpError(400, 'Message cannot be empty');
  assertNoOffPlatformContact(text);
  const id = newId();
  db.prepare('INSERT INTO messages (id, conversation_id, sender_id, text) VALUES (?, ?, ?, ?)').run(id, c.id, req.user.id, text);
  res.status(201).json({ id });
});

export default r;
