import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { migrate, isEmpty, transaction } from './db.js';
import { seedDatabase, ensureDemoListings } from './seedData.js';
import { apiLimiter, authLimiter, otpLimiter, securityHeaders } from './middleware/security.js';
import { HttpError } from './utils.js';
import { aiHealth } from './ai.js';
import authRoutes from './routes/auth.js';
import propertyRoutes from './routes/properties.js';
import chatRoutes from './routes/chat.js';
import tourRoutes from './routes/tours.js';
import adminRoutes from './routes/admin.js';
import adminSecurityRoutes from './routes/adminSecurity.js';
import kycRoutes from './routes/kyc.js';
import notificationRoutes from './routes/notifications.js';
import callRoutes from './routes/calls.js';

migrate();
if (isEmpty() && config.allowDemoSeed) {
  const r = transaction(seedDatabase);
  console.log(`[db] First start: seeded ${r.users} demo users and ${r.properties} listings`);
} else if (config.allowDemoSeed) {
  const added = transaction(ensureDemoListings);
  if (added) console.log(`[db] Added ${added} demo listings with local pictures and Google Maps coordinates`);
}

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(securityHeaders);
app.use(cors({ origin: config.corsOrigin, credentials: true, methods: ['GET','POST','PATCH','PUT','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization'] }));
app.use(express.json({ limit: '1mb' }));
app.use(apiLimiter);

app.get('/api/health', async (_req, res) => {
  res.json({ status: 'ok', service: 'rentplus-api', db: 'sqlite', ai_service: await aiHealth(), sandbox: true, demoMode: config.demoMode });
});

// Rate-limit sensitive endpoints
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/verify', otpLimiter);
app.use('/api/auth/admin/mfa', authLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/properties', propertyRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/tours', tourRoutes);
app.use('/api/admin', adminSecurityRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/owner', kycRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/calls', callRoutes);

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

app.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  const payload = { error: status >= 500 ? 'Something went wrong on the server' : err.message };
  if (err.details) payload.details = err.details;
  res.status(status).json(payload);
});


export { app };

if (process.env.NODE_ENV !== 'test') {
  if (config.isProd && config.smtpCredentialError) {
    console.error(`[startup] ${config.smtpCredentialError}`);
    process.exit(1);
  }
  app.listen(config.port, () => {
    console.log(`RentPlus API running on http://localhost:${config.port}`);
    console.log(`SQLite database: ${config.dbPath}`);
    if (config.smtpCredentialError) {
      console.warn(`[email] SMTP credentials missing: ${config.smtpCredentialError}`);
      console.warn('[email] Run `npm run verify-email` after configuring credentials.');
    }
    console.log(`Email delivery: ${config.smtpConfigured ? `SMTP ${config.smtpHost}:${config.smtpPort} (from ${config.emailFrom})` : 'sandbox/mock (no real emails sent)'}`);
    console.log(`Sandbox mode: ${config.demoMode ? 'ON (demo OTP/reset codes returned by API only when no real email/SMS is delivered; no real Aadhaar/PAN)' : 'OFF'}`);
  });
}
