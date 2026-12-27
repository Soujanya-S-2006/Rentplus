import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { db } from '../db.js';
import { listNotifications } from '../services/notifications.js';

const r = Router();
r.use(requireAuth);
r.get('/', (req, res) => res.json({ items: listNotifications(req.user.id) }));
r.post('/:id/read', (req, res) => { db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ?").run(req.params.id, req.user.id); res.json({ ok: true }); });
r.post('/read-all', (req, res) => { db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(req.user.id); res.json({ ok: true }); });
export default r;
