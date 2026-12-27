import { db } from '../db.js';
import { newId, nowIso } from '../utils.js';

export function notify(userId, { type, title, body, data = null }) {
  db.prepare(`INSERT INTO notifications (id, user_id, type, title, body, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(newId(), userId, type, title, body, data ? JSON.stringify(data) : null, nowIso());
}

export function listNotifications(userId, limit = 50) {
  return db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(userId, limit)
    .map((n) => ({ ...n, data: n.data_json ? JSON.parse(n.data_json) : null }));
}
