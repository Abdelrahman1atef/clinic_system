# WP-14 | T096 — Secure activation, deduplication and missed-event recovery

**What this specifies.** The path between a stored notification row and a surface outside the app: what the surface is told to open, what stops the same event being shown twice, and how a surface that was closed catches up on what it missed. T093 qualified the platform API and T094 owns the tray; this is the contract between them and the row.

**The suite it answers.** NOTIFY-09: *"Multi-page replay, concurrent reads, expired cursor and restart recover every retained unread event once."* The word that does the work is **once**.

## 1. What exists, read at `3415cc58`

- **The page is stable.** T092-01 replaced the offset page with a keyset cursor over `(created_at, id)`, unread is a filter rather than an ordering, and `skip` is the deprecated path kept for one release (`notification.repository.ts:89-105`, `notification.service.ts:353`). A client catching up over several pages cannot miss a row because it read one.
- **The dedupe primitive is a constraint, not a check.** `createMany({ skipDuplicates: true })` over a partial unique on `(user_id, event_key)` (`notification.repository.ts:24-26`). Two writers racing the same event produce one row, and no code decides it.
- **Two events carry an `event_key` prefix** - `unpaid-admission:<id>` and `message-failed:<message>` - and the rest write one row per event with no key at all (T092-05's audit table). So dedupe today covers those two; the others rely on the event happening once.
- **The native contract is typed and redacted.** `NativeNotification` is five fields and the envelope two, rendered through `nativeRender` (`notification-native.ts`), with the redaction case holding it.
- **Delivery is polling.** The bell asks; nothing pushes.
- **Retention is 90 days** for read rows (`RETENTION_DAYS`), so "every retained unread event" has a bound that already exists.

## 2. What T096 adds

1. **A delivery record.** The row says a person has a notification; it does not say whether a surface ever showed it. A restart, a second machine or a closed app is indistinguishable from "shown and ignored" without one. The record is per surface (installation) and holds the notification id and when it was handed over - not the text, and not a read flag, because showing something is not reading it.
2. **Activation that the server can still refuse.** `action_url` is a client route, and the surface opens it. The rule: the route is checked where it is built (it comes from the notification's own row, never from the surface), and the app re-checks the session on arrival - so a stale notification on a lock screen opens a sign-in, not a patient. A surface that could name its own destination would be a link a notification could be made to carry.
3. **Recovery that is bounded by the cursor.** A surface that was closed asks from its last cursor; the server answers the same keyset page a screen gets. A cursor older than retention is refused with a message that says to start again, not silently reset - a silent reset looks like "nothing was missed".

## 3. The three questions this spec answers, and the fourth the owner answered

**What happens to a key across a restart.** The `event_key` is in the row, so the dedupe survives the process: after a restart the same event writes nothing new. What does *not* survive is the delivery record unless it is stored - which is why §2.1 is a record and not memory. A surface that restarts re-reads its record and does not re-show what it already showed.

**What happens when the same key arrives twice in one poll.** The row is one, because the constraint collapsed the writes. The envelope can still contain it twice if a caller assembles it from two reads - so the envelope is built from one query, and the case asserts a duplicated input produces one item.

**What happens when the row is written and the delivery then fails.** The row stays, unread, and the surface's next poll sees it. Delivery is not a transaction with the write: a notification that could not be shown is a notification a person has not seen, and the unread count already says so. Nothing is marked delivered that was not handed over.

**A delivery that failed hours ago is counted, not shown - decided by the owner, 26 December 2026.** When a surface returns and the handover it missed is older than its delivery window, the row is marked delivered to that surface and stays unread: it appears in the count and in the list, and it raises no toast. His reason: a toast for an appointment that has already happened is noise on a reception screen, and the count still says something is waiting. The delivery record is what makes this one condition rather than a special case - the same row that says what a surface was handed says how long ago, and the window is a constant beside it.

## 4. The two entry conditions from T093, carried in

- The delivery path reads `NOTIFICATION_EVENTS` for each event's keys rather than naming them again; a listener that names a key outside the registry fails a case. Today only a test reads the registry, so "covered by construction" is structural.
- The delivery path renders through `nativeRender`, and the evidence is a case on that path: #826 is done when the case exists and passes, and no wording anywhere stands in for it.

## 5. Evidence T096 owes

Cases for: a restart re-showing nothing it already showed; one key twice in one poll producing one item; a row written and the delivery failing, with the row still unread and the count still true; a cursor older than retention refused with its own message; and a replay over more than two pages recovering every retained unread event exactly once (NOTIFY-09's own sentence). The last is the one that fails today if the record is memory, which is the point of §2.1.
