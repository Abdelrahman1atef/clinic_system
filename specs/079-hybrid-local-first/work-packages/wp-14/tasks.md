# WP-14 | Local task register for T092

Children of T092 only. T093 to T097 and T119 belong to the same package and are not specified here. Each child has one accountable lead, its own order, tests and evidence requirement. No run record exists yet and this file does not create one.

## WP-14-T092-01 · A page a client can trust while it is reading it

- **Master task:** T092 · **Suites:** NOTIFY-01, NOTIFY-03 · **Evidence:** `EV-T092-01-NOTIFY-03`
- **Lead:** notification · **Order:** 1 · **Depends on:** nothing
- **Affected paths:** `server/src/modules/notification/notification.repository.ts` (`findPage`), `notification.service.ts`, `notification.validator.ts`, `docs/api/openapi.json`, `client/src/api/notifications.ts`
- **Work:** a keyset cursor over `(created_at, id)` returned as an opaque token and accepted as the only paging input the next release documents; `unread` demoted to a filter so the default list and the unread list are each keyset-paged; `skip` kept for one release with its lossiness stated where a client reads it
- **Tests:** reading a row between two pages does not skip or duplicate the rows after it; a cursor survives a row inserted ahead of it; the unread filter and the default list page independently; the offset path still answers
- **Acceptance:** a client paging a list that reorders under it receives every notification exactly once
- **Rollback:** drop the cursor, keep the offset

## WP-14-T092-02 · What may leave the app

- **Master task:** T092 · **Suites:** NOTIFY-01, NOTIFY-02 · **Evidence:** `EV-T092-02-NOTIFY-02`
- **Lead:** notification · **Order:** 1 (parallel with T092-01) · **Depends on:** nothing
- **Affected paths:** a redaction function beside `notification.constants.ts`, the delivery contract in T092-04, `server/tests/notifications/`
- **Work:** a function that renders a notification for a surface outside the session - the resolved title, and a body with the patient-bearing and phone-bearing values removed; the in-app text unchanged
- **Tests:** a notification whose `params` carry `patient.name` renders without it; a new listener that adds a patient-bearing param to a natively deliverable event fails the suite rather than passing silently; the in-app body still carries the full text
- **Acceptance:** no native render can contain a patient name, a phone number or a clinical term, and a new event cannot be added without meeting that rule
- **Rollback:** remove the function; nothing in the app path calls it

## WP-14-T092-03 · The preference dimension

- **Master task:** T092 · **Suites:** NOTIFY-04 · **Evidence:** `EV-T092-03-NOTIFY-04`
- **Lead:** notification · **Order:** 2 · **Depends on:** the owner's answer in `spec.md` §6
- **Affected paths:** `server/prisma/schema.prisma`, a migration, `server/src/modules/notification/`, `server/src/shared/tenant-tables.ts`
- **Work:** one row per `(user, organization, type, channel)` with `enabled`, defaulting to enabled; the switchable set defined by the notification's type, so a new event inherits a decision; the recipient resolution in `notification.listeners.ts` reads it
- **Tests:** a user with no rows receives exactly what they receive today; a disabled type produces no row; a type in the fixed set refuses the write and says why; two clinics' preferences do not leak
- **Acceptance:** a person can say what they are told, and cannot stop the notifications the clinic needs someone to act on
- **Rollback:** drop the table; the default is the current behaviour

## WP-14-T092-04 · The contract the native surface consumes

- **Master task:** T092 · **Suites:** NOTIFY-01, NOTIFY-02, NOTIFY-03 · **Evidence:** `EV-T092-04-CONTRACT`
- **Lead:** specification · **Order:** 2 · **Depends on:** T092-01, T092-02
- **Work:** the typed shape a native surface is handed - rendered title, redacted body, action URL, notification id, event key, unread count - and what it is never handed (`params`, tokens, anything behind the session)
- **Tests:** none of its own; T093 and T094 assert against it
- **Acceptance:** T093 can be written without inventing a field, and nothing in the shape is a value the privacy rule forbids
- **Rollback:** not applicable (documentation)

## WP-14-T092-05 · The audit's completeness

- **Master task:** T092 · **Suites:** NOTIFY-01, NOTIFY-02, NOTIFY-03 · **Evidence:** `EV-T092-05-AUDIT`
- **Lead:** verification · **Order:** 3 · **Depends on:** T092-01 to T092-04
- **Work:** every event that creates a notification today named with its listener and its `event_key`, checked against the tree rather than the list in `spec.md` §2; every claim in that table re-read
- **Tests:** the list of events is generated from the listeners and compared with the document, so a new event that the document does not name fails
- **Acceptance:** the document and the tree cannot disagree about which events exist
- **Rollback:** additive

## T093's entry conditions, recorded here because two of them are consequences of this package's own merges

T093 (Windows-native notification APIs) is not specified in this file. Two conditions on it are fixed now, so the merge that created them does not leave them to be rediscovered:

1. **The listeners draw their keys from `NOTIFICATION_EVENTS`.** `server/src/modules/notification/notification.constants.ts` now carries the registry, and nothing in `server/src` reads it yet - so "covered by construction" is structural only. T093's delivery path takes each event's keys from the registry rather than naming them again, and a listener that names a key outside it must fail a test. A registry nothing reads is a list.
2. **The delivery path renders through `nativeRender`.** `server/src/shared/notification-native.ts` redacts what a notification may show outside the session, and the latent defect it was written for (notification parameters carrying patient names, tracked in #826) stays latent until the native delivery path calls it. A merge that mentions the issue is not evidence and has already been mistaken for it once, so the evidence is a test on the delivery path: #826 is done when that case exists and passes.

**PR bodies for these children point at an issue with the word `Refs` and a number, and never with a closing verb**, not even with a condition attached: GitHub reads the verb and ignores the qualifier, which is how a latent issue was treated as finished by a merge that did not fix it. The same holds for a commit message and for prose in a comment - the verb is read wherever it appears, and backticks do not protect it.

## Ordering, in one line

`(T092-01 ∥ T092-02) → T092-04`, with `T092-03` gated on the owner decision, and `T092-05` last.
