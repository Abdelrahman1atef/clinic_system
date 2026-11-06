# Tasks: Identity and Memberships (035)

**Input**: spec.md, plan.md, research.md (R1–R15), data-model.md, contracts/{auth-identity,console-identity}.md in
`specs/035-identity-memberships/`

## Phase 1: Setup

- [X] T001 MVP spec **v1.31** in `docs/mvp-specification-v1.md` (header; §6 User notes, *Identity* entity, rules 28–33,
  rule 25 / 27 notes; endpoints incl. `/auth/choose`, `/auth/switch`, `/auth/memberships`, `/users/me/sign-in-email`,
  `GET /api/public/invitations/:token`, `/platform/identities/:id/factor/reset`); `phases.md`; `specs/README.md` row 035
- [X] T002 Migration `server/prisma/migrations/20261022100000_identity_memberships/migration.sql` + `schema.prisma`:
  enum `IdentityStatus` (`active`, `inactive`); table `identities` (`id` UUID PK, `email` VARCHAR(255) NOT NULL,
  `password_hash` VARCHAR(255) NULL, `totp_secret` JSONB NULL, `totp_last_step` BIGINT NULL, `recovery_codes` JSONB NULL,
  `mfa_enrolled_at`, `status` default active, `last_login_at`, `last_membership_id` UUID NULL (no FK), `anonymised_at`,
  `created_at`, `updated_at`; UNIQUE index on `lower(email)`); copy every `users` row (id, lower(email), hash, factor
  columns, status inactive when the user is inactive or soft-deleted, last_login_at) — **RAISE** when two users share
  `lower(email)`; `users.identity_id` UUID NOT NULL DEFAULT gen_random_uuid() set to `id`, FK RESTRICT; unique
  `(organization_id, identity_id)` and `(organization_id, email)`; drop `users_email_key` with a `-- rollback-safe:`
  note; function `users_identity_fill()` SECURITY DEFINER + `BEFORE INSERT` trigger (research R13); `REVOKE ALL ON
  identities FROM clinic_app`, `GRANT … TO clinic_bypass`; `prisma/roles.sql` keeps identities out of clinic_app's
  default privileges; RLS-exempt list in `tests/architecture/rls*.test.ts` (+ `rls-check` CLI) gains `identities`
- [X] T003 Rollback `server/prisma/rollback/20261022100000_identity_memberships.sql` (refuse with a clear message when
  an e-mail now has two memberships; restore `users_email_key`; copy identity hash/factor back to the oldest membership;
  drop trigger, function, uniques, FK, column, table, enum) + `tests/migrations/identity-rollback.test.ts` (apply the
  migration's state on a scratch schema, roll back, shape and data equal)
- [X] T004 [P] Check CLI `server/src/cli/identity-check.ts` (+ `scripts/identity-check.ts` tsx wrapper): before — staff
  count, `lower(email)` clashes (fail), would-be identities; after — one identity per staff row with `identity.id =
  user.id` for migrated rows, no orphan identity, no staff row without identity; `--json`; refuses nothing destructive;
  `tests/cli/identity-check.test.ts`
- [X] T005 [P] Scripts that upserted by the global e-mail unique: `server/scripts/seed.ts`, `seed-report-demo.ts`,
  `perf-data.ts` → `organization_id_email` (research R14); remove `auth.repository.updatePasswordByEmail` and the
  uncalled `auth.service.resetUserPassword`; grep tests for `user.findUnique({ where: { email` and adapt

## Phase 2: Foundational

- [X] T006 `server/src/modules/identity/` — `identity.repository.ts` (bypass client; allow-listed in
  `tests/architecture/bypass-usage.test.ts`): `findByEmail` (lower), `findById`, `membershipsOf(identityId)` (with
  organisation name/name_ar/logo/slug/status and role slugs), `setPassword`, factor `read` / `claimStep` /
  `swapRecoveryCodes` / `enrol` / `setRecoveryCodes` / `clear`, `touchLastLogin`, `setLastMembership`, `changeEmail`
  (identity + every membership copy in one transaction), `anonymise`; `identity.service.ts` (`openable(memberships,
  now)` — membership active, identity active, organisation not deleted, cancelled only for Owners, suspended allowed
  read-only — `pickMembership(identity, { hostOrganizationId })` R5, `memberCount`); stub routes/controller/validator for
  the module rule; `config/modules.ts` count if the modules test needs it
- [X] T007 Auth on identities (`modules/auth`): `findUserByEmail` → identity look-up; lock-out keys `login:fail|lock:`
  by identity id (unknown e-mails unchanged — R11); `revokeIdentity(identityId)` = `revokeUser` for each membership;
  `changePassword`, `resetPassword`, `signInAfterPasswordSet`, set-password links write the identity and call
  `revokeIdentity`; `forgotPassword` by identity (mail to the identity e-mail); `emailInUse` → identity; `completeLogin`
  updates identity `last_login_at` + `last_membership_id` (and the membership's `last_login_at` copy)
- [X] T008 Second factor on the identity (`modules/mfa`): repository calls go through the identity service; `totpAad`
  stays `user:<identityId>:totp` (identity id = original user id, R2); `reset` refuses when the identity has another
  membership (409 `errors.factor_shared`, both locales); `cli/rewrap-secrets.ts` walks identities; tests
  `tests/mfa/*` adapted (factor fields on identities)
- [X] T009 `shared/tenant-tables.ts` User excluded columns + `totp_last_step`; `tenant-deletion.repository.anonymiseUser`
  clears the copied factor columns; `tenant-deletion.service.execute` anonymises an identity left without membership
  (identity service); `tests/tenant-deletion` case: a person in two clinics keeps the identity

## Phase 3: US4 — the migration keeps every account (P1)

- [X] T010 [US4] `tests/identity/migration-shape.test.ts`: after migrate — every user has an identity with the same id,
  e-mail and hash; a raw `INSERT INTO users` without identity_id gets an identity (trigger); an insert with a known
  e-mail fails; an insert with an existing identity_id adds a membership; `clinic_app` cannot `SELECT` identities
  (permission denied); sealed factor secrets still open (`totpAad` unchanged)

## Phase 4: US1 — one sign-in, chooser, switch (P1)

- [X] T011 [US1] `modules/auth/auth.choose.ts` (selection token: 32 bytes, sha256 key `auth:choose:<hash>`, 5 min,
  `{ identity_id, user_ids, factor_proven, origin }`, GETDEL); `loginUser` → identity → `pickMembership` → existing
  `signIn(user)` or `{ choose: { token, memberships } }`; the factor asked before the chooser when any offered membership
  requires it (`factor_proven`); `chooseMembership(token, user_id, meta)` (audit `auth.login`, `chosen: true`); `shared/session-response.ts` handles
  `choose` and `handoff`; host membership opens directly on its own address (034 `completeOrHandOver` R9)
- [X] T012 [US1] `switchMembership(session, user_id, meta)`: same identity, openable, not a support session (403
  `support_session_read_only`), revoke this browser's refresh token, sign in to the target (factor when required and not
  proven in this sign-in — session `method`), audit `auth.switch_out` / `auth.switch_in`; `GET /auth/memberships`;
  routes `POST /auth/choose` (public, `signinLimit`, same-site guard), `POST /auth/switch` (authenticated, same-site),
  `GET /auth/memberships`; validators; route inventories (`tests/architecture/routes-inventory`, auth-matrix PUBLIC,
  tenant-status READ_LIKE_WRITES for switch, audit registry entries)
- [X] T013 [P] [US1] Tests `tests/identity/login-chooser.test.ts` (single membership unchanged; last-used; chooser list
  and expiry/reuse; host clinic opens directly; factor rule), `tests/identity/switch.test.ts` (new pair, old refresh
  revoked, audit both sides, refused in support session, refused for another identity's membership),
  `tests/identity/isolation.test.ts` (one identity in clinic A and B: every clinic route of the isolation fixture with
  the A session never returns B rows; tokens before/after switch)
- [X] T014 [US1] Client: `api/auth.ts` (`isChoice`, `chooseMembership`, `switchMembership`, `memberships`);
  `components/auth/ClinicChooser.tsx` (cards: logo, name in the page language, roles, state; keyboard; expiry message);
  `pages/Login.tsx` choose step; `layout/UserMenu.tsx` *Switch clinic* (≥ 2 memberships; list in a small dialog; one
  click; full reload after switch); locales en/ar; tests `test/pages/Login.choose.test.tsx`,
  `test/layout/UserMenu.switch.test.tsx`

## Phase 5: US2 — inviting a person who already has an account (P1)

- [X] T015 [US2] `user.service.inviteUser`: e-mail already a member here → 409 `errors.email_taken`; known identity →
  pending membership (`invited`, `identity_id` set, seat held) + mail kind `invitation_existing` ("sign in to accept");
  `createUser` with a known identity → 409 `errors.identity_exists` (offer Invite); `user.invitation.ts` accept path for
  an existing identity: `{ token, password }` verifies the identity password (attempt slot + lock-out), factor
  `{ challenge }` when enrolled, then activates the membership and signs in; decline/expiry removes the pending
  membership only *(amended 2026-11-06, DOC-02: no decline or expiry removal exists, the invited row remains and holds a seat - `user.invitation.ts:8-15`, `limit.repository.ts:65-68`)*; `GET /api/public/invitations/:token` (rate-limited) `{ organization, existing_account }`; signup
  `sign_in_instead` via identity; platform `ownerEmailTaken` via identity
- [X] T016 [P] [US2] Tests `tests/identity/invitation-existing.test.ts` (pending membership, accept with password,
  wrong password counts, factor challenge, expiry keeps identity, already-member refused, create refused); update
  `tests/invitations/*` expectations for known e-mails
- [X] T017 [US2] Client `pages/AcceptInvitation.tsx` existing-account variant (*Sign in to join <clinic>*: password only,
  forgot-password link, factor step), `api/public.ts` `invitationInfo`; `components/users/InviteUserDialog` message for
  `identity_exists` / existing person; locales; `test/pages/AcceptInvitation.existing.test.tsx`

## Phase 6: US3 — one password, factor, lock-out (P1)

- [X] T018 [US3] Tests `tests/identity/shared-credentials.test.ts`: password change in A ends B's sessions and opens
  both with the new password; reset by link likewise; lock-out in A blocks B; same authenticator in both; Owner reset
  of a shared factor refused (409 `factor_shared`), single-membership reset works (rule 26 still applies)

## Phase 7: US5 — the person's sign-in e-mail (P2)

- [X] T019 [US5] `PUT /users/me/sign-in-email` `{ email, current_password }` (validator, attempt slot, identity
  `changeEmail`, notice to the old address — mail kind `sign_in_email_changed`, audit `user.sign_in_email` in every
  clinic of the person); `updateUser` e-mail change refused when the identity has another membership (409
  `errors.email_shared`), else identity + copy updated; client *My profile* sign-in e-mail card; locales; tests
  `tests/identity/email-change.test.ts`, client test

## Phase 8: US6 — console (P2)

- [X] T020 [US6] `platform-support` staff search grouped by identity (`{ identity, memberships }`), unlock by identity;
  `POST /platform/identities/:id/factor/reset` (`staff:factor_reset` — the permission of the existing per-membership
  reset — step-up, reason 3–300; the per-membership route refuses a shared identity with `factor_shared` too; platform audit `identity.factor_reset`; clinic audit `user.factor_reset` in each clinic, platform
  admin as impersonator); `tests/platform/routes.fixture.ts` + matrix + audit replay entries;
  `tests/identity/console.test.ts`; admin `pages/StaffSearch.tsx` grouped view + *Reset second factor* (BillingDialog-like
  reason dialog, step-up), `api/operations.ts`, locales, `test/StaffSearch.test.tsx`

## Phase 9: Polish

- [X] T021 Docs: `docs/operations/identity.md` (check → deploy → check, rollback, shared factor support), CLAUDE.md 035
  block, AGENTS.md identity invariants, `docs/status-report.md` hand-off + feature log, `docs/todo-later.md` owner items
  (multi-clinic policy per plan, sign-in e-mail policy, column clean-up migration, new clinic for an existing person),
  user-stories guide (EN/AR)
- [X] T022 Gate: server (own test DB, chunked runner), client / console / kit suites, lint, typecheck, builds, migration
  safety and drift, `rls-check`
- [X] T023 Headless walk (two clinics, one doctor: invite known e-mail → accept with password → last-used → switch →
  chooser → password change ends both → shared factor refused for an Owner → console reset; clinic address opens the
  host membership) recorded in quickstart.md
- [X] T024 Commit, `git merge --no-ff` into `master`, push both branches; memory notes

## Dependencies

T001–T005 → T006–T009 → US4 (T010) → US1 (T011–T014) → US2 (T015–T017) → US3 (T018) → US5 (T019) → US6 (T020) →
polish. T004 and T005 are parallel to T002–T003 after the schema shape is fixed.

## Parallel examples

- After T006: T008 (mfa) and T009 (deletion/export) touch different modules.
- US1: T013 (server tests) and T014 (client) after T011–T012.
- US2: T016 and T017 after T015.

## Implementation strategy

MVP = Phases 1–4 (migration + sign-in/chooser/switch): a second clinic can already hold the person once US2's
invitation lands; US3–US6 complete the rules. Each phase ends with its folder's tests green on the session's own test
database.
