import rateLimit from 'express-rate-limit';
import { config } from '../config.js';

const isTest = () => config.nodeEnv === 'test' || process.env.NODE_ENV === 'test';
const maybe = (limiter) => (req,res,next) => isTest() ? next() : limiter(req,res,next);
export const apiLimiter = maybe(rateLimit({ windowMs: config.rateLimitWindowMs, max: config.rateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } }));
export const authLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: config.authRateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many authentication attempts. Please wait and try again.' } }));
export const otpLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: config.otpRateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many verification attempts. Please wait and try again.' } }));
export const uploadLimiter = maybe(rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many uploads. Please wait and try again.' } }));

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}
