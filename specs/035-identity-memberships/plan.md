# Implementation Plan: Identity and Memberships

**Branch**: `035-identity-memberships` | **Date**: 2026-10-22 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/035-identity-memberships/spec.md`

## Summary

Let one person work in several clinics with one sign-in: a platform-level **identity** (e-mail, password, second factor,
lock-out, last-used membership) and today's staff row as a **membership** in one clinic (roles, branch, status, staff
fields, preferences, seat). Sign-in proves the identity, then opens the only openable membership, the one of the clinic
address in use (034), the last-used one, or a 5-minute single-use chooser; *Switch clinic* issues a new session for
another membership and ends the current one on this browser. Password changes end every membership's sessions; a shared
factor is reset only by the platform owner; inviting a known e-mail creates a pending membership accepted by signing in.
The migration copies every staff row into an identity with the same id (sealed factor secrets stay valid), ships a check
tool and a tested rollback. MVP spec amendment **v1.31** (§6 Identity entity, rules 28–33, endpoints).

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; React 19 + Vite client and console)
**Primary Dependencies**: existing only — Express, Prisma, ioredis, bcrypt, the 028 secret-box; no new package
**Storage**: PostgreSQL (new `identities` table, platform-level, outside row-level security; `users.identity_id`),
Redis (chooser tokens, identity lock-out keys)
**Testing**: Jest + Supertest on an own test database per session (chunked runner on this machine); Vitest + RTL (client,
console); migration + rollback replay test; headless walk with two clinics
**Target Platform**: API container behind Caddy; clinic app on the main host and clinic addresses (034)
**Performance Goals**: sign-in adds at most one indexed identity look-up and one memberships query (< 20 ms p95 on the
pilot dataset); migration of 10,000 staff rows < 10 s in one transaction
**Constraints**: sessions, tokens, RLS context and audit actor stay per membership (no change to `authenticate`); the
identity is read only through the allow-listed bypass client; no enumeration signal added (unknown e-mails keep today's
timing and answers); every string EN/AR; reversible deploy (old columns kept unread)
**Scale/Scope**: 1 migration + rollback SQL + check CLI, 1 new server module (`identity`), changes in auth / mfa / user /
invitation / signup / platform-tenant / tenant-deletion / CLIs, 3 client flows (chooser, switch, accept-as-existing,
sign-in e-mail), console staff search + factor reset

## Constitution Check

| Principle | Status |
|---|---|
| Spec-driven (spec, clarify, plan, tasks, analyze; MVP spec v1.31 before code) | ✅ |
| Bilingual (all strings EN/AR, RTL logical utilities) | ✅ |
| Design system (kit components only, tokens) | ✅ |
| API envelope (`utils/response.ts`; sign-in answers through `sendSignInResult`) | ✅ |
| Layering (validators on writes; Prisma only in repositories; bypass only in allow-listed identity/auth repositories) | ✅ |
| Security (no cross-clinic token; chooser single use + 5 min + bound to the identity; lock-out per person; shared factor reset only by the platform owner with step-up; no new enumeration signal) | ✅ |
| Audit (chooser sign-in, switch in both clinics, invitation acceptance, e-mail change and factor reset in every clinic of the person; platform audit for console actions) | ✅ |
| Tenancy (RLS unchanged for clinic tables; two-clinic isolation tests with one identity across every clinic route) | ✅ |
| Tests first-class (server, client, console, migration + rollback replay, architecture inventories, walk) | ✅ |

**Post-design re-check**: ✅ — `identities` is the only new table; it holds no clinic data (R3), so the RLS rule "every
table carrying clinic data" is not affected; the bypass allow-list grows by one repository file (identity), justified in
Complexity Tracking.

## Project Structure

From the code survey (2026-10-22; line references in research R13–R15):

```text
server/prisma/migrations/20261022100000_identity_memberships/   identities table + IdentityStatus enum, copy, users.identity_id
                                                                 (default + BEFORE INSERT trigger, SECURITY DEFINER), FK,
                                                                 @@unique(organization_id, email), drop users_email_key
                                                                 (-- rollback-safe), REVOKE identities FROM clinic_app
server/prisma/rollback/20261022100000_identity_memberships.sql  rollback (restores users_email_key; refuses if an e-mail now has
                                                                 two memberships)
server/prisma/roles.sql                                          identities granted to clinic_bypass only
server/src/modules/identity/{identity.repository.ts (bypass), identity.service.ts, identity.constants.ts,
                             identity.routes.ts / controller / validator (stubs for the module rule)}
                             findByEmail, byId, membershipsOf (openable), setPassword, factor read/claim/swap/enrol/clear,
                             touchLastLogin / setLastMembership, changeEmail (identity + copies), anonymiseIfOrphan
server/src/modules/auth/{auth.repository.ts (identity look-up; lock-out keys by identity; remove updatePasswordByEmail),
                         auth.service.ts (loginUser → identity → pickMembership → signIn; chooseMembership; switchMembership;
                         revokeIdentity; changePassword / resetPassword / signInAfterPasswordSet on the identity;
                         emailInUse → identity; remove resetUserPassword), auth.choose.ts (selection tokens),
                         auth.controller.ts / routes / validator (choose, switch, memberships), auth.constants.ts}
server/src/modules/mfa/{mfa.repository.ts → identity service for the factor, mfa.service.ts (identity-level factor;
                        reset refuses a shared factor — errors.factor_shared), mfa.controller.ts}
server/src/modules/user/{user.service.ts (createUser: identity_exists; updateUser: email_shared + identity e-mail sync;
                         inviteUser: pending membership for a known identity), user.invitation.ts, user.controller.ts /
                         routes / validator (PUT /users/me/sign-in-email), user.repository.ts}
server/src/modules/public (GET /api/public/invitations/:token), shared/session-response.ts (choose + handoff answers)
server/src/modules/signup/signup.service.ts (identity look-up), platform-tenant (ownerEmailTaken → identity; provision
  passes through the trigger), platform-support (staff search grouped by identity; unlock by identity; identity factor
  reset route), tenant-deletion (anonymise membership + orphan identity), tenant-tables (User excluded columns)
server/src/cli/{identity-check.ts, rewrap-secrets.ts (identities), demo-clinic.ts / bootstrap.ts (unchanged — trigger)}
server/scripts/{seed.ts, seed-report-demo.ts, perf-data.ts} upsert by organization_id_email
client/src/{api/auth.ts (choose, switch, memberships), pages/Login.tsx (+ ChooseClinic step), components/auth/
  ClinicChooser.tsx, layout/UserMenu.tsx (Switch clinic), pages/AcceptInvitation.tsx (existing-account variant),
  pages/MyProfile (sign-in e-mail card), locales}
admin/src/{pages/StaffSearch.tsx (grouped by person, Reset second factor), api/operations.ts, locales}
server/tests/identity/*  (migration shape, login + chooser, switch, isolation with one identity in two clinics, password
  and factor shared, lock-out per identity, invitation of a known e-mail, e-mail change, deletion keeps the identity,
  privileges: clinic_app cannot read identities); tests/migrations/identity-rollback.test.ts; platform fixture + matrix,
  rbac / auth-matrix / tenant-status inventories for the new routes
docs/operations/identity.md (migration runbook: check → deploy → check; rollback; support: shared factor reset)
```

## Phases

See [tasks.md](tasks.md): setup (migration, rollback, check CLI, spec v1.31 done) → foundational (identity module,
auth repository on identities, revokeIdentity, lock-out keys) → US4 migration proof → US1 sign-in, chooser, switch →
US2 invitations of known e-mails → US3 one password / factor / lock-out → US5 sign-in e-mail → US6 console → polish
(docs, gate, walk, merge).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| A table outside row-level security (`identities`) | Sign-in finds the person before any organisation is known, and a person spans organisations | Putting the identity under RLS would need a bypass for every sign-in anyway and would split one person per clinic again |
| One more bypass-client file (`identity.repository.ts`) | The identity is platform-level data | Reading identities with the application client is impossible without an organisation context |
| Old sign-in columns kept on `users` | Reversible deploy: the rollback restores the previous shape without copying secrets back | Dropping them now makes the rollback lossy |
