# Implementation Plan: Waiting-room table

**Branch**: `041-waiting-room-table` | **Date**: 2026-10-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/041-waiting-room-table/spec.md` (MVP v1.40 §8 *Waiting-Room Amendment* rules
24–27; owner request queued by Codex, owner decisions 2026-10-24).

## Summary

The clinic dashboard's waiting room becomes a table ordered by a **daily ticket per branch** given at every arrival, with an
actions column (call, start/open visit, take payment/receipt, patient file, more), who checked the patient in, and — for payment
readers — who recorded each payment of the check-in fee. *Call patient* marks a waiting patient called; the branch's **call mode**
(Owner's choice: table only / sound / sound and a waiting-hall screen) adds a chime on the other open boards and a
`/waiting-display` page for the hall that never shows patient names. The cards stay behind a per-user *Table / Cards* switch.

Technical approach (research R1–R10): the ticket is assigned by a database trigger the first time an appointment gets its
`check_in_time` (every arrival path at once, concurrency-safe through the existing `sequence_counters` upsert); `checked_in_by`
and the call columns are written by the appointment service; `fee_payments` reaches the Today board through the existing
`registerTodayCardField` seam from the billing module, gated by Payments Read; the client extracts the card's action logic into
one hook shared by the cards and the table; the chime is synthesised with Web Audio; the hall page is a lazy route polling a
small calls feed.

## Technical Context

**Language/Version**: TypeScript 5 (Node 22 server, React 19 client)

**Primary Dependencies**: Express, Prisma 5 (PostgreSQL 15), express-validator, the BullMQ audit queue (existing); React, React
Router, react-i18next, the `@clinic/ui` kit (Table, Popover, SegmentedControl, Modal, Badge, Button) — no new dependency

**Storage**: PostgreSQL — `appointments` +5 columns and a trigger, `branches.call_mode` (new enum `CallMode`), a partial unique
index; Redis unchanged (board cache invalidated as today)

**Testing**: Jest + Supertest (server, real Postgres with row-level security), Vitest + RTL (client)

**Target Platform**: Linux server behind Caddy; evergreen browsers (desktop, phone, a hall TV's browser)

**Project Type**: Web application (`server/` + `client/`)

**Performance Goals**: board cost unchanged but one lookup (fee payments); calls feed ≤ 20 rows, cheap enough to poll every 5 s
per open board/display; one counter upsert per arrival

**Constraints**: client first download ≤ 267 KB gzip (the table and the hall page load on demand); no patient data on the hall
page; Payments Read gate on fee details; bilingual; RLS forced on every touched table

**Scale/Scope**: a branch day of ≤ 200 arrivals; ≤ 10 open boards and 2 hall screens per branch

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Spec is the source of truth | MVP v1.40 §8 rules 24–27 written first (`93a1d25`, `407aeaf`); spec.md cites them | ✅ |
| II. Roadmap discipline | `phases.md` item + `specs/README.md` row 041 added; status report at the end | ✅ |
| III. Bilingual | every new string `t()` / `req.t()` with en + ar twins; names in the interface language | ✅ |
| IV. Design system only | kit components and token utilities; the hall page uses tokens; no hex | ✅ |
| V. One API envelope | new endpoints answer through `utils/response.ts` | ✅ |
| VI. Layered backend | Prisma only in repositories; billing → appointment one way through the board-field seam; the trigger is a migration | ✅ |
| VII. Secure by default | JWT on every route; §20 permissions (Appointments Update with scope for *Call*, Appointments Read for the feed, Payments Read for fee details, Branches Write for `call_mode`); audit on the call; no names on the hall page | ✅ |
| VIII. Multi-tenant data | new columns on organisation-scoped tables (RLS already forced); the counter upsert runs under the request's organisation; isolation test for the feed | ✅ |
| IX. Test what the spec promises | tests per FR (tickets incl. concurrency, call rules, feed privacy, fee gating, view switch, actions, Arabic) written first | ✅ |

No violation — *Complexity Tracking* is empty. Re-checked after Phase 1 (data-model, contracts): unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/041-waiting-room-table/
├── plan.md              # This file
├── research.md          # Phase 0 (R1–R10)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── endpoints.md     # call, calls feed, board fields, branch call_mode, preference
│   └── ui.md            # table, actions, switch, hall page, settings
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
server/
├── prisma/schema.prisma                                  # Appointment +5, Branch.call_mode, enum CallMode
├── prisma/migrations/20261024120000_waiting_room_table/  # columns, enum, trigger, partial unique index
├── src/modules/appointment/
│   ├── appointment.routes.ts                             # POST /:id/call, GET /calls
│   ├── appointment.controller.ts / .validator.ts
│   ├── appointment.service.ts                            # checked_in_by on arrival, callPatient
│   ├── appointment.calls.ts (new)                        # the calls feed (no patient fields)
│   ├── appointment.repository.ts                         # selects, call update, feed query
│   └── appointment.today.ts                              # card: ticket, checked_in_by, call fields; call_mode
├── src/modules/invoice/invoice.hooks.ts + invoice.service.ts + invoice.repository.ts   # fee_payments field
├── src/modules/branch/branch.validator.ts / .service.ts  # call_mode
├── src/modules/user/user.constants.ts                    # waiting_view preference
├── src/config/locales/{en,ar}/translation.json
└── tests/waiting-room/ (new)                             # tickets, calls, feed, fee payments, settings

client/
├── src/api/appointments.ts / branches.ts                 # types + call(), calls()
├── src/components/appointments/
│   ├── useTodayActions.tsx (new)                         # the card's actions, shared
│   ├── TodayCard.tsx                                     # renders the shared actions + ticket/call chips
│   ├── WaitingTable.tsx (new, lazy)                      # the table
│   ├── callSound.ts (new)                                # Web Audio chime + "user has interacted" guard
│   └── useCallWatcher.ts (new)                           # polls the feed in sound/display modes
├── src/components/dashboard/WaitingList.tsx              # Table / Cards switch, sections
├── src/pages/WaitingDisplay.tsx (new, lazy route /waiting-display)
├── src/pages/AdminBranchSettings.tsx                     # *Calling patients* card
├── src/preferences/store.ts                              # waiting_view
├── public/locales/{en,ar}/translation.json
└── src/test/…                                            # table, actions, switch, display, settings, Arabic
```

**Structure Decision**: the existing web-application layout (`server/` + `client/`); no admin or landing change.

## Complexity Tracking

> No constitution violations to justify.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
