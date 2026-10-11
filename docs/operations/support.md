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
