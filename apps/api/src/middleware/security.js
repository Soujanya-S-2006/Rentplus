import rateLimit from 'express-rate-limit';
import { config } from '../config.js';

const isTest = () => config.nodeEnv === 'test' || process.env.NODE_ENV === 'test';

// Localhost (sandbox) traffic must never hit 429 "Too many requests" while polling
// messages, search, tours, or signing in repeatedly. Production still gets full limits.
export function isLoopback(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.');
}
const maybe = (limiter) => (req, res, next) =>
  (isTest() || (config.demoMode && isLoopback(req))) ? next() : limiter(req, res, next);

export const apiLimiter = maybe(rateLimit({ windowMs: config.rateLimitWindowMs, max: config.rateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } }));
export const authLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: config.authRateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many authentication attempts. Please wait and try again.' } }));
export const otpLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: config.otpRateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many verification attempts. Please wait and try again.' } }));
export const uploadLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many uploads. Please wait and try again.' } }));

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Allow camera/microphone on our own origin for in-portal video calls only.
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}
