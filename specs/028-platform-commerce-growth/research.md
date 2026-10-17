# Research — 028 Platform Commerce and Growth

Decisions for the plan. Product decisions C1–C8 (spec "Decisions", verified online 2026-10-14) are inputs, not
repeated here. Code facts come from the 2026-10-14 survey of `master` after 027 (file:line references are as of
`eb17f8c`).

## R1 — Row-level security on Prisma (C6, FR-001–FR-006, §25 P57–P60)

**Decision**:
- **Database roles** (idempotent `server/prisma/roles.sql`, run before migrations by the test global setup, `npm run
  db:roles` in development and the deploy `migrate` job): `clinic_app` (LOGIN, NOSUPERUSER, NOBYPASSRLS, owns
  nothing) and `clinic_bypass` (LOGIN, NOSUPERUSER, BYPASSRLS); `GRANT USAGE` on the schema, DML on all tables and
  sequences, and `ALTER DEFAULT PRIVILEGES FOR ROLE <owner>` so tables created by later migrations are granted too.
  Policies reference no role. Migrations keep running as the owner (Prisma `directUrl = env("DATABASE_MIGRATION_URL")`).
- **Connections**: `DATABASE_URL` = `clinic_app`; `DATABASE_BYPASS_URL` = `clinic_bypass`; production refuses to
  start when the `DATABASE_URL` role is a superuser or has `BYPASSRLS`, or when the bypass URL is missing
  (`config/env.ts` + a start-up query of `pg_roles`); development only warns.
- **Context source**: the organisation comes from `shared/request-context.ts` (AsyncLocalStorage, 026) — `authenticate`
  already calls `setContextActor`; jobs and workers run each organisation inside `runAsOrganization(orgId, fn)`
  (new, same file); 027's `forEachJobOrganization` wraps each iteration with it.
- **Client** (`config/db.ts`): a base `PrismaClient` plus `$extends` with a top-level `query.$allOperations` hook
  (covers model operations and `$queryRaw` / `$executeRaw`). With an organisation in the context it runs
  `base.$transaction([base.$executeRaw\`SELECT set_config('app.organization_id', ${org}, true)\`, query(args)])`
  (Prisma's published RLS pattern); without one it runs `query(args)` unchanged — protected tables then return
  nothing (fail closed). The exported client is a `Proxy` whose `$transaction(fn, opts)` delegates to
  `base.$transaction(async (tx) => { set_config; return fn(tx) })` — the callback receives a **base** transaction client
  that the hook never wraps (so interactive transactions keep their atomicity), and calls through the module-level
  client inside a callback keep their own batch (same semantics as today). The array form of `$transaction` is not
  used in `src/` (survey) and becomes forbidden by an architecture test.
- **Defaults instead of call-site changes**: every child table that gains `organization_id` gets
  `DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid` (Prisma `@default(dbgenerated(...))`), so
  existing `create` calls and nested creates fill it from the transaction; `WITH CHECK` refuses a mismatch.
- **Policies** (one per table, `FOR ALL`): `USING (organization_id = NULLIF(current_setting('app.organization_id',
  true), '')::uuid) WITH CHECK (same)`; `ALTER TABLE … ENABLE ROW LEVEL SECURITY; ALTER TABLE … FORCE ROW LEVEL
  SECURITY`. `organizations` uses `id = …`. The `NULLIF` matters: after a transaction that used `set_config(…, true)`
  the setting reads `''` on that pooled connection, and `''::uuid` would raise 22P02 instead of returning no rows.
- **Child tables gaining `organization_id`** (survey §8): rooms, working_hours, holidays, provider_schedules,
  waitlist_entries, documents, perio_exams, perio_assessments, microbiology_samples, visit_intakes, clinical_imports,
  messages, diagnoses, procedures, dental_charts, marketing_consents, patient_coverages, tooth_records,
  tooth_conditions, tooth_procedures, treatment_phases, planned_procedures, perio_tooth_readings, perio_sites,
  invoice_items, insurer_payment_allocations, campaign_recipients, finding_suggestion_dismissals, role_permissions,
  user_roles. Filled from the parent in the migration (`UPDATE … FROM parent`), then `NOT NULL`, default, index
  (`organization_id` leading a composite where the table is listed by a parent id).
- **Exempt (global) tables**: `_prisma_migrations`, permissions, plans, feature_flags, platform_settings, modules-less
  registry tables (body_regions, specialties, specialty_status_changes), leads, lead_events, specialty_requests,
  demo_requests, platform_admins, platform_audit_logs, platform_passkeys. `tests/architecture/rls.test.ts` queries
  `pg_class` / `pg_policies`: every table is either in the exempt list or has `relrowsecurity`, `relforcerowsecurity`
  and a policy; every table with an `organization_id` column is covered.
- **Bypass**: `config/db-bypass.ts` exports `bypassDb` (a second client on `DATABASE_BYPASS_URL`) used only through
  `shared/bypass.ts` `withBypass(purpose, fn, { organizationId? })` — when an organisation is given it also sets the
  setting so column defaults fill (provisioning, seeding). Each call records its purpose: console requests already
  write a platform audit entry; jobs log one structured line per run (`bypass.job`, job, organisations touched).
  An architecture test allows `bypassDb` / `withBypass` only in an allow-list: platform-* repositories, usage,
  provisioning (`tenant`), auth look-ups by e-mail / user id / reset token (login, refresh, forgot, reset, support
  exchange), webhook routing, `forEachJobOrganization`'s organisation list, seed / CLI commands.
- **Tests**: `tests/setup/env.ts` derives the app and bypass URLs from `TEST_DATABASE_URL` (same host and database,
  users `clinic_app` / `clinic_bypass`, password `TEST_DB_ROLE_PASSWORD`, default `clinic_test`) and points
  `DATABASE_URL` at the app role; the fixtures client in `tests/setup/db.ts` stays the superuser (bypasses RLS) so
  fixtures and truncation are unchanged. The **whole existing suite therefore runs under RLS** — any service a test
  calls outside a request must run inside `runAsOrganization` (fix-ups are part of the RLS phase).
  `tests/rls/contract.test.ts`: unfiltered select returns only the current organisation; cross-organisation insert /
  update refused; no setting → zero rows, no error; one pooled connection reused across two organisations leaks
  nothing; `clinic_app` cannot `SET row_security = off` effectively (`rolbypassrls = false`).
- **Performance**: each query outside an interactive transaction costs one extra statement and a BEGIN/COMMIT pair.
  `scripts/perf-timing.ts` (026) is re-run with RLS on; results recorded in `quickstart.md`. Fallback if a budget is
  missed: wrap the hot read paths (Today board, patient hub load, calendar) in one interactive transaction each.

**Rationale**: AWS pooled-model guidance (RLS on every tenant table, runtime tenant variable, `FORCE`); Prisma's RLS
client-extension example; Supabase / Bytebase pitfalls (indexes on the policy column, `NULLIF`, owner bypass);
column defaults avoid touching ~200 create call sites.

**Alternatives**: one interactive transaction per request (holds a pooled connection for the whole request — uploads
and slow reports would starve the pool); policies with sub-queries to the parent (per-row cost, no index use); RLS
only on clinical tables (AWS: every tenant table; leaves staff and configuration data unguarded); a session-level
`SET` (leaks across pooled connections — constitution VIII).

## R2 — Module registry and entitlement resolution (FR-007–FR-013, §25 P31–P33)

**Decision**:
- `server/src/config/modules.ts`: `MODULES` (key, names EN/AR keys, kind `essential | records | tool`, specialty or
  `core`, resources, sub-features) and `RESOURCE_MODULE` (every resource of `PERMISSION_MATRIX`; `perio_chart:analyze`
  and `clinical_data:export_cohort` map to `dental.perio.research` by action). `tests/architecture/modules.test.ts`
  fails on a catalogued resource without a module or a module key unknown to plans / flags / specialties.
- `modules/entitlement/entitlement.service.ts` `resolve(orgId)` → `{ modules, readOnlyModules, features, sources }`,
  cached through `shared/cache.ts` `remember(cacheKey(orgId, 'entitlements'), 60 s)`; `bust(orgId)` called by plan,
  override, flag (all organisations: a version key `entitlements:v` bumped), specialty and status changes. Rules
  exactly as P32 (flags may be scheduled: `starts_at <= now`; overrides only while `ends_at > now`).
- `permission.service.effectivePermissions(user)` (survey §1, not cached today) intersects with the resolution: pairs of
  a non-entitled `tool` module are removed; pairs of a non-entitled `records` module keep only read actions (`read`,
  and `clinical_data:export` for the single-patient export route only — a route flag `allowWhenModuleOff` on that
  route). `requirePermission` answers 403 `errors.module_not_entitled` (not `forbidden`) when the role has the pair but
  the module is off, so the client can show "not included in your plan".
- `middleware/feature.middleware.ts` `requireFeature(key)` for sub-features (`core.communication.automations.basic`,
  `.all`, `dental.perio.3d`); the communication tick checks `entitlementService.hasFeature(org, key)` per trigger.
- Login / refresh / status payload (`auth.service.openSession`, survey §1) gains `modules`, `read_only_modules`,
  `features`; `permissions` / `scopes` are already narrowed. Client: `usePermissions` unchanged in shape; new
  `useEntitlements()` (`hasModule`, `isReadOnly`, `hasFeature`); navigation, hub tabs and route guards already key off
  `can(...)` (survey §2) so tools disappear automatically; record modules keep their read entry points and hide create
  / edit buttons (they key off create/update permissions). A shared `NotInPlanNotice` explains read-only modules.
- `org.multibranch`: `branch.service.createBranch` / reactivation refuse a second active branch when the module is off
  (403 `errors.module_not_entitled`), before the branch limit check.

**Rationale**: one decision point (`effectivePermissions`) that both server and client already use; no new UI pattern.
**Alternatives**: a middleware per route listing modules (duplicates the matrix); hiding in the client only (not
enforced).

## R3 — Plans, limits and the monthly message counter (FR-014–FR-023, §25 P34–P40, C3)

**Decision**:
- `plans` table; organisation `plan_id` (FK) replaces `subscription_plan` (migration: seed the four placeholder plans,
  set every organisation to *Enterprise*, drop the column — rollback-safe comment: the label had no behaviour and is
  copied into the plan history row). `organization_plan_changes` (organisation, from / to plan, reason, admin,
  created_at) is the plan history shown with the status history.
- `modules/limit/limit.service.ts`:
  - `effective(orgId)` → `{ users, providers, branches, messages_per_month, storage_bytes }` (live override or plan);
  - `usage(orgId)` → counts (active users, active providers, active branches, messages this month — `messages`
    `(organization_id, created_at)` excluding `trigger = support` / platform, documents `file_size` + image bytes);
  - `guard(orgId, kind, fn)` runs `fn` inside `withOrganization` holding `pg_advisory_xact_lock(hashtextextended(org
    || kind, 0))`, re-counts, throws `AppError(403, 'errors.plan_limit_reached', { limit, allowed, used,
    upgrade_hint })` when over, otherwise performs the creation in the same transaction (atomic under concurrency).
  - Guarded call sites (survey §5): `user.service.createUser`, `updateUser` (reactivation, `is_provider` on),
  `branch.service.createBranch`, `updateBranch` (reactivation), `document.service.upload`, `shared/images.ts
  storeImage` (patient photo, avatar, logo), `message.service.send` / `resend` (manual), `queueAutomatic`,
  `queueCampaignMessage`.
- **Messages** (C3): `limit.service.messageDecision(orgId, { trigger, channelSource })` → `allow | count_only | refuse`:
  confirmations and reminders → `count_only` on the clinic's own channel, `allow` up to 110 % then `refuse` on
  `platform_default`; manual / campaign / other automations → `refuse` at 100 %. Refused automatic messages are
  stored `skipped` with `errors.plan_limit_reached` (023 skipped pattern); a campaign at the cap gets
  `campaigns.hold_reason = plan_limit` and the runner skips it until quota returns (new month, upgrade, override).
- **Threshold notices**: Redis keys `limit:notice:<org>:<yyyy-mm>:<80|100|stopped>` (`SET NX`, 40-day TTL) so each
  fires once per month; an upgrade / override deletes the month's keys (re-arm). Notices are 023 notifications to
  holders of `plan:read` plus an e-mail to Owners.
- **Image bytes**: `storeImage` already knows the size; new columns `organizations.logo_bytes`, `users.avatar_bytes`,
  `patients.photo_bytes`; the usage job (027 `usage.repository.compute`) adds them to `storage_bytes`.
- `GET /plan` (Owner, Admin — permission `plan:read`): plan, modules, effective limits with usage, live overrides,
  trial days left, upgrade hint from `SUPPORT_*`.

**Alternatives**: Redis counters for messages (drift on retries; the indexed count is cheap at pilot scale); a 402
status (RFC 9110 reserved — C3).

## R4 — Trials and status cause (FR-026–FR-030, §25 P41–P43, C2)

**Decision**: `organizations.trial_ends_at`, `organizations.status_cause` (enum `StatusCause`: operator /
trial_ended) and `organization_status_changes.cause`. `platform-tenant.service` gains `extendTrial`, `activate`;
`provisionTenant` input gains `trial: boolean` and `plan_id` (default Clinic when trial). New repeatable job
`platform:trials` (BullMQ, daily 01:20, `usage.queue.ts` pattern) → `trial.service.runDaily(now)`: notices
(3 days, last day, grace end) through notification + e-mail with the reminder-stop date; transitions trialing →
past_due (`trial_ended`) and past_due(`trial_ended`) → suspended(`trial_ended`) after `TRIAL_GRACE_DAYS`, each via
027's `changeStatus` (status cache bust, history, platform audit with actor *system*). Activation and extension also
`bust` the status and entitlement caches. 027's `reactivate` stays the only way out of an operator suspension;
`activate` / `extend` refuse a suspension whose cause is `operator`. Banner: `bannerOf` gains `trial_days_left` and
`trial_ended`.

## R5 — Second factor for clinic staff (FR-031–FR-035, §6 rule 22, C5)

**Decision**:
- Reuse 027 primitives: `shared/totp.ts` (RFC 6238, replay guard), `shared/secret-box.ts` (AAD `user:<id>:totp`);
  extract recovery-code helpers from `platform-auth.service.ts:45-94` into `shared/recovery-codes.ts` (scrypt,
  per-code salt, 10 codes of 16 base32 characters = 80 bits) and the challenge-token store into
  `shared/challenge.ts` (opaque token, SHA-256 in Redis, 5-minute TTL, purpose `code | factor_setup`).
- `auth.service.completeLogin` (survey §3, :162): after the password check and tenant status, if the user has a factor
  → return `{ challenge: 'code', challenge_token }`; if the factor is required (holds the `owner` or `admin` system
  role, or `mfa_required_for_all`) and not enrolled → `{ challenge: 'factor_setup', challenge_token }`; otherwise open
  the session as today. `POST /auth/factor/verify` (code or recovery code) and `/auth/factor/setup` + `/confirm`
  finish the sign-in with `openSession`. Failures call the existing `recordLoginFailure` / `lockAccount` (shared
  counter, survey §3); new secret generation never clears it.
- Reset-password (`auth.service` :299-319) returns the same challenge for a user with a factor (or one required).
  Dev quick-login (`dev.service.ts:57`) skips the factor only when `NODE_ENV=development` (unchanged guard).
- Self-service: `GET/DELETE /users/me/factor`, `POST /users/me/factor/recovery-codes` (current code required);
  `POST /users/:id/factor/reset` (Users Write; not one's own); platform `POST /platform/tenants/:id/users/:userId/
  factor-reset` (support / owner, step-up, reason) — both clear the secret, codes and `mfa_enrolled_at` and e-mail the
  user. E-mails: recovery code used, codes regenerated, factor turned off / reset, failed code (throttled: one per
  15 minutes per user).
- Client: `pages/Login.tsx` second step (code / recovery code toggle), `pages/FactorSetup.tsx` (QR via the existing
  `qrcode-generator`, confirm, recovery codes shown once with copy / download), *My account → Security* card.

## R6 — Support sessions (FR-036–FR-042, §25 P45–P52, §6 rule 24, C1)

**Decision**:
- Table `support_sessions` (data-model) with the state machine *pending → active | declined | expired*, *active →
  ended*; `shared/support-session-status.ts` (pure transitions, unit-tested as a table).
- **Start** (platform): validates mode / role / target (active, not an Owner for *full*), the clinic's
  `support_access`, the operator's matrix right and step-up; creates *pending* (approval needed: full, or setting
  `approval_required`) or *active* (`started_at`, `expires_at = now + minutes`). Owners notified (bell + e-mail) in
  both cases. Pending requests expire after 30 minutes (checked lazily on read and by a sweep in the trials job).
- **Approve / decline / end** (clinic, `support_access:manage`, Owner): approve → *active* with `expires_at` from the
  approval time; an approval is single-use by construction (one row = one session).
- **Hand-off** (`POST /platform/support-sessions/:id/open`): returns a random 32-byte code stored as
  `support:handoff:<sha256>` → session id in Redis, TTL 60 s, consumed with `GETDEL`. The console opens
  `${CLIENT_URL}/support-session#code=…` (fragment — never sent to servers or logs). The clinic app posts it to
  `POST /auth/support-session`, which checks the client address against `PLATFORM_ALLOWED_IPS`
  (`shared/ip-allowlist.ts`, 027) and returns an access token signed with `JWT_SECRET`, `aud: clinic`, claims `sub`
  (target user), `org`, `sid`, `imp` (admin id), `ro` (read-only), `exp` = the session's `expires_at`, plus the target
  user's login payload with `support_session`. No refresh token, no cookie.
- **Per request** (`auth.middleware.authenticate`): a token with `sid` loads `support-session:<sid>` from Redis (5 s)
  or the row; refuses unless *active* and unexpired (401 `errors.support_session_ended`); also refuses when the
  platform admin is deactivated / role changed (admin status checked through the same cache, busted by 027's admin
  updates) or the target is inactive. Sets `req.supportSession`.
- **Restrictions** (`middleware/support-session.middleware.ts`, after `authenticate`): read-only → any non-GET except
  `POST /auth/support-session/end` → 403 `errors.support_session_read_only`; any session → the deny list in
  `config/support-session.ts` (route patterns: `/auth/change-password`, `/users*` writes, `/roles*` writes,
  `/users/*/factor*`, `/users/me/factor*`, `/communication/channels*` writes, `/support-access*`, every export route
  (`format=csv` reads, `/clinical-exports*`, `/patients/:id/clinical-export`, `/perio-exams/:id/export`,
  `/segments/:id/export`, `/audit-logs*` export, `/patient-imports*`), campaign creation / send) → 403
  `errors.support_session_forbidden`. Limits (R3) skip counting for support-session requests.
- **Audit**: `audit.middleware` records **every** request of a support session (reads too) with `impersonator_id`,
  `user_id` = target and `support_session_id` (new nullable column on `audit_logs`); the platform audit service
  records `support_session.request` (method, route pattern, status) via `recordQuietly`. Session events are recorded in
  both logs by the services.
- **Ending triggers**: operator `end`, Owner `end`, expiry (token `exp` + row check), `support_access` → off (ends all
  active sessions of the organisation), platform sign-out (027 `platform-auth.service.logout` ends the admin's active
  sessions), admin deactivation / role change (027 `platform-admin.service`), target deactivation
  (`user.service` deactivate). Each sets `ended_by` and busts the Redis entry.
- **Client**: route `/support-session` (outside the auth shell) exchanges the code, puts the token in the in-memory
  store and disables the refresh-on-401 path (`api/client.ts` flag `supportMode`); `layout/SupportSessionBanner.tsx`
  in `AppShell` (mode, operator, countdown, *End session*); on 401 `support_session_ended` → a translated "session
  ended" screen. Owner page `pages/SupportAccess.tsx` (setting, pending with Approve / Decline, active with End,
  history with a link to `/admin/audit-log?support_session=<id>`).

## R7 — Operator passkeys (FR-043–FR-044a, §25 P53–P54, C7)

**Decision**: `@simplewebauthn/server` (server) and `@simplewebauthn/browser` (admin) — exact versions pinned at
implementation time (latest release older than two weeks). Registration (`/platform/auth/passkeys/options` → browser
→ `/platform/auth/passkeys`) after step-up: `rpID` = host of `ADMIN_URL`, `expectedOrigin` = `ADMIN_URL`,
`userVerification: 'required'`, `attestationType: 'none'`, `residentKey: 'preferred'`; challenge stored in Redis (5
minutes, single use). Sign-in: after the password, the challenge response lists `factors: ['code', 'passkey']` when
the admin has passkeys; `/platform/auth/passkey/options` + `/passkey/verify` finish sign-in or step-up (same session
and step-up stores as 027). Counter: accept when both counters are 0; when stored > 0 and new ≤ stored on a
`backup_eligible = false` credential, accept but write `auth.passkey_counter_regression`. `platform_settings.
passkey_required`: when on and the admin has ≥ 2 passkeys, `/auth/factor/verify` with a code is accepted as
*recovery* (platform audit `auth.factor_recovery`, e-mail, response flag `register_passkey: true`); every code
sign-in of an admin with passkeys writes `auth.factor_downgrade`. CSP of the admin host already allows same-origin
XHR; no new source needed.

**Alternatives**: hand-written WebAuthn verification (CBOR/COSE parsing and attestation formats — high risk, no
benefit); dropping TOTP (no recovery path; C7).

## R8 — Feature flags (FR-024–FR-025, §25 P44)

**Decision**: `feature_flags` (global, optional `starts_at`) and `tenant_feature_overrides` (organisation, key,
enabled, reason, `ends_at`). Seed flags: one per non-essential module key plus sub-features `dental.perio.3d`,
`core.communication.automations.basic`, `core.communication.automations.all`, all default on. Overrides apply to
module keys (entitlements, R2) and sub-features alike; expiry is read-time (`ends_at > now`), so no job is needed;
the console lists overrides ending within 14 days. Changing a global flag bumps the entitlement version key so every
organisation re-resolves within the cache TTL.

## R9 — Announcements (FR-063–FR-064, §25 P55–P56)

**Decision**: `announcements` + `announcement_dismissals`; `modules/announcement/announcement.alerts.ts` registers an
alert source (`user.alerts.ts` `registerAlertSource`, survey §6) returning active, matching, undismissed items with
`title_key`-free bilingual text (the source returns the text in the reader's language — a small extension of
`AlertItem` with `title` / `body` already-translated fields). Critical active announcements are also returned by
`GET /auth/status` (`announcements: [{ id, title, body, ends_at }]`) and shown by the existing `TenantStatusBanner`.
Matching: `all` or `plan_id` ∈ audience or any organisation specialty ∈ audience or organisation ∈ audience; `roles =
owners_admins` → viewer holds `owner` or `admin`. Cached per organisation 60 s (busted on announcement change by a
version key).

## R10 — Specialty registry, organisation specialties (FR-045–FR-050, §26 G1–G4, G7)

**Decision**: tables per data-model; `modules/specialty` (platform-only routes) with status changes validated against
`MODULES` (G1) and a start-up consistency check that logs and flags (`specialties.inconsistent`) without changing
data. Seed (`specialty.seed.ts`, insert-only by slug): body regions *head-and-neck → mouth → teeth / gums / jaw*,
*face*, *eyes*, *skin*, *whole body*; Dentistry (`dentistry`, available, `dental.chart`, `dental.perio`), its
sub-specialties (general dentistry, periodontics — available; endodontics, prosthodontics, orthodontics, oral surgery,
pediatric dentistry — partial with coverage lines), and dermatology, ophthalmology, pediatrics as *requested*. Migration
data step: every existing organisation gets Dentistry as primary; `provisionTenant` assigns Dentistry when `type =
dental_clinic` (or the operator's choice). `GET /specialties/mine` for the clinic app.

## R11 — Leads, requests, demand, funnel (FR-051–FR-062, §26 G5–G13, C8)

**Decision**: `modules/lead` (service used by the console now and by 029's public endpoints later —
`leadService.submit({ source, contact, interest, consents, attribution, request })` applies de-duplication, consent and
attribution rules). Normalisation: `email_normalized = lower(trim(email))`; `phone_e164 = canonicalPhone(phone,
country)` (`shared/phone.ts:41`). Match order: e-mail, then phone; both matching different open leads → attach to the
e-mail match, set `review_flag`. Merge in one transaction (move requests and events, keep earliest `first_touch` /
`utm`, blank the loser, `merged_into_id`). Erasure / anonymisation share `leadService.erase(id, actor, kind)`. Daily
`platform:leads` job (in the trials job run) anonymises leads with `organization_id IS NULL AND last_activity_at <
now - LEAD_RETENTION_MONTHS`. Demand (`modules/lead/lead.demand.ts`, raw tagged SQL like 025's report repository):
counts per specialty, scaled score (G11). Funnel: counts of leads whose events reached each status in the period +
milestones of linked organisations (trial started = status change to trialing; first appointment = first appointment
row of the organisation via bypass count; activated = status change to active). CSV via `shared/csv.ts toCsv`
(formula guard). Progress notices: a one-click unsubscribe link needs a public route, which constitution VII reserves
for 029's `/api/public/*` family; in 028 each e-mail carries a "reply stop or contact support" line and the operator
records the withdrawal (spec FR-048 and MVP §26 G3 amended accordingly); 029 adds the link (backlog prompt note).

## R12 — Console and clinic UI (US2–US14)

**Decision**: `admin/` gains pages *Plans* (list + editor drawer), *Feature flags*, *Support sessions*,
*Announcements*, *Leads* (list, new, detail with timeline / requests / demos / merge / erase / convert), *Specialties*
(registry tree + editor + status dialog), *Body regions*, *Demand*, *Funnel*, *Settings* (passkey required); tenant
page tabs gain *Plan & limits* (plan change, overrides, usage bars), *Features* (module states + sources + overrides),
*Specialties* (inside Profile), *Support access* (sessions + *Start session*), and header actions *Extend trial* /
*Activate*; *My account* gains *Passkeys*. Navigation groups follow SUPER_ADMIN §3 (Operate / Commerce / Growth /
Platform). Clinic app: Login second step, factor set-up page, *My account → Security*, *Settings → Plan and usage*,
*Settings → Support access* (Owner), `/support-session` landing + banner, `NotInPlanNotice`, limit-refusal toast with
the upgrade hint (`ApiError.code === 'errors.plan_limit_reached'`), announcements in the bell and the critical
banner. Click counts (rules §6a): start a read-only session from the tenant page = 2 (Start → confirm with code);
extend trial = 2; activate = 2; add a lead = 2; erase = 2 + code.

## R13 — Platform permissions and routes

**Decision**: `config/platform-permissions.ts` gains `plans:read`, `plans:write`, `tenants:limits` (owner, finance),
`tenants:activate` (owner, finance), `tenants:trial` (owner, support, finance), `features:write` (owner),
`tenants:specialties` (owner, support), `registry:read` (all), `registry:write` (owner), `leads:read` (all),
`leads:write` (owner, support), `leads:erase` (owner), `leads:export` (owner), `demand:read` (all),
`announcements:write` (owner, support), `support:read_only` (owner, support), `support:full` (owner),
`staff:factor_reset` (owner, support), `settings:write` (owner); existing `tenants:plan` now guards `PUT
/tenants/:id/plan`. `tests/platform/routes.fixture.ts` lists every new route (survey §9) so the matrix replay and the
audit test cover them. Clinic catalogue (`config/permissions.ts`): `support_access` read / manage (Owner), `plan`
read (Owner, Admin) — `RESOURCE_MODULE` maps both to `core.admin`.

## R14 — Rollout and migrations

**Decision**: three migrations, in order: (1) `commerce_growth_enum` (new enums, enum values) — expand only;
(2) `commerce_growth` (new tables, organisation / user / patient columns, data steps: plans seed, Enterprise for
existing organisations, Dentistry primary, flags seed, `subscription_plan` copied into `organization_plan_changes` then
dropped — `-- rollback-safe:` the previous release never reads it after 027); (3) `row_level_security` (child
`organization_id` columns + backfill + `NOT NULL` + defaults + indexes, then `ENABLE` / `FORCE` / policies) — marked
`-- rollback-safe: additive columns; policies are dropped by the rollback script deploy/scripts/rls-off.sql`.
`deploy/compose.yaml` `migrate` service runs `roles.sql` (with `DATABASE_MIGRATION_URL`) before `migrate deploy`;
`docs/operations/deployment.md` documents role creation on a managed database and the `rls-off.sql` emergency script
(platform-owner decision, recorded in the incident runbook).

## Survey notes carried into tasks

- `effectivePermissions` is uncached and queried per request — entitlement intersection adds one Redis read.
- `bustStatus` is called only by `platform-tenant.service.changeStatus` — trial transitions must go through it.
- `usage.repository.compute` sums only documents for `storage_bytes` — images added (R3).
- `audit.middleware` never sets `impersonator_id`; only `platform-support.service.act` does — R6 extends the
  middleware.
- No WebAuthn / OTP library in `server/package.json` — R7 adds `@simplewebauthn/*` (Complexity Tracking).
- `Organization.voice_dictation_enabled` stays an organisation setting; the `dental.perio` entitlement gates the
  screen that uses it.

## Sources

AWS prescriptive guidance (RLS recommendations; pool model); Prisma client-extensions RLS example; Supabase RLS
performance; Bytebase "Postgres RLS footguns"; NIST SP 800-63B-4 and 800-63Bsup1; OWASP MFA Cheat Sheet; WorkOS
support impersonation; Microsoft Purview Customer Lockbox; RFC 8693; RFC 9110; RFC 9457; Stripe trial end behaviour;
HHS/ONC information-blocking guidance; Clyde & Co on KSA PDPL implementing regulations; CNIL prospect retention;
SimpleWebAuthn documentation. (Full titles and URLs in spec.md "Decisions".)
