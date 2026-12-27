
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { db, migrate } from '../db.js';
import { newId, normalizeEmail, normalizePhone, isEmail, isPhone, isStrongPassword } from '../utils.js';
import { hashPassword } from '../services/password.js';
import { beginMfaEnrollment, markMfaEnabled, generateRecoveryCodes, getMfa } from '../services/adminSecurity.js';
import { verifyTotp, decryptTotpSecret } from '../services/totp.js';

migrate();
const rl = readline.createInterface({ input, output });
try {
  const name = (await rl.question('Admin name: ')).trim() || 'RentPlus Admin';
  const email = normalizeEmail(await rl.question('Admin email: '));
  const phone = normalizePhone(await rl.question('Admin phone: '));
  const password = await rl.question('Admin password (min 8, letter+number): ');
  if (!isEmail(email)) throw new Error('Invalid email');
  if (!isPhone(phone)) throw new Error('A valid mobile number is required');
  if (!isStrongPassword(password)) throw new Error('Weak password');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) throw new Error('User already exists. Use a different email.');
  const id = newId();
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,password_changed_at,created_at,updated_at)
    VALUES (?,?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(id,name,email,phone,await hashPassword(password));
  console.log('Admin created:', email);
  console.log('\nMANDATORY MFA enrollment (TOTP). Scan the QR data URL in a browser or use the otpauth URL in an authenticator app.');
  const enr = await beginMfaEnrollment(id, email);
  console.log('\nOTPAuth URL (add to Google/Microsoft Authenticator):\n' + enr.otpauthUrl);
  console.log('\nQR data URL (paste into browser address bar to view QR):\n' + enr.qrDataUrl.slice(0, 120) + '... [truncated]');
  console.log('\nAfter scanning, enter the 6-digit code to enable MFA.');
  const code = (await rl.question('6-digit authenticator code: ')).trim();
  const mfa = getMfa(id);
  const secret = decryptTotpSecret(mfa.secret_encrypted);
  const v = verifyTotp(secret, code, { window: 1 });
  if (!v.ok) {
    console.log('Code invalid. MFA not enabled. You can enroll at admin login.');
    process.exit(1);
  }
  db.prepare("UPDATE admin_mfa SET last_used_counter=?, enabled=1, enrolled_at=datetime('now'), updated_at=datetime('now') WHERE user_id=?").run(v.counter, id);
  const recovery = generateRecoveryCodes(id, 8);
  console.log('\nMFA enabled. SAVE THESE RECOVERY CODES (shown once):');
  console.log(recovery.join('\n'));
} finally { rl.close(); }
