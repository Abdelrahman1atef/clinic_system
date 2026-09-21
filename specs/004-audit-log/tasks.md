# Tasks: Audit Log

**Input**: `/specs/004-audit-log/` (plan, research R1–R8, data-model, contracts/endpoints.md, quickstart)

**Tests**: included (constitution IX).

## Phase 1: Setup

- [ ] T001 Add `AuditAction` enum + `AuditLog` model (`@@map("audit_logs")`, §19 indexes + `(organization_id, created_at)`) to `server/prisma/schema.prisma`; relations from Organization/Branch/User
- [ ] T002 Write `server/prisma/migrations/20260921150000_audit_logs/migration.sql` (table, indexes, FKs, immutability trigger); verify `migrate diff` = no difference
- [ ] T003 `npm i bullmq winston` in `server/`; add `LOG_LEVEL`, `AUDIT_QUEUE_CONCURRENCY` to `src/config/env.ts` and `.env.example`
- [ ] T004 [P] Create `server/src/config/logger.ts` (winston; JSON in prod, simple in dev, silent in test) and replace `console.*` in `server.ts`, `config/redis.ts`, `middleware/error.middleware.ts`
- [ ] T005 [P] Add client locale keys (data-model) to `client/public/locales/{en,ar}/translation.json`; server `fields.*` keys

## Phase 2: Foundational

- [ ] T006 Create `server/src/shared/queue.ts` — BullMQ connection options from env, `queueName(base)` with env suffix
- [ ] T007 Create `server/src/modules/audit/audit.registry.ts` (route resource → entity type / model / include / sensitiveRead) and `audit.constants.ts` (AUDIT_ACTIONS, EXCLUDED_FIELDS, resolver `resolveRoute(method, path)`)
- [ ] T008 Create `audit.repository.ts` — `create(entry)`, `snapshot(model, id, include)`, `findMany(filters)`, `count`, `findForEntity`, `findForUser`
- [ ] T009 Create `audit.service.ts` — `snapshot(resource, id)`, `diff(before, after)`, `buildEntry(...)`, `record(entry)` (queue → fallback), `list/listForEntity/listForUser`, `meta()`
- [ ] T010 Create `audit.queue.ts` — lazy `Queue`, `startAuditWorker()`, `closeAudit()`, `drainAudit()` (tests)
- [ ] T011 Rewrite `server/src/middleware/audit.middleware.ts` per research R3–R5 (URL parse, before snapshot, `res.json` capture, finish → record)

## Phase 3: US1 — Automatic capture (P1)

- [ ] T012 [US1] Start the worker in `server/src/server.ts` (after Redis ping) and close it on shutdown; `tests/setup/db.ts` `disconnectDb` also closes the queue/worker; `resetDb` drains the queue; new `tests/setup/audit.ts` `waitForAudit(where)` helper
- [ ] T013 [US1] Tests `server/tests/audit/middleware.test.ts` — create/update (exact diff, no password)/delete/login/logout/read(patient)/no entry on 4xx/asynchrony (SC-001, SC-002)
- [ ] T014 [US1] Update `tests/architecture/layering.test.ts` allow-list if needed (queue file), and `tests/config/env.test.ts` for new optional vars

## Phase 4: US2 — Review endpoints + page (P1)

- [ ] T015 [US2] `audit.validator.ts` (filters, pagination, `:type`, `:id`), `audit.controller.ts`, `audit.routes.ts` behind `requirePermission('audit_logs','read')`; mount `/api/v1/audit-logs` in `app.ts`
- [ ] T016 [US2] Tests `server/tests/audit/endpoints.test.ts` (filters, pagination, entity/user routes, org scoping, meta) + extend `tests/rbac/matrix.test.ts` and `tests/architecture/auth-matrix.test.ts`
- [ ] T017 [US2] Client `client/src/api/audit-logs.ts`; page `client/src/pages/AdminAuditLog.tsx` (filters, table, pagination, expandable diffs); route `/admin/audit-logs` behind `RequirePermission('audit_logs:read')`; nav item
- [ ] T018 [US2] Tests `client/src/test/pages/AdminAuditLog.test.tsx` (list, filters → API params, pagination, details toggle, hidden for receptionist via nav test, Arabic)

## Phase 5: US3 — Immutability (P2)

- [ ] T019 [US3] Test `server/tests/audit/immutability.test.ts` — raw UPDATE/DELETE raise; no write routes (404/405)

## Phase 6: Polish

- [ ] T020 Update `server/tests/README.md` (Redis requirement), `CLAUDE.md` (audit module, logger, queue, page), `.env.example`
- [ ] T021 Run server + client suites, lint, builds; deploy migration to the dev DB
- [ ] T022 Update `phases.md`, `specs/README.md` (004 ✅), constitution drift (remove audit stub; patch bump), `docs/status-report.md`

## Dependencies

Setup → Foundational → US1 → US2 → US3 → Polish. T004/T005 parallel. T017 can start after T015.
