import { db } from '../db.js';
import { newId, nowIso } from '../utils.js';

export function audit(req, { action, targetType, targetId = null, reason = null, before = null, after = null, actor = null }) {
  const a = actor || req?.user || null;
  db.prepare(`INSERT INTO admin_audit_logs (id, actor_user_id, actor_role, action, target_type, target_id, reason, before_json, after_json, ip, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    newId(),
    a?.id || null,
    a?.role || null,
    action,
    targetType,
    targetId,
    reason,
    before ? JSON.stringify(before) : null,
    after ? JSON.stringify(after) : null,
    req?.ip || null,
    String(req?.headers?.['user-agent'] || '').slice(0, 300) || null,
    nowIso(),
  );
}
