# Accounting operations

Feature 078 implements the accounting workflows, statements, close controls and management workspaces described in its specification. All implementation tasks T001–T025 have passed their documented development acceptance checks; evidence is recorded in `docs/operations/feature-078-release-evidence.md`. Do not treat development verification as production acceptance. Hostinger VPS deployment, live worker restart and backup-restore verification remain release-stage work.

## Posting worker

Source-event rows are committed with their originating clinic transaction. A BullMQ worker scans them at startup and every minute. Run exactly one worker fleet for a deployment, using `PROCESS_ROLE=worker`; the API-only fleet uses `PROCESS_ROLE=api`. For a single always-on process, `PROCESS_ROLE=all` runs both. All processes must use the same Postgres database and Redis instance. Redis is required by the existing application runtime.

Render is the temporary development and test environment. Hostinger VPS is the approved production target. Prepare separate restart-managed API and `PROCESS_ROLE=worker` processes on the VPS, sharing PostgreSQL and Redis. Production setup also requires HTTPS/reverse proxy, health monitoring, secure environment variables, database backups, persistent storage, and a tested restore procedure. Do not rely on a user opening the accounting page to start recovery. VPS deployment and live worker verification remain release-stage work.

## Test database isolation and verification

Server Jest tests require `TEST_DATABASE_URL` and an ephemeral `TEST_DB_ROLE_PASSWORD`; they never fall back to `DATABASE_URL` or a committed role password. The guard permits only PostgreSQL on loopback port 5434 with a database name prefixed `clinic_078_accounting_` and suffixed `_test`. Before migration and every truncate, the harness verifies `current_database()` against the approved URL. The worktree test service is `clinic_w0_pg`; construct the URL from its local password without printing or committing that password. Generate a one-run role password in the shell as shown in `server/tests/README.md`.

During the 2026-12-04 verification, an earlier `.env.test` value pointed to `clinic_system_test` on `localhost:5433`. The database was hosted by container `clinic_postgres` on the `clinic_system_postgres_data` volume. Jest applied migrations `20261204131000_accounting_event_recovery` and `20261204132000_accounting_system_audit_actor`; its global setup then truncated application tables in `clinic_system_test`. The broad run reported 42 passing and 15 failing tests. The known impact is removal of pre-existing rows from those tables plus the added migration history. Read-only inspection afterward confirmed the database identity and both migration records; there has been no recovery, rollback, or further write. The project contains encrypted hourly/daily backup and restore automation, but this session did not inspect private backup configuration or verify a pre-incident artifact, retention, or decryptable key. Recovery may be possible if an eligible backup exists; the database operator must confirm it. Do not restore or change this database without Owner authorization.

With the corrected harness, the existing worktree database `clinic_078_accounting_wt_test` on port 5434 received pending accounting migrations and passed the recovery plus safety suite (5 suites, 12 tests). A separate fresh database `clinic_078_accounting_fresh_test` applied all 120 recorded migrations and passed five database-guard tests. The focused accounting and billing regression passed 57 tests across 11 suites, including predecessor ordering. All fixtures were synthetic.

Local worker smoke check: `PROCESS_ROLE=worker` connected to the worktree test Postgres and isolated Redis DB, logged the accounting recovery schedule, and returned `{ "status": "ok", "role": "worker" }` from `GET /health` on `WORKER_HEALTH_PORT`. The process was stopped and the health listener was no longer available afterward. This validates startup and liveness only; it is not a production uptime or restart-recovery rehearsal.

## Review and recovery

Authorized finance users with `accounting:read` can review events at **Billing → Accounting posting review**. The list is restricted to the caller's organization and permitted branches. It omits source payloads and patient details. `accounting:reconcile` is required to return a reviewed event to automatic posting; every retry is recorded in the clinic audit log. An event with an unresolved predecessor cannot be retried until that predecessor is posted.

Transient failures retry automatically with a 30-second exponential backoff capped at six hours, up to eight attempts. Permanent conflicts, a closed period, missing source/account configuration, unsupported event kinds and exhausted retries stay in review with a stable error code. Correct the underlying period/configuration/source issue before retrying. A retry does not edit evidence or a posted journal; the posting transaction revalidates the source hash, period, account mappings and balance.

Fixed-price treatment-plan deliveries are retained until a versioned allocation is independently approved. Finance staff can prepare allocations by relative standalone price, equal shares for identical sessions, or explicit minor-unit lines; approved progress revisions create incremental posting events. Unresolved held events are superseded only by an immutable successor after approval. Invoice-before- and invoice-after-delivery paths move the correct deferred-service and unbilled-service balances. Allocation API tests cover recovery, incremental progress, reversal, invoice timing and replay. The translated review, allocation, advance and payer workspaces are available in the accounting section of Billing.

Useful checks:

- Confirm the service is running with `PROCESS_ROLE=worker` or `all` and has healthy Redis and Postgres connections.
- Check worker health and application logs for the `accounting` queue and the fixed `accounting_recovery_scan_failed` error code.
- Review **Accounting posting review** for the event's safe reason code and source reference.
- After remediation, use **Retry posting**. Confirm the event leaves review and the journal is present once before resolving the operational incident.
- If the queue is unavailable, preserve the database event rows. Restarting the worker causes an immediate catch-up scan; never delete or manually edit an event or journal to clear a backlog.

## Migration and verification

Apply recorded Prisma migrations through the normal deploy migration job. Current event-recovery fields are additive; they preserve captured evidence and initialize existing events with zero attempts. Before rollout, run the server accounting and migration suites against a disposable `*_test` database, then verify the release checklist and the two-month rehearsal in `specs/078-clinic-accounting-profitability/quickstart.md`. Development evidence confirms the test and rehearsal gates; this runbook is not evidence of production rollout.
