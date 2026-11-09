# ROADMAP_AND_IMPLEMENTATION — Sequence, prerequisites, prompts, decisions

> **2026-10-23**: §1–§5 and §8 are **historical** — the feature numbers here are the old ones (shifted from 028 on, see
> `specs/README.md`), and everything through 038 is merged (see `phases.md`). The §6 decision register is **live**.

> **As of**: 2026-10-08 · **Status**: 024–026 **Planned**; everything from 027 on **Proposed**.
> This file holds the **single decision register** (§6) used by all documents.

---

## 1. Sequence

```
NOW   bugfix/tenant-branch-override  (F1, F2 — critical, small)
  │
  ▼
024 segmentation-consent ─► 025 reporting-dashboard ─► 026 pilot-readiness (+ security baseline, D14)
                                                              │
                                                              ▼
                                   027 platform-super-admin  (P0 tenancy → P1 console → P2 lifecycle/plans/registry → P3 growth)
                                          │                         │
                                          │                         └──► 028-A public site & demand capture   (D26: may start after 027 P2)
                                          ▼
                                   028-B self-service sign-up & onboarding
                                          │
                                          ├──► 029 subscription-billing   (parallel with 028-B once plans exist)
                                          ▼
                                   030 tenant-data-lifecycle-domains
                                          ▼
                                   031 identity-memberships (multi-organisation users)
                                          ▼
                                   032 second-specialty (chosen from demand data, PRODUCT_VISION §7.3)
```

Why this order:

- **F1/F2 now:** a critical cross-tenant read/write; a two-line ownership check plus tests. Do not wait for 027.
- **025 before 027:** the console's revenue and usage views reuse its reporting and caching patterns.
- **026 before any real tenant:** hosting, backups, CI, security baseline, demo data.
- **027 before 028-B:** self-sign-up without lifecycle, limits and per-tenant channels would let trials send WhatsApp
  from the operator's number with no ceiling.
- **028-A early (D26):** demand capture and demo requests need only the registry, leads and the public API — the
  sooner the site runs, the sooner the specialty data accumulates.
- **031 after 030:** identity changes touch sign-in, tokens, audit FKs and domains; do them once the tenant edge is
  stable.

## 2. Milestones and exit criteria

| Milestone | Contents | Exit criteria |
|---|---|---|
| **M0 Safe core** | bugfix F1/F2 | Isolation tests for patients list/search/advanced search and waitlist pass with a second organisation |
| **M1 Pilot-ready** | 024, 025, 026 | One real clinic runs a full week in production; backups + restore drill done; CI green; no Critical/High open in CURRENT_STATE §4 except G-items scheduled for 027 |
| **M2 Multi-tenant core** | 027 P0–P1 | Two tenants in production without collision or cross-reads; operator console read-only; platform audit live |
| **M3 Commercial controls** | 027 P2–P3, 028-A | Plans, limits, entitlements, lifecycle enforced; public site live with journey, demand capture and demo requests |
| **M4 Self-service** | 028-B, 029 | A clinic signs up, configures, books in ≤ 15 min, converts to paid by card; operator invoices issued per ZATCA Phase 2 (verified) - **status 2026-11-06: not met** - card conversion is unavailable (`PAYMENT_GATEWAY` accepts only `sandbox` / `none`, `none` in production, `server/src/config/env.ts`) and platform e-invoices run on the sandbox provider only (`EINVOICE_PROVIDER` accepts only `sandbox`), so they print as test documents |
| **M5 Lifecycle & scale** | 030, 031 | Export and deletion working; subdomains; doctors with memberships in several clinics |
| **M6 Second specialty** | 032 | First non-dental organisation live with design partners |

## 3. Spec Kit preparation (before 027)

The constitution requires every `/speckit-specify` prompt to cite the MVP spec and `phases.md`. Before 027:

1. **MVP spec v1.19**
   - New **§25 Platform (SaaS) Administration** — the operator console's entities (platform, commerce), tenant status
     machine (SAAS_ARCHITECTURE §5.5), plans/limits/entitlements and module registry (§6), platform endpoints, rules.
   - New **§26 Public site, specialty registry and growth** — specialties, body regions, organisation specialties,
     specialty requests, leads, demo requests, public endpoints (SAAS_ARCHITECTURE §11), sign-up and invitations.
   - Amend §5 (organisation `type`, `slug`, `country`; status/plan platform-controlled; `POST /organizations` moves to
     the platform), §6 (platform realm; MFA; invitations; refresh-token transport per D25), §13 rule 21 (per-tenant
     channels), §17 (`impersonator_id`), §19 (per-organisation numbering), §20 (platform roles; entitlement
     intersection), §23 (multi-tenancy/SaaS in scope; departments and hospital still out), App. B (new variables:
     `PLATFORM_JWT_SECRET`, `ENCRYPTION_KEY`/KMS ref, `S3_*`, `CAPTCHA_*`, `PUBLIC_SITE_URL`, `PLATFORM_ALLOWED_IPS`).
2. **`phases.md` Phase 7 — SaaS Platform**: tenant isolation hardening · per-organisation numbering · platform admin
   realm · tenants console · tenant lifecycle · plans, limits and entitlements · module registry · usage metering ·
   feature flags · announcements · support tools and impersonation · platform health · per-tenant messaging channels ·
   specialty registry · leads and specialty demand · public site · self-service sign-up · onboarding checklist · staff
   invitations · subscription billing · dunning · revenue metrics · tenant export and deletion · tenant domains ·
   identity memberships.
3. **Constitution 1.2.0 (MINOR)**: public routes list gains `/api/public/*` and invitation acceptance; a second
   authentication realm (platform); the `landing/` workspace as an allowed technology (Complexity Tracking).
4. Add the prompts of §5 to `specs/README.md`.

## 4. Prerequisite refactors

| # | Refactor | Where | Milestone |
|---|---|---|---|
| R1 | Validate every `branch_id` / foreign-id override against the caller's organisation; make `organization_id` required in tenant repositories; architecture test | `patient.controller.ts` (list, search, advanced search), `patient.repository.ts`, `waitlist.service.ts`, any `q.branch_id ?? actor.branch_id` | **M0** (F1/F2), rest M2 |
| R2 | Per-organisation numbering: denormalise `organization_id` onto `patients`, `encounters`, `treatment_plans`, `appointments`; unique `(organization_id, number)`; appointments via `nextSequence` | `schema.prisma`, `shared/sequence.ts`, `appointment.repository` | M2 |
| R3 | Tenant status enforcement (`requireActiveTenant`, job helper); remove `status`/`subscription_plan` from the allow-list; move `POST /organizations` to the platform | `auth.service.ts`, `role.middleware.ts`, `organization.constants.ts`, `communication.triggers.ts`, `billing.service.markOverdue` | M2 |
| R4 | `enforceLimit(kind)`, `requireFeature(key)`, entitlement intersection | `middleware/`, `permission.service.effectivePermissions`, client `usePermissions` | M3 |
| R5 | Per-tenant channel credentials (encrypted), webhook routing by phone number id, per-tenant sender/reply-to, per-tenant queue fairness | `shared/channels/*`, `modules/webhook/*`, `modules/communication/*`, `shared/mailer.ts`, `message.queue.ts` | M2 |
| R6 | S3-compatible `FileStorage` driver | `shared/storage.ts`, `config/env.ts` | M1 |
| R7 | `audit_logs.impersonator_id` | `modules/audit/*`, migration | M2 |
| R8 | Production baseline: CORS allowlist, security headers/CSP, IP rate limits on auth, deep health/readiness, structured logs with redaction, error tracking, refresh-token transport (D25) | `app.ts`, `shared/rate-limit.ts`, client auth | M1 |
| R9 | Track the Cairo fonts in git (fix `Fonts/` ignore rule) | `.gitignore`, `client/public/fonts/cairo/*` | M1 |
| R10 | Branch switcher and per-user branch access | spec §6 rule 4, `users`, client shell | Multi-branch tier |
| R11 | Tenant-aware links in mails | `auth.service.forgotPassword`, invitations | M3/M5 |
| R12 | Organisation-prefixed cache keys + two-tenant cache tests | `shared/cache.ts` and callers | **M1** (verify F13) |
| R13 | `organizations.type`, `organization_specialties`, module registry (`config/modules.ts`) | schema, `config/`, provisioning | M3 |
| R14 | `/api/public/*` router with its own middleware (rate limits, CAPTCHA, validators, caching) | `app.ts`, `modules/public/*` | M3 |
| R15 | SSRF guard for tenant-configurable outbound URLs | `shared/http-guard.ts` (new), channel drivers | M2 |
| R16 | Authorised file downloads with short-lived pre-signed URLs | document/image download controllers, storage port | M1 (with R6) |

## 5. Ready-to-paste prompts

### Bugfix — tenant branch override (now)

```
Fix a cross-tenant read and write: GET /patients?branch_id=, GET /patients/search?branch_id= and POST /patients/search accept a branch_id from the client without checking that the branch belongs to the caller's organisation (patient.controller getPatients/searchPatients/advancedSearch → patient.service listPatients/searchPatients/advancedSearch), and waitlist.service.listWaitlist expires entries of the requested branch before its organisation-scoped read. Write failing tests first with two organisations (tenant B's token with tenant A's branch id → 404 for lists/search, no rows changed by the waitlist sweep), then apply the billing.service pattern repo.branchOf(branch_id, organization_id) before any use of an override. Grep every "branch_id ??" and "organization_id?" in server/src/modules and list the remaining call sites in the PR description for R1. No behaviour change for same-organisation requests; bilingual error messages unchanged.
```

### 027 — platform-super-admin

```
/speckit-specify Platform super-admin, tenant lifecycle and specialty registry — implements MVP Spec §25 Platform (SaaS) Administration and §26 Public site, specialty registry and growth (amendment v1.19) and amends §5, §6, §13 rule 21, §17, §19, §20, §23 and App. B; covers phases.md Phase 7 "Tenant isolation hardening", "Per-organisation numbering", "Platform admin realm", "Tenants console", "Tenant lifecycle", "Plans, limits and entitlements", "Module registry", "Usage metering", "Feature flags", "Announcements", "Support tools and impersonation", "Platform health", "Per-tenant messaging channels", "Specialty registry" and "Leads and specialty demand". P0 user stories first: every client-supplied branch or foreign id checked against the caller's organisation and organization_id required in tenant repositories (architecture test); per-organisation numbering for patients, encounters, treatment plans and appointments with data-step migrations and no renumbering; requireActiveTenant at sign-in, refresh, every request and in every job (suspended = read-only + export, cancelled = owner export only); status and subscription_plan removed from the tenant's PUT /organizations/:id and POST /organizations moved to the platform; per-tenant encrypted channel credentials with platform defaults by plan, WhatsApp webhook routed by phone number id, SSRF guard on configurable URLs; organisation-prefixed cache keys; audit_logs.impersonator_id. Then: a separate platform realm (platform_admins, PLATFORM_JWT_SECRET, aud=platform, mandatory TOTP, IP allowlist, step-up for destructive actions) with roles platform_owner, platform_support, platform_finance, platform_viewer and a replayed platform permission matrix; console screens overview, tenants list and detail, plans, usage and limits, health and BullMQ queues, support tools (reset owner password through the existing reset flow, resend invite, unlock, revoke sessions, time-boxed read-only impersonation with a reason, full mode only with the clinic Owner's in-app approval), feature flags, bilingual announcements in the tenant bell via registerAlertSource, platform audit log, settings; organizations.type and organisation specialties; a module registry with entitlement = plan features ∩ overrides ∩ specialties intersected with role grants in effectivePermissions, enforceLimit and requireFeature; a daily tenant_usage_daily job; the specialty and body-region registry with lifecycle statuses (requested, planned, in_development, beta, partial, available, declined) and bilingual coverage; leads, lead events, specialty requests and demo requests with consent records, attribution, dedup and erasure. Every platform request recorded in an immutable platform audit log; no patient data on platform screens; two-tenant isolation tests for every tenant route touched; every string in English and Arabic.
```

### 028 — landing-page-onboarding (two increments)

```
/speckit-specify Public site, specialty journey and self-service onboarding — implements MVP Spec §26 (v1.19: public endpoints GET /api/public/specialties, GET /api/public/plans, POST /api/public/specialty-requests, POST /api/public/demo-requests, POST /api/public/signup, POST /api/public/signup/verify, POST /api/public/invitations/accept, all rate-limited by IP and contact, CAPTCHA-protected and validated; tenant provisioning through one provisionTenant service; onboarding checklist; staff invitations by single-use link) and §6 (an invitation is accepted like rule 10's password reset and signs the user in); covers phases.md Phase 7 "Public site", "Self-service sign-up", "Onboarding checklist", "Staff invitations" and Phase 6 "User documentation / guide" (partial). Increment A: an Arabic-first bilingual static-first site in its own landing/ workspace (Arabic at /, English at /en/, hreflang) on the client design tokens and the self-hosted Cairo font, with the specialty journey — "Hi, Doc." welcome, explore by body (layered SVG anatomy, keyboard and touch accessible, reduced-motion and no-JS fallbacks) or browse all specialties, statuses read from the registry snapshot at build time (available → personalised workspace and a guided screenshot tour; partial → included / not yet; beta, planned and requested → honest "not yet" with Request my specialty and design-partner options, real request counts only at ≥ 10), specialty request and demo request forms with consent capture creating leads in the console, static indexable pages per available/partial/beta specialty, the classic sections (value propositions, feature blocks, security, pricing from public plans, FAQ, final CTA), legal pages, and privacy-first funnel analytics without personal data. Increment B: sign-up with e-mail and/or SMS verification, the specialty pre-filled from the journey (only available or partial selectable), provisionTenant (organisation, main branch, owner, roles, catalogue, templates, services, trial subscription, specialties), an onboarding checklist linking the existing settings pages, invitations, and a target of a first appointment within 15 minutes of sign-up recorded in quickstart.md. Lighthouse ≥ 90 for performance, accessibility and SEO on mobile in both languages; no claim the product cannot back (ZATCA, NPHIES, HIPAA, unbuilt specialties, mobile apps, Hijri calendar, hosting country); constitution MINOR amendment for the public routes and the new workspace; every string in English and Arabic.
```

### 029 — subscription-billing

```
/speckit-specify Subscription billing for clinics — implements MVP Spec §25 (v1.19: subscriptions, platform invoices and payments, plan changes with proration, trial conversion, renewals, grace periods and dunning; a PaymentGateway port with one KSA-capable driver chosen by the owner for mada, Visa, Mastercard and Apple Pay with tokenised renewals; bank-transfer invoices for yearly and enterprise plans recorded in the console; the operator's own B2B tax invoices issued as ZATCA Phase 2 e-invoices through an EInvoicingProvider port; VAT 15 %; SAR) and §18 (Subscription and platform-invoice state machines); covers phases.md Phase 7 "Subscription billing", "Dunning" and "Revenue metrics". A failed renewal retries on a schedule and notifies the tenant Owner; after the grace period the tenant becomes read-only (records readable and exportable, nothing deleted); the Owner sees plan, usage against limits, invoices and payment method on a Subscription page; every gateway callback is signature-checked, idempotent and recorded; the console shows MRR, ARR, net new MRR, churn, ARPA and trial conversion reconciled to invoices. Card data never touches our servers. Every route guarded (tenant Owner or platform finance), audited, and every string in English and Arabic.
```

### 030 — tenant-data-lifecycle-domains

```
/speckit-specify Tenant data lifecycle and domains — implements MVP Spec §25 (v1.19: whole-tenant export as JSON/CSV plus files from the organisation's storage prefix, delivered by a short-lived link to the Owner; scheduled deletion after the contractual retention period with Owner confirmation and platform-owner step-up; PDPL data-subject requests recorded; documented backups and quarterly restore drills) and §5 (organisation slug; tenant subdomains and verified custom domains with automatic TLS; CORS and mail links per tenant domain; the host never grants access — a token whose organisation differs from the host's is redirected to the right host); covers phases.md Phase 7 "Tenant export and deletion" and "Tenant domains". Medical-record retention decides what deletion removes and when (legal review recorded in research.md); every export and deletion is audited in both audit logs; every string in English and Arabic.
```

### 031 — identity-memberships

```
/speckit-specify Identity and memberships — implements MVP Spec §6 amendment (v1.20: an identity signs in once; memberships link an identity to organisations with roles, primary branch and staff fields; an organisation chooser after sign-in when several memberships are active; switching organisation issues a new token pair; e-mail unique per identity, not per organisation) and §5 (users split into identities and memberships, membership ids reuse existing user ids so every foreign key keeps its target); covers phases.md Phase 7 "Identity memberships". Migration with a data step and a rollback plan; invitations attach a membership to an existing identity when the e-mail is known; impersonation, audit and sessions keyed by membership; MFA on the identity; isolation tests proving a membership in organisation A never yields data of organisation B; every string in English and Arabic.
```

### 032 — second-specialty (template)

```
/speckit-specify <Specialty> module — implements MVP Spec §27 <Specialty> (v1.x, written with design-partner clinics) on the existing clinical seams (clinical-hooks, timeline/summary/alert/follow-up/planned-work sources, guided-visit step registry), with its own tables linked to patient and encounter, a catalogue seed (findings, services) keyed by specialty, module keys and permission pairs, bilingual templates and PDFs, and a guided tour for the public site; the specialty's registry status moves beta → available only when the acceptance criteria and the design partners' walk are complete; no core table gains specialty-specific columns; every string in English and Arabic.
```

## 6. Decision register

Status: **Open** unless noted. D1–D16 come from `Project_overview.txt` Appendix A; D17–D26 are new.

| ID | Decision | Options | Recommendation | Needed by |
|---|---|---|---|---|
| D1 | Tenancy model | Shared schema + app filters; + RLS; schema/DB per tenant | Shared schema; fix G1/G2; RLS later; dedicated DB only for an Enterprise contract | 027 |
| D2 | Where the console lives | Separate app on `admin.`; second Vite entry; routes in the clinic app | Separate origin; second entry of the client build (shares the kit) | **Decided 2026-10-12**: separate app `admin/` on `admin.<domain>`, kit shared through `packages/ui` (built in 027) |
| D3 | Hosting region/provider for health data | In-Kingdom region or local provider; nearby regions | Legal advice on PDPL transfers and health rules **before any real clinic** | 026 |
| D4 | Pricing and metering | Clinic tiers vs seats; message quotas vs pass-through; caps | Tiers with included messages/storage, hard caps + upgrade prompt | 027 P2 |
| D5 | Trial | 14/30 days; card or not; features | 14 days, no card, Clinic-tier features | 028-B |
| D6 | WhatsApp model | Shared number; own WABA per clinic; both | Own number on paid plans; shared only for trials with low caps | 027 P0 |
| D7 | Subscription payment gateway | Moyasar, Tap, HyperPay, PayTabs, Checkout.com | One KSA gateway with mada + Apple Pay + tokenised renewals; verify terms (**Uncertain**) | 029 |
| D8 | Impersonation policy | None; read-only with reason; full with approval | Read-only with reason + banner; full only with Owner's in-app approval | 027 P5 |
| D9 | Domains | Single `app.`; subdomains; custom domains | Central sign-in at `app.`; subdomains/custom domains as routing in 030 | 030 |
| D10 | Retention vs deletion | Delete after N days; anonymise; hand over and delete | Export to clinic, deletion after contractual period — legal review | 030 |
| D11 | One e-mail in several clinics (v1) | Global uniqueness; per-org with chooser | Global for v1; memberships in 031 (see D17) | — (Decided by D17) — **Done**: memberships per clinic, merged in 035 (2026-10-23) |
| D12 | Brand name and domain | — | Required before 028-A | 028-A |
| D13 | Analytics and cookies | None; privacy-friendly tool; first-party events; marketing stack | Privacy-friendly or first-party, no PII, cookie-light | 028-A |
| D14 | Where P0 hardening goes | 026 or 027 | Security items (F1/F2 now; R6, R8, R9, R12, R16, backups) in 026; tenancy items in 027 | 026 |
| D15 | ZATCA scope | Operator's invoices only; also clinics' patient invoices | Operator invoices in 029; patient e-invoicing as its own feature after tax advice | 029 |
| D16 | Suspension semantics | Locked out; read-only; read-only + export | Read-only + export | 027 P0 |
| D17 | When to introduce identity + memberships | v1; 031; never | 031, after 030; no new code that makes it harder | **Done** in 035 (identity + memberships, merged 2026-10-23) |
| D18 | Specialty taxonomy and curation | Owner curates; clinical advisor; import a standard list | Owner curates with a clinical advisor; dental sub-specialty coverage reviewed by a dentist before publishing | 028-A |
| D19 | Demo format | Screenshot tour; video; live sandbox | Guided screenshot tour in 028-A; sandbox tenant later | 028-A |
| D20 | Anatomy rendering | Layered SVG; three.js 3D; video | SVG v1; optional 3D on capable devices later; licence-checked artwork | 028-A |
| D21 | Public demand counts | Never; real counts above threshold | Real qualified counts, rounded down, shown at ≥ 10, switchable per specialty | 028-A |
| D22 | Lead management | CRM-lite in console; external CRM | CRM-lite in console first (data stays in our region); export/integrate later if sales grows | 027 P3 |
| D23 | Landing visual direction | Dark premium stage + light page; fully dark; app's light style | Dark journey stage, light classic page, shared tokens and Cairo | 028-A |
| D24 | Market order | KSA → GCC; add Egypt/Jordan early | KSA first; GCC next; Egypt/Jordan after a market and tax review | 028-A copy, 029 tax |
| D25 | Refresh-token transport | Body/localStorage; `HttpOnly` cookie | `HttpOnly; Secure; SameSite` cookie on the API host + CSRF check on refresh; access token in memory | **Done** in 026 (merged 2026-10-11) |
| D26 | Ship the public site before self-sign-up | Wait for 028-B; ship 028-A after 027 P2–P3 | Ship 028-A early to start collecting demand and demo requests | 027 planning |

## 7. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Multi-specialty vision dilutes dental focus | Medium | High | Second specialty only from measured demand + design partners (032); dental remains the proof point |
| Cross-tenant data leak | Medium today | Critical | M0 bugfix, isolation checklist and suite, architecture tests, RLS later |
| Over-investing in the 3D landing | Medium | Medium | SVG v1, budgets in LANDING §12, measure funnel before 3D |
| Regulatory blockers (residency, PDPL, ZATCA) | Medium | High | Legal review in 026; no claims; architecture ready for in-Kingdom hosting |
| WhatsApp BSP/template approval delays | High | Medium | SMS/e-mail fallback; start provider onboarding during 026 |
| Fake or spam specialty requests skew demand | Medium | Medium | CAPTCHA, verification for "qualified", dedup, rate limits |
| Owner bandwidth (manual walks, decisions) | High | Medium | Decision register with "needed by"; batch walks per milestone |
| Pricing mismatch with the market | Medium | Medium | Placeholders until D4 research; design-partner discounts |
| Migration errors on numbering/identity | Low | High | Data-step migrations, dry runs on a production copy, rollback plans |

## 8. Definition of done (every SaaS feature)

- Spec cites MVP spec section(s) and `phases.md` items; plan has Complexity Tracking for any new dependency/workspace.
- All acceptance criteria met; click counts recorded in `quickstart.md`.
- Tests: unit, integration, RBAC/platform matrix, **two-tenant isolation**, lifecycle where relevant, i18n parity,
  client component tests; both suites green in CI.
- Security checklist (SECURITY_AND_COMPLIANCE §9) ticked.
- Migrations reviewed (no destructive change without a recorded reason and rollback).
- Bilingual copy reviewed by an Arabic-first writer.
- `phases.md`, `docs/status-report.md` and `CLAUDE.md` counts updated.
- Owner walk done (or listed as pending with an M-number).
