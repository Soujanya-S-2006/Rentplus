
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
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-1234567890';

const { migrate, resetDatabase, db } = await import('../src/db.js');
const { hashPassword } = await import('../src/services/password.js');
const { newId, sha256 } = await import('../src/utils.js');
const { encryptTotpSecret, generateTotpSecret, hotp } = await import('../src/services/totp.js');
const { generateRecoveryCodes, getMfa } = await import('../src/services/adminSecurity.js');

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
  return { status: res.status, data, headers: res.headers };
}

function totp(secret, offset = 0) { return hotp(secret, Math.floor(Date.now()/1000/30) + offset); }

import { decryptTotpSecret } from '../src/services/totp.js';
function decryptSecretFromDbSync(email) {
  const user = db.prepare('SELECT id FROM users WHERE email=?').get(email);
  const mfa = getMfa(user.id);
  return decryptTotpSecret(mfa.secret_encrypted);
}

test('security and verification flows (25 required cases)', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  // Seed users
  const adminId = newId();
  const ownerId = newId();
  const tenantId = newId();
  const owner2Id = newId();
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,password_changed_at,created_at,updated_at) VALUES (?,?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(adminId,'Admin','admin@test.local','+9100000000', await hashPassword('Admin@12345'));
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,phone_verified_at,created_at,updated_at) VALUES (?,?,?,?,?, 'owner','active','none',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(ownerId,'Owner One','owner1@test.local','+9100000001', await hashPassword('Pass12345'));
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,phone_verified_at,created_at,updated_at) VALUES (?,?,?,?,?, 'tenant','active','none',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(tenantId,'Tenant One','tenant@test.local','+9100000002', await hashPassword('Pass12345'));
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,phone_verified_at,created_at,updated_at) VALUES (?,?,?,?,?, 'owner','active','none',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(owner2Id,'Owner Two','owner2@test.local','+9100000003', await hashPassword('Pass12345'));

  // enable MFA for admin
  const adminSecret = generateTotpSecret();
  db.prepare(`INSERT INTO admin_mfa (user_id,secret_encrypted,enabled,enrolled_at,created_at,updated_at) VALUES (?,?,1,datetime('now'),datetime('now'),datetime('now'))`).run(adminId, encryptTotpSecret(adminSecret));
  const recoveryCodes = generateRecoveryCodes(adminId, 8);

  // non-admin logins
  const owner = (await req(base,'POST','/api/auth/login',{body:{email:'owner1@test.local',password:'Pass12345'}})).data;
  const tenant = (await req(base,'POST','/api/auth/login',{body:{email:'tenant@test.local',password:'Pass12345'}})).data;
  const owner2 = (await req(base,'POST','/api/auth/login',{body:{email:'owner2@test.local',password:'Pass12345'}})).data;

  await t.test('1. valid admin password but no MFA code -> access denied', async () => {
    const r = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'Admin@12345'}});
    assert.equal(r.status, 200);
    assert.equal(r.data.mfaRequired, true);
    assert.equal(!!r.data.accessToken, false);
    assert.ok(r.data.challengeToken);
  });

  await t.test('2. invalid admin password -> access denied', async () => {
    const r = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'wrong'}});
    assert.equal(r.status, 401);
  });

  await t.test('3. valid admin password but invalid MFA code -> access denied', async () => {
    const step1 = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'Admin@12345'}});
    const r = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step1.data.challengeToken, code:'000000'}});
    assert.equal(r.status, 401);
  });

  let admin;
  await t.test('4. valid admin password and valid MFA code -> access granted', async () => {
    const step1 = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'Admin@12345'}});
    const r = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step1.data.challengeToken, code: totp(adminSecret)}});
    assert.equal(r.status, 200);
    assert.ok(r.data.accessToken);
    assert.equal(r.data.user.role, 'admin');
    admin = r.data;
  });

  await t.test('5. repeated failed admin login attempts trigger lockout/delay', async () => {
    const email = 'lock@test.local';
    const id = newId();
    db.prepare(`INSERT INTO users (id,name,email,password_hash,role,status,kyc_status,created_at,updated_at) VALUES (?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'))`).run(id,'Lock Admin',email, await hashPassword('Admin@12345'));
    const sec = generateTotpSecret();
    db.prepare(`INSERT INTO admin_mfa (user_id,secret_encrypted,enabled,enrolled_at,created_at,updated_at) VALUES (?,?,1,datetime('now'),datetime('now'),datetime('now'))`).run(id, encryptTotpSecret(sec));
    for (let i=0;i<5;i++) await req(base,'POST','/api/auth/login',{body:{email,password:'bad'}});
    const r = await req(base,'POST','/api/auth/login',{body:{email,password:'Admin@12345'}});
    assert.equal(r.status, 423);
  });

  await t.test('6. admin TOTP enrollment works', async () => {
    // create admin without mfa then enroll through challenge flow
    const email='enroll@test.local'; const id=newId();
    db.prepare(`INSERT INTO users (id,name,email,password_hash,role,status,kyc_status,created_at,updated_at) VALUES (?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'))`).run(id,'Enroll Admin',email, await hashPassword('Admin@12345'));
    const step1 = await req(base,'POST','/api/auth/login',{body:{email,password:'Admin@12345'}});
    assert.equal(step1.data.mfaEnrollmentRequired, true);
    const begin = await req(base,'POST','/api/auth/admin/mfa/enroll/begin',{body:{challengeToken:step1.data.challengeToken}});
    assert.equal(begin.status, 200);
    assert.ok(begin.data.qrDataUrl);
    const secret = decryptSecretFromDbSync(email);
    const confirm = await req(base,'POST','/api/auth/admin/mfa/enroll/confirm',{body:{challengeToken:step1.data.challengeToken, code: totp(secret)}});
    assert.equal(confirm.status, 200);
    assert.ok(confirm.data.accessToken);
    assert.ok(Array.isArray(confirm.data.recoveryCodes));
    assert.equal(confirm.data.recoveryCodes.length >= 8, true);
  });

  await t.test('7. admin TOTP login works', async () => {
    const step1 = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'Admin@12345'}});
    const r = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step1.data.challengeToken, code: totp(adminSecret, 1)}});
    assert.equal(r.status, 200);
    assert.ok(r.data.accessToken);
  });

  await t.test('8. recovery code works once and cannot be reused', async () => {
    const email=`rec${Date.now()}@test.local`; const id=newId();
    db.prepare(`INSERT INTO users (id,name,email,password_hash,role,status,kyc_status,created_at,updated_at) VALUES (?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'))`).run(id,'Rec Admin',email, await hashPassword('Admin@12345'));
    const sec = generateTotpSecret();
    db.prepare(`INSERT INTO admin_mfa (user_id,secret_encrypted,enabled,enrolled_at,created_at,updated_at) VALUES (?,?,1,datetime('now'),datetime('now'),datetime('now'))`).run(id, encryptTotpSecret(sec));
    const codes = generateRecoveryCodes(id, 8);
    const step1 = await req(base,'POST','/api/auth/login',{body:{email,password:'Admin@12345'}});
    const ok = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step1.data.challengeToken, code: codes[0], method:'recovery_code'}});
    assert.equal(ok.status, 200);
    const step2 = await req(base,'POST','/api/auth/login',{body:{email,password:'Admin@12345'}});
    const reused = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step2.data.challengeToken, code: codes[0], method:'recovery_code'}});
    assert.equal(reused.status, 401);
  });

  await t.test('9. email verification token works and cannot be reused', async () => {
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'Mail User',email:`mail${Date.now()}@test.local`,password:'Pass12345',role:'tenant',phone:'+91900001111'}});
    assert.equal(reg.status, 201);
    const token = reg.data.verification?.email?.demo_token;
    assert.ok(token);
    const c1 = await req(base,'POST','/api/auth/verify/email/confirm',{body:{token}});
    assert.equal(c1.status, 200);
    const c2 = await req(base,'POST','/api/auth/verify/email/confirm',{body:{token}});
    assert.equal(c2.status, 400);
  });

  await t.test('10. email verification token expires', async () => {
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'Mail Exp',email:`mailexp${Date.now()}@test.local`,password:'Pass12345',role:'tenant',phone:'+91900002222'}});
    assert.equal(reg.status, 201);
    const token = reg.data.verification.email.demo_token;
    assert.ok(token);
    db.prepare("UPDATE email_verification_tokens SET expires_at=datetime('now','-1 hour') WHERE token_hash=?").run(sha256(token));
    const c = await req(base,'POST','/api/auth/verify/email/confirm',{body:{token}});
    assert.equal(c.status, 400);
  });

  await t.test('11. mobile OTP works and cannot be reused', async () => {
    // request mobile otp
    const r1 = await req(base,'POST','/api/auth/verify/request',{token: owner.accessToken, body:{channel:'mobile', destination:'+9100000001'}});
    assert.equal(r1.status, 200);
    const code = r1.data.delivery.demo_code;
    assert.ok(code);
    const ok = await req(base,'POST','/api/auth/verify/confirm',{token: owner.accessToken, body:{channel:'mobile', destination:'+9100000001', code}});
    assert.equal(ok.status, 200);
    const reused = await req(base,'POST','/api/auth/verify/confirm',{token: owner.accessToken, body:{channel:'mobile', destination:'+9100000001', code}});
    assert.equal(reused.status, 400);
  });

  await t.test('12. mobile OTP expires', async () => {
    const r1 = await req(base,'POST','/api/auth/verify/request',{token: owner2.accessToken, body:{channel:'mobile', destination:'+9100000003'}});
    const code = r1.data.delivery.demo_code;
    db.prepare("UPDATE sms_otp_verifications SET expires_at=datetime('now','-1 hour') WHERE user_id=? AND used_at IS NULL").run(owner2.user.id);
    const bad = await req(base,'POST','/api/auth/verify/confirm',{token: owner2.accessToken, body:{channel:'mobile', destination:'+9100000003', code}});
    assert.equal(bad.status, 400);
  });

  await t.test('13. max OTP attempts enforced', async () => {
    const email=`otpmax${Date.now()}@test.local`;
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'Max',email,password:'Pass12345',role:'tenant', phone:'+91999999999'}});
    assert.equal(reg.status, 201);
    // confirm email OTP to obtain a session (registration itself issues no tokens)
    const emailOtp = await req(base,'POST','/api/auth/verify/email/confirm',{body:{email, code: reg.data.verification.email.demo_code}});
    assert.equal(emailOtp.status, 200);
    const tokenUser = emailOtp.data;
    // registration already issued an OTP (sandbox demo_code). Use it after failed attempts.
    let code = reg.data.verification?.mobile?.demo_code;
    if (!code) {
      const r1 = await req(base,'POST','/api/auth/verify/request',{token: tokenUser.accessToken, body:{channel:'mobile', destination:'+91999999999'}});
      assert.equal(r1.status, 200);
      code = r1.data.delivery.demo_code;
    }
    for (let i=0;i<5;i++) await req(base,'POST','/api/auth/verify/confirm',{token: tokenUser.accessToken, body:{channel:'mobile', destination:'+91999999999', code:'000000'}});
    const blocked = await req(base,'POST','/api/auth/verify/confirm',{token: tokenUser.accessToken, body:{channel:'mobile', destination:'+91999999999', code}});
    assert.equal(blocked.status, 429);
  });

  await t.test('14. normal user cannot access admin APIs', async () => {
    const r = await req(base,'GET','/api/admin/users',{token: owner.accessToken});
    assert.equal(r.status, 403);
  });

  await t.test('15. owner cannot edit another owner property', async () => {
    // make owner1 verified and create property
    const fdKyc = new FormData();
    fdKyc.append('full_legal_name','Owner One'); fdKyc.append('address','Bengaluru'); fdKyc.append('identity_doc_type','Masked ID'); fdKyc.append('address_doc_type','Utility bill'); fdKyc.append('ownership_doc_type','Property tax'); fdKyc.append('consent','true');
    await req(base,'POST','/api/owner/me/kyc',{token: owner.accessToken, formData: fdKyc});
    const owners = await req(base,'GET','/api/admin/owners',{token: admin.accessToken});
    const row = owners.data.items.find(u=>u.email===owner.user.email);
    await req(base,'PATCH',`/api/admin/kyc/${row.kyc_id}`,{token: admin.accessToken, body:{status:'VERIFIED'}});
    const fd = new FormData();
    fd.append('title','Pending home'); fd.append('property_type','apartment'); fd.append('locality','HSR Layout'); fd.append('rent','30000'); fd.append('description','Long enough description for a listing that should be pending review.'); fd.append('address','HSR'); fd.append('lat','12.9'); fd.append('lng','77.64'); fd.append('submit_for_verification','true');
    const p = await req(base,'POST','/api/properties',{token: owner.accessToken, formData: fd});
    assert.equal(p.status, 201);
    globalThis.__prop = p.data.property.id;
    const hack = await req(base,'PATCH',`/api/properties/${globalThis.__prop}`,{token: owner2.accessToken, body:{title:'Hacked'}});
    assert.equal(hack.status, 403);
  });

  await t.test('16. tenant cannot approve properties', async () => {
    const r = await req(base,'PATCH',`/api/admin/properties/${globalThis.__prop}/verification`,{token: tenant.accessToken, body:{status:'APPROVED'}});
    assert.equal(r.status, 403);
  });

  await t.test('17. invalid file upload is rejected', async () => {
    const fd = new FormData();
    fd.append('full_legal_name','Owner Two'); fd.append('address','BLR'); fd.append('consent','true');
    fd.append('documents', new Blob(['not a real pdf'], {type:'application/pdf'}), 'bad.pdf');
    const r = await req(base,'POST','/api/owner/me/kyc',{token: owner2.accessToken, formData: fd});
    assert.equal(r.status, 400);
  });

  await t.test('18. protected routes reject missing/invalid tokens', async () => {
    const miss = await req(base,'GET','/api/auth/me');
    assert.equal(miss.status, 401);
    const bad = await req(base,'GET','/api/auth/me',{token:'bad.token.value'});
    assert.equal(bad.status, 401);
  });

  await t.test('19. refresh-token invalidation works after logout/password change', async () => {
    const login = await req(base,'POST','/api/auth/login',{body:{email:'tenant@test.local',password:'Pass12345'}});
    const refresh = login.data.refreshToken;
    const out = await req(base,'POST','/api/auth/logout',{body:{refreshToken: refresh}});
    assert.equal(out.status, 200);
    const r = await req(base,'POST','/api/auth/refresh',{body:{refreshToken: refresh}});
    assert.equal(r.status, 401);
  });

  await t.test('20. password reset token expires / cannot be reused', async () => {
    db.prepare("UPDATE users SET status='active' WHERE email='tenant@test.local'").run();
    const forgot = await req(base,'POST','/api/auth/forgot-password',{body:{email:'tenant@test.local'}});
    assert.equal(forgot.status, 200);
    const token = forgot.data.delivery?.demo_reset_token;
    assert.ok(token, 'expected sandbox demo reset token');
    // reuse prevention after use
    const reset = await req(base,'POST','/api/auth/reset-password',{body:{token, password:'Pass123456'}});
    assert.equal(reset.status, 200);
    const reused = await req(base,'POST','/api/auth/reset-password',{body:{token, password:'Pass123456'}});
    assert.equal(reused.status, 400);
    // expiry
    const forgot2 = await req(base,'POST','/api/auth/forgot-password',{body:{email:'tenant@test.local'}});
    assert.equal(forgot2.status, 200);
    const token2 = forgot2.data.delivery?.demo_reset_token;
    assert.ok(token2);
    db.prepare("UPDATE password_reset_tokens SET expires_at=datetime('now','-1 hour') WHERE token_hash=?").run(sha256(token2));
    const expired = await req(base,'POST','/api/auth/reset-password',{body:{token: token2, password:'Pass123456'}});
    assert.equal(expired.status, 400);
  });

  await t.test('21. suspended admin cannot log in / access admin APIs', async () => {
    // suspend admin2
    const email=`susadmin${Date.now()}@test.local`; const id=newId();
    db.prepare(`INSERT INTO users (id,name,email,password_hash,role,status,kyc_status,created_at,updated_at) VALUES (?,?,?,?, 'admin','suspended','verified',datetime('now'),datetime('now'))`).run(id,'Susp Admin',email, await hashPassword('Admin@12345'));
    const r = await req(base,'POST','/api/auth/login',{body:{email,password:'Admin@12345'}});
    assert.equal(r.status, 403);
  });

  await t.test('22. unverified owner cannot access owner-only restricted actions', async () => {
    // owner2 not verified
    const fd = new FormData();
    fd.append('title','Nope'); fd.append('property_type','apartment'); fd.append('locality','HSR'); fd.append('rent','10000'); fd.append('description','Long enough description for listing.'); fd.append('address','HSR'); fd.append('submit_for_verification','true');
    const r = await req(base,'POST','/api/properties',{token: owner2.accessToken, formData: fd});
    assert.equal(r.status, 403);
  });

  await t.test('23. public user cannot see hidden admin routes/info', async () => {
    // tenant password was reset in test 20; re-login to get a valid non-admin token
    const tenantLogin = await req(base,'POST','/api/auth/login',{body:{email:'tenant@test.local',password:'Pass123456'}});
    assert.equal(tenantLogin.status, 200);
    const r = await req(base,'GET','/api/admin/security/profile',{token: tenantLogin.data.accessToken});
    assert.equal(r.status, 403);
    const r2 = await req(base,'GET','/api/admin/users',{token: tenantLogin.data.accessToken});
    assert.equal(r2.status, 403);
  });

  await t.test('24. sensitive routes do not leak secrets in responses', async () => {
    // admin login step should not expose TOTP secret or password hash
    const step1 = await req(base,'POST','/api/auth/login',{body:{email:'admin@test.local',password:'Admin@12345'}});
    const body = JSON.stringify(step1.data);
    assert.ok(!body.includes('password_hash'));
    assert.ok(!body.includes('secret_encrypted'));
    assert.ok(!body.includes(adminSecret));
    // register verification in demo may include demo token/code (sandbox) but never password/hash
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'Leak Test',email:`leak${Date.now()}@test.local`,password:'Pass12345',role:'tenant', phone:'+91111111111'}});
    assert.equal(reg.status, 201);
    const regBody = JSON.stringify(reg.data);
    assert.ok(!regBody.includes('password_hash'));
    assert.ok(!regBody.includes('Pass12345'));
  });

  await t.test('25. admin/critical actions create audit log entries', async () => {
    // perform admin action
    await req(base,'PATCH',`/api/admin/properties/${globalThis.__prop}/verification`,{token: admin.accessToken, body:{status:'APPROVED', reason:'ok'}});
    const logs = await req(base,'GET','/api/admin/audit-logs?limit=200',{token: admin.accessToken});
    assert.equal(logs.status, 200);
    const actions = logs.data.items.map(i=>i.action);
    assert.ok(actions.includes('auth.admin_login'));
    assert.ok(actions.includes('property.reviewed'));
  });

  await t.test('26. mobile number is mandatory on registration and profile update', async () => {
    const noPhone = await req(base,'POST','/api/auth/register',{body:{name:'No Phone',email:`nophone${Date.now()}@test.local`,password:'Pass12345',role:'tenant'}});
    assert.equal(noPhone.status, 400);
    const badPhone = await req(base,'POST','/api/auth/register',{body:{name:'Bad Phone',email:`badphone${Date.now()}@test.local`,password:'Pass12345',role:'tenant',phone:'abc'}});
    assert.equal(badPhone.status, 400);
    const freshTenant = await req(base,'POST','/api/auth/login',{body:{email:'tenant@test.local',password:'Pass123456'}});
    assert.equal(freshTenant.status, 200);
    const clear = await req(base,'PATCH','/api/auth/me',{token: freshTenant.data.accessToken, body:{phone:''}});
    assert.equal(clear.status, 400);
    const formHasOptional = fs.readFileSync(path.resolve('../web/src/pages/Auth.jsx'),'utf8').includes('Mobile number <span className="muted">(optional)</span>');
    assert.equal(formHasOptional, false);
  });

  await t.test('27. email OTP is sent on registration and required before login', async () => {
    const email=`otplogin${Date.now()}@test.local`;
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'OTP User',email,password:'Pass12345',role:'tenant',phone:'+91988887777'}});
    assert.equal(reg.status, 201);
    assert.equal(reg.data.needsVerification, true);
    assert.equal(!!reg.data.accessToken, false);
    const code = reg.data.verification?.email?.demo_code;
    assert.match(code, /^\d{6}$/);
    assert.match(reg.data.verification?.mobile?.demo_code, /^\d{6}$/);
    const blocked = await req(base,'POST','/api/auth/login',{body:{email,password:'Pass12345'}});
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.details?.emailVerificationRequired, true);
    const confirmed = await req(base,'POST','/api/auth/verify/email/confirm',{body:{email, code}});
    assert.equal(confirmed.status, 200);
    assert.ok(confirmed.data.accessToken);
    const reused = await req(base,'POST','/api/auth/verify/email/confirm',{body:{email, code}});
    assert.equal(reused.status, 400);
    const login = await req(base,'POST','/api/auth/login',{body:{email,password:'Pass12345'}});
    assert.equal(login.status, 200);
    assert.ok(login.data.accessToken);
  });

  await t.test('28. email OTP expires and enforces max attempts', async () => {
    const email=`otpexp${Date.now()}@test.local`;
    const reg = await req(base,'POST','/api/auth/register',{body:{name:'OTP Exp',email,password:'Pass12345',role:'tenant',phone:'+91977776666'}});
    assert.equal(reg.status, 201);
    const code = reg.data.verification.email.demo_code;
    db.prepare("UPDATE email_otp_verifications SET expires_at=datetime('now','-1 hour') WHERE user_id=? AND used_at IS NULL").run(reg.data.user.id);
    const expired = await req(base,'POST','/api/auth/verify/email/confirm',{body:{email,code}});
    assert.equal(expired.status, 400);
    const resent = await req(base,'POST','/api/auth/verify/email/resend',{body:{email}});
    assert.equal(resent.status, 200);
    const freshCode = resent.data.delivery.demo_code;
    assert.match(freshCode, /^\d{6}$/);
    for (let i=0;i<5;i++) await req(base,'POST','/api/auth/verify/email/confirm',{body:{email,code:'000000'}});
    const blocked = await req(base,'POST','/api/auth/verify/email/confirm',{body:{email,code:freshCode}});
    assert.equal(blocked.status, 429);
  });

  await t.test('29. seeded admin login password is ubdtcse135', async () => {
    const seedSrc = fs.readFileSync(path.resolve('src/seedData.js'),'utf8');
    assert.ok(seedSrc.includes("pw: 'ubdtcse135'"));
    const webSrc = fs.readFileSync(path.resolve('../web/src/pages/Auth.jsx'),'utf8');
    assert.ok(webSrc.includes("password: 'ubdtcse135'"));
    const email=`seedadmin${Date.now()}@test.local`; const id=newId();
    db.prepare(`INSERT INTO users (id,name,email,password_hash,role,status,kyc_status,created_at,updated_at) VALUES (?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'))`).run(id,'Seed Admin',email, await hashPassword('ubdtcse135'));
    const sec = generateTotpSecret();
    db.prepare(`INSERT INTO admin_mfa (user_id,secret_encrypted,enabled,enrolled_at,created_at,updated_at) VALUES (?,?,1,datetime('now'),datetime('now'),datetime('now'))`).run(id, encryptTotpSecret(sec));
    const step1 = await req(base,'POST','/api/auth/login',{body:{email,password:'ubdtcse135'}});
    assert.equal(step1.status, 200);
    assert.equal(step1.data.mfaRequired, true);
    assert.equal(!!step1.data.accessToken, false);
    const verified = await req(base,'POST','/api/auth/admin/mfa/verify',{body:{challengeToken:step1.data.challengeToken, code: totp(sec)}});
    assert.equal(verified.status, 200);
    assert.ok(verified.data.accessToken);
  });
});
