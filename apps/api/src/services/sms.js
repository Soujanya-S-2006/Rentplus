
import { config } from '../config.js';

export async function sendSms({ to, message }) {
  // Production-safe: only send via configured provider; never expose OTP in logs/responses.
  if (config.smsProvider === 'twilio') {
    if (!config.twilioAccountSid || !config.twilioAuthToken || !config.twilioFrom) {
      if (config.isProd) throw new Error('SMS provider is not configured');
      return { delivered: false, provider: 'twilio', sandbox: true, message: 'Twilio not configured; no SMS sent.' };
    }
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`;
    const body = new URLSearchParams({ To: to, From: config.twilioFrom, Body: message });
    const auth = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    if (!res.ok) {
      const txt = await res.text().catch(()=>'');
      throw new Error(`SMS provider error (${res.status})`);
    }
    return { delivered: true, provider: 'twilio', sandbox: false, message: 'SMS sent.' };
  }

  // mock/dev
  if (config.isProd && config.smsProvider !== 'mock') throw new Error('SMS provider is not configured');
  return { delivered: false, provider: config.smsProvider || 'mock', sandbox: true, message: 'Sandbox SMS adapter: no real SMS sent.' };
}
