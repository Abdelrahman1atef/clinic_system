# Implementation Plan: Platform Commerce and Growth

**Branch**: `028-platform-commerce-growth` | **Date**: 2026-10-14 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/028-platform-commerce-growth/spec.md` (decisions C1–C8 verified
2026-10-14; MVP v1.23; constitution 1.4.0)

## Summary

Make the platform sellable and the tenancy model database-enforced (roadmap milestone M3), per MVP v1.23 §25 part 2,
§26 part 1 and constitution 1.4.0:

1. **Row-level security** — application role without bypass, transaction-local organisation set by a Prisma query
   extension from the request context, `organization_id` (with a setting-driven default) on 30 child tables, forced
   policies on every clinic table, an audited bypass client, the whole suite run under RLS (R1).
2. **Entitlements** — module registry in code, `entitlement.service` (plan ∩ overrides ∩ specialties ∩ flags),
   intersected in `effectivePermissions`; record modules stay readable; sub-feature guard (R2, R8).
3. **Plans and limits** — plans replace the label; atomic limit guard on every creation point; message-cap policy;
   threshold notices; *Plan and usage* (R3).
4. **Trials** — trial creation, extension, activation, daily transitions with a status cause (R4).
5. **Staff second factor** — 027's TOTP / recovery / challenge primitives reused in the clinic sign-in (R5).
6. **Support sessions** — clinic *Support access* setting, Owner approval, single-use hand-off, support tokens checked
   per request, restrictions, dual audit, banner (R6).
7. **Operator passkeys** — WebAuthn via `@simplewebauthn/*`, *passkey required* switch (R7).
8. **Growth** — specialty registry, organisation specialties, leads with consents and de-duplication, merge, erasure,
   anonymisation, demand score and funnel (R10, R11).
9. **Announcements** — bilingual, audience-targeted, in the bell and the status banner (R9).

## Technical Context

**Language/Version**: TypeScript 5.9 (server, `commonjs`), TypeScript 6 (client, admin, packages/ui); Node.js 24

**Primary Dependencies**: Express 5, Prisma 5 (client extensions), ioredis, BullMQ, express-validator, jsonwebtoken,
bcryptjs, winston (server); React 19, React Router 7, Vite 8, Tailwind 4, i18next, axios, lucide-react (client,
admin). **New**: `@simplewebauthn/server` (server), `@simplewebauthn/browser` (admin) — exact versions pinned at
implementation (R7). TOTP, envelope encryption, recovery codes, address allow-list: 027 built-ins reused.

**Storage**: PostgreSQL 15 — 17 new tables, 17 new enums, 6 changed tables, `organization_id` added to 30 child
tables, row-level policies on every clinic table, two new database roles; Redis 7 — entitlement cache, support-session
cache, hand-off codes, WebAuthn challenges, MFA challenges, limit-notice keys

**Testing**: Jest 30 + Supertest (server, real Postgres as `clinic_app` / Redis), Vitest + RTL (client, admin),
Playwright (`e2e/` — support session, entitlement hiding, limit refusal additions)

**Target Platform**: Linux containers behind Caddy (`app.`, `admin.`); evergreen browsers with WebAuthn for the console

**Project Type**: web — API + client + admin + shared UI package

**Performance Goals**: 026 D14 budgets hold with RLS and entitlement checks on (measured with `perf-timing.ts`);
entitlement resolution ≤ 1 Redis read per request; support-session check ≤ 1 Redis read per support request

**Constraints**: no clinic data readable without the transaction's organisation; application role cannot bypass RLS
(production refuses to start otherwise); entitlement / plan changes effective ≤ 60 s; no patient data on platform
answers outside support sessions; secrets envelope-encrypted; clinic app first download within the 026 budget

**Scale/Scope**: pilot plus ≤ 50 clinics, < 20 operators, low thousands of leads; 14 user stories, 73 FRs, ~60 new
platform routes, ~15 new clinic routes, ~16 console screens / tabs, ~8 clinic screens / components

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Gate | Status | Evidence |
|---|---|---|
| Spec §§ cited; entities/endpoints/transitions match the MVP spec (I) | ✅ | MVP v1.23 §25 part 2 (entities, P31–P60, matrix, endpoints), §26 part 1 (G1–G13), §5 r14–16, §6 r22–24, §17 r9, §19, §20; data-model and contracts mirror them |
| `phases.md` items identified (II) | ✅ | Phase 8 — the 11 items assigned to 028 |
| New strings keyed in `en` and `ar`; API messages via `req.t()` (III) | ✅ planned | Error keys in contracts; locale parity tests in server, client, admin |
| No raw tags; primitives in the kit (IV) | ✅ planned | New screens from `@clinic/ui`; a missing primitive (e.g. usage bar = existing `ProgressBar`) is added to `packages/ui` first |
| All responses through `utils/response.ts` (V) | ✅ planned | New routes use the envelope; limit details in `error.details` |
| Layering, validators, migration, typed enums (VI) | ✅ planned | New modules routes→controller→service→repository; three migrations (R14); 17 enums |
| JWT + RBAC + audit on every new route (VII) | ✅ planned | Clinic: §20 rows added (support_access, plan); platform: 1.3.0 chain + matrix additions; support exchange is a public route behind the platform address allow-list (constitution VII 1.4.0 support-session clause) |
| UUIDs, timestamps, soft delete, org scoping, §19 indexes (VIII) | ✅ planned | data-model.md; §19 v1.23 indexes; RLS on every clinic table (1.4.0) |
| Tests for acceptance criteria, transitions, edge cases (IX) | ✅ planned | State-machine tables (organisation + trial, support session, lead, demo, plan); RLS contract tests as `clinic_app`; entitlement tests server + client; support restriction tests; matrix replays |
| New runtime dependencies justified | ✅ | `@simplewebauthn/server`, `@simplewebauthn/browser` — Complexity Tracking |
| 1.2.0: rollback-safe migrations, rate limits, no sensitive logs | ✅ planned | R14 (expand-first, `rls-off.sql` emergency script); factor routes under the sign-in limiter; codes, secrets, hand-off codes never logged |
| 1.3.0: required org params, two-organisation tests, status, platform chain, no patient data, envelope encryption, kit | ✅ planned | Isolation suite extended to every touched clinic route; support routes covered by the no-patient-data scan except the clinic-side session itself |
| 1.4.0: RLS on new tables, transaction-local organisation, audited bypass, resources → modules, support restrictions, privileged second factor | ✅ planned | R1, R2, R5, R6; architecture tests `rls.test.ts`, `bypass-usage.test.ts`, `modules.test.ts`, `no-array-transaction.test.ts` |

**Post-design re-check (after Phase 1)**: all gates hold. One spec adjustment made during design: FR-048 / §26 G3's
one-click unsubscribe link moves to 029 (needs a public route; constitution VII) — recorded in spec, MVP spec and
research R11.

## Project Structure

### Documentation (this feature)

```text
specs/028-platform-commerce-growth/
├── plan.md              # this file
├── research.md          # R1–R14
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
server/
├── prisma/schema.prisma, roles.sql (NEW), migrations/<ts>_commerce_growth_enum/, <ts>_commerce_growth/,
│   <ts>_row_level_security/
├── src/config/{db.ts (RLS extension + $transaction proxy), db-bypass.ts (NEW), env.ts (DB roles, TRIAL_*, LEAD_*,
│   WEBAUTHN_RP_NAME), modules.ts (NEW), permissions.ts (+support_access, plan), platform-permissions.ts (+19 keys),
│   support-session.ts (NEW deny list), tenant-status.ts}
├── src/shared/{request-context.ts (+runAsOrganization), tenant-tx.ts (base client), bypass.ts (NEW),
│   recovery-codes.ts (NEW, from platform-auth), challenge.ts (NEW), support-session-status.ts (NEW),
│   lead-status.ts (NEW), images.ts (+bytes), tenant-status.ts (+trial banner)}
├── src/middleware/{auth.middleware.ts (support tokens), role.middleware.ts (module_not_entitled),
│   feature.middleware.ts (NEW), support-session.middleware.ts (NEW), audit.middleware.ts (support sessions)}
├── src/modules/{entitlement, plan, limit, feature-flag, trial, support-session, support-access, announcement,
│   specialty, lead, plan-usage, mfa}/  (NEW)
├── src/modules/{auth, user, branch, document, patient, organization, message, campaign, communication, permission,
│   platform-auth, platform-tenant, platform-admin, platform-support, usage, audit, dev}/  (changes per research)
├── src/cli/{trials-tick.ts, rls-check.ts} ; scripts/{db-roles.ts, trials-tick.ts}
└── tests/{rls/, entitlements/, limits/, trials/, mfa/, support-sessions/, passkeys/, leads/, registry/,
          announcements/, architecture/{rls,bypass-usage,modules,no-array-transaction}.test.ts, platform/ (fixture +
          matrix), isolation/ (new routes)}
client/src/{pages/{Login, FactorSetup, SupportSession, SupportAccess, PlanUsage}.tsx, layout/{SupportSessionBanner,
          TenantStatusBanner}.tsx, hooks/useEntitlements.ts, components/{plan/NotInPlanNotice, mfa/*}, api/{mfa,
          support-access, plan, announcements}.ts, context/AuthContext.tsx, api/client.ts (supportMode), navigation}
admin/src/pages/{Plans, FeatureFlags, SupportSessions, Announcements, Leads, Lead, LeadNew, Specialties, Demand,
          Funnel, Settings}.tsx, pages/Tenant.tsx (+tabs), pages/MyAccount.tsx (+passkeys), api/{plans, flags,
          support, announcements, leads, registry, growth, settings, passkeys}.ts, layout/navigation.ts
packages/ui/                        # only if a primitive is missing (none expected)
deploy/{compose.yaml (migrate runs roles.sql), scripts/rls-off.sql, env.production.example}
docs/operations/{deployment.md (DB roles, RLS emergency), support.md (factor-reset identity check, support sessions)}
e2e/{support-session.spec.ts, entitlements.spec.ts}
```

**Structure Decision**: new capability in new modules (`entitlement`, `plan`, `limit`, …) that clinic modules call
through narrow service functions (`limitService.guard`, `entitlementService.resolve`, `hasFeature`); platform
modules stay in `platform-*` / new platform-facing modules using the bypass client; the RLS mechanism lives entirely
in `config/db.ts`, `config/db-bypass.ts`, `shared/request-context.ts` and the migration, so no repository changes its
queries.

## Implementation order (for /speckit-tasks)

1. Setup: dependencies, env, roles script, test env (app / bypass URLs), migrations 1–2 (enums, tables, data steps).
2. Foundation: `modules.ts`, `entitlement.service` skeleton, shared helpers (recovery codes, challenge, bypass,
   runAsOrganization), platform-permissions keys + route fixture scaffolding.
3. **US1 RLS** (migration 3, db extension, bypass call sites, jobs and workers wrapped, suite green as `clinic_app`,
   contract and architecture tests, perf measurement).
4. US2 entitlements (server + client hiding) → US3 plans → US4 limits → US5 flags → US6 trials.
5. US7 staff second factor.
6. US8 read-only support sessions → US9 full sessions with approval.
7. US10 passkeys.
8. US11 registry → US12 leads → US13 demand and funnel.
9. US14 announcements.
10. Polish: E2E, isolation additions, docs (phases, status report, CLAUDE.md, README, deployment / support runbooks),
    quickstart walk results, merge.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| `@simplewebauthn/server` + `@simplewebauthn/browser` | WebAuthn registration / assertion verification (CBOR, COSE keys, flags, counters) for phishing-resistant operator sign-in (C7, NIST 800-63B-4) | Hand-written verification is security-critical parsing with no benefit; dropping passkeys leaves the realm without a phishing-resistant factor |
| Two extra database roles + `roles.sql` + `directUrl` | RLS is meaningless for a superuser / owner connection; migrations need the owner (R1) | One role with `FORCE` still lets the owner's superuser dev setup bypass and cannot separate the audited bypass |
| Prisma query extension + `$transaction` proxy | Sets the transaction-local organisation without touching ~400 repository calls (R1) | Per-request interactive transaction holds pool connections for whole requests; editing every repository is error-prone |
| `organization_id` on 30 child tables (with a setting-driven default) | Index-friendly policies without per-row sub-queries (AWS / Supabase guidance) | Sub-query policies cost per row and defeat indexes |
| Support token as a third clinic session kind | Time-boxed, revocable, audited impersonation that never touches the staff member's own sessions (C1) | Reusing the user's session would mix identities and survive the time box |
