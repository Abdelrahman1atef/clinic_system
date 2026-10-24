# Research: Waiting-room table (041)

## R1 — Where the ticket is assigned

- **Decision**: a `BEFORE INSERT OR UPDATE` trigger on `appointments`: when `NEW.check_in_time IS NOT NULL` and
  `NEW.ticket_number IS NULL`, take the next value of the counter `ticket:<branch_id>:<YYYY-MM-DD of NEW.date>` from
  `sequence_counters` (the same `INSERT … ON CONFLICT DO UPDATE … RETURNING` the app's `nextSequenceTx` uses) and store it.
- **Rationale**: four code paths stamp the arrival (`transition` to Checked-in / Awaiting payment, the walk-in check-in through
  `transition`, `applyEncounterTransition` to In-progress, the walk-in visit's `createWalkInVisitAppointment` insert). A trigger
  covers all of them, and any future one, in the same statement; the upsert's row lock serialises simultaneous arrivals of one
  branch-day (FR-004) and the row only ever grows (FR-002 never reused). `ticket_number IS NULL` keeps it stable (FR-003): a
  re-book clears `check_in_time` but not the ticket, so a later arrival keeps the number.
- **Alternatives**: app code at each path (four places to keep in step, easy to miss the encounter paths); a Postgres
  `SEQUENCE` per branch-day (DDL at run time, not RLS-scoped).
- **RLS**: the trigger runs as the invoking role; `sequence_counters` is organisation-scoped and the request's transaction
  already carries `app.organization_id` (config/db.ts), as do jobs and CLIs (`runAsOrganization`); the insert uses
  `NEW.organization_id` (filled by the existing child trigger order — appointments carry `organization_id` themselves).

## R2 — `checked_in_by`

- **Decision**: written by the service where the actor is known, only when the arrival is new (`check_in_time` was null):
  `transition`, `applyEncounterTransition` (In-progress from Scheduled/Confirmed), and the walk-in visit insert. Nullable FK to
  `users` (`ON DELETE SET NULL`).
- **Rationale**: a trigger cannot know the user without a new per-request setting; the three writes are already in the service.
- **Alternatives**: read it from the audit log on every board load (slow, and the log is asynchronous).

## R3 — Fee payments on the board

- **Decision**: a new board field `fee_payments` registered by the billing module (`invoice.hooks.ts`), loaded only when the
  actor holds **Payments Read** (`permissionService.effectivePermissions`): payments and refunds of each appointment's **live
  check-in invoice** (`invoices.appointment_id`), oldest first, with `received_by` user (id, names, employee number). Others get
  the fallback `null`.
- **Rationale**: keeps the appointment module free of billing imports (the 037 seam); the gate is the same §20 grant that
  already guards payment rows.
- **Alternatives**: put payments on the appointment response (breaks layering), show the invoice creator (not who took money).

## R4 — Call

- **Decision**: `POST /appointments/:id/call` — Appointments Update with scope (`getAppointment(id, actor, scope)`), status must
  be `checked_in` (else 409 `appointment.not_callable`), compare-and-set on status, sets `called_at = now`, `called_by`,
  `call_count + 1`. Audited by the audit middleware as an appointment update (status unchanged; the diff shows the call fields).
  Board cache invalidated like any appointment write.
- **Alternatives**: a separate `appointment_calls` history table (more than the board needs; the audit log keeps history).

## R5 — Calls feed

- **Decision**: `GET /appointments/calls?branch_id&date` (Appointments Read, own scope narrows to the provider): the day's
  appointments with `called_at`, newest first, at most 20 — `{ call_mode, calls: [{ appointment_id, ticket_number, called_at,
  call_count, called_by_id, provider: { id, name, name_ar }, room: { id, name } | null }] }`. **No patient field is selected**
  (FR-016 is enforced by the query, tested by asserting the answer has no patient key).
- **Rationale**: one small read serves the hall page and the boards' chime; `call_mode` travels with it so both follow a
  change on the next poll.

## R6 — Call mode

- **Decision**: enum `CallMode { table, sound, display }` on `branches.call_mode` (default `table`), set through the existing
  `PUT /branches/:id` (Branches Write = Owner, Admin). The Today answer carries `call_mode` for the board's branch.
- **Rationale**: per branch (each branch has its own hall); one field, three presets matching the owner's "alone / bigger place".

## R7 — The chime

- **Decision**: Web Audio API — a two-tone 0.6 s sine chime synthesised in the browser (`callSound.ts`), no audio asset, no
  dependency. Browsers allow sound only after a user gesture: boards play it only after the page has had a pointer or key event
  (tracked once), and the hall page shows *Start* until clicked.
- **Alternatives**: an mp3 in `public/` (an asset to licence and cache; no benefit).

## R8 — Polling

- **Decision**: in `sound` / `display` modes, open boards poll the calls feed every 5 s (`useCallWatcher`) and chime for a new
  `called_at` whose `called_by_id` is not the viewer; when a new call is seen, the board reloads its cards too. The hall page
  polls every 5 s. `table` mode keeps the board's existing refresh. Polling pauses while the tab is hidden.
- **Rationale**: no websocket infrastructure in the stack; 5 s meets "within 10 seconds" (SC-003) with margin.

## R9 — Sharing actions between the cards and the table

- **Decision**: extract `TodayCard`'s action logic into `useTodayActions(card, options)` returning ordered action descriptors
  `{ key, label, icon, run, busy, tone, primary }` plus a `dialogs` element (payment, admit unpaid, intake). `TodayCard` renders
  them as today (buttons); `WaitingTable` renders the primary ones as icon buttons (kit `Button iconOnly` + `Popover` tooltip/
  label) and the rest in a *More* `Popover` menu. *Call* is a new descriptor in both views.
- **Rationale**: one place decides which action a status and a permission allow (no drift between views; existing card tests
  keep guarding the logic).

## R10 — Bundle budget

- **Decision (as built)**: `WaitingDisplay` is a `React.lazy` route; the table is **eager** — a lazy `WaitingTable` made the bundler
  (rolldown) move the router into a shared chunk of its own, +7 KB on the first download. Room was made instead by opening the
  appointment dialog (Today page), the payment dialog and the intake dialog on demand: the first download went from 266.6 KB
  (master) to 252.4 KB with the table included.
- **Rationale**: the budget is 267 KB; dialogs open after a click anyway, the table shows at once.
