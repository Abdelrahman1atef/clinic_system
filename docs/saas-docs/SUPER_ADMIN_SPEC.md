# SUPER_ADMIN_SPEC — Platform operator console

> **As of**: 2026-10-08 · **Status**: everything **Proposed** (feature 027, with parts in 028–030).
> Extends `Project_overview.txt` §7 with the growth screens from the landing idea (specialties, demand, leads, funnel).
> Architecture context: [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). Security rules: [SECURITY_AND_COMPLIANCE.md](SECURITY_AND_COMPLIANCE.md).

---

## 1. Purpose and principles

The console lets the operator **see every tenant, its plan, usage, health and money, the market's demand, and act on a
tenant without touching the database.**

1. **Separate realm** — platform admins are not clinic users; tokens never cross (SAAS_ARCHITECTURE §4.3).
2. **No patient data by default** — counts and metadata only. Clinical data needs time-boxed, reasoned, audited
   impersonation that the clinic sees.
3. **Everything audited** — reads included, with a required reason for tenant-affecting actions.
4. **Least privilege** — four roles; destructive actions need step-up re-authentication.
5. **Same product quality** — bilingual (EN/AR), same design system, same API envelope, same click discipline.
6. **Not a backdoor** — the console calls the same services as the app (e.g. `forgotPassword`), never raw SQL.

## 2. Platform roles and permission matrix

| Resource × action | owner | support | finance | viewer |
|---|---|---|---|---|
| overview, health, queues: read | ✓ | ✓ | ✓ | ✓ |
| queues: retry failed | ✓ | ✓ | — | — |
| tenants: read (profile, usage, staff metadata) | ✓ | ✓ | ✓ | ✓ |
| tenants: create, edit profile | ✓ | ✓ | — | — |
| tenants: suspend / reactivate / extend trial | ✓ | ✓ | ✓ (billing reasons) | — |
| tenants: cancel, schedule deletion, export | ✓ | — | — | — |
| tenants: change plan, override limits | ✓ | — | ✓ | — |
| features: toggle global / per tenant | ✓ | — | — | — |
| support tools (reset owner password, unlock, revoke sessions, resend invite) | ✓ | ✓ | — | — |
| impersonation read-only | ✓ | ✓ | — | — |
| impersonation full | ✓ (with clinic Owner approval, D8) | — | — | — |
| plans: write | ✓ | — | — | — |
| subscriptions, invoices, payments: read | ✓ | — | ✓ | ✓ |
| invoices: mark paid / void / retry | ✓ | — | ✓ | — |
| revenue: read | ✓ | — | ✓ | ✓ |
| announcements: write | ✓ | ✓ | — | — |
| specialties: write | ✓ | — | — | — |
| specialty demand, funnel: read | ✓ | ✓ | ✓ | ✓ |
| leads: read / update / assign | ✓ | ✓ | ✓ (read) | ✓ (read) |
| channel settings (tenant credentials): write | ✓ | ✓ (verify only) | — | — |
| platform audit log: read | ✓ | ✓ (own + tenant) | — | — |
| settings, platform admins: write | ✓ | — | — | — |

Implemented as a `PLATFORM_PERMISSION_MATRIX` in `server/src/config/platform-permissions.ts`, replayed by tests like
the tenant matrix. Platform roles are fixed in v1 (no custom platform roles).

## 3. Screens

Navigation groups: **Operate** (Overview, Tenants, Health & jobs, Support) · **Commerce** (Plans, Subscriptions &
invoices, Usage & limits, Revenue) · **Growth** (Leads, Specialties, Specialty demand, Funnel) · **Platform**
(Feature flags, Announcements, Audit log, Settings).

### 3.1 Overview
Tiles: tenants by status · sign-ups 7/30 days · trials ending this week · MRR and change · failed payments ·
messages today by channel · queue health · errors in the last hour · **new leads and specialty requests this week**.
Every tile drills into its screen with the filter applied.

### 3.2 Tenants list
Columns: name EN/AR, slug, type, specialties, plan, status, trial end, branches, active users (30 d), patients,
messages this month, storage, MRR, created, last activity. Search, filters (status, plan, country, specialty, type),
CSV export (audited).

### 3.3 Tenant detail
Header: name, status chip, plan, country, owner contact, quick actions (suspend / reactivate, extend trial, change
plan, impersonate, reset owner password).
Tabs:

| Tab | Content | Actions |
|---|---|---|
| Profile | Organisation fields, type, specialties, VAT number, CR, country, slug, domains, notes (platform-only) | Edit profile, set specialties |
| Subscription | Plan, cycle, period, status history, invoices, payment method (masked) | Change plan, extend trial, cancel at period end |
| Usage | Charts vs limits (users, providers, branches, patients, messages, storage) | Override a limit (reason + expiry) |
| Staff | Counts by role, owners, last sign-in, locked accounts — **no patient data** | Unlock, revoke sessions, resend invite, reset owner password |
| Branches | Codes, countries, active status | — |
| Channels | WhatsApp / SMS / e-mail: provider, sender, verified, last error | Verify, disable, switch to platform default |
| Features | Entitled modules with source (plan / override / specialty), overrides | Toggle override (reason + expiry) |
| Support access | Impersonation sessions (past and active) | Start / end session |
| Data | Last export, deletion schedule, retention date | Export, schedule deletion (owner only, step-up) |
| Audit | Platform actions on this tenant | Filter, export |

### 3.4 Plans
Plans with code, names EN/AR, monthly/yearly prices (SAR), limits, module keys, public flag, sort order, status.
Create, edit (price changes apply at next renewal), retire (never delete a plan in use). Preview of the public
pricing card.

### 3.5 Subscriptions & invoices
Subscriptions by status, renewals due, dunning stage; platform invoices with ZATCA status; payments and refunds.
Mark paid (bank transfer, with reference), void, retry charge, resend invoice.

### 3.6 Usage & limits
Tenants near (≥ 80 %) or over limits per metric; override with reason and expiry; trend sparkline per tenant.

### 3.7 Revenue
MRR, ARR, net new MRR (new, expansion, contraction, churn), logo and revenue churn, ARPA, trial conversion — by month
and plan. Export.

### 3.8 Health & jobs
API / DB / Redis / storage status; worker heartbeats; BullMQ queues (`audit`, `billing`, `messages`,
`communication`, `platform-*`) with waiting / active / delayed / failed; webhook errors; failed messages by tenant.
Retry failed jobs; pause a tenant's automations (reason).

### 3.9 Support tools
Search a staff member by e-mail across tenants (metadata only). Reset owner password (sends the existing reset link —
the console never sets a password), resend invite, unlock (clears lockout keys), revoke all sessions, start
impersonation (§6).

### 3.10 Feature flags
Global flags (key, description, default) and per-tenant overrides with reason and expiry; scheduled enablement.

### 3.11 Announcements
Bilingual title/body, severity, audience (all / plans / specialties / tenants), start/end, dismissible. Shown in the
tenant bell via `registerAlertSource`.

### 3.12 Leads & demo requests
A light CRM (D22): every demo request, specialty request and unconverted trial becomes a lead.

| Field | Notes |
|---|---|
| Source | `demo_request` / `specialty_request` / `trial` / `manual` / `referral` |
| Contact | Name, clinic, role, city, country, phone, e-mail, preferred language |
| Interest | Specialty, plan interest, branches, staff size |
| Consent | Contact consent and marketing consent with timestamps and text version |
| Status | `new` → `contacted` → `qualified` → `demo_scheduled` → `trial` → `won` / `lost` (reason) / `nurture` |
| Owner | Assigned platform admin |
| Timeline | Lead events (status changes, notes, calls, linked tenant on conversion) |
| Attribution | UTM source/medium/campaign, landing path, first specialty explored |

Actions: assign, change status, add note, open WhatsApp click-to-chat, convert to tenant (pre-fills sales-led
creation), merge duplicates, export (audited), **erase on request** (PDPL).

### 3.13 Specialties
The registry that drives the public site (SAAS_ARCHITECTURE §6.2): tree of body regions → specialties →
sub-specialties; status, module keys, bilingual summary and coverage ("included / not yet included"), featured flag,
sort order. Changing a status to `available` requires the module keys to exist in code (validated). Preview of the
public card per language.

### 3.14 Specialty demand
| Specialty | Status | Requests (30 d / all) | Qualified | Design-partner offers | Countries | Trend |
|---|---|---|---|---|---|---|

Drill-down lists the underlying leads. A **score** column applies PRODUCT_VISION §7.3 weights. Action: move a specialty
along its lifecycle (`requested → planned → in_development → beta → available`) with a note; optionally notify
requesters who opted in ("Your specialty is now in beta").

### 3.15 Funnel
The landing funnel from LANDING §8 events: visitors → journey started → specialty selected → available vs
unavailable → demo viewed → CTA clicked → demo requested / sign-up started → verified → first appointment →
paid. Filters: date, language, country, device, specialty, campaign. Shows the step with the biggest drop.

### 3.16 Platform audit log
Every platform request: actor, role, action, target, tenant, reason, IP, user agent, before/after. Filters, export.
Immutable (same trigger pattern as `audit_logs`).

### 3.17 Settings and platform admins
Platform default providers (WhatsApp BSP, SMS, SMTP), payment gateway, e-invoicing provider, sign-up switches (trial
length, card required, allowed countries, CAPTCHA), legal document versions, maintenance banner; platform admins
(invite, role, MFA reset with dual control, deactivate).

## 4. Data model

| Table | Key columns | Notes |
|---|---|---|
| `platform_admins` | `id`, `email` unique, `password_hash`, `name`, `role` enum, `mfa_secret` (encrypted), `mfa_enabled`, `recovery_codes_hash`, `status`, `last_login_at`, timestamps | Outside every organisation |
| `platform_audit_logs` | `id`, `platform_admin_id`, `action`, `target_type`, `target_id`, `organization_id`, `reason`, `changes` JSONB, `ip_address`, `user_agent`, `created_at` | Immutable trigger |
| `impersonation_sessions` | `id`, `platform_admin_id`, `organization_id`, `target_user_id`, `mode` (`read_only`/`full`), `reason`, `approved_by_user_id`, `started_at`, `expires_at`, `ended_at` | |
| `plans` | `id`, `code` unique, `name`, `name_ar`, `price_monthly`, `price_yearly`, `currency`, `limits` JSONB, `module_keys` text[], `is_public`, `sort_order`, `status` | |
| `subscriptions` | `id`, `organization_id`, `plan_id`, `status`, `trial_ends_at`, `current_period_start/end`, `billing_cycle`, `cancel_at`, `grace_ends_at`, `provider`, `provider_customer_id`, `provider_token_ref`, timestamps | Partial unique: one live per organisation |
| `platform_invoices` | `id`, `organization_id`, `subscription_id`, `number`, `issue_date`, `due_date`, `subtotal`, `vat_amount`, `total`, `currency`, `status`, `zatca_uuid`, `zatca_status`, `qr_payload`, `pdf_key`, `provider_payment_id` | 029 |
| `platform_payments` | `id`, `platform_invoice_id`, `amount`, `method`, `provider_ref`, `status`, `received_at` | 029 |
| `tenant_usage_daily` | `organization_id`, `date`, `active_users`, `users`, `providers`, `branches`, `patients`, `appointments`, `messages_whatsapp/sms/email`, `storage_bytes`, `documents` | Unique `(organization_id, date)` |
| `feature_flags` | `key`, `description`, `default_enabled` | |
| `tenant_feature_overrides` | `organization_id`, `key`, `enabled`, `reason`, `set_by`, `expires_at` | |
| `tenant_limit_overrides` | `organization_id`, `limit`, `value`, `reason`, `set_by`, `expires_at` | |
| `announcements`, `announcement_dismissals` | bilingual title/body, severity, audience JSONB, window, dismissible | |
| `specialties`, `body_regions`, `organization_specialties` | see SAAS_ARCHITECTURE §6.2 | |
| `leads` | `id`, `source`, `status`, `name`, `clinic_name`, `role`, `email`, `phone_e164`, `country`, `city`, `language`, `specialty_id`, `requested_specialty_text`, `staff_size`, `branches`, `plan_interest`, `contact_consent_at`, `marketing_consent_at`, `consent_text_version`, `utm` JSONB, `first_touch` JSONB, `assigned_to`, `organization_id` (on conversion), `lost_reason`, `erased_at`, timestamps | Dedup on normalised e-mail/phone |
| `lead_events` | `id`, `lead_id`, `kind`, `payload` JSONB, `platform_admin_id`, `created_at` | |
| `specialty_requests` | `id`, `lead_id`, `specialty_id` (nullable), `free_text`, `body_region_id`, `design_partner_interest`, `notify_on_progress`, `created_at` | One per lead per specialty |
| `demo_requests` | `id`, `lead_id`, `preferred_slot`, `channel` (call / WhatsApp / video), `status`, `scheduled_at` | |
| `tenant_channel_settings` | `organization_id`, `channel`, `provider`, `credentials_encrypted`, `key_id`, `sender`, `status`, `verified_at`, `last_error` | |
| `tenant_domains` | `organization_id`, `hostname`, `kind`, `verified_at`, `tls_status` | 030 |
| `organizations` (changes) | `type`, `slug` unique, `country`, `onboarding_completed_at`, `deleted_at`; `status`/`subscription_plan` leave the tenant allow-list | |
| `audit_logs` (change) | `impersonator_id` nullable FK → `platform_admins` | |

Funnel events are **not** stored per visitor in Postgres if D13 chooses a privacy-friendly analytics tool; if
first-party, use an append-only `landing_events` table with no personal data and a 13-month retention.

## 5. API sketch

```
# Auth (platform realm)
POST   /api/v1/platform/auth/login            → MFA challenge
POST   /api/v1/platform/auth/mfa/verify       → access (10 min) + refresh (8 h), aud=platform
POST   /api/v1/platform/auth/step-up          → short step-up token for destructive actions
POST   /api/v1/platform/auth/refresh | /logout

# Operate
GET    /api/v1/platform/overview
GET    /api/v1/platform/tenants               ?q&status&plan&country&specialty&type&page
POST   /api/v1/platform/tenants               sales-led creation → provisionTenant()
GET    /api/v1/platform/tenants/:id
PATCH  /api/v1/platform/tenants/:id
PUT    /api/v1/platform/tenants/:id/specialties
POST   /api/v1/platform/tenants/:id/{suspend|reactivate|cancel|extend-trial}
GET    /api/v1/platform/tenants/:id/usage     ?from&to
GET    /api/v1/platform/tenants/:id/staff
POST   /api/v1/platform/tenants/:id/owner/reset-password
POST   /api/v1/platform/tenants/:id/users/:userId/{unlock|revoke-sessions|resend-invite}
POST   /api/v1/platform/tenants/:id/impersonate          { user_id, mode, reason, minutes }
POST   /api/v1/platform/impersonations/:id/end
GET|PUT /api/v1/platform/tenants/:id/channels[/:channel]
PUT    /api/v1/platform/tenants/:id/features/:key ; PUT .../limits/:limit
POST   /api/v1/platform/tenants/:id/export ; POST .../deletion
GET    /api/v1/platform/health ; GET /queues ; POST /queues/:name/retry-failed

# Commerce
GET|POST|PUT /api/v1/platform/plans[/:id]
GET    /api/v1/platform/subscriptions[/:id] ; POST /:id/change-plan
GET    /api/v1/platform/invoices ; POST /:id/{mark-paid|void|retry}
GET    /api/v1/platform/revenue

# Growth
GET    /api/v1/platform/leads                 ?status&source&specialty&assigned&q
GET|PATCH /api/v1/platform/leads/:id ; POST /:id/events ; POST /:id/convert ; POST /:id/erase ; POST /merge
GET|POST|PUT /api/v1/platform/specialties[/:id] ; GET|POST|PUT /body-regions[/:id]
GET    /api/v1/platform/specialty-demand      ?from&to&country
GET    /api/v1/platform/funnel                ?from&to&lang&country&device&specialty&campaign

# Platform
GET|PUT /api/v1/platform/feature-flags[/:key]
GET|POST|PUT /api/v1/platform/announcements[/:id]
GET    /api/v1/platform/audit-logs
GET|PUT /api/v1/platform/settings
GET|POST|PUT /api/v1/platform/admins[/:id]

# Tenant-side additions (clinic JWT)
GET    /api/v1/subscription                   Owner: plan, limits vs usage, invoices
GET    /api/v1/announcements
GET    /api/v1/support-access                 Owner: impersonation sessions; POST /:id/approve | /:id/revoke
```

Every platform route: `authenticatePlatform` → `requirePlatformPermission` → validator → controller → platform audit.

## 6. Impersonation flow

```
Support admin                 Platform API                          Clinic Owner / app
     │ start(user, mode, reason, minutes≤60)                               │
     ├──────────────────────────►│ check role, step-up (full mode)         │
     │                           │ full mode? ── create pending ─────────► │ approve in app (D8)
     │                           │◄────────────────────────────── approved │
     │                           │ issue tenant token: aud=tenant,         │
     │                           │  imp=<session id>, ro=true|false, exp   │
     │ ◄── opens app. in new tab │                                         │
     │   banner "Support session — read-only — ends 14:32"                 │
     │   every request: audit_logs.impersonator_id + platform_audit_logs   │
     │                           │ expiry / end / Owner revokes → token    │
     │                           │  rejected (session row checked per req) │
```

Read-only tokens are rejected by any non-`GET` route at the middleware level. Impersonated sessions cannot change
passwords, roles, MFA or export data.

## 7. Security (summary)

Separate origin and build; TOTP mandatory with recovery codes; IP allowlist or zero-trust gateway; short sessions,
step-up for destructive actions; per-role least privilege; immutable platform audit with reasons; encrypted tenant
secrets never returned; patient data never on platform screens; lead data minimised and erasable. Full detail:
[SECURITY_AND_COMPLIANCE.md](SECURITY_AND_COMPLIANCE.md) §3.3.

## 8. Mapping onto existing code

| Need | Existing seam | Change |
|---|---|---|
| Provisioning | `createOrganization`, `scripts/seed.ts`, `seedBranchServices` | One `provisionTenant({ organization, branch, owner, plan, specialties })` |
| Status enforcement | `auth.service.completeLogin` / `refreshSession`, `role.middleware` | `requireActiveTenant` + job helper |
| Entitlements | `permission.service.effectivePermissions`, `usePermissions`, `navigation.ts` | Intersect with modules |
| Limits | Write routes (users, branches, patients, messages, uploads) | `enforceLimit(kind)` |
| Usage | BullMQ repeatable pattern (`billing.queue.ts`) | `platform:usage` job |
| Announcements | `registerAlertSource` | Announcements source |
| Support tools | `forgotPassword`, lockout keys, `revokeAllRefreshTokens` | Platform service wrappers |
| Impersonation audit | `audit.middleware`, `audit_logs` | `impersonator_id` from token |
| Health | `/health`, queue modules | Deep health + queue counts |

## 9. Phased delivery and acceptance

| Phase | Scope | Acceptance criteria |
|---|---|---|
| **P0 — Tenancy foundation** | R1–R3, R5, R12 (+ R6, R8, R13–R15 per D14) | Two tenants side by side: no number collision; every cross-tenant id in the isolation suite answers 404; a suspended tenant can sign in read-only and cannot write; messages use tenant credentials or the platform default per plan |
| **P1 — Read-only console** | Realm + MFA, overview, tenants, usage job, health & queues, platform audit | Operator sees every tenant without SQL; every console request appears in the platform audit log; a clinic token is rejected on `/platform/*` and vice versa (tests) |
| **P2 — Lifecycle & plans** | Status actions, plans, limits, entitlements, flags, trials, specialties registry | A plan change reaches menus within 60 s; over-limit creation is refused with a translated message; a specialty status change is visible on the public site within the cache TTL |
| **P3 — Growth** (with 028) | Leads, specialty demand, funnel, demo requests | A specialty request from the site appears as a lead with consent and attribution in < 1 min; demand table matches raw counts |
| **P4 — Subscription billing** (029) | Subscriptions, gateway, platform invoices with ZATCA, dunning, revenue | Trial converts by card; a failed renewal ends read-only after grace; MRR reconciles to invoices |
| **P5 — Support & comms** | Impersonation, support tools, announcements | Every support action is visible in both audit logs; full impersonation impossible without the Owner's approval |
| **P6 — Data lifecycle & domains** (030) | Tenant export, deletion, subdomains, custom domains | A cancelled tenant receives its export and is deleted after the retention period; host/token mismatch redirects |
