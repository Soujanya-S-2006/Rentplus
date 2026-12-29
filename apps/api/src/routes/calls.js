import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';
import { HttpError, newId } from '../utils.js';

const r = Router();
r.use(requireAuth);

// Private in-portal WebRTC signaling. Rooms are bound to an existing tenant/owner
// conversation or a confirmed video tour, so no personal contact details or external
// meeting links are ever exchanged.
function participantsFor(room) {
  if (room.conversation_id) {
    const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(room.conversation_id);
    if (!c) return null;
    return [c.tenant_id, c.owner_id];
  }
  if (room.tour_id) {
    const t = db.prepare(`SELECT t.*, p.owner_id FROM tours t JOIN properties p ON p.id = t.property_id WHERE t.id = ?`).get(room.tour_id);
    if (!t) return null;
    return [t.tenant_id, t.owner_id];
  }
  return null;
}

function getRoomFor(user, id) {
  const room = db.prepare('SELECT * FROM call_rooms WHERE id = ?').get(id);
  if (!room) throw new HttpError(404, 'Video call not found');
  const people = participantsFor(room);
  if (!people || !people.includes(user.id)) throw new HttpError(404, 'Video call not found');
  return { room, me: user.id, other: people.find((p) => p !== user.id) };
}

function publicRoom(room) {
  return {
    id: room.id,
    conversation_id: room.conversation_id || null,
    tour_id: room.tour_id || null,
    status: room.status,
    created_by: room.created_by,
    created_at: room.created_at,
    ended_at: room.ended_at || null,
  };
}

r.post('/', (req, res) => {
  const conversationId = req.body?.conversation_id || null;
  const tourId = req.body?.tour_id || null;
  if (Boolean(conversationId) === Boolean(tourId)) throw new HttpError(400, 'Provide either conversation_id or tour_id');

  let people;
  if (conversationId) {
    const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
    if (!c) throw new HttpError(404, 'Conversation not found');
    people = [c.tenant_id, c.owner_id];
  } else {
    const t = db.prepare(`SELECT t.*, p.owner_id FROM tours t JOIN properties p ON p.id = t.property_id WHERE t.id = ?`).get(tourId);
    if (!t) throw new HttpError(404, 'Tour not found');
    if (t.mode !== 'video') throw new HttpError(400, 'Video calls are available for video tours');
    if (t.status !== 'confirmed') throw new HttpError(400, 'The owner must confirm this video tour first');
    people = [t.tenant_id, t.owner_id];
  }
  if (!people.includes(req.user.id)) throw new HttpError(403, 'You cannot start this video call');

  const existing = db.prepare(`SELECT * FROM call_rooms WHERE status = 'active' AND ${conversationId ? 'conversation_id = ?' : 'tour_id = ?'} ORDER BY created_at DESC LIMIT 1`).get(conversationId || tourId);
  if (existing) return res.json(publicRoom(existing));

  const id = newId();
  db.prepare('INSERT INTO call_rooms (id, conversation_id, tour_id, created_by, status) VALUES (?, ?, ?, ?, \'active\')')
    .run(id, conversationId, tourId, req.user.id);
  const room = db.prepare('SELECT * FROM call_rooms WHERE id = ?').get(id);
  res.status(201).json(publicRoom(room));
});

r.get('/:id', (req, res) => {
  const { room } = getRoomFor(req.user, req.params.id);
  res.json(publicRoom(room));
});

r.post('/:id/signal', (req, res) => {
  const { room, other } = getRoomFor(req.user, req.params.id);
  if (room.status !== 'active') throw new HttpError(400, 'This video call has ended');
  const type = String(req.body?.type || '');
  if (!['join', 'offer', 'answer', 'ice', 'leave'].includes(type)) throw new HttpError(400, 'Invalid signal type');
  const payload = req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {};
  const info = db.prepare('INSERT INTO call_signals (room_id, from_user_id, to_user_id, type, payload_json) VALUES (?, ?, ?, ?, ?)')
    .run(room.id, req.user.id, other, type, JSON.stringify(payload).slice(0, 20000));
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

r.get('/:id/signals', (req, res) => {
  const { room, me } = getRoomFor(req.user, req.params.id);
  const since = Math.max(0, Number(req.query.since) || 0);
  const rows = db.prepare(`SELECT id, from_user_id, type, payload_json, created_at FROM call_signals
    WHERE room_id = ? AND id > ? AND from_user_id != ? AND (to_user_id IS NULL OR to_user_id = ?)
    ORDER BY id ASC LIMIT 100`).all(room.id, since, me, me);
  res.json({ items: rows.map((s) => ({ id: s.id, from: s.from_user_id, type: s.type, payload: JSON.parse(s.payload_json || '{}'), created_at: s.created_at })) });
});

r.post('/:id/end', (req, res) => {
  const { room, other } = getRoomFor(req.user, req.params.id);
  if (room.status === 'active') {
    db.prepare("UPDATE call_rooms SET status = 'ended', ended_at = datetime('now') WHERE id = ?").run(room.id);
    db.prepare('INSERT INTO call_signals (room_id, from_user_id, to_user_id, type, payload_json) VALUES (?, ?, ?, ?, ?)')
      .run(room.id, req.user.id, other, 'leave', '{}');
  }
  res.json({ ok: true });
});

export default r;
