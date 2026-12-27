
import nodemailer from 'nodemailer';
import { config } from '../config.js';

let transporter;
function getTransporter() {
  if (transporter !== undefined) return transporter;
  if (config.emailProvider === 'smtp' && config.smtpHost) {
    transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
    });
    return transporter;
  }
  transporter = null;
  return transporter;
}

export async function sendEmail({ to, subject, text, html }) {
  if (config.emailProvider === 'mock' || config.demoMode) {
    return { delivered: false, provider: 'mock', sandbox: true, message: 'Sandbox email adapter: no real email sent.' };
  }
  const t = getTransporter();
  if (!t) {
    if (config.isProd) throw new Error('Email provider is not configured');
    return { delivered: false, provider: config.emailProvider, sandbox: true, message: 'Email provider not configured; no email sent.' };
  }
  await t.sendMail({ from: config.emailFrom, to, subject, text, html });
  return { delivered: true, provider: config.emailProvider, sandbox: false, message: 'Email sent.' };
}
