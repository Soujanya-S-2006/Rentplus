import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { db, migrate } from '../db.js';
import { config } from '../config.js';
import { newId, normalizeEmail, normalizePhone, isEmail, isPhone, isStrongPassword } from '../utils.js';
import { hashPassword } from '../services/password.js';
import { generateRecoveryCodes, getMfa } from '../services/adminSecurity.js';
import { verifyTotp, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, hotp, otpauthUrl } from '../services/totp.js';

migrate();

// Non-interactive: npm run create-admin -- --name "Admin" --email admin2@example.com --phone +919876543210
// Defaults password to ubdtcse135 (config.adminEnrollPassword) so non-demo admins work on localhost.
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? 'true' : arr[i + 1]] : []).filter(([k]) => k));
const interactive = Object.keys(args).length === 0;
const rl = interactive ? readline.createInterface({ input, output }) : null;
const ask = async (label, fallback = '') => interactive ? (await rl.question(label)).trim() || fallback : fallback;

try {
  const name = args.name || await ask('Admin name: ', 'RentPlus Admin');
  const email = normalizeEmail(args.email || await ask('Admin email: '));
  const phone = normalizePhone(args.phone || await ask('Admin phone: '));
  const password = args.password || await ask(`Admin password (default ${config.adminEnrollPassword}): `, config.adminEnrollPassword);
  if (!isEmail(email)) throw new Error('Invalid email');
  if (!isPhone(phone)) throw new Error('A valid mobile number is required');
  if (!isStrongPassword(password)) throw new Error('Weak password');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) throw new Error('User already exists. Use a different email.');
  const id = newId();
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,password_changed_at,created_at,updated_at)
    VALUES (?,?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(id, name, email, phone, await hashPassword(password));
  console.log('Admin created:', email, `(password: ${password})`);

  const secret = generateTotpSecret();
  if (interactive) {
    db.prepare(`INSERT INTO admin_mfa (user_id, secret_encrypted, enabled, created_at, updated_at) VALUES (?, ?, 0, datetime('now'), datetime('now'))`)
      .run(id, encryptTotpSecret(secret));
  } else {
    db.prepare(`INSERT INTO admin_mfa (user_id, secret_encrypted, enabled, enrolled_at, created_at, updated_at) VALUES (?, ?, 1, datetime('now'), datetime('now'), datetime('now'))`)
      .run(id, encryptTotpSecret(secret));
  }

  const recovery = generateRecoveryCodes(id, 8);
  const currentCode = hotp(secret, Math.floor(Date.now() / 30000));

  if (!interactive) {
    console.log('\nMFA auto-enrolled (sandbox). OTPAuth URL (for an authenticator app):\n' + otpauthUrl({ issuer: config.mfaIssuer, account: email, secret }));
    console.log('\nCurrent 6-digit MFA code (valid for 30 seconds, sandbox only): ' + currentCode);
    console.log('\nRecovery codes (save these, shown once):\n' + recovery.join('\n'));
    console.log('\nSign in at http://localhost:5173/login with this email, password, and the current MFA code.');
  } else {
    console.log('\nMANDATORY MFA enrollment (TOTP). Scan the QR data URL in a browser or use the otpauth URL in an authenticator app.');
    console.log('\nOTPAuth URL (add to Google/Microsoft Authenticator):\n' + otpauthUrl({ issuer: config.mfaIssuer, account: email, secret }));
    console.log('\nSandbox current MFA code (30s): ' + currentCode);
    console.log('\nAfter scanning, enter the 6-digit code to enable MFA.');
    const code = (await rl.question('6-digit authenticator code: ')).trim();
    const mfa = getMfa(id);
    const v = verifyTotp(decryptTotpSecret(mfa.secret_encrypted), code, { window: 1 });
    if (!v.ok) {
      console.log('Code invalid. MFA not enabled. You can enroll at admin login.');
      process.exit(1);
    }
    db.prepare("UPDATE admin_mfa SET last_used_counter=?, enabled=1, enrolled_at=datetime('now'), updated_at=datetime('now') WHERE user_id=?").run(v.counter, id);
    console.log('\nMFA enabled. SAVE THESE RECOVERY CODES (shown once):');
    console.log(recovery.join('\n'));
  }
} finally {
  if (rl) rl.close();
}
