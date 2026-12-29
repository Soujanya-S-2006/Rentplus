# RentPlus — Trust-First Direct Owner-to-Tenant Rental Platform

A full-stack, SQLite-powered implementation of the RentPlus PRD extended with **Hostels, PGs/Co-Living, Lease Availability, Sign In/OTP, AI Copilot, Public Comments, Direct Owner–Tenant Chat Box, Multi-Photo Galleries, Virtual House Tours, Clickable Google Maps Integration, and Star Ratings & Reviews**.

> **Sandbox Notice:** eKYC and SMS/OTP integrations run behind mock adapter interfaces clearly labeled **Sandbox Mode**. Never enter real Aadhaar/PAN numbers.

## Key Features Implemented
- **Property Categories:** Houses, Apartments, Villas, Studios, **Hostels**, **PGs / Co-Living** (sharing type, gender preference, meals included, open beds, curfew), and **Lease Properties** (residential/commercial lease, duration, lock-in period, lump-sum option).
- **Trust & Verification (PRD):** Owner identity verification (mock eKYC + DPDP Act 2023 consent), private ownership proof upload & admin review via signed URLs, AI duplicate detection (side-by-side admin review), AI fair-rent estimation gauge, explainable 0–100 Trust Score breakdown with history, availability freshness confirmation, tenant reporting, and live QR codes (`/p/:publicToken`).
- **Interactive Social & Discovery:**
  - **Sign In / Register / Mobile OTP** (JWT access + rotating refresh tokens, bcrypt passwords, hashed OTPs)
  - **RentPlus AI Copilot** floating assistant grounded in live SQLite listings & fair-rent estimation
  - **Direct Chat Box** between Tenants and Owners with unread counts and polling
  - **Public Comments & Threaded Q&A** on every listing
  - **1–5 Star Ratings & Reviews** with owner replies
  - **House Photos & Room-by-Room Virtual Tour + Video Tour** + **Schedule House Tour** (in-person/video call)
  - **Google Maps Explorer & Click-to-Open:** browse listing locations on the home page, quick Maps searches for houses/villas, apartments, PGs/co-living, hostels and lease, plus Open in Google Maps, Route Directions, Similar Nearby on Maps and an embedded Google Map on every property page; Leaflet click-to-pin picker for owners
  - **Bundled Real Demo Photographs:** 32 middle-class home photographs (4 views each for houses, villas, apartments, studios, PGs, hostels, co-living and lease), curated to match the supplied reference home samples and including 4 of those sample photos as gallery views; served locally from `apps/web/public/demo/real` — no external photo host needed; credits in `CREDITS.md`
- **Storage:** **SQLite** (`apps/api/data/rentplus.db` via Node's built-in `node:sqlite` — no native build needed), auto-initialized and auto-seeded on first startup.

## Demo Accounts (Sandbox)
| Role | Email | Password |
|---|---|---|
| Tenant | `ananya@tenant.local` | `Tenant@123` |
| Owner (Verified) | `rajesh@owner.local` | `Owner@123` |
| Owner (Verified) | `priya@owner.local` | `Owner@123` |
| Owner (Pending eKYC) | `suresh@owner.local` | `Owner@123` |
| Admin | `admin@rentplus.local` | `ubdtcse135` |

## Quick Start (Windows PowerShell, macOS or Linux)
Requires **Node.js 22.5 or newer** (Node 24 recommended) (and Python 3.10+ only for the optional AI service).

1. **One-time setup** – from this folder:
   ``bash
   copy .env.example .env        # Windows   (macOS/Linux: cp .env.example .env)
   npm run install:all
   ``
2. **Terminal 1 – Backend API** (Express + SQLite, port 4000; creates and seeds the database on first start):
   ``bash
   npm run dev:api
   ``
3. **Terminal 2 – Frontend** (Vite React, port 5173):
   ``bash
   npm run dev:web
   ``
   Open **http://localhost:5173** and sign in with a demo account above (the sign-in page has one-click demo buttons).
4. *(Optional)* **Terminal 3 – Python FastAPI AI Service** (port 8000):
   ``bash
   python -m venv apps/ai-service/.venv
   apps\ai-service\.venv\Scripts\activate      # Windows   (macOS/Linux: source apps/ai-service/.venv/bin/activate)
   pip install -r apps/ai-service/requirements.txt
   npm run start:ai
   ``
   If the Python AI service is offline, the Express API automatically uses its built-in fallback estimator and duplicate detector so every flow keeps working.

**Reset the demo data:** stop the API and run `npm run seed`.

**Demo pictures & Google Maps:** seeded listings use bundled real local photographs (`/demo/real/<category>-1..4.jpg`, middle-class homes) and Bengaluru coordinates so galleries and maps work on localhost without external image hosting; existing local databases are automatically upgraded to the new photos on API startup. To show every matching search result as a pin on one Google map, set `VITE_GOOGLE_MAPS_API_KEY` (Maps Embed API enabled) in `.env` and restart the Vite dev server; without a key, the embedded Google Map and all category/directions links still work.

## Project Structure
``
apps/
  api/          Express + node:sqlite backend (src/server.js, src/routes/*, data/rentplus.db)
  web/          Vite + React frontend (src/pages/*, src/components/*)
  ai-service/   Python FastAPI fair-rent + duplicate-detection service
``
The frontend calls `/api/...`; Vite forwards those requests to the backend on port 4000.


## Security & Verification Upgrade (implemented)
- Secure auth: tenant/owner registration, login/logout, rotating refresh tokens, forgot/reset password, change password, email/mobile verification endpoints (sandbox/mock adapter; no real SMS/email sent). Passwords hashed with Argon2id for new passwords; legacy bcrypt hashes are verified and rehashed on login.
- RBAC & hardening: server-side role checks, suspended-account blocking, login rate limiting/lockout, helmet security headers, API rate limits, input validation, no public admin registration, admin creation via 
`npm --prefix apps/api run create-admin`.
- Owner KYC (sandbox/manual review): owner submits legal/contact/address details + identity/address/ownership-or-authorization document types and private document uploads (PDF/JPG/PNG/WEBP). Admin reviews, approves/rejects/requests resubmission with reason. Status history + notifications + audit logs. No real Aadhaar/PAN numbers in demo; no fake government verification claim.
- Property verification: only KYC-VERIFIED owners can submit properties. New/edited listings enter PENDING_VERIFICATION (or draft), admin reviews ownership/authorization docs and approves/rejects/suspends with reason. Public search/detail returns only APPROVED + active listings.
- Admin controls: stats, KYC review, property verification review, user suspend/reactivate, session revocation, reports, duplicate check, audit log viewer.
- DB migrations: additive SQLite migrations preserve existing data (
`npm --prefix apps/api run migrate` runs automatically on API start).

## Run locally (Windows)
1. `Copy-Item .env.example .env`
2. 
pm run install:all
3. 
pm run dev:api (terminal 1)
4. 
pm run dev:web (terminal 2)
5. Open http://localhost:5173

## Tests
`cd apps/api && npm test`

## Important sandbox notice
OTP/email/password-reset/KYC are sandbox/demo adapters. No real SMS/email is sent. No real government ID verification is performed. Do not enter real Aadhaar/PAN numbers.

## Admin MFA
- TOTP (RFC 6238) with encrypted secret at rest (`MFA_ENCRYPTION_KEY`), QR enrollment, single-use recovery codes (hashed), replay protection for TOTP counter.
- Admin security dashboard: `/admin` Security tab (profile, password change, MFA enable/disable with reauth, sessions/logout-all, login history, security events).

## Registration & email OTP (mandatory before login)
- Mobile number is **required** on registration and profile updates (removed "(optional)" from UI); server rejects missing/invalid phone.
- On registration, a 6-digit **email verification OTP** (plus a verification link/token) is sent to the email, and a mobile OTP is sent to the mobile number. Registration does **not** issue a session.
- Confirm the 6-digit email OTP via `POST /api/auth/verify/email/confirm` `{email, code}` (or the verification token/link). Unverified accounts get `403` on `/api/auth/login`; successful email OTP verification signs the user in.
- Resend OTP: `POST /api/auth/verify/email/resend` `{email}` (rate-limited, generic response). In sandbox/mock mode the code is displayed in the UI/API response; in production with SMTP configured (`DEMO_MODE=false`), the OTP is delivered only to the email inbox and never returned by the API.
- Sandbox demo admin login password: `ubdtcse135` (admin MFA still required).

## SMTP setup (real email OTP delivery)
Email delivery is configured entirely via environment variables in `.env` (never hardcode credentials in source code):
```env
EMAIL_PROVIDER=smtp
EMAIL_FROM=RentPlus <your-account@gmail.com>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-account@gmail.com
SMTP_PASS=your-16-char-app-password
SMTP_REPLY_TO=
SMTP_CONNECTION_TIMEOUT_MS=10000
SMTP_TLS_REJECT_UNAUTHORIZED=true
DEMO_MODE=false
ALLOW_DEMO_SEED=false
```
- Port **587** uses STARTTLS (`SMTP_SECURE=false`); port **465** uses implicit TLS (`SMTP_SECURE=true`).
- For Gmail, create a 16-character **App Password** (Google Account → Security → 2-Step Verification → App passwords); do not use your normal account password.
- For local testing without an external provider, use a local SMTP catcher (e.g. Mailpit/MailHog on `127.0.0.1:1025`) with `SMTP_USER`/`SMTP_PASS` blank.
- Test the connection before starting the API: `npm run verify-email`.
- When SMTP delivers successfully, the API **never** returns `demo_code` or `demo_token` — the 6-digit OTP goes only to the recipient's inbox. If SMTP is unset, the app falls back to the clearly labeled sandbox/mock adapter.
- **Email credentials are required** for any non-local SMTP host: `SMTP_USER`, `SMTP_PASS`, and a real `EMAIL_FROM` address. If they are missing, `npm run verify-email` and the OTP endpoints report the exact missing variables (and `NODE_ENV=production` fails at startup) instead of silently falling back to sandbox mode with no OTP. Local catchers on `127.0.0.1`/`localhost` may omit auth.
- If delivery fails (bad App Password, blocked port, missing credentials), registration still creates the account but reports `verification.email.failed: true` with a clear error, and the UI shows a **Resend email OTP** action.
- Production fails safely: `NODE_ENV=production` requires `DEMO_MODE=false` and configured SMTP credentials.

## Listing search
- The home search and filters query `GET /api/properties?q=...` (debounced as you type, or press **Search**).
- `q` matches title, locality, address, description, city, property type, sharing type and amenities; multi-word queries match in any order, and LIKE wildcards are escaped.
- Combine with category tabs, minimum/maximum budget, BHK/gender, furnishing and sort; **Clear filters** resets everything. Only approved, active listings are returned.

## Portal-only communication, owner-only Q&A, video calls & admin enrollment
- **Search panel:** live search + Enter/**Search** button + category/budget/BHK/gender/furnishing/sort filters all work on `http://localhost:5173` (see `npm test` → `features.test.js`).
- **Owner-only answers:** tenants post public questions on a listing; **only that listing's owner** can post answers (`parent_id` replies). Other tenants and admins get `403` on answer attempts, and owners cannot ask questions on their own listing.
- **In-portal video call:** open a conversation and click **Video call**, use **Video call (in portal)** on a listing, or click **Join video call** on a confirmed video tour. Calls use WebRTC with private signaling under `/api/calls` — no external meeting links or personal contact details are shared. Grant camera/microphone access in your browser.
- **Privacy (no off-portal contact):** owner/tenant API responses never expose names, phone numbers, emails, or KYC documents (`serialize.js`, `chat.js`, `tours.js`, `properties.js`). Comments and reviews show role labels only. Chat messages, questions, review text and tour notes containing phone numbers, emails, URLs or WhatsApp/Telegram/social handles are rejected so all communication stays on RentPlus.
- **"Too many requests" bug fixed on localhost:** loopback traffic in sandbox mode bypasses the API/auth/OTP rate limits, and frontend polling was reduced and paused when the tab is hidden. Production still enforces normal limits (`RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`).
- **Admin enrollment (non-demo admins):** on `http://localhost:5173/login`, use **Enroll a new admin (localhost)** with enrollment password **`ubdtcse135`**. The new admin's password is also `ubdtcse135`, and MFA is auto-enrolled with the current sandbox code shown on screen. Alternatively, non-interactive CLI: `npm run create-admin -- --name "Admin Two" --email admin2@example.com --phone +919876543210` (defaults to password `ubdtcse135`, prints the current 30-second MFA code and recovery codes). Admin login always requires password + MFA.

Run `npm test` from `apps/api` (39 tests) and `npm run build` from the repo root to verify everything locally.
