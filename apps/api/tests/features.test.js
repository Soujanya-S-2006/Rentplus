import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-features-'));
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = path.join(tmp, 'features.db');
process.env.JWT_ACCESS_SECRET = 'test-access-secret-12345678901234567890';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-12345678901234567890';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-1234567890';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_DEMO_SEED = 'true';

const { app } = await import('../src/server.js');
const { db } = await import('../src/db.js');
const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

async function req(method, route, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + route, { method, headers, body: payload });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
const login = async (email, password) => (await req('POST', '/api/auth/login', { body: { email, password } })).data;

const tenant = await login('ananya@tenant.local', 'Tenant@123');
const owner = await login('rajesh@owner.local', 'Owner@123');
const owner2 = await login('priya@owner.local', 'Owner@123');

test('search panel: query, category, budget and sorting work together', async () => {
  const all = await req('GET', '/api/properties');
  assert.equal(all.status, 200);
  assert.ok(all.data.items.length >= 8);

  const q = await req('GET', '/api/properties?q=Indiranagar');
  assert.equal(q.data.items.length, 1);
  assert.equal(q.data.items[0].locality, 'Indiranagar');

  const filtered = await req('GET', '/api/properties?q=apartment&type=apartment,studio&min=10000&max=45000&sort=rent_asc');
  assert.equal(filtered.status, 200);
  assert.ok(filtered.data.items.length >= 2);
  assert.ok(filtered.data.items.every((p) => p.rent >= 10000 && p.rent <= 45000));
  for (let i = 1; i < filtered.data.items.length; i++) {
    assert.ok(filtered.data.items[i].rent >= filtered.data.items[i - 1].rent);
  }
});

test('Q&A: only the property owner can answer tenant questions', async () => {
  const prop = db.prepare("SELECT id FROM properties WHERE locality = 'Indiranagar'").get();
  const q = await req('POST', `/api/properties/${prop.id}/comments`, { token: tenant.accessToken, body: { text: 'Is the flat pet friendly?' } });
  assert.equal(q.status, 201);

  const comments = await req('GET', `/api/properties/${prop.id}/comments`);
  const question = comments.data.items.find((c) => c.text === 'Is the flat pet friendly?');
  assert.ok(question);
  assert.equal(question.user_name, 'Tenant');
  assert.equal(question.is_owner, false);

  // Owner can answer.
  const ownerReply = await req('POST', `/api/properties/${prop.id}/comments`, { token: owner.accessToken, body: { text: 'Yes, indoor pets are welcome.', parent_id: question.id } });
  assert.equal(ownerReply.status, 201);

  // Another tenant and admin cannot answer.
  const tenantReply = await req('POST', `/api/properties/${prop.id}/comments`, { token: owner2.accessToken, body: { text: 'I think so!', parent_id: question.id } });
  assert.equal(tenantReply.status, 403);
  const adminStep1 = await login('admin@rentplus.local', 'ubdtcse135');
  const adminStep2 = await req('POST', '/api/auth/admin/mfa/verify', { body: { challengeToken: adminStep1.challengeToken, code: adminStep1.sandbox_mfa_code } });
  const admin = adminStep2.data;
  const adminReply = await req('POST', `/api/properties/${prop.id}/comments`, { token: admin.accessToken, body: { text: 'Owner only.', parent_id: question.id } });
  assert.equal(adminReply.status, 403);
  // Owner cannot ask questions on own listing.
  const ownerQuestion = await req('POST', `/api/properties/${prop.id}/comments`, { token: owner.accessToken, body: { text: 'Any questions?' } });
  assert.equal(ownerQuestion.status, 403);

  const after = await req('GET', `/api/properties/${prop.id}/comments`);
  const answered = after.data.items.find((c) => c.id === question.id);
  assert.equal(answered.replies.length, 1);
  assert.equal(answered.replies[0].user_name, 'Property owner');
});

test('privacy: no personal details exposed and no off-platform contact sharing', async () => {
  const prop = db.prepare("SELECT id FROM properties WHERE locality = 'Indiranagar'").get();
  const detail = await req('GET', `/api/properties/${prop.id}`, { token: tenant.accessToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.owner.phone, undefined);
  assert.equal(detail.data.owner.email, undefined);
  assert.equal(detail.data.owner.name, undefined);
  assert.ok(!JSON.stringify(detail.data).includes('+91 90000 22222'));

  const conv = await req('POST', '/api/chat/conversations', { token: tenant.accessToken, body: { property_id: prop.id, text: 'Hi, is it available?' } });
  assert.equal(conv.status, 201);
  const list = await req('GET', '/api/chat/conversations', { token: tenant.accessToken });
  assert.equal(list.data.items[0].other_name, 'Property owner');
  assert.ok(!JSON.stringify(list.data).includes('Rajesh Kumar'));

  for (const bad of ['Call me on 9876543210', 'email me at foo@example.com', 'WhatsApp me at wa.me/919876543210']) {
    const r = await req('POST', `/api/chat/conversations/${conv.data.id}/messages`, { token: tenant.accessToken, body: { text: bad } });
    assert.equal(r.status, 400, `Expected rejection for: ${bad}`);
  }
  const good = await req('POST', `/api/chat/conversations/${conv.data.id}/messages`, { token: tenant.accessToken, body: { text: 'The 42000 rent with 200000 deposit works for me, is it still available?' } });
  assert.equal(good.status, 201);

  const q = await req('POST', `/api/properties/${prop.id}/comments`, { token: tenant.accessToken, body: { text: 'Reach me at 9876543210' } });
  assert.equal(q.status, 400);

  const tours = await req('GET', '/api/tours', { token: owner.accessToken });
  assert.equal(tours.status, 200);
  assert.ok(!JSON.stringify(tours.data).includes('+91 90000 11111'));
  assert.ok(!JSON.stringify(tours.data).includes('Ananya Sharma'));
});

test('video call: in-portal rooms and signaling are authorized for participants only', async () => {
  const prop = db.prepare("SELECT id FROM properties WHERE locality = 'Indiranagar'").get();
  const conv = db.prepare('SELECT id FROM conversations WHERE property_id = ?').get(prop.id);
  const room = await req('POST', '/api/calls', { token: tenant.accessToken, body: { conversation_id: conv.id } });
  assert.equal(room.status, 201);
  assert.ok(room.data.id);

  // Same conversation reuses active room.
  const again = await req('POST', '/api/calls', { token: owner.accessToken, body: { conversation_id: conv.id } });
  assert.equal(again.data.id, room.data.id);

  const outsider = await login('priya@owner.local', 'Owner@123');
  assert.equal((await req('GET', `/api/calls/${room.data.id}`, { token: outsider.accessToken })).status, 404);
  assert.equal((await req('GET', `/api/calls/${room.data.id}/signals`, { token: outsider.accessToken })).status, 404);

  const sig = await req('POST', `/api/calls/${room.data.id}/signal`, { token: tenant.accessToken, body: { type: 'join', payload: {} } });
  assert.equal(sig.status, 201);
  const incoming = await req('GET', `/api/calls/${room.data.id}/signals?since=0`, { token: owner.accessToken });
  assert.equal(incoming.status, 200);
  assert.equal(incoming.data.items.length, 1);
  assert.equal(incoming.data.items[0].type, 'join');
  const own = await req('GET', `/api/calls/${room.data.id}/signals?since=0`, { token: tenant.accessToken });
  assert.equal(own.data.items.length, 0);

  // Video tour room requires a confirmed video tour.
  const tour = db.prepare("SELECT id FROM tours WHERE mode = 'video'").get();
  const early = await req('POST', '/api/calls', { token: tenant.accessToken, body: { tour_id: tour.id } });
  assert.equal(early.status, 400);
  db.prepare("UPDATE tours SET status = 'confirmed' WHERE id = ?").run(tour.id);
  const tourRoom = await req('POST', '/api/calls', { token: tenant.accessToken, body: { tour_id: tour.id } });
  assert.equal(tourRoom.status, 201);
  assert.equal(tourRoom.data.tour_id, tour.id);
});

test('admin enrollment: non-demo admin works with password ubdtcse135', async () => {
  const bad = await req('POST', '/api/auth/admin/enroll', {
    body: { name: 'Second Admin', email: 'admin2@rentplus.local', phone: '+91 90000 00002', enrollPassword: 'wrong' },
  });
  assert.equal(bad.status, 403);

  const enrolled = await req('POST', '/api/auth/admin/enroll', {
    body: { name: 'Second Admin', email: 'admin2@rentplus.local', phone: '+91 90000 00002', enrollPassword: 'ubdtcse135' },
  });
  assert.equal(enrolled.status, 201);
  assert.equal(enrolled.data.user.role, 'admin');
  assert.ok(enrolled.data.accessToken);
  assert.ok(enrolled.data.sandbox_mfa_code);
  assert.ok(enrolled.data.recoveryCodes.length > 0);

  // Can sign in again with password ubdtcse135 + sandbox MFA code.
  const step1 = await login('admin2@rentplus.local', 'ubdtcse135');
  assert.equal(step1.mfaRequired, true);
  assert.ok(step1.sandbox_mfa_code);
  const step2 = await req('POST', '/api/auth/admin/mfa/verify', { body: { challengeToken: step1.challengeToken, code: step1.sandbox_mfa_code } });
  assert.equal(step2.status, 200);
  const stats = await req('GET', '/api/admin/stats', { token: step2.data.accessToken });
  assert.equal(stats.status, 200);
});

test('localhost never returns "Too many requests" even under heavy polling', async () => {
  const port = 4100 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.resolve('src/server.js')], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DEMO_MODE: 'true',
      PORT: String(port),
      SQLITE_DB_PATH: path.join(tmp, 'rates.db'),
      RATE_LIMIT_MAX: '50',
      AUTH_RATE_LIMIT_MAX: '5',
    },
    stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        const h = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (h.ok) { ready = true; break; }
      } catch { /* starting */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(ready, true, 'dev server should start');
    let status = 0;
    for (let i = 0; i < 120; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/api/properties`);
      status = r.status;
      assert.equal(status, 200, 'loopback requests must not be rate limited on localhost');
    }
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ananya@tenant.local', password: 'Tenant@123' }),
      });
      assert.equal(r.status, 200, 'loopback auth requests must not hit authLimiter on localhost');
    }
  } finally {
    child.kill();
  }
});

test.after(() => server.close());
