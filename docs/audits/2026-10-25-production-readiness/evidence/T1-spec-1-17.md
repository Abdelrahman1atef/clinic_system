# T1 — MVP spec §1–§17 traceability audit (HEAD 75bdd10, 2026-10-25)

**Spec file**: `docs/mvp-specification-v1.md` — read lines 1–4101 in full (version history, TOC, §1–§17; §18 starts at line 4103).

**Latest spec version**: **1.40 — 2026-10-24**, feature 041 (waiting-room table; §8 *Waiting-Room Amendment* rules 24–27)
(spec l.3–10). Previous: 1.39 (2026-10-24, first-time password §6 rule 34 / §25 P61), 1.38 (consultation among visit
services, §12 rule 35), 1.37 (walk-in by the clock §8 rule 23, currency §12 rule 34), 1.36 (feature 040 text suggestions),
1.35 (feature 039 payment before the waiting room).

**Header metadata is stale**: l.106 `Date: 2026-09-19` and l.107 `Status: Draft — Awaiting Review & Approval` were never
updated by the 40 amendments; the TOC (l.111–138) stops at §26 — §27 (Dermatology), App. A and App. B are missing. The
version history is one ~100-line blockquote (l.3–105) with several versions run together on single lines.

**Method / limits**: read-only. Code and tests located with Grep/Read; no test, build, DB or browser was run, so
"TRACED" means *a test that asserts the rule exists in the repository* — not that it passes today. E2E = Playwright files
in `e2e/` (critical-path 23 steps, arabic, console, entitlements, support-session). Ops control = a runbook in
`docs/operations/`. Line numbers are from HEAD 75bdd10.

---

## 1. Section classification

| § | Title | Lines | Class | Notes |
|---|---|---|---|---|
| hdr | Version history / header / TOC | 1–140 | STALE (metadata) | Version 1.40 current; Date/Status (l.106–107) and TOC (no §27, App. A/B) stale. |
| 1 | Product Vision & MVP Definition | 142–171 | CURRENT (partly HISTORICAL) | Vision and success table still hold; "single-branch dental clinic" framing predates the SaaS track (§25–§27). |
| 2 | Tech Stack | 173–202 | STALE | "Prisma *or* Knex", "Joi *or* Zod", "Bull", "Swagger/OpenAPI", `/server`+`/client` monorepo. Reality: Prisma only, `express-validator` (server/package.json:45), BullMQ (server/package.json:41), **no Swagger/OpenAPI anywhere in server/src**, TypeScript, plus `admin/`, `landing/`, `packages/ui`, `e2e/`. |
| 3 | High-Level Architecture | 204–477 | PARTLY STALE / CURRENT amendments / one CONTRADICTORY item | Module tree l.228–272 STALE (`.js` files, modules `clinical/`, `billing/`, `marketing/`, `jobs/` dir and `<module>.types.js` do not exist — real modules are ~85 dirs in `server/src/modules`). Frontend tree l.276–305 STALE (`layouts/`, `store/`, `pages/<area>/` subfolders, `.jsx`). Amendments O1–O14 (v1.21/1.24), T1–T6 (v1.25), S1–S10 (v1.36) CURRENT. **O10 (l.369–373) CONTRADICTORY** with AGENTS.md §3 ("CI is switched off — this is the only gate") and constitution 1.4.2 (local checks while CI disabled). |
| 4 | Domain Model Overview | 479–576 | HISTORICAL / STALE | v1.0 relation sketch: "Encounter 1:N Attachment" (no Attachment entity — Documents), "Message N:1 User (sender)" (optional since v1.18), no Identity/Coverage/CreditNote/Campaign/etc. (schema has 106 models). Not normative. |
| 5 | Module 1 — Organization & Branch | 578–748 | CURRENT, partly STALE | Branch table lacks `call_mode` (only in §8 v1.40 note l.1672; schema.prisma:635). Organization table lacks billing/check-in/window/discount/prefix fields (they are in §12/§13/§14 amendments; `patient_number_prefix` (schema.prisma:495) is in no table). Rule 11 still names `subscription_plan` (replaced by `plan_id` v1.23, rule 14). |
| 6 | Module 2 — Users, Roles & Permissions | 750–1098 | CURRENT, partly STALE | Identity table (l.795–805) lacks `must_change_password` (v1.39; schema.prisma:679). Rule 9 preference list lacks `waiting_view` (v1.40; code user.constants.ts:71). "Default Roles" prose (l.857–866) is a v1.0 summary; §20 is authoritative. Auth flow box l.1035–1045 is HISTORICAL (annotated by the v1.21 note). |
| 7 | Module 3 — Patient Management | 1100–1396 | CURRENT, partly STALE | Patient table lacks `national_id_type` (added only in §12 v1.33 l.3137 / rule 13), `no_show_count`, `organization_id`. Rule 9 "Billing items … not shown until §12 is implemented" STALE (billing tab exists since 022). Endpoints `GET /patients/:id/encounters` and `/patients/:id/invoices` (l.1371,1373) are not routed (see §7-R21). Rule 19 refers to "the minor's emergency-contact rule", defined only in §21. |
| 8 | Module 4 — Appointment Management | 1398–1724 | CURRENT, internally CONTRADICTORY in places | Entity table lacks `rescheduled_from` (used by rules 8/11), `ticket_number`, `checked_in_by`, `called_*` (only in the v1.40 note l.1672). Rule 21 walk-in "next free slot of the chosen provider today" (l.1573) contradicts rule 23 (l.1613–1621, "the old free-slot search is gone"). v1.5 note (l.1472–1474) cites "date rules as Confirmed → Checked-in" that §8 never defines. Endpoint list lacks `/walk-in`, `/call`, `/calls`, `/:id/invoice`. Rule 19 "the debt once §12 exists" STALE. Transition table says Completed is terminal, but code re-opens it (see gaps G2). |
| 9 | Module 5 — Visit / Encounter | 1726–2059 | CURRENT, partly STALE | Endpoint list lacks `POST /encounters/:id/cancel`, `/reopen`, `/no-charge`, `/invoice`, `/consultation` (some listed in §12). Rule 21 "once §12 is implemented" STALE. Rule 16 has three layered revisions (v1.11 step bar → 2026-10-19 section buttons → v1.33) — readable but the original step-bar text is HISTORICAL. |
| 10 | Module 6 — Dental (+ Perio, Exchange) | 2061–2680 | CURRENT | Detailed and consistent with code. |
| 11 | Module 7 — Treatment Plans | 2682–2820 | CURRENT | State diagram omits Accepted → Completed in one step (implemented, tests/treatment-plans/state-machine.test.ts:81). |
| 12 | Module 8 — Billing & Payments | 2822–3221 | **CONTRADICTORY base + CURRENT amendments** | v1.0 base rules/state machine (l.2913–2940) are superseded but not struck: base rule 7 "refunds … negative amount" vs rule 18 "amount is always positive"; base state machine has no `refunded` and overdue only from Issued vs rule 23 (part-paid can be overdue); base `payment_method` incl. `insurance` vs rule 18 (insurer payments only); base rule 5 status logic vs rule 18. Amendments v1.17/v1.33/v1.35/v1.37/v1.38 CURRENT. |
| 13 | Module 9 — Communication Center | 3223–3481 | CURRENT (base partly superseded) | Base Message status list lacks `skipped`; base Notification fields superseded; base rule 1 "check MarketingConsent" is re-defined by rule 13 (channel opt-ins on the same record). Base "Redis Usage — Bull" → BullMQ. |
| 14 | Module 10 — Segmentation & Consent | 3483–3725 | CURRENT | Base filter table explicitly replaced (l.3592). Rule 3 note history fine. |
| 15 | Module 11 — Reporting Dashboard | 3727–3932 | CURRENT (base table HISTORICAL) | Base dashboard metrics/report tables are realised by the v1.20 amendment (explicitly). |
| 16 | Module 12 — Documents | 3934–4001 | CURRENT | Rule 4 (S3 later) realised by rule 16. |
| 17 | Module 13 — Audit Log | 4003–4101 | CURRENT, partly STALE | "Express middleware … queued via Redis/Bull" (l.4043–4049) — real design is middleware **plus ~40 self-auditing services** on BullMQ; rule 2 (archival) is future; rule 3 "Only Admin and Owner" is a default grant, not a structural rule (see §17-R6). |

---

## 2. Traceability table

Status legend: TRACED (code + automated test found) · CODE-ONLY · NOT IMPLEMENTED · IMPLEMENTED-DIFFERENTLY · NOT VERIFIABLE.
Paths are relative to `server/` unless they start with `client/`, `e2e/`, `deploy/`, `docs/`, `packages/`.

### §1–§4

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §1-R1 | 152–169 | Core workflow end-to-end (register → book → visit → plan → invoice → pay → follow-up → message) | whole app | — | e2e/critical-path.spec.ts:52–320 (23 steps) + arabic.spec.ts:29 | docs/operations/first-day-setup.md §8 | TRACED |
| §2-R1 | 184 | API docs via Swagger / OpenAPI 3.0 | none (no swagger/openapi in server/src, server/package.json) | — | — | — | NOT IMPLEMENTED |
| §2-R2 | 181–186 | ORM / validation / queue choice | Prisma, express-validator (package.json:45), BullMQ (package.json:41) | tests/architecture/layering.test.ts | — | — | IMPLEMENTED-DIFFERENTLY (doc only) |
| §2-R3 | 193 | REST versioned `/api/v1` | src/app.ts:143–268 | tests/architecture/routing.test.ts, auth-matrix.test.ts | all | — | TRACED |
| §3-R1 | 313 | O1 one address behind a TLS proxy; images labelled by commit | deploy/compose.yaml, deploy/Caddyfile | tests/architecture/caddy-*.test.ts | e2e/global-setup.ts (built images) | docs/operations/deployment.md | TRACED |
| §3-R2 | 318 | O2 `/health`, `/health/ready` 2 s timeout, 503 `failing[]` only | src/shared/health.ts:13 | tests/observability/health-ready.test.ts | — | deployment.md | TRACED |
| §3-R3 | 322 | O3 `X-Request-Id`, `reference` in error envelope, trusted-hop reuse | src/middleware/request-context.middleware.ts; src/utils/response.ts | tests/observability/reference.test.ts, injection.test.ts | — | docs/operations/logging.md | TRACED |
| §3-R4 | 327 | O4 one JSON line per request; masking of secrets/PII/clinical text; event catalogue | src/config/logger.ts; src/shared/redact.ts; src/shared/log/events.ts | tests/observability/{redact,masking,redaction,events}.test.ts; tests/architecture/logging.test.ts | — | logging.md | TRACED |
| §3-R5 | 341 | O5 optional error tracking; `POST /client-errors` ≤ 20/min, not audited | src/modules/client-error/*; src/shared/error-tracking.ts | tests/observability/{client-errors,error-tracking}.test.ts | — | docs/operations/support.md | TRACED |
| §3-R6 | 346 | O6 CORS allowlist, security headers, body ≤ `MAX_JSON_BODY` (8 MB import), prod refuses weak secrets / no origin / non-Secure cookie | src/app.ts:102,118–120; src/config/env.ts:354–409 | tests/security/headers-cors.test.ts; tests/config/env-production.test.ts | — | docs/operations/go-live-checklist.md | TRACED (note: checks run only when `APP_ENV=production`, staging exempt — env.ts:367) |
| §3-R7 | 354 | O7 every cache key `org:<id>:`; writes clear their caches | src/shared/cache.ts:61,76 | tests/isolation/cache-tenancy.test.ts; tests/config/cache.test.ts | — | — | TRACED |
| §3-R8 | 356 | O8 hourly/daily encrypted dumps, manifest, heartbeat, restore drill before go-live + quarterly | deploy/backup/{backup.sh,restore.sh,crontab}; src/cli/verify-restore.ts | tests/cli/verify-restore.test.ts; ci.yml backup-restore (workflow_dispatch) | — | docs/operations/backup-restore.md; go-live-checklist.md:36 (C3 drill box unticked) | NOT VERIFIABLE (no drill evidence in repo) |
| §3-R9 | 364 | O9 migrate first, previous release survives, `-- rollback-safe` | deploy/scripts/deploy.sh, rollback.sh; scripts/check-migration-safety.mjs | tests/architecture/migration-safety.test.ts | — | docs/operations/release-rollback.md | TRACED |
| §3-R10 | 369 | O10 CI on every push/PR (lint, types, tests, builds, migrations, audit, e2e); `master` only receives green commits | .github/workflows/ci.yml:3–9 (push, pull_request, cron) | — | e2e is a CI job | AGENTS.md:114 "CI is switched off — this is the only gate" | IMPLEMENTED-DIFFERENTLY (local gate only; GitHub setting NOT VERIFIABLE) |
| §3-R11 | 374 | O11 p95 ≤ 500 ms / 1 s on pilot-plus data; bundle budget | scripts/perf-data.ts, perf-timing.ts; client/scripts/check-bundle-size.mjs | measured once at 026 (docs/status-report.md:322–324) | — | — | NOT VERIFIABLE (not re-measured after 027–041) |
| §3-R12 | 380 | O12 demo clinic, idempotent, refuses production | src/cli/demo-clinic.ts | tests/cli/demo-clinic.test.ts, production-guard.test.ts | — | — | TRACED |
| §3-R13 | 383 | O13 bilingual Help; support contact in session | client/src/pages/Help.tsx; env SUPPORT_* | client/src/test/pages/Help.test.tsx; client/src/test/layout/HelpButton.test.tsx | — | support.md | TRACED |
| §3-R14 | 387 | O14 connection states; writes never auto-repeated | client/src/layout/ConnectionBanner.tsx | client/src/test/layout/ConnectionBanner.test.tsx | — | — | TRACED |
| §3-R15 | 394–414 | T1–T6 light/dark tokens, WCAG pairs, light islands, first paint | packages/ui/styles/themes.css; packages/ui/src/theme.ts; theme-init.js | packages/ui/test/{themes,theme,theme-init,tokens}.test.ts; client/src/test/light-islands.test.tsx | — | — | TRACED |
| §3-R16 | 421–475 | S1–S10 text suggestions (contexts, private personal rows, ≤ 200/user, starter set insert-only, audited, RLS) | src/modules/text-suggestion/* (constants.ts:17) | tests/text-suggestions/{crud.test.ts:37–132,list,seed,isolation}.test.ts | — | — | TRACED |

### §5 Organization & Branch

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §5-R1 | 680–681 | ≥ 1 branch; exactly one main | src/modules/branch/branch.service.ts:23,78–93 | tests/modules/branch-settings.test.ts:326–333 | step 1 | first-day-setup.md §2 | TRACED |
| §5-R2 | 682 | Branch delete = soft; active patients / upcoming appointments block | branch.service.ts:89–95; branch.repository.ts:32–40 | branch-settings.test.ts:345–350 | — | — | TRACED (uses UTC "today", branch.repository.ts:33–34) |
| §5-R3 | 683–684 | No overlapping ranges; breaks inside the range | src/modules/working-hours/working-hours.service.ts:39–63 | branch-settings.test.ts:85–95 | step 1 | — | TRACED |
| §5-R4 | 685 | Holidays block booking | src/modules/appointment/appointment.availability.ts:49,80–81 | tests/appointments/slots-booking.test.ts:91 | — | — | TRACED |
| §5-R5 | 686 | Room capacity = concurrent bookings | appointment.service.ts:205–214 | slots-booking.test.ts:78 | — | — | TRACED (race gap G7) |
| §5-R6 | 687 | Copy/apply hours, all-or-nothing, per-row audit | working-hours.service.ts:92–120 | branch-settings.test.ts:184,198,211 | — | — | TRACED |
| §5-R7 | 692 | Holiday range ≤ 31 days, clash names dates; copy from branch | src/modules/holiday/holiday.service.ts:24,94 | branch-settings.test.ts:240,264 | — | — | TRACED |
| §5-R8 | 697 | Availability caches cleared on hours/holiday change | src/shared/cache.ts:76 | branch-settings.test.ts:290 | — | — | TRACED |
| §5-R9 | 699, 707 | status / plan / trial / cause platform-owned; `PUT /organizations` ignores them | src/modules/organization/organization.constants.ts:12–18 | tests/organizations/platform-owned.test.ts:23–26 | console.spec.ts:43 | — | TRACED |
| §5-R10 | 702 | Organisations created only by the platform; `POST /organizations` removed | src/app.ts:148 (no POST route) | tests/organizations/provision-catalogue.test.ts; tests/architecture/auth-matrix.test.ts | console.spec.ts:43 | — | TRACED |
| §5-R11 | 705 | slug/type/country platform-only; slug never reused | src/modules/tenant-address/*; organization_slug_history | tests/domains/hosts.test.ts, address-handoff.test.ts | — | docs/operations/tenant-lifecycle.md | TRACED |
| §5-R12 | 709–711 | `mfa_required_for_all` changed **by an Owner only**, audited | organization.constants.ts:17 (in the `organization:write` allow-list); organization.service.ts:66–72 | tests/mfa/self-service.test.ts:105–117 (receptionist 403, Owner 200) | — | — | IMPLEMENTED-DIFFERENTLY (gated by `organization:write`, which is not in `OWNER_ONLY_RESOURCES` — config/permissions.ts:205 — so a custom role can be granted it) |
| §5-R13 | 712 | Specialties set from the platform | src/modules/specialty/* | tests/registry/*.test.ts; tests/modules/organization-specialties.test.ts | — | — | TRACED |

### §6 Users, Roles, Permissions, Auth

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §6-R1 | 870–871 | Six system roles; not deletable, permissions customisable | src/config/permissions.ts:16–23,46–131 | tests/modules/role.test.ts:94–100; tests/rbac/matrix.test.ts | step 2 | first-day-setup.md §3 | TRACED |
| §6-R2 | 872 | A user has ≥ 1 role | src/modules/user/user.validator.ts:25,57,64 | tests/rbac/user-roles.test.ts | step 2 | — | TRACED |
| §6-R3 | 873 | Access to other branches (future) | — | — | — | — | NOT IMPLEMENTED (declared future) |
| §6-R4 | 876 | Provider schedule within branch hours | src/modules/provider/provider.service.ts:57 | tests/appointments/calendar-waitlist-providers.test.ts:153 | — | — | TRACED |
| §6-R5 | 876 | Password ≥ 8, mixed case, digit | src/shared/validation.ts:20–26 | tests/auth/change-password.test.ts; tests/cli/bootstrap.test.ts | — | — | TRACED |
| §6-R6 | 877 | Lock-out after 5 failures for 15 min (per identity since v1.31) | src/modules/auth/auth.service.ts:257–266,717; config/env.ts:120–121 | tests/auth/lockout.test.ts | — | support.md | TRACED |
| §6-R7 | 878–893 | Preferences self-only, known keys and values | src/modules/user/user.constants.ts:52–72 | tests/users/preferences.test.ts, preferences-theme.test.ts | — | — | TRACED (spec list lacks `waiting_view`) |
| §6-R8 | 894 | Reset of an active account signs in, revokes others, clears lock | auth.service.ts | tests/auth/reset.test.ts | — | — | TRACED |
| §6-R9 | 899 | Role copied from another role | src/modules/role/role.service.ts:15 | tests/modules/role.test.ts:59–63 | — | — | TRACED |
| §6-R10 | 902 | Derived alerts only from readable data | src/modules/user/user.alerts.ts:11 | tests/workspace/alerts.test.ts | — | — | TRACED |
| §6-R11 | 908 | `employee_number` unique per org; default room in branch; photo ≤ 2 MB | user.service.ts:63–79; migration 20261001145724_hub_cycle:177 | tests/workspace/people.test.ts, images.test.ts | — | — | TRACED |
| §6-R12 | 911–918 | Refresh token only in `clinic_rt` cookie; same-site guard; hashed in Redis | src/shared/cookies.ts; src/middleware/security.middleware.ts:57; auth.constants.ts:4–21 | tests/auth/cookie-session.test.ts:39; hashed-tokens.test.ts | all (sign-in) | — | TRACED |
| §6-R13 | 919 | Rotation, 20 s grace, reuse revokes all | auth.constants.ts:38 | tests/auth/rotation-grace.test.ts:46 | — | — | TRACED |
| §6-R14 | 923 | Revocation on deactivate / password set / reset / change | src/middleware/auth.middleware.ts:42 | tests/auth/revocation.test.ts:28 | — | — | TRACED |
| §6-R15 | 926–932 | Per-address limits (20 failed/15 min, forgot 5/h + 3/h per e-mail, …), auth buckets fail closed | src/modules/auth/auth.routes.ts:19–21; config/env.ts:189–197 | tests/auth/rate-limits.test.ts:59; tests/security/cross-site-limits.test.ts | — | incident-response.md:83–87 | TRACED |
| §6-R16 | 933 | Change own password | auth.service.ts | tests/auth/change-password.test.ts | — | — | TRACED |
| §6-R17 | 937 | Production bootstrap, no default credentials, seeds refuse production | src/cli/bootstrap.ts:19 | tests/cli/bootstrap.test.ts, production-guard.test.ts | e2e/global-setup.ts | go-live-checklist.md | TRACED |
| §6-R18 | 943–947 | Organisation status gates sign-in / refresh / every request | src/middleware/tenant-status.middleware.ts:17 | tests/tenant-status/enforcement.test.ts:56, jobs.test.ts | console.spec.ts:43 | incident-response.md:135 | TRACED |
| §6-R19 | 948 | Two realms; tokens refused across realms | src/platform.router.ts | tests/platform/matrix.test.ts; tests/architecture/auth-matrix.test.ts | console.spec.ts:28 | — | TRACED |
| §6-R20 | 951–961 | Second factor required for Owner/Admin (and all when set); counts to lock-out | src/modules/mfa/mfa.service.ts:43 | tests/mfa/sign-in.test.ts, self-service.test.ts | — | support.md:75 | TRACED |
| §6-R21 | 962 | Entitlements narrow every grant; records stay readable | src/modules/entitlement/entitlement.service.ts:8 | tests/entitlements/{resolve,routes}.test.ts | entitlements.spec.ts:19 | — | TRACED |
| §6-R22 | 967 | Support sessions: no refresh, no password/user/role/factor/channel changes, no export/campaign; `impersonator_id` | src/modules/support-session/support-session.service.ts:30 | tests/support-sessions/{read-only,full}.test.ts | support-session.spec.ts:11 | support.md:62 | TRACED |
| §6-R23 | 971–980 | Invitations: `invited` holds a seat, 72 h single use, audited | src/modules/user/user.invitation.ts:9 | tests/invitations/invitations.test.ts, accept-race.test.ts | — | — | TRACED |
| §6-R24 | 981–988 | Only an Owner touches another Owner; Owner-only grants; e-mails lower case | src/modules/permission/permission.service.ts:112; config/permissions.ts:204–206 | tests/users/owner-rail.test.ts:30; tests/auth/email-case.test.ts | — | — | TRACED |
| §6-R25 | 989 | Hand-over between clinic addresses (60 s single-use code; `wrong_host`) | src/modules/auth/auth.handoff.ts | tests/domains/address-handoff.test.ts | — | tenant-lifecycle.md | TRACED |
| §6-R26 | 995–1009 | Identity + memberships; chooser 5 min single use; switch clinic | src/modules/identity/*; src/modules/auth/auth.choose.ts | tests/identity/identity.test.ts:70–133 | — | docs/operations/identity.md | TRACED |
| §6-R27 | 1010–1015 | One password / factor / lock-out per person; shared factor reset only by platform | auth.service.ts:717 | identity.test.ts:150,167 | — | identity.md | TRACED |
| §6-R28 | 1016–1023 | Known identity → pending membership; direct create 409 `identity_exists`; `email_shared` | src/modules/user/user.service.ts:107,255–261 | identity.test.ts:191,214,224,236 | — | identity.md | TRACED |
| §6-R29 | 1024–1031 | First-time password opens no session (`password_change` token) | auth.service.ts:78; schema.prisma:679 | tests/auth/change-password.test.ts; tests/platform/first-password.test.ts; client/src/test/pages/FirstPassword.test.tsx | — | — | TRACED |
| §6-R30 | 1040 | Access 15 min / refresh 7 d | auth.constants.ts:29–30 (`JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`) | none found for the default lifetimes | — | — | CODE-ONLY (constitution known-drift: 7 d longer than NIST AAL2) |

### §7 Patient Management

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §7-R1 | 1207 | `patient_number` per organisation with configurable prefix | src/modules/patient/patient.service.ts:94–99; src/shared/sequence.ts:11 | tests/tenancy/numbering.test.ts | step 4 | — | TRACED |
| §7-R2 | 1208 | Phone required and format-validated | patient.validator.ts:65 | tests/patients/phone.test.ts | step 4 | — | TRACED |
| §7-R3 | 1209 | Duplicates (canonical phone + names) warn, never block | patient.service.ts:111–119,160–163; src/shared/phone.ts:41 | tests/patients/timeline-duplicates.test.ts:50; phone.test.ts | — | — | TRACED |
| §7-R4 | 1210–1211 | Delete = soft (status → inactive); only import undo removes | patient.service.ts:203–209; patient.repository.ts:28 | tests/audit/middleware.test.ts:84–93; tests/patient-imports/undo.test.ts | — | — | TRACED (a deceased patient "deleted" becomes `inactive`, losing `deceased`) |
| §7-R5 | 1212 | `last_visit_date` updated when an encounter completes | encounter.service.ts:372; encounter.repository.ts:166–167 | tests/encounters/workflow.test.ts:59 | — | — | TRACED (overwrites unconditionally — re-completing an older reopened visit moves it backwards) |
| §7-R6 | 1214 | Allergies / chronic conditions shown in every clinical strip | client strips | client/src/test/pages/{PerioExam,PerioCompare,TreatmentPlan}.strip.test.tsx | — | — | TRACED |
| §7-R7 | 1216–1224 | Hub summary parts only when readable; clinical continuity | patient.summary.ts:8 | tests/hub/summary.test.ts, continuity.test.ts | — | — | TRACED |
| §7-R8 | 1225 | Tabs without grant not offered | client PatientHub | client/src/test/pages/PatientHub.test.tsx | — | — | TRACED |
| §7-R9 | 1228 | Per-tooth history by grant, private docs hidden | patient.tooth-history.ts:9 | tests/hub/tooth-history.test.ts | — | — | TRACED |
| §7-R10 | 1236 | Timeline cursor paging, limit ≤ 100 | src/shared/timeline-page.ts:13 | tests/hub/timeline-cursor.test.ts | — | — | TRACED |
| §7-R11 | 1238 | Patient photo JPEG/PNG ≤ 2 MB, content-checked, audited | patient.service.ts:379 | tests/workspace/images.test.ts | — | — | TRACED |
| §7-R12 | 1241–1246 | One current coverage, replaced in one transaction; insurance needs active company + expiry | patient.coverage.repository.ts:45–51; patient.coverage.service.ts:172–187; migration hub_cycle:174 (partial unique) | tests/workspace/coverage.test.ts | — | — | TRACED |
| §7-R13 | 1247–1253 | ID type; insurance coverage needs ID + type (422 `coverage.id_required`); names kept as entered | patient.coverage.service.ts:111–121 | tests/patients/id-type.test.ts:37–71 | — | — | TRACED |
| §7-R14 | 1254–1261 | Search across names/number/ID/e-mail/all phones; `previous_file_number` exact | patient.repository.ts:51; patient.service.ts:215–268 | tests/workspace/search.test.ts; tests/patients/previous-file-number.test.ts | step 4/8 | — | TRACED (header and full search are scoped to the caller's branch via `branchInScope`, spec silent) |
| §7-R15 | 1262–1275 | Import ≤ 10 000 rows; row checks; 10 previews/hour | src/modules/patient-import/patient-import.constants.ts:61; patient-import.routes.ts:25 | tests/patient-imports/preview.test.ts:86, preview-large.test.ts | — | first-day-setup.md §7 | TRACED |
| §7-R16 | 1276–1281 | Preview groups; refused CSV guarded; 24 h auto-discard | patient-import.service.ts:122; constants.ts:70 | preview.test.ts; cleanup.test.ts; rows.test.ts | — | — | TRACED |
| §7-R17 | 1282–1288 | Apply: numbering in chunks, re-check duplicates, **no marketing consent** | patient-import.service.ts:247 | apply.test.ts; apply-stop.test.ts | — | — | TRACED |
| §7-R18 | 1289–1292 | Undo: only untouched patients, within 30 days, once, audited with before-snapshot | patient-import.service.ts:270 | tests/patient-imports/undo.test.ts | — | — | TRACED |
| §7-R19 | 1293–1297 | Incomplete patients (no DOB/gender) — never guessed age | patient.rules.ts:15 | tests/patients/incomplete.test.ts | — | — | TRACED |
| §7-R20 | 1297 (+§21) | Minor (< 18) needs emergency contact | patient.service.ts:24,130–144 | tests/patients/timeline-duplicates.test.ts:76 | — | — | TRACED |
| §7-R21 | 1371, 1373 | `GET /patients/:id/encounters`, `GET /patients/:id/invoices` | not routed (src/app.ts:169–186; patient.routes.ts:19–50) — served by `GET /encounters?patient_id`, `GET /invoices?patient_id` | — | — | — | IMPLEMENTED-DIFFERENTLY |
| §7-R22 | 1392–1394 | Profile cache 5 min, search 2 min, invalidated on update | patient.service.ts:25–26,179,198 | tests/isolation/cache-tenancy.test.ts | — | — | TRACED |

### §8 Appointments & Waitlist

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §8-R1 | 1489–1500 | Valid-transitions table (incl. v1.5, v1.35) | src/modules/appointment/appointment.constants.ts:17–26; appointment.service.ts:590–592 | tests/appointments/transitions.test.ts:42–201 | steps 5, 8, 9 | — | TRACED |
| §8-R2 | 1504–1509 | Booking refused outside hours / holiday / schedule / provider clash / room full | appointment.availability.ts:80; appointment.service.ts:200–216 | slots-booking.test.ts:61–120 | step 5 | — | TRACED |
| §8-R3 | 1510 | Duration from service or slot length | appointment.service.ts:263 | slots-booking.test.ts:120 | — | — | TRACED |
| §8-R4 | 1511 | Double booking blocked, overridable by Owner/Admin | appointment.service.ts:218,271–272 | slots-booking.test.ts:61 | — | — | TRACED |
| §8-R5 | 1512–1514 | `check_in_time` on arrival; kept from Awaiting payment → Checked-in | appointment.service.ts:696–701 | transitions.test.ts:42,161; tests/billing/checkin-payment.test.ts:128 | step 8 | — | TRACED |
| §8-R6 | 1514 | `check_out_time` on Completed | appointment.service.ts:702 | transitions.test.ts:42 | — | — | TRACED |
| §8-R7 | 1515 | Cancellation needs a reason | appointment.service.ts:703–707 | transitions.test.ts:84 | — | — | TRACED |
| §8-R8 | 1516 | No-show counted on the patient (flag ≥ 3) | appointment.repository.ts:198; constants NO_SHOW_FLAG_THRESHOLD | transitions.test.ts:105; transition-race.test.ts:53 | — | — | TRACED |
| §8-R9 | 1517, 1523–1526 | Reschedule = one transaction (create + cancel), self-overlap tolerated, `rescheduled_from` only by the action | appointment.repository.ts:131–150; appointment.service.ts:981; APPOINTMENT_CREATE_FIELDS (constants) | tests/appointments/reschedule.test.ts; move-race.test.ts:68 | — | — | TRACED |
| §8-R10 | 1518 | Waitlist entries auto-expire after preferred date | waitlist.repository.ts:26–30; waitlist.service.ts:31 | calendar-waitlist-providers.test.ts | — | — | TRACED (expiry uses the UTC day, `nowInZone('UTC')`, not the clinic's — AGENTS.md §5 *Time*) |
| §8-R11 | 1519 | Next available within 60 days | appointment.service.ts:540–579 | tests/appointments/next-available.test.ts | step 17 | — | TRACED |
| §8-R12 | 1527 | Calendar availability shading | appointment.service.ts:418 | calendar-availability.test.ts | — | — | TRACED |
| §8-R13 | 1532 | Booking from a waitlist entry, atomic | appointment.service.ts:223–231,303–306 | waitlist-booking.test.ts:59 | — | — | TRACED |
| §8-R14 | 1536–1541 | Visit link; cancelled visit → Checked-in (audited); `complete` refused while visit open | encounter.service.ts:390–401; appointment.service.ts:684–686 | tests/cycle/visit-link.test.ts; state-machine-021.test.ts:32,78 | — | — | TRACED |
| §8-R15 | 1544 | Rebook from a past no-show/cancel, old unchanged | appointment.service.ts:237–243 | tests/cycle/rebook.test.ts:47 | — | — | TRACED |
| §8-R16 | 1548–1564 | Today board groups, fields, own scope; stats | src/modules/appointment/appointment.today.ts:22 | tests/cycle/today.test.ts; tests/workspace/today-stats.test.ts; client Today.test.tsx | step 22 | — | TRACED |
| §8-R17 | 1565 | Booking type pre-filled from visit category | encounter.visit-category.ts | tests/workspace/visit-category.test.ts | — | — | TRACED |
| §8-R18 | 1567–1583 | Check in and pay; walk-in fee; payment chip; next-day follow-up | client TodayCard / WalkInCheckInDialog | client/src/test/pages/Today.payment.test.tsx, Today.invoice.test.tsx; AddPatient.checkin.test.tsx | — | — | TRACED |
| §8-R19 | 1587–1594 | Check-in → **Awaiting payment** while the consultation is due (setting on, dated today, fee > 0, rule unsatisfied); 409 `payment_required` on re-check-in | appointment.service.ts:687–693; invoice.service.ts:480–487 | tests/billing/checkin-payment.test.ts:77–128 | none (e2e fee 0) | — | TRACED (see gap G3: other-day check-in skips the gate) |
| §8-R20 | 1595–1599 | Paid / zero-share check-in invoice admits; payment never fails because of it | appointment.service.ts:751–775; invoice.service.ts:527; payment.service.ts:82 | checkin-payment.test.ts:128–185 | none | — | TRACED |
| §8-R21 | 1600–1603 | Let in without payment, reason 3–300, audited | appointment.service.ts:737–743 | tests/appointments/admit-unpaid.test.ts | none | — | TRACED |
| §8-R22 | 1604–1606 | Awaiting payment keeps the slot, never opens a visit | constants BLOCKING_STATUSES; src/modules/encounter/encounter.constants.ts:28 | transitions.test.ts:201; checkin-payment.test.ts:197 | — | — | TRACED |
| §8-R23 | 1613–1621 | Walk-in check-in at the current minute, no booking checks, overlap = warning; own scope | appointment.service.ts:907–960 | tests/appointments/walk-in-checkin.test.ts:41,61 | — | — | TRACED |
| §8-R24 | 1622–1625 | Doctor's walk-in visit refused (409) while payment due | encounter.service.ts:212–216 | walk-in-checkin.test.ts:92 | — | — | TRACED |
| §8-R25 | 1633–1639 | Daily ticket per branch-day, never reused | migration 20261024120000_waiting_room_table:11 (trigger + unique) | tests/waiting-room/tickets.test.ts:43–120 (incl. 20 concurrent) | — | — | TRACED |
| §8-R26 | 1640–1646 | `checked_in_by`; `fee_payments` only to Payments Read | appointment.service.ts:700 | tests/waiting-room/fee-payments.test.ts | — | — | TRACED |
| §8-R27 | 1647–1650 | Call only a Checked-in patient (409 `not_callable`), audited | appointment.service.ts:722–728 | tests/waiting-room/board-and-call.test.ts:73 | — | — | TRACED |
| §8-R28 | 1651–1657 | Call mode per branch (Owner/Admin); hall screen never shows patient names; ≤ 20 calls | appointment.routes.ts:24; branch `call_mode` (schema.prisma:635) | tests/waiting-room/calls-feed.test.ts:37–67; client WaitingDisplay.test.tsx | — | — | TRACED |
| §8-R29 | 1658–1670 | Waiting room as a table; `waiting_view` preference | client components | client/src/test/pages/ClinicDashboard.test.tsx; user.constants.ts:71 | — | — | TRACED |
| §8-R30 | 1700 | `POST /appointments/:id/start` = "Start encounter" | appointment.controller.ts:90 (status-only `in_progress`); client AppointmentDialog.tsx:229–240 offers *Start* then *Complete* without a visit | transitions.test.ts:42 | — | — | IMPLEMENTED-DIFFERENTLY (gap G4) |
| §8-R31 | 1472–1474 | Scheduled → Checked-in "with the same … date rules as Confirmed → Checked-in" | no date rule on check-in (appointment.controller.ts:67–68; appointment.service.ts:680–713) | checkin-payment.test.ts:89–93 (tomorrow's appointment → `checked_in`) | critical-path steps 5 + 8 check in **tomorrow's** appointment | — | IMPLEMENTED-DIFFERENTLY / spec gap (G3) |
| §8-R32 | 1720–1722 | Today list / slots cached 1 min | constants CACHE_TTL_SECONDS = 60 | none for the TTL (invalidation only: tests/isolation/cache-tenancy.test.ts) | — | — | CODE-ONLY |

### §9 Visit / Encounter

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §9-R1 | 1882–1887 | Walk-in encounter creates its appointment in one transaction; overlap = warning | encounter.service.ts:238–247; appointment.service.ts:866 | tests/encounters/create.test.ts:145; tests/cycle/walk-in.test.ts | — | — | TRACED |
| §9-R2 | 1888 | From an appointment only when Checked-in / In-progress | encounter.service.ts:191–193; encounter.constants.ts:28 | create.test.ts:35–80 | step 9 | — | TRACED |
| §9-R3 | 1889–1890 | Create → appointment In-progress; complete → Completed | encounter.service.ts:237,375–378 | create.test.ts:42; workflow.test.ts:59 | steps 9, 16b | — | TRACED (non-atomic — gap G5) |
| §9-R4 | 1892 | Procedure `unit_price` snapshot | encounter procedures | tests/encounters/procedures.test.ts:31 | step 15 | — | TRACED |
| §9-R5 | 1893 | Linked procedure completes its planned procedure | src/modules/treatment-plan/treatment-plan.hooks.ts | tests/treatment-plans/link.test.ts | — | — | TRACED |
| §9-R6 | 1894 | Only providers create / complete | encounter.service.ts:106–109,177,366 | create.test.ts:111–126 | — | — | TRACED |
| §9-R7 | 1895 (+§21 Enc #2) | Completed encounter editable only after an Owner/Admin reopen, audited | encounter.service.ts:412–423 | workflow.test.ts:116–133 | — | — | TRACED for the gate; **side effect on the appointment IMPLEMENTED-DIFFERENTLY** (G2) |
| §9-R8 | 1896 | Notes saved explicitly, kept across other saves | client Encounter page | client/src/test/pages/Encounter.test.tsx | step 10 | — | TRACED |
| §9-R9 | 1897–1901 | Finding kinds; catalogue snapshot | encounter.service.ts findings | tests/encounters/findings.test.ts, diagnoses.test.ts, laterality.test.ts | step 11 | — | TRACED |
| §9-R10 | 1902–1906 | Chronic finding appended to the patient, audited, cache cleared | encounter.service.ts:53 | tests/encounters/chronic.test.ts | — | — | TRACED |
| §9-R11 | 1907–1912 | Assistant: symptoms/signs only, in-progress visits of the branch | encounter.service.ts:123–134; config/permissions.ts:69 | tests/encounters/assistant-findings.test.ts | — | — | TRACED |
| §9-R12 | 1913–1922 | Catalogue seed, folded search, most used, no delete | clinical-catalog.service.ts:35; src/shared/arabic.ts:20 | tests/clinical-catalog/{seed,search,most-used,crud}.test.ts | — | — | TRACED |
| §9-R13 | 1923–1954 | Guided visit sections and completion marks never block | client Encounter page | client/src/test/pages/Encounter.test.tsx, Encounter.021.test.tsx | steps 10–16b | — | TRACED |
| §9-R14 | 1955–1966 | Intake: one per appointment and per visit, ranges, at least one value | src/modules/intake/intake.service.ts:16; src/shared/intake.ts:23 | tests/intake/{rules,appointment-intake,encounter-intake}.test.ts | — | — | TRACED |
| §9-R15 | 1967–1980 | Intake access rules (receptionist only via appointment) | intake service | tests/intake/appointment-intake.test.ts, encounter-intake.test.ts, audit.test.ts | — | — | TRACED |
| §9-R16 | 1981–1993 | Follow-up list rows, exclusions, 12-month rule, own scope | src/modules/follow-up/follow-up.sources.ts:45 | tests/follow-ups/list.test.ts, sources.test.ts | — | — | TRACED |
| §9-R17 | 1994–1997 | Follow-up editable after completion (nothing else reopened) | encounter.service.ts:327–341 | tests/cycle/follow-up-after-completion.test.ts | step 17 | — | TRACED |
| §9-R18 | 1998–2003 | Next steps / no-charge hint / Mark no charge buttons | client Encounter | client/src/test/pages/Encounter.invoice.test.tsx | — | — | TRACED |
| §9-R19 | 2004–2012 | Chart-derived suggestions; dismissals stored + audited | encounter.routes.ts:32–39; src/shared/finding-rules.ts | tests/dental-depth/finding-rules.test.ts; client Encounter.suggestions.test.tsx | — | — | TRACED |
| §9-R20 | 2013–2019 | Visit category fixed at creation (window, closed case, cancelled ignored) | src/shared/visit-category.ts:16; encounter.service.ts:156–165,231–236 | tests/workspace/visit-category.test.ts + tests/fixtures/visit-category-reference.json | — | — | TRACED |
| §9-R21 | 2020–2022 | Close the case (*Treatment finished*) | encounter.service.ts:349–360 | tests/workspace/visit-category.test.ts:264–306; client/src/test/pages/Encounter.category.test.tsx | — | — | TRACED |
| §9-R22 | (AGENTS §5) | Lifecycle writes conditional on the read status (complete / cancel / reopen / edit) | encounter.repository.ts:111–115,158–159 (unconditional `update({ where: { id } })`) | none (only numbering race in workflow.test.ts:158) | — | — | NOT IMPLEMENTED (gap G5) |

### §10 Dental, Perio, Clinical Exchange

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §10-R1 | 2286–2288 | Chart auto-created on first dental encounter; adult ≥ 12; teeth seeded | src/modules/dental/dental.hooks.ts:8; dental.service.ts:28–53 | tests/dental/chart.test.ts:9; teeth-table.test.ts | step 12 | — | TRACED |
| §10-R2 | 2289–2290 | Procedure → ToothProcedure; conditions treated | dental hooks | tests/dental/procedures.test.ts, conditions.test.ts | step 15 | — | TRACED |
| §10-R3 | 2293 | Extraction → missing, implant → implant, audited, not reverted | dental.constants.ts:18; dental.service.ts:9 | tests/dental/status-rule.test.ts | — | — | TRACED |
| §10-R4 | 2294 | Bulk condition / status all-or-nothing, per-tooth audit | dental.service.ts:389,443 | conditions-bulk.test.ts; status-bulk.test.ts | — | — | TRACED |
| §10-R5 | 2197–2200 | Tooth numbers Universal 1–32, deciduous FDI 51–85 only | src/shared/teeth.ts | tests/encounters/procedures.test.ts:59–78 | — | — | TRACED |
| §10-R6 | 2314–2321 | Condition details / materials / state combinations refused | src/shared/dental-rules.ts:12,221–305 | tests/dental-depth/{condition-detail,work}.test.ts (work.test.ts:64) | — | — | TRACED |
| §10-R7 | 2322–2329 | Peri-implant only on implant; mobility/ortho; contradiction warnings | dental-rules.ts; dental.service.ts | condition-detail.test.ts:158; implant-mobility-ortho.test.ts; rules.test.ts | — | — | TRACED |
| §10-R8 | 2300–2313 | Pick on chart; Add to chart (no chart created without read) | client picker, addToChart.ts | client/src/test/components/dental, encounters | — | — | TRACED |
| §10-R9 | 2429–2431 (P1) | 32 permanent teeth, missing skipped, no chart created | perio.service.ts:250 | tests/perio/exams.test.ts | — | — | TRACED |
| §10-R10 | 2434–2442 (P3) | Furcation entrances only per tooth type | src/shared/perio.ts:22 | tests/perio/rules.test.ts + fixtures/perio-reference.json | — | — | TRACED |
| §10-R11 | 2443 (P4) | Per-tooth audited save, last write wins | perio.service.ts:370,484–497 | tests/perio/teeth.test.ts | — | — | TRACED |
| §10-R12 | 2454–2458 (P7–P8) | Completion fixes summary; only never-completed drafts deletable; Owner/Admin reopen audited | perio.service.ts:532,576,590 | tests/perio/lifecycle.test.ts | — | — | TRACED |
| §10-R13 | 2496–2535 (P19–P20) | 2018 staging/grading suggestion; recall interval | src/shared/perio-assessment.ts:16 | tests/perio-depth/assessment-rules.test.ts + fixtures/perio-assessment-reference.json; recall-follow-up.test.ts | — | — | TRACED (clinical correctness of the reference cases NOT VERIFIABLE by code review) |
| §10-R14 | 2485–2489 (P17) | Voice dictation never sends patient identifiers to the vendor | client only | — | — | — | NOT VERIFIABLE |
| §10-R15 | 2546–2561 (P23–P24) | Microbiology panel; research figures (same examiner refused) | src/modules/microbiology, research; src/shared/perio-research.ts | tests/perio-depth/microbiology.test.ts; tests/research | — | — | TRACED |
| §10-R16 | 2629–2638 (X1–X2) | FHIR R4 coding; anonymised exports strip identifiers, birth year only; doctor own patients | src/modules/clinical-exchange/{fhir.ts:8,anonymise.ts:47–64} | tests/exchange/{fhir,anonymise,export-permissions}.test.ts | — | — | TRACED |
| §10-R17 | 2640–2646 (X4) | Import preview; only accepted items; nothing existing changed | clinical-exchange.service.ts:18 | tests/exchange/import.test.ts | — | — | TRACED |
| §10-R18 | 2647–2652 (X5–X6) | Every export/import/report audited | report-events | tests/exchange/report-events.test.ts | — | — | TRACED |

### §11 Treatment Plans

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §11-R1 | 2756–2775 | Plan / item state machines; correction transition only automatic | treatment-plan.constants.ts:26–40 | tests/treatment-plans/state-machine.test.ts:14–100; lifecycle.test.ts:97 | steps 13–14 (draft only) | — | TRACED (Accepted → Completed in one step, state-machine.test.ts:81, not in the diagram) |
| §11-R2 | 2780 | Present needs ≥ 1 non-cancelled item | treatment-plan.service.ts:348 | lifecycle.test.ts:67 | — | — | TRACED |
| §11-R3 | 2781 | Accept needs acknowledgment; consent document rules | treatment-plan.service.ts:405 | lifecycle.test.ts:81,316–341 | — | — | TRACED |
| §11-R4 | 2784 | Totals and discount bounds; auto clamp audited | treatment-plan.service.ts | items.test.ts:53,83,143; lifecycle.test.ts:219 | — | — | TRACED |
| §11-R5 | 2786 | Content changes outside Draft by Owner/Admin only; items cancelled not removed | treatment-plan.service.ts:183–194 | lifecycle.test.ts:151–191 | — | — | TRACED |
| §11-R6 | 2790 | Price lock after acceptance | treatment-plan.service.ts | lifecycle.test.ts:191–219,370 | — | — | TRACED |
| §11-R7 | 2791 | Link rules (same patient, accepted plan, open item, plans:write) | treatment-plan.hooks.ts | tests/treatment-plans/link.test.ts | — | — | TRACED |
| §11-R8 | 2792 | Amendment (one pending, superseded items) | treatment-plan.service.ts:491–499 | tests/treatment-plans/amend.test.ts | — | — | TRACED |
| §11-R9 | 2793 | Correction when the linked procedure is cancelled / unlinked | treatment-plan.hooks.ts | link.test.ts; state-machine.test.ts:95 | — | — | TRACED |
| §11-R10 | 2794 | Receptionist summary = full read | config/permissions.ts:85 | tests/rbac/matrix.test.ts | — | — | TRACED |

### §12 Billing & Payments

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §12-R1 | 2928–2931, 3016–3024 | Totals, shares, tax per share, cent to patient, citizen exemption | src/shared/billing-math.ts:15–116; src/shared/coverage.ts:9 | tests/billing/math.test.ts + fixtures/billing-reference.json; coverage-split.test.ts | step 18 | — | TRACED |
| §12-R2 | 2936 vs 3034 | Refund = negative payment (base) vs positive linked refund row (rule 18) | payment.service.ts:139–168 (positive `kind: refund`) | tests/billing/refunds-credits.test.ts:77 | — | — | IMPLEMENTED-DIFFERENTLY from base rule 7 (spec self-contradiction; code follows rule 18) |
| §12-R3 | 2937 | Cancelled invoice takes no payment | payment.service.ts:56–57 | tests/billing/payments.test.ts | — | — | TRACED |
| §12-R4 | 2938, 3028–3031 | `INV-YYYY-00001` yearly, no gaps, under a lock; zero total → paid | invoice.service.ts:1168–1189; src/shared/sequence.ts:26,44 | tests/billing/sequence.test.ts; invoice-state-machine.test.ts | step 18 | — | TRACED |
| §12-R5 | 2939 | VAT default 15 % per organisation | schema.prisma:501 | tests/billing/math.test.ts | — | first-day-setup.md §5 | TRACED |
| §12-R6 | 2940 | Price snapshots on invoices | invoice lines | tests/billing/invoice-from-visit.test.ts; tests/treatment-plans/lifecycle.test.ts:370 | — | — | TRACED |
| §12-R7 | 3000–3002 | Billing settings / provider fees audited, never change issued invoices | src/modules/billing-settings/billing-settings.service.ts:89–112 | tests/billing/services.test.ts, currency.test.ts | — | first-day-setup.md §5 | TRACED |
| §12-R8 | 3003–3009 | Automatic draft after completion, own transaction, never blocks completion; no draft when nothing billable | invoice.service.ts:683; src/shared/clinical-hooks.ts:169–173 | tests/encounters/completed-hook.test.ts; tests/billing/invoice-from-visit.test.ts; no-charge.test.ts | step 16b → 18 | — | TRACED |
| §12-R9 | 3010–3015 | Lines from an encounter (consultation by category, procedures not billed elsewhere) | invoice.service.ts | invoice-from-visit.test.ts | step 18 | — | TRACED |
| §12-R10 | 3025–3027 | Coverage snapshot; expired insurance = cash + warning | invoice.service.ts:70 | tests/billing/coverage-on.test.ts | — | — | TRACED |
| §12-R11 | 3032–3038 | Payment ≤ patient balance; refund ≤ payment − refunds; row-locked; methods exclude insurance | payment.service.ts:51–84,139–168 | payments.test.ts:74; refunds-credits.test.ts:77 | step 19 | — | TRACED |
| §12-R12 | 3039–3042 | Cancel only before money moved; reopened-visit cancel cancels draft | invoice.service.ts:1200–1212 | invoice-from-visit.test.ts:349; review-fixes.test.ts:204 | — | — | TRACED |
| §12-R13 | 3043–3048 | Credit notes bounded per share; credit due | src/modules/invoice/invoice.credit.ts:47 | refunds-credits.test.ts; balance.test.ts | — | — | TRACED |
| §12-R14 | 3049–3052 | Plan invoices at accepted price; not to roles without Invoices Read | invoice.service.ts | tests/billing/plan-invoices.test.ts | — | — | TRACED |
| §12-R15 | 3053–3056 | Insurer receivables, allocations ≤ balance | src/modules/insurer-payment/insurer-payment.service.ts:31 | tests/billing/insurer.test.ts | — | — | TRACED |
| §12-R16 | 3057–3059 | Overdue on read + scheduled job | src/modules/billing/billing.queue.ts:13–28 | tests/billing/overdue-cash.test.ts; balance.test.ts:61 | — | — | TRACED |
| §12-R17 | 3060–3064 | Patient balance (doctors summary only) | src/modules/billing/billing.service.ts:30 | balance.test.ts; doctor-invoices.test.ts | step 20 | — | TRACED |
| §12-R18 | 3065–3068 | Cash summary; provider income attribution | billing.service.ts:65,135; src/shared/attribution.ts:17 | tests/billing/provider-income.test.ts; tests/reports/attribution-parity.test.ts | — | — | TRACED |
| §12-R19 | 3069 | Bilingual PDFs audited as `print` | report-events route | tests/billing/report-events.test.ts | — | — | TRACED |
| §12-R20 | 3071–3103 | No-charge visits, Mark no charge (Invoices Update, note 3–500), Visits to invoice | invoice.service.ts:539–700; billing.service.ts:251 | tests/billing/no-charge.test.ts (165: `nothing_to_bill`) | — | — | TRACED |
| §12-R21 | 3142–3155 | Check-in invoice: today, allowed statuses, refusals (`appointment_not_billable`, `no_consultation_fee`, `visit_already_invoiced`) | invoice.service.ts:428–439; app.ts:158 | tests/billing/checkin-invoice.test.ts:85,135; checkin-today.test.ts | — | — | TRACED |
| §12-R22 | 3156–3162 | Completion leaves the consultation out after a check-in invoice | invoice.service.ts | tests/billing/checkin-completion.test.ts:84 | — | — | TRACED |
| §12-R23 | 3163–3171 | `invoices:discount` grant; `max_discount_pct` (Services Write exempt) | invoice.service.ts:203,1025 | tests/billing/discount-grant.test.ts:91 | — | — | TRACED |
| §12-R24 | 3172–3177 | Doctors' (b) invoice scope; attribution encounter → plan → appointment | shared/attribution.ts:17 | tests/billing/doctor-invoices.test.ts; attribution-parity.test.ts | — | — | TRACED |
| §12-R25 | 3193–3199 | Check-in rule satisfied (`full_share` / `any_amount`), later refund doesn't move back | src/shared/billing-math.ts:207 | tests/billing/checkin-payment.test.ts:128–185 | — | — | TRACED |
| §12-R26 | 3200–3207 | Currency chosen from ISO 4217, locked after first issued invoice/payment | billing-settings.service.ts:54–84 | tests/billing/currency.test.ts:33; session-currency.test.ts | — | — | TRACED |
| §12-R27 | 3208–3219 | Consultation row among the visit's services (Invoices Read, doctor own) | app.ts:190 (`encounterConsultationRoutes`) | tests/billing/visit-consultation.test.ts | — | — | TRACED |

### §13 Communication Center

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §13-R1 | 3308, 3378–3382 | Consent checked **at send time**; defaults channels on / marketing off; opted-out automatic → next channel | src/modules/message/message.queue.ts:158–181; src/modules/consent/consent.constants.ts:13–17; consent.service.ts:168 | tests/communication/consent.test.ts, consent-race.test.ts | — | — | TRACED |
| §13-R2 | 3309, 3393 | Reminders only for Scheduled / Confirmed | src/modules/communication/communication.triggers.ts:357 | appointment-triggers.test.ts | step 7 | — | TRACED |
| §13-R3 | 3311, 3411–3416 | Retries ×3 with 1/2/4 min backoff; permanent not retried; sent at most once | message.queue.ts:25–48,183–201 | tests/communication/worker.test.ts | — | — | TRACED |
| §13-R4 | 3359–3366 | Placeholders per type; seeded defaults insert-only; one default per combination | src/modules/message-template/message-template.service.ts:15; src/shared/message-placeholders.ts:14 | templates.test.ts; placeholders.test.ts + fixture; seed.test.ts | — | first-day-setup.md §6 | TRACED |
| §13-R5 | 3367–3374 | Rendering at creation; stored text never changes | src/modules/message/message.render.ts | send.test.ts | step 21 | — | TRACED |
| §13-R6 | 3375–3377 | Canonical recipient; uncanonical fails at once | src/modules/message/message.recipient.ts:11 | worker.test.ts; send.test.ts | — | — | TRACED |
| §13-R7 | 3383–3388 | Automation defaults; `enabled_at` prevents floods | src/modules/communication/communication.seed.ts | settings.test.ts; seed.test.ts | — | — | TRACED |
| §13-R8 | 3389–3401 | Six triggers and their sending periods; inactive patients excluded | communication.triggers.ts:357; message.queue.ts:164 | appointment-triggers.test.ts; billing-followup-triggers.test.ts | steps 6–7 | — | TRACED |
| §13-R9 | 3402–3406 | Send window; dedup key unique | communication.triggers.ts:87; migration 20261008100000_communication:203 | appointment-triggers.test.ts:20,114 | — | — | TRACED |
| §13-R10 | 3407–3410 | `skipped` with reason | message.queue.ts:164–181 | appointment-triggers.test.ts | — | — | TRACED |
| §13-R11 | 3417–3418 | 30 manual/min/user, 10/patient/day; body/subject lengths | message.constants.ts:16–19; message.service.ts:23 | tests/communication/rate-limit.test.ts | — | — | TRACED |
| §13-R12 | 3419–3421 | Doctor (b) history of own patients, `payment_reminder` text withheld | message.service.ts | tests/communication/history.test.ts | — | — | TRACED |
| §13-R13 | 3422–3432 | Drivers by env; per-organisation credentials; never another clinic's identity | src/shared/channels/*; src/modules/channel/channel.driver.ts | tests/channels/*; tests/communication/channels.test.ts | — | — | TRACED |
| §13-R14 | 3433–3440 | WhatsApp webhook HMAC over raw body; per-entry routing; never backwards | src/modules/webhook/webhook.service.ts; app.ts:111 | tests/communication/webhook.test.ts; tests/webhooks | — | — | TRACED |
| §13-R15 | 3441–3447 | Stored notifications; unread count cached 1 min; read ones deleted after 90 days | src/modules/notification/notification.service.ts:9,111; notification.constants.ts:14 | tests/communication/notifications.test.ts | — | — | TRACED (docs/status-report.md:995 recorded the "caches the unread count" case failing at 027; current state NOT VERIFIABLE without a run) |
| §13-R16 | 3476–3479 | `marketing` templates campaign-only; campaign messages not resendable | message.service.ts:233,471 | tests/segmentation/campaign-messages.test.ts:248; marketing.test.ts | — | — | TRACED |

### §14 Segmentation & Marketing Consent

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §14-R1 | 3547, 3691–3694 | Marketing consent off by default, explicit, method/when/who recorded | consent.constants.ts:17,38; consent.service.ts:40 | tests/segmentation/consent-method.test.ts | — | — | TRACED |
| §14-R2 | 3549, 3662–3664 | Campaigns only to active, opted-in, channel-opted-in, reachable patients (start, release, send) | src/modules/campaign/campaign.runner.ts:165; message.queue.ts:167–175 | campaign-create.test.ts; campaign-runner.test.ts; campaign-messages.test.ts | — | — | TRACED |
| §14-R3 | 3618–3626 | Evaluation over active patients only; definitions (age, local day, …) | src/modules/segment/segment.repository.ts:8 | tests/segmentation/evaluate.test.ts; consistency.test.ts | — | — | TRACED |
| §14-R4 | 3627–3629 | Validation 422 naming the condition | src/shared/segment-filters.ts:297 | filters.test.ts + fixtures/segment-filters-reference.json | — | — | TRACED |
| §14-R5 | 3630–3633 | Name unique (case-insensitive, live only); soft delete | segment service/repository | tests/segmentation/segments.test.ts | — | — | TRACED |
| §14-R6 | 3639–3645 | CSV export: BOM, 50 000 cap, formula guard, audited `export` | src/modules/segment/segment.export.ts; src/shared/csv.ts:2 | tests/segmentation/export.test.ts, csv.test.ts | — | — | TRACED |
| §14-R7 | 3646–3656 | Campaign creation: copied filters/content; ≤ 10 000 eligible | campaign service | campaign-create.test.ts:132,402 | — | — | TRACED |
| §14-R8 | 3665–3680 | Start/release in marketing window, rate per minute, one marketing message per patient per day | campaign.runner.ts:165 | campaign-runner.test.ts:308 | — | — | TRACED |
| §14-R9 | 3687–3690 | Campaign states and cancel | src/shared/campaign-status.ts:16 | campaign-status.test.ts | — | — | TRACED |
| §14-R10 | 3695–3698 | WhatsApp STOP / إيقاف replies opt out | webhook.service.ts:12 | tests/segmentation/stop-replies.test.ts | — | — | TRACED |
| §14-R11 | 3699–3701 | Marketing window start < end | communication settings + migration CHECK | tests/communication/settings.test.ts | — | — | TRACED |

### §15 Reporting

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §15-R1 | 3831–3840 | Dashboard figures (0 never absent; reschedule moves excluded) | src/modules/report/report.dashboard.ts | tests/reports/dashboard.test.ts | step 22 (presence only) | — | TRACED |
| §15-R2 | 3841–3847 | Home page by grants (Today at a glance / finance dashboard / greeting) | client dashboard | client/src/test/pages/Dashboard.test.tsx, Dashboard.switch.test.tsx | step 22 | — | TRACED |
| §15-R3 | 3848–3855 | Scopes all / summary (own practice) / financial (money only); merge ranks financial | report.service.ts:116; config/permissions.ts:115 | tests/reports/scopes.test.ts; rbac/scope-rank.test.ts; client Reports.scopes.test.tsx | — | — | TRACED |
| §15-R4 | 3856–3861, 3899–3900 | Periods, grouping, comparison; 366-day / 92-day limits → 422 | src/shared/report-periods.ts | periods.test.ts + fixture; period-bounds.test.ts; filters.test.ts:18 | — | — | TRACED |
| §15-R5 | 3862–3895 | Revenue / by doctor / by service / appointments / no-shows / patients / outstanding definitions | src/modules/report/report.{revenue,appointments,patients,outstanding}.ts | tests/reports/{revenue,revenue-by-doctor,revenue-by-service,appointments,no-shows,patients,outstanding}.test.ts | — | — | TRACED |
| §15-R6 | 3825–3826 | Imported patients are returning, not registrations | report.patients.ts | tests/reports/imported-patients.test.ts | — | — | TRACED |
| §15-R7 | 3901–3905 | Caches 5 / 10 min, invalidation, `fresh`, cache failure never fails | src/shared/cache.ts | tests/reports/cache.test.ts | — | — | TRACED |
| §15-R8 | 3906–3914 | CSV formula guard, audited `export`; prints via report-events; screen reads not audited | src/modules/report/report.csv.ts:19 | tests/reports/csv.test.ts, csv-export.test.ts | — | — | TRACED |
| §15-R9 | 3915–3916 | Provider income = by-doctor row | src/shared/attribution.ts | attribution-parity.test.ts | — | — | TRACED |

### §16 Documents

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §16-R1 | 3963, 3975 | JPEG/PNG/PDF/DICOM/TIFF by content signature | src/shared/file-signature.ts:7 | tests/documents/signature.test.ts | step 16 | — | TRACED |
| §16-R2 | 3964 | ≤ 20 MB per file | config/env.ts:148; src/modules/document/document.upload.ts:10 | tests/documents/upload.test.ts:50 | — | — | TRACED |
| §16-R3 | 3965 | Key `{org}/{patient}/{year}/{generated}`; original name kept | src/shared/storage.ts:42–51 | tests/documents/storage.test.ts | — | — | TRACED |
| §16-R4 | 3969, 3972 | Never deleted — archived; restorable; read-only when archived | document.service.ts:276 | tests/documents/archive.test.ts | — | — | TRACED |
| §16-R5 | 3970 | Private documents only for providers + Owner/Admin; 404 for others everywhere | document.service.ts:18–32,101,250 | tests/documents/privacy.test.ts | — | — | TRACED |
| §16-R6 | 3971 | Edit = Read + Upload; archive = uploader or Owner/Admin | document.service.ts | tests/documents/update.test.ts, archive.test.ts | — | — | TRACED |
| §16-R7 | 3973–3974 | One document per file; any patient status | document.service.ts:88 | upload.test.ts | — | — | TRACED |
| §16-R8 | 3976 | Tooth counts of visible X-rays/photos | document service | tests/documents/tooth-counts.test.ts | — | — | TRACED |
| §16-R9 | 3980–3986 | Local/S3 drivers, SSE, files only through authorised endpoints, no pre-signed links; copy command | src/shared/storage.ts:137–180; src/cli/storage-copy.ts | tests/storage/s3-storage.test.ts; tests/cli/storage-copy.test.ts | — | backup-restore.md | TRACED (the "no reusable link" property is by absence — no `presign` in src; no guard test) |
| §16-R10 | 3967 | Documents in the timeline (private hidden) | src/modules/document/document.timeline.ts | tests/documents/timeline.test.ts | — | — | TRACED |

### §17 Audit Log

| Req | Spec line | Requirement | Code | Test | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §17-R1 | 4043–4046 | Every write, login/logout, sensitive read recorded | src/middleware/audit.middleware.ts:88–151; src/modules/audit/audit.constants.ts (resolveRoute) + audit.registry.ts; ~40 self-auditing services | tests/audit/middleware.test.ts:22–145; per-feature registry tests | step 23 (row exists only) | — | TRACED per route, **but fail-open** — `if (!plan) return next()` (audit.middleware.ts:97); no exhaustive route-vs-registry guard (gap G1) |
| §17-R2 | 4047 | Before/after diff of changed fields | audit.service.ts (diff) | middleware.test.ts:45 | — | — | TRACED |
| §17-R3 | 4048, 4066 | Immutable — no update/delete | migration 20260921150000_audit_logs:43–49 (trigger) | tests/audit/immutability.test.ts:18–23 | — | — | TRACED |
| §17-R4 | 4049 | Non-blocking, queued | src/modules/audit/audit.queue.ts:15–37; audit.service.ts:135–146 | middleware.test.ts:45 | — | incident-response.md:72 (Redis down — no mention of audit) | TRACED, durability gap (G6) |
| §17-R5 | 4067 | Archival after 2 years (future) | — | — | — | — | NOT IMPLEMENTED (declared future) |
| §17-R6 | 4068 | Only Admin and Owner view audit logs | config/permissions.ts:116 (default grants) — `audit_logs` not in OWNER_ONLY_RESOURCES | tests/audit/endpoints.test.ts:105 | step 23 | — | IMPLEMENTED-DIFFERENTLY (any custom role may be granted `audit_logs:read`) |
| §17-R7 | 4069 | IP and user agent (IP from the trusted proxy) | audit.middleware.ts:144–145; src/shared/request-meta.ts | middleware.test.ts:22; tests/security/client-ip.test.ts | — | — | TRACED |
| §17-R8 | 4070 | Password fields never in `changes` | audit.constants.ts EXCLUDED_FIELDS | middleware.test.ts:61–67 | — | — | TRACED |
| §17-R9 | 4071–4076 | Segment / campaign audit rules | segment / campaign services | tests/segmentation/audit-registry.test.ts | — | — | TRACED |
| §17-R10 | 4077–4082 | Import audit (counts only); bootstrap / password change entries | patient-import.service.ts; auth | tests/patient-imports/*; tests/cli/bootstrap.test.ts | — | — | TRACED |
| §17-R11 | 4083–4090 | `impersonator_id`; support sessions record every request incl. reads | audit.middleware.ts:91–96,135–136 | tests/audit/impersonator.test.ts; tests/support-sessions/full.test.ts:136 | support-session.spec.ts:11 | support.md:62 | TRACED |
| §17-R12 | 4091–4099 | Operational logs separate from audit | src/shared/log/* | tests/architecture/logging.test.ts | — | logging.md | TRACED |
| §17-R13 | 4050–4054 | Exactly one entry per no-charge event | invoice.service.ts | tests/billing/no-charge.test.ts | — | — | TRACED |
| §17-R14 | 4043 (+§8 R14) | Appointment status changes made by a visit (start, complete, reopen) recorded on the appointment | appointment.service.ts:803–821 — `afterEncounterTransition` with a description is called only by cancel (encounter.service.ts:401); start (l.237), complete (l.376), reopen (l.419) write the appointment unaudited | none | — | — | NOT IMPLEMENTED (gap G2) |

### Status counts (254 requirement rows, counted from the tables above)

| Status | Count |
|---|---|
| TRACED | 236 (3 of them carry a sub-gap: §9-R7 appointment side effect → G2, §17-R1 fail-open → G1, §17-R4 durability → G6; §13-R15 notes a historically failing case; §7-R22 TTLs themselves untested, invalidation tested) |
| IMPLEMENTED-DIFFERENTLY | 8 (§2-R2, §3-R10, §5-R12, §7-R21, §8-R30, §8-R31, §12-R2, §17-R6) |
| NOT IMPLEMENTED | 5 (§2-R1 Swagger, §6-R3 multi-branch access (declared future), §9-R22 conditional encounter writes, §17-R5 archival (declared future), §17-R14 appointment audit on visit-driven moves) |
| NOT VERIFIABLE | 3 (§3-R8 restore drill, §3-R11 performance budgets, §10-R14 voice dictation) |
| CODE-ONLY | 2 (§6-R30 token lifetimes, §8-R32 Today/slots cache TTL; "by absence" properties such as no pre-signed file links are noted inline) |

Rows per section: §1 1, §2 3, §3 16, §5 13, §6 30, §7 22, §8 32, §9 22, §10 18, §11 10, §12 27, §13 16, §14 11, §15 9,
§16 10, §17 14. "TRACED" means a test asserting the rule exists in the repository; no test was run in this audit.

---

## 3. Gaps (critical rules)

| # | Severity | Kind | Finding | Evidence | Why it matters |
|---|---|---|---|---|---|
| G1 | **P2** | Audit completeness can regress silently | The audit middleware records only routes that resolve to a registry entry; anything else passes unrecorded (`if (!plan) return next();`). Paths deeper than `/api/v1/<route>/<uuid>/<sub>` or with a non-uuid segment (`/users/me/...`, `/perio-exams/:id/teeth/:n`) never resolve and rely on each service remembering to call `auditService.record`. There is an exhaustive **auth** route matrix (`tests/architecture/auth-matrix.test.ts`) but no equivalent that enumerates every write route and asserts "audited by middleware, self-audited or explicitly unaudited". | src/middleware/audit.middleware.ts:89,97; src/modules/audit/audit.constants.ts (`RESOURCE_PATH` regex, `resolveRoute`); self-audit examples perio.service.ts:484–497, user.service.ts:452–465 | Spec §17 / constitution VII require *every* write audited; the next new route (Codex lanes) can ship unaudited with a green gate. |
| G2 | **P2** | IMPLEMENTED-DIFFERENTLY + unaudited | Reopening a completed visit moves its **Completed appointment back to In-progress** (`ENCOUNTER_SOURCES.in_progress = ['checked_in','completed']`), contradicting §8 "Completed — terminal" (l.1498) and §21 *Appointment cycle* #2 (l.4643 "Appointment stays Completed"); a later cancel then sends it to Checked-in. The appointment moves on start/complete/reopen are not written to the audit log as appointment entries (only the cancel path is). The §21 #2 test fakes the state with a direct DB update instead of reopening. | src/modules/appointment/appointment.service.ts:793–821; src/modules/encounter/encounter.service.ts:237,376,413–423; tests/cycle/state-machine-021.test.ts:67–76; tests/encounters/workflow.test.ts:116–133 (no appointment assertion) | Completed counts in reports/dashboard change retroactively; billing and check-in logic may see a "completed" visit reappear; the trail of the appointment row is incomplete. |
| G3 | **P2** | Spec gap / payment-gate bypass | No date rule on check-in: any Scheduled/Confirmed appointment of **another day** can be checked in, and the payment-first gate deliberately returns "not due" for non-today appointments, so the patient goes straight to Checked-in (and a doctor can open a visit). The ticket number is taken from that other day's sequence. The spec's v1.5 note cites check-in "date rules" that §8 never defines. The E2E journey itself books tomorrow and checks in today. | src/modules/invoice/invoice.service.ts:485–486 (`if (isoDate(apt.date) !== day) return false`); appointment.service.ts:680–713; tests/billing/checkin-payment.test.ts:89–93; e2e/critical-path.spec.ts:120–172; spec l.1472–1474 | Circumvents §8 rule 22 (consultation collected before the waiting room); visits dated today linked to future appointments; ticket numbers consumed for a future day. |
| G4 | **P2** | IMPLEMENTED-DIFFERENTLY | `POST /appointments/:id/start` ("Start encounter", l.1700) only sets the appointment `in_progress`; it never creates an encounter. Any Appointments Update holder (the receptionist) gets *Start* then *Complete* in the appointment dialog, producing a **Completed appointment with no visit and no invoice**; `Visits to invoice` lists encounters only, so it is never flagged. | src/modules/appointment/appointment.controller.ts:90–91; client/src/components/appointments/AppointmentDialog.tsx:229–240; spec §8 rule 16 l.1543 ("An In-progress appointment without an encounter stays completable") | Revenue/visit leakage path and misleading completion statistics; clinical documentation bypass. |
| G5 | **P2** | NOT IMPLEMENTED (concurrency) | Encounter lifecycle writes are unconditional (`prisma.encounter.update({ where: { id } })`) after a status read: concurrent *Complete* + *Cancel*, or a notes save racing *Complete*, both pass `assertTransition`/`assertEditable`. Completion, the appointment move and `last_visit_date` are three separate writes (not one transaction). AGENTS.md §5 requires conditional writes (`updateMany({ where: { id, status } })` → 409). No race test exists for encounters (appointments have tests/appointments/transition-race.test.ts). | src/modules/encounter/encounter.repository.ts:111–115,158–159,166–167; encounter.service.ts:297–320,365–423 | Clinical record integrity: a cancelled visit can end up completed (billing draft created) or edited after completion. |
| G6 | P2 | Audit durability | Audit entries are written after the response by a BullMQ worker (3 attempts, failed jobs then dropped beyond the last 100); if Redis refuses the enqueue the service writes directly, and if that also fails the entry is only logged ("Audit entry lost"). The data change has already committed. | src/modules/audit/audit.queue.ts:18–19; audit.service.ts:135–146 | §17 promises a complete trail; during a Redis + DB blip writes succeed without audit. Incident runbook (incident-response.md:72–87) does not mention re-checking audit gaps. |
| G7 | P3 | Concurrency | The booking lock is per **provider-day**; room capacity is checked inside that lock only, so two different providers booking the same room at the same time can both pass the capacity check. | src/modules/appointment/appointment.repository.ts:113–122; appointment.service.ts:210–214 | Over-booked rooms (§5 rule 7). |
| G8 | P3 | IMPLEMENTED-DIFFERENTLY | `mfa_required_for_all` ("changed by an Owner only", §5 rule 15) and `audit_logs:read` ("Only Admin and Owner", §17 rule 3) are ordinary grants (`organization:write`, `audit_logs:read`) that a custom role can receive; they are not in `OWNER_ONLY_RESOURCES`. | src/modules/organization/organization.constants.ts:17; src/config/permissions.ts:116,204–206 | Turning org-wide 2FA off / reading the whole audit trail can be delegated beyond the spec's rule. |
| G9 | P1 (process) | IMPLEMENTED-DIFFERENTLY | §3 O10 says `master` receives only commits whose CI checks passed; AGENTS.md §3 and constitution 1.4.2 say CI is switched off and a local gate is the only gate (CI workflow still present). | .github/workflows/ci.yml:3–9; AGENTS.md:114; constitution.md:231,289–290 | No enforced pre-merge gate for production releases; the §22 E2E journey is not run automatically. |
| G10 | P1 (go-live) | NOT VERIFIABLE | O8 restore drill "before go-live and every quarter" — the go-live checklist box C3 is unticked; no drill record in the repo. | docs/operations/go-live-checklist.md:30–36; docs/status-report.md:365–371 | Backups that were never restored are not a recovery plan. |
| G11 | P2 | NOT VERIFIABLE | O11 performance budgets were measured once (026, 2026-10-11) — before RLS (028), identities (035), check-in payment (039) and the waiting room (041) added per-query work. | docs/status-report.md:322–324; scripts/perf-timing.ts | Budgets may no longer hold. |
| G12 | P3 | Data correctness | `last_visit_date` is overwritten with the completed encounter's date even when it is older (reopen + re-complete), and waitlist expiry / branch "upcoming appointments" use the UTC day. | encounter.repository.ts:166–167; waitlist.service.ts:31; branch.repository.ts:33–34 | Wrong "last visit" in search/segments (`last_visit_date` filters, §14); off-by-one around midnight. |
| G13 | P3 | NOT IMPLEMENTED | Swagger / OpenAPI 3.0 (§2; constitution tech table "introduced by the first feature that adds a new public module" — `/api/public` exists since 031). | no swagger/openapi in server/src or server/package.json | Integrators and auditors have no machine-readable contract. |
| G14 | P2 | E2E coverage | E2E covers only the happy path: no browser test for payment-before-waiting-room (fee is 0 in the journey), refunds/credit notes, private documents, marketing consent/campaigns, patient import, MFA sign-in for the Owner, or the waiting-room table/call flow. Step 22 and 23 only assert that the dashboard/audit page renders a row. | e2e/critical-path.spec.ts:274–320; arabic.spec.ts; entitlements.spec.ts; support-session.spec.ts; console.spec.ts | Regressions in money/consent flows are caught only by API tests. |

---

## 4. Behaviour in code that §1–§17 do not describe

1. **Encounter reopen re-opens a Completed appointment** (Completed → In-progress) — appointment.service.ts:793–797, encounter.service.ts:419 (G2).
2. **`POST /encounters/:id/cancel` (reason required) and `POST /encounters/:id/reopen` (full scope only)** are not in §9's endpoint list (encounter.routes.ts:41–42); §9 rule 9 only says "unless by an Admin".
3. **Treatment plan Accepted → Completed in one step** when every non-cancelled item is already completed (tests/treatment-plans/state-machine.test.ts:81) — not in the §11 diagram.
4. **Check-in of appointments dated another day** is allowed and skips the payment gate (G3).
5. **`PUT /appointments/:id` may set only `confirmed` / `scheduled`**; any other status → 400 `errors.use_action_endpoint` (appointment.constants.ts:30; appointment.service.ts:601) and terminal appointments are read-only (409 `appointment_locked`, l.603–606).
6. **Optimistic locking field**: clients send `updated_at`; 409 `errors.stale_update` (appointment.service.ts:583–588) — only in §21 #8, not §8.
7. **`override_conflicts: true`** request flag for the Owner/Admin double-booking override (appointment.service.ts:271–272) — field name undocumented.
8. **Waitlist status machine** `waiting ↔ contacted → booked/expired`, `expired → waiting` (waitlist.constants.ts:9–12) — §8 lists statuses only.
9. **`Organization.patient_number_prefix`** (schema.prisma:495, updatable via PUT /organizations — organization.constants.ts:14) — §7 rule 1 says "configurable prefix" but no field is specified anywhere in §5.
10. **Patient search is branch-scoped** (`branchInScope`, patient.service.ts:215–268) while duplicate detection is organisation-wide.
11. **Patient soft delete turns a `deceased` patient into `inactive`** (patient.repository.ts:28).
12. **Audit fallback**: a direct DB write when the queue is unavailable, else a logged "Audit entry lost" (audit.service.ts:135–146).
13. **`unaudited: ['walk-in']`** on the appointments audit entry with service-side records (`appointment.walk_in_checkin:<n>`, appointment.service.ts:953) — the walk-in check-in is self-audited, not middleware-audited.
14. **Production env checks are skipped for `APP_ENV=staging`** (env.ts:363–367).
15. **Env tunables not in the spec**: `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `PASSWORD_RESET_TTL_MINUTES`, `RATE_LIMIT_SIGNIN|FORGOT|RESET|REFRESH|API|WEBHOOK|WEBHOOK_REFUSED` (env.ts:120–122,189–197); the first two are not in `server/.env.example` either.
16. **Encounter `ENCOUNTER_TRANSITIONS`** (encounter.constants.ts:18) — §9 lists the status enum but no transition table (only §18, outside this part).

---

## 5. Contradictions with CLAUDE.md, AGENTS.md, docs/rules.md and the constitution

| # | Spec statement | Conflicting document | Detail |
|---|---|---|---|
| C1 | §3 O10 (l.369–373): CI on every push and pull request; `master` only receives green commits | AGENTS.md:114 ("CI is switched off — this is the only gate"); constitution.md:231, 289–290 (1.4.2 local checks); CLAUDE.md, docs/rules.md:212 ("No pull requests") | Spec describes an enforced CI gate and pull requests; project practice is direct `--no-ff` merges after a local gate. |
| C2 | §2 (l.181–186): "Prisma or Knex", "Joi or Zod", "Bull", "Swagger / OpenAPI 3.0" | constitution.md:219 ("Bull for background jobs"), 220 (express-validator), 225 (Swagger "introduced by the first feature that adds a new public module") | Code: Prisma, express-validator, **BullMQ**, no Swagger — both the spec and the constitution's tech table are stale on Bull and Swagger. |
| C3 | §6 endpoints l.1080 `POST /auth/choose` "public, rate-limited, same-site"; §6 rule 27 `POST /auth/handoff/redeem` | constitution.md:109–115, 143–148 (exhaustive list of JWT-less clinic routes: login, refresh, logout, forgot, reset, health, webhooks, factor routes, support-session, `/api/public/*`) | `/auth/choose` and `/auth/handoff/redeem` are public by spec but absent from the constitution's exception list; docs/rules.md:159 is stricter still ("All endpoints (except login/register) MUST be protected by JWT"). |
| C4 | §5 Branch `code` "Unique per org" (l.627) — enforced in the DB | CLAUDE.md *Known drift* and constitution.md:270 ("`Branch.code` uniqueness … enforced in the service, not by a DB constraint → 006") | The DB constraint exists: schema.prisma:662 `@@unique([organization_id, code])`, migration 20260922090000_branch_settings:36; the constitution itself says 006 retired it (l.260–261). The drift entry is stale in both CLAUDE.md and the constitution. |
| C5 | Spec version 1.40 (features 039–041, l.3–37) | CLAUDE.md intro ("Features 001–038 are built and merged (MVP v1.34)"), CLAUDE.md schema note "105 models + 142 enums as of 038" | Repository has 106 models / 146 enums and 041 merged (git log 5f46c5b). CLAUDE.md is two minor versions behind. |
| C6 | §17 rule 3 "Only Admin and Owner roles can view audit logs"; §5 rule 15 "mfa_required_for_all … by an Owner only" | AGENTS.md:179–181 / permissions.ts:204–206 (`OWNER_ONLY_RESOURCES` = subscription, support_access, tenant_data) | The owner-only list does not include `audit_logs` or `organization`, so the spec's role-bound wording is not enforced by construction (G8). |
| C7 | §8 transition table "Completed — (terminal state)" (l.1498); §21 Cycle #2 | code (appointment.service.ts:793–797) | See G2 — spec and code disagree; AGENTS.md §1 says "The spec decides behaviour", so this is a defect by the project's own rule. |
| C8 | §8 v1.5 note (l.1472) cites check-in "date rules" | AGENTS.md §5 *Time* ("the clinic's local day") / waitlist.service.ts:31 uses UTC | Spec references a rule that does not exist; code uses UTC in a few date decisions contrary to AGENTS.md. |
| C9 | §17 Implementation (l.4043–4049): audit "implemented as Express middleware … queued via Redis/Bull" | AGENTS.md:183–185 ("a change made outside a request … records its own entry with `auditService.record`") | Practice is middleware + self-audited services; the spec under-describes the design (and G1's fail-open). |
| C10 | constitution.md:140 "Feature 030 (1.4.2: was numbered 029) adds public routes under `/api/public/*`"; constitution.md:271–272 "to be reviewed with identity memberships (032)" | CLAUDE.md (030 = dark mode, 031 = public site, 032 = subscription billing, 035 = identity) | Outdated feature numbers in the constitution (not in spec §1–§17). |

---

## 6. Outdated feature numbers and environment variable names in §1–§17

- **Feature numbers**: all references inside §1–§17 match CLAUDE.md's numbering (010, 013, 020, 022–026, 029 observability, 030 dark mode, 035, 037, 039, 040, 041). No outdated feature number found in the spec part; the outdated ones are in the constitution (C10).
- **Environment variables named in §1–§17** — all exist in `server/src/config/env.ts` and `server/.env.example`: `CORS_ORIGINS`, `CLIENT_URL`, `MAX_JSON_BODY`, `TRUST_PROXY`, `ERROR_TRACKING_DSN`, `APP_ENV`, `SUPPORT_PHONE|WHATSAPP|EMAIL`, `STORAGE_DRIVER`, `SMS_API_URL|KEY`, `SMS_SENDER`, `SMS_MARKETING_SENDER`, `CAMPAIGN_RATE_PER_MINUTE`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`. `BACKUP_HEARTBEAT_URL` is not in env.ts by design — it is read by deploy/backup/backup.sh and documented in deploy/env.production.example.
- **Undocumented** (in code, not in §1–§17 and not in .env.example): `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES` (env.ts:120–121); the `RATE_LIMIT_*` family (env.ts:189–197) behind §6 rule 17's "all configurable".
- **Stale names in §1–§17**: "Bull" (§2 l.186, §13 l.3336, §17 l.4049) → BullMQ; `subscription_plan` (§5 rule 11 l.699) → `plan_id`; file names `.js` / `.jsx` (§3).
