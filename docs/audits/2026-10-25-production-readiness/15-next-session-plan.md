# 15 — Next-session plan: Wave 0 (pilot blockers)

**Saved:** 2026-10-26 at the owner's request ("save as plan to start it in new session").
**Source:** this audit of `75bdd10` — decision `00`, findings `08`, roadmap `09` (Wave 0), sign-offs `10`.
**Goal:** move Track A from **pilot NO-GO** to **CONDITIONAL GO**. Wave 1 (public launch) is out of scope for this plan.

## 0. Start of the session (10 minutes)

1. Read, in order: `00-executive-decision.md`, `08-findings-register.md` (P0 + P1 sections), `09-remediation-roadmap.md`
   (Wave 0), this file. Check `docs/agents/claude-queue.md` (this plan is its Open entry).
2. `git fetch origin && git status` — the audit folder and `docs/clinic_production_readiness_agent_prompt.md` are
   **untracked on branch `042-production-readiness-audit`**. Ask the owner once: commit the audit folder to `master`
   (docs-only) before starting? (Recommended: yes, so the fixes can cite it.)
3. Branch for the engineering work from the latest `origin/master`: `043-pilot-blockers` (Spec Kit flow by hand per
   AGENTS.md §4 — spec → plan → tasks → implement). Every item below touches AGENTS.md Lane 3 (H5/H6/H7, CLN items
   H1 where noted): build and test on the branch, report, and **merge only after the owner says "merge"**.
4. Test environment (lesson from the audit): the development roles' passwords differ, so run server Jest on
   **disposable containers** — `docker run -d --name clinic_audit_pg -e POSTGRES_PASSWORD=<random> -p 5434:5432
   postgres:15-alpine` and `docker run -d --name clinic_audit_redis -p 6379:6379 redis:7-alpine` (the dev
   `clinic_redis` must be stopped), `DATABASE_URL=postgresql://postgres:<pw>@localhost:5434/clinic_system_audit_test`,
   `REDIS_DB=7`. One Jest process per file for the touched folders; on low RAM a hook timeout is memory — re-run the
   file alone with `--testTimeout=60000`. In Git Bash use `MSYS_NO_PATHCONV=1` for `docker exec … /tmp/…`.

## 1. Engineering tasks (in this order)

| # | Finding | Change | Files | Test first (red → green) | Done when |
|---|---|---|---|---|---|
| 1 | **BKP-01** (P0) backup image unbuildable | Add `deploy/backup/Dockerfile.dockerignore` (BuildKit per-Dockerfile ignore) that keeps `server/` but drops `node_modules`, `dist`, `.git`, `.env*`, archives; `deploy.sh` aborts the release when `backup` is not running after `up -d` (no more warning-only) | `deploy/backup/Dockerfile.dockerignore` (new), `deploy/scripts/deploy.sh:103-105` | new `server/tests/architecture/docker-context.test.ts`: for each Dockerfile, every `COPY` source survives the ignore file that applies to it (fails today on `deploy/backup/Dockerfile`) | `docker compose -f deploy/compose.yaml build backup` exits 0 |
| 2 | **BKP-04** manifest from another snapshot | Make counts and dump consistent: export a snapshot in a `REPEATABLE READ` psql session (`SELECT pg_export_snapshot()`), take the manifest counts in that session, run `pg_dump --snapshot=<id>` while it stays open | `deploy/backup/backup.sh:32-53` | rehearsal with an insert between dump and manifest → verify still OK (fails today) | `verify-restore` OK on a database written to during the backup |
| 3 | **BKP-02** restore path | `restore.sh`: refuse a non-empty target unless `--force`; run `db-roles` on the target **before** `pg_restore` (or `--no-privileges` + `db-roles` after); keep the restoring role = owner, not `clinic_bypass`; run `rls-check` as `clinic_app` after `verify-restore`; verify reads documents from `/uploads` in the backup container; document the copy-back of `files/` | `deploy/backup/restore.sh`, `server/src/cli/verify-restore.ts` (storage root option), `docs/operations/backup-restore.md` | move the audit rehearsal (`evidence/runs/rehearsal/*`, scripts described in `06` §4.4) into a repeatable `deploy/backup/rehearse-local.sh`; it must pass on a **brand-new cluster** (fails today: `pg_restore` exit 1, 111 role errors) | rehearsal green end to end; then the owner runs drill K1 (`06` §4.5) |
| 4 | **SEC-01** body-parser high advisory | `npm update express body-parser` (non-major) in `server/`; also `nodemailer` ≥ 10.1.4 (SEC-11, cheap) | `server/package.json`, `server/package-lock.json` | `npm audit --omit=dev` in `server/` shows 0 high | 0 high; full server gate green |
| 5 | **CLN-02** raw tooth numbers | Render every stored tooth number through the notation-aware label (`toothLabel` / `labelMode`) and name the notation on prints | `client/src/pages/TreatmentPlan.tsx:437`, `components/treatment-plans/EncounterPlansCard.tsx:71`, `components/encounters/VisitSummaryCard.tsx:143`, `components/encounters/ProcedureDialog.tsx:154,160`, `pages/PerioExam.tsx:61`, reports | Vitest per screen in FDI and Palmer (e.g. stored 18 shows "37"/"7⌐" not "#18"); a client architecture test refusing raw `tooth_number}` interpolation outside the label helper | clinician signs `10` C-1 |
| 6 | **CLN-01** imported medical notes hidden | Show `patients.medical_notes` in the patient hub header/alerts and on the visit page (wording reviewed by the clinician; H1 if §7 does not already describe where it shows — check first) | client hub header, visit page components, `client/src/api/patients.ts` | Vitest: a patient with medical notes shows them in the hub and the visit | clinician signs `10` C-2 |
| 7 | **DOC-01** runbook P1 drift | Fix the 10 P1 items: required production variables before the first deploy (`deployment.md` §6/§7b order); bootstrap password file inside the container; `identity-check` through the bypass/owner client (code) and the runbook; incident SQL as bypass/owner; "rollback never needs a restore" and "failed deploy causes no outage" corrected; e2e never on a production checkout; `rls-check` "must exit 0" wording | `docs/operations/{deployment,identity,incident-response,release-rollback,go-live-checklist,backup-restore}.md`, `docs/owner-actions.md:29`, `server/src/cli/identity-check.ts:64` | `tests/cli/identity-check` (new case: runs as bypass, sees identities) | a second person can follow `deployment.md` end to end on staging |
| 8 | **OPS-01** (code part) | `BACKUP_HEARTBEAT_URL` required when `APP_ENV=production`; add Grafana rules for `backup_failed`, disk usage, readiness 503 | `server/src/config/env.ts` (production block), `deploy/env.production.example`, `deploy/observability/grafana/provisioning/alerting/rules.yaml` | `tests/config/env-production.test.ts` case; `tests/architecture/alert-rules.test.ts` | env test green; drill K2 by the owner |
| 9 | **REL-01** (pilot form) | Release record: SHA, image digests, full AGENTS.md §3 gate log + `npm audit --omit=dev` + `docker compose build` (api, web, backup) + one Playwright run on staging (TST-01) | `docs/status-report.md` | — | logs attached to the release record |

After 1–9: the full local gate (AGENTS.md §3), `node scripts/check-migration-safety.mjs --base 75bdd10`, the
rehearsal, a short report (AGENTS.md §4 format), then the owner's "merge".

## 2. Owner items in parallel (cannot be done by an agent) — `10-owner-signoffs.md`

- **L-1, L-2, L-4** counsel: legal basis + DPA with the pilot clinic, hosting **and backup** region (D3), retention
  schedule (D10).
- **S-1, S-2** offline age key pair with two custodians; separate encrypted copy of the platform master key.
- **S-3, S-4** backup bucket with Object Lock / versioning and write-only credentials; rclone `crypt` remote for
  documents (or a written AUD-10 decision).
- **S-6** external uptime monitor on `/health/ready`, backup dead-man switch, named on-call person; drill K2.
- **P-4** SMTP relay (`SMTP_HOST`) so resets and invitations are not silently dropped.
- **Pilot limits** (record in `10`): one Saudi clinic in SAR; no hall *display* call mode; no marketing campaigns; no
  platform tax invoices.
- **C-1…C-7** clinician sign-offs for the pilot (notation, alerts/medical notes, catalogue, W-05 decision).
- **S-5 / K1** restore drill on an isolated VM with the key holder after tasks 1–3 land.

## 3. Exit criteria for Wave 0 (retest gate 0)

Server suite (one file per process) and client/admin/landing/kit gates green; `npm audit --omit=dev` 0 high; backup
image builds and `deploy.sh` fails without it; the local rehearsal passes on a brand-new cluster; drill K1 and K2
recorded; one green Playwright run on staging; UAT of `05` §6 for the pilot roles in Arabic and English; sign-offs
L-1, L-2, L-4, S-1…S-6, C-1, C-2 dated and signed. Then update `00` to **CONDITIONAL GO** with the evidence links.

## 4. Not in this plan (Wave 1+, before public launch)

TEN-01 display-only hall token, MSG-01/02 webhooks, FIN-01/02 subscription double-charge, FIN-03 e-invoicing refusal,
FIN-04 3-decimal currencies, CI re-enable, E2E depth, full alerting — `09` Wave 1; P2/P3 — `09` Waves 2–3.
