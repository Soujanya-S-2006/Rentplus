import nodemailer from 'nodemailer';
import { config } from '../config.js';

let transporter;

export function resetEmailTransporter() {
  transporter = undefined;
}

export function getEmailTransport() {
  if (transporter !== undefined) return transporter;
  if (config.smtpConfigured) {
    transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
      connectionTimeout: config.smtpConnectionTimeoutMs,
      greetingTimeout: config.smtpConnectionTimeoutMs,
      socketTimeout: config.smtpConnectionTimeoutMs,
      tls: { rejectUnauthorized: config.smtpTlsRejectUnauthorized },
      debug: config.smtpDebug,
      logger: false,
    });
    return transporter;
  }
  transporter = null;
  return transporter;
}

export function assertSmtpCredentials() {
  if (!config.smtpConfigured) {
    throw new Error('SMTP is not configured. Set EMAIL_PROVIDER=smtp and SMTP_HOST (plus SMTP_PORT/SMTP_USER/SMTP_PASS/EMAIL_FROM).');
  }
  if (config.smtpCredentialError) throw new Error(config.smtpCredentialError);
}

export async function verifySmtpConnection() {
  assertSmtpCredentials();
  const t = getEmailTransport();
  await t.verify();
  return { ok: true, host: config.smtpHost, port: config.smtpPort, secure: config.smtpSecure, user: config.smtpUser || '(no auth)' };
}

export async function sendEmail({ to, subject, text, html, replyTo }) {
  // Sandbox/mock adapter: no real email sent. Activated unless SMTP is configured.
  if (!config.smtpConfigured) {
    return { delivered: false, provider: 'mock', sandbox: true, message: 'Sandbox email adapter: no real email sent.' };
  }
  assertSmtpCredentials();
  const t = getEmailTransport();
  await t.sendMail({
    from: config.emailFrom,
    to,
    subject,
    text,
    html,
    replyTo: replyTo || config.smtpReplyTo || undefined,
  });
  return { delivered: true, provider: 'smtp', sandbox: false, message: 'Email sent via SMTP.' };
}
