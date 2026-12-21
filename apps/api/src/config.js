import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const API_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

// Load apps/api/.env first (if present), then the repo-root .env.
// dotenv never overwrites a value that is already set.
dotenv.config({ path: path.join(API_ROOT, '.env') });
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const env = process.env;

function resolveDbPath(p) {
  const value = p || './data/rentplus.db';
  return path.isAbsolute(value) ? value : path.resolve(API_ROOT, value);
}

export const config = {
  nodeEnv: env.NODE_ENV || 'development',
  port: Number(env.PORT || 4000),
  corsOrigin: (env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()),
  publicWebUrl: env.PUBLIC_WEB_URL || 'http://localhost:5173',
  dbPath: resolveDbPath(env.SQLITE_DB_PATH),
  jwtAccessSecret: env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me-please-32chars',
  jwtRefreshSecret: env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me-please-32chars',
  jwtAccessExpiresIn: env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN || '7d',
  aiServiceUrl: env.AI_SERVICE_URL || 'http://127.0.0.1:8000',
  aiServiceApiKey: env.AI_SERVICE_API_KEY || 'rentplus-internal-dev-key',
  availabilityWindowDays: Number(env.AVAILABILITY_WINDOW_DAYS || 7),
  availabilityGraceHours: Number(env.AVAILABILITY_GRACE_HOURS || 72),
};
