# Quickstart: Identity and Memberships (035)

## Prerequisites

`docker compose up -d` (Postgres 5433, Redis). Server on the branch, migrated (`npm run prisma:deploy`), seeded
(`npm run seed`), `npm run db:roles`. Development: `DEV_QUICK_LOGIN=true` is not needed for these checks.

## Check the migration

```powershell
cd server
node dist/cli/identity-check.js            # before: counts, case clashes (must be none), orphans
npm run prisma:deploy
node dist/cli/identity-check.js            # after: one identity per staff row, ids equal, no orphan
```

Rollback rehearsal (test database only): `tests/migrations/identity-rollback.test.ts` applies
`prisma/rollback/20261022100000_identity_memberships.sql` and checks the previous shape.

## Scenarios

1. **Single clinic, nothing changes** — sign in as the seeded Owner: the dashboard opens, no chooser, no *Switch clinic*.
2. **A second clinic invites a known person** — create a second clinic (console *Clinics → New*), invite the seeded
   doctor's e-mail from it; the invitation page says *Sign in to join*; sign in with the existing password → the session
   opens in the second clinic.
3. **Last used, switch** — sign out, sign in again on the main address → the second clinic opens (last used); account
   menu *Switch clinic* → the first clinic opens in one click; every list shows only that clinic's records.
4. **Chooser** — clear the last-used clinic (`identity-check --clear-last <email>` in development, or a new identity with
   two memberships): sign in → the chooser lists both clinics; the choice expires after 5 minutes.
5. **One password** — change the password in clinic A → the session in clinic B (another browser) ends at its next
   request; the new password opens both.
6. **Shared factor** — an Owner of clinic A tries *Reset second factor* on the shared doctor → refused (platform support
   resets it); console *Staff search* shows the person once with both memberships → *Reset second factor* (step-up) →
   both clinics' audit logs show it.
7. **E-mail** — the shared doctor changes the sign-in e-mail from *My profile* (password) → both clinics show it; clinic
   A's Admin editing it → refused.
8. **Clinic address (034)** — on `<slug-of-B>.localhost` the doctor's membership in B opens directly (no hand-over).

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-23, after merging master with the 034 review) | server 435 files / 7 304 tests, 10 conditional skips (own test database, chunks with a recycled worker); clinic 275 files / 2 720 (1 existing skip); console 30 / 250; kit 30 / 210; site 12 / 65 — all green. Lint and typecheck clean in every workspace; server, clinic (bundle 259.6 / 267 KB) and console builds; migration safety and drift clean; `rls-check` clean as `clinic_app` |
| Walk (2026-10-23, `clinic_app` / `clinic_bypass` as in production) | 17/17 — invitation of a known person is a pending membership of the same identity; direct creation refused (409); accepted with the existing password (no new-password field); the last-used clinic opens; *Switch clinic* in two clicks; the Arabic chooser lists both clinics and opens the chosen one; a password change ends the other browser session and the new password works; a clinic Owner's shared-factor reset is refused (409 `factor_shared`); the console lists the person once with 2 clinics; Bright's own address opens that membership with no chooser or hand-over; no page errors. The first run, as the database owner, found `userRepository.findByEmail` relying on row-level security alone — fixed (the look-up names the clinic) |
