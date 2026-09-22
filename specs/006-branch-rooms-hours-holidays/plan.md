# Implementation Plan: Branch Rooms, Working Hours and Holidays

**Branch**: `006-branch-rooms-hours-holidays` | **Date**: 2026-09-22 | **Spec**: [spec.md](./spec.md)

**Input**: `/specs/006-branch-rooms-hours-holidays/spec.md` (2 stories, 8 FRs, 3 SCs)

## Summary

Three new modules (`room`, `working-hours`, `holiday`) with the five mandated layers, mounted both as
top-level resources and as branch-nested collections; typed Room enums and missing timestamps via an
in-place migration; branch integrity rules (single main, code uniqueness, protected deletion); audit
coverage; and an admin *Branch settings* page (branches, rooms, weekly hours editor, holidays).

## Technical Context

**Language/Version**: TypeScript 5.9 / 6 · **Dependencies**: none new · **Storage**: PostgreSQL (enums, timestamps, unique indexes) · **Testing**: Jest + Supertest (`tests/modules/{room,working-hours,holiday}.test.ts`, branch rules), Vitest (page) · **Constraints**: constitution VI (layers, hand-written migration with guards), VII (`branches:read/write`), III (en/ar), IV (kit only) · **Scale**: 9 endpoints, 3 modules, 1 page.

## Constitution Check

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited | ✅ | §5 entities/rules/endpoints; DELETE /working-hours/:id is a documented extension |
| II | phases.md | ✅ | Phase 1 "Admin — Rooms, Working Hours, Holidays" |
| III | en/ar | ✅ | `branch_settings.*`, `rooms.*`, `hours.*`, `holidays.*`, server `errors/fields` |
| IV | Kit only | ✅ | Table/Modal/Select/Input/Toggle/Badge/Checkbox |
| V | Envelope | ✅ | response helpers |
| VI | Layers/migrations | ✅ | 3 modules × 5 layers; migration `20260922090000_branch_settings` with `DO $$ … RAISE` guards |
| VII | Security | ✅ | `requirePermission('branches', …)` on every route; org scoping through the branch |
| VIII | Data model | ✅ | timestamps added; unique indexes; typed enums |
| IX | Tests | ✅ | SC-001..003 |

**Gate result**: PASS.

## Research decisions

- **R1 Nested + flat routes**: `app.use('/api/v1/branches/:branchId/rooms', roomBranchRoutes)` (Router with `mergeParams`) next to `app.use('/api/v1/rooms', roomRoutes)`; same for working-hours and holidays. Keeps `app.ts` the single source of mount paths (auth-matrix test reads them).
- **R2 Time representation**: `HH:mm` strings (already used by appointments); comparisons on minutes since midnight in `working-hours.service.ts`.
- **R3 Overlap rule**: ranges on the same branch+day may touch (`end == start`) but not intersect; the check excludes the range being updated.
- **R4 Soft delete for rooms** = `status: inactive`; list endpoints accept `?include_inactive=true` (default hides inactive).
- **R5 Branch main flag**: a transaction sets `is_main=false` on siblings then `true` on the target; creation of the first branch forces `is_main=true`.
- **R6 Audit**: registry entries `rooms→room`, `working-hours→working_hours`, `holidays→holiday`; `resolveRoute` learns nested creates (`POST /branches/:id/<sub>` → create of the sub-resource).
- **R7 UI**: one page `/admin/branch` with a branch `Select`; sections: Branches (TableCard + modal), Rooms (TableCard + modal), Working hours (7 rows; each row lists ranges as chips with a remove button and an inline add form), Holidays (TableCard + modal + confirm).

## Project Structure

```text
server/src/modules/{room,working-hours,holiday}/*.{routes,controller,service,repository,validator,constants}.ts
server/src/modules/branch/*                      # main-flag + protected delete rules
server/prisma/migrations/20260922090000_branch_settings/migration.sql
server/tests/modules/{room,working-hours,holiday}.test.ts, tests/modules/branch.test.ts (+rules)
client/src/api/{branches,rooms,working-hours,holidays}.ts
client/src/pages/AdminBranchSettings.tsx (+ route, nav)
client/src/test/pages/AdminBranchSettings.test.tsx
```
