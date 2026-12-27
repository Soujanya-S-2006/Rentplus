# Security Test Report

Date: 2026-12-27 (local run)
Scope: RentPlus API/Web security hardening pass (admin private auth + MFA, mandatory mobile, email OTP before login, verification, RBAC, KYC/property workflows)

## Automated checks run
- `node --disable-warning=ExperimentalWarning --test --test-timeout=30000 tests/security.test.js` (apps/api): **PASS** (30 tests / 29 cases, 0 fail). Includes the 25 required security cases requested (admin MFA gate, invalid password/MFA, lockout, TOTP enrollment/login, recovery-code single use, email token/OTP single-use+expiry, mobile OTP single-use+expiry+max attempts, RBAC/IDOR/property approval checks, invalid upload rejection, missing/invalid token rejection, refresh/logout invalidation, password-reset expiry/reuse, suspended admin blocked, unverified owner restricted, hidden admin routes blocked, no secret leakage in responses, audit log entries) plus: mandatory mobile on registration/profile, email OTP issued on registration and required before login, email OTP expiry/max attempts/resend, and seeded admin password `ubdtcse135` + MFA challenge.
- `npm test` (apps/api): **PASS** (33 tests, 0 fail) — security.test.js (30), smtp.test.js (2), search.test.js (1). The SMTP tests run a local in-process SMTP server through Nodemailer and verify real email OTP delivery, no OTP/token exposure in API responses, email OTP gating on login, OTP confirmation, and required remote SMTP credentials. The search test covers locality/city/type/amenity/multi-word matching, combined filters, sort, wildcard escaping, and invalid numeric filters.
- `npm run build` (apps/web): **PASS** (Vite production build).

## Implemented (code-backed)
- Private admin auth only: no public admin registration/role escalation; admin creation via server-side script `npm run -w @rentplus/api run create-admin` (also local seed only in DEMO_MODE).
- Passwords hashed with Argon2id for new hashes; legacy bcrypt hashes verified and rehashed on successful login.
- Admin login flow: password verification -> MFA challenge (no full admin session/token issued) -> TOTP or recovery code verification -> full admin session.
- Admin TOTP MFA: per-admin secret encrypted at rest (`MFA_ENCRYPTION_KEY`), QR/otpauth enrollment, 6-digit verification, replay/counter check, recovery codes generated once and stored hashed (single-use), MFA enable/disable/recovery regeneration require password re-auth (+TOTP for sensitive actions).
- Admin security controls: lockout/progressive failed-attempt handling, login history + security events, session listing, logout-all/revoke sessions (`token_version` bump), password change/reset revokes sessions, audit logs.
- Real configurable verification plumbing: 6-digit email OTP + single-use verification link/token via `EMAIL_PROVIDER=mock|smtp` (Nodemailer SMTP with STARTTLS/SSL, auth, timeouts, TLS verification, `npm run verify-email` connection check), SMS OTP via `SMS_PROVIDER=mock|twilio` (Twilio REST). Codes/tokens hashed, expiry, single-use; email + mobile OTP max attempts + resend cooldown (cooldown enforced outside demo). Real SMTP delivery suppresses demo codes/tokens even if `DEMO_MODE=true`; remote SMTP hosts require `SMTP_USER`, `SMTP_PASS` (Gmail App Password) and a real `EMAIL_FROM` (local catchers on 127.0.0.1 may omit auth), and missing credentials are reported clearly instead of silently returning no OTP. Production fails safely at startup if SMTP credentials are not configured.
- Mandatory mobile number: registration and profile updates require a valid phone; UI no longer marks mobile as optional; admin bootstrap script also requires phone.
- Email OTP before login: registration sends a 6-digit OTP to the email and issues no session; `/auth/login` blocks unverified accounts (`403`, `details.emailVerificationRequired`) until the email OTP (or link/token) is confirmed via `/auth/verify/email/confirm`, which then signs in non-admin users. Public rate-limited resend via `/auth/verify/email/resend`.
- Sandbox demo admin password: `ubdtcse135` (seeded in DEMO_MODE only; mandatory TOTP MFA still enforced at login).
- Upload hardening: MIME sniffing from bytes for KYC/property docs; rejects invalid type.
- RBAC/IDOR protections preserved/enforced on admin/owner routes; protected routes reject missing/invalid tokens; suspended users blocked.

## Sandbox/demo vs production-required
- **Sandbox/demo:** mock email/SMS providers; demo seed users and seeded admin MFA secret/recovery codes printed to local API console only when `DEMO_MODE=true`; demo verification/reset tokens may be returned by API only in demo/mock mode.
- **Needs real credentials for production:** SMTP (`SMTP_*`, `EMAIL_FROM`) or Twilio (`TWILIO_*`), strong `JWT_*`/`MFA_ENCRYPTION_KEY`, `DEMO_MODE=false`, `ALLOW_DEMO_SEED=false`, HTTPS, secure deployment/CORS/cookie settings.
- **External provider required / not claimed:** real government ID verification (Aadhaar/PAN/DigiLocker etc.) is NOT performed. KYC is manual review with a provider-integration interface placeholder only; no real Aadhaar/PAN collected.

## Remaining / review notes
- Email-change confirmation flow is not fully implemented (current verification covers existing account email/mobile).
- Per-property ownership/rental-authorization is represented by existing property verification/review workflow and document support; a dedicated separate legal-verification provider integration is still a placeholder/manual-review process.
- JWT header auth is used (not cookie-session CSRF flow); CSRF controls should be added if cookie auth is introduced.
- Refresh-token reuse detection is partially handled by rotation+revocation on invalid/revoked token use and token_version invalidation; full family-tracking reuse detection can be expanded for production.
- Full production review still required (HTTPS termination, secret management, monitoring, backup, WAF/rate-limit tuning, provider deliverability/compliance).
