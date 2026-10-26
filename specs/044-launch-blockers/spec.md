# Feature Specification: Launch Blockers (Wave 1 of the 2026-10-25 readiness audit)

**Feature Branch**: `044-launch-blockers`

**Created**: 2026-10-26

**Status**: In progress (AGENTS.md Lane 3 — H1 spec amendments, H2 a display credential, H4 subscription money and
e-invoicing, H6 webhook signatures and alerting, H7 CI; the owner's go: "save todo of wave 0 and start in wave 1",
2026-10-26)

**Input**: `docs/audits/2026-10-25-production-readiness/09-remediation-roadmap.md` *Wave 1* items 1.1–1.4 and 1.6–1.8.
Item 1.5 (FIN-04, 3-decimal currencies) is feature **045** — the owner chose full support (2026-10-26), a 1–2 week money
change of its own. Owner decision 2026-10-26: CI stays switched off; the workflow file is hardened only.

## Background

Wave 0 (043) made the pilot possible with three conditions: no waiting-hall *display* screen, no marketing campaigns, no
platform tax invoices. Wave 1 removes those conditions and the remaining P1 findings before a public launch: the hall TV
holds a full staff session (TEN-01); STOP replies and delivery reports never reach a manually connected WhatsApp number,
and numbers connected through Embedded Signup depend on a route that is off without a platform number (MSG-01/02); a
platform card payment can be charged twice (FIN-01/02); production can print "Tax invoice" PDFs from a sandbox
e-invoicing provider with placeholder seller data (FIN-03); CI is off and unhardened (REL-01); the critical-path browser
journey asserts little and misses the newest workflows (TST-01); alerting misses certificates and queues (OPS-01).

## User Stories

### US1 — A hall screen that can show only the calls (P1) — TEN-01
The Owner or an Admin opens *Branch settings → Call mode → Hall screens*, adds a screen ("Main hall"), and gets a link
once. Opened on the TV, the link shows the branch's calls of the day — ticket, doctor, room, never a patient — and nothing
else: the same key opens no other screen or API route. Removing the screen stops the TV at its next poll.

**Acceptance**: a display key gets 200 on the calls feed and 401 on `/appointments`, `/appointments/today`, `/patients`
and every other route; it never refreshes; a removed key, an inactive branch, or a cancelled / deleted clinic gets 401 /
403; the key is stored only as a hash and shown once; the TV page needs no staff sign-in.

### US2 — STOP replies and delivery reports reach every connected number (P1) — MSG-01, MSG-02 (+ MSG-06)
Support connects a clinic's number by hand: the app secret is required, and the console then shows the number's webhook
address and verify token (to platform owners only, after step-up). Numbers connected through Embedded Signup post to the
shared address, which works whenever the platform's Meta app secret is configured — no platform shared number needed.
A webhook posted to one clinic's address never acts on another clinic. A refused signature is recorded on the Health page.

### US3 — A card is never charged twice (P1) — FIN-01, FIN-02
A succeeded platform payment and its invoice are recorded together; a payment that succeeded but was never applied is
found by the billing run and applied (or refunded when the invoice was already paid) instead of charged again; an
upgrade whose charge timed out is resumed with the same idempotency key, and a late gateway answer applies the upgrade.

### US4 — No "Tax invoice" from a sandbox in production (P1) — FIN-03
Production refuses to start with the sandbox e-invoicing provider unless `ALLOW_SANDBOX_EINVOICING=true` (a pilot that
acknowledges it), and every PDF of a sandbox-issued document is titled *Test document — not a tax invoice*. A real provider
(later) cannot start with placeholder seller data.

### US5 — The release gate and the journey tests (P2) — REL-01, TST-01, OPS-01 (full)
The CI workflow is hardened (done: 4e4a140). The critical-path browser journey asserts its steps and adds journeys for
payment-before-waiting-room, the waiting-room table / call / hall screen, walk-in, multi-clinic chooser and second factor.
Alerting covers certificates, job queues and a paging channel (done: 99b6ccc).

## Functional Requirements (spec amendments → MVP v1.42)

- **FR-001** (§8 rule 26, TEN-01): hall screens are per-branch display links — table `waiting_displays` (forced RLS,
  DELETE / NOT_EXPORTED), key `<organization_id>.<display_id>.<secret>` shown once, sha-256 stored; `GET/POST
  /branches/:id/displays`, `DELETE /branches/:id/displays/:displayId` (Branches Write); the calls feed accepts
  `Authorization: Display <key>` for the key's branch and the clinic's today only; a failed key takes a fail-closed per-address
  slot; `/waiting-display` reads `#key=` and needs no session.
- **FR-002** (§13 rule 22, §25 P20/P23, MSG-01): a manually connected WhatsApp number requires its app secret; the save
  answer and `GET /platform/tenants/:id/channels/whatsapp/webhook` (channels:write, step-up, platform-audited) carry the
  webhook URL and verify token; never in list or clinic answers; a refused signature is noted on Health.
- **FR-003** (§13 rule 22, §25 P23, MSG-02): the shared WhatsApp route is on when `META_APP_SECRET` is set (or the platform
  number is configured); its handshake accepts `META_WEBHOOK_VERIFY_TOKEN`; a partial `META_*` set refuses to start.
- **FR-004** (§13 rule 22, MSG-06): a post to a clinic's own webhook address acts only on that clinic.
- **FR-005** (§25 B4/B5/B10, FIN-01): payment success and invoice paid in one transaction
  (`platform_invoices.paid_by_payment_id`); a succeeded payment on an unpaid invoice is applied, never charged again; the
  billing run reconciles succeeded-but-unapplied payments first.
- **FR-006** (§25 B6/B13, FIN-02): an upgrade charge whose outcome is unknown answers 409 `payment_outcome_unknown` (not
  504: the clinic app reads any 502–504 as "service restarting" and would hide the message) and is
  resumed with the same key (the next request or the billing run); a late success applies the upgrade from the proration
  invoice; `applyUpgrade` is compare-and-set.
- **FR-007** (§25 B15/B16/B18, App. B, FIN-03): `ALLOW_SANDBOX_EINVOICING`; production refusals; `einvoice_provider` on platform
  invoices and credit notes; sandbox PDFs titled *Test document — not a tax invoice*.
- **FR-008** (§3 O10, REL-01): hardened workflow — done.
- **FR-009** (§22, TST-01): journeys in `e2e/`.
- **FR-010** (§3 observability, OPS-01): done.

## Success Criteria

- Each finding has a test that fails on `master` and passes here (forced interleavings for FIN-01/02).
- Full local gate green; the pilot conditions on display mode, campaigns and platform invoices can be lifted (recorded in
  `10-owner-signoffs.md` by the owner after the real-phone STOP walk P-2).
