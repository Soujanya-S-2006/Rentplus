import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-test-'));
const dbPath = path.join(tmp, 'test.db');
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = dbPath;
process.env.JWT_ACCESS_SECRET = 'test-access-secret-12345678901234567890';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-12345678901234567890';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_DEMO_SEED = 'false';

const { migrate, resetDatabase, db } = await import('../src/db.js');
const { hashPassword } = await import('../src/services/password.js');
const { newId } = await import('../src/utils.js');

async function startServer() {
  migrate();
  resetDatabase();
  const { app } = await import('../src/server.js');
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return { server, base };
}

async function req(base, method, route, { token, body, formData } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (formData) payload = formData;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + route, { method, headers, body: payload });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function register(base, role, name) {
  const email = `${name.toLowerCase().replace(/\s+/g,'')}${Math.random().toString(36).slice(2)}@test.local`;
  const r = await req(base,'POST','/api/auth/register',{body:{name,email,password:'Pass12345',role,phone:'+910000000000'}});
  return { ...r.data, email, password:'Pass12345' };
}
async function login(base, email, password) {
  const r = await req(base,'POST','/api/auth/login',{body:{email,password}});
  return r.data;
}

test('security and verification flows', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const tenant = await register(base,'tenant','Tenant One');
  const owner = await register(base,'owner','Owner One');
  const owner2 = await register(base,'owner','Owner Two');
  // create admin directly
  const adminId = newId();
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,password_changed_at,created_at,updated_at)
    VALUES (?,?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(adminId,'Admin','admin@test.local','+9100', await hashPassword('Admin@12345'));
  const admin = await login(base,'admin@test.local','Admin@12345');

  await t.test('1. Tenant cannot access owner-only APIs', async () => {
    const r = await req(base,'GET','/api/owner/me/kyc',{token: tenant.accessToken});
    assert.equal(r.status, 403);
  });

  await t.test('2. Owner cannot access admin APIs', async () => {
    const r = await req(base,'GET','/api/admin/users',{token: owner.accessToken});
    assert.equal(r.status, 403);
  });

  await t.test('3. Unauthenticated user cannot access protected APIs', async () => {
    const r = await req(base,'GET','/api/auth/me');
    assert.equal(r.status, 401);
  });

  await t.test('4. User cannot promote themselves to admin', async () => {
    const r = await req(base,'POST','/api/auth/register',{body:{name:'Bad',email:`bad${Date.now()}@test.local`,password:'Pass12345',role:'admin'}});
    // Secure behavior: reject invalid/admin role. (Also acceptable would be coercion to tenant.)
    assert.ok(r.status === 400 || (r.status === 201 && r.data.user.role !== 'admin'));
    if (r.status === 201) assert.notEqual(r.data.user.role, 'admin');
    await req(base,'PATCH','/api/auth/me',{token: tenant.accessToken, body:{role:'admin'}});
    const me = await req(base,'GET','/api/auth/me',{token: tenant.accessToken});
    assert.equal(me.data.user.role, 'tenant');
  });

  await t.test('5. Unverified owner cannot publish properties', async () => {
    const fd = new FormData();
    fd.append('title','Test home'); fd.append('property_type','apartment'); fd.append('locality','Indiranagar'); fd.append('rent','25000'); fd.append('description','Nice place long enough description for details'); fd.append('address','Somewhere'); fd.append('submit_for_verification','true');
    const r = await req(base,'POST','/api/properties',{token: owner.accessToken, formData: fd});
    assert.equal(r.status, 403);
    assert.match(r.data.error, /KYC/i);
  });

  // verify owner KYC
  const fdKyc = new FormData();
  fdKyc.append('full_legal_name','Owner One'); fdKyc.append('address','Bengaluru'); fdKyc.append('identity_doc_type','Masked ID'); fdKyc.append('address_doc_type','Utility bill'); fdKyc.append('ownership_doc_type','Property tax'); fdKyc.append('consent','true');
  const kycSub = await req(base,'POST','/api/owner/me/kyc',{token: owner.accessToken, formData: fdKyc});
  assert.equal(kycSub.status, 200);
  const adminOwners = await req(base,'GET','/api/admin/owners',{token: admin.accessToken});
  const ownerRow = adminOwners.data.items.find(u=>u.email===owner.email);
  const approveKyc = await req(base,'PATCH',`/api/admin/kyc/${ownerRow.kyc_id}`,{token: admin.accessToken, body:{status:'VERIFIED'}});
  assert.equal(approveKyc.status, 200);

  await t.test('6. Verified owner cannot publish unapproved properties publicly', async () => {
    const fd = new FormData();
    fd.append('title','Pending home'); fd.append('property_type','apartment'); fd.append('locality','HSR Layout'); fd.append('rent','30000'); fd.append('description','Long enough description for a listing that should be pending review.'); fd.append('address','HSR'); fd.append('lat','12.9'); fd.append('lng','77.64'); fd.append('submit_for_verification','true');
    const r = await req(base,'POST','/api/properties',{token: owner.accessToken, formData: fd});
    assert.equal(r.status, 201);
    assert.equal(r.data.property.verification_status, 'PENDING_VERIFICATION');
    const pub = await req(base,'GET',`/api/properties/${r.data.property.id}`);
    assert.equal(pub.status, 404); // not public
    // owner can see own
    const mine = await req(base,'GET',`/api/properties/${r.data.property.id}`,{token: owner.accessToken});
    assert.equal(mine.status, 200);
    globalThis.__pendingProp = r.data.property.id;
  });

  await t.test('7. Tenant cannot see pending/rejected listings', async () => {
    const r = await req(base,'GET',`/api/properties/${globalThis.__pendingProp}`,{token: tenant.accessToken});
    assert.equal(r.status, 404);
    const list = await req(base,'GET','/api/properties');
    assert.ok(!list.data.items.find(p=>p.id===globalThis.__pendingProp));
  });

  await t.test('8. Owner cannot modify another owner\'s property', async () => {
    const r = await req(base,'PATCH',`/api/properties/${globalThis.__pendingProp}`,{token: owner2.accessToken, body:{title:'Hacked'}});
    assert.equal(r.status, 403);
  });

  await t.test('9. Admin can approve/reject owner KYC', async () => {
    // reject owner2
    const fdKyc2 = new FormData(); fdKyc2.append('full_legal_name','Owner Two'); fdKyc2.append('address','BLR'); fdKyc2.append('consent','true');
    await req(base,'POST','/api/owner/me/kyc',{token: owner2.accessToken, formData: fdKyc2});
    const owners = await req(base,'GET','/api/admin/owners',{token: admin.accessToken});
    const o2 = owners.data.items.find(u=>u.email===owner2.email);
    const rej = await req(base,'PATCH',`/api/admin/kyc/${o2.kyc_id}`,{token: admin.accessToken, body:{status:'REJECTED', reason:'Incomplete docs'}});
    assert.equal(rej.status, 200);
  });

  await t.test('10. Admin can approve/reject property listings', async () => {
    const approve = await req(base,'PATCH',`/api/admin/properties/${globalThis.__pendingProp}/verification`,{token: admin.accessToken, body:{status:'APPROVED'}});
    assert.equal(approve.status, 200);
    const pub = await req(base,'GET',`/api/properties/${globalThis.__pendingProp}`);
    assert.equal(pub.status, 200);
    assert.equal(pub.data.verification_status, 'APPROVED');
  });

  await t.test('11. Unauthorized users cannot access KYC documents', async () => {
    // get doc id
    const owners = await req(base,'GET','/api/admin/owners',{token: admin.accessToken});
    const o1 = owners.data.items.find(u=>u.email===owner.email);
    const detail = await req(base,'GET',`/api/admin/kyc/${o1.kyc_id}`,{token: admin.accessToken});
    // may have no docs; ensure endpoint denies tenant anyway with fake id
    const r = await req(base,'GET',`/api/admin/kyc/${o1.kyc_id}/documents/fake`,{token: tenant.accessToken});
    assert.equal(r.status, 403);
  });

  await t.test('12. Suspended accounts cannot continue using protected services', async () => {
    const suspend = await req(base,'PATCH',`/api/admin/users/${tenant.user.id}/status`,{token: admin.accessToken, body:{status:'suspended', reason:'test'}});
    assert.equal(suspend.status, 200);
    const r = await req(base,'GET','/api/auth/me',{token: tenant.accessToken});
    assert.equal(r.status, 403);
  });

  await t.test('13. Passwords are never stored in plain text', async () => {
    const row = db.prepare('SELECT password_hash FROM users WHERE email=?').get(owner.email);
    assert.notEqual(row.password_hash, 'Pass12345');
    assert.match(row.password_hash, /^\$argon2|^\$2[aby]\$/);
  });

  await t.test('14. Admin actions are recorded in audit logs', async () => {
    const logs = await req(base,'GET','/api/admin/audit-logs',{token: admin.accessToken});
    assert.equal(logs.status, 200);
    const actions = logs.data.items.map(i=>i.action);
    assert.ok(actions.includes('kyc.reviewed'));
    assert.ok(actions.includes('property.reviewed'));
    assert.ok(actions.includes('user.status_changed'));
  });
});
