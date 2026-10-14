# Implementation Plan: Platform Core

**Branch**: `027-platform-core` | **Date**: 2026-10-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/027-platform-core/spec.md` (decisions P1–P10 verified 2026-10-12)

## Summary

Make the system safe for a second clinic and operable as a service (roadmap milestone M2), per MVP v1.22 §25 and
constitution 1.3.0:

1. **Shared kit** — move the design-system kit, tokens and Cairo font into `packages/ui` under root npm workspaces,
   behind a re-export shim so no clinic import changes (R1).
2. **Isolation by construction** — required `organization_id` in every clinic repository function with an AST-based
   architecture test, the override audit, a two-organisation suite, and the transaction-local helper for 028's RLS
   (R3). Fixes two cross-tenant webhook defects found by the survey (D-1 STOP opt-out, D-2 receipts).
3. **Tenant lifecycle** — five statuses, enforced inside `authenticate` (every clinic route), at sign-in and refresh,
   and in every job; status and plan become platform-owned; organisation creation moves to the platform (R4).
4. **Platform realm** — `platform_admins`, own secret / audience / cookie, RFC 6238 codes implemented on `node:crypto`
   with replay protection, recovery codes, step-up, idle timeout, allowed addresses on proxy and API, fixed roles with
   a replayed matrix, bootstrap CLI (R5).
5. **Console** — the new `admin/` app: overview, clinics, clinic page, create clinic (`provisionTenant`), lifecycle
   actions, staff search and support tools, health and queues, audit log, administrators (R10–R14).
6. **Per-tenant channels** — `tenant_channel_settings` with envelope-encrypted credentials, send-time resolution per
   organisation, Meta Embedded Signup in the clinic app, webhook verification per Meta app and per-entry routing,
   SSRF-safe outbound requests, fair send queue (R6–R8).
7. **Usage and audit** — daily `tenant_usage_daily`; immutable `platform_audit_logs`; `audit_logs.impersonator_id`
   (R9, R11).

## Technical Context

**Language/Version**: TypeScript 5.9 (server, `commonjs`), TypeScript 6 (client, admin, packages/ui); Node.js 24

**Primary Dependencies**: Express 5, Prisma 5, ioredis, BullMQ, express-validator, jsonwebtoken, bcryptjs, winston
(server); React 19, React Router 7, Vite 8, Tailwind 4, i18next / react-i18next, axios, lucide-react (client, admin);
`qrcode-generator` (admin, already used by the client). **No new server runtime dependency**: TOTP (RFC 6238), envelope
encryption (AES-256-GCM), address lists (`net.BlockList`) and the SSRF guard (`https.request` + `lookup`) use Node
built-ins. Meta's JavaScript SDK is loaded on demand in the clinic app for Embedded Signup (not bundled).

**Storage**: PostgreSQL 15 (5 new tables, 3 new enums, 2 changed tables), Redis 7 (status cache, platform sessions,
step-up, idle, failure counters, webhook-error list), file storage unchanged

**Testing**: Jest 30 + Supertest (server, real Postgres/Redis), Vitest + RTL (client, admin, packages/ui), Playwright
(`e2e/console.spec.ts` added)

**Target Platform**: Linux containers behind Caddy (three hosts: `app.`, `admin.`; apex reserved for 029); evergreen
desktop browsers for the console

**Project Type**: web — API + three front-end workspaces + shared UI package

**Performance Goals**: platform reads p95 < 300 ms at 50 organisations; tenant-status check < 2 ms p95 added per clinic
request (Redis-cached, 60 s)

**Constraints**: status change effective ≤ 60 s (cancel: non-Owner sessions at once); no patient data on any platform
answer; no secret in any answer, log or export; allowed-address list and master key required in production; clinic app
first download stays within the 026 budget (267 kB)

**Scale/Scope**: pilot plus a handful of clinics (≤ 50), < 20 platform administrators; 10 user stories, 44 FRs,
~45 platform routes, 4 clinic route changes, 12 console screens

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Gate | Status | Evidence |
|---|---|---|
| Spec §§ cited; entities/endpoints/transitions match the MVP spec (I) | ✅ | MVP v1.22 §25 (entities, P1–P30, matrix, endpoints), §5, §6 r20–21, §13 r21–22, §17 r8, §19, §20, §23; data-model and contracts mirror them |
| `phases.md` items identified (II) | ✅ | Phase 7 — all 11 items (one already ticked by the hotfix) |
| New strings keyed in `en` and `ar`; API messages via `req.t()` (III) | ✅ planned | Error keys in `contracts/platform-api.md` / `clinic-api-changes.md`; `admin/` locale parity test |
| No raw tags; primitives in the kit (IV) | ✅ planned | Console built only from `@clinic/ui`; design-system checks run on `admin/` (R1) |
| All responses through `utils/response.ts` (V) | ✅ planned | Platform routes use the same envelope; the 404 for refused addresses is `errorResponse` |
| Layering, validators, migration, typed enums (VI) | ✅ planned | New modules follow routes→controller→service→repository; `platform_core(_enum)` migrations; enums `OrganizationType`, `PlatformRole`, `PlatformAdminStatus`, `ChannelStatus`, `ChannelConnection`, `PlatformAuditOutcome` |
| JWT + RBAC + audit on every new route (VII) | ✅ planned | Clinic routes: §20 grants (+ Message Templates Write for channels); platform routes: the 1.3.0 chain and platform matrix; platform audit on every request |
| UUIDs, timestamps, soft delete, org scoping, §19 indexes (VIII) | ✅ planned | data-model.md; append-only status history; indexes from §19 v1.22 |
| Tests for acceptance criteria, transitions, edge cases (IX) | ✅ planned | Status policy table tests, platform admin and channel state machines, isolation suite, platform matrix replay, realm separation |
| New runtime dependencies justified | ✅ | None on the server; see Complexity Tracking for workspaces and the Meta SDK |
| 1.2.0: rollback-safe migrations, rate limits, no sensitive logs | ✅ planned | Expand-only migration (enum values marked rollback-safe); `platform-signin` limit; logs carry no secrets / codes |
| 1.3.0: required org params, two-organisation tests, status respected, platform chain, no patient data, envelope encryption, kit only from `packages/ui` | ✅ planned | R3, R4, R5, R8, R1; `tests/platform/no-patient-data.test.ts`, `tests/security/no-secrets.test.ts` |

**Post-design re-check (after Phase 1)**: all gates hold; no unjustified violation.

## Project Structure

### Documentation (this feature)

```text
specs/027-platform-core/
├── plan.md              # this file
├── research.md          # R1–R20, defects D-1…D-6
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── platform-api.md
│   ├── platform-matrix.md
│   ├── clinic-api-changes.md
│   └── ui.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
package.json                         # NEW root: npm workspaces ["client","admin","packages/*"]
package-lock.json                    # NEW root lockfile (client/package-lock.json removed)
.dockerignore                        # NEW root
packages/ui/                         # NEW @clinic/ui — ESM TS source
├── src/                             # ← client/src/components/ui/* + arabic.ts + UiPreferencesProvider + i18n-keys.ts
├── styles/{tokens,fonts,base,effects}.css, index.css   # ← client/src/styles/*
├── fonts/cairo/                     # ← client/public/fonts/cairo/*
├── scripts/copy-ui-assets.mjs       # copies fonts into an app's public/
├── test-kit/arch-checks.ts          # raw-tag / token / axios-only / locale-parity checks taking a root path
└── test/                            # ← client/src/test/ui/* + tokens, fonts, gallery-export checks
client/src/components/ui/            # becomes a shim: index.ts re-export + 15 one-line deep-import files
client/src/{layout/AppShell.tsx, layout/TenantStatusBanner.tsx, api/client.ts, api/communication.ts,
            pages/AdminCommunication.tsx, pages/AdminAuditLog.tsx, components/messages/channels.ts,
            components/messages/ConnectWhatsAppButton.tsx}
admin/                               # NEW operator console (Vite + React), port 5174
├── src/{main.tsx, App.tsx, i18n.ts, api/{client.ts,auth.ts,tenants.ts,staff.ts,health.ts,audit.ts,admins.ts},
│        context/AuthContext.tsx, components/{StepUpDialog,ReasonDialog,StatusBadge,...}.tsx,
│        layout/{AppShell,Sidebar,TopHeader}.tsx, pages/{SignIn,FactorSetup,AcceptInvite,Overview,Tenants,
│        Tenant,TenantCreate,StaffSearch,Health,AuditLog,Admins,MyAccount}.tsx, test/*}
└── public/locales/{en,ar}/translation.json
server/
├── prisma/schema.prisma, migrations/<ts>_platform_core_enum/, <ts>_platform_core/
├── src/config/{env.ts, platform-permissions.ts, tenant-status.ts}
├── src/middleware/{auth.middleware.ts (+ enforceTenantStatus, aud check), tenant-status.middleware.ts,
│                   platform-auth.middleware.ts, platform-role.middleware.ts, platform-audit.middleware.ts,
│                   allowed-address.middleware.ts, step-up.middleware.ts}
├── src/shared/{tenant-status.ts, tenant-tx.ts, totp.ts, secret-box.ts, http-guard.ts, ip-allowlist.ts,
│               cookies.ts (parameterised), channels/{index.ts, post-json.ts, smtp-email.ts}, mailer.ts}
├── src/modules/{platform-auth, platform-admin, platform-tenant, platform-support, platform-health,
│                platform-audit, tenant (provisionTenant), channel, usage}/…
├── src/modules/{organization, auth, message, webhook, consent, communication, campaign, billing, branch, patient,
│                role, user, audit, provider}/…   # changes listed in research R3–R6, R9
├── src/cli/{platform-bootstrap.ts, platform-reset-factor.ts, rewrap-secrets.ts}
├── scripts/usage-tick.ts
└── tests/{architecture/tenant-scope.test.ts, isolation/, platform/, webhooks/, security/, tenant-status/}
deploy/{web.Dockerfile, Caddyfile (app + admin hosts), compose.yaml, env.production.example}
.github/workflows/ci.yml             # root installs, admin-test, single-react, new Dockerfile context
e2e/{console.spec.ts, global-setup.ts}
docs/operations/deployment.md        # platform bootstrap, allowed-address recovery, key rotation
```

**Structure Decision**: sibling front-end workspaces (`client/`, `admin/`; `landing/` in 029) on a shared ESM source
package `packages/ui`, with `server/` and `e2e/` outside the workspaces — owner decisions O1/O2 and research R1/R2.
New server capability lives in `platform-*`, `tenant`, `channel` and `usage` modules so no platform logic enters
clinic modules (SAAS_ARCHITECTURE §1); clinic modules change only where isolation, status or channel resolution
require it.

## Implementation order (for /speckit-tasks)

1. Setup: root workspaces, `packages/ui` extraction with the shim, CI and Dockerfile moves (US2) — clinic app green.
2. Foundation: migrations, enums, env, `secret-box`, `http-guard`, `ip-allowlist`, `totp`, `tenant-status`,
   cookies parameterised, platform audit table + trigger, `impersonator_id`.
3. US1 isolation (tests first: D-1/D-2 failing tests, tenant-scope architecture test).
4. US3 platform realm + bootstrap CLI; US4 platform audit middleware.
5. US5 console read screens + usage job; US6 lifecycle enforcement + actions; US8 `provisionTenant`.
6. US7 channels (settings, resolution, Embedded Signup, webhook routing, fairness).
7. US9 support tools; US10 health.
8. E2E console spec, docs (phases.md ticks, status report, CLAUDE.md, CURRENT_STATE), quickstart walk.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Root npm workspaces + `packages/ui` | One design system for three apps (owner O2) | Path alias into `client/src` couples apps to the client tree; copies drift |
| New `admin/` application | Separate origin and realm for the operator (owner O1, §25 P1) | Routes inside the clinic app would share its origin, cookies and bundle |
| Meta JavaScript SDK loaded on demand in the clinic app (+ CSP sources on `app.` only) | Meta Embedded Signup is the supported way for a platform to onboard a clinic's own WhatsApp account (P4) | Typing access tokens by hand (kept only as the fallback for manual numbers) |
| Hand-written RFC 6238 TOTP | Avoids a runtime dependency for ~40 lines with published test vectors | `otpauth` / `otplib` — acceptable, but unnecessary supply-chain surface |
| A second webhook route per manually connected number (`/webhooks/whatsapp/:endpointToken`) | The signing secret must be known before parsing (§25 P23) | One shared route cannot verify numbers from different Meta apps |
