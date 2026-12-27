import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-smtp-'));
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = path.join(tmp, 'smtp.db');
process.env.JWT_ACCESS_SECRET = 'test-access-secret-12345678901234567890';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-12345678901234567890';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-1234567890';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_DEMO_SEED = 'false';

const { config } = await import('../src/config.js');
const { resetEmailTransporter, verifySmtpConnection, assertSmtpCredentials, sendEmail } = await import('../src/services/email.js');

// Minimal in-process SMTP server for testing real Nodemailer delivery without external credentials.
function startSmtpServer() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buf = '';
    let inData = false;
    let body = '';
    socket.write('220 localhost ESMTP RentPlus test\r\n');
    socket.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push(body);
            body = '';
            socket.write('250 2.0.0 OK queued\r\n');
          } else {
            body += line + '\n';
          }
          continue;
        }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) socket.write('250-localhost\r\n250 SIZE 10485760\r\n');
        else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO') || cmd === 'RSET' || cmd === 'NOOP') socket.write('250 2.0.0 OK\r\n');
        else if (cmd === 'DATA') { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
        else if (cmd.startsWith('AUTH')) socket.write('235 2.7.0 Authentication successful\r\n');
        else if (cmd === 'QUIT') { socket.write('221 2.0.0 Bye\r\n'); socket.end(); }
        else socket.write('250 2.0.0 OK\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, messages })));
}

function decodeMessage(raw) {
  let decoded = raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  // Also try decoding base64 parts if present.
  for (const part of raw.split(/\r?\n\r?\n/)) {
    if (/^[A-Za-z0-9+/=\s]{40,}$/.test(part)) {
      try { decoded += '\n' + Buffer.from(part.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { /* ignore */ }
    }
  }
  return decoded;
}

test('SMTP delivers email OTP and API never exposes the OTP or token', async (t) => {
  const smtp = await startSmtpServer();
  t.after(() => smtp.server.close());

  config.emailProvider = 'smtp';
  config.smtpHost = '127.0.0.1';
  config.smtpPort = smtp.port;
  config.smtpSecure = false;
  config.smtpUser = '';
  config.smtpPass = '';
  config.smtpTlsRejectUnauthorized = false;
  config.smtpConfigured = true;
  // Demo mode stays on to prove real SMTP delivery suppresses demo OTP/token exposure.
  config.demoMode = true;
  resetEmailTransporter();

  const connection = await verifySmtpConnection();
  assert.equal(connection.ok, true);
  assert.equal(connection.host, '127.0.0.1');

  const { migrate, resetDatabase } = await import('../src/db.js');
  migrate();
  resetDatabase();
  const { app } = await import('../src/server.js');
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const email = `smtp${Date.now()}@test.local`;
  const reg = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'SMTP User', email, phone: '+919000012345', password: 'Pass12345', role: 'tenant' }),
  });
  assert.equal(reg.status, 201);
  const data = await reg.json();
  assert.equal(data.verification.email.delivered, true);
  assert.equal(data.verification.email.sandbox, false);
  assert.equal(data.verification.email.provider, 'smtp');
  assert.equal(data.verification.email.demo_code, undefined);
  assert.equal(data.verification.email.demo_token, undefined);
  assert.equal(!!data.accessToken, false);

  assert.equal(smtp.messages.length, 1);
  const match = decodeMessage(smtp.messages[0]).match(/verification OTP is (\d{6})/);
  assert.ok(match, 'expected 6-digit OTP in delivered email');
  const code = match[1];

  const blocked = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Pass12345' }),
  });
  assert.equal(blocked.status, 403);

  const confirmed = await fetch(base + '/api/auth/verify/email/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  assert.equal(confirmed.status, 200);
  const confirmedData = await confirmed.json();
  assert.ok(confirmedData.accessToken);

  const login = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Pass12345' }),
  });
  assert.equal(login.status, 200);
});

test('remote SMTP requires email credentials and fails clearly without them', async () => {
  config.emailProvider = 'smtp';
  config.smtpHost = 'smtp.gmail.com';
  config.smtpPort = 587;
  config.smtpSecure = false;
  config.smtpUser = '';
  config.smtpPass = '';
  config.emailFrom = 'RentPlus <no-reply@rentplus.local>';
  config.smtpConfigured = true;
  config.smtpIsLocal = false;
  config.smtpCredentialError = 'SMTP requires email credentials: SMTP_USER, SMTP_PASS, EMAIL_FROM (a real sender address).';
  resetEmailTransporter();

  await assert.rejects(() => verifySmtpConnection(), /SMTP requires email credentials/);
  await assert.rejects(() => sendEmail({ to: 'user@example.com', subject: 'Test', text: 'Test' }), /SMTP requires email credentials/);

  config.smtpUser = 'sender@gmail.com';
  config.smtpPass = 'app-password';
  config.emailFrom = 'RentPlus <sender@gmail.com>';
  config.smtpCredentialError = '';
  assert.doesNotThrow(() => assertSmtpCredentials());
});
