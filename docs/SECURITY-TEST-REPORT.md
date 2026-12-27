# RentPlus Security Test Report (Automated)

Date: 2026-05-08  
Environment: Local Windows / Node v24.24.0 / SQLite (temporary test DB)

## Scope
Automated API-level tests (`apps/api/tests/security.test.js`) executed against the Express app using a fresh temporary SQLite database (no production data).

## Command
```powershell
cd apps/api
npm test
```

## Result
- Tests: 15
- Pass: 15
- Fail: 0

## Cases Covered
1. Tenant cannot access owner-only APIs (`GET /api/owner/me/kyc` as tenant) -> 403.
2. Owner cannot access admin APIs (`GET /api/admin/users` as owner) -> 403.
3. Unauthenticated user cannot access protected APIs (`GET /api/auth/me`) -> 401.
4. User cannot promote themselves to admin (register with `role=admin` rejected/coerced safely; profile patch cannot elevate role) -> role remains tenant.
5. Unverified owner cannot publish properties (`POST /api/properties` before KYC verified) -> 403.
6. Verified owner cannot publish unapproved properties publicly (property created as `PENDING_VERIFICATION`; public GET returns 404; owner GET returns 200).
7. Tenant cannot see pending/rejected listings (public list/detail excludes pending property) -> 404/not listed.
8. Owner cannot modify another owner's property (`PATCH /api/properties/:id` by different owner) -> 403.
9. Admin can approve/reject owner KYC (`PATCH /api/admin/kyc/:id`) -> 200 and status updated.
10. Admin can approve/reject property listings (`PATCH /api/admin/properties/:id/verification`) -> 200 and public detail becomes available after approval.
11. Unauthorized users cannot access KYC documents (tenant request to admin KYC document endpoint) -> 403.
12. Suspended accounts cannot continue using protected services (admin suspends user; user `/auth/me`) -> 403.
13. Passwords are never stored in plain text (DB `password_hash` is Argon2/bcrypt hash, not raw password).
14. Admin actions are recorded in audit logs (`/api/admin/audit-logs` contains `kyc.reviewed`, `property.reviewed`, `user.status_changed`).

## Security Notes / Limits
- OTP/email/password-reset/KYC are **sandbox/mock** flows for demo; no real SMS/email/government verification is performed.
- Demo reset/OTP codes are returned by API only in demo mode (`DEMO_MODE=true`) for local testing; disable in production.
- Real deployment still needs HTTPS termination, production secrets, secure cookie strategy/CSRF decisions for your domain, malware scanning for uploads, backup/retention policy, and independent penetration testing.
