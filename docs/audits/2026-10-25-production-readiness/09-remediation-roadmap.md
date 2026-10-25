# 09 — Remediation roadmap (proposal — nothing here is implemented)

**Commit:** `75bdd10`. Effort bands: **S** ≤ ½ day, **M** 1–3 days, **L** 1–2 weeks (engineering time, excluding owner
lead times). Lanes follow `AGENTS.md` §0: almost every item touches H2–H7 and needs the owner's "go" (Lane 3).
Each wave ends with a **retest gate**; do not start the pilot until Wave 0 and Wave 1 gates are green.

## Wave 0 — pilot blockers (P0) and the smallest P1 set before the first real clinic

| # | Item | Fix (minimal) | Files | Tests to add / run | Acceptance | Effort | Lane |
|---|---|---|---|---|---|---|---|
| 0.1 | **BKP-01** backup image | `deploy/backup/Dockerfile.dockerignore` keeping `server/`; `deploy.sh` fails when `backup` is not running; build the backup image in the same pipeline as api/web | `deploy/backup/`, `deploy/scripts/deploy.sh`, `.github/workflows/ci.yml` | architecture test: every Dockerfile `COPY` source survives its ignore file; `docker compose -f deploy/compose.yaml build backup` | image builds; deploy stops on backup failure | S | 3 (H7) |
| 0.2 | **BKP-04** manifest snapshot | take counts from the dump itself (restore into a scratch DB and count) or dump with `--snapshot` from an exported snapshot in the same transaction | `deploy/backup/backup.sh`, `server/src/cli/verify-restore.ts` | rehearsal with writes between dump and manifest | verify passes on a busy database | S–M | 3 (H7) |
| 0.3 | **BKP-02** restore path | fix uploads path (`/uploads`), guard `restore.sh` against a non-empty target, create roles before restore, run `db:roles` + `rls-check` after restore; then drill K1 | `deploy/backup/restore.sh`, `docs/operations/backup-restore.md` | drill K1 on an isolated VM; record RTO/RPO | restored DB passes `rls-check` and `verify-restore`; app smoke test green | M + drill | 3 (H5/H7) |
| 0.4 | **LEG-01** legal approvals | — | — | — | `10` §1 L-1, L-2, L-4 signed | owner lead time | owner |
| 0.5 | **OPS-04** keys | — | — | test both keys during K1 | `10` S-1, S-2 signed | owner | owner |
| 0.6 | **OPS-02 / OPS-03 / BKP-03** backup storage | Object Lock/versioning bucket, write-only credentials (retention by provider lifecycle, drop `rclone delete`), rclone `crypt` for documents | `backup.sh`, `backup-restore.md`, `deployment.md` | drill: deletion with server credentials refused; documents unreadable at the provider | `10` S-3, S-4 signed | S + owner | 3 (H5/H7) |
| 0.7 | **OPS-01** monitoring minimum | external uptime monitor, backup dead-man switch (make `BACKUP_HEARTBEAT_URL` required in production), on-call named | `config/env.ts`, `deploy/env.production.example` | env-production test; drill K2 | page received on a phone | S + owner | 3 (H7) |
| 0.8 | **SEC-01** body-parser | upgrade Express/body-parser (non-major), re-run `npm audit --omit=dev` | `server/package*.json` | full server gate | 0 high advisories in production deps | S | 3 (H7) |
| 0.9 | **CLN-02** tooth notation | use `toothLabelOf(labelMode)` on every raw display; label the notation on prints (CLN-06) | `client/src/pages/TreatmentPlan.tsx`, `components/treatment-plans/EncounterPlansCard.tsx`, `components/encounters/VisitSummaryCard.tsx`, `ProcedureDialog.tsx`, `pages/PerioExam.tsx`, reports | Vitest per screen in FDI + Palmer; a grep-style architecture test refusing `tooth_number}` interpolation outside `toothLabel` | clinician signs C-1 | S–M | 1–2 |
| 0.10 | **CLN-01** medical notes | show `medical_notes` in the hub header/alerts and the visit page (with clinician wording) | client hub, visit components | Vitest; import → visible | clinician signs C-2 | S | 2 |
| 0.11 | **DOC-01** runbooks | fix the 10 P1 runbook drift items (env order, bootstrap file, identity-check role, incident SQL, rollback claims, e2e on prod checkout) | `docs/operations/*.md`, `cli/identity-check.ts` (bypass client) | — | a second person follows `deployment.md` end to end on staging | S–M | 1 (docs) + 3 (CLI) |
| 0.12 | **REL-01 (pilot form)** | record deploy SHA + image digests; run the full AGENTS.md §3 gate on that SHA and attach logs; one green E2E run on staging (TST-01) | — | `e2e` suite | logs attached to the release record | M | owner + eng |
| 0.13 | Pilot mitigations (no code) | no *display* call mode (TEN-01); no marketing campaigns (MSG-01); no platform tax invoices (FIN-03); Saudi pilot clinic only (FIN-04) | — | — | recorded in `10` | — | owner |

**Retest gate 0:** server suite (one file per process), client/admin/landing/kit gates, `npm audit --omit=dev`,
backup image build, local rehearsal (`06` §4.4) **and** drill K1 on an isolated VM, alert drill K2, E2E on staging,
manual UAT of `05` §6 for the receptionist, doctor, assistant, accountant and Owner in Arabic and English.

## Wave 1 — remaining P1 (before public launch; some before scaling the pilot)

| # | Item | Fix | Files | Tests | Effort | Lane |
|---|---|---|---|---|---|---|
| 1.1 | **TEN-01** hall display | per-branch display token accepted only by `GET /appointments/calls`, revocable, no refresh | `modules/appointment`, auth middleware, `client/src/pages/WaitingDisplay.tsx` | `waiting-room/display-scope.test.ts` | M | 3 (H2) |
| 1.2 | **MSG-01 / MSG-02** webhooks | show the webhook URL and require `app_secret` for manual numbers; enable the shared webhook for Embedded Signup without a platform shared number | `modules/channel`, `modules/webhook`, `config/env.ts`, console channel UI | signature-routing tests; real-phone STOP walk | M | 3 (H6) |
| 1.3 | **FIN-01 / FIN-02** double charge | settle payment and invoice in one transaction; resume upgrades by idempotency key; reconciliation sweep using `succeededPaymentsOf` | `modules/subscription`, `modules/billing-webhook` | forced-interleaving tests (crash between writes; timeout then retry) | M | 3 (H4) |
| 1.4 | **FIN-03** e-invoicing in production | refuse `EINVOICE_PROVIDER=sandbox` and placeholder `SELLER_*` when `APP_ENV=production` unless an explicit pilot flag; watermark sandbox PDFs | `config/env.ts`, `shared/einvoicing`, `reports/PlatformInvoiceReport.tsx` | env-production tests | S | 3 (H4/H6) |
| 1.5 | **FIN-04** 3-decimal currencies | either restrict sign-up countries, or move money to minor units per ISO 4217 exponent (schema `Decimal(14,3)`, validators, math, formatting, parity fixtures) | `prisma/schema.prisma`, `shared/{money,billing-math,validation}.ts`, client mirrors | parity fixtures per currency | S (restrict) / L (support) | 3 (H1/H4/H5) |
| 1.6 | **REL-01** CI | re-enable CI (or self-hosted runner), pin actions by SHA, top-level `permissions: read-all`, `publish` needs every job incl. `backup-restore`, deploy only digests that CI published | `.github/workflows/ci.yml`, `deploy/scripts/deploy.sh` | CI green on the release SHA | M | 3 (H7) |
| 1.7 | **TST-01** E2E depth | assert steps 7/10/21–23, un-skip 14; add journeys for payment-first, waiting room/call/hall, walk-in, derm, multi-clinic, MFA, sign-up | `e2e/*.spec.ts` | E2E in CI | M–L | 2 |
| 1.8 | **OPS-01 (full)** | Grafana rules for backup failure, disk, certificates, readiness, queue backlog; second contact point | `deploy/observability/**` | `architecture/alert-rules.test.ts`, drill K2 | M | 3 (H7) |

**Retest gate 1:** gate 0 + CI green on the release SHA + E2E new journeys + K2 + subscription race tests.

## Wave 2 — P2 (hardening; schedule by risk)

| Group | Items | Notes |
|---|---|---|
| Auth / sessions | SEC-02 (Owner-only `domains`/`organization` write), SEC-03 (JSON-only + same-site on reset-password and factor routes), SEC-04 (invited memberships), SEC-05 (idle/absolute timeout), SEC-12 (support deny list), SEC-13 (refusals by `NODE_ENV` too) | all H2/H3/H6 |
| Tenancy | SEC-07 (REVOKE platform tables from `clinic_app`), SEC-08 (split env files per container), TEN-02 (branch boundary — owner decision), TEN-03 (route-sweep isolation test and the nine other proposed tests), TEN-04 (AUD-14 remainder — make the detector fail in tests) | H3/H7 |
| Audit trail | AUDT-01 (registry completeness test like `auth-matrix`, provider schedule, synchronous/transactional audit for clinical writes), AUDT-02 | H6 |
| Clinical | CLN-03 (W-05 date rule — owner decision), CLN-04 (version checks on clinical writes; conditional encounter writes), CLN-05, CLN-06, CLN-08, CLN-09, CLN-10, CLN-11, CLN-12, CLN-13, CLN-14 | several need H1 spec amendments |
| Money | FIN-05 (discounts on prints), FIN-06 (line-edit rules), FIN-07, FIN-08 (reconciliation sweep), FIN-09 (amount/currency check), FIN-10 (gateway port completeness before D7), FIN-11, FIN-12 (A8-2 rule), FIN-13 (payment idempotency key), FIN-14, FIN-15 | H4 |
| Messaging | MSG-03 (expiry/window re-check in the worker), MSG-04 (refuse `log` in production), MSG-05, MSG-06, MSG-07, MSG-08, MSG-09 | H6 + provider |
| Release / ops | BKP-05, REL-02 (readiness wait + real revert + fatal pull + pre-migration backup), REL-03 (enum guard, full-history mode on master), OPS-05 (route webhooks/health independently of readiness), OPS-06, OPS-07, OPS-08, OPS-09 (load test + SLOs), OPS-10 | H7 |
| Supply chain | SEC-06 (mask path tokens in Caddy logs / move to POST), SEC-09, SEC-10 (SBOM, image scan, digest pins, non-root Caddy/backup), SEC-11 (nodemailer ≥ 10.1.4, Sentry 10+/11) | H6/H7 |
| Docs | DOC-02 — the 63 P2 drift items in `01` §4 | Lane 1 |

**Retest gate 2:** full gates + the new isolation/route-sweep, audit-completeness and race tests; a fresh audit pass on
the changed areas.

## Wave 3 — P3 (backlog)

The 92 P3 items in `08` and the 186 P3 drift items in `01`, grouped by module so each can be a Lane-1/2 task.

## Dependencies

- 0.3 depends on 0.1 and 0.2; 0.5 and 0.6 must exist before K1 is meaningful.
- 1.6 (CI) unblocks the automatic forms of 0.12 and 1.7.
- 1.3 must land before any real gateway (F-1).
- 1.5 (support) needs an owner decision (F-6) and an H1 spec amendment.
- TEN-02 and CLN-03/12/14 need owner decisions before any code.
