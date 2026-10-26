# Quickstart: Pilot Blockers (043) — how to verify

## The gate on this branch (2026-10-26, commit `67e219b` + docs)

Disposable PostgreSQL 15 + Redis 7 containers (`clinic_w0_pg` :5434, `clinic_w0_redis`), `REDIS_DB=7`.

| Workspace | Result |
|---|---|
| server | typecheck + lint clean; Jest **321 processes** (folders, and the large folders file by file): **7,949 passed**, 10 conditional skips, 0 failed — `tests/rls` passes 10/10 with the repository's URL shape (`?schema=public`; one case appends `&connection_limit=1`) |
| server | `npm audit --omit=dev`: **0 high, 0 critical** (22 moderate — OpenTelemetry through `@sentry/node` 8, SEC-11 remainder) |
| server | `node scripts/check-migration-safety.mjs --base 75bdd10`: no new migrations |
| client | 4 shards: 300 files / **2,908 tests** passed (1 existing skip); typecheck, lint clean; `build:check` 252.8 / 267 KB |
| admin | 30 files / 253 tests; typecheck, lint clean; `build:check` 195.9 / 200 KB |
| packages/ui | 31 files / 219 tests; typecheck, lint clean |
| landing | 13 files / 91 tests; typecheck, lint clean; build (claims + JS budget 84.4 / 90 KB) |
| images | `docker build`: api `sha256:1ff7ce7d…`, backup `sha256:9199646b…`, web `sha256:123e787b…` (local candidates — the release images are built on the server with its `PUBLIC_*` values) |
| rehearsal | `bash deploy/backup/rehearse-local.sh`: **REHEARSAL PASSED** — `evidence/rehearsal-green.log` |

## Red evidence (the fixes were needed)

- `evidence/rehearsal-red-old-backup-sh.log` — `master`'s `backup.sh` with a writer during the backup:
  `verify-restore: FAILED … site_events expected 59 got 51` (BKP-04).
- `evidence/rehearsal-red-old-restore-sh.log` — `master`'s `restore.sh`: restored over the source database without asking
  (C7-10) and failed on the new cluster (BKP-02).
- `evidence/rehearsal-red-old-backup-sh-schema-url.log` — `master`'s `backup.sh` with the production URL shape:
  `pg_dump: error: invalid URI query parameter: "schema"` (found in this feature).
- `server/tests/architecture/docker-context.test.ts` failed on `master` (backup image lost `server/…`; folders could carry
  `.env`); the client architecture test flags the eight raw tooth-number sites of `master`.

## By hand (owner)

1. `bash deploy/backup/rehearse-local.sh` from the repository root with Docker running → `REHEARSAL PASSED`.
2. Clinic app, *Profile → Numbering: FDI*: a plan item on the lower-left second molar reads **37 (M, O)** on the plan, in the
   visit's plan card, in *Add procedure → From treatment plan*; the perio report PDF says *Tooth numbering: FDI*. Switch to
   Palmer: screens show **┌7**, the perio and chart PDFs print FDI and say so.
3. Edit a patient → *Medical information → Medical notes* "On warfarin" → the hub header shows a *Medical notes* chip (its
   popover the full text), *Overview → Alerts* lists it, the visit's patient strip shows it.
4. Drill K1 and K2 — `docs/operations/backup-restore.md` *Drill K1*, `docs/audits/2026-10-25-production-readiness/06` §4.5.
