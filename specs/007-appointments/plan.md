# Implementation Plan: Appointment Management

**Branch**: `007-appointments` | **Date**: 2026-09-22 | **Spec**: [spec.md](./spec.md)

## Summary

Three new modules — `appointment` (booking rules, state machine, calendar, slots, caching), `waitlist`,
`provider` (schedules) — on typed enums, §19 indexes and a sequence-backed appointment number; a
client Appointments page (day/week grids, booking with live slots, transitions, reschedule), a Waitlist
page and a provider schedule editor. Research decisions R1–R9 below.

## Technical Context

TypeScript 5.9/6 · no new dependencies · PostgreSQL (enums, indexes, sequence, 2 tables) + Redis (cache) ·
Jest + Supertest (`tests/appointments/*`), Vitest (pages) · constitution VI/VII/III/IV/IX apply · ~14 endpoints, 3 modules, 3 client pages/dialogs.

## Constitution Check

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ | ✅ | §8 entities/state machine/rules/endpoints/caching; §6 ProviderSchedule; §19; §20; §21 |
| II | phases.md | ✅ | seven Phase 2 items |
| III | en/ar | ✅ | `appointments.*`, `waitlist.*`, `schedule.*`; server errors |
| IV | Kit only | ✅ | grids built from Card/Badge/Button/Select/Input/Modal; no new primitive |
| V | Envelope | ✅ | helpers only |
| VI | Layers/migrations | ✅ | 3 modules × 5 layers; hand-written migration with guards; Prisma only in repositories; Redis cache helper in `shared/cache.ts` used by services |
| VII | Security | ✅ | §20 appointments:* with `own` scope from `req.permission`; override restricted to Owner/Admin |
| VIII | Data model | ✅ | timestamps, indexes, typed enums, org/branch scoping |
| IX | Tests | ✅ | SC-001..003 |

**Gate result**: PASS.

## Research decisions

- **R1 Time model**: dates as `DATE` (UTC midnight), times as `HH:mm` strings (consistent with 006); minute arithmetic in `shared/time.ts` (`toMinutes`, `fromMinutes`, `overlaps`). "Past" = `date + start_time` earlier than now in the branch's organisation timezone (organisation `timezone`, default Asia/Riyadh), evaluated with `Intl`.
- **R2 Availability pipeline** (`appointment.service.availability`): branch working-hours ranges for the weekday → subtract breaks → intersect with provider schedule ranges (if any) → remove holidays (exact date or recurring month/day) → subtract existing non-terminal appointments of the provider. Slots = `slot_duration` steps where `[t, t+duration]` fits inside a free interval. The booking validation reuses the same pipeline (`isBookable`).
- **R3 Conflicts**: provider overlap → 409 `errors.provider_double_booked` unless `override_conflicts` and actor holds owner/admin (checked via `permissionService.rolesOfUser`); room overlap counted against `capacity` → 409 `errors.room_occupied`. Both re-checked inside a Prisma interactive transaction before insert.
- **R4 Numbering**: `CREATE SEQUENCE appointment_number_seq`; repository reads `nextval` and formats `APT-00001`.
- **R5 State machine**: `TRANSITIONS: Record<Status, Status[]>` in constants; `transition()` applies side effects (timestamps, cancelled_by, no_show_marked_by, patient.no_show_count++). PUT accepts `status` only for `confirmed` and `scheduled` (re-book); other moves use the action endpoints. Terminal-state edits (completed/cancelled/no_show) other than re-book → 409.
- **R6 Own scope**: `req.permission.scope === 'own'` → list/calendar/get force `provider_id = actor.id`; update of another provider's appointment → 404 (indistinguishable from not found).
- **R7 Cache**: `shared/cache.ts` `remember(key, ttlSeconds, loader)` / `invalidatePrefix(prefix)` (SCAN + DEL) on the shared ioredis client; keys `appt:<branchId>:today:<date>` and `slots:<branchId>:<providerId>:<date>:<duration>`; every appointment write invalidates `appt:<branchId>:` and `slots:<branchId>:`.
- **R8 Waitlist expiry**: lazy — the list endpoint marks `waiting/contacted` entries with `preferred_date < today` as `expired` before returning (rule 9); a periodic job can be added with 014's scheduler.
- **R9 UI**: `pages/Appointments.tsx` with a `CalendarGrid` component (in `components/appointments/`, page-level composition, kit primitives only): columns = providers (day) or weekdays (week), rows = 30-min steps spanning branch hours; appointment blocks positioned by minutes; toolbar (date, prev/next/today, view, provider, room grouping); `AppointmentDialog` (details + actions), `BookAppointmentDialog` (patient search via `/patients/search`, provider, date, slots chips, room, type, priority, complaint), `RescheduleDialog`; `pages/Waitlist.tsx`; `ProviderScheduleDialog` in AdminUsers.

## Project Structure

```text
server/src/modules/appointment/appointment.{routes,controller,service,repository,validator,constants}.ts (+ appointment.availability.ts)
server/src/modules/waitlist/*  server/src/modules/provider/*
server/src/shared/{time,cache}.ts
server/prisma/migrations/20260922120000_appointments/migration.sql
server/tests/appointments/{slots,booking,transitions,calendar,waitlist,providers}.test.ts
client/src/api/{appointments,waitlist,providers}.ts
client/src/components/appointments/{CalendarGrid,AppointmentDialog,BookAppointmentDialog,RescheduleDialog}.tsx
client/src/pages/{Appointments,Waitlist}.tsx; AdminUsers schedule dialog
client/src/test/pages/{Appointments,Waitlist}.test.tsx, test/components/CalendarGrid.test.tsx
```
