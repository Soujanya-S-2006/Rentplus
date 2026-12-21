import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { createSchema, isEmpty, transaction } from './db.js';
import { seedDatabase } from './seedData.js';
import { requireAuth, requireRole } from './auth.js';
import { HttpError } from './utils.js';
import { aiHealth } from './ai.js';
import authRoutes from './routes/auth.js';
import propertyRoutes from './routes/properties.js';
import chatRoutes from './routes/chat.js';
import tourRoutes from './routes/tours.js';
import adminRoutes from './routes/admin.js';

// Create tables and seed demo data on first start.
createSchema();
if (isEmpty()) {
  const r = transaction(seedDatabase);
  console.log(`[db] First start: seeded ${r.users} demo users and ${r.properties} listings`);
}

const app = express();
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res) => {
  res.json({ status: 'ok', service: 'rentplus-api', db: 'sqlite', ai_service: await aiHealth() });
});

app.use('/api/auth', authRoutes);
app.use('/api/properties', propertyRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/tours', tourRoutes);
app.use('/api/admin', adminRoutes);

// Sandbox eKYC: an owner submits for verification; an admin approves it.
app.post('/api/owner/kyc', requireAuth, requireRole('owner'), (req, res) => {
  if (!req.body?.consent) throw new HttpError(400, 'Consent under the DPDP Act 2023 is required');
  if (req.user.kyc_status !== 'verified') db.prepare("UPDATE users SET kyc_status = 'pending' WHERE id = ?").run(req.user.id);
  res.json({ ok: true, kyc_status: req.user.kyc_status === 'verified' ? 'verified' : 'pending', sandbox: true });
});

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server' : err.message });
});

app.listen(config.port, () => {
  console.log(`RentPlus API running on http://localhost:${config.port}`);
  console.log(`SQLite database: ${config.dbPath}`);
});
