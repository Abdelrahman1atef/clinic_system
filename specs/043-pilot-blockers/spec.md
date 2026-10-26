# Feature Specification: Pilot Blockers (Wave 0 of the 2026-10-25 readiness audit)

**Feature Branch**: `043-pilot-blockers`

**Created**: 2026-10-26

**Status**: Implemented and merged 2026-10-26 (f59e103) on the owner's go (AGENTS.md Lane 3: H5 backups, H6 logging and
alerts, H7 deploy and dependencies, H1 for the medical-notes display)

**Input**: Owner, 2026-10-26: "save as plan to start it in new session" — the plan is
`docs/audits/2026-10-25-production-readiness/15-next-session-plan.md` (§1 tasks 1–9). Implements MVP §3 O8 (backups and
restore), O9 (releases), O10 (dependency audit), §3 *Observability* (alerting minimum), §7 rule 7 (alerts on the patient
profile — amended in v1.41 for medical notes), §10 rule 7 / v1.2 Palmer display (one notation everywhere teeth are shown);
covers phases.md: *Phase 6 — Pilot readiness, audit 2026-10-25 Wave 0 (043)*. Findings: BKP-01, BKP-02, BKP-04, SEC-01
(+ SEC-11 nodemailer, SEC-09 partial), CLN-02 (+ CLN-06 for prints), CLN-01, DOC-01, OPS-01 (code part), REL-01 (pilot
form).

## Background

The 2026-10-25 production readiness audit (`docs/audits/2026-10-25-production-readiness/`) gave the controlled pilot a
**NO-GO**: the backup image could not be built (so no backup ever ran), no restore had been proven since row-level security,
and three P1 items put patients at risk (raw tooth numbers next to notation-aware labels, imported medical notes never
shown, a high advisory in a production dependency). This feature fixes the engineering part of Wave 0. The owner items of
Wave 0 (legal approval, key custody, backup bucket, uptime monitor, SMTP, drills K1/K2, clinician sign-offs) are recorded in
`10-owner-signoffs.md` and are not code.

## User Scenarios & Testing

### User Story 1 — Backups run and a restore is proven (Priority: P1) — BKP-01, BKP-04, BKP-02

The operator deploys a release and the hourly backup runs; when a server is lost, a backup is restored into a brand-new
database server and checked before anyone uses it.

**Acceptance Scenarios**:

1. **Given** the repository at this branch, **When** `docker compose -f deploy/compose.yaml build backup` runs, **Then** it
   succeeds and no `.env` file, upload folder or archive reaches the image.
2. **Given** a deploy, **When** the backup image does not build or the backup service is not running, **Then** `deploy.sh`
   stops with an error before the new API replaces the old one (never a warning and "deploy complete").
3. **Given** a clinic that writes rows while the backup runs, **When** the backup is restored and verified, **Then**
   `verify-restore` matches every table (the manifest counts come from the same snapshot as the dump).
4. **Given** an encrypted backup and a new database server with no application roles, **When** `restore.sh` runs as the
   database owner, **Then** it restores without role errors, re-creates `clinic_app` / `clinic_bypass`, passes `rls-check`
   as `clinic_app` and `verify-restore` (rows, migrations, documents copied back from the backup's `files/`).
5. **Given** a target database that has tables, **When** `restore.sh` runs without `--force`, **Then** it refuses and
   restores nothing; **Given** the database the server runs on, **Then** it refuses even with `--force`; **Given** the
   `clinic_app` or `clinic_bypass` role as the restoring role, **Then** it refuses.
6. `deploy/backup/rehearse-local.sh` runs scenarios 1, 3, 4 and 5 on disposable containers and passes.

### User Story 2 — No high advisory in production dependencies (Priority: P1) — SEC-01, SEC-11

**Acceptance**: `npm audit --omit=dev` in `server/` reports 0 high and 0 critical (body-parser ≥ 2.4.0 through Express
5.3.0, multer ≥ 2.5.0, nodemailer ≥ 10.1.4); the full server gate stays green.

### User Story 3 — One tooth notation everywhere (Priority: P1) — CLN-02, CLN-06

A dentist who reads teeth in FDI (or Palmer) sees every tooth in that notation: the plan's items, the visit's open plan
items and its procedures, the plan list in the procedure dialog, the open findings on the hub, the invoice lines, the perio
assessment line and the printed perio report — never the stored Universal number. Printed records that show teeth name the
notation.

**Acceptance**: with the preference set to FDI, a plan item stored on tooth 18 reads "37" (Palmer "┌7"… per §10), never
"#18"; deciduous teeth read in letters (Universal) or 51–85 (FDI); a client architecture test refuses a raw
`tooth_number` interpolation outside the label helper.

### User Story 4 — Medical notes are seen (Priority: P1) — CLN-01

Imported (or typed) medical notes — e.g. "on warfarin", "pacemaker" — appear as an alert wherever the patient's allergies
show: the hub's pinned header and Overview alerts, the pinned patient strip of the visit and the other clinical pages; staff
can read and edit them in the patient form.

**Acceptance**: a patient with medical notes shows a *Medical notes* alert in the hub and on the visit page; the text is
shown in full on demand; a patient without notes shows nothing new.

### User Story 5 — Operator runbooks that work, and the alerting minimum (Priority: P1) — DOC-01, OPS-01, REL-01

**Acceptance**: the 10 P1 runbook defects of `01`/`08` DOC-01 are corrected; `identity-check` reads identities through the
bypass (owner) connection; production refuses to start without `BACKUP_HEARTBEAT_URL`; Grafana carries rules for a failed
backup, disk usage and readiness failures; the release record names the SHA, image digests and the gate log.

### Edge Cases

- A backup run whose `pg_dump` fails inside the snapshot session → `backup_failed` with reason `pg_dump`, no upload, no
  heartbeat (as before).
- `restore.sh` with `STORAGE_DRIVER=s3` checks documents in the bucket, not `--files` (unchanged behaviour of the driver).
- A tooth number that is not a tooth (bad data) is shown as stored.
- Medical notes longer than a line: the chip shows the label, the full text opens in the alert's popover.

## Requirements

### Functional Requirements

- **FR-001** (O8, BKP-01): the backup image builds from the repository root; a per-Dockerfile ignore file
  (`deploy/backup/Dockerfile.dockerignore`) is an allow-list of what the Dockerfile copies; every ignore file keeps `.env`
  files out of every copied folder. Test: `tests/architecture/docker-context.test.ts`.
- **FR-002** (O8/O9, BKP-01, BKP-05): `deploy.sh` builds the backup image before migrating and aborts on failure; starts the
  backup service before the new API and aborts when it is not running.
- **FR-003** (O8, BKP-04): `backup.sh` exports a repeatable-read snapshot, dumps it with `pg_dump --snapshot` and counts the
  manifest in the same transaction.
- **FR-004** (O8, BKP-02): `restore.sh` refuses a non-empty target without `--force`, the live database always, and the
  application roles as the restoring role; restores with `--no-owner --no-privileges`; runs `db-roles`, then `rls-check` as
  `clinic_app`, then `verify-restore` as `clinic_bypass` with documents read from `--files` (default `/uploads`).
- **FR-004a** (O8, found while rehearsing — not in the audit): `backup.sh` and `restore.sh` hand libpq a URL it accepts —
  Prisma's `?schema=public` (written into every URL by `deploy/env.production.example`) is dropped and `${DB_*}` references
  are filled, as `config/expand-env.ts` does; libpq refused it (`invalid URI query parameter: "schema"`), so every backup
  would have failed on a real server.
- **FR-005** (O8): `deploy/backup/rehearse-local.sh` rehearses FR-001–FR-004a on disposable containers, with the production
  URL shape; the backup runbook documents it, the copy-back of documents and drill K1.
- **FR-006** (O10, SEC-01/11): production dependency audit has no high or critical advisory.
- **FR-007** (§10, CLN-02): every stored tooth number shown to a user goes through `toothLabelOf(n, labelMode)` (or
  `toothLabel`); printed records with teeth state the notation. Test: Vitest per screen + an architecture test.
- **FR-008** (§7 rule 7 v1.41, CLN-01): `medical_notes` is an alert beside allergies in the hub header, Overview and every
  pinned patient strip; editable in the patient form.
- **FR-009** (DOC-01): runbooks corrected; `identity-check` connects through the bypass client.
- **FR-010** (§3 observability, OPS-01): `BACKUP_HEARTBEAT_URL` required when `APP_ENV=production`; alert rules for
  `backup_failed`, disk usage and readiness failures.
- **FR-011** (REL-01): the release record in `docs/status-report.md`.

## Success Criteria

- **SC-001**: the backup image builds; the rehearsal passes on a brand-new cluster with writes during the backup; the old
  `backup.sh` and `restore.sh` fail the same rehearsal (red evidence kept in `specs/043-pilot-blockers/evidence/`).
- **SC-002**: `npm audit --omit=dev` (server) — 0 high, 0 critical.
- **SC-003**: no raw tooth number on any screen or print listed in the audit's CLN-02 inventory.
- **SC-004**: full local gate (AGENTS.md §3) green.

## Assumptions

- BuildKit is the builder (Docker 23+ / Compose v2 — what `deployment.md` already requires); it reads
  `<Dockerfile>.dockerignore`.
- The pilot runs one Saudi clinic; drill K1 / K2, legal and clinician sign-offs are the owner's (`10-owner-signoffs.md`).
