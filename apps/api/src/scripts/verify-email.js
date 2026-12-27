import { config } from '../config.js';
import { verifySmtpConnection } from '../services/email.js';

try {
  const info = await verifySmtpConnection();
  console.log('[email] SMTP connection verified:', JSON.stringify(info));
  console.log('[email] From address:', config.emailFrom);
  if (config.demoMode) {
    console.warn('[email] WARNING: DEMO_MODE=true. Set DEMO_MODE=false in production so verification OTPs are never exposed by the API.');
  }
} catch (err) {
  console.error('[email] SMTP verification failed:', err.message);
  process.exitCode = 1;
}
