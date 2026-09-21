# Implementation Plan: Audit Log

**Branch**: `004-audit-log` | **Date**: 2026-09-21 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-audit-log/spec.md` (3 stories, 9 FRs, 5 SCs)

## Summary

Replace the console-only audit stub with the §17 module: an `audit_logs` table (immutable via trigger,
§19 indexes), a global middleware that plans an entry per request (snapshotting the record before an
update, capturing the response body, diffing after the response finished), a Redis-backed queue
(BullMQ — the maintained Bull) with an in-process worker persisting entries, a structured Winston
logger, three read-only endpoints behind `audit_logs:read`, and an admin *Audit log* page with
filters, pagination and expandable diffs. Decisions in [research.md](./research.md) R1–R8.

## Technical Context

**Language/Version**: TypeScript 5.9 (server) / TypeScript 6 (client)

**Primary Dependencies**: Express 5, Prisma 5, **bullmq** (new, runtime), **winston** (new, runtime), ioredis (existing); React 19 + kit. Dev: none new.

**Storage**: PostgreSQL — `audit_logs` table + `AuditAction` enum + immutability trigger; Redis — queue `audit-<env>`.

**Testing**: Jest + Supertest with Redis (docker compose) — `tests/audit/*`; matrix test extended with the three endpoints; client Vitest for the page.

**Target Platform**: Node 20+; Redis 7; PostgreSQL 15

**Project Type**: Web application (server + client)

**Performance Goals**: audited write adds one indexed read (snapshot) before the handler and zero synchronous DB work after the response; queue job persisted < 1 s locally

**Constraints**: constitution VI (module layers; Prisma only in repositories — the snapshot loader lives in `audit.repository.ts`), VII (endpoints guarded), III (en/ar), IX (tests); every existing test keeps passing; tests must not leak Redis handles (queue/worker closed in `disconnectDb`)

**Scale/Scope**: 1 table, 1 module (6 files), 1 middleware rewrite, 1 logger, 3 endpoints, 1 page, ~35 locale keys

## Constitution Check

| # | Gate | Pre | Post | Evidence |
|---|---|---|---|---|
| I | Spec §§ cited | ✅ | ✅ | §17 entity/changes/implementation/endpoints/rules; §19 indexes; §2 Winston + Bull |
| II | `phases.md` items | ✅ | ✅ | Phase 1 "Audit log middleware"; Phase 5 Bull groundwork |
| III | en + ar | ✅ | ✅ | client `audit.*`, `actions.*` (exists), `resources.*` (exists) |
| IV | Kit-only UI | ✅ | ✅ | FilterBar/Select/Input/TableCard/Badge/Pagination/Button; no new primitive |
| V | Envelope | ✅ | ✅ | read endpoints via `successResponse` |
| VI | Layers / migrations | ✅ | ✅ | `modules/audit/*` five layers + `audit.queue.ts`; middleware calls the service; one hand-written migration (trigger) |
| VII | Security | ✅ | ✅ | `audit_logs:read` guard (§20 Owner/Admin); passwords excluded (§17 rule 5) |
| VIII | Data model | ✅ | ✅ | UUID PK, org/branch scoping, `created_at`, §19 indexes |
| IX | Tests | ✅ | ✅ | SC-001..005 automated |
| — | New runtime deps | ✅ | ✅ | `bullmq`, `winston` — both named by spec §2 (R1, R2) |

**Gate result**: PASS.

## Project Structure

```text
server/
├── prisma/schema.prisma                         # AuditAction, AuditLog (@@map audit_logs)
├── prisma/migrations/20260921150000_audit_logs/migration.sql
├── src/config/logger.ts                         # winston
├── src/shared/queue.ts                          # BullMQ connection options + queue naming
├── src/middleware/audit.middleware.ts           # plan → snapshot → capture → enqueue
├── src/modules/audit/audit.{routes,controller,service,repository,validator,constants}.ts
├── src/modules/audit/audit.queue.ts             # Queue + Worker lifecycle (start/close)
├── src/modules/audit/audit.registry.ts          # route prefix → entity_type / prisma model / sensitive-read flag
├── src/app.ts, src/server.ts                    # mount /api/v1/audit-logs; start worker; logger
└── tests/audit/{middleware,endpoints,immutability}.test.ts, tests/setup/{db,audit}.ts

client/src/
├── api/audit-logs.ts
├── pages/AdminAuditLog.tsx  (+ route, nav item)
└── test/pages/AdminAuditLog.test.tsx
```

## Complexity Tracking

None.
