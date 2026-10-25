# 07 — Release and rollback (Track A: centralized backend + web)

**Commit audited:** `75bdd10` · Working paper: `evidence/C7-infra-release.md` §(e)–(f); `evidence/D-ops.md`.

There are no installed mobile binaries, so Track A rollbacks never strand an app version. The only "old clients" are
browser tabs holding a previous SPA build during CDN/proxy propagation (§6).

## 1. Release gate today

| Gate | State | Evidence |
|---|---|---|
| Automated checks on the deployed SHA | **Absent** — GitHub CI disabled since 2026-10-18; the workflow file still has `push`/`pull_request`/`schedule` | `ci.yml:3-9`; `docs/owner-actions.md:10`; `AGENTS.md:114` |
| Procedural gate | AGENTS.md §3 local gate (typecheck, lint, Jest per folder/file, Vitest shards, bundle budgets, migration checks) — **no `npm audit`, no image build, no E2E, no backup drill** | `AGENTS.md:114-141` |
| Branch protection / review | none (direct pushes to `master`, no PRs — owner decision 2026-09-21) | |
| Immutable artefact | **No** — tag strings, default `latest`; failed pull ignored and Compose **builds from the server's checkout** under that tag | `compose.yaml:30,52`; `deploy.sh:87` |
| Migrate first, as a checked step | Yes | `deploy.sh:98-99` |
| Pre-deploy backup | No | |
| Readiness gate / smoke test after `up -d api` | No | `deploy.sh:101` |
| Automatic revert | No — `abort()` only rewrites `IMAGE_TAG` | `deploy.sh:89-96` |
| Rollback | `rollback.sh` = `deploy.sh <.release-previous>`; re-runs the **old** migrate against the newer schema | `rollback.sh:15-22` |
| Expand/contract guard | `check-migration-safety.mjs` flags DROP/RENAME/TYPE/SET NOT NULL unless annotated; **does not flag enum additions**; **diff-based, so a no-op on `master`** | REL-03 |
| Non-additive rollback (035 identities) | manual SQL `prisma/rollback/20261022100000_identity_memberships.sql`, not wired into `rollback.sh` | `identity.md:30-42` |
| `identity-check` before/after | manual, and it connects as `clinic_app` → false all-clear before 035, refused after (DOC-01) | `cli/identity-check.ts:64` |
| `rls-check` after deploy | manual | `deployment.md:117-120` |
| Deploy config tied to the tag | No — Caddyfile/compose read from the server checkout | `compose.yaml:71` |
| Backup image updated on deploy | No (and currently unbuildable — BKP-01) | `deploy.sh:103-105` |

**Executed in this audit** (`05`): migration safety over every migration since the rule was introduced
(`--base 6fa01c3`) → **1 FAIL**: `20261012100100_platform_core` has `ALTER TABLE "organizations" ALTER COLUMN "slug"
SET NOT NULL` without a `-- rollback-safe:` note (merged while CI was off; historical, not exploitable, but proves the
gate did not run). All 57 migrations apply cleanly to an empty PostgreSQL 15.19 database. Schema drift: **none** (`prisma migrate diff … --exit-code` → "No difference detected").

## 2. Deploy SHA and environment parity

- **Deploy SHA:** no production or staging deployment exists for this commit, so there is nothing to compare. The
  release owner must record the exact SHA, image digests and the local-gate log for it before the pilot (REL-01).
- **Environment parity:** staging = production compose with `APP_ENV=staging`, which **skips every production
  refusal** (SEC-13) and runs MinIO with a default password on all interfaces (OPS-08). Do not put real patient data
  on staging; run drills there with synthetic data only.

## 3. Migration rehearsal

| Rehearsal | Result |
|---|---|
| Forward, empty database → HEAD (57 migrations) | **PASS** (executed, `05`) |
| Schema drift (`prisma migrate diff --from-migrations … --to-schema-datamodel … --exit-code`) | **PASS** — "No difference detected" (executed, `05` M04) |
| 035 identity migration with `identity-check` before/after on a copy of real data | **NOT RUN** — needs a copy of the production (or pilot) database; the CLI must connect as the owner or bypass role (DOC-01) |
| Rollback compatibility (N → N-1 code against N schema) | **NOT RUN**; enum additions since 027 break this in principle (REL-03) |
| Failure after migration (migrate OK, API fails to start) | **NOT RUN**; static reading shows the previous API is already replaced (REL-02) |

A code rollback is not a database rollback: rolling back past 035 needs the manual SQL, and rolling back after a
release has written a new enum value needs a restore or a forward fix.

## 4. Smoke tests to run after every deploy (minimum)

1. `GET /health` 200 and `GET /health/ready` 200 (DB, Redis, storage) — from outside the VM.
2. `node dist/cli/rls-check.js` as `clinic_app` → exit 0.
3. Sign in as a synthetic Owner and a synthetic Doctor of the synthetic smoke clinic; open a patient hub, a visit and
   an invoice; create and cancel a test appointment.
4. Console sign-in from an allowed address; refused from another address.
5. Backup container running; the next hourly heartbeat arrives (dead-man switch green).
6. Error tracking / Grafana show the new `APP_VERSION`.

## 5. Rollback and incident playbook (Track A)

| Situation | Action | Owner |
|---|---|---|
| Migration fails | `deploy.sh` stops before the API; fix forward; previous API still running | release owner |
| API fails to become ready after migrate | **today:** the previous container is already gone — run `rollback.sh` immediately; **after REL-02:** automatic | release owner |
| Functional regression, schema additive | `rollback.sh` (previous tag); verify smoke tests | release owner |
| Regression after a new enum value was written | do **not** roll back code; forward fix, or restore (data loss window) after an owner decision | release owner + owner |
| Rollback past 035 | manual SQL `prisma/rollback/20261022100000_identity_memberships.sql`, then `identity-check` as owner/bypass | engineer + owner |
| Data corruption / loss | stop writes (maintenance page), restore per K1 into a new database, verify, switch | owner + key holder |
| Security incident | `docs/operations/incident-response.md` (fix its SQL — run as bypass/owner, DOC-01), revoke sessions (`revokeUser` / identity revocation), rotate secrets (`rewrap-secrets`), notify per counsel | owner + legal |

Communication: maintenance page via Caddy 502/503/504 handler; clinic notice through announcements (critical bar);
named on-call and escalation contacts are **not yet recorded** (`10`).

## 6. Old web clients during propagation

The SPA is served by Caddy from the web image; `/theme-init.js` is `no-cache` (030). Browser tabs keep the previous
bundle until reload; the API envelope (`{status, message, data}` / `{status:'error', message, error?, reference?}`) and
`/api/v1` routes have no version handshake, so a removed or renamed field breaks an open tab silently until reload.
Keep API changes additive across one release, as the expand/contract rule already requires for the schema.
