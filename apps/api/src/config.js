import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const API_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

dotenv.config({ path: path.join(API_ROOT, '.env') });
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const env = process.env;

function resolvePath(p, fallback) {
  const value = p || fallback;
  return path.isAbsolute(value) ? value : path.resolve(API_ROOT, value);
}

const nodeEnv = env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

function requiredSecret(name, devFallback) {
  const v = env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set to a strong random value (>=32 chars) in production`);
  return devFallback;
}

export const config = {
  nodeEnv,
  isProd,
  port: Number(env.PORT || 4000),
  corsOrigin: (env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  publicWebUrl: env.PUBLIC_WEB_URL || 'http://localhost:5173',
  dbPath: resolvePath(env.SQLITE_DB_PATH, './data/rentplus.db'),
  uploadDir: resolvePath(env.UPLOAD_DIR, './uploads'),
  privateUploadDir: resolvePath(env.PRIVATE_UPLOAD_DIR, './uploads/private'),
  publicUploadDir: resolvePath(env.PUBLIC_UPLOAD_DIR, './uploads/public'),
  jwtAccessSecret: requiredSecret('JWT_ACCESS_SECRET', 'dev-access-secret-change-me-please-32chars'),
  jwtRefreshSecret: requiredSecret('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me-please-32chars'),
  jwtAccessExpiresIn: env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN || '7d',
  aiServiceUrl: env.AI_SERVICE_URL || 'http://127.0.0.1:8000',
  aiServiceApiKey: env.AI_SERVICE_API_KEY || 'rentplus-internal-dev-key',
  availabilityWindowDays: Number(env.AVAILABILITY_WINDOW_DAYS || 7),
  availabilityGraceHours: Number(env.AVAILABILITY_GRACE_HOURS || 72),
  rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  rateLimitMax: Number(env.RATE_LIMIT_MAX || 300),
  authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX || 20),
  otpRateLimitMax: Number(env.OTP_RATE_LIMIT_MAX || 8),
  loginMaxAttempts: Number(env.LOGIN_MAX_ATTEMPTS || 8),
  loginLockMinutes: Number(env.LOGIN_LOCK_MINUTES || 15),
  passwordResetMinutes: Number(env.PASSWORD_RESET_MINUTES || 30),
  otpExpiryMinutes: Number(env.OTP_EXPIRY_MINUTES || 10),
  otpMaxAttempts: Number(env.OTP_MAX_ATTEMPTS || 5),
  // Sandbox/demo adapters only. Never claim real government verification.
  otpProvider: env.OTP_PROVIDER || 'mock',
  ekycProvider: env.EKYC_PROVIDER || 'mock',
  storageProvider: env.STORAGE_PROVIDER || 'local',
  demoMode: String(env.DEMO_MODE ?? (isProd ? 'false' : 'true')) === 'true',
  allowDemoSeed: String(env.ALLOW_DEMO_SEED ?? (isProd ? 'false' : 'true')) === 'true',
  maxUploadBytes: Number(env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),
};

for (const dir of [config.uploadDir, config.privateUploadDir, config.publicUploadDir, path.dirname(config.dbPath)]) {
  fs.mkdirSync(dir, { recursive: true });
}
