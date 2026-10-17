# Support and bug intake

How a staff member's problem reaches the team, and how fast it should be triaged. See `specs/
026-pilot-readiness/spec.md` US10 acceptance scenario 3 and D7/D19/FR-054–FR-056.

## How staff report a problem

1. **In the application**: *Help* (one click, top header, every signed-in screen) → the topic **Report a
   problem** (also reachable from any screen's own topic via *Related*). It tells staff to:
   - note the reference shown on an error message (e.g. "Reference: 7F3K-9Q2M") — every unexpected error and every
     crash screen shows one, generated client-side and sent with the crash/error report so the two always match;
   - contact support using whichever of phone, WhatsApp or e-mail is configured (see below) — the same contact is
     shown on the error message itself and in the Help guide's "Still stuck?" section;
   - mention the reference, the screen they were on and roughly what they were doing, and whether anyone else saw
     the same thing;
   - if the message is *Service restarting* (D17), wait a minute and retry first — it usually recovers on its own
     without anyone's help.
2. **Automatically, in the background**: a React crash (the whole page breaking) and a route-level crash both
   call `POST /client-errors` once per crash (de-duplicated by reference) — this reaches the server log (and, if
   `ERROR_TRACKING_DSN` is configured, the error tracker) even if the staff member never says anything. It is not
   a substitute for a human report when something is merely *wrong* rather than *broken* (e.g. a wrong total, a
   missing translation) — nothing calls this automatically for those.

## The support contact

Configured once, in `deploy/.env` (`docs/operations/deployment.md` §3): `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`,
`SUPPORT_EMAIL` — set at least one. Whichever are set:

- show in the Help guide's "Still stuck?" section (phone as a `tel:` link, WhatsApp as a `wa.me` link, e-mail as a
  `mailto:` link) for every signed-in user, in their own language;
- are returned once at sign-in/refresh as part of the session payload (`server/src/modules/auth/auth.service.ts
  supportContact()`) — nothing here needs its own API call.

Leaving all three unset is allowed (the section simply does not show) but means staff have no in-app way to reach
anyone — do not go live without at least one set.

## Who triages it, and how fast

Decide and record who holds this role before go-live (`docs/operations/go-live-checklist.md` section D); the
response times below are defaults the owner can tighten or relax — using the same severity words the security
review and the pilot-exit criteria use (Critical / High / Medium / Low), so a support report and a code-review
finding are triaged on the same scale:

| Severity | Example | First response | Resolution target |
|---|---|---|---|
| Critical | nobody can sign in; data loss; a patient's or another clinic's data is visible to the wrong person | within 15 minutes | contained within 1 hour (see `docs/operations/incident-response.md`), fixed as soon as safely possible |
| High | one role or screen staff rely on all day is broken (booking, charting, invoicing) | within 1 hour during clinic hours | same business day |
| Medium | a feature works but is awkward, wrong in one case, or a translation is missing | within 1 business day | next release |
| Low | cosmetic, or affects a rarely-used path | acknowledged | scheduled, no fixed deadline |

A Critical or High report during the pilot week keeps the pilot's exit criteria from being met until it is
resolved (`docs/operations/pilot-exit.md`) — triage it as such even if it looks minor at first glance.

## What the triage owner needs from a report

The reference (if any), the screen/URL, the time, the role of the person reporting, and the steps that led to it.
If a reference exists, `docker compose -f deploy/compose.yaml logs api | grep <reference>` (or the configured
error tracker, if `ERROR_TRACKING_DSN` is set) finds the exact log line — it carries the organisation and user
but never a password, token, phone number, national id, e-mail address or clinical text (`shared/redact.ts`
removes those before anything is logged).

## Support sessions (feature 028)

A support person can work inside a clinic, as one of its staff, for a limited time. The clinic decides under
**Administration → Support access** whether that is allowed with notice, needs an Owner's approval every time, or is off.

- **Read-only** sessions start at once when the clinic allows it (the Owners are told). Nothing can be changed in them.
- **Full access** sessions always wait for an Owner of the clinic to approve; the clock starts at approval, a request nobody
  answers expires after 30 minutes, and a full session never acts as an Owner. Only platform owners may ask for one.
- Every request, approval, decline, end and expiry is recorded in the clinic's audit log (naming the operator) and the
  platform audit log. Support-session requests do not count against the clinic's plan limits.
- Start from the console: **Clinics → the clinic → Support → Start session** (ticket reference and reason are required).
  If the clinic has no active Owner a full session cannot start — hand-hold the clinic by phone instead.

### Resetting a staff member's second factor

Owners and Admins must use an authenticator at sign-in. When someone loses their phone and their recovery codes:

1. **Check the identity first** — call back on the number held on file (never the number the request came from) and
   confirm the person's full name and the clinic. Do not reset on an e-mail or a chat message alone.
2. Console: **Staff search → the person → Reset second factor**, with the ticket reference as the reason. A clinic's
   Owner or an Admin with *Users Write* can do the same from **Administration → Users** (never for themselves).
3. The person is told by e-mail and sets up a new authenticator at their next sign-in.

### Lead erasure requests (the operator console)

A person who asked to be forgotten is handled from **Growth → Leads → the lead → Erase** (platform owners only, needs a
fresh authenticator code). Erasure blanks the contact details and keeps only the anonymous counts. Merge duplicates first so
no copy of the person is left behind. Unconverted leads that go quiet are anonymised automatically after
`LEAD_RETENTION_MONTHS` (default 24); the Leads page lists the ones due within 30 days.
