# Feature 060 — The desk is alerted to bills (home card, pop-up with sound, bell, badge)

**Branch**: `060-desk-bill-alerts` · **Lane**: 3 (H1 §12 / §13 / §15 / §6 rule 9 — new list, alerts and a preference) — owner
"go" 2026-10-30. **Decided by the owner in the chat; the implementer writes plan/tasks and builds it; merge only on "merge".**
Next free MVP version at merge. Independent of 054–059 (touches billing reads, notifications, the dashboard).

## Owner request and decisions (2026-10-30, verbatim)

> "i want to make resiptionest know there is bill of pations it show in tab of bills make it show in home or pop up to make it
> more visible and notification"

- **When**: "Doctor sends the bill", "Visit closed with amount due", "Patient owes from before" — "and also need for soind play
  when bill com, also show from any visit from any day".
- **Where**: "Bell notification", "Badge on Billing menu", "Pop-up on screen", "Home: Bills to collect".
- **Who**: "Desk of that branch" — everyone in the visit's branch who can take payments (Payments Create), not doctors.

## Today (v1.53)

A doctor's *Send cash / insurance bill* (§12 rule 38, 052) shows *Bill sent* + *Take payment* on the Today card and the waiting
table; invoices are listed on *Invoices* and the patient's billing tab. No notification, no pop-up, no sound, no "to collect"
list on the home page, no badge. `NotificationType` already has `payment`; the bell (`AlertsBell`) merges stored notifications.

## User stories

- **US1 (P1) — Bills to collect on the home page.** A desk user's clinic dashboard opens with a *Bills to collect (n)* card above
  the waiting room: every bill of the branch with something for the **patient** to pay — **any day** — newest first: patient
  (name, file number), doctor, source (*Bill sent from the visit*, *Visit closed*, *Check-in*, *Plan*, *Manual*), when, amount
  due, *Take payment* (one click → the payment dialog; a sent draft is reviewed and issued there, as 052). Five rows + *Show all*
  → *Invoices* filtered "to collect".
- **US2 (P1) — Pop-up with sound.** While a desk user has the app open, a new bill of their branch shows a pop-up — *New bill:
  Sara Ali — 350 SAR · Dr Dina* with *Take payment* — and plays a short chime (once per new bill). The chime can be switched off
  per user (*Bill alert sound*, on by default).
- **US3 (P1) — Bell notification.** The same event is stored as a bell notification for each desk user of the branch (kept until
  read; opens the invoice / payment).
- **US4 (P1) — Badge.** The sidebar *Invoices* (Billing) entry shows the count of bills to collect of the active branch.
- **US5 (P1) — Patient owes from before.** When a patient with an unpaid patient balance from earlier invoices checks in (any
  arrival path), the desk gets the same alert — *Sara Ali checked in — owes 200 SAR from earlier visits* — and the bills appear
  in the card.

## Functional requirements

- **FR-001 Events** (server, after the transaction that causes them commits): `bill_sent` — `POST /encounters/:id/bill` made or
  rebuilt a draft / supplementary invoice; `visit_closed_due` — a visit completed and the invoice it shows (§12 rule 27) has a
  patient balance > 0 or is a draft to issue; `arrived_owing` — an arrival (check-in, walk-in, early check-in) of a patient whose
  outstanding patient balance (§12 rule 24) from **other** invoices is > 0. Each event creates one `payment` notification per
  recipient, deduplicated by (event, invoice or patient-arrival, recipient) so a retry, a rebuild of the same draft or a board
  refresh never repeats it.
- **FR-002 Recipients**: active members who work in the bill's branch (§6 rule 35) and hold Payments Create; the doctor of the
  visit is excluded unless they also hold it at full scope (an Owner-doctor still gets it). Rendered in the reader's language.
- **FR-003 List** `GET /billing/to-collect` (Invoices Read + Payments Create; branch = the active branch, §6 rule 35): live
  invoices (issued, partially paid, overdue) with `patient_balance` > 0, plus drafts sent from a visit (`source = visit`, 052),
  **any date**, newest first, paginated (`skip` / `take`, default 5 for the card). Each row: invoice (id, number, status, source,
  created / sent at), patient (id, names, file number), doctor, `patient_balance` (currency digits), `draft_sent`. The answer
  also carries `count` and `latest` (`{ id, at }`) for polling. Insurer-only balances are not listed.
- **FR-004 Polling**: the client reads `GET /billing/to-collect?take=5` every 30 s while the tab is visible (as the Today board,
  research R10) and when it becomes visible; a row id not seen before (kept per tab, first load seen silently) → pop-up + chime.
  The badge uses the same `count`. No new transport (no websockets).
- **FR-005 Preference** `bill_alert_sound` (boolean, default true) in the §6 rule 9 user preferences (server `user.constants` +
  client store), switched in the user menu. The chime reuses the call chime asset (§8 rule 26); browsers play it only after the
  page has been clicked once — documented in the help topic.
- **FR-006 Client**: `components/dashboard/BillsToCollect.tsx` (home, desk users only — Payments Create), the pop-up via the kit
  Toast with an action, the badge on the nav item, the bell rendering of the three events, the *Invoices* page filter
  `?view=to-collect`, every string en + ar, help topic `bills_to_collect`.
- **FR-007 Data**: if the notifications table has no dedup column, add `notifications.dedup_key` (nullable) + unique index
  (organisation, recipient, dedup_key) — additive migration with rollback. No other schema change.

## Success criteria

- **SC-001** Doctor sends a bill → within 30 s the desk user of that branch sees the card row, the badge +1, a pop-up with chime,
  and a bell item; a desk user of another branch sees nothing; the doctor gets no alert.
- **SC-002** Rebuilding the same draft or refreshing the board → no second notification or pop-up.
- **SC-003** A patient owing 200 from last month checks in → *owes 200 SAR* alert and the old bill in the card.
- **SC-004** The card lists bills of any day (a 3-week-old partly paid invoice is there); paying it removes it at the next poll.
- **SC-005** *Bill alert sound* off → pop-up without chime.

## Out of scope

Push notifications to phones / WhatsApp to staff; sounds for other events; insurer balances.
