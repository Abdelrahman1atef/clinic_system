# CURRENT_STATE — What exists today

> **As of**: 2026-10-08 · **Base commit**: `39b154a` (`master`, *Merge branch '023-communication-center'*)
> **Source**: condensed from `Project_overview.txt` (which cites the files read). Exhaustive capability tables live
> there (§2); this file is the engineering snapshot: what is built, how it is built, and what is wrong or missing.
> **Rule**: if this file and the code disagree, the code wins — fix this file.
> **Maintenance**: update §1, §7 and §8 after every merge into `master`.

---

## 1. Shipped capabilities by module

| Module | What is built (short) | Features |
|---|---|---|
| Patients & hub | Bilingual registration, medical history chips, duplicate warning with canonical phone matching, search by any identifier, advanced search, patient hub with permission-filtered tabs, alerts, unified timeline, per-tooth history, coverage history, soft delete | 001, 008, 013, 014, 021 |
| Scheduling | Booking rules (hours, breaks, holidays, provider schedules, conflicts with override), next available, day/week by provider or room, drag to reschedule, status flow, waitlist, booking-dialog registration, **Today board** | 007, 013, 015, 021, 022 |
| Visits | Encounters from appointments or walk-ins, **guided visit** step bar, procedures priced from catalogue, visit category, front-desk **intake** (vitals, BMI), follow-up list, reopen / cancel | 009, 013, 018, 020, 021 |
| Dental chart | Auto-created chart, three notations, 22 condition types with ICDAS, 24 kinds of work, 13 materials, planned layer, **Basic / Advanced** styles, bulk tools, presets, coded finding suggestions, *Pick on chart*, PDF/PNG/SVG | 010, 011, 012, 014, 015, 016, 021 |
| Findings catalogue | 289 seeded entries per organisation (202 ICD-10-CM K00–K14 + 87 local), synonyms, Arabic-folded search, certainty and laterality | 017, 021 |
| Treatment plans | Phases, status flow, locked prices, consent filing, auto-progress from visits, amendments as versions, plan invoices | 011, 015, 022 |
| Periodontal | Six-site keyboard grid, indices, graph, compare, 2018 staging/grading suggestion, recall interval, microbiology, research statistics, 3D view | 019, 021 |
| Documents | Content-sniffed uploads ≤ 20 MB, categories, teeth tags, private documents, archive/restore | 012, 013, 015 |
| Data exchange | FHIR R4 export/import, CSV, Excel, QR, anonymised and cohort exports, bilingual browser-rendered PDFs | 021, 022 |
| Billing | Service catalogue (23 seeded), VAT 15 % + citizen exemption, automatic draft invoice, no-charge visits, patient/insurer split, gap-free yearly numbering, payments, refunds, credit notes, insurer receivables, overdue job, cash summary, provider income | 022 |
| Communication | 24 bilingual templates, six automations, consent per channel, send worker with retries, WhatsApp receipts via signed webhook, staff notifications | 023 |
| Administration | Organisation settings, branches/rooms/hours/holidays, users, insurance companies, clinic dashboard | 001, 003, 006, 007, 015, 021, 022 |
| Security | Six system roles + custom roles, scopes, permission-aware UI, immutable audit log, rotating sessions, lockout, reset links | 003, 004, 005, 013, 015 |
| Preferences & design | Per-user preferences on the account, Tailwind 4 token design system (~30 components), Cairo font, click-count audits | 002, 013–018 |

**Planned (not built):** 024 segmentation-consent (§14), 025 reporting-dashboard (§15), 026 pilot-readiness (§22, §24
Phase 6).

**Not built anywhere (do not claim):** ZATCA e-invoicing, NPHIES claims, Hijri calendar, patient/doctor mobile apps,
online patient payments, lab/pharmacy/radiology integrations, any non-dental specialty module, offline use.

## 2. Architecture as built

| Aspect | Today |
|---|---|
| Shape | Monorepo: `server/` (Express 5, TypeScript, Prisma 5, PostgreSQL 15, Redis 7, BullMQ) and `client/` (React 19, Vite 8, Tailwind 4, react-router 7) |
| Layering | routes → controller → service → repository; Prisma only in repositories; validator on every write; all responses via `utils/response.ts` (architecture tests enforce) |
| API envelope | `{ status, message, data }` / `{ status, message, error }`, translated per request |
| Auth | 15-min JWT (`id`, `email`, `branch_id`, `organization_id`, `roles`) + 7-day opaque rotating refresh token in Redis; lockout 5/15 min; single-use reset links |
| RBAC | Grants resolved from DB per request; scopes `all` / `own` / `summary` / `financial`; matrix replayed by tests |
| Jobs | BullMQ queues `audit`, `billing`, `messages`, `communication`, suffixed by environment; started only from `server.ts` |
| Storage | `FileStorage` port, local disk only; keys organisation-prefixed |
| i18n | i18next both sides, `en`/`ar` parity tests, RTL via logical utilities |
| Extension seams | `shared/clinical-hooks.ts`, `registerTimelineSource`, `registerSummarySource`, `registerToothHistorySource`, `registerAlertSource`, `registerFollowUpSource`, `registerPlannedWorkSource` |
| Deployment | Local only: `docker compose` (Postgres on 5433, Redis 6379) + `npm run dev`. No Dockerfile, no CI, no hosting |

## 3. Tenancy as built

- **Model**: shared database, shared schema, application-level filtering. No Postgres RLS. No tenant-context
  middleware; controllers pass an *actor* (`organization_id`, `branch_id`) to services.
- **Hierarchy**: organisation (tenant) → branches (sites) → users (one primary branch) and patients (registered at a
  branch, visible across the organisation where features read by organisation).
- **Isolation pattern**: repositories filter by `organization_id`, by `branch: { organization_id }`, or via the parent
  row; foreign ids return **404** (`findOwn`). Many cross-tenant tests exist.
- **Provisioning**: `npm run seed` (one organisation "Main Clinic HQ", branch `RUH-01`, owner `admin@clinic.com`);
  `POST /api/v1/organizations` (any Owner; creates an orphan organisation with no branch or user); boot-time
  `provisionAllOrganizations` (insert-only roles, catalogue, communication defaults).
- **"Super admin"**: the seeded `admin@clinic.com` is only the Owner of one organisation. There is no platform identity.
- **Per-organisation today**: catalogues, templates, automations, invoice/payment/credit-note numbering, VAT, time zone,
  currency. **Global today**: messaging credentials and sender identities, `EMAIL_FROM`, `CLIENT_URL`, JWT secret,
  `users.email` uniqueness, several document numbers (see G2).

## 4. Known defects and risks (ranked)

Severity: **Critical** = cross-tenant data exposure or privilege escalation · **High** = blocks a second tenant or a
pilot · **Medium** = needed before selling · **Low** = hygiene.

| # | Finding | Evidence | Severity | Fix (refactor id) |
|---|---|---|---|---|
| F1 | Patient list / quick search / advanced search accept a `branch_id` without checking it belongs to the caller's organisation → a user who knows another tenant's branch UUID can list its patients | `patient.controller.ts` `getPatients`, `searchPatients`, `advancedSearch` → `patient.service` | **Critical** (G1) | R1 |
| F2 | `waitlist.service.listWaitlist` expires entries of the requested branch before its organisation-scoped read (cross-tenant **write**) | `waitlist.service.ts` | **Critical** (G1) | R1 |
| F3 | Repository helpers take the organisation as an optional parameter (`patient.repository.findById(id, organization_id?)`) — isolation depends on every caller | `patient.repository.ts` and similar | High (G1) | R1 | ✅ fixed in 027 (2026-10-12) |
| F4 | `patient_number`, `encounter_number`, `plan_number` are globally unique but counted per organisation → the second tenant's first patient fails to save | `schema.prisma`, `shared/sequence.ts` | **High** (G2) | R2 |
| F5 | `appointment_number` from one global sequence → tenants infer each other's volume | `appointment.repository.nextAppointmentNumber` | Medium (G2) | R2 |
| F6 | `status` and `subscription_plan` are tenant-writable through `PUT /organizations/:id`; `suspended` is enforced nowhere | `organization.constants.ts` `ORGANIZATION_UPDATABLE_FIELDS` | High (G4) | R3 | ✅ fixed in 027 (2026-10-12) |
| F7 | `POST /organizations` open to any Owner and creates orphans | `organization.service.createOrganization` | Medium (G3/G4) | R3 | ✅ fixed in 027 (2026-10-12) |
| F8 | WhatsApp / SMS / e-mail credentials, sender ids and `EMAIL_FROM` are global env vars; webhook matches by `provider_message_id` across tenants | `config/env.ts`, `shared/channels/*`, `modules/webhook/*` | **High** before selling WhatsApp (G9) | R5 | ✅ fixed in 027 (2026-10-12) |
| F9 | ~~`cors()` allows every origin; no security headers; no IP rate limit on `/auth/*`; `/health` checks nothing; stdout-only logs~~ — **fixed 2026-10-11 (026)**: `CORS_ORIGINS` allowlist, helmet security headers incl. CSP, per-bucket IP rate limits (sign-in/forgot/reset/refresh + a general API ceiling), `/health/ready` checks database/Redis/storage, structured JSON logs with a request id and redaction | `app.ts`, `middleware/{security,rate-limit}.middleware.ts`, `config/logger.ts` | Fixed (was High, G17, G18) | R8 |
| F10 | ~~Local-disk storage only; no backups configured~~ — **fixed 2026-10-11 (026)**: S3-compatible driver (`STORAGE_DRIVER=s3`, private bucket, no public/long-lived URLs — downloads still stream through the authorised endpoint) alongside local, plus scheduled encrypted off-site database dumps with a documented, rehearsed restore drill | `shared/storage.ts` (+ S3 driver), `deploy/backup/*` | Fixed (was High, G13, G14) | R6 |
| F11 | Cairo font files are git-ignored (`Fonts/` matches `client/public/fonts/` on Windows) → fresh clones and CI ship without the font | `.gitignore` | Medium | R9 |
| F12 | `audit_logs.user_id` is a required FK to a clinic user → an operator's or impersonator's action cannot be recorded truthfully | `schema.prisma` | Medium (G11) | R7 | ✅ fixed in 027 (2026-10-12) |
| F13 | ~~Redis read-through cache keys (patient profile, search, day lists, slots) — tenant component in the key **not verified**~~ — **fixed 2026-10-11 (026)**: every cache key goes through `cacheKey(orgId, ...)` → `org:<org>:…`; a two-organisation test proves no cached read crosses tenants | `shared/cache.ts` | Fixed (was Uncertain) | R12 |
| F14 | Documentation drift: `CLAUDE.md` says 46 models/69 enums (now 51/76); status report backlog numbering and merge flags out of date | `CLAUDE.md`, `docs/status-report.md` | Low | doc fix |

> F1–F13 come from reading code, **not from running tests**. Each fix starts with a failing test that proves the
> defect (AI_BUILD_RULES §6).

## 5. SaaS gap summary (G1–G21)

Full table with evidence: `Project_overview.txt` §6.6. Grouped by when they block:

| Blocks | Gaps |
|---|---|
| **A second real tenant** | G1 isolation, G2 numbering, G4 lifecycle enforcement, G13 backups, G14 object storage, G21 data residency |
| **Selling at all** | G3 platform identity, G9 per-tenant messaging, G12 tenant export/deletion (PDPL), G17 monitoring, G18 public-endpoint protection |
| **Self-service growth** | G5 sign-up/onboarding, G6 plans/limits, G8 usage metering, G15 feature flags |
| **Revenue** | G7 billing of clinics (ZATCA for the operator's own invoices) |
| **Later tiers** | G10 domains, G11 impersonation, G16 announcements, G19 identity across tenants, G20 multi-branch work |

## 6. What already helps the SaaS

- `organization_id` on every root entity; organisation-prefixed file keys.
- Per-organisation catalogues, templates, automations, numbering of financial documents, VAT, currency, time zone.
- One provisioning path (roles + catalogue + communication) reused at creation and boot; insert-only seeding.
- RBAC re-resolved per request — the natural place to intersect grants with entitlements.
- Organisation-aware background jobs; environment-suffixed queues.
- A specialty-agnostic clinical engine with the dental module attached through hooks.
- `three` already in the client (lazy chunk) — reusable for a 3D anatomy scene if chosen (D20).
- A rate-limit helper (`shared/rate-limit.ts`) ready to extend to IP limits.

## 7. Progress snapshot

| Item | Value |
|---|---|
| `phases.md` | Phase 0 8/10 · Phase 1 22/22 · Phase 2 11/11 · Phase 3 all · Phase 4 12/12 · Phase 5 7/13 · Phase 6 1/11 |
| Pending owner walks | M21–M29 (documents, 013–021 quickstarts), 022 print/PDF actions, 023 with real WhatsApp/SMS/SMTP accounts |
| Branch state | 025 branch exists; 024 and 025 specs being written elsewhere |

## 8. Open verification items

| Item | Why it matters | How to verify |
|---|---|---|
| Node.js version (no `engines`, no `.nvmrc`) | Hosting images and CI | Pin `engines.node` and `.nvmrc` (023 plan names Node 24) |
| Cache key tenancy (F13) | Possible cross-tenant cache read | Grep `shared/cache.ts` callers; add a two-tenant cache test |
| How the client stores the refresh token | XSS impact; cookie vs header model for subdomains | Read `client/src/api/client.ts` and auth context |
| File download path | Whether files are served only through authorised endpoints | Read document download controller; test cross-tenant 404 |
| Optional `organization_id` parameters | Full list for R1 | `grep -rn "organization_id?" server/src/modules` |


> **2026-10-12 (feature 027 platform-core):** F3, F6, F7, F8 and F12 and the webhook defects D-1 / D-2 are fixed on branch `027-platform-core`. Numbering: the roadmap's 028–032 read 029–033 (see `specs/README.md`).
