# Research — 004 audit-log

## R1 — Queue library

**Decision**: `bullmq` (the actively maintained successor of `bull`, same authors, Redis ≥ 6.2 — we run
Redis 7). Queue name `audit-<NODE_ENV>` so dev/test never share jobs. The worker runs in the API
process (`startAuditWorker()` from `server.ts`; tests start it explicitly).

**Rationale**: spec §2 names "Bull (Redis-backed)" for background jobs; BullMQ is Bull's current
line and will also carry reminders/notifications in 014.

**Alternatives**: `bull` v4 (maintenance mode), a hand-rolled Redis list (no retries/observability),
`setImmediate` only (not durable).

## R2 — Logger

**Decision**: `winston` with a console transport: JSON in production, coloured `simple` in
development, `silent` under test; level from `LOG_LEVEL` (default `info`). `console.*` in
`server.ts`, `config/redis.ts`, `error.middleware.ts` and the seed's runtime paths move to the logger.

## R3 — Where the "before" state comes from

**Decision**: the middleware runs before routing, so it derives `{ resource, id }` from the URL
(`/api/v1/<resource>/<uuid>...`) and, for PUT/PATCH/DELETE, asks `auditService.snapshot(resource,
id)` for the current record before calling `next()`. The registry (`audit.registry.ts`) maps resource
→ `{ entityType, model, include?, sensitiveRead }`; the repository does `prisma[model].findUnique`.

**Rationale**: keeps every service/repository free of audit code (§17: "middleware that automatically
captures"), one extra indexed read per write.

**Alternatives**: services pushing `res.locals.before` (couples every module), DB triggers with row
JSON (no actor/IP context).

## R4 — Capturing the "after" state

**Decision**: the middleware wraps `res.json` to keep the envelope body; on `finish` with status < 400
it reads `body.data` (the returned record) as the after-state. For `login`, the entity is
`body.data.user`. The diff is computed over top-level keys with JSON equality; `password`,
`password_hash`, `updated_at` are excluded; `user_roles` is flattened to `roles` by the payload already.

## R5 — Non-blocking + fallback

**Decision**: `record(entry)` → `queue.add('audit', entry, { removeOnComplete: true, attempts: 3 })`;
on any enqueue error → `repository.create(entry)` directly + `logger.warn`. The middleware never
awaits the record call.

## R6 — Immutability

**Decision**: trigger `audit_logs_immutable` on `BEFORE UPDATE OR DELETE` raising
`'audit logs are immutable'`; Prisma ignores triggers in `migrate diff`, so no drift. No write routes.

## R7 — Which reads are sensitive

**Decision**: registry flag `sensitiveRead: true` on `patients` (single-record GET). Invoices and
payments set the flag in 013. List endpoints are never recorded.

## R8 — Client page

**Decision**: `/admin/audit-logs`: FilterBar (entity type Select from the registry list exposed by the
API via a small `meta` payload, action Select, user Select (`users:read` needed → hidden otherwise),
from/to date Inputs), TableCard with Pagination (20/page), a *Details* toggle per row rendering
`changes` as a two-column list. Localised labels come from the existing `resources.*`/`actions.*`
groups plus a new `audit.*` group.
