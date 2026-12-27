import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcryptjs';
import { db, migrate } from '../db.js';
import { newId, normalizeEmail, isEmail, isStrongPassword } from '../utils.js';
import { hashPassword } from '../services/password.js';

migrate();
const rl = readline.createInterface({ input, output });
try {
  const name = (await rl.question('Admin name: ')).trim() || 'RentPlus Admin';
  const email = normalizeEmail(await rl.question('Admin email: '));
  const phone = (await rl.question('Admin phone (optional): ')).trim() || null;
  const password = await rl.question('Admin password (min 8, letter+number): ');
  if (!isEmail(email)) throw new Error('Invalid email');
  if (!isStrongPassword(password)) throw new Error('Weak password');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) throw new Error('User already exists. Use a different email or promote via DB/admin process.');
  const id = newId();
  db.prepare(`INSERT INTO users (id,name,email,phone,password_hash,role,status,kyc_status,email_verified_at,password_changed_at,created_at,updated_at)
    VALUES (?,?,?,?,?, 'admin','active','verified',datetime('now'),datetime('now'),datetime('now'),datetime('now'))`).run(id,name,email,phone,await hashPassword(password));
  console.log('Admin created:', email);
} finally { rl.close(); }
