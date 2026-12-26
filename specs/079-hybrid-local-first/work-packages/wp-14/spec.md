# WP-14 | T092 · Audit of notification events, preferences and delivery behaviour

**Status: Specified.** This document audits what the tree does today against FR-053 to FR-056, G54, G55 and the three suites T092 owns (NOTIFY-01, NOTIFY-02, NOTIFY-03), and specifies the changes the following children build. It implements nothing. Read at master `ba2c0748` on 26 December 2026.

## 1. Objective and boundaries

**Included.** The stored staff notification: what creates one, what it carries, how a client reads it, how a read is recorded, how a duplicate is refused, and the three properties the Windows-native delivery in T093/T094 depends on - a stable catch-up, a privacy rule for what may leave the clinic's screen, and a preference surface that decides what a person is told at all.

**Excluded.** The Windows-native APIs themselves (T093), tray and minimized behaviour (T094), the administration screens (T095), the delivery bridge's implementation (T096) and the offline and performance proof (T097). T092 states the contract those need; it does not build it.

**Non-goals.** No change to what a notification *means*: the events that create one today keep creating one. No new channel. No claim that the web bell is replaced - FR-053 preserves it.

## 2. Existing implementation, read rather than assumed

| Claim | Where | State |
|---|---|---|
| A notification is a stored row per user, with translation keys and their values instead of text | `server/prisma/schema.prisma` `model Notification` - `title_key`, `body_key`, `params Json`, `action_url`, `event_key`, `is_read`, `read_at` | **Confirmed.** The reader's language decides the text, which is why the row stores keys. |
| The list is the caller's own, unread first then newest, paged by `skip`/`take` | `server/src/modules/notification/notification.repository.ts:67-73` - `orderBy: [{ is_read: 'asc' }, { created_at: 'desc' }, { id: 'desc' }]`, `skip`, `take` | **Confirmed**, and the ordering is the finding in §3.1. |
| Reading one and reading all are recorded | `notification.service.ts`, entity `notification` (`notification.constants.ts` `NOTIFICATION_ENTITY_TYPE`) | **Confirmed.** |
| A duplicate is refused by the database, not by a check | `notification.repository.ts:24-26` - `createMany({ skipDuplicates: true })` over the partial unique `(user_id, event_key)` | **Confirmed.** `event_key` is set for the once-per-day summary and once-per-campaign rows. |
| Read rows are deleted after 90 days | `notification.constants.ts` `RETENTION_DAYS`, daily cleanup | **Confirmed.** |
| The unread count is cached per user for at most a minute and cleared when their rows change | `notification.constants.ts` `COUNT_TTL_SECONDS`, `countKey`, `notification.service.ts:115-118` | **Confirmed.** |
| Events that create notifications today | `notification.listeners.ts` (appointment events, bulk moves), `notification.bills.ts` (an unpaid admission), `notification.activity.ts` (message failures, failed summary) | **Confirmed**: appointment created/rescheduled/cancelled/updated, bulk moved/received/cancelled, a bill left unpaid, a message that failed, the daily failed-message summary, a campaign completed or cancelled. |
| Delivery to the client is polling | `client/src/layout/AlertsBell.tsx` on `POLL_INTERVAL_MS` and `ACTIVITY_POLL_MS`; no `text/event-stream`, `EventSource`, socket or push transport anywhere in `server/src` | **Confirmed.** There is no server-push path to preserve; FR-053's "preserve" is about the API and the bell. |
| A per-user or per-type notification preference exists | searched `schema.prisma` for a notification preference model and `server/src` for a preference read | **Missing.** Nothing decides whether a person is told about an event, only whether their role sees the screen. |

### 2.1 Every event that creates a notification, held to the tree

T092-05: the list below is not a description of the tree, it is checked against it. `server/tests/notifications/event-audit.test.ts` scans `src` for every call that creates a notification and compares the files it finds with this table, in both directions - a file that creates one and is not named here fails, and a row here whose file no longer creates one fails too. The row above says which events exist; this one says where.

| Source file | What it reports | `event_key` | Type |
|---|---|---|---|
| `modules/notification/notification.listeners.ts` | An appointment booked, moved, cancelled or changed, to its provider; an admission left unpaid; bulk appointments moved, received or cancelled; a message that failed | `unpaid-admission:<id>`, `message-failed:<message>`; none for the appointment and bulk notices | `appointment`, `alert` |
| `modules/additional-cost/additional-cost.service.ts` | An additional-cost request decided, to the people who asked | none | `alert` |
| `modules/notification/notification.activity.ts` | A visit activity - a payment, a refund or an appointment event - to the branch's members and to the people who can update appointments | the activity's own `event_key` | `payment`, `appointment` |
| `modules/care-episode/care-episode.notifications.ts` | Responsibility for a care episode passing to someone | `care-episode:<id>:responsibility:<revision>` | `system` |
| `modules/clinic-einvoice/clinic-einvoice.notices.ts` | An e-invoicing onboarding or switch outcome | none | `system` |
| `modules/invoice/invoice.return.ts` | A procedure-return request decided | none | `alert` |
| `modules/invoice/invoice.discount-notice.ts` | An invoice discount request raised, approved or declined, to the people who can update discounts and services | `invoice-discount:<request>:<status>` | `alert` |
| `modules/lifecycle/lifecycle.notices.ts` | A clinic lifecycle notice (trial ending, suspension, closure) | none | `system` |
| `modules/limit/limit.service.ts` | A usage limit reached or about to be | none | `system` |
| `modules/subscription/subscription.notices.ts` | A billing outcome (payment failed, cancelled, resumed) | none | `system` |
| `modules/support-session/support-session.service.ts` | A support session requested, approved, declined or ended | none | `system` |
| `modules/staff-chat/staff-chat.service.ts` | A staff message to a colleague, written in the same transaction as the message and through the locked-user creator | `staff-chat:<message>` | `system` |
| `modules/trial/trial.service.ts` | A trial notice (started, ending, ended) | none | `system` |

**What the table shows and the row above did not.** The row named three files and the tree has **thirteen** creators. Of the three names, one creates a notification (`notification.listeners.ts`), one builds an activity payload **and sends it** (`notification.activity.ts`, at its own `createForUsers` call), and one only builds a payload (`notification.bills.ts`, which has no creator call at all). So **one of the thirteen was named and twelve were not**, and the row named one thing that is not a creator - the disagreement T092-05 exists to make impossible: the row was written from the files a notification task touched, not from the files that notify.

**And the first version of the check had the same defect one level down.** Its scan matched `notificationService.<method>(` and nothing else, so it read ten files and reported agreement with a ten-row table while three files - `notification.activity.ts`, `invoice.discount-notice.ts` and `staff-chat.service.ts` - called a creator they had imported by name and were invisible to it. The scan now follows the import: a creator reached through the service, imported by name, or reached through a namespace import counts, and a file that writes notification rows through the repository counts too. The floor in the check is thirteen, which the narrow scan could not reach, and four fixture cases hold each shape - including the one that must *not* count, another module's own `createWithin`.

## 3. Findings

### 3.1 The page a client asks for is not the page it gets back

`skip`/`take` over `orderBy [is_read asc, created_at desc, id desc]` is an offset page over a list that **reorders itself while it is being read**. Reading one notification moves it out of the unread group to the read group, so every row after it shifts by one and the next `skip` lands one row later than intended: a client catching up over more than one page silently misses notifications, and a client that re-reads the same page sees a row twice. The prompt's "stable catch-up beyond two pages despite read reordering" is exactly this, and it is a defect in the current contract, not a gap the bridge introduces.

A keyset cursor (`created_at`, `id`) is stable under reordering because it names a position in a fixed order rather than counting rows. The unread-first ordering cannot be keyset-paged as it stands, so the contract has to choose: page by `created_at, id` and let the client sort unread-first for display, or keep two lists (`unread=true` and the rest) each keyset-paged. §4 makes that choice.

### 3.2 A notification carries a patient's name, and a Windows notification would show it

`notification.listeners.ts:122` puts `patient: { name, name_ar }` in `params`, and the appointment rows carry a `patient` value too. That is fine on a screen behind a clinic sign-in. It is not fine on a Windows notification, which renders on the lock screen of a shared reception machine and stays in the Action Center after the user has signed out. FR-056's privacy requirement has no rule in the tree today because nothing has ever rendered a notification outside the app.

The rule this task specifies: **the native surface shows the translated title and a body that names no patient, no phone number and no clinical term.** The full text stays in the app behind the session. That means the body key a native notification uses is a second key beside `body_key`, or a redaction function over the resolved text; §4 decides which, and T095 owns the catalogue.

### 3.3 There is no preference model, so FR-055 has nothing to extend

Every user is told every event their role's scope produces. `notification.listeners.ts` decides recipients from role and branch, and no row anywhere says "this person does not want the daily summary" or "not on this machine". T095 is specified as *extending* notification administration and user preferences, and there is nothing to extend.

That is not automatically a defect - FR-055 could be satisfied by an administration surface alone - but the task's own wording ("user preferences") and NOTIFY-04/05/06 assume a per-user dimension exists. §4 records the decision and what it costs.

### 3.4 Session expiry during a poll is answered, not absorbed

`authenticate` answers 401 `errors.unauthorized` (or `errors.session_revoked`), and the bell has no path for that today beyond the app's general 401 handling. T119's NOTIFY-08 asks that idle-session expiration survive background polling: a poll that fires after the session expired must not extend the session, and must not silently look like "no new notifications". This task specifies the observable rule (the poll's 401 is the same 401 the app already handles, and the bell stops polling rather than retrying into the wall); T119 proves it.

### 3.5 What is already right, and should not be rebuilt

- The row stores keys and values, so a native surface can render in the reader's language with no second store.
- `event_key` with a partial unique plus `skipDuplicates` is the dedupe primitive T096 needs; it exists and is enforced by the database.
- The unread count is cached with a short TTL and invalidated on write, which is the right shape for a poll every few seconds.
- Reading is audited, and the audit names the entity rather than the content.

## 4. Required changes

1. **A stable cursor, stated as a contract.** `GET /notifications` gains a keyset cursor over `(created_at, id)`, returned as an opaque token, and keeps `unread` as a filter rather than an ordering: `unread=true` is one keyset-paged list, the default is another, and the unread-first presentation becomes the client's business. The offset `skip` stays accepted for one release with the old behaviour documented as lossy, so an installed client does not break on upgrade; T096 removes it.
2. **A privacy rule with a test.** A notification that can be delivered natively carries a body that names no patient. Two candidates: a `native_body_key` per event (explicit, one catalogue entry per event, T095's to maintain), or a redaction function that drops the `patient` and `phone` params before rendering (cheaper, and it cannot forget a new event). The specification chooses the redaction function plus a test that fails when a listener adds a patient-bearing param to an event that is natively deliverable, because the failure mode of the key approach is a new event that nobody gave a native key to and that therefore shows the full text.
3. **A per-user preference model, minimal.** One row per `(user, organization, type, channel)` with `enabled`, `channel` being `in_app` and `native`, defaulting to enabled so no existing user loses a notification. NOTIFY-04/05 extend the surface; this task only makes the dimension exist and states the default. Whether a user may switch off a *safety* notification (a failed message that a patient never received) is an owner decision - §5.
4. **The delivery contract T093/T094 consume.** What a native surface is given: the rendered title, the redacted body, the action URL, the notification id (for dedupe across restarts), the event key, and the unread count. Nothing else - not `params`, not the user's tokens.
5. **The polling rule for an expired session.** A poll answered 401 stops the poll loop and hands the 401 to the app's existing session handling; it never retries with the same token, and it never reports "no new notifications".

## 5. Decisions, blockers and assumptions

| Item | Kind | State |
|---|---|---|
| Page by keyset, not offset | **Decided here** | §3.1 is a defect with one fix; the alternative is documenting a lossy page as intended behaviour. |
| Redaction function over a second body key | **Decided here** | A missing native key fails open (full text on a lock screen); a redaction function fails closed. The cost is that the native body is the same text minus the redacted values, which is a smaller loss than a privacy leak on a shared machine. |
| Preferences default to enabled | **Decided here** | A new dimension must not change what existing users receive; anything else would silently stop notifications on upgrade. |
| **May a user switch off a safety notification?** | **Owner decision** | A failed patient message, or a bill left unpaid, is a notification whose whole purpose is that somebody acts. If a user can disable it, the clinic loses the signal; if they cannot, the preference surface has an exception that must be explained in the UI. This is a policy call about the clinic's own operation, not an engineering one. Options and a recommendation are in §6. |
| Notification retention of 90 days | Assumption, unchanged | Nothing in this task's requirements asks to change it; T097's privacy proof should confirm read rows really are gone at 90 days. |
| OPS-10 hosted walk | Blocker, inherited | The console claims in T095 remain assumptions until the owner walks a hosted installation (WP-02's row). |

## 6. The one owner decision, with options

**Should a user be able to switch off a notification that exists to make someone act?**

- **Option 1 - no exceptions: every type is switchable.** Simple to explain, simple to test, and the clinic's protection is that the underlying event (a failed message) is still visible where it happened. Risk: a receptionist turns off "message failed" and nobody notices patients are not being reached.
- **Option 2 - a fixed non-switchable set, named in the UI.** The set is `alert` (a message that failed) and the unpaid-admission bill, which are the two the tree creates with a "somebody must do something" purpose; everything else is switchable. The screen shows the fixed ones greyed with a one-line reason. Cost: the set becomes a product decision that has to be maintained as events are added.
- **Option 3 - switchable, with a daily summary of what was suppressed.** Nothing is lost, because the suppressed events arrive once a day. Cost: the summary is a second delivery path, and it is exactly the thing a user switched off.

**Recommendation: option 2**, with the set defined by the notification's type rather than by the event, so a new event inherits a decision instead of needing one. It keeps the clinic's signal intact, it gives the preference surface one explained exception rather than a growing list, and it is the only option that does not need a new delivery path. It is the owner's call because it decides what the clinic can and cannot choose to stop hearing.

## 7. Trace

FR-053 (preserve web notifications and sounds) → §3.5, §4.1; FR-054 (Windows-native delivery) → §4.4, T093/T094; FR-055 (administration and preferences) → §3.3, §4.3; FR-056 (privacy, missed events, session rules) → §3.1, §3.2, §3.4, §4.2, §4.5; FR-083 reviewed and not touched. G54 → NOTIFY-01/02/03 (the bridge's three properties); G55 → NOTIFY-04/05/06 (preferences); G67 → NOTIFY-08 (idle session). OD-18 and OD-40 reviewed: neither changes this task; no execution is authorized by this document.
