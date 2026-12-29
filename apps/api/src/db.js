import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const raw = new DatabaseSync(config.dbPath);
raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

function prepare(sql) {
  const stmt = raw.prepare(sql);
  const names = new Set([...sql.matchAll(/[@$]([A-Za-z_]\w*)/g)].map((m) => m[1]));
  const fix = (args) => {
    if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) {
      return [Object.fromEntries(Object.entries(args[0]).filter(([k]) => names.has(k)))];
    }
    return args;
  };
  return {
    run: (...a) => stmt.run(...fix(a)),
    get: (...a) => stmt.get(...fix(a)),
    all: (...a) => stmt.all(...fix(a)),
  };
}

export const db = {
  prepare,
  exec: (sql) => raw.exec(sql),
  pragma: (s) => raw.prepare(`PRAGMA ${s}`).all(),
};

export function transaction(fn) {
  raw.exec('BEGIN');
  try {
    const result = fn();
    raw.exec('COMMIT');
    return result;
  } catch (err) {
    raw.exec('ROLLBACK');
    throw err;
  }
}

function hasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}
function ensureColumn(table, column, ddl) {
  if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

export function createSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      username TEXT UNIQUE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('tenant','owner','admin')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
      kyc_status TEXT NOT NULL DEFAULT 'none' CHECK (kyc_status IN ('none','pending','verified','rejected')),
      email_verified_at TEXT,
      phone_verified_at TEXT,
      password_changed_at TEXT,
      failed_login_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      token_version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      replaced_by TEXT,
      user_agent TEXT,
      ip TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      property_type TEXT NOT NULL CHECK (property_type IN ('house','apartment','villa','studio','hostel','pg','lease')),
      city TEXT NOT NULL DEFAULT 'Bengaluru',
      locality TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      lat REAL,
      lng REAL,
      rent INTEGER NOT NULL,
      deposit INTEGER NOT NULL DEFAULT 0,
      bhk INTEGER NOT NULL DEFAULT 1,
      area_sqft INTEGER NOT NULL DEFAULT 0,
      furnishing TEXT NOT NULL DEFAULT 'semi_furnished',
      amenities TEXT NOT NULL DEFAULT '[]',
      photos TEXT NOT NULL DEFAULT '[]',
      video_url TEXT,
      sharing_type TEXT,
      gender_pref TEXT,
      meals_included INTEGER NOT NULL DEFAULT 0,
      open_beds INTEGER,
      curfew TEXT,
      lease_type TEXT,
      lease_duration_months INTEGER,
      lock_in_months INTEGER,
      lump_sum INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','rented')),
      availability_confirmed_at TEXT,
      verification_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (verification_status IN ('DRAFT','PENDING_VERIFICATION','UNDER_REVIEW','APPROVED','REJECTED','SUSPENDED')),
      verification_reason TEXT,
      verification_submitted_at TEXT,
      verification_reviewed_at TEXT,
      verification_reviewed_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      text TEXT NOT NULL DEFAULT '',
      owner_reply TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (property_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (property_id, tenant_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tours (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK (mode IN ('in_person','video')),
      scheduled_at TEXT NOT NULL,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','declined')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS owner_kyc (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      full_legal_name TEXT NOT NULL,
      contact_email TEXT,
      contact_phone TEXT,
      address TEXT,
      identity_doc_type TEXT,
      address_doc_type TEXT,
      ownership_doc_type TEXT,
      consent INTEGER NOT NULL DEFAULT 0,
      consent_at TEXT,
      status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (status IN ('NOT_SUBMITTED','PENDING','UNDER_REVIEW','VERIFIED','REJECTED','RESUBMISSION_REQUIRED')),
      rejection_reason TEXT,
      submitted_at TEXT,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kyc_documents (
      id TEXT PRIMARY KEY,
      owner_kyc_id TEXT NOT NULL REFERENCES owner_kyc(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL CHECK (doc_type IN ('identity','address','ownership_proof','rental_authorization','other')),
      original_name TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kyc_verification_history (
      id TEXT PRIMARY KEY,
      owner_kyc_id TEXT NOT NULL REFERENCES owner_kyc(id) ON DELETE CASCADE,
      actor_user_id TEXT REFERENCES users(id),
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      reason TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS property_documents (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL CHECK (doc_type IN ('ownership_proof','rental_authorization','supporting')),
      original_name TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS property_verification_history (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      actor_user_id TEXT REFERENCES users(id),
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      reason TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contact_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK (channel IN ('email','mobile')),
      destination TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      data_json TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT REFERENCES users(id),
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      reason TEXT,
      before_json TEXT,
      after_json TEXT,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_mfa (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_encrypted TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      enrolled_at TEXT,
      last_used_counter INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_login_history (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      email TEXT,
      success INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL,
      reason TEXT,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sms_otp_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      used_at TEXT,
      resend_available_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_otp_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      used_at TEXT,
      resend_available_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      actor_role TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      details_json TEXT,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenge_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS call_rooms (
      id TEXT PRIMARY KEY,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
      tour_id TEXT REFERENCES tours(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    );

    CREATE TABLE IF NOT EXISTS call_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL REFERENCES call_rooms(id) ON DELETE CASCADE,
      from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_call_signals_room ON call_signals(room_id, id);

    CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);
    CREATE INDEX IF NOT EXISTS idx_properties_owner ON properties(owner_id);
    CREATE INDEX IF NOT EXISTS idx_properties_statuses ON properties(status, verification_status);
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_comments_prop ON comments(property_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_prop ON reviews(property_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id, revoked);
    CREATE INDEX IF NOT EXISTS idx_reset_user ON password_reset_tokens(user_id, used_at);
    CREATE INDEX IF NOT EXISTS idx_contact_user ON contact_verifications(user_id, channel, verified_at);
    CREATE INDEX IF NOT EXISTS idx_kyc_docs_kyc ON kyc_documents(owner_kyc_id);
    CREATE INDEX IF NOT EXISTS idx_prop_docs_prop ON property_documents(property_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_audit_target ON admin_audit_logs(target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_admin_login_user ON admin_login_history(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_email_verif_user ON email_verification_tokens(user_id, used_at);
    CREATE INDEX IF NOT EXISTS idx_email_otp_user ON email_otp_verifications(user_id, used_at);
    CREATE INDEX IF NOT EXISTS idx_sms_otp_user ON sms_otp_verifications(user_id, used_at);
    CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_mfa_challenges_user ON admin_mfa_challenges(user_id, used_at);
  `);
}

export function migrate() {
  createSchema();
  // Additive migrations for existing DBs.
  ensureColumn('users', 'status', "status TEXT NOT NULL DEFAULT 'active'");
  ensureColumn('users', 'email_verified_at', 'email_verified_at TEXT');
  ensureColumn('users', 'phone_verified_at', 'phone_verified_at TEXT');
  ensureColumn('users', 'password_changed_at', 'password_changed_at TEXT');
  ensureColumn('users', 'failed_login_count', 'failed_login_count INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'locked_until', 'locked_until TEXT');
  ensureColumn('users', 'last_login_at', 'last_login_at TEXT');
  ensureColumn('users', 'updated_at', "updated_at TEXT NOT NULL DEFAULT (datetime('now'))");
  ensureColumn('users', 'token_version', 'token_version INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'username', 'username TEXT');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL;`);

  ensureColumn('refresh_tokens', 'revoked_at', 'revoked_at TEXT');
  ensureColumn('refresh_tokens', 'replaced_by', 'replaced_by TEXT');
  ensureColumn('refresh_tokens', 'user_agent', 'user_agent TEXT');
  ensureColumn('refresh_tokens', 'ip', 'ip TEXT');
  ensureColumn('refresh_tokens', 'last_used_at', 'last_used_at TEXT');

  ensureColumn('properties', 'verification_status', "verification_status TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn('properties', 'verification_reason', 'verification_reason TEXT');
  ensureColumn('properties', 'verification_submitted_at', 'verification_submitted_at TEXT');
  ensureColumn('properties', 'verification_reviewed_at', 'verification_reviewed_at TEXT');
  ensureColumn('properties', 'verification_reviewed_by', 'verification_reviewed_by TEXT');
  ensureColumn('properties', 'updated_at', "updated_at TEXT NOT NULL DEFAULT (datetime('now'))");

  // Preserve existing data: existing active listings are treated as approved/public.
  db.prepare("UPDATE properties SET verification_status = 'APPROVED' WHERE verification_status IS NULL OR verification_status = ''").run();
  // Existing seeded users are considered verified for demo continuity.
  db.prepare("UPDATE users SET email_verified_at = COALESCE(email_verified_at, created_at) WHERE email_verified_at IS NULL").run();
  db.prepare("UPDATE users SET status = 'active' WHERE status IS NULL OR status = ''").run();
  upgradeDemoPhotos();
}

// Upgrade older seeded listings that still point at external placeholders or
// earlier vector illustrations to the bundled real demo photographs.
export function upgradeDemoPhotos() {
  const cats = { house: 'house', villa: 'villa', apartment: 'apartment', studio: 'studio', pg: 'pg', hostel: 'hostel', lease: 'lease' };
  const rows = db.prepare("SELECT id, title, description, property_type, photos FROM properties WHERE photos LIKE '%picsum.photos/seed/rentplus-%' OR photos GLOB '*\"/demo/*.svg\"*'").all();
  for (const row of rows) {
    let n = 4;
    try { n = Math.max(1, Math.min(4, JSON.parse(row.photos || '[]').length || 4)); } catch { /* keep default */ }
    const cat = /co-?living/i.test(`${row.title || ''} ${row.description || ''}`) ? 'coliving' : (cats[row.property_type] || 'house');
    const photos = JSON.stringify(Array.from({ length: n }, (_, i) => `/demo/real/${cat}-${i + 1}.jpg`));
    db.prepare('UPDATE properties SET photos = ? WHERE id = ?').run(photos, row.id);
  }
  return rows.length;
}

export function isEmpty() {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
}

export function resetDatabase() {
  db.exec(`
    DROP TABLE IF EXISTS admin_mfa_challenges; DROP TABLE IF EXISTS security_events; DROP TABLE IF EXISTS sms_otp_verifications; DROP TABLE IF EXISTS email_otp_verifications; DROP TABLE IF EXISTS email_verification_tokens;
    DROP TABLE IF EXISTS admin_login_history; DROP TABLE IF EXISTS admin_recovery_codes; DROP TABLE IF EXISTS admin_mfa;
    DROP TABLE IF EXISTS admin_audit_logs; DROP TABLE IF EXISTS notifications; DROP TABLE IF EXISTS contact_verifications;
    DROP TABLE IF EXISTS password_reset_tokens; DROP TABLE IF EXISTS property_verification_history; DROP TABLE IF EXISTS property_documents;
    DROP TABLE IF EXISTS kyc_verification_history; DROP TABLE IF EXISTS kyc_documents; DROP TABLE IF EXISTS owner_kyc;
    DROP TABLE IF EXISTS call_signals; DROP TABLE IF EXISTS call_rooms;
    DROP TABLE IF EXISTS reports; DROP TABLE IF EXISTS tours; DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS conversations;
    DROP TABLE IF EXISTS comments; DROP TABLE IF EXISTS reviews; DROP TABLE IF EXISTS properties; DROP TABLE IF EXISTS refresh_tokens; DROP TABLE IF EXISTS users;
  `);
  createSchema();
}
