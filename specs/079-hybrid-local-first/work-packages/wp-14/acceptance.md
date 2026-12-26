# WP-14 | Acceptance for T092

Companion to [`spec.md`](spec.md) and [`tasks.md`](tasks.md). Automated only; OD-40 approves the §32 method and no execution is authorized.

## 1. NOTIFY-03 · A client catches up without losing anything

1. **No skipped rows under reordering.** Page a list, mark a row in the first page read, then ask for the next page with the cursor: every row appears exactly once across the two pages. The same case against the offset path is expected to fail, and is the reason the cursor exists.
2. **No duplicates across a re-read.** The same cursor asked for twice returns the same page.
3. **A cursor survives an insert.** A notification created between two pages does not shift the boundary.
4. **The unread filter pages independently.** `unread=true` paged to exhaustion returns exactly the unread rows that existed when paging began.

## 2. NOTIFY-02 · Nothing leaves the app that should not

1. **Redaction holds.** For every event that can be delivered natively, the rendered body contains no patient name, no phone number and no clinical term from `params`.
2. **The rule cannot be forgotten.** A listener that adds a patient-bearing param to a natively deliverable event fails the suite. This is the case that makes the redaction a rule rather than a habit.
3. **The app is unaffected.** The in-app body still carries the full text for the same notification.

## 3. NOTIFY-01 · The contract the native surface needs exists

1. **The shape is complete.** A native surface can be built from the contract alone: title, redacted body, action URL, notification id, event key, unread count.
2. **The shape carries nothing else.** No `params`, no tokens, no session material.
3. **The unread count is available where the bell already reads it**, with the same one-minute cache, so a native surface does not add a second source of truth.

## 4. Preferences (NOTIFY-04, contributed)

1. **Default is what exists today.** A user with no preference rows receives exactly the notifications they receive now.
2. **A disabled type is silent** and produces no row.
3. **A fixed type refuses the write** and the refusal names the type and the reason.
4. **Isolation.** One clinic's preferences never decide another's.

## 5. Regression that must stay green

| Area | Test |
|---|---|
| The notification list, read and read-all contract | `server/tests/notifications/` |
| The audit of a read | the audit suite's `notification` entity cases |
| Retention cleanup | the daily cleanup's own suite |
| The client bell's polling | the web build and its tests |

## 6. Performance budgets

None new for T092: the cursor replaces an offset on an indexed order (`(user_id, is_read, created_at)` exists), and the redaction runs over a row already loaded. T097 owns the delivery budget, and a number here without a measurement is what OD-40 forbids.

## 7. Security and privacy

- The privacy rule is a redaction function, not a second catalogue: a missing catalogue entry fails open, a redaction function fails closed.
- Nothing in the delivery contract is behind the session, which is the point of stating it as a shape.
- The preference table is a tenant table and is classified for export and deletion like the rest.
