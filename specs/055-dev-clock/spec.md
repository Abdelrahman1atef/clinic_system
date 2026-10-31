# Feature 055 — Dev clock (simulate the past or the future, development only)

**Branch**: `055-dev-clock` · **Lane**: 3 (H7 a new security switch `DEV_TIME_TRAVEL`; H2 the clock under sessions/JWT; H6
log/audit timestamps) — owner "go" given 2026-10-30 in the chat (scope **API + app**). **Merge only on the owner's "merge".**
Spec version **MVP v1.55** (after v1.53 and 054's v1.54 — renumber to the next free one when you merge).

**Written by** the planning session on 2026-10-30; **implemented by** another session. Read `AGENTS.md`, `CLAUDE.md` (the
`DEV_QUICK_LOGIN` notes), `server/src/modules/dev/*` (the pattern to copy: mounted only with a flag **and**
`NODE_ENV=development`), `client/src/pages/Login.tsx` (dev-only code behind `import.meta.env.DEV`), MVP spec App. B.

## Owner request (verbatim, 2026-10-30)

> "also i want to add for dev operatoins make in header controller for data like to sumiltat the future or past this for
> dev only" — scope chosen: **API + app** ("Moves the clock of the whole development API process and the browser together,
> so the Today board, check-in, visit category, reminders, jobs and reports all use the simulated date. Only with
> NODE_ENV=development plus a new DEV_TIME_TRAVEL=true flag (the API mounts nothing otherwise). Records saved while the clock
> is shifted carry shifted times; database defaults such as created_at stay real.")

## User stories

- **US1 (P1)** A developer opens the clinic app (Vite dev build, API with `DEV_TIME_TRAVEL=true`, `NODE_ENV=development`) and
  sees a **dev clock** control in the top header: the simulated date (or *Real time*), *−1 day*, *+1 day*, a date picker and
  *Reset*. Choosing a date moves the API's clock and the app's clock to that date (same time of day), and the page reloads.
- **US2 (P1)** With the clock moved, everything that asks "what is today / now" agrees: the Today board's default day, check-in
  (*not today* rules of §8 rule 28), the visit category window (§9 rule 23), reminders and other jobs run by the API process,
  report periods, the client's `localToday()` and date pickers.
- **US3 (P1)** Nothing of it exists outside development: production / test / staging builds have no control, no route
  (404), no clock change, even if `DEV_TIME_TRAVEL=true` is set by mistake; the client bundle carries no dev-clock code.
- **US4 (P2)** The shift survives an API restart (nodemon) until *Reset*; a coloured banner/badge says the clock is
  simulated, in both languages, so no one forgets.

## Functional requirements

- **FR-001** `config/env.ts`: `DEV_TIME_TRAVEL: flag('DEV_TIME_TRAVEL', false)`; `server/.env.example` and
  `deploy/env.production.example` list it `=false`; MVP App. B row. Enabled = `DEV_TIME_TRAVEL === true` **and** explicit
  `process.env.NODE_ENV === 'development'` (same guard shape as `devRoutesEnabled` in `modules/dev/dev.constants.ts`).
- **FR-002** `server/src/shared/dev-clock.ts`: `installDevClock(offsetMs)` replaces `globalThis.Date` with a `Proxy` over the
  real `Date` — `new Date()` with **no arguments** and `Date.now()` return real time + offset; every other form (`new
  Date(x)`, `Date.UTC`, `Date.parse`, `instanceof Date`, subclasses via `Reflect.construct(target, args, newTarget)`) behaves
  as the real one; `Date()` called as a function returns the shifted string. `setDevClockOffset(ms)`, `devClockOffset()`,
  `uninstallDevClock()` (tests). Timers, `performance.now()` and Redis TTLs are untouched (real time).
- **FR-003** Persistence: the offset lives in Redis `dev:clock:offset_ms` (no TTL). `server.ts` installs the clock at start
  **only when enabled**, reading Redis (0 when absent). One process in development; CLIs (`dist/cli/*`) are not shifted
  (they have `--at`).
- **FR-004** Routes in the dev module (mounted only when enabled, like quick-login, no authentication needed — development
  only — but behind `requireSameSiteRequest`): `GET /api/v1/dev/clock` → `{ offset_ms, now, today, timezone? }`;
  `PUT /api/v1/dev/clock` `{ date: 'YYYY-MM-DD' }` (keeps the time of day; or `{ offset_ms }`) → sets Redis + memory;
  `DELETE /api/v1/dev/clock` → offset 0. Validator for the body; responses via `utils/response.ts`; no audit entry (dev
  tooling, documented as an exception in the plan's constitution check — or log `dev.clock_changed` through `logEvent`).
- **FR-005** Client (dev builds only, `import.meta.env.DEV`): `client/src/dev/clock.ts` — before the first render
  (`main.tsx`), `await` a `GET /api/v1/dev/clock` (404 / error → do nothing) and install the same `Proxy` shift in the
  browser with the returned `offset_ms`. The import is dynamic inside an `if (import.meta.env.DEV)` so the production bundle
  drops it (assert with a bundle/source test like the quick-login one).
- **FR-006** `client/src/layout/DevClockControl.tsx` (lazy, dev builds only) in `TopHeader` before the Help button: badge
  *Simulated: 2026-11-15* (warning colour) or *Real time*; a popover with the date input, *−1 day*, *+1 day*, *Reset*; each
  change calls the API then `window.location.reload()`. Tokens only, en + ar strings, accessible names.
- **FR-007** The operator console (`admin/`) gets no control (the API clock is shared); note it in the help text.
- **FR-008** Docs: `CLAUDE.md` commands block (one line next to `DEV_QUICK_LOGIN`), `docs/operations/` not needed (never in
  production), `docs/rules.md` §11 browser walks may mention it.

## Success criteria

- **SC-001** With the clock set to a date D, `GET /appointments/today` without a date answers D, and the Today page shows D.
- **SC-002** `NODE_ENV=production|test` or the flag off → `/api/v1/dev/clock` 404 and `Date` is the real constructor
  (`globalThis.Date === RealDate`); the built client contains no `dev/clock` chunk.
- **SC-003** A JWT issued while shifted verifies while shifted (both use the shifted `Date.now`); *Reset* followed by a
  refresh does not lock the developer out (if it does, document: sign in again — acceptable in development).
- **SC-004** Unit tests of the `Proxy` (no-arg vs arg constructor, `Date.now`, `instanceof`, `Date.UTC`, uninstall).

## Out of scope

Per-user clocks (would need every `new Date()` replaced by a clock service — 113 server files); shifting Postgres `now()`
(database defaults stay real — documented); production use of any kind.
