# 02 — Architecture and threat model

**Commit:** `75bdd10` · **Method:** static reading of `server/src`, `deploy/`, `client/`, `admin/`, `landing/`,
`packages/ui` by the main agent and seven domain subagents (working papers in `evidence/C1…C7`). Every boundary below
cites the file that implements it. Nothing here is a penetration test.

## 1. System map (as implemented at HEAD)

```
                        Internet
                           │
              ┌────────────▼─────────────┐  deploy/Caddyfile (TLS, CSP/HSTS, logs with query strings masked)
              │ Caddy  (runs as root)    │
              ├──────────────────────────┤
 app host ────┤ /        → clinic SPA (client/)            │  /api/*  → API   (routed only while /health/ready = 200)
 admin host ──┤ /        → console SPA (admin/)            │  /api/v1/platform/* → API, PLATFORM_ALLOWED_IPS at Caddy + API
 public site ─┤ /        → Astro static (landing/)         │  /api/public/* → API (own CORS, proof of work, per-address limits)
 *.clinic / custom domains ─ on-demand TLS, ask → /internal/tls-ask (TLS_ASK_TOKEN)  (034)
              └────────────┬─────────────┘
                           │
              ┌────────────▼──────────────────────────────────────────────────────────────┐
              │ API (Express 5, Node 24, user `node`) — server/src/app.ts                   │
              │  requestContext → helmet → CORS allow-list (+ live tenant origins, 034) → i18n │
              │  → webhooks (raw body, before JSON) → rate limits → body parsers → audit     │
              │  → health → routers (84 modules, ~490 handlers, Router({caseSensitive:true}))│
              │  In-process BullMQ workers + schedulers: audit, messages, communication tick, │
              │  campaign tick, billing (clinic), platform billing (hourly), lifecycle (daily),│
              │  trials, usage, patient-import                                                │
              └──┬───────────────┬───────────────┬──────────────────┬───────────────────────┘
                 │ clinic_app    │ clinic_bypass │ Redis            │ outbound (shared/http-guard.ts)
                 ▼ (FORCE RLS)   ▼ (BYPASSRLS,   ▼ sessions, rate   ▼ Meta Graph / WhatsApp, HTTP SMS,
           PostgreSQL 15         allow-listed)    limits, locks,     SMTP (not guarded), S3/MinIO,
           app.organization_id                    queues, caches     DNS TXT (034), payment gateway
           set per transaction                    (org-prefixed)     (sandbox|none), e-invoicing (sandbox only)
                 ▲
                 │ owner role (DATABASE_MIGRATION_URL) — `migrate` one-shot job; also present in the shared .env
                 │
           backup container (cron) — pg_dump as clinic_bypass → age → rclone off-site; documents copied WITHOUT
           encryption; image currently NOT buildable at HEAD (finding BKP-01)
```

## 2. Actors and realms

| Actor | Realm / credential | Where enforced |
|---|---|---|
| Clinic staff — Owner, Admin, Doctor, Assistant, Receptionist, Accountant, custom roles | Identity (035 `identities`) → membership (`users`) → JWT HS256 15 min + refresh cookie `clinic_rt` (HttpOnly, Secure, SameSite=Strict, path `/api/v1/auth`) | `middleware/auth.middleware.ts`, `modules/auth/*`, `config/permissions.ts` (§20, 378 cells match the spec — T2) |
| Person in several clinics | Chooser token (single use, 5 min, bound to the identity) → `/auth/choose`, `/auth/switch` | `modules/auth/auth.choose.ts` |
| Platform operators — owner, support, finance, … | Separate secret + audience, cookie `clinic_prt`, TOTP/passkey, step-up 5 min, 15-min idle, allowed addresses at Caddy **and** API | `modules/platform-auth`, `platform.router.ts`, `config/platform-permissions.ts` |
| Support session | Read-only token by default; full only after an Owner approves; deny list | `modules/support-access`, `config/support-session.ts` (034/035 routes not in the deny list — C2-08) |
| Waiting-hall TV (041) | **An ordinary staff session with Appointments Read** | `client/src/App.tsx:146` → finding TEN-01 |
| Public visitor | No account; proof-of-work + per-address limits on writes | `src/public.router.ts`, `shared/pow.ts` |
| Patients | **No account or portal.** Reached by WhatsApp/SMS/e-mail only | `modules/message`, `modules/webhook` |
| Webhook callers | Meta (HMAC-SHA256 over raw body, per-endpoint token since 027), payment gateway (signature over raw bytes, event once per id) | `modules/webhook`, `modules/billing-webhook` |
| Jobs / CLIs | Each unit of work in `runAsOrganization`; organisations listed through the bypass client | `config/db.ts`, `config/db-bypass.ts` |

## 3. Assets

| Asset | Sensitivity | Stored in |
|---|---|---|
| Patient identity (names, national ID + type, phone, DOB, photo, coverage) | Health-adjacent personal data | `patients`, `patient_coverages`, documents |
| Clinical record (visits, findings, procedures, odontogram, perio, derm lesions/photos/biopsies, intake, plans, medical notes, allergies, medications) | **Health data (PDPL sensitive)** | ~40 clinical tables, object storage |
| Clinical media (X-rays, photos, consent forms) | Health data | `UPLOAD_DIR` or S3 (`documentKey` = org/patient/…); backups (unencrypted copy — AUD-10) |
| Financial records (invoices, payments, credit notes, insurer receivables) | Financial + legal retention | billing tables |
| Platform billing (subscriptions, platform invoices, e-invoice chain, saved card tokens) | Financial, legal (ZATCA) | `platform_*`, `einvoice_chains` |
| Credentials (password hashes, TOTP secrets, recovery codes, passkeys, channel tokens, card tokens) | Secret | `identities` (REVOKEd from `clinic_app`), `platform_admins`, sealed boxes (`shared/secret-box.ts`, AES-256-GCM, master key file) |
| Audit trails | Integrity evidence; **contain before/after clinical values** | `audit_logs` (immutable trigger), `platform_audit_logs` |
| Backups | All of the above | off-site remote via rclone (age-encrypted dumps; plain documents) |
| Keys | age private key (offline, custody unassigned), platform master key file, JWT secrets, webhook secrets | owner custody — `10-owner-signoffs.md` |

## 4. Trust boundaries and their controls

| # | Boundary | Control (file) | Audit result at HEAD |
|---|---|---|---|
| B1 | Browser → clinic API | Bearer JWT; refresh cookie + same-site check + `X-Requested-With: clinic-web` | Sound; login-CSRF on reset-password / factor routes (C2-02); no idle/absolute session timeout (C2-05) |
| B2 | Clinic API → database | `clinic_app` (no BYPASSRLS) + FORCE RLS `organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid` on 82 tables + `organizations`; set per transaction | **Sound — no cross-tenant path found** (C1). `clinic_app` still has DML on platform tables (C1-02) |
| B3 | Bypass client | `clinic_bypass`, allow-list test of direct imports | Allow-list test misses indirect helpers (C1-09) |
| B4 | Tenant ↔ tenant via identity (035) | memberships, chooser, switch re-checks | Invited-membership interference across clinics (C2-03) |
| B5 | Branch ↔ branch inside a tenant | **None** — any branch of the organisation is in scope (`branch.service.ts:54-58`) | By design today; owner decision before multi-branch sales (C1-04) |
| B6 | Clinic realm ↔ platform realm | separate secret/audience/cookie, Caddy blocks platform API on the clinic host (AUD-06) | Sound |
| B7 | Support session | read-only default, Owner approval, both audit logs | Deny list not extended for 034/035 routes (C2-08) |
| B8 | Public site → API | own CORS, PoW, per-address limits | Unthrottled public reads and `/health/ready` (C3-04); CORS origin lookups unthrottled (C3-03) |
| B9 | Inbound webhooks | HMAC over raw body, constant-time compare, per-address limit (AUD-23) | Manual WhatsApp numbers cannot receive STOP (MSG-01) |
| B10 | Outbound integrations | `shared/http-guard.ts` (private ranges, 6to4/Teredo/NAT64) | SMTP hosts not guarded (C3-06); no overall deadline (C3-07) |
| B11 | Hall display | none beyond staff session | **PHI reachable from a public device** (TEN-01) |
| B12 | Host / custom domain → tenant | `shared/tenant-hosts.ts`, hand-over on a foreign address, TXT verification | A verified domain stays a credentialed CORS origin if re-pointed (C3-20); Admin can self-grant `domains:write` (C2-01) |
| B13 | Server → backups | age public key on server, private key offline | Server can delete its own backups (C7-03); documents unencrypted (AUD-10); image unbuildable (BKP-01) |
| B14 | Release pipeline | CI workflow present but **switched off on GitHub**; direct pushes to `master`; images `:latest` by default | No enforced gate (REL-01) |

## 5. Entry-point inventory (counts)

| Surface | Count / location |
|---|---|
| Clinic API routers | 84 modules under `server/src/modules`, ~487 route handlers in `*.routes.ts` (grep), all `Router({ caseSensitive: true })` |
| Public (`/api/public`) | challenge, specialties, plans, specialty/demo requests, sign-up + verify, invitations, unsubscribe, tenant-host, tenant-logo |
| Platform (`/api/v1/platform`) | tenants, staff/support tools, plans/flags/specialties/leads/announcements, billing/revenue, lifecycle, health/log-drill, admins |
| Internal | `GET /internal/tls-ask` (404 on public sites) |
| Webhooks | `POST/GET /api/v1/webhooks/whatsapp[/<endpoint_token>]`, `POST /api/v1/webhooks/payments/:provider`, sandbox pay page |
| Downloads | documents (`fileResponse`), clinical exports (FHIR/CSV/XLSX/QR), report CSVs, tenant export (`/tenant-exports/download/:token`, before sign-in, 5 min single use), PDFs rendered client-side |
| Imports | patient import (8 MB JSON, before authentication — C3-10), clinical import (multer) |
| Queues / schedulers | audit, message send, `communication:tick` (1 min), `campaign:tick`, clinic billing, `billing:tick` (hourly), `platform:lifecycle` (01:40), trials, usage, patient-import |
| CLIs | bootstrap, demo-clinic, platform-bootstrap, db-roles, rls-check, identity-check, verify-restore, storage-copy, rewrap-secrets, *-tick, log-drill |
| Release artifacts | `ghcr.io/<owner>/clinic-api`, `clinic-web` (`:latest` default), backup image (local build, broken), Caddy config |
| Mobile artifacts | **none** (see `12-ios-android-mobile-readiness.md`) |

## 6. Threat scenarios considered (STRIDE-style) and where they land

| Threat | Scenario | Result |
|---|---|---|
| Spoofing | forged webhook, replayed TOTP, chooser/hand-over replay, refresh-token reuse | Controls present and tested (C2, C6). Gap: STOP replies for manual WhatsApp numbers never authenticated → dropped (MSG-01) |
| Tampering | mass assignment, issued-invoice edits, line price edits by front desk, stale overwrites | No mass assignment found (C3). Front-desk price change bypasses discount cap (FIN-06); clinical writes have no version check (CLN-04) |
| Repudiation | writes outside the audit registry; audit async after response | Provider schedule unaudited, registry opt-in with no completeness test, entry can be lost when queue + DB fail (AUD-REG-01) |
| Information disclosure | cross-tenant IDs, caches, storage keys, exports, logs, hall TV | No cross-tenant path (C1). Hall TV (TEN-01); tokens in proxy logs (C3-02); patient PHI kept in audit logs after tenant deletion (CLN-07); unencrypted documents in backups (AUD-10) |
| Denial of service | compressed-body DoS (body-parser advisory), unthrottled public reads, readiness gating every route | SEC-01, C3-04, C7-15 |
| Elevation of privilege | Admin → Owner, operator privileges, support session widening | AUD-18/19 fixed; residual Admin self-grant of `domains:write` → mail-link domain chain (C2-01) |
| Financial | double charge, double refund, double numbering | 2026-10-19 fixes hold; new double-charge path after partial failure (FIN-01) and on upgrade timeout (FIN-02), latent until a real gateway exists |
| Patient safety | wrong tooth, wrong patient, missing alert, auto-diagnosis | Notation mismatch (CLN-02), hidden imported medical notes (CLN-01), picker shows only name + phone (C4-09). No automated assessment stored as a diagnosis (PASS) |
| Recovery | backups, restore, key loss | **BKP-01 (P0), BKP-02 (P0)**, C7-03/04/05 |

## 7. Standards used (versions)

- OWASP Top 10:2025 (published November 2025; adds A03 Software Supply Chain Failures and A10 Mishandling of Exceptional
  Conditions) — https://owasp.org/Top10/2025/ ; the domain papers map against the 2021 edition, whose categories map 1:1
  except the two additions, which are covered in `03-security-and-tenancy.md` §2.
- OWASP ASVS 5.0 (May 2025) — https://owasp.org/www-project-application-security-verification-standard/
- OWASP API Security Top 10 2023 — https://owasp.org/API-Security/editions/2023/en/0x00-header/
- Legal frameworks (Saudi PDPL and its implementing regulations, health-data residency, ZATCA e-invoicing) are
  **not** adjudicated here — see `10-owner-signoffs.md`.
