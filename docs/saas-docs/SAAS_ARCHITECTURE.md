# SAAS_ARCHITECTURE — Target architecture

> **2026-10-23**: most of this is built (features 027–038); the operator console is the separate `admin/` app, and MVP
> spec §25–§27 govern where this file differs. Parts marked *later* that were not built (e.g. departments, tenant
> database tiers, integrations) remain proposals; row-level security and clinic addresses are built (028, 034).

> **As of**: 2026-10-08 · **Status**: Proposed unless marked Shipped. Builds on the existing monorepo — **no rewrite,
> no stack change.** Current state: `phases.md` and `docs/status-report.md`. Decisions: [ROADMAP §6](ROADMAP_AND_IMPLEMENTATION.md#6-decision-register).

---

## 1. Principles

1. **Evolve, don't replace.** Express + Prisma + PostgreSQL + Redis + BullMQ on the server; React + Vite + Tailwind 4
   on the client. New workspaces only where a different delivery model is required (the static public site).
2. **Three realms, hard boundaries:** Public · Platform · Tenant. Tokens, routes, origins and audit logs never cross.
3. **Tenant context is derived, never supplied.** It comes from the authenticated session; any id a client sends is an
   ownership question.
4. **Defence in depth.** Application filters (now) + architecture tests (now) + Postgres RLS (later, D1).
5. **Entitlements, not hard-coded tiers.** Business modules ask "is `module.key` entitled?"; plans live in the platform.
6. **Specialty-agnostic core, specialty modules on seams.**
7. **Ports and adapters at every external edge** (storage, channels, payments, e-invoicing, integrations).

## 2. The three layers

```
                                   <brand domain>
             ┌──────────────────────────┼──────────────────────────┐
             │                          │                          │
      PUBLIC (www / apex)        TENANT APP (app.)           PLATFORM (admin.)
      static site + islands      existing React SPA          console SPA (new entry)
             │                          │                          │
     /api/public/* (anonymous,   /api/v1/* (clinic JWT,      /api/v1/platform/* (platform JWT,
      rate-limited, CAPTCHA)      aud=tenant)                  aud=platform, MFA, IP allowlist)
             └──────────────────────────┼──────────────────────────┘
                                        │
                              one API process (Express)
                    ┌──────────┬────────┴───────┬──────────────┐
                 PostgreSQL   Redis          Object storage   Providers
                 (shared)     (sessions,     (S3-compatible)  (WhatsApp, SMS, SMTP,
                              cache, queues)                   payments, e-invoicing)
```

| Layer | Origin | Users | Auth | Code location |
|---|---|---|---|---|
| Public | `www.<domain>` / apex (Arabic at `/`, English at `/en/`) | Anonymous visitors | None; anti-abuse controls | `landing/` workspace (new) + `server/src/modules/public/*` |
| Tenant app | `app.<domain>` (later also `<slug>.<domain>`, custom domains) | Clinic staff | Clinic JWT + refresh (Shipped) | `client/` + existing `server/src/modules/*` |
| Platform | `admin.<domain>` | Platform administrators | Separate realm, TOTP MFA, IP allowlist | `client/` second Vite entry **or** `platform-client/` (D2) + `server/src/modules/platform/*` |

One API process serves all three in v1 (separate routers, middleware stacks and token audiences). Splitting the
platform API into its own process is possible later because it only talks to the shared database and Redis.

## 3. Domains and routing

**Decision (D9, reconciled):** `app.<domain>` is the **only sign-in entry** in v1. Tenant subdomains come later
(feature 030) as a **routing/branding layer**:

| Phase | Behaviour |
|---|---|
| v1 | Everyone signs in at `app.`; the e-mail decides the tenant (global uniqueness, G19). Mails link to `app.`. |
| 030 | `organizations.slug` + `tenant_domains`. `<slug>.<domain>` serves the same SPA with the tenant's logo and name on the sign-in page; after sign-in the **token's** organisation must match the host's organisation, otherwise the user is redirected to the right host. The host never grants access. |
| Enterprise | Verified custom domain (`app.smiledental.com`) with automatic TLS; same rule. |

Implications to keep in mind now: refresh-token transport and cookie scope (D25), CORS allowlist built from
`tenant_domains`, and `CLIENT_URL` resolved per tenant for mail links (R11).

## 4. Identity and authentication

### 4.1 Today (Shipped)

`users` belongs to one organisation and one primary branch; `email` unique across the database; JWT carries
`organization_id` and `branch_id`; roles are per organisation.

### 4.2 Target (Proposed, feature 031, D17)

```
identities (one person)                     organizations
  id, email (unique), password_hash,           │
  mfa, locale, status                          │
        │ 1                                    │ 1
        └──────── n  memberships  n ───────────┘
                     id, identity_id, organization_id,
                     primary_branch_id, status, staff fields,
                     roles (via membership_roles)
```

- Sign-in authenticates the **identity**; if it has one active membership the session opens there; if several, an
  **organisation chooser** follows. The JWT then carries `membership_id`, `organization_id`, `branch_id`.
- Switching organisation = a new token pair, never a parameter.
- Migration path: today's `users` row splits into identity + membership with the same ids reused for memberships so
  every foreign key (`audit_logs.user_id`, `created_by`, …) keeps pointing at the membership. Prepared now by:
  **never adding new code that reads `users.email` to find a tenant** other than the sign-in service.

### 4.3 Realm separation (platform vs tenant)

| | Tenant realm | Platform realm |
|---|---|---|
| Table | `users` (→ memberships) | `platform_admins` |
| Secret | `JWT_SECRET` | `PLATFORM_JWT_SECRET` |
| Audience | `aud=tenant` | `aud=platform` |
| MFA | Optional now → required for Owners/Admins later | **Mandatory TOTP** |
| Lifetimes | 15 min / 7 days | 10 min / 8 h, step-up for destructive actions |
| Guard | `authenticate` rejects `aud≠tenant` | `authenticatePlatform` rejects `aud≠platform` |

## 5. Tenancy model

### 5.1 Hierarchy

```
Platform
 └── Organization (tenant)  type: dental_clinic | clinic | medical_center | hospital | group  (Proposed column)
      ├── Specialties (organization_specialties)          (Proposed)
      ├── Branches (sites) ── Rooms, Working hours, Holidays, Services
      │     └── Departments                                 (later, medical-center stage)
      ├── Users / memberships ── Roles ── Scopes
      ├── Patients (registered at a branch, organisation-wide record)
      └── Settings, catalogues, templates, numbering, subscription
```

### 5.2 Isolation (D1)

| Layer | Now (027 P0) | Later |
|---|---|---|
| Tenant context | A `TenantContext` object built once per request from the JWT (`organization_id`, `branch_id`, `membership/user`, `scopes`, `entitlements`), passed to services | Same |
| Overrides | Every client-supplied `branch_id` / `room_id` / `provider_id` checked with an ownership helper (the `billing.service` `repo.branchOf(branch_id, organization_id)` pattern) | Same |
| Repositories | `organization_id` **required** in every tenant-scoped repository function (no optional parameter) | Same |
| Tables | `organization_id` denormalised on high-traffic tenant tables that today reach it through `branch_id` (`patients`, `encounters`, `treatment_plans`, `appointments`, `documents`, `messages`) | RLS policies keyed on `current_setting('app.organization_id')` set per transaction |
| Tests | Architecture test: no repository signature with `organization_id?`; two-tenant isolation suite per module | RLS contract tests |
| Caches | Every cache key starts with `org:<id>:` (R12) | Same |

RLS with Prisma requires wrapping requests in a transaction that sets the setting (or a Prisma client extension).
It is valuable as a safety net but costs connection-pool behaviour and complexity — schedule after the application
layer is clean, behind **D1**.

### 5.3 Tenant database tiers (later)

| Tier | Storage | When |
|---|---|---|
| Shared | Shared database and schema | Default for every plan |
| Dedicated database | Same schema in its own Postgres database; Prisma client chosen per tenant at the edge of the request | Only for an Enterprise contract that requires it (D1) |
| Dedicated stack | Own deployment | Hospitals / government; out of scope |

The only preparation now: **all data access stays behind repositories** (already enforced by an architecture test).

### 5.4 Numbering (G2, R2)

All human-facing numbers are unique **per organisation**: `(organization_id, patient_number)`,
`(organization_id, encounter_number)`, `(organization_id, plan_number)`, `(organization_id, appointment_number)`;
appointments move from the global Postgres sequence to `nextSequence(org, 'appointments')`. Migration adds and fills
`organization_id` from the branch, then swaps the unique index — no renumbering of existing rows.

### 5.5 Tenant lifecycle (G4)

```
            sign-up / console
                  │
                  ▼
   ┌──────── trialing ────────┐
   │  pay          │ trial ends without payment
   ▼               ▼
 active ◄──── past_due ──grace ends──► suspended (read-only + export) ──retention──► cancelled → deleted
   │  ▲  pay       ▲ renewal fails                       │ pay
   │  └────────────┴─────────────────────────────────────┘
   └── owner cancels ──► cancelled at period end
```

| State | Sign-in | Writes | Automations / jobs | Messages |
|---|---|---|---|---|
| trialing, active | ✓ | ✓ | ✓ | ✓ (within limits) |
| past_due | ✓ + banner | ✓ | ✓ | ✓ |
| suspended | ✓ + banner | ✗ (`GET` only, export allowed) | ✗ | ✗ |
| cancelled | Owner only, export only, until deletion | ✗ | ✗ | ✗ |

Enforced by `requireActiveTenant` (status cached in Redis ~60 s, busted on change) at sign-in, refresh and every
request, and by a `forEachActiveOrganization` helper in every job. Status lives in `subscriptions`; the
`organizations.status` / `subscription_plan` columns leave the tenant's update allow-list (R3, D16).

## 6. Modules, specialties and entitlements

### 6.1 Module registry (code)

A static registry in `server/src/config/modules.ts` (mirrored in the client) names every capability:

| Module key | Covers today | Default in plans (illustrative) |
|---|---|---|
| `core.patients`, `core.scheduling`, `core.today`, `core.encounters`, `core.intake`, `core.followups` | 001, 007, 009, 020, 021 | All |
| `core.documents` | 012 | All |
| `core.plans` | 011 | All |
| `core.billing` | 022 invoices, payments | All |
| `core.billing.insurance` | coverage split, receivables, insurer payments, credit notes | Clinic+ |
| `core.communication.manual` / `.automations.basic` / `.automations.all` | 023 | All / Starter / Clinic+ |
| `core.segmentation` | 024 | Clinic+ |
| `core.reports` | 025 | All (depth by tier) |
| `dental.chart` | 010, 016, 021 | Dental orgs |
| `dental.perio` | 019, 021 | Dental orgs, Clinic+ |
| `dental.perio.research` | ICC, Bland–Altman, cohort export, 3D | Multi-branch+ |
| `clinical.exchange` | FHIR / CSV / QR | Clinic+ |
| `org.multibranch` | branch switcher (R10) | Multi-branch+ |

### 6.2 Specialty registry (data, shared with the public site)

| Table | Columns |
|---|---|
| `specialties` | `id`, `slug` (unique), `name`, `name_ar`, `parent_id` (sub-specialty), `body_regions` text[], `status` (`available` / `partial` / `beta` / `planned` / `in_development` / `requested` / `declined`), `module_keys` text[], `summary`, `summary_ar`, `coverage` JSONB (what is/isn't included, bilingual), `is_featured`, `sort_order`, timestamps |
| `body_regions` | `id`, `slug`, `name`, `name_ar`, `parent_id`, `svg_anchor` / `mesh_key`, `sort_order` |
| `organization_specialties` | `organization_id`, `specialty_id`, `is_primary` |

Platform-owned (global rows), edited only in the console (MVP §26), cached and served read-only at
`GET /api/public/specialties`.

### 6.3 Entitlement resolution

```
entitled(module) = plan.features ∋ module
                   ∧ ¬override(disabled)          (tenant_feature_overrides, expiring)
                   ∧ (module is core ∨ module ∈ ⋃ organization_specialties.module_keys)
                   ∧ global flag enabled            (feature_flags)

effective permission = role grant ∩ entitled(resource's module)
```

- Computed in `permission.service.effectivePermissions` and cached per organisation; returned in the login payload
  so `usePermissions` / `navigation.ts` hide menus and tabs automatically (no new UI pattern).
- `requireFeature(key)` guards sub-features without a permission pair (e.g. automations).
- `enforceLimit(kind)` guards creations against plan limits + overrides (users, providers, branches, monthly
  messages, storage) and answers a translated `402`-style error with an upgrade hint (exact status code: D-level
  detail for the 027 plan).

### 6.4 Clinical extension seams (Shipped) and how a new specialty plugs in

A new specialty module = a folder `server/src/modules/<specialty>/` + client components that:

1. register clinical hooks (`shared/clinical-hooks.ts`) for encounter lifecycle;
2. register timeline / summary / alert / follow-up / planned-work sources;
3. add catalogue seeds (findings, services) keyed by specialty;
4. declare module keys and permission pairs;
5. add guided-visit steps through a step registry (Proposed: generalise the 018 step bar so steps come from enabled
   modules);
6. ship bilingual templates and PDFs.

No core table gains specialty-specific columns; specialty data lives in specialty tables linked to patient /
encounter.

## 7. Files and storage (G14, R6)

- `FileStorage` port (Shipped) gains `S3FileStorage` (any S3-compatible provider; choice tied to D3).
- Keys stay `{organization_id}/…` → per-tenant usage (sum by prefix), export and deletion by prefix.
- Downloads go through an authorised API endpoint that checks tenant + permission + private flag, then either streams
  or returns a **pre-signed URL valid ≤ 5 minutes** (R16). No public buckets. Bucket versioning + lifecycle rules.
- Size accounting: `documents.file_size` + images measured at upload → `tenant_usage_daily.storage_bytes`.

## 8. Messaging per tenant (G9, R5, D6)

```
message ──► driverFor(channel, organization_id)
                 ├── tenant_channel_settings (encrypted credentials, sender, status=verified) → tenant driver
                 └── else platform default (trial / shared number) if plan allows → platform driver
```

- Credentials encrypted with an application key from a secret manager (envelope encryption; key id stored with the
  ciphertext for rotation). Never returned in full by any API.
- WhatsApp webhook resolves the tenant by `phone_number_id` **before** matching `provider_message_id`; per-tenant app
  secret verification.
- HTTP SMS gateway URLs are tenant-configurable → **SSRF control**: provider allowlist or public-IP-only resolution
  with redirects disabled (R15).
- Per-tenant fairness: the `messages` queue limiter gains a per-organisation cap so one tenant's campaign (024) cannot
  starve others' reminders.
- E-mail: per-tenant display name and reply-to; `From` stays on a platform-verified domain unless the tenant verifies
  its own (SPF/DKIM) on Enterprise.

## 9. Background jobs

| Job | Change |
|---|---|
| All existing (`communication:tick`, `billing:overdue`, …) | Iterate with `forEachActiveOrganization`; skip suspended/cancelled |
| `platform:usage` (new, daily) | Writes `tenant_usage_daily` |
| `platform:subscriptions` (new, hourly) | Trial ends, renewals, grace periods, state transitions |
| `platform:exports` (new, on demand) | Whole-tenant export to object storage, signed link to the Owner |
| `platform:deletions` (new, daily) | Executes scheduled deletions after retention + confirmation |

Queue names keep the environment suffix. A queue dashboard is exposed only to the platform console.

## 10. Integrations architecture (later stages)

| Integration | Port | Notes |
|---|---|---|
| Payments (subscriptions) | `PaymentGateway` | KSA-capable provider (D7); webhooks signature-checked |
| E-invoicing | `EInvoicingProvider` | ZATCA Phase 2 for the operator's own invoices (029); patients' invoices later (D15) |
| Insurance claims | `ClaimsGateway` | NPHIES — not planned yet |
| Lab | `LabOrderGateway` | Orders, results, attachments; HL7 v2 / FHIR |
| Imaging | `ImagingGateway` | Orders, reports, DICOM links |
| Pharmacy | `PrescriptionGateway` | e-prescription, fulfilment status |

Common pattern: a **transactional outbox** table written in the same transaction as the business change,
drained by a BullMQ worker that calls the adapter — reliable delivery, retries and an audit trail per tenant. Inbound
webhooks resolve the tenant from a per-tenant endpoint token, never from the payload alone.
Per-tenant connection settings reuse the `tenant_channel_settings` pattern (`tenant_integrations`).

## 11. Public API surface (R14)

`/api/public/*` is a separate router with its own middleware: no auth, IP rate limits, CAPTCHA verification on
writes, strict validators, payload size limits, no audit of anonymous reads, `Cache-Control` on reads.

| Route | Purpose |
|---|---|
| `GET /api/public/specialties` | Body regions + specialties with status and coverage (cached) |
| `GET /api/public/plans` | Public plans for pricing |
| `POST /api/public/specialty-requests` | Demand capture (LANDING §6.4) |
| `POST /api/public/demo-requests` | Demo booking request |
| `POST /api/public/signup` · `/signup/verify` | Self-service sign-up (028 increment B) |
| `POST /api/public/invitations/accept` | Staff invitation acceptance |
| `POST /api/public/events` | Optional first-party funnel events (if D13 chooses first-party analytics) |

The constitution's list of public routes must be amended (MINOR) before these exist.

## 12. Deployment topology

| Stage | Topology |
|---|---|
| Pilot (026) | One region (D3). Static site + SPAs on a CDN; API as a container (Dockerfile added in 026) behind a reverse proxy with TLS; **managed** PostgreSQL with point-in-time recovery; managed Redis (or Redis on the API host with persistence, pilot only); S3-compatible storage; error tracking; uptime checks; off-site encrypted dumps |
| Growth | 2+ API containers behind a load balancer (stateless already: sessions in Redis); separate worker containers running the BullMQ workers (`server.ts` gains a `ROLE=api|worker` switch); read replica for reports (025) |
| Enterprise | Optional dedicated database per tenant; regional deployments if residency requires |

A single VPS (e.g. Docker Compose on one host) is acceptable **for the pilot only** if backups, monitoring and a
restore drill exist; the sizing reference is in `docs/operations/deployment.md` §1. Health-data residency (D3) decides the provider before any real clinic.

CI (026): lint, type-check, both test suites against Postgres + Redis services, build both workspaces, migration
dry-run, dependency audit, container image build.

## 13. Data model additions (summary)

| Area | Tables | Owner spec |
|---|---|---|
| Platform | `platform_admins`, `platform_audit_logs`, `impersonation_sessions`, `feature_flags`, `announcements`, `announcement_dismissals` | MVP §25 |
| Commerce | `plans`, `subscriptions`, `platform_invoices`, `platform_payments`, `tenant_limit_overrides`, `tenant_feature_overrides`, `tenant_usage_daily` | MVP §25 |
| Growth | `specialties`, `body_regions`, `specialty_requests`, `leads`, `lead_events`, `demo_requests`, `signup_attempts` | LANDING §9, MVP §26 |
| Tenant config | `organization_specialties`, `tenant_channel_settings`, `tenant_domains`, `tenant_integrations` (later) | here |
| Changes | `organizations` (+`type`, `slug`, `country`, `onboarding_completed_at`, `deleted_at`; status/plan leave the allow-list) · `organization_id` added to `patients`, `encounters`, `treatment_plans`, `appointments` (+ others in §5.2) · `audit_logs.impersonator_id` | R2, R3, R7 |
| Identity (031) | `identities`, `memberships`, `membership_roles` | §4.2 |

## 14. Architecture decision records to write

| ADR | Topic | Decision ref |
|---|---|---|
| ADR-001 | Shared schema + app-level isolation; RLS later | D1 |
| ADR-002 | Separate platform realm and origin | D2 |
| ADR-003 | Central sign-in; subdomains as routing only | D9 |
| ADR-004 | Identity + memberships migration | D17 |
| ADR-005 | Module registry and entitlement resolution | — |
| ADR-006 | Specialty registry as platform data | D18 |
| ADR-007 | Static-first public site in its own workspace | D20, D23 |
| ADR-008 | Per-tenant secrets with envelope encryption | D6 |
| ADR-009 | Outbox for integrations | — |
| ADR-010 | Hosting region and providers — options, prices and residency rules: `docs/operations/hosting.md` | D3 |
