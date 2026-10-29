# G4 — Billing hand-off: free follow-up once, *Collected by*, *Send cash / insurance bill* (design brief, nothing built)

Source: the dentist's feedback of 2026-10-27, items 1–3. Read on `master` 1083624, plus the unmerged worktrees `clinic_system-045`
(v1.43, three-decimal money; rewrites much of `invoice.service.ts`), `-046` (v1.44, reopen keeps the appointment Completed) and
`-047` (v1.45, branch access, built on 046). **This work is feature 048, spec v1.46**, branched after 045–047 merge: they touch the
same `invoice.service.ts`, `encounter.service.ts`, `Encounter.tsx` and `appointment.today.ts`.
**Assumption shared with the open/close agent:** *Close visit* = today's *Complete visit* (`POST /encounters/:id/complete`). It
still runs `draftOnCompletion` (rules 13/27) and, after 046, never moves an appointment that is already Completed.

---------------------------------------------------------------------------------------------------------------------------
## 1. "A second visit within 14 days shows as a free follow-up — make the follow-up free only ONCE within 14 days"

**What exists**
- Visit category, §9 rule 23 (spec 2051–2057): `follow_up` when the patient has a completed `new_consultation` with **the same
  provider** within `Organization.follow_up_window_days` (§5 line 637, default 14, 1–365, inclusive, organisation time zone),
  case not closed (rule 24). Fixed at creation, never recomputed. Code: `shared/visit-category.ts:60-93`; window check :82;
  `follow_ups_since` is counted at :90 but **never used to decide anything**. Callers: `encounter.service.ts:161-166` (new
  visit), `encounter.visit-category.ts:28-68` (booking dialog / walk-in fee) and :117 (`boardCategories`, used by the Today
  board and the 037 `consultation_fee` field).
- The window is already a setting: `AdminOrg.tsx:176-186`, Organization Write, Owner only (§20 note, spec 4521). The clinic's
  14 days is the default.
- "Free" is not a concept of its own. `consultationFee` (`billing-math.ts:186-189`) takes the provider's `follow_up_fee`, else
  `default_follow_up_fee`, which defaults to 0 (§12 rule 14). A fee of 0 gives no consultation line (`invoice.service.ts:139-144`)
  and, when nothing else is billable, the stored reason `free_follow_up` (`systemReasonOf` :176-180, rule 27). The check-in
  invoice refuses a fee of 0 with `invoice.no_consultation_fee` (:439, rule 28).

**Gap:** follow-ups inside the window have no limit. **Trap:** treatment-plan sessions inside the window are also `follow_up`
visits, so a plain "once" charges a new consultation from the second session within 14 days.

**Practice (web)**
- ERPNext Healthcare *Fee Validity*: two settings, a number of free visits ("Patient Encounters in Valid Days") and a number of
  valid days. The charged appointment starts the validity; visits inside it are not invoiced.
  [docs](https://docs.frappe.io/erpnext/v13/user/manual/en/healthcare/fee_validity),
  [settings](https://docs.frappe.io/erpnext/v13/user/manual/en/healthcare/healthcare_settings)
- NextCare (GCC third-party administrator): a follow-up within 7 days is free for the same condition and practitioner; weeks
  2–4 bill "repeat consultation"; Abu Dhabi days 8–14 pay the first follow-up at 50 %, later ones at 0.
  [NextCare](https://www.nextcarehealth.com/news-and-cues/medical-bulletin/consultation-rules-for-healthcare-providers/)
- Egyptian clinics price a كشف (consultation) and a cheaper استشارة (re-visit) separately.
  [Arabic Post 2024](https://arabicpost.net/%d8%a3%d8%ae%d8%a8%d8%a7%d8%b1/2024/05/26/%d9%81%d8%b2%d9%8a%d8%aa%d8%a7-%d8%a7%d9%84%d8%a3%d8%b7%d8%a8%d8%a7%d8%a1-%d9%81%d9%8a-%d9%85%d8%b5%d8%b1/)
- No source states one Saudi or Egyptian rule; clinics set it themselves, so it must be a setting.

**Owner decisions**
- **D1a — the setting.** (A) **Recommended:** `Organization.free_follow_ups` (whole number 1–20, empty = no limit = today's
  behaviour), next to the window in *Organisation*. It matches ERPNext and leaves other clinics unchanged. (B) a per-doctor
  limit beside the doctor's fees. (C) a new permission "grant a free follow-up". Under A, exceptions use existing grants — a
  100 % discount (Invoices Discount, §12 rule 30) or *Mark no charge* (rule 27) — so no new permission (H2 avoided).
- **D1b — when the free follow-ups are used up.** (A) **Recommended:** the visit is a **new consultation** at the
  new-consultation fee and starts a new window with its own free follow-up. This is the clinic's ask, works like ERPNext, and
  changes only the category rule. (B) it stays a follow-up at a new "paid follow-up" fee (Egypt's استشارة) — new fee columns
  on the provider and the organisation (H4).
- **D1c — what uses up the allowance.** (A) every completed follow-up. (B) **Recommended:** only completed follow-ups with **no
  service done** (review visits); a treatment session is paid through its procedures or plan, and under A the second plan
  session inside 14 days would pay a consultation. (C) only follow-ups whose stored reason is `free_follow_up` — nearly B, but
  it ties the encounter rule to a billing column.

**Proposed design** (D1a A, D1b A, D1c B)
- `visitCategoryFor` gains `freeFollowUps: number | null`; a history entry gains `has_procedures` (at least one non-cancelled
  procedure). After the window check, count the completed `follow_up` visits after the anchor that have no procedure; at or
  above the limit, return `new_consultation`, which anchors the next window.
- `repo.findVisitHistory` (`encounter.repository.ts:45-74`) adds a count of non-cancelled procedures; `findCategorySettings`
  (:80) and `DEFAULT_CATEGORY_SETTINGS` (`encounter.service.ts:145`) read the new column.
- Every caller already goes through `visitCategoryFor`, so the fee, check-in invoice, 039's payment gate, walk-in fee and Today
  board all follow. Only visits created afterwards change (category fixed at creation). A setting change is audited as an
  organisation update.
- Migration: `organizations.free_follow_ups SMALLINT NULL CHECK (1..20)` — additive, no data step.
- Client: AdminOrg number field "Free follow-ups per consultation (empty = no limit)" with an en/ar help line; the board's
  "follow-up n since consultation" stays.
- Tests first: new cases in `server/tests/fixtures/visit-category-reference.json` (limit 1 reached → new consultation; plan
  sessions not counted; new anchor resets the window; closed case; null = unchanged); organisation validator range; a check-in
  invoice charging the second follow-up; AdminOrg field; locale parity.
- Spec: §5 field; §9 rule 23 allowance sentence; §21 Encounter rows "second review in the window" and "treatment sessions in
  the window"; §20 note (Organization Write).
- Lane 3 (H1 new rule and field; H4 consultation fee charged). Size **S**.

---------------------------------------------------------------------------------------------------------------------------
## 2. "Services list: add a column showing who collected the services' invoices"

**What exists**
- `Payment.received_by` = who received the payment (§12 entity, spec 2954), set to the user who recorded it
  (`payment.service.ts:75`).
- The visit's *Services* list is `client/src/components/encounters/VisitServicesCard.tsx`: name, quantity, total, status
  (:145-148). Since rule 35 it starts with a consultation row showing where the consultation is billed (`ConsultationRow`
  :241-272, from `GET /encounters/:id/consultation`, `invoice.service.ts:370-394`). Procedure rows show **no** invoice or payer.
- Precedent, 041 *Fee taken by* (§8 rule 25, spec 1667-1673, and rule 27's table): Payments Read holders only, from
  `payments.received_by`, "+n" for several payments (`invoice.repository.ts:114` `findCheckInPayments`, `invoice.hooks.ts:95-102`).
- `Payments.tsx:111` has *Received by*. The invoice page's payments table (`Invoice.tsx:440-444`) and the hub Billing tab
  (`BillingTab.tsx:223-227`) do not; invoice detail sends only the `received_by` id (`invoice.service.ts:909`). The daily cash
  summary already totals by receiver (§12 rule 25).
- Doctors have Invoices Read (b) summary without payment rows and **no Payments Read** (`config/permissions.ts:106-113`; §20
  lines 4451-4457).

**Gap:** a service cannot be traced to the money taken for it or to the person who took it.

**Owner decisions**
- **D2a — where.** (A) **Recommended:** a *Collected by* column on every Services row (consultation and procedures). It shows
  the invoice billing the row (check-in, visit, plan or supplementary invoice; number and status chip) and who recorded its
  patient payments (name, employee number, "+n"). Also add *Received by* to the invoice page and Billing tab payment tables.
  (B) only an invoice-level column in the Invoices list.
- **D2b — who sees names.** (A) **Recommended:** Payments Read holders only (Owner, Admin, reception, accounts); doctors see
  the paid state. Identical to rule 25; §20 (b) unchanged. (B) the visit's own doctor too — a §20 change (H1 permission).

**Proposed design**
- `GET /encounters/:encounterId/billing` (Invoices Read; doctor's (b) scope = own visits only, else 404, as rule 35) answers
  `{ consultation, procedures: { [procedure_id]: { invoice: {id, invoice_number, status} | null, collected_by: [{ id, name,
  name_ar, employee_number, amount, method, paid_at, kind }] | null } } }`.
- Row → invoice: a procedure → its live line by `procedure_id`, else its planned chain's plan invoice (reuse
  `findBilledProcedureIds`/`findCoveringInvoiceId`, `invoice.repository.ts:308`); the consultation → rule 29/35's invoice.
  `collected_by` is `null` without Payments Read. Insurer money is not listed; the chip says "Insurer pending" when
  `insurer_balance` > 0. Invoice detail payments gain `received_by_user` (person ref + employee number). No migration.
- Client: the column in `VisitServicesCard` (a popover lists each payment); `Invoice.tsx` and `BillingTab` columns; en/ar keys.
- Tests first. Server: row → invoice mapping (direct line, plan invoice, check-in consultation, cancelled invoice ignored),
  refunds marked, doctor gets no names, another doctor's visit 404, receptionist gets names. Client: column with and without
  Payments Read.
- Spec: §12 rule 35 extended ("The visit's services and their collection"); §20 note: names need Payments Read.
- Lane 3 only for H1 (new answer field and column). Size **S**. Could ship first, alone.

---------------------------------------------------------------------------------------------------------------------------
## 3. "A button to send the services for payment (*Send cash bill* / *Send insurance bill*) instead of *Complete visit*, which closes the visit and stops the doctor opening it again"

**What exists**
- The draft is made only at completion: `completeEncounter` → `runEncounterCompleted` → `draftOnCompletion`
  (`encounter.service.ts:366-389`, `invoice.hooks.ts:34`, `invoice.service.ts:683-692`; §12 rules 13, 27).
  `POST /encounters/:id/invoice` refuses an open visit (`invoice.encounter_not_completed`, :348). Doctors lack Invoices Create
  and get a draft only because completion makes it.
- What the clinic saw: under Services, an open visit shows "invoice is made when the visit is completed" and *Complete visit*
  (`Encounter.tsx:574-583`). Reopen needs full scope, so a doctor gets 403 (`encounter.service.ts:414-415`, §9 rule 9); after
  046 a reopen leaves the appointment Completed (046 §9 rule 25).
- Coverage (rule 16 snapshot): cash = 100 % patient; insurance = copay + insurer share (`invoice.calc.ts`, `shared/coverage.ts`).
  `refreshInvoice` (:1076-1120) re-reads the snapshot each time and `PUT /invoices/:id` (:1004-1030) cannot change the file
  type, so **an insured patient's visit cannot be billed as cash today** unless the patient's coverage is edited.
- **One live invoice per visit:** partial unique index `invoices_encounter_live_key`
  (`migrations/20261006200000_billing/migration.sql:371`). Work added to a reopened visit after its invoice was issued is never
  billed — **open owner item A8-2** (`docs/todo-later.md:47-49`, H8).
- The Today card offers *Open invoice* / *Take payment* only for **completed** visits (`useTodayActions.tsx:105-117`), though the
  `invoice` card field already carries an in-progress visit's invoice (`invoice.hooks.ts:59-70`).

**Gap:** the doctor cannot hand the bill to the desk, or choose cash or insurance, without closing the visit — then cannot reopen it.

**Owner decisions**
- **D3a — "cash / insurance bill".** (A) **Recommended:** one route per bill. *Send insurance bill* applies the patient's
  insurance (rule 16) and shows only with an active insurance coverage on the visit day. *Send cash bill* bills as cash
  (patient 100 %, no insurer, no file discount). A cash patient sees one *Send bill*. The route is stored as invoice `bill_as`
  (`coverage` | `cash`), kept through refreshes and the close, and switchable on the draft by the desk (Invoices Create,
  audited). Matches the two buttons, keeps one invoice per route, leaves `billing-math.ts` untouched. (B) cash or insurance per
  service on one invoice (a "not covered" line) — changes the line-share maths, its client mirror and fixtures (H4-heavy);
  later, if the clinic often splits. (C) two invoices per visit (cash + insurance) — rewrites per-visit uniqueness and billing
  state everywhere. Ask the clinic: "Do you split one visit between cash and insurance?"
- **D3b — services added after the bill was issued or paid.** With *Send* before *Close* this becomes normal (patient pays and
  leaves; the doctor adds a forgotten service). (A) refuse a resend (409 `invoice.visit_invoice_issued`) and list the visit as
  *Unbilled work* in *Visits to invoice* (A8-2's first step); weakness: the desk can only make a manual invoice, not linked to the
  visit, not attributed to the doctor, and never clearing the flag. (B) **Recommended:** a **supplementary draft** — a second
  live invoice, allowed only when every other live invoice of the visit is issued. Index: replace `invoices_encounter_live_key`
  with unique (`encounter_id`) WHERE `status = 'draft'` (at most one open draft per visit). It carries only unbilled work (rule
  14 already skips procedures on another live invoice) and no second consultation line. It also **closes A8-2** (H8). (C) both.
- Coordination point, not an owner decision: whether *Send* moves the appointment to *Done*. Assumed **no** — it stays
  In-progress until *Close visit* (no §8/§18 change). Billing does not depend on it.

**Proposed design** (D3a A, D3b B)
- **Route** `POST /encounters/:id/send-to-billing` `{ bill_as: 'coverage' | 'cash' }`: Encounters Update with its scope (doctor =
  own visits; §20 (a), an existing pair), providers or full scope only (as rule 8); validator closed list; audit registry
  `selfAudited` — the invoice service records the create or update with `bill_as` and lines.
- **Layering:** the encounter module calls a new clinical-hooks seam `onEncounterSentToBilling`, registered in `invoice.hooks.ts`
  (today it never imports billing, `shared/clinical-hooks.ts`).
- **`invoiceService.sendVisitBill(encounterId, billAs, actor, meta)`** — In-progress only (Completed → *Create invoice*/refresh;
  Cancelled → 409); under `lockPatientBilling` with `encounterLines` (:128-163; consultation still skipped after a check-in invoice,
  rule 29):
  - (i) nothing billable (fee 0 or paid at check-in, no unbilled procedure) → 409 `invoice.nothing_to_bill` naming the
    would-be reason (free follow-up / covered by plan / paid at check-in); no reason is stored (only at close);
  - (ii) no live draft → create (`writeDraft`);
  - (iii) live draft → rebuild its own lines, keep hand-added lines and the invoice discount, as re-completion does (rule 13);
    set `bill_as`, re-snapshot;
  - (iv) only issued invoices → supplementary draft when there is unbilled work, else 200 with the existing invoice;
  - inactive patient → 409 `errors.patient_inactive`; a race on the unique index returns the winner.
- **Coverage:** `snapshotOn(patient, …, settings, billAs)` — `cash` → cash snapshot; `coverage` → rule 16 as today (expired card
  → cash with `coverage_expired` and a warning); insurance with no insurance coverage → 409 `invoice.no_insurance_coverage`.
  `refreshInvoice`, `redoDraft`, `draftOrReason` pass the stored `bill_as`; `PUT /invoices/:id` accepts it on a draft (Invoices
  Create) and re-snapshots.
- **Close after send:** `draftOnCompletion` refreshes the live draft (route kept); an issued invoice with new work → supplementary
  draft, as (iv). Rule 27 billing state = *invoiced* when any live invoice exists (status = most recent); `visitConsultation`
  (rule 35) reads the invoice holding the consultation line; the 14 `findLiveByEncounter` uses in invoice.service/repository
  become "the open draft" or "any live" as fits.
- **Desk:** an In-progress Today card / waiting-table row with a live visit invoice shows *Bill sent — Draft / To pay / Paid* with
  *Open invoice* and *Take payment* (draft: issue then pay, as `payDraft`); widen the completed-only gate
  (`useTodayActions.tsx:105-117`). `stale_draft` in *Visits to invoice* also lists drafts of open visits sent > 2 days ago.
  Optional later: a bell notice to the desk.
- **Cancelling a visit with an issued invoice** today leaves a paid invoice on a cancelled visit (rule 19 cancels drafts only).
  Recommended: 409 `encounter.has_issued_invoice` until refund + credit note (H4 rule; also for reopened visits).
- **Reports (§15, spec 3859):** an invoice issued while the visit is open is billed on its issue day; the visit counts as "seen"
  and in revenue-by-doctor visit counts only once closed. Document it; no code change.
- **Migration** `…_visit_billing`: enum `InvoiceBillAs` + `invoices.bill_as NOT NULL DEFAULT 'coverage'` (additive); under D3b
  B the index swap with a `-- rollback-safe:` note for `check-migration-safety.mjs` (rollback only while no visit has two live
  invoices). No row-level-security or tenant-tables change.
- **Client:** `Encounter.tsx` `servicesBilling` (:574-601) — *Send insurance bill* + *Send cash bill* (or *Send bill* for a cash
  patient; coverage from the patient's coverage API) replace *Complete visit*; after sending, the chip, *Open invoice* for
  Invoices Read holders, *Send again* when services changed. *Close visit* is placed by the open/close design. Invoice page:
  *Bill as* select on a draft and a "Billed as cash — insurance not used" header line. en/ar keys; a help topic line.
- **Tests first.** Server `tests/encounters/send-to-billing.test.ts`: create, resend, issued → supplementary, nothing to bill,
  cash on an insured patient, insurance without coverage, other doctor 404, receptionist 403, cancelled visit, close after send
  keeps the route, check-in consultation skipped, concurrent sends; rbac matrix replay, audit tests, migration safety. Client:
  Encounter buttons by coverage, `useTodayActions` in-progress bill, Invoice `bill_as` select.
- **Spec v1.46.** §9 new rule 26 *Send to billing*, rule 21 and the Encounter-flow note amended. §12 Invoice `bill_as`; rule 13
  (drafts also on *Send*); rule 16 (cash route); rule 29 (also on a send); a new supplementary-invoice rule amending the "unique
  non-cancelled invoice per encounter_id" note and rule 27's billing state; rule 19 (no cancel with an issued invoice). §8 rules
  21/27 in-progress cards with a bill; §19 the index; §20 notes; §21 Billing rows (work after payment, cash route, cancel after
  payment).
- Lane 3 (H1; H4 coverage snapshot and invoices per visit, attribution unchanged; H8 A8-2). Size **M–L**.

---------------------------------------------------------------------------------------------------------------------------
## Conflicts and lane

- **Spec:** the §12 field note "unique non-cancelled invoice per `encounter_id`" (spec 3028), rules 13 and 16, and rule 27's
  single-invoice billing state conflict with D3a/D3b B; §9 rule 21 says the invoice comes at completion. All amended above.
- **046:** no conflict. Its "re-completion leaves the appointment alone" is what *Close visit* after *Send* needs; its cancel of
  a reopened visit back to Checked-in is irrelevant; the early check-in "pay first" rule is untouched (*Send* is the end-of-visit
  bill; 039/046 gate the consultation at check-in).
- **045:** new money code uses 045's minor-unit helpers (`shared/currency-units.ts`, `money()`), not `toCents`.
- **todo-later:** A8-2 (lines 47-49) is answered by D3b; F-024 ("toast over *Complete visit*", line 35) moves with the button;
  037 D1 "eight visit buttons stay" (line 280) unaffected.
- **Lane 3** for all three (H1, H4, H8). One Spec Kit feature **048**: US1 = item 3 (P1), US2 = item 1 (P1), US3 = item 2 (P2);
  item 2 could go first as a small slice. **Migration:** one — two additive columns + the index swap under D3b B; no data step.

## Ordered tasks (after 045, 046 and 047 are merged; branch `048-visit-billing-handoff`)

1. Owner answers D1a–c, D2a–b, D3a–b and confirms the open/close assumption (Lane 3 notice per item).
2. Spec v1.46 amendments (§5, §8, §9, §12, §15 note, §19, §20, §21); `/speckit-specify` citing them, then plan, tasks, analyze.
3. Red tests: visit-category fixture; send-to-billing service and route; supplementary-invoice billing state, visits-to-invoice
   and rule 35; collected-by endpoint; client (Encounter buttons, VisitServicesCard column, Today in-progress bill, AdminOrg
   field, Invoice `bill_as`).
4. Migration `…_visit_billing` (`free_follow_ups`, `bill_as`, index swap) with its `rollback-safe` note; schema; validators.
5. `shared/visit-category.ts` allowance, repository `has_procedures`, settings read, organisation field and validator.
6. Invoice service: `bill_as` in `snapshotOn`/refresh/redo/draft; `sendVisitBill`; supplementary draft; plural "live invoices"
   in billing state, visits-to-invoice and `visitConsultation`; refuse cancelling a visit with an issued invoice.
7. Encounter route + `onEncounterSentToBilling` seam; `invoice.hooks` registration; audit registry `selfAudited`.
8. `GET /encounters/:id/billing` (collected by) and `received_by_user` on invoice detail.
9. Client: Encounter send buttons and chip; VisitServicesCard *Collected by*; Invoice *Bill as* and *Received by*; BillingTab
   column; useTodayActions in-progress bill; AdminOrg field; en/ar; help topic.
10. Full local gate (AGENTS.md §3); docs (phases, specs README, status report, CLAUDE.md 048 line, todo-later: tick A8-2); owner
    walk with the dentist; merge only after the owner's "merge".
