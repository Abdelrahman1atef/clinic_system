# C1 — PostgreSQL tenant isolation and the data layer

Audit-only, static review at git HEAD `75bdd10` (branch `042-production-readiness-audit`, 2026-10-25). Nothing was run:
no npm/jest/prisma/psql/docker. Every "PASS" below is **static** (code and test read, test not executed). No `.env*`
file was opened. One secret-like value was seen in a tracked file: `.github/workflows/ci.yml:306-308` holds CI-only
drill database passwords for `clinic_app` / `clinic_bypass` / `clinic` (values masked here; CI throwaway, not production).

Requirement anchors: spec `docs/mvp-specification-v1.md` §25 **P57–P60** (lines 5560–5577), §19 row-level rules
(line 4322), §6 rule 4 (line 873), §8 rule 26 (lines 1648–1657); constitution 1.4.0 (`.specify/memory/constitution.md:184-188`).

---

## (a) Table-by-table RLS inventory

Legend
- **std policy** = `CREATE POLICY "tenant_isolation" … FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (same)`.
  Unset GUC → `current_setting(…, true)` returns NULL (never defined in the session) or `''` (defined earlier in the
  session by a now-ended `set_config(…, true)`); `NULLIF(…,'')` maps both to NULL; `organization_id = NULL` is NULL →
  **no row visible, every INSERT/UPDATE fails WITH CHECK → fail closed**. A non-UUID value raises a cast error (also closed).
- **fill** = `BEFORE INSERT … fill_organization_id(<parent>, <fk>)` (028 migration lines 9-21, 174-203): fills
  `organization_id` from the parent **only when NULL**; it is a plain (invoker) function, so the parent look-up runs under
  RLS. Under `clinic_app` the column DEFAULT (`NULLIF(current_setting(...))::uuid`, lines 84-113) already filled it, so the
  trigger never overrides it.
- **from-branch** = `set_organization_from_branch()` BEFORE INSERT OR UPDATE OF branch_id, organization_id
  (`20261008120000_tenant_numbering/migration.sql:29-47`) — **always overwrites** from the branch (invoker; a foreign
  branch is invisible under RLS → NULL → NOT NULL fails). Proven by `tests/tenancy/numbering.test.ts:94-110`.
- **dflt** = column default from the GUC. Tables without dflt require the writer to send `organization_id` (WITH CHECK enforces it equals the context).
- Class = `server/src/shared/tenant-tables.ts` (KEEP / DELETE ; EXP = exported, NX = NOT_EXPORTED).
- Migration: 028 = `20261014100200_row_level_security`; 032 = `20261020100000_subscription_billing` (lines 375-398);
  034 = `20261021100000_tenant_lifecycle` (232-249); 038 = `20261023120000_dermatology_module` (290-324);
  040 = `20261023140000_text_suggestions` (47-51).

| table | org column | RLS enabled / forced | policy | WITH CHECK | trigger / default | tenant-tables class | policy migration |
|---|---|---|---|---|---|---|---|
| organizations | `id` | yes / yes | `id = GUC` | yes | — | KEEP, EXP (tombstone) | 028:398-400 |
| announcement_dismissals | yes | yes / yes | std | yes | — | DELETE, NX | 028 |
| appointments | yes | yes / yes | std | yes | from-branch, dflt; 041 `appointments_ticket_fill` (invoker, inserts `sequence_counters` with NEW.organization_id under RLS) | DELETE, EXP | 028 |
| audit_logs | yes | yes / yes | std | yes | `audit_logs_immutable` (no UPDATE/DELETE) | KEEP, EXP | 028 |
| branches | yes | yes / yes | std | yes | — | KEEP, EXP | 028 |
| campaign_recipients | yes | yes / yes | std | yes | fill(campaigns), dflt | DELETE, EXP | 028 |
| campaigns | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| clinical_catalog_items | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| clinical_imports | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| credit_notes | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| dental_charts | yes | yes / yes | std | yes | fill(patients), dflt | DELETE, EXP | 028 |
| diagnoses | yes | yes / yes | std | yes | fill(encounters), dflt | DELETE, EXP | 028 |
| documents | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| encounters | yes | yes / yes | std | yes | from-branch, dflt | DELETE, EXP | 028 |
| finding_suggestion_dismissals | yes | yes / yes | std | yes | fill(encounters), dflt | DELETE, EXP | 028 |
| holidays | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| insurance_companies | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| insurer_payment_allocations | yes | yes / yes | std | yes | fill(insurer_payments), dflt | DELETE, EXP | 028 |
| insurer_payments | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| invoice_items | yes | yes / yes | std | yes | fill(invoices), dflt | DELETE, EXP | 028 |
| invoices | yes | yes / yes | std | yes | — (037 adds `appointment_id` FK) | DELETE, EXP | 028 |
| marketing_consents | yes | yes / yes | std | yes | fill(patients), dflt | DELETE, EXP | 028 |
| message_automations | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| message_templates | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| messages | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| microbiology_samples | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| notifications | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| organization_plan_changes | yes | yes / yes | std | yes | — | KEEP, EXP | 028 |
| organization_specialties | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| organization_status_changes | yes | yes / yes | std | yes | — | KEEP, EXP | 028 |
| patient_coverages | yes | yes / yes | std | yes | fill(patients), dflt | DELETE, EXP | 028 |
| patient_imports | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| patients | yes | yes / yes | std | yes | from-branch, dflt | DELETE, EXP | 028 |
| payments | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| perio_assessments | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| perio_exams | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| perio_sites | yes | yes / yes | std | yes | fill(perio_tooth_readings), dflt | DELETE, EXP | 028 |
| perio_tooth_readings | yes | yes / yes | std | yes | fill(perio_exams), dflt | DELETE, EXP | 028 |
| planned_procedures | yes | yes / yes | std | yes | fill(treatment_phases), dflt | DELETE, EXP | 028 |
| procedures | yes | yes / yes | std | yes | fill(encounters), dflt | DELETE, EXP | 028 |
| provider_schedules | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| role_permissions | yes | yes / yes | std | yes | fill(roles), dflt | DELETE, EXP | 028 |
| roles | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| rooms | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| saved_segments | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| sequence_counters | yes | yes / yes | std | yes | — (041 ticket counters `ticket:<branch>:<day>`) | DELETE, EXP | 028 |
| service_categories | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| services | yes | yes / yes | std | yes | — | DELETE, EXP | 028 |
| support_sessions | yes | yes / yes | std | yes | — | KEEP, EXP | 028 |
| tenant_channel_settings | yes | yes / yes | std | yes | — | DELETE, NX | 028 |
| tenant_feature_overrides | yes | yes / yes | std | yes | — | DELETE, NX | 028 |
| tenant_limit_overrides | yes | yes / yes | std | yes | — | DELETE, NX | 028 |
| tenant_usage_daily | yes | yes / yes | std | yes | — | KEEP, EXP | 028 |
| tooth_conditions | yes | yes / yes | std | yes | fill(tooth_records), dflt | DELETE, EXP | 028 |
| tooth_procedures | yes | yes / yes | std | yes | fill(tooth_records), dflt | DELETE, EXP | 028 |
| tooth_records | yes | yes / yes | std | yes | fill(dental_charts), dflt | DELETE, EXP | 028 |
| treatment_phases | yes | yes / yes | std | yes | fill(treatment_plans), dflt | DELETE, EXP | 028 |
| treatment_plans | yes | yes / yes | std | yes | from-branch, dflt | DELETE, EXP | 028 |
| user_roles | yes | yes / yes | std | yes | fill(roles), dflt | DELETE, EXP | 028 |
| users | yes | yes / yes | std | yes | 035 `users_identity_fill` **SECURITY DEFINER** (creates/links `identities`) | KEEP, EXP (secrets excluded) | 028 |
| visit_intakes | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| waitlist_entries | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| working_hours | yes | yes / yes | std | yes | fill(branches), dflt | DELETE, EXP | 028 |
| subscriptions | yes | yes / yes | std | yes | — | KEEP, EXP | 032 |
| subscription_events | yes | yes / yes | std | yes | — | KEEP, NX | 032 |
| saved_payment_methods | yes | yes / yes | std | yes | — | DELETE, NX | 032 |
| platform_invoices | yes | yes / yes | std | yes | — | KEEP, EXP | 032 |
| platform_invoice_lines | yes | yes / yes | std | yes | — | KEEP, EXP | 032 |
| platform_credit_notes | yes | yes / yes | std | yes | — | KEEP, EXP | 032 |
| platform_payments | yes | yes / yes | std | yes | — | KEEP, EXP | 032 |
| revenue_movements | yes | yes / yes | std | yes | — | KEEP, NX | 032 |
| organization_slug_history | yes | yes / yes | std | yes | — | KEEP, EXP | 034 |
| tenant_exports | yes | yes / yes | std | yes | — | DELETE, NX | 034 |
| tenant_deletions | yes | yes / yes | std | yes | — | KEEP, NX | 034 |
| data_subject_requests | yes | yes / yes | std | yes | — | DELETE, EXP | 034 |
| data_subject_request_events | yes | yes / yes | std | yes | — | DELETE, EXP | 034 |
| tenant_domains | yes | yes / yes | std | yes | — | DELETE, EXP (`verification_token` excluded) | 034 |
| derm_lesions | yes | yes / yes | std | yes | dflt (no fill trigger) | DELETE, EXP | 038 |
| derm_lesion_observations | yes | yes / yes | std | yes | dflt | DELETE, EXP | 038 |
| derm_lesion_photos | yes | yes / yes | std | yes | dflt | DELETE, EXP | 038 |
| derm_biopsies | yes | yes / yes | std | yes | dflt | DELETE, EXP | 038 |
| derm_procedure_settings | yes | yes / yes | std | yes | dflt | DELETE, EXP | 038 |
| derm_photo_consents | yes | yes / yes | std | yes | dflt | DELETE, EXP | 038 |
| text_suggestions | yes | yes / yes | std | yes | dflt | DELETE, EXP | 040 |
| **leads** | yes | **no** (exempt) | — | — | — | KEEP, NX | exempt list `tests/architecture/rls.test.ts:10-26` |
| **platform_audit_logs** | yes (nullable) | **no** (exempt) | — | — | immutable trigger | KEEP, NX | exempt |
| identities | no (platform person) | no; **REVOKE ALL FROM clinic_app** (`20261022100000_identity_memberships/migration.sql:86-93`, `prisma/roles.sql:41`, `cli/db-roles.ts:41`) | — | — | — | n/a | exempt |
| permissions, plans, feature_flags, platform_settings, body_regions, specialties, specialty_status_changes, lead_events, specialty_requests, demo_requests, platform_admins, platform_passkeys, announcements, pending_signups, site_events, gateway_events, platform_counters, einvoice_chains, restore_drills, _prisma_migrations | no | no (exempt) | — | — | — | n/a | exempt |

Totals: 106 Prisma models (`grep -c "^model "`); 84 tables carry `organization_id`; 82 of them + `organizations` are
forced-RLS; `leads` and `platform_audit_logs` are the two reviewed exceptions. No `DISABLE ROW LEVEL SECURITY`,
`NO FORCE`, `DROP POLICY` or `ALTER POLICY` exists in any migration (only `deploy/scripts/rls-off.sql`, an operator
switch). **Every table added by 034–041 is forced-RLS and classified** (037/039/041 added no table; 041 added columns
`branches.call_mode`, `appointments.ticket_number/checked_in_by/called_at/called_by/call_count` and the ticket trigger).

Note: `tenant-tables.ts` classifies by the Prisma field `organization_id`; `rls.test.ts` reads the live catalogue — the
two together close "a new table is forgotten". Neither verifies that a **child row's parent belongs to the same
organisation** (finding C1-08).

## (b) Roles and grants

- `clinic_app`: `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` (`prisma/roles.sql:10-14`, `cli/db-roles.ts:20`).
- `clinic_bypass`: `LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE` (`roles.sql:15-19`, `db-roles.ts:21`). No TRUNCATE, no DDL.
- Both: `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES` + `USAGE, SELECT ON ALL SEQUENCES` + matching
  `ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER` (`roles.sql:31-38`, `db-roles.ts:33-38`). **This includes every exempt
  platform table** (platform_admins, platform_passkeys, platform_settings, platform_audit_logs, leads, gateway_events,
  permissions, _prisma_migrations, …) — only `identities` is revoked (`roles.sql:41`). → C1-02.
- Migration owner: `DATABASE_MIGRATION_URL` (schema `directUrl`, `prisma/schema.prisma:5-10`). The deploy `migrate` job runs
  `db-roles → prisma migrate deploy → db-roles` (`deploy/compose.yaml:85`), so the REVOKE and grants are re-applied after
  any migration.
- Start-up guard: `assertApplicationRoleIsSafe` refuses (production) a superuser/BYPASSRLS application role
  (`config/db.ts:156-166`); it does **not** check table ownership (P58 "owns no table") — `rls/contract.test.ts:132` only
  proves `clinic_app` does not own `patients`.
- The API, migrate **and backup** containers share one `.env` (`deploy/compose.yaml:86, 99, 130`) holding
  `DATABASE_URL`, `DATABASE_BYPASS_URL`, **`DATABASE_MIGRATION_URL`**, `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD`
  (`deploy/env.production.example:22-30`). → C1-03.
- App-client needs on exempt tables (so a narrowed grant must keep them): `permissions` (SELECT + boot upsert,
  `modules/permission/permission.repository.ts:13-22,84,106`; `role.repository.ts:52`), `pending_signups`
  (`signup.repository.ts`), `site_events` (`site-event.repository.ts`), `plans` (SELECT, `subscription.repository.ts`),
  `platform_counters` + `einvoice_chains` (`subscription.repository.ts:188-198`).

## (c) Context-setting mechanics

- Request: `requestContext` opens an ALS store per request (`middleware/request-context.middleware.ts:17-23`);
  `authenticate` verifies the HS256 JWT (`auth.middleware.ts:54`), refuses platform-audience tokens (:59), then
  `setContextActor(user.organization_id, user.id)` (:72). The organisation therefore comes **only from a signed token**
  (support tokens additionally re-checked against their session row, `support-session.service.ts:249-271`).
- Application client (`config/db.ts`): a `$allOperations` query extension wraps **every model and raw operation** in
  `basePrisma.$transaction([SELECT set_config('app.organization_id', $org, true), query])` (:18-19, :42-48). With no
  organisation in context the query runs bare (:45) → RLS returns nothing (fail closed).
  `prisma.$transaction(fn)` is proxied: it sets the GUC once, transaction-local, then hands the callback a **base**
  transaction client (:60-78); the array form throws (:65-67) and is banned in `src/` by
  `tests/architecture/bypass-usage.test.ts:56-63`.
- Pool leakage: `set_config(..., true)` is transaction-local (equivalent to `SET LOCAL`), so after COMMIT/ROLLBACK the
  connection reverts. Tested: `tests/rls/contract.test.ts:98-112` (connection_limit=1, A → none → B),
  `tests/config/db-rls.test.ts:42-45`, `tests/tenancy/tenant-tx.test.ts:22-55`.
- `runAsOrganization(org, fn)` (`shared/request-context.ts:60-68`) runs `fn` in a copied store with that org; the comment
  (:62-63) records the lazy-thenable hazard (a Prisma query built inside but awaited outside the scope runs without it —
  fail closed). Callers feeding it request input: none found (grep for `req.|body|params|query.` near
  `runAsOrganization(` → only `message.service.ts:894,898`, whose `input` is server-built automation input).
- Platform console: `scopeToTenant` puts `/tenants/:id` into the context (`middleware/platform-tenant-scope.middleware.ts:12-16`,
  mounted `platform.router.ts:33`) **before** the per-route platform authentication; harmless because every route then
  authenticates, but it means any operator role reaching a `/tenants/:id/*` route runs clinic services as that clinic.
- Audit snapshot before `authenticate`: `organizationOfToken` verifies the JWT (`audit.middleware.ts:17-25`) and the
  snapshot is only written after a 2xx (`:100-104`) — no leak.
- Raw SQL: `$queryRawUnsafe/$executeRawUnsafe` in `src/` = **one** use, `cli/db-roles.ts:54` (fixed DDL strings; passwords
  quoted by `literal()` :17). `scripts/clear-patient-records.ts:63` (constant table list, TRUNCATE). No `Prisma.raw(` in
  `src/` or `scripts/`. All other raw queries are tagged templates (bound); report/segment compilers state the rule
  (`report.repository.ts:8`, `patient-import.repository.ts:7`) and `tests/architecture/security.test.ts` rule 4 guards it.
- Unused but exported footguns: `shared/tenant-tx.ts:10 withOrganization(orgId, fn)` (sets **any** org; used only by tests)
  and `basePrisma` (`config/db.ts:16`) — no architecture rule stops a module importing them. → C1-09.

## (d) Bypass usage

Direct importers of `config/db-bypass` / `shared/bypass` (36 files): `cli/{billing-tick,bootstrap,demo-clinic,lifecycle-tick}`,
`config/db.ts` (row counts / storage keys for verify-restore), `server.ts`, `shared/{bypass,jobs}.ts`, repositories of
`announcement, auth, billing-webhook, channel, dev, entitlement, feature-flag, identity, lead (+demand), limit, plan,
platform-admin, platform-audit, platform-auth (passkey), platform-billing, platform-health, platform-lifecycle (+hosts),
platform-settings, platform-support, platform-tenant, specialty, support-session, trial, usage`, and the queues
`message.queue.ts`, `patient-import.queue.ts`. All match the allow-list in `tests/architecture/bypass-usage.test.ts:12-37`.

How each scopes / whether a caller can steer it:

| user | look-up key | caller-controllable? | scoping after the look-up |
|---|---|---|---|
| auth.repository (sign-in, refresh, revoke markers) | e-mail / user id / token hash | e-mail yes (sign-in) | then `runAsOrganization(user.organization_id)` (`auth.service.ts:137,208,423,…`) |
| identity.repository (035) | identity id / e-mail | e-mail at staff create | → 409 `identity_exists` reveals a platform-wide account (C1-10) |
| platform-lifecycle.hosts.repository | slug / former slug / host | **yes, unauthenticated** (`/api/public/tenant-host`, `/tenant-logo/:slug`) | returns public branding only (name, name_ar, has_logo, logo bytes) — C1-16 |
| platform-lifecycle.repository via data-request / tenant-deletion / tenant-export | none (job listings) / `exportId` from job data | no | per-row `runAsOrganization(row.organization_id)` (`tenant-export.service.ts:181-188`) |
| tenant-export `exportOwner(exportId)` | job payload id (server-minted) | no | `runAsOrganization(owner)` (`tenant-export.service.ts:101-105`) |
| tenant-domain `domainOwner(host)` / tenant-address `slugInUse` | host / slug | yes (Owner) | existence oracle only ("taken") |
| channel.repository | webhook endpoint token / org | token (signed webhook) | `runAsOrganization(organization_id)` (`channel.repository.ts:25-110`) |
| billing-webhook.repository | provider event id / payment | after HMAC signature | clinic work run as the payment's org |
| message.queue / patient-import.queue | message / import id (job data) | no | owner via bypass, then `runAsOrganization` (`message.queue.ts:150-153`, `patient-import.queue.ts:101,187,211`) |
| shared/jobs `organizationsForJob` | none | no | lists non-deleted orgs, then `asOrganization` per org (`jobs.ts:10-18`) |
| support-session.repository | `sid` from signed token | no | row must match token's user+org (`support-session.service.ts:270`) |
| platform-* repositories | operator-supplied ids | operator only (platform auth + permission per route) | cross-tenant by design, platform audit |
| dev.repository | e-mail | dev only (mounted only with DEV_QUICK_LOGIN and NODE_ENV=development, `app.ts:270-271`) | — |

Gaps: the allow-list test only matches **direct** `from '…config/db-bypass'` imports (`bypass-usage.test.ts:50`); clinic
modules call bypass-backed repositories transitively — `data-request.service.ts:9`, `tenant-deletion.service.ts:16`,
`tenant-export.service.ts:12`, `tenant-address.service.ts:7`, `tenant-domain.service.ts:13`, `tenant-host.service.ts:5`,
`shared/tenant-hosts.ts:3`, `user.repository.ts:5` and `mfa.repository.ts:5` (identity), `mfa.service.ts:10`
(auth.repository), `auth.middleware.ts:6`, `dev.service.ts:8`, `platform-auth.middleware.ts:7`. All reviewed above; none
steers a bypass query to another tenant's clinical data. Spec P58 (line 5566-5570) says the bypass role is used "only
through one helper" and "each use is recorded"; in code `withBypass` logs only when `job: true` (`shared/bypass.ts:16`),
`organizationsForJob` and the ~30 direct `bypassDb` users log nothing. → C1-09 (DOC MISMATCH).

## (e) Jobs, workers, CLIs

- All ten workers wrap processors in `withJobContext` (`shared/log/jobs.ts:26-38`), whose context takes
  `job.data.organization_id` when present. Job payloads are written only by server code into Redis (no client path).
- Fan-out pattern = `organizationsForJob` (bypass, non-deleted) → `asOrganization`/`runAsOrganization` per org:
  communication (`communication.triggers.ts:338,367,393`), campaign (`campaign.runner.ts:177`), billing overdue
  (`billing.service.ts:275`), message recovery (`message.queue.ts:211-218`), patient imports (`patient-import.queue.ts:187`).
- Single-entity jobs resolve the owner by id via bypass, then run as it: messages (`message.queue.ts:150-153`), patient
  import apply (`:101`), tenant export (`tenant-export.service.ts:101-130`), lifecycle steps per row
  (`tenant-export.service.ts:181-188`, `tenant-deletion.service.ts:75-173`), audit persistence
  (`audit.repository.ts:47-51` — WITH CHECK forces the row's org = context).
- Tenant deletion deletes through the **application role** inside `runAsOrganization`, so a wrong id cannot delete
  another clinic's rows (`tenant-deletion.repository.ts:7,59`; test `tenant-deletion/deletion.test.ts:23,58-61`).
- Subscription billing run (`platform-billing.run.ts:65-101`) passes `sub.organization_id` from the bypass listing into
  `subscriptionService.*` (assumed to `runAsOrganization` — NOT VERIFIED line by line).
- usage/trial/platform-billing queues run on the bypass client by design (allow-listed modules).
- CLIs: `bootstrap.ts:79,97`, `demo-clinic.ts:379,392,531` run as the org they create; `scripts/clear-patient-records.ts`
  truncates every tenant (C1-15).
- Not found: any job that trusts an organisation id from a client.

## (f) Caches, Redis, storage, exports, logs

- Cache keys: `cacheKey(org, …) = org:<org>:…` (`shared/cache.ts:60-61`); every `remember(` call site uses an org-first
  builder (patient profile/search, appointments today, slots, reports, notifications count, tenant status) or a
  platform/public key (`cache.ts:110-136`). Guarded by `tests/architecture/security.test.ts` rule 2 and proven by
  `tests/isolation/cache-tenancy.test.ts:54-119`. Within an org, the patient search key is per branch + query digest
  (`patient.service.ts:216-219, 262-268`), not per role (RBAC is not a tenancy issue).
- Redis tokens not org-prefixed but keyed by unguessable secrets/ids: export links `tenant-export:link:<sha256>`
  (`tenant-export.service.ts:132`), invites, refresh tokens, support-session cache.
- Storage keys: documents `<org>/<patient>/<year>/<doc><ext>` (`shared/storage.ts:42-51`), exports
  `exports/<org>/<id>.tar.gz` (:40), images `images/<org>/<kind>/<owner>-<uuid><ext>` (`shared/images.ts:28-29`). Keys are
  server-generated (logo free text refused, `organization.service.ts:26-28`; `file_path` never in a validator). Local
  driver blocks traversal (`storage.ts:58-60`). **No check that a key's org prefix equals the current organisation**
  on read (`images.ts:64-71`, document download `document.service.ts:216`) → C1-11.
- Tenant export: every exported model read under RLS for the org; files only of the clinic; proven
  `tenant-export/export.test.ts:100-125, 231-239`. Download is a 5-minute single-use bearer URL served **before
  authenticate** (`tenant-export.routes.ts:15`, `tenant-export.service.ts:147-161`) → C1-17.
- Logs: org/user/operator context on every line (029). Caddy strips only the query string (`deploy/Caddyfile:48`), so
  path tokens are logged → C1-12.

## (g) Branch scoping

- Model: `users.branch_id` = one primary branch; no user↔branch grant table; no `X-Branch-Id` header.
- Rule: `branchInScope(requested, actor)` returns the requested branch if it is **any branch of the caller's organisation**
  (`modules/branch/branch.service.ts:54-58`); `assertBranchField` the same for writes (:64-67). Cross-tenant branch ids
  → 404/400 (tested, `tests/tenancy/branch-scope.test.ts:73-77, 114-157`), but **same-organisation other branches are
  served to every user** — asserted as intended by `branch-scope.test.ts:79-83`.
- Spec §6 rule 4 (line 873): "A user belongs to one primary branch but can be granted access to other branches (future)",
  §23 "Multi-branch operations (data is already branch-scoped)" (line 4921). The code grants all branches implicitly →
  C1-04. Within a branch the `own` scope (doctor) narrows some reads (e.g. calls feed `appointment.calls.ts:26`).

## (h) Isolation-test inventory and gap list

What exists (read, not executed):

| test | layer | what it proves |
|---|---|---|
| `tests/rls/contract.test.ts` | DB, as `clinic_app` | role not super/bypass (:54-58); unfiltered reads see only own org incl. child tables (:60-74); cross-org INSERT and UPDATE of `organization_id` refused (:76-83); other org's rows invisible to UPDATE/DELETE (:85-91); no setting → 0 rows, no error (:93-96, reads only); pooled connection A→none→B (:98-112); default fills org (:114-117); bypass sees all (:119-122); `SET row_security=off` refused, `ALTER TABLE … DISABLE RLS` refused (:124-133) |
| `tests/architecture/rls.test.ts` | DB catalogue | every table exempt or ENABLE+FORCE+policy; every `organization_id` table covered; policies mention `app.organization_id` in USING and WITH CHECK (text match only) |
| `tests/architecture/tenant-tables.test.ts` | schema | every org model classified KEEP/DELETE and EXPORT/NOT_EXPORTED; no secret column exported; deletion order |
| `tests/architecture/bypass-usage.test.ts` | source | direct bypass imports only from allow-list; no array `$transaction` |
| `tests/architecture/tenant-scope.test.ts` | source (TS AST) | no repository function with optional/defaulted/nullable `organization_id` parameter (does not catch functions with no org parameter) |
| `tests/architecture/no-array-transaction.test.ts`, `security.test.ts` | source | array transactions; unsafe SQL; cache keys org-first |
| `tests/architecture/backup-role.test.ts` | text | backup uses `DATABASE_BYPASS_URL`; restore verifies target (AUD-07) |
| `tests/config/db-rls.test.ts` | app client | GUC set in context, absent outside, raw queries covered, no leak to next pooled query, callback tx carries org, array tx refused |
| `tests/config/nested-query.test.ts` | app client | AUD-14 detector warns once per call site |
| `tests/tenancy/tenant-tx.test.ts` | DB | `withOrganization` local, rolls back, two concurrent orgs apart |
| `tests/tenancy/numbering.test.ts` | API + DB | per-org numbering; from-branch trigger overrides a smuggled org |
| `tests/tenancy/branch-scope.test.ts` | API | 19 routes refuse a foreign branch id (query/body/path), serve own other branch; cached day list/search never cross org |
| `tests/isolation/tenant-routes.test.ts` | API | B's owner with A's ids: branch/patient/role/user/provider schedule read/update/delete → 404; lists; phone search; support-session approve/decline/end, factor reset, announcement dismiss → 404; plan/specialties/support views; per-org limits; overdue run per org |
| `tests/isolation/cache-tenancy.test.ts` | API + Redis | patient profile/search and dashboard caches per org |
| per-module cross-org tests | API | documents list of foreign patient (`documents/read.test.ts:60`), perio exam (`perio/exams.test.ts:137`), hub summary (`hub/summary.test.ts:301`), plans (`treatment-plans/plans.test.ts:118`), findings catalogue (`encounters/findings.test.ts:98`), invoice from visit (`billing/invoice-from-visit.test.ts:450`), messages history (`communication/history.test.ts:155`), reports branch/provider (`reports/filters.test.ts:105`), follow-ups (`follow-ups/list.test.ts:229`), derm lesion/patient (`derm/lesions.test.ts:120-138`), calls feed branch (`waiting-room/calls-feed.test.ts:60`), text suggestions incl. DB layer (`text-suggestions/isolation.test.ts:36-52`), dental chart (`dental/chart.test.ts:81`), export (`tenant-export/export.test.ts:100-125,231-239`), deletion (`tenant-deletion/deletion.test.ts`), segmentation suite, support sessions target in another clinic (`support-sessions/read-only.test.ts:149`), identity REVOKE (`identity/identity.test.ts:59`), webhooks tenant routing |

GAP LIST against the required suite:

| required property | status |
|---|---|
| two-tenant, DB layer | covered (contract, rls) |
| two-tenant, API layer — broad sweep of every `:id` route | **gap**: hand-picked routes only |
| two-branch (same tenant) access boundary | **gap / by design**: other branches are served (C1-04) |
| cross-role × cross-tenant | partial (owner B only in tenant-routes; doctor in a few module tests) |
| foreign resource ids in path | partial — missing: `GET /documents/:id/download` foreign id, derm photo download, clinical-exchange `GET /patients/:id/clinical-export`, `GET /perio-exams/:id/export`, `POST /clinical-exports/cohort` with foreign patient ids, microbiology CRUD, research `/perio-exams/:id/surface-areas`, `POST /appointments/:id/call|check-in|admit-unpaid`, payments/refunds/credit notes by foreign invoice, insurer allocations with a foreign invoice, `/patient-imports/:id` (access.test covers some), `/data-requests/:id`, `/domains/:id`, `/tenant-exports/:id/download-link`, notifications of another org, audit-log entity filters |
| foreign ids in query params | covered for `branch_id` (19 routes); not for `patient_id`, `provider_id` (except reports), `insurance_company_id`, `segment` filters with foreign ids |
| foreign ids in nested relations / body arrays | partial (role_ids, branch_id); missing: `allocations[].invoice_id`, `tooth`/`lesion` parent ids, cohort `patient_ids`, `appointment_id` on check-in invoice (037) |
| DB rejects child→foreign parent | **gap** — not enforced (C1-08) |
| download links | export single-use tested; document/derm/image downloads cross-org not tested |
| support sessions | target-in-other-clinic refused; no test that a support token for A reads nothing of B |
| data export | covered (export archive has nothing of another org) |
| notifications | same-org other user 404 only |
| finance | overdue run per org, invoice-from-visit refusal; missing payment/refund/credit-note/receivables cross-org |
| identity switching | `/auth/switch` membership check exists (`auth.service.ts:352`) — no test seen proving data after switch is the target's only (NOT VERIFIED; auth scope) |
| background jobs | overdue per org; export/deletion per org; missing: communication tick + campaign runner with two orgs proving each org's rows only; worker with a job whose `organization_id` disagrees with the row |
| fail-closed, missing context | reads covered; **writes not** (INSERT/UPDATE/DELETE without GUC) |
| hall display least privilege | **gap** (C1-01) |

Proposed tests (not written into the repo):

1. `server/tests/isolation/route-sweep.test.ts` — seed org A with one row per resource (patient, appointment, encounter,
   plan, document+file, derm lesion+photo, perio exam, microbiology, invoice, payment, credit note, insurer payment,
   message, campaign, segment, notification, data request, domain, export, patient import, text suggestion); for every
   route in `tests/platform/routes.fixture.ts`-style clinic route list with `:id`/`:patientId`/`:appointmentId` params,
   call as org B Owner with A's ids → `404`/`403` and `JSON.stringify(body)` contains none of A's ids or names; then
   assert A's rows unchanged (updated_at, status).
2. `server/tests/rls/parent-tenant.test.ts` — as `clinic_app` in B's context: `INSERT INTO tooth_records (dental_chart_id=A's)`,
   `invoice_items (invoice_id=A's)`, `user_roles (role_id=A's)`, `derm_lesion_observations (lesion_id=A's)` → expect refusal
   (fails today → documents C1-08 until composite FKs/constraint trigger land).
3. `server/tests/rls/fail-closed-writes.test.ts` — no GUC: `create` on rooms/messages/derm_lesions/text_suggestions rejects
   (NOT NULL / WITH CHECK); `updateMany`/`deleteMany` affect 0; `$executeRaw UPDATE patients` affects 0.
4. `server/tests/rls/policy-exact.test.ts` — every `pg_policies.qual`/`with_check` equals the canonical expression
   (normalised), `cmd = ALL`, `permissive`; no policy `TO` a role list.
5. `server/tests/rls/grants.test.ts` — `has_table_privilege('clinic_app', t, 'SELECT')` is false for `platform_admins`,
   `platform_passkeys`, `platform_settings`, `platform_audit_logs`, `leads`, `lead_events`, `gateway_events`,
   `restore_drills`, `_prisma_migrations`, `identities`; `clinic_app` owns no table (`pg_tables.tableowner`).
6. `server/tests/isolation/downloads.test.ts` — B's owner: `GET /documents/<A doc>/download`, derm photo, patient photo,
   `GET /organizations/<A>/logo` → 404; after tampering a B document's `file_path` to an A key (fixture) the download is
   refused (needs C1-11 guard).
7. `server/tests/isolation/jobs.test.ts` — two orgs with due reminders/campaign recipients; one `runTick(now)` and
   `runCampaignTick(now)`; every created message's `organization_id` matches its patient's; a send job for B's message id
   never reads A's channel settings.
8. `server/tests/support-sessions/isolation.test.ts` — support token for A: every B id → 404; lists contain no B rows.
9. `server/tests/waiting-room/display-scope.test.ts` — (after the fix) a display credential gets 200 on
   `/appointments/calls` and 401/403 on `/appointments`, `/appointments/today`, `/patients`.
10. `server/tests/architecture/bypass-transitive.test.ts` — modules outside the allow-list may import only an approved
    list of functions from bypass-backed repositories; nothing outside `config/`/`shared/` imports `basePrisma` or
    `withOrganization`.

## (i) Findings

### C1-01 — The waiting-hall screen runs on a full staff session; Appointments Read exposes patient PHI on a public device
- Severity **P1** · Class **CONFIRMED (design gap) / COMPLIANCE QUESTION**
- Impact: the TV in the public hall holds a normal clinic session. The calls feed itself is clean, but the same session
  can call every route its role allows. Even a custom role with **only** `appointments:read` (the minimum the screen
  requires) can `GET /api/v1/appointments` / `/appointments/today`, whose payload includes patient name, phone, DOB,
  gender, allergies, chronic conditions and current medications (`appointment.repository.ts:7-17`). The refresh cookie
  (7 days, rotating — `config/env.ts:118`) keeps it alive indefinitely while the screen polls every 5 s.
- Failure scenario: a visitor uses the TV's keyboard/remote/devtools or navigates the SPA (the route is outside the app
  shell but the session is the account's) and reads the day's patients and medical alerts; with a receptionist account,
  the whole front desk.
- Evidence: route `client/src/App.tsx:146` (ProtectedRoute + `appointments:read`); poll `client/src/pages/WaitingDisplay.tsx:38`;
  server feed `appointment.calls.ts:21-39`, `appointment.routes.ts:24` (no patient field — tested
  `waiting-room/calls-feed.test.ts:37-47`); spec §8 rule 26 (lines 1653-1657) prescribes "signed in with Appointments Read".
- Existing test: calls-feed proves the feed has no patient field; nothing about the session's other reach.
- Confidence: high (mechanics), medium (exploitability depends on physical/kiosk setup).
- Minimal fix: a per-branch **display credential** (device token, own audience/scope, no refresh into the app, revocable
  by Owner) accepted only by `GET /appointments/calls`; or a JWT scope `display` that `authenticate` restricts to that
  route. Until then: document kiosk lock-down and a dedicated account.
- Regression test: proposal 9. Owner: backend + spec owner (§8 rule 26 amendment). Blocks production: **yes for
  `call_mode = display`**; pilot-only otherwise (keep display off).

### C1-02 — `clinic_app` has full DML on every RLS-exempt platform table
- Severity **P2** · Class **DEFENSE-IN-DEPTH** (known open item, audit 2026-10-19 §J: "`clinic_app` grants on platform tables without RLS")
- Impact: the API role can read/write `platform_admins` (operator password hashes and sealed TOTP), `platform_passkeys`,
  `platform_settings`, `platform_audit_logs` (cross-clinic operator history), `leads`/`lead_events`/`demo_requests`
  (prospect PII), `gateway_events`, `restore_drills`, `_prisma_migrations`, and INSERT/UPDATE the global `permissions`
  catalogue. Any SQL-injection or query-construction bug in the clinic realm becomes platform-wide.
- Evidence: `prisma/roles.sql:32,35-36`; `cli/db-roles.ts:35-38`; only `identities` revoked (`roles.sql:41`).
- Existing test: none for grants (identity REVOKE only, `identity/identity.test.ts:59`).
- Confidence high. Fix: after the blanket grant, `REVOKE ALL` on platform-only tables from `clinic_app`; keep
  SELECT on `permissions`/`plans`, DML on `pending_signups`, `site_events`, `platform_counters`, `einvoice_chains`
  (or move those writes to the bypass helper); move the boot permission upsert (`permission.repository.ts:22`) to the
  migration/bypass role. Test: proposal 5. Owner: backend/DBA. Blocks production: no (pilot-only acceptable).

### C1-03 — The API (and backup) container holds the database owner URL
- Severity **P2** · Class **DEFENSE-IN-DEPTH** (backup half known in audit §J)
- Impact: an RCE/env disclosure in the API yields the owner role (DDL, can disable RLS, drop tables) instead of
  `clinic_app` + `clinic_bypass`.
- Evidence: `deploy/compose.yaml:86, 99, 130` (same `.env`), `deploy/env.production.example:26-30`; the API never uses
  `DATABASE_MIGRATION_URL` at runtime (only `cli/db-roles.ts:69`).
- Fix: per-service env files (`migrate.env` with the owner URL; `api.env` without it; `backup.env` with the bypass URL
  and backup keys only). Test: `tests/architecture/deploy-env.test.ts` asserting the api/backup services do not load
  the migration URL. Owner: ops. Blocks production: no (recommend before go-live).

### C1-04 — Branches are not an access boundary inside an organisation
- Severity **P2** · Class **COMPLIANCE QUESTION / DOC MISMATCH**
- Impact: every user (any role) can read and write data of any branch of the clinic by passing `branch_id`
  (patients list/search, appointments, calendar, cash summary, waitlist, providers, holidays, calls feed …).
- Evidence: `branch.service.ts:54-58`; asserted intended by `tenancy/branch-scope.test.ts:79-83`; spec §6 rule 4 (line 873)
  says other branches are *granted* (future).
- Confidence high. Fix: owner decision — either amend §6 rule 4 ("all branches of the organisation") or add
  `user_branches` and enforce in `branchInScope`/`assertBranchField` and in id-based reads. Test: two-branch matrix
  (receptionist of branch 1 → 404 on branch 2 ids/params). Owner: product + backend. Blocks production: no for
  single-branch pilots; **yes before selling the Multi-branch plan**.

### C1-05 — API-layer cross-tenant coverage is hand-picked; several PHI/finance surfaces have no foreign-id test
- Severity **P2** · Class **MISSING VERIFICATION**
- Impact: isolation of those routes rests on RLS + context only (structurally sound, verified statically), with no
  regression test at the API layer for downloads, clinical exports, appointment actions, money movements.
- Evidence: gap list in (h); `isolation/tenant-routes.test.ts:59-75` covers 15 calls on 5 resources.
- Fix/test: proposal 1 (route sweep) + 6 + 8. Owner: QA/backend. Blocks production: no (P1 if RLS were ever disabled
  via `deploy/scripts/rls-off.sql`, which the runbook offers as a rollback).

### C1-06 — Restore path: ownership and roles not handled; drill only covers same-cluster superuser restore
- Severity **P2** · Class **MISSING VERIFICATION / DOC MISMATCH**
- Impact: `pg_restore --no-owner` makes the restoring role own every table (`deploy/backup/restore.sh:59`). The runbook
  allows `clinic_bypass` as that role (`docs/operations/backup-restore.md:63`): it would then own all tables (can
  `DISABLE ROW LEVEL SECURITY`), and later `prisma migrate deploy` as the migration owner fails ("must be owner").
  Into a fresh/managed cluster the roles must exist first or the GRANT entries fail; restore.sh runs no `db-roles` and
  no `rls-check` afterwards. The CI drill restores as the superuser `clinic` into the same cluster
  (`.github/workflows/ci.yml:381-382`) and is `workflow_dispatch` only (not executed here).
- Fix: restore as the migration owner; run `db-roles` before and `rls-check` + a grants check after; document. Test:
  extend the drill to a second cluster without pre-created roles. Owner: ops. Blocks production: no (but must be proven
  before go-live — patient-data recovery).

### C1-07 — AUD-14 remainder: nested app-client queries inside transactions are only warned about
- Severity **P2** · Class **MISSING VERIFICATION** (availability/integrity, not isolation — the org context is kept)
- Evidence: detector `config/db.ts:21-37,43` warns only; not wired in CI (no `DB_NESTED_QUERY_LOG` in `.github/workflows/ci.yml`
  or `package.json`); 44 interactive transactions in 26 files; fixed sites `appointment.service.ts:206`,
  `invoice.service.ts:1222`; transactions opened through `withBypass`/`withOrganization`/`limit.repository.withLocks`
  are invisible to the detector (they bypass the proxied `$transaction`). Nested calls also run **outside** the
  transaction (not atomic, cannot see uncommitted rows).
- Fix: run the suite with `DB_NESTED_QUERY_LOG`, move sites onto `tx`, then make the detector throw under `NODE_ENV=test`.
  Owner: backend. Blocks production: no.

### C1-08 — A child row can reference another tenant's parent (no composite foreign keys)
- Severity **P3** · Class **DEFENSE-IN-DEPTH**
- Impact: under `clinic_app` the default fills the context org, the fill trigger never runs, and FK checks ignore RLS — so
  a row in A may point to B's `dental_chart_id`, `invoice_id`, `role_id`, `lesion_id` … The app layer looks parents up
  under RLS first (e.g. `insurer-payment.service.ts:128-134`, `user.service.ts:39-41`), so no exploitable path was found;
  but nothing at the DB proves it.
- Evidence: 028 migration lines 9-21, 84-113; single-column FKs throughout `schema.prisma`.
- Fix: composite FKs `(organization_id, parent_id) → parent(organization_id, id)` (unique index on parents), or a
  constraint trigger comparing parent org. Test: proposal 2. Blocks production: no.

### C1-09 — Bypass and context-override discipline is enforced only for direct imports; spec P58 wording not met
- Severity **P3** · Class **DOC MISMATCH / DEFENSE-IN-DEPTH**
- Evidence: `bypass-usage.test.ts:50` (direct import regex; dynamic `import()`/`require` and transitive repository use not
  checked); transitive users listed in (d); `shared/tenant-tx.ts:10` and `config/db.ts:16` exported unguarded;
  `shared/bypass.ts:16` logs only job uses; spec P58 (lines 5566-5570) "only through one helper … each use is recorded".
- Fix: architecture test (proposal 10); log every bypass read with purpose, or amend P58 to the real allow-list.
  Blocks production: no.

### C1-10 — Staff creation reveals that an e-mail has an account in another clinic
- Severity **P3** · Class **COMPLIANCE QUESTION** (privacy; designed in 035)
- Evidence: `user.service.ts:107` → 409 `errors.identity_exists` for any e-mail known on the platform.
- Fix: route known e-mails to the invitation flow silently (same answer as for a new e-mail). Blocks production: no.

### C1-11 — Storage reads do not check the key's organisation prefix
- Severity **P3** · Class **DEFENSE-IN-DEPTH**
- Evidence: `shared/images.ts:64-71` (`readImage(key)` opens any `images/` key), `document.service.ts:216`
  (`storage().open(row.file_path)`); keys are org-first (`storage.ts:40-51`, `images.ts:28-29`).
- Fix: `storage().open(key, { organizationId })` refuses a key not starting with `<org>/`, `images/<org>/` or
  `exports/<org>/`. Test: proposal 6. Blocks production: no.

### C1-12 — Access logs keep tokens carried in URL paths
- Severity **P3** · Class **DEFENSE-IN-DEPTH** (cross-reference logging review)
- Evidence: `deploy/Caddyfile:48` strips only `?…`; path tokens: `/api/v1/tenant-exports/download/:token`
  (`tenant-export.routes.ts:15`; consumed by `GETDEL` before the log line, so low), webhook endpoint tokens, sandbox
  payment sessions. Fix: Caddy `request>uri` replace for those path patterns. Blocks production: no.

### C1-13 — "Missing setting refuses writes" (P59) has no test
- Severity **P3** · Class **MISSING VERIFICATION** — `rls/contract.test.ts:93-96` covers reads only. Test: proposal 3.

### C1-14 — `rls-check` and `rls.test.ts` do not verify the policy expression, ownership or grants
- Severity **P3** · Class **MISSING VERIFICATION** — `cli/rls-check.ts:18-37` (coverage + role attributes only);
  `architecture/rls.test.ts:60-68` (substring `app.organization_id`) — a policy `USING (true OR current_setting('app.organization_id', true) IS NULL)` would pass.
  Fix: proposal 4 + extend the CLI. Blocks production: no.

### C1-15 — Dev script truncates every tenant's records, guarded only by APP_ENV
- Severity **P3** · Class **DEFENSE-IN-DEPTH** — `scripts/clear-patient-records.ts:7,59-63` TRUNCATEs 38 tables for all
  organisations incl. `audit_logs` (TRUNCATE skips the row-level immutability trigger); guard
  `shared/deployment.ts:13-17` checks `APP_ENV` only. With the proper roles it fails (`clinic_bypass` has no TRUNCATE);
  with an owner/superuser URL in a shell lacking `APP_ENV=production` it would wipe all tenants. Fix: refuse unless the
  database name/host matches a dev allow-list; add a TRUNCATE trigger on `audit_logs`.

### C1-16 — Public host look-ups enumerate clinic names/logos by slug without audit
- Severity **P3** · Class **COMPLIANCE QUESTION** (by design) — `tenant-host.service.ts:12-35`,
  `platform-lifecycle.hosts.repository.ts:25-40` (bypass, unauthenticated). Rate limits not verified here.

### C1-17 — Whole-clinic export downloadable by URL possession (5 min, single use)
- Severity **P3** · Class **DOC MISMATCH** — spec §25 L3 "downloaded only by a signed-in Owner"; the download route is
  before `authenticate` (`tenant-export.routes.ts:15`) and the claim's user is not re-checked
  (`tenant-export.service.ts:147-161`). Mitigated by 32-byte token, GETDEL, 300 s TTL, audit entry. Fix: bind the token
  to the minting session (cookie or same-site check) or reword L3.

Non-findings checked: no request-controlled organisation id reaches `runAsOrganization`; audit snapshot uses a verified
token; support tokens re-bound to their session row; webhook routing derives orgs from the signed payload's number;
cache keys org-first; raw SQL bound; numbering/ticket counters per org; tenant deletion bounded by RLS.

## (j) Historical items adjudication

| item | status | evidence |
|---|---|---|
| AUD-07 backups failed under FORCE RLS | **FIXED IN CODE + TEST EXISTS (not executed)** | `deploy/backup/backup.sh:13-14` requires `DATABASE_BYPASS_URL`, dump/manifest via `$DUMP_URL` (:33-36); restore verifies the target (`restore.sh:68`); `config/db.ts:108-147` counts via `bypassDb`; static test `tests/architecture/backup-role.test.ts`; CI drill `workflow_dispatch` only. Residual: C1-06 (ownership/roles on restore), C1-03 (backup container gets whole `.env`). |
| AUD-14 second pooled connection in interactive transactions | **PARTIALLY FIXED; remainder OPEN** | fixed `appointment.service.ts:206`, `invoice.service.ts:1222`; detector `config/db.ts:21-43` + `tests/config/nested-query.test.ts` (warn only, not in CI); audit §J "AUD-14 rest" still listed; C1-07 |
| 028 RLS on every clinic table | FIXED IN CODE + TEST EXISTS (not executed) | 028/032/034/038/040 migrations; `tests/rls/contract.test.ts`, `tests/architecture/rls.test.ts` |
| 034 new tables (6) | FIXED IN CODE + TEST EXISTS | `20261021100000_tenant_lifecycle/migration.sql:232-249`; classified `tenant-tables.ts:31-32,47-48` |
| 035 identities (exempt, REVOKE) | FIXED IN CODE + TEST EXISTS | migration `:86-93`, `roles.sql:41`, `db-roles.ts:41`, `compose.yaml:85` re-runs db-roles after migrate; `identity/identity.test.ts:59` |
| 037 `invoices.appointment_id` | NOT A NEW TABLE — covered by invoices policy | `20261023100000_front_desk/migration.sql` |
| 038 dermatology tables (6) | FIXED IN CODE + TEST EXISTS | `20261023120000_dermatology_module/migration.sql:290-324`; `tenant-tables.ts:42`; `derm/lesions.test.ts:120-138` |
| 039 awaiting payment / check-in payment | NO NEW TABLE | enum/columns only |
| 040 text_suggestions | FIXED IN CODE + TEST EXISTS | `20261023140000_text_suggestions/migration.sql:47-51`; `tenant-tables.ts:50`; `text-suggestions/isolation.test.ts:36-52` |
| 041 waiting-room tickets / hall display | NO NEW TABLE; trigger runs as invoker under RLS; feed has no patient field (tested) | `20261024120000_waiting_room_table/migration.sql`; `waiting-room/tickets.test.ts`, `calls-feed.test.ts`; device-session risk OPEN (C1-01) |
| Audit §J "`clinic_app` grants on platform tables without RLS" | **OPEN** | `roles.sql:32-38` → C1-02 |
| Audit §J "backup container receives the whole `.env`" | **OPEN** (and the API too) | `compose.yaml:86,99,130` → C1-03 |
| Hotfix bugfix/tenant-isolation (client-supplied branch ids) | FIXED IN CODE + TEST EXISTS | `branch.service.ts:54-67`; `tenancy/branch-scope.test.ts` |
| 026 R17 org-first cache keys | FIXED IN CODE + TEST EXISTS | `shared/cache.ts:60-116`; `isolation/cache-tenancy.test.ts`; `architecture/security.test.ts` rule 2 |
| Audit 2026-10-19 sections C/K tenant-isolation regressions after 034–041 | NOT REPRODUCED (static) | no new uncovered table; no new direct bypass importer outside the allow-list; new 038/040/041 code paths use the app client under the request org |

## (k) Checks

| check | result | evidence |
|---|---|---|
| Every org table ENABLE + FORCE + policy | PASS (static) | (a); `architecture/rls.test.ts:31-51` |
| Policy fails closed when GUC unset/empty | PASS (static) | `NULLIF(current_setting(...,true),'')::uuid`; `rls/contract.test.ts:93-96` |
| WITH CHECK on writes | PASS (static) | every policy; `contract.test.ts:76-83` |
| Writes refused without GUC | NOT VERIFIED (no test) | C1-13 |
| Child → foreign parent refused at DB | FAIL (static) | C1-08 |
| `clinic_app` NOBYPASSRLS, not superuser | PASS (static) | `roles.sql:11-13`; `config/db.ts:156-166`; `contract.test.ts:54-58` |
| `clinic_app` owns no table | NOT VERIFIED | no test; `contract.test.ts:132` for `patients` only |
| `clinic_app` has no access to platform tables | FAIL (static) | C1-02 |
| `identities` revoked from `clinic_app` | PASS (static) | migration `:86-93`; `identity.test.ts:59` |
| GUC is transaction-local, no pool leak | PASS (static) | `config/db.ts:18-19,46,72`; `contract.test.ts:98-112` |
| Raw queries also scoped | PASS (static) | `config/db.ts:41-42`; `db-rls.test.ts:27-36` |
| No unsafe SQL with user input | PASS (static) | only `cli/db-roles.ts:54` (constants), `scripts/clear-patient-records.ts:63` |
| Org context only from signed tokens | PASS (static) | `auth.middleware.ts:54,72`; `support-session.service.ts:270` |
| Bypass importers allow-listed | PASS (static, direct only) | `bypass-usage.test.ts`; C1-09 |
| No bypass path steers to another tenant's clinical data | PASS (static) | (d) |
| Jobs run per organisation | PASS (static) | (e) |
| Cache keys org-prefixed | PASS (static) | (f) |
| Storage keys org-prefixed | PASS (static); read-side guard FAIL (DiD) | (f), C1-11 |
| Export contains only own tenant | PASS (static) | `tenant-export/export.test.ts:100-125,231-239` |
| Deletion bounded to own tenant | PASS (static) | `tenant-deletion.repository.ts:7,59`; deletion.test |
| Branch boundary inside tenant | FAIL vs spec §6 r4 wording / by design | C1-04 |
| Hall display exposes no patient field (feed) | PASS (static) | `appointment.calls.ts`, `calls-feed.test.ts:37-47` |
| Hall display session least-privilege | FAIL | C1-01 |
| Backup dumps as bypass role | PASS (static) | `backup.sh:13-14` |
| Restore to a new cluster with correct ownership/grants | NOT VERIFIED | C1-06 |
| API container lacks owner credentials | FAIL | C1-03 |
| AUD-14 nested queries eliminated | FAIL (partially fixed) | C1-07 |

## (l) Tests the main agent should execute

Core (DB layer, as `clinic_app` — need Postgres + the roles):
- `server/tests/rls/contract.test.ts`
- `server/tests/architecture/rls.test.ts`
- `server/tests/config/db-rls.test.ts`
- `server/tests/tenancy/tenant-tx.test.ts`, `server/tests/tenancy/numbering.test.ts`
- `server/tests/identity/identity.test.ts` (REVOKE on identities)

Static/architecture (no DB, cheap):
- `server/tests/architecture/tenant-tables.test.ts`, `bypass-usage.test.ts`, `tenant-scope.test.ts`,
  `no-array-transaction.test.ts`, `backup-role.test.ts`, `security.test.ts`

API layer:
- `server/tests/isolation/tenant-routes.test.ts`, `server/tests/isolation/cache-tenancy.test.ts`
- `server/tests/tenancy/branch-scope.test.ts`
- `server/tests/text-suggestions/isolation.test.ts`, `server/tests/derm/lesions.test.ts`
- `server/tests/waiting-room/calls-feed.test.ts`, `board-and-call.test.ts`, `tickets.test.ts`
- `server/tests/tenant-export/export.test.ts`, `server/tests/tenant-deletion/deletion.test.ts`
- `server/tests/documents/read.test.ts`, `server/tests/documents/privacy.test.ts`
- `server/tests/support-sessions/read-only.test.ts`, `server/tests/webhooks/tenant-routing.test.ts`
- `server/tests/config/nested-query.test.ts`; optionally the full server suite with `DB_NESTED_QUERY_LOG=<file>` to
  count the AUD-14 remainder (one jest process per folder per the project's memory note).

Live/ops checks (staging, read-only SQL):
- `node dist/cli/rls-check.js`
- `SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'clinic_app' AND table_name IN ('platform_admins','platform_passkeys','platform_settings','platform_audit_logs','leads','gateway_events','identities','_prisma_migrations');`
- `SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' AND tableowner IN ('clinic_app','clinic_bypass');`
- `SELECT tablename, qual, with_check FROM pg_policies WHERE schemaname='public' AND qual NOT LIKE '%NULLIF(current_setting(''app.organization_id''::text, true), ''''::text))::uuid%';`
