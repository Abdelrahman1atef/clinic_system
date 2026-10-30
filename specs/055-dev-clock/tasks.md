# Tasks — 055 Dev clock

**Input**: [spec.md](./spec.md). Lane 3 (owner go 2026-10-30, scope API + app; merge on "merge"). Tests first, seen failing.
One test process on the machine. No separate plan.md: the design is in the spec's FRs (small, one pattern — `modules/dev`).

**Constitution check** (record in the commit/report): layering ✔ (routes → validator → controller → service; Redis only
through `config/redis`), responses ✔, i18n en + ar ✔, tokens ✔; **audit exception**: dev-only tooling never mounted outside
development — log `dev.clock_changed` via `shared/log/events.ts` instead of an audit entry; security: double guard (flag +
explicit `NODE_ENV=development`), the production bundle has no dev code, `deploy/env.production.example` keeps it false.

## Phase 1 — Setup
- [ ] T001 Branch `055-dev-clock` (pushed with this spec); `git merge origin/master`; conflict check (AGENTS §2)
- [ ] T002 MVP amendment (next free version): App. B `DEV_TIME_TRAVEL`; the dev-tooling paragraph where `DEV_QUICK_LOGIN` is
      described (§6 / App. B) — development only, both guards, API + app, database defaults stay real

## Phase 2 — Tests first (run red)
- [ ] T003 [P] `server/tests/shared/dev-clock.test.ts` — the Proxy (FR-002, SC-004), set/uninstall
- [ ] T004 [P] `server/tests/dev/dev-clock.test.ts` — routes mounted only with flag + development (copy
      `tests/dev/quick-login-guard.test.ts`), GET/PUT/DELETE, validation 422, Redis persistence, `GET /appointments/today`
      default day follows the clock (SC-001), same-site guard
- [ ] T005 [P] `server/tests/architecture/` — `installDevClock` is imported only by `server.ts` and the dev module; `env.ts`
      default false; `deploy/env.production.example` has `DEV_TIME_TRAVEL=false`
- [ ] T006 [P] client: `src/test/dev/clock.test.ts` (install from the API answer; 404 → nothing), `src/test/layout/
      DevClockControl.test.tsx` (badge, −1 / +1 / date / Reset call the API then reload; en + ar), a source test that
      `main.tsx` imports `./dev/clock` only inside `if (import.meta.env.DEV)`

## Phase 3 — Server
- [ ] T007 `config/env.ts` flag + `.env.example` + `deploy/env.production.example`
- [ ] T008 `shared/dev-clock.ts`; `server.ts` installs it when enabled (before the queues/schedulers start)
- [ ] T009 `modules/dev`: constants (`devClockEnabled`), validator, service (Redis `dev:clock:offset_ms`), controller, routes;
      mount in `app.ts` next to quick-login under the same guard style; `logEvent('dev.clock_changed', …)` (add to the catalogue)

## Phase 4 — Client
- [ ] T010 `client/src/dev/clock.ts` + `main.tsx` (await before render, dev builds only); `api` helper inside the dev file (the
      architecture test allows axios only in `api/client.ts` — add `api/dev-clock.ts` using the shared instance instead)
- [ ] T011 `layout/DevClockControl.tsx` lazy in `TopHeader` (dev builds only); locales en + ar

## Phase 5 — Polish
- [ ] T012 Gate: server typecheck, lint, `tests/dev`, `tests/shared`, `tests/architecture` (one file per process), the folders the
      Proxy could disturb (`tests/auth`, `tests/appointments` one file each); client typecheck, lint, 4 shards, build:check
      (confirm no dev chunk in `dist`); a browser check if the ports are free (AGENTS §3)
- [ ] T013 Docs: `CLAUDE.md` command line, `phases.md`, `specs/README.md`, `docs/status-report.md` row + hand-off, quickstart
- [ ] T014 Commit, push, report; wait for "merge"; tick the queue entry
