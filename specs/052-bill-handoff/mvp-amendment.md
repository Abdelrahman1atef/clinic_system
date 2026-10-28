# MVP spec amendment v1.50 — feature 052 (bill hand-off)

Applies to `docs/mvp-specification-v1.md` after 045–051 (v1.43–v1.49). Applied on branch `052-bill-handoff`. Line
numbers below are approximate (v1.50's, after this amendment; the first draft was written on v1.45, `clinic_system-047`)
— locate each place by its section and rule.
**Numbering** (verified against v1.49): §9's last rule is 27 (051) → the new rule is §9 rule **28**; §12's last rule is 37
(*Own collections*, 050) → the new rules are §12 rules **38** (Send the bill) and **39** (Supplementary invoice); §21
*Billing* ends at 23 (050) → new rows **24–31**; §21 *Clinic Workspace* ends at 11 → new rows **12–15**; §21 *Encounter*
(ends at 11, 051) gains no row — only row 2 is amended. §8 rules 21 / 27 and §9 rules 9 / 21 / 23 keep their numbers.

**Owner decision 2026-10-28 (free follow-ups)**: `Organization.free_follow_ups` SMALLINT, 1–20, NULL = no limit. **New
clinics are created with 1** by the application (console provisioning, self-service sign-up, the bootstrap and demo
CLIs, the dev seed — no database default); **existing clinics keep NULL** (no limit, the rule as before v1.50 — no clinic
that did not choose it suddenly charges a consultation) and get a recommended (never blocking) *Finish setup* step
`free_follow_ups` (049's list, §5 SR1/SR7; link `/admin/org`, done once a number is chosen).

## Document Version entry (prepend inside the `> **Document Version:**` block, line 3)

> **Document Version:** 1.50 (1.50 — 2026-10-28, feature 052 (bill hand-off; the dentist's feedback of 2026-10-27 items
> 1–3, owner decisions 2026-10-28): §12 rule 38 — *Send insurance bill* / *Send cash bill* (`POST /encounters/:id/bill`,
> new **Invoices Send**: Owner, Admin, Doctor own visits) prepares the visit's draft while the visit stays open, the desk
> collects; Invoice `bill_as` (`coverage` | `cash`, rule 16); rule 39 — a supplementary invoice for work added after the
> visit's invoice was issued (at most one draft per visit; closes owner item A8-2); rule 35 — *Collected by* on the visit's
> services (`GET /encounters/:id/billing`), *Received by* on payment tables (names for Payments Read); rule 19 — a visit
> with an issued, uncredited invoice cannot be cancelled; §5 `Organization.free_follow_ups` (1–20, empty = no limit; new
> clinics are created with 1, existing clinics keep no limit and get a recommended *Finish setup* step, SR1) and §9 rule
> 23 — follow-ups without a service use the allowance, then the next visit is a new consultation; §8 rules 21 / 27 — an
> open visit's sent bill on the Today card and the waiting table; §9 rules 9, 21, 28; §12 rules 13, 14, 27, 29; §15 note;
> §19 indexes; §20 row and note; §21 Encounter 2, Clinic Workspace 12–15, Billing 24–31; §22.) (1.49 — …)

## §5 Organization (table after `follow_up_window_days`, ~line 700; SR1 ~line 813; endpoint comment ~line 856)

New row: `| free_follow_ups | SmallInt | Optional, 1–20 | *v1.50* — follow-ups without a service allowed in the window of
§9 rule 23 before the next visit is a new consultation; empty = no limit. New clinics are created with 1 (by the
application — console provisioning, self-service sign-up, bootstrap, the demo clinic, the seed; no database default);
clinics created before v1.50 keep it empty (the rule as before) and are offered the recommended Finish setup step
free_follow_ups (SR1) (Organization Write) |`.
SR1 recommended list: + `free_follow_ups` (path `/admin/org`, done once a number is chosen; never blocking).
Endpoint comment: `… (v1.16: + voice_dictation_enabled, follow_up_window_days; v1.49: + services_need_diagnosis; v1.50: +
free_follow_ups, null clears)`.

## §8 Appointments

- **Rule 21, bullet *Payment chip*** — old: "a card whose appointment has a live check-in invoice shows its state …".
  New, added: "*v1.50*: an In-progress card whose **visit** has a live invoice sent from the visit (§12 rule 38) shows
  *Bill sent* with that invoice's state (*Draft*, *To pay*, *Part paid*, *Paid*), *Open invoice* (Invoices Read) and, to
  Invoices Create + Payments Create holders, *Take payment* / *Record payment* (a draft is reviewed and issued in the
  payment dialog). The card field `invoice` is the invoice the visit shows (§12 rule 27 — the draft first), else the
  check-in invoice, with `source` `visit` or `check_in`. The appointment stays In-progress until *Close visit* (§9 rule
  28); the waiting-room table (rule 27) offers the same actions."
- **Rule 27** — *Payment* column and *Take payment* action: old "a check-in invoice still to pay"; new "a check-in
  invoice, or an In-progress visit's sent bill (rule 21), still to pay".

## §9 Visit / Encounter

- **Rule 9** — old: "A completed encounter cannot be edited unless by an Admin (with audit trail)." New: "… unless an
  Owner or Admin (full scope) reopens it (rule 25; with audit trail). *v1.50*: a doctor's *Closed* visits list offers no
  reopen; work added after a reopen is billed by §12 rule 39."
- **Rule 21** — added: "*v1.50*: while the visit is open, the *Services* step offers *Send insurance bill* and *Send cash
  bill* (or one *Send bill*) to Invoices Send holders (§12 rule 38); after sending it shows each live invoice's state,
  *Open invoice* (Invoices Read) and *Send again* when services are not on the bill. *Close visit* (the completion,
  renamed in v1.49) ends the visit."
- **Rule 23** — add: "*v1.50* — **Allowance**: when `Organization.free_follow_ups` is set, a visit whose anchoring
  consultation already has that many completed `follow_up` encounters of the provider **without a completed procedure**
  after it is a `new_consultation` (new fee; it anchors the next window once completed). Follow-ups with a procedure
  (treatment sessions) never use the allowance; in-progress and cancelled ones are not counted. Empty = no limit: new
  clinics are created with 1, clinics created before v1.50 keep it empty until the Owner chooses (a recommended *Finish
  setup* step), so no clinic that did not choose it suddenly charges a consultation. Exceptions to the allowance are an
  invoice discount of 100 % (§12 rule 30) or *Mark no charge* (§12 rule 27)."
- **New rule 28** — "*v1.50* — **Send the bill while the visit is open**: see §12 rule 38. Sending never changes the
  encounter's or the appointment's status; a cancelled visit cannot be sent; a closed one is billed by the desk."

## §12 Billing

- **Invoice entity row** (Billing Amendment field changes, ~line 3310) — old: "… unique non-cancelled invoice per
  `encounter_id`". New: "… replaced by **at most one draft** per `encounter_id` — an encounter may have several live
  invoices (rule 39); + `bill_as` (enum `coverage` / `cash`, NOT NULL, default `coverage`, rule 16)".
- **Rule 13** — add: "*v1.50*: the draft is also prepared by *Send bill* (rule 38) on an open encounter; completion then
  refreshes the open draft (its `bill_as` kept), or makes a supplementary draft (rule 39) when the encounter's invoices are
  issued and work is unbilled; otherwise as above." Old "an issued invoice is left alone" stays true of the issued invoice.
- **Rule 14** — add: "*v1.50*: the consultation line goes only on an encounter's first live invoice (none on a
  supplementary invoice; rule 29 unchanged)."
- **Rule 16** — add: "*v1.50*: `bill_as` = `coverage` applies this rule; `cash` bills the patient as cash — no insurer,
  copay or file discount — whatever coverage is on file. The route is kept by refresh and completion; the desk changes it
  on a draft with `PUT /invoices/:id` (Invoices Create, audited); an issued invoice is never switched."
- **Rule 19** — add: "*v1.50*: an **encounter** with a live invoice that is issued, partially paid, paid, overdue or
  refunded and not fully credited (credit notes below its total) cannot be cancelled (409 `encounter.has_issued_invoice`):
  cancel that invoice first (no money moved) or refund and credit it. A draft is still cancelled with the encounter."
- **Rule 27, *Billing state*** — old: "a live (non-cancelled) invoice → *invoiced* (with its status)". New: "any live
  invoice → *invoiced*, showing the draft, else the newest with a patient balance, else the newest". *Re-completion*, old
  "an issued invoice → left alone (rule 20)"; new "… left alone; unbilled work goes on a supplementary draft (rule 39)".
  *Visits to invoice* `stale_draft` also lists open encounters whose sent draft is older than 2 days.
- **Rule 29** — add: "*v1.50*: also on *Send bill*; with nothing else billable *Send* answers 409 (reason
  `paid_at_check_in`)."
- **Rule 35** — add: "*v1.50* — **Collected by**: `GET /encounters/:id/billing` (same access) gives every row of the list
  (consultation and procedures) the invoice billing it — direct line, plan invoice, check-in invoice, or none — with its
  number and state, and, **for Payments Read holders only**, who recorded its patient payments (name, employee number,
  amount net of refunds, *+n*); doctors see the state only. Invoice detail payments carry `received_by_user`; the invoice
  page and the patient's Billing tab show *Received by*."
- **New rule 38 — Send the bill** (*v1.50*): `POST /encounters/:id/bill` `{ bill_as }` (Invoices Send; doctors (a) own
  encounters, another's → 404) on an **In-progress** encounter, under the patient's billing lock: a live draft → its
  encounter lines rebuilt (hand-added lines and invoice discount kept), route set; none and something billable (rule 27)
  → a new draft; only issued invoices and unbilled work → rule 39; only issued, nothing new → the newest, unchanged;
  nothing billable → 409 `invoice.nothing_to_bill` with the would-be reason (`free_follow_up`, `covered_by_plan`,
  `paid_at_check_in`, `no_fee`) and no reason stored (reasons are set at completion). *Send insurance bill* is offered only
  when an insurance coverage is in force on the encounter's day; a patient without one sees one *Send bill* (`coverage`).
  Completed → 409 `invoice.visit_closed`; Cancelled → 409; inactive patient → 409. Self-audited (create / update with
  `bill_as` and lines). Billing maths (rules 15–16) unchanged.
- **New rule 39 — Supplementary invoice** (*v1.50*, closes A8-2): when every live invoice of an encounter is issued and
  the encounter has completed procedures on no live invoice (rule 14), *Send bill* or completion prepares one more draft
  for that work only (no consultation line), with the route of the request (completion: of the newest invoice). Numbered
  at issue (rule 17), attributed like the encounter's first invoice (rule 32), counted by reports on its issue day.

## §15 Reporting (note after the *Reporting Amendment*'s definitions table — *Billed invoice*, ~line 4280)
"*v1.50*: an invoice issued while its visit is still open is billed on its issue day; the visit counts as seen (and in
revenue-by-doctor visit counts) once completed. A supplementary invoice is billed on its own issue day."

## §19 Database (the invoices rows, ~line 4723, and the note after the table)
Old: `| invoices | (encounter_id) where status <> cancelled | Unique (v1.17) |`. New: `| invoices | (encounter_id) where
status = draft | Unique (v1.50 — at most one draft per encounter) |` and `| invoices | (encounter_id) | B-Tree (v1.50) |`.
Add: `organizations.free_follow_ups` CHECK 1–20 or NULL (no database default); enum `InvoiceBillAs`; migration
`20261029130000_bill_handoff` with its rollback script.

## §20 Permission Matrix
New row after *Invoices Discount* (~line 4882):
`| Invoices | Send | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ❌ |`
New note: "*v1.50* (§12 rules 35, 38–39): **Invoices Send** prepares or rebuilds an open encounter's draft (or a
supplementary draft) with the chosen route — the doctor's own encounters ((a); another's answers 404); it never edits
lines, discounts, issues or collects. Module `core.billing`. Existing organisations' system roles receive the defaults
once (data step); custom roles none. Completion still prepares the draft without an Invoices grant. Changing `bill_as`
on a draft is Invoices Create; `GET /encounters/:id/billing` is Invoices Read (doctors (b) own encounters) and its payer
names need Payments Read; `free_follow_ups` is Organization Write (Owner). Reopening stays full scope (Owner, Admin)."

## §21 Edge cases
- **Encounter 2** — old: "Only Admin can reopen; all changes audited". New: "Only Owner or Admin reopen (full scope);
  all changes audited; new work is billed on a supplementary invoice (§12 rule 39)".
- **Clinic Workspace** (after row 11): 12 *Second procedure-free follow-up in the window, `free_follow_ups` = 1 (a new
  clinic's value)* → new consultation, new window (a clinic created before v1.50 has no limit until the Owner chooses);
  13 *Treatment sessions in the window* → not counted, stay follow-ups; 14 *Setting lowered after visits started* →
  started visits keep their category; 15 *Two follow-ups open at once* → only completed ones count.
- **Billing** (after row 23): 24 *Service added after the bill was paid* → supplementary draft, the paid invoice
  unchanged; 25 *Send cash bill for an insured patient* → cash, no insurer share; 26 *Card expires between the page and
  Send insurance bill* → billed as cash with the expired-card warning (rule 16); 27 *Two sends at once* → one draft;
  28 *Send on a visit with nothing billable* → 409 with the reason, nothing stored; 29 *Cancel a visit whose invoice is
  issued* → refused until the invoice is cancelled or fully credited; 30 *Send after the consultation was paid at
  check-in* → procedures only; 31 *Desk switches cash ↔ insurance on the draft* → re-snapshotted, audited; an issued
  invoice is never switched.

## §22 Acceptance (Billing list)
Add: "*v1.50*: a doctor sends a cash or insurance bill from an open visit and the desk collects it before *Close visit*;
work added after payment is billed on a supplementary invoice; with `free_follow_ups` = 1 the second review in the window
is charged as a consultation; *Collected by* names reach Payments Read holders only."
