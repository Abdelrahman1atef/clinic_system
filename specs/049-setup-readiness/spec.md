# Feature Specification: Setup Readiness — *Finish setup* before work (owner request 2026-10-28)

**Feature Branch**: `049-setup-readiness`
**Created**: 2026-10-28
**Status**: Implemented on its branch (stacked on 048), gate not run — AGENTS.md Lane 3 (H1 spec amendment; H2 Owner
provisioning on the console / sign-up; H4 the fee rule in `billing-math.ts` and invoice issue; H5 a data step on
`organizations`). Owner's go and decisions 2026-10-28 (D1 = A). MVP v1.47. Note: 048 on this branch is *registration
polish* (no `free_follow_ups`, no *Send bill*) — the references to them below do not apply.
**Input**: owner, 2026-10-28: a doctor started a visit for a patient with no appointment before any fee was taken, because
the clinic had not set things up — the walk-in rule asks payment only when the clinic collects first **and** the doctor's fee
is above 0 (`invoice.service.ts:506-524` `walkInVisitPaymentDue`); a doctor with no fee falls back to the clinic default, which
is **0 by default** (`schema.prisma:506-507`, `billing-math.ts:186-189`), so the visit opened free. *"The owner must set up this
requirement first when the account is created … make it a to-do for the owner or system admin to set up everything the system
needs to work right; make the system always check if there are settings that need setup before starting work."* And: *"a
clinic could be one doctor and one receptionist — the doctor is owner, admin and doctor at the same time."*

## Owner decisions (final, 2026-10-28)
- A **Finish setup** to-do list for Owner/Admin — a dashboard card **and** a banner until it is done.
- **Only the action that needs a missing setting is refused**, with a link to fix it ("Set Dr X's fee first"); all else works.
- A fee of **0 is chosen on purpose** (free); **"not set" ≠ 0**.
- The owner-as-doctor is easy: "Do you also treat patients?" at sign-up / clinic creation → *Is provider*, plus a setup item.

## Decisions made by this spec (from the code; the owner may overrule D1)
- **Extend, not replace, the 031 checklist** (`onboarding.service.ts:21-34`, `OnboardingChecklist.tsx`): same audience
  (Organization Read — Owner, Admin, `permissions.ts:48`), same "computed from the clinic's data, never ticked by hand" rule
  (§26 G22), same routes. Two cards would repeat hours, billing and profile. Today it shows only for self-service clinics
  (`OnboardingChecklist.tsx:38` `!state.signup_at`) — it now shows for **every** clinic.
- **"Not set" is stored as NULL.** Provider fees are already nullable (`schema.prisma:731-732`, NULL = use the clinic default);
  the clinic defaults become nullable too (NULL = not chosen). Effective fee = provider's ?? clinic's ?? **not set**.
- **D1 — existing clinics — owner's answer 2026-10-28: A.** The data step turns a clinic default of exactly 0 into NULL (re-asked once) and
  keeps any value above 0; provider fees are kept as they are (an empty box already sends NULL, `AdminBillingSettings.tsx:46-47`,
  so a stored 0 was typed). Billing settings count as confirmed for a clinic with a recorded save, an issued invoice or a payment.
  Pre-pilot there is no production clinic; the case that triggered this request is an existing clinic, which (B) "treat existing
  clinics as set" would never catch. Cost of A: one *Save* on each existing clinic whose doctors relied on the 0 default.

## The setup list
| Key | Level | Done when | Until done, refused (409 `setup_required`, with a link) |
|---|---|---|---|
| `provider` — who treats patients | required | ≥ 1 active user with *Is provider* | nothing new (no doctor to book or to start a visit; a non-provider's visit start keeps 403 `errors.providers_only`, now with *Mark me as a provider*) |
| `consultation_fees` — each doctor's fees | required | every active or invited provider has a new-consultation **and** a follow-up fee: their own, else the clinic default — chosen (0 allowed) | that doctor's check-in and walk-in check-in while the clinic collects first (or an early arrival, §8 rule 28); their walk-in visit while the clinic collects first; their check-in invoice; issuing a visit invoice whose consultation is undecided |
| `billing` — billing settings reviewed (VAT, citizen rule, currency, payment before the waiting room) | required | `billing_confirmed_at` set (any save of *Billing settings*) | issuing any invoice (the first issue locks the currency for good, §12 rule 34) |
| `hours` — working hours | required | every active branch has ≥ 1 open day | no new refusal — booking in that branch is already impossible under §8 rule 1; the step explains why. Walk-ins still work (§8 rule 23) |
| `profile`, `rooms`, `services`, `staff`, `messaging`, `first_patient`, `first_appointment` | recommended | as today (§26 G22) | nothing |
Items of a module the clinic is not entitled to are left out (`core.billing` off → no `consultation_fees`, no `billing`).

## User Scenarios & Testing

### US1 — An unset fee stops only the money action, and says how to fix it (P1)
The clinic collects first; Dr Sara has no fee and the clinic default is not chosen. On the Today board her patients' cards show
"Dr Sara's consultation fee is not set" instead of *Check in*; the waiting-room *Walk-in* dialog says the same and keeps *Check
in* disabled; the doctor's own *Walk-in visit* is refused. Owner/Admin get *Set the fee* (opens *Billing settings* on her row);
others read "Ask an owner or admin". Booking, registration, charting, other doctors' check-ins all work.
**Independent test**: an unset doctor → check-in, walk-in check-in, walk-in visit and check-in invoice each answer 409
`setup_required` (`item: consultation_fees`, `provider_id`); with collection off, check-in goes through.
1. **Given** collection on and Dr Sara unset, **When** the desk checks in her patient, **Then** 409, nothing written.
2. **Given** the same, **When** the desk makes a walk-in check-in for her, **Then** 409 and **no appointment is created**.
3. **Given** a fee of 0 chosen for follow-ups, **When** a follow-up checks in, **Then** it is checked in (nothing to pay).
4. **Given** collection off and the fee unset, **When** the visit completes, **Then** no `free_follow_up` reason is stored, the
   visit is *Not invoiced*, its consultation row reads *Fee not set*, and issuing its draft is refused until the fee is chosen
   (then *Refresh* adds the consultation line).

### US2 — The Owner sees *Finish setup* until the clinic is ready (P1)
After creating the clinic the Owner (or an Admin) sees on every screen a banner "Your clinic is not ready — 3 required steps
left; some actions are refused until they are done. *Finish setup*", and on the dashboard a card listing the required steps
(what each blocks, which doctors or branches are missing) then the recommended ones. Each line opens its screen and ticks itself.
The banner disappears once the required steps are done; *Hide* removes the card only then; if a required step is undone later
(a new doctor without fees) card and banner come back by themselves.
1. **Given** a console-created clinic (no `signup_at`), **When** the Owner opens the dashboard, **Then** the card shows.
2. **Given** one required step open, **When** *Hide* is pressed, **Then** 409 `errors.onboarding_incomplete` (as today).
3. **Given** a receptionist, **When** she signs in, **Then** no card and no banner (she cannot fix them).

### US3 — "Not set" and "Free" are different (P1)
In *Billing settings* an empty clinic-default box reads *Not set*; typing 0 means free. A doctor's empty box reads "Clinic
default: 150" or *Not set*; rows whose effective fee is not set carry a *Not set* badge; `?provider=<id>` focuses that row.
Until the settings were saved once, the page says "Review these settings and press Save — invoices cannot be issued before".
1. **Given** a new clinic, **When** `GET /billing-settings`, **Then** both defaults are `null` and `billing_confirmed_at` is `null`.
2. **Given** a chosen default, **When** the box is emptied and saved, **Then** the value stays (a choice is never un-made).

### US4 — The doctor who owns the clinic (P2)
Sign-up asks "Do you also treat patients?" (Yes / No, nothing preselected); the console's *New clinic* has "The owner also treats
patients"; `bootstrap` takes `--owner-is-provider`. Yes → the Owner is created with *Is provider*. A clinic with no provider
shows, on the `provider` step, *I treat patients myself* (one click, Users Write) and *Add a doctor*.
1. **Given** sign-up with Yes, **When** the link is verified, **Then** the Owner `is_provider = true`, and the `consultation_fees`
   step names the Owner.
2. **Given** an Owner who is not a provider, **When** they press *Start visit*, **Then** the 403 toast offers *Mark me as a provider*.

### US5 — Billing settings confirmed before the first invoice (P2)
**Given** an unconfirmed clinic, **When** any invoice is issued (also *Take payment* on a draft), **Then** 409 `setup_required`
(`item: billing`, link *Billing settings*); after one *Save* the issue goes through.

### US6 — An existing clinic after the upgrade (P2)
**Given** a clinic whose defaults were 0 and whose doctors have no own fees, **When** v1.47 is deployed, **Then** its Owner sees
the card and banner, its gated actions are refused with the link, and one *Save* in *Billing settings* (0 allowed) ends it;
**Given** a clinic with fees above 0 that has issued invoices, **Then** nothing changes for it.

### Edge Cases
- A provider fee cleared (NULL) while the clinic default is not set → that doctor is *not set* again; card and banner return.
- A doctor ticked *Is provider* later, or invited as a provider → listed under `consultation_fees` until covered.
- A deactivated doctor's old draft with an undecided consultation → the clinic default settles it (the link opens *Billing
  settings*, where the defaults are).
- An appointment already *Awaiting payment* when the fee is unset (fee cleared) → *Take payment* refused with the link;
  *Let in without payment* stays (§8 rule 22).
- 046 early arrival → needs a chosen fee even with collection off (it always pays first).
- *I treat patients myself* at the plan's provider limit → the existing 403 `plan_limit_reached` toast.
- Support session (read-only or full) → sees card and banner like the Owner; fixing follows the support-session rules.
- Suspended / read-only clinic → the tenant banner wins; the setup banner is not shown.
- Two tabs: a save in one → the other refreshes on its next setup read or refusal (no stale "ready").
- 048 *Send bill* with an undecided consultation → the same `setup_required` refusal (never "nothing to bill").

## Requirements
- **FR-001** `consultationFee` returns `null` when neither the provider's nor the clinic's fee is set (server
  `shared/billing-math.ts` and client mirror `components/billing/math.ts`, one fixture); every caller treats `null` as *not set*,
  never as 0.
- **FR-002** `organizations.default_new_consultation_fee` / `default_follow_up_fee` are optional (NULL = not chosen, no
  default); a saved value can be changed, never cleared to NULL. New `organizations.billing_confirmed_at`, set by the first
  `PUT /billing-settings` (recorded in that save's audit entry).
- **FR-003** Refusal: HTTP 409, message `setup.consultation_fee_not_set` (`{ name }`) or `setup.billing_not_confirmed`, details
  `{ code: 'setup_required', item, provider_id?, path }`; one log event `setup.action_refused` (item, route — no ids or names).
  Fee and billing refusals apply only to a clinic entitled to `core.billing`.
- **FR-004** Check-in gate (§8 rule 22): when the clinic collects first (or the arrival is early) and the fee is not set → FR-003
  before any write. With collection off and not early → no refusal.
- **FR-005** Walk-in check-in (§8 rule 23): the same check runs before the appointment is created.
- **FR-006** Doctor's walk-in visit (`POST /encounters` without appointment): collection on and fee not set → FR-003.
- **FR-007** Check-in invoice (§12 rule 28): fee not set → FR-003; a chosen 0 keeps 422 `invoice.no_consultation_fee`.
- **FR-008** Issue (§12 rule 17): billing not confirmed → FR-003 (`billing`); a visit invoice whose consultation is not billed by
  a check-in invoice and whose fee is not set → FR-003 (`consultation_fees`).
- **FR-009** Completion (§12 rules 13, 27): an unset fee adds no consultation line and stores no `free_follow_up`; the visit stays
  *Not invoiced*. `GET /encounters/:id/consultation` answers `fee: null`, `state: 'fee_not_set'` (rule 35).
- **FR-010** Reads: visit-category answer `consultation_fee: null` when not set; Today card `consultation_fee: null` and new field
  `fee_missing` (not set and the clinic collects first).
- **FR-011** `GET /api/v1/onboarding` (Organization Read, unchanged pair) adds `ready` and, per item, `required`, `blocks[]`,
  `missing[]` (providers with the fees they lack; branches without hours); listed for every clinic; `hidden` ignored while not
  ready; `POST /onboarding/hide` unchanged (409 while not ready).
- **FR-012** Owner as provider: sign-up `owner_is_provider` (stored on the pending sign-up), console `owner.is_provider`,
  `bootstrap --owner-is-provider`, all through `provisionTenant` (one path, AGENTS.md §9).
- **FR-013** Client: card (required then recommended, per-item links, *I treat patients myself*), banner (Organization Read, not
  ready, not read-only), one global refusal toast with *Fix it* for holders of the fixing grant, else "ask an owner or admin";
  *Billing settings* "Not set" / "Free" / badge / `?provider=` / unconfirmed alert; Today card and walk-in dialog notices;
  consultation row *Fee not set*; sign-up question; console checkbox. Every string en + ar.
- **FR-014** Migration with the D1 data step and a rollback file; no new table, index, permission or RLS policy.

### Key Entities
- **Organization**: `default_new_consultation_fee`, `default_follow_up_fee` now optional; + `billing_confirmed_at`.
- **PendingSignup**: + `owner_is_provider` (Boolean, default false).
- **Setup item** (computed, not stored): key, required, done, path, blocks, missing.

## Success Criteria
- **SC-001** No path starts a visit or takes a check-in fee for a doctor whose fee is not set while the clinic collects first —
  each of the four entry points has a server test that fails on `master` and passes here.
- **SC-002** No action outside the gated list is refused because of setup (regression suites unchanged once the test clinic is
  set up).
- **SC-003** A new clinic's Owner reaches *ready* from the card in ≤ 6 screens, each one click from the card.
- **SC-004** A solo doctor-owner signs up and books, checks in and opens a visit without visiting *Users*.

## Assumptions
- Every plan allows at least one provider (the Owner-as-provider at creation never hits a limit).
- Timezone, country and currency are set at creation on every path (sign-up by country, console form, `bootstrap` flags) —
  the profile stays recommended; the currency is reviewed inside the `billing` step.
- Doctors and receptionists learn about missing setup through the refusal and the Today-card notice, not a banner.
- 048's `free_follow_ups` and *Send bill* exist; 045's minor-unit helpers replace `toCents` in the touched code.

## Out of scope
- Prices of the seeded service list (stays the recommended `services` step); per-branch fees; a setup wizard of its own.
- A clinic without `core.billing` that still collects first (pre-existing; noted in `docs/todo-later.md`).
