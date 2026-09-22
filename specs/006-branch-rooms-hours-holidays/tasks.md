# Tasks: Branch Rooms, Working Hours and Holidays

**Input**: `/specs/006-branch-rooms-hours-holidays/` (spec, plan with research R1–R7)

## Phase 1: Setup
- [X] T001 Schema: `RoomType`, `RoomStatus` enums; `working_hours`/`holidays` timestamps; unique `branches(organization_id, code)`, `holidays(branch_id, date)` in `server/prisma/schema.prisma`
- [X] T002 Migration `server/prisma/migrations/20260922090000_branch_settings/migration.sql` (guards for room type/status, defaults for timestamps, indexes); verify no drift
- [X] T003 [P] Server locale keys (`errors.room_code_taken`, `errors.hours_overlap`, `errors.break_outside_range`, `errors.holiday_exists`, `errors.branch_in_use`, `errors.main_branch_required`, `validation.invalid_time`, `validation.time_order`, `messages.*`, `fields.*`) en + ar
- [X] T004 [P] Client locale keys (`branch_settings.*`, `rooms.*`, `hours.*`, `holidays.*`, `common.branch_settings`) en + ar

## Phase 2: Foundational
- [X] T005 `room` module (constants with enums, repository, service with code uniqueness + soft delete, validator, controller, routes: flat + branch-nested)
- [X] T006 `working-hours` module (repository, service with overlap/break validation, validator with HH:mm rules, controller, routes)
- [X] T007 `holiday` module (repository, service with unique date, validator, controller, routes)
- [X] T008 Mount the six routers in `server/src/app.ts`; extend `audit.registry.ts` + `resolveRoute` for nested creates
- [X] T009 Branch rules in `branch.service.ts`/`branch.repository.ts` (first branch main, main switch transaction, last-main guard, protected delete) + `branch.validator` unchanged

## Phase 3: US1 — Rooms / hours / holidays (P1)
- [X] T010 [US1] Tests `server/tests/modules/room.test.ts`, `working-hours.test.ts`, `holiday.test.ts`; extend `tests/rbac/matrix.test.ts`, `tests/architecture/auth-matrix.test.ts`, `tests/architecture/migrations.test.ts` (typed_enums assertion about Room), `tests/modules/enums.test.ts` (room enums)
- [X] T011 [US1] Client APIs `api/{branches,rooms,working-hours,holidays}.ts`; page `pages/AdminBranchSettings.tsx`; route `/admin/branch` + nav item
- [X] T012 [US1] Client tests `test/pages/AdminBranchSettings.test.tsx`

## Phase 4: US2 — Branch rules (P2)
- [X] T013 [US2] Tests in `tests/modules/branch.test.ts` (main switch, last main 409, in-use 409, code unique 409)
- [X] T014 [US2] Branches section (create/edit incl. main flag) in the page + tests

## Phase 5: Polish
- [X] T015 Deploy migration to dev DB; run suites, lint, builds
- [X] T016 Update `phases.md`, `specs/README.md`, constitution drift (Room enums, Branch.code), `CLAUDE.md`, `docs/status-report.md`
