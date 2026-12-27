# RentPlus API Summary (Security/Verification Upgrade)

Base URL: `http://localhost:4000/api`
Auth: `Authorization: Bearer <accessToken>` for protected endpoints. Refresh tokens are rotated via `/auth/refresh`.

## Auth
- `POST /auth/register` `{name,email,phone,password,role:"tenant"|"owner"}` -> `phone` is **required** and validated. Creates tenant/owner only (admin role rejected). Sends a 6-digit email OTP (+ verification link/token) and a mobile OTP. Returns `needsVerification: true` and sandbox verification delivery; **no session/tokens** are issued until the email OTP is confirmed.
- `POST /auth/login` `{email,password}` -> tokens + user; requires verified email (unverified accounts get `403` with `details.emailVerificationRequired`). Admin login returns a one-time MFA challenge instead of tokens until TOTP/recovery code is verified (`POST /auth/admin/mfa/verify`). Lockout after repeated failures.
- `POST /auth/refresh` `{refreshToken}` -> rotated tokens.
- `POST /auth/logout` `{refreshToken}` -> revokes refresh token.
- `POST /auth/logout-all` (auth) -> revokes all user sessions.
- `GET /auth/me` (auth) -> current user.
- `PATCH /auth/me` (auth) `{name?,phone}` -> mobile number cannot be cleared; changing it resets mobile verification.
- `POST /auth/verify/request` (auth) `{channel:"email"|"mobile", destination?}` -> email OTP (+ link) or mobile OTP.
- `POST /auth/verify/confirm` (auth) `{channel,destination?,code}` -> 6-digit OTP or email verification token.
- `POST /auth/verify/email/confirm` (public) `{email,code}` or `{token}` -> confirms 6-digit email OTP or single-use link/token; signs in non-admin users on success.
- `POST /auth/verify/email/resend` (public) `{email}` -> resends email OTP for unverified accounts (generic response).
- `POST /auth/forgot-password` `{email}` -> generic response; sandbox reset token in demo mode.
- `POST /auth/reset-password` `{token,password}`.
- `POST /auth/change-password` (auth) `{currentPassword,newPassword}`.

## Owner KYC
- `GET /owner/me/kyc` (owner) -> KYC record, docs, history.
- `POST /owner/me/kyc` (owner, multipart form) fields: `full_legal_name,address,contact_phone,contact_email,identity_doc_type,address_doc_type,ownership_doc_type,consent=true`; files `documents[]` (PDF/JPG/PNG/WEBP). Sets status PENDING.
- `GET /owner/me/kyc/documents/:docId` (owner) -> private document download.
- `POST /owner/kyc` (legacy sandbox endpoint, owner) `{consent:true}`.

## Properties
- `GET /properties` public, approved+active only. Filters: `q,type,min,max,bhk,furnishing,gender,sort`.
- `GET /properties/:id` public only when APPROVED+active; owner/admin can view own/non-public.
- `POST /properties` (owner/admin, multipart) creates listing. Owner must be KYC VERIFIED; owner submissions become `PENDING_VERIFICATION` and hidden until admin approval. Files `documents[]` for ownership/authorization proof.
- `PATCH /properties/:id` (owner/admin, multipart) edits; material owner edits to approved/rejected listings move back to pending review.
- `POST /properties/:id/confirm-availability` (owner/admin) approved listings only.
- `GET /properties/mine` (owner/admin).
- `GET /properties/:id/documents/:docId` (owner/admin).

## Admin (admin role required)
- `GET /admin/stats`
- `GET /admin/owners` / `GET /admin/kyc/:kycId` / `GET /admin/kyc/:kycId/documents/:docId`
- `PATCH /admin/kyc/:kycId` `{status:"UNDER_REVIEW"|"VERIFIED"|"REJECTED"|"RESUBMISSION_REQUIRED", reason?}`
- `GET /admin/users`
- `PATCH /admin/users/:id/status` `{status:"active"|"suspended", reason?}`
- `POST /admin/users/:id/revoke-sessions`
- `GET /admin/properties` / `GET /admin/properties/:id/verification`
- `PATCH /admin/properties/:id/verification` `{status:"UNDER_REVIEW"|"APPROVED"|"REJECTED"|"SUSPENDED", reason?}`
- `GET /admin/property-documents/:docId`
- `GET /admin/reports` / `PATCH /admin/reports/:id` `{status}`
- `GET /admin/audit-logs?limit=100`

## Notifications
- `GET /notifications` (auth)
- `POST /notifications/:id/read` (auth)
- `POST /notifications/read-all` (auth)

## Email (SMTP) configuration
- Real delivery is enabled when `EMAIL_PROVIDER=smtp` and `SMTP_HOST` is set in `.env` (`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, optional `SMTP_REPLY_TO`, `SMTP_CONNECTION_TIMEOUT_MS`, `SMTP_TLS_REJECT_UNAUTHORIZED`).
- **Credentials are required** for non-local SMTP hosts: `SMTP_USER`, `SMTP_PASS` (Gmail App Password) and a real `EMAIL_FROM`. Missing credentials produce `delivery.failed: true` with an explanatory `message` on verification/resend endpoints and fail `npm run verify-email`; production exits at startup. Local catchers on `127.0.0.1`/`localhost` may omit auth.
- Verify the SMTP connection with `npm run verify-email`.
- When SMTP delivers, responses contain `delivery.delivered: true`, `provider: "smtp"`, `sandbox: false`, and never include `demo_code` or `demo_token`. Without SMTP, the sandbox/mock adapter is used (demo code shown only when `DEMO_MODE=true`).
- `NODE_ENV=production` fails safely unless `DEMO_MODE=false` and SMTP is configured.

## Listing search
- `GET /api/properties?q=...&type=...&min=...&max=...&bhk=...&furnishing=...&gender=...&sort=...` returns approved, active listings (`{items, total, query}`).
- `q` matches title, locality, address, description, city, property type, sharing type and amenities; whitespace-separated tokens may appear in any order and LIKE wildcards are escaped. Invalid numeric filters are ignored.

## Notes
- All sensitive actions are server-side authorized; frontend hiding is not relied on.
- Public property APIs never return pending/rejected/suspended listings.
- Private KYC/property documents are stored outside public static serving and require authorized access.