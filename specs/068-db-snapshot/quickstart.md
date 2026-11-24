# 068 — Database snapshot verification and handoff

Owner authorization: explicit **go**, then **You have full permission**, 2026-11-24. Lane 3; branch `068-db-snapshot`.
Merged --no-ff into master as **`61f0e9e0`** after the independent planner cleared the final code/report review.
Specification commit: `f3d9304c`. Product amendment: MVP v1.67 §24 P24/P57–P59. No migration or new dependency.
Implementation: `ea6221ae` (snapshot CLI), `36711a9f` (PG16 inheritance), `4a446be0` (existing OpenAPI document refresh).

## Use

From `server/`, with `APP_ENV=development` or `staging`, stop API/jobs on both sides. Set the owner
`DATABASE_MIGRATION_URL` to the local source, then run:

```sh
npm run db:snapshot:export -- --out .snapshots/dev.tar.gz
```

Point that owner URL at a fresh, equally migrated target, using its actual master-key configuration, then run:

```sh
npm run db:snapshot:import -- --file .snapshots/dev.tar.gz
```

See [the Render runbook](../../docs/operations/render-vercel-dev.md#load-data-from-the-local-development-database-068)
for flags, roles, files, factor resets and cache restart. Current audit TRUNCATE protection refuses `--reset`; use a
fresh target. Migration-seeded catalogues are replaced; existing application data is refused. Files go into the importing
machine's UPLOAD_DIR, not onto Render through PostgreSQL. Snapshots are sensitive and gitignored by default; never commit
one unless the owner confirms it is fictional. Production is refused. Operator help lives in this CLI/runbook, not a clinic UI.

## Isolated local gate

PostgreSQL16: task-owned `clinic_codex_snapshot_pg`, loopback port **5434**, separate from the owner's development
cluster on 5433. Main database **clinic_system_codex_test**; a second fresh **clinic_system_codex_snapshot_test** is
created/migrated/dropped by the round-trip suite. **99 migrations, 131 Prisma tables**. REDIS_DB=**7**;
TEST_UPLOAD_DIR=`%TEMP%/clinic-codex-snapshot-uploads`. No owner/development database was truncated or migrated.

Commands (from server/ after setting the isolated test URL, Redis index and upload folder):

```sh
npm run typecheck
npm run lint
node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/cli/db-snapshot.test.ts
```

All CLI files, RLS files, tenant-export/deletion files, architecture files, config/db-roles, shared/secret-box and
audit/immutability run **one file per process**, using the same Jest flags. Check no other runner is active and at least
2 GB is free before each file. Detailed logs/JSON are local and ignored under `server/.snapshots/gate-2026-11-24/`.

**Gate status: GREEN.** Final `npm run typecheck` (source + tests) and `npm run lint` passed. All **79 Jest files /
1,045 tests passed, no skips**. The two corrective architecture reruns passed without changing a test or check:

- `backup-job`: Windows PATH had no `sh`; used the already installed Git `usr/bin` shell in the test environment.
- `openapi`: existing feature 067's generated document lacked two `confirm_second_arrival` booleans. Regenerated
  `docs/api/openapi.json` (six added lines, no route/validator change), then ran the unchanged OpenAPI guard green.
  This is the only file outside the snapshot feature that needed a correction; it is committed separately.

| Test group | Files | Passed / total |
|---|---:|---:|
| CLI (snapshot suite: 7) | 15 | 145 / 145 |
| Database roles | 1 | 29 / 29 |
| Secret box | 1 | 10 / 10 |
| RLS (including 5 managed-owner tests) | 8 | 61 / 61 |
| Tenant export / deletion | 2 | 32 / 32 |
| Audit immutability | 1 | 4 / 4 |
| Architecture | 51 | 764 / 764 |
| **Total** | **79** | **1,045 / 1,045** |

Additional compatibility checks: on the task-owned PostgreSQL16 cluster, deliberately set the owner's grant to
`INHERIT FALSE`, executed the full `prisma/roles.sql` through psql with ON_ERROR_STOP, and observed `inherit_option=true`.
On a separate task-owned PostgreSQL15 container (5435), both the TypeScript bootstrap and the full psql script passed;
`clinic_bypass` had effective USAGE and `clinic_app` was not a group member. No shared development roles were changed.

## Red to green and review

- Before implementation, snapshot suite failed TS2307 (CLI absent); an actual roleStatements assertion failed because
  existing grants contained no INHERIT TRUE repair. The first Jest initialization ran out of memory headroom and was
  stopped; its interrupted, task-owned database was recreated before retrying. No test control was weakened.
- Actual round-trip red runs exposed cross-realm filesystem errors and migration-created catalogue rows; fixed without
  changing the shared test setup. Migration-seeded specialty history and initial platform e-invoice chain are included.
- Planner read-only review found approved-return CHECK links, merged-lead CHECK self-links, legacy arrivals changing
  counters, and a manifest size cap. Fixed with protected relation ordering, bounded parent-ready passes, temporary unused
  ticket values followed immediately by ticket-only restoration, and no arbitrary file-manifest cap. All triggers stay on.
- Export uses a dedicated repeatable-read read-only transaction, commits after staging, and rolls back on failure. Import
  has no interactive transaction. A separate client forces a same-count parent/child edit during export to prove consistency.
- Detailed case checks every table count, exact decimal/JSON/bigint/timestamp/binary values, more than 500 rows, cyclic
  links, approved returns, merged leads, unchanged legacy tickets/counters, Unicode document objects and immutable audit.
- Full CLI import test blocks ioredis/BullMQ loading and supplies unusable application URLs; only the migration owner URL
  works. Other cases cover production, migration mismatch, nonempty/reset refusal, checksums/traversal, omitted tables,
  compatible keys and different actual keys sharing one id. Stale membership factors do not generate false sign-in reset notices.
- Planner final review confirmed the report matches clean HEAD `ec86c5f9`, all 83 successful recorded commands and
  every raw Jest report, then cleared the merge. Lint passed with warnings (including the intentional control-character
  path-validation regex); no rule or check was disabled, skipped or weakened.

Not checked in a browser (standalone CLI; existing development servers hold the ports). No actual Render/third-party,
production or real-person database copy was run. All exported test data is fictional and temporary.

## Per-file gate record

Every row uses the Jest command and isolation settings above. All results are final, including corrective reruns.

| File | Passed / total | Result |
|---|---:|---|
| tests/architecture/alert-rules.test.ts | 23 / 23 | PASS |
| tests/architecture/api-env.test.ts | 3 / 3 | PASS |
| tests/architecture/auth-matrix.test.ts | 444 / 444 | PASS |
| tests/architecture/backup-job.test.ts | 4 / 4 | PASS |
| tests/architecture/backup-role.test.ts | 7 / 7 | PASS |
| tests/architecture/bypass-transitive.test.ts | 4 / 4 | PASS |
| tests/architecture/bypass-usage.test.ts | 2 / 2 | PASS |
| tests/architecture/caddy-domains.test.ts | 5 / 5 | PASS |
| tests/architecture/caddy-logging.test.ts | 15 / 15 | PASS |
| tests/architecture/caddy-platform.test.ts | 2 / 2 | PASS |
| tests/architecture/caddy-public-site.test.ts | 6 / 6 | PASS |
| tests/architecture/caddy-theme.test.ts | 8 / 8 | PASS |
| tests/architecture/ci-supply-chain.test.ts | 4 / 4 | PASS |
| tests/architecture/ci-workflow.test.ts | 6 / 6 | PASS |
| tests/architecture/clinic-einvoice.test.ts | 8 / 8 | PASS |
| tests/architecture/compose-hardening.test.ts | 7 / 7 | PASS |
| tests/architecture/compose-minio.test.ts | 2 / 2 | PASS |
| tests/architecture/compose-split.test.ts | 3 / 3 | PASS |
| tests/architecture/d2-hygiene.test.ts | 4 / 4 | PASS |
| tests/architecture/dev-clock.test.ts | 4 / 4 | PASS |
| tests/architecture/docker-context.test.ts | 12 / 12 | PASS |
| tests/architecture/e2e-guard.test.ts | 5 / 5 | PASS |
| tests/architecture/edge-modes.test.ts | 10 / 10 | PASS |
| tests/architecture/envelope.test.ts | 2 / 2 | PASS |
| tests/architecture/gitignore.test.ts | 14 / 14 | PASS |
| tests/architecture/guarded-column-drops.test.ts | 4 / 4 | PASS |
| tests/architecture/image-pins.test.ts | 8 / 8 | PASS |
| tests/architecture/image-registry.test.ts | 8 / 8 | PASS |
| tests/architecture/layering.test.ts | 3 / 3 | PASS |
| tests/architecture/logging.test.ts | 6 / 6 | PASS |
| tests/architecture/migration-safety.test.ts | 9 / 9 | PASS |
| tests/architecture/migrations.test.ts | 4 / 4 | PASS |
| tests/architecture/modules.test.ts | 10 / 10 | PASS |
| tests/architecture/money-digits.test.ts | 4 / 4 | PASS |
| tests/architecture/naming.test.ts | 3 / 3 | PASS |
| tests/architecture/no-array-transaction.test.ts | 1 / 1 | PASS |
| tests/architecture/observability-stack.test.ts | 34 / 34 | PASS |
| tests/architecture/openapi.test.ts | 4 / 4 | PASS |
| tests/architecture/p8-config.test.ts | 10 / 10 | PASS |
| tests/architecture/process-role.test.ts | 3 / 3 | PASS |
| tests/architecture/queue-registry.test.ts | 1 / 1 | PASS |
| tests/architecture/rls-bypass-migrations.test.ts | 4 / 4 | PASS |
| tests/architecture/rls.test.ts | 4 / 4 | PASS |
| tests/architecture/route-guards.test.ts | 3 / 3 | PASS |
| tests/architecture/routing.test.ts | 2 / 2 | PASS |
| tests/architecture/security.test.ts | 11 / 11 | PASS |
| tests/architecture/tenant-scope.test.ts | 4 / 4 | PASS |
| tests/architecture/tenant-tables.test.ts | 8 / 8 | PASS |
| tests/architecture/token-routes.test.ts | 3 / 3 | PASS |
| tests/architecture/upload-csv-guards.test.ts | 6 / 6 | PASS |
| tests/architecture/web-image.test.ts | 3 / 3 | PASS |
| tests/audit/immutability.test.ts | 4 / 4 | PASS |
| tests/cli/bootstrap.test.ts | 12 / 12 | PASS |
| tests/cli/db-snapshot.test.ts | 7 / 7 | PASS |
| tests/cli/demo-clinic.test.ts | 8 / 8 | PASS |
| tests/cli/demo-showcase.test.ts | 9 / 9 | PASS |
| tests/cli/identity-check.test.ts | 3 / 3 | PASS |
| tests/cli/load-arithmetic.test.ts | 12 / 12 | PASS |
| tests/cli/local-database-guard.test.ts | 18 / 18 | PASS |
| tests/cli/log-drill.test.ts | 6 / 6 | PASS |
| tests/cli/platform-bootstrap.test.ts | 17 / 17 | PASS |
| tests/cli/production-guard.test.ts | 4 / 4 | PASS |
| tests/cli/rewrap-secrets.test.ts | 4 / 4 | PASS |
| tests/cli/rls-check.test.ts | 14 / 14 | PASS |
| tests/cli/storage-copy.test.ts | 7 / 7 | PASS |
| tests/cli/tick-time.test.ts | 15 / 15 | PASS |
| tests/cli/verify-restore.test.ts | 9 / 9 | PASS |
| tests/config/db-roles.test.ts | 29 / 29 | PASS |
| tests/rls/bypass-policies.test.ts | 8 / 8 | PASS |
| tests/rls/bypass-ready.test.ts | 6 / 6 | PASS |
| tests/rls/contract.test.ts | 11 / 11 | PASS |
| tests/rls/fail-closed-writes.test.ts | 6 / 6 | PASS |
| tests/rls/follow-up-isolation.test.ts | 6 / 6 | PASS |
| tests/rls/managed-owner.test.ts | 5 / 5 | PASS |
| tests/rls/parent-tenant.test.ts | 15 / 15 | PASS |
| tests/rls/policy-exact.test.ts | 4 / 4 | PASS |
| tests/shared/secret-box.test.ts | 10 / 10 | PASS |
| tests/tenant-deletion/deletion.test.ts | 17 / 17 | PASS |
| tests/tenant-export/export.test.ts | 15 / 15 | PASS |
