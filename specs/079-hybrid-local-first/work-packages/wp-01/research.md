# WP-01 | Reuse and uncertainties

Paths relative to repository root. Historical source survey per [reconciliation](../wp-23/reconciliation.md). Repeat the [execution-day recheck](plan.md#execution-day-recheck) for the actual candidate. No runtime qualification.

| Paths | Existing behavior and implication |
|---|---|
| server/src/config/env.ts and server/src/shared/deployment.ts | Configuration loads dotenv and validates production secrets and origins. Use an isolated working directory without inherited configuration. |
| deploy/web.Dockerfile and deploy/compose.yaml | Reuse production web build and service topology as references. Shared defaults are unsafe for the proof. |
| server/src/cli/bootstrap.ts and server/src/cli/demo-clinic.ts | Bootstrap creates the owner. At review base 471cfa7e, demo provisioning reads the organization timezone and calls `storyDays(new Date(), timezone)`. It still refuses production. Use synthetic supported registration and verify prerequisites before relying on fixtures. |
| server/prisma/schema.prisma and server/prisma/migrations/ | Preserve migration history. Recheck UUID defaults and timestamp precision after baseline changes. |
| server/src/server.ts and server/src/shared/queue.ts | Process roles and registered workers exist. Queue names depend on NODE_ENV. Shared Redis would risk collisions. |
| server/tests/mfa/sign-in.test.ts and server/tests/accounting/recovery.test.ts | Reuse expected sign-in and accounting recovery behavior. Unit evidence cannot establish Windows recovery. |
| deploy/backup/restore.sh | Reference recovery sequence only. Native Windows compatibility and recoverability need evidence. |

Unresolved until authorized testing are physical hardware suitability, private HTTPS trust, fixture throughput, service recovery and synchronized frame accuracy. Record failures at their owning steps. WP-03 retains runtime distribution decisions and WP-05 owns durable recovery design.
