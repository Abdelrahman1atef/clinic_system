# To do later (owner)

Open items after feature 028 (merged 2026-10-18). Tick a line when done; delete the file's finished sections when empty.
Source of detail: `docs/status-report.md` (028 section) and `specs/028-platform-commerce-growth/quickstart.md`.

## Before the next feature (decision)

- [ ] **Production observability — Loki choice.** Managed free tier or self-hosted Loki? (Needed before `/speckit-plan`; the
  `/speckit-specify` prompt is ready under "Next after 028 — production-observability" in `specs/README.md`.)

## Dev environment (your machine)

- [ ] Point `server/.env` `DATABASE_URL` at `clinic_app` (`postgresql://clinic_app:${DB_APP_PASSWORD}@…`), keep `DATABASE_BYPASS_URL`
  and `DATABASE_MIGRATION_URL`, define the `DB_*_PASSWORD` lines **above** the URLs, run `npm run db:roles`.
- [ ] Dev database `clinic_system` has not had the 028 migrations and has a stale checksum for
  `20261014100100_commerce_growth`: reset it (`prisma migrate reset`, wipes it) or repair by hand — then `npm run prisma:deploy`,
  `npm run db:roles`, `npm run seed`.
- [ ] Drop the throwaway database `clinic_system_dev028` when no longer needed
  (`docker exec clinic_postgres psql -U postgres -c "DROP DATABASE clinic_system_dev028"`).
- [ ] Fill `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `SUPPORT_EMAIL` in `server/.env` (the plan-limit message shows "contact support: —" while empty).

## Manual walks not done by the agent (quickstart)

- [ ] **Passkeys on a real device** — My account → Passkeys → add two, *Passkey required* on, sign in with a passkey, sign in with a
  code (recorded as recovery, e-mail received). The server side is verified with a software authenticator.
- [ ] **Support-session tab in the browser** — console → clinic → *Start session* → *Open* → clinic tab shows the banner, a save is
  refused, the Owner sees it on *Support access* and in the bell, the Owner ends it → the tab says "session ended".
  Also the full-access approval from the Owner's bell.
- [ ] **Clinic Owner second-factor screens** — QR, code, recovery codes, forgot-password → reset → code asked.
- [ ] **Messages cap with a real channel** — reminders on the clinic's own WhatsApp still go out (counted); the 110 % rule on the shared channel.
- [ ] **Playwright end-to-end run** — `cd e2e; npx playwright test` (needs the docker stack of built images; the new
  `support-session.spec.ts` and `entitlements.spec.ts` have never been run).
- [ ] Console in Arabic **and** English walk (plans, features, leads, announcements).

## Queued features (in order)

1. [ ] `production-observability` (Phase 8b) — after the Loki decision above.
2. [ ] Dark mode across the system (Phase 8c) — prompt in `specs/README.md`.
3. [ ] 029 public site (numbers of later SaaS features shift by one per feature added before them).

## Housekeeping

- [ ] **Re-enable GitHub Actions CI** — the `CI` workflow (`.github/workflows/ci.yml`) was disabled on GitHub on 2026-10-18 at the
  owner's request (and the run in progress cancelled). Turn it back on with `gh workflow enable CI` (or GitHub → Actions → CI →
  *Enable workflow*). The workflow file is unchanged; until re-enabled, run the checks locally before pushing.

- [ ] `MFA_ENFORCE_PRIVILEGED` is forced on in production — confirm the production env file sets the Owner/Admin second factor policy you want.
- [ ] Review the lead-retention default (`LEAD_RETENTION_MONTHS=24`) and trial lengths (`TRIAL_DAYS=14`, `TRIAL_GRACE_DAYS=7`) with the business owner before pilot.
