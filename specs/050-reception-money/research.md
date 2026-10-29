# G2 — Reception money: own collections, cash hand-over, no doctor income (design brief, not built)

Source: dentist's feedback 2026-10-27 on the Receptionist sidebar. Read on `master` 1083624 (MVP v1.42) + `clinic_system-047`
(047 branch access, spec only, tasks unticked). Nothing was run or changed. **Lane 3** (AGENTS.md §0: H1 §20 + spec, H4 money
records, H5 data step that rewrites existing role grants; option B also adds a table). After "go" → Spec Kit feature
**048** (next free number), built **after 045 (3-decimal money) and 047 (branch access)** — both touch the same billing services.

## 0. In one paragraph
Today a Receptionist sees five Billing entries (`navigation.ts:47-55`): Invoices, Payments, Receivables, Cash summary and
**Provider income — Arabic label "دخل الأطباء" (doctors' income)** (`ar/translation.json:644`). The last one shows **any doctor's**
billed and collected money by day and by service. Payments and Cash summary show **every** receptionist's collections.
Proposal: the Receptionist reads only **her own** collections (a new `own` (a) scope on Payments Read). Doctor income and
insurer receivables move to a new §20 row the Receptionist does not hold. The Receptionist's Billing area becomes **two
entries**: *Invoices* (to issue and collect) and *My collections* (what she took, a printable hand-over slip and, with option B, a
recorded hand-over that an Accountant/Owner/Admin confirms).

## 1. "Must not see the doctor's income"
**What exists**
- §20 Invoices Read Receptionist ✅ full (`spec:4451`, `permissions.ts:106`); Reports Read ❌ (`spec:4465`, `permissions.ts:123`).
- Provider income `GET /billing/provider-income` is gated only on Invoices Read (`billing.routes.ts:15`; §12 rule 25 `spec:3109-3112`; §20
  v1.17 note `spec:4500`). With the `all` scope the service returns the full doctor list and any doctor's figures
  (`billing.service.ts:145-147`): billed, collected, by_day and by_service. Page `MyIncome.tsx:33,70-79` (provider picker for `canFully`);
  route `App.tsx:205`; sidebar `navigation.ts:55` (gated on `invoices:read`).
- Invoices list: a provider column and per-invoice totals. Its provider filter list comes **from provider income**
  (`Invoices.tsx:66-74`, `canFilterProvider` `:57`). Once provider income is refused, the filter disappears for the
  Receptionist with no extra work.
- Insurer receivables and the insurer-payment list are on Invoices Read (`insurer-payment.routes.ts:14,20`; §12 rule 22
  `spec:3097`). The Receptionist sees what every insurer owes the clinic.
- Not exposed: the dashboard. With no Reports Read the Receptionist gets `TodayStats` (`ClinicDashboard.tsx:87`), which has
  no money figures. `FinanceDashboard`/`TodayAtAGlance` need Reports Read (`Dashboard.tsx:14-15`). `MyCard.tsx:51` needs `isProvider`.
**Gap**: the only exposure is the role's full Invoices Read. Hiding the menu item alone would leave the API answering, but §20
is enforced server-side (constitution; the `tests/rbac` matrix replays it).

**D1 — How to take doctor income away from the Receptionist** (recommended **a**)
- **a. New §20 row `income:read` "Income and receivables / الدخل والمستحقات"**: Owner ✅, Admin ✅, Doctor ✅(a) own, Assistant ❌,
  Receptionist ❌, Accountant ✅. It covers provider income, insurer receivables and `GET /insurer-payments`. Module `core.billing`
  (`modules.ts:40`, a records module, so reads survive a plan change). Doctors keep *My income* (037 D6, §12 rule 31-32).
- b. Gate provider income on Reports Read: no new row, but `core.reports` is a plan-gated **tool** module (`modules.ts:46`). A
  clinic whose plan lacks reports would silently lose doctors' *My income*.
- c. Hide the sidebar entries only: rejected, because the API keeps answering.

**D2 — Insurer receivables for the Receptionist** (recommended **hide**, i.e. include them in `income:read`). The clinic asked
"not the doctor's income as a whole". What insurers owe is clinic income. A patient's own insurer share stays on the patient
balance (§12 rule 24) and the Billing tab. Alternative: keep receivables on Invoices Read (no change).

## 2. "Only collecting… see what they collected daily to hand over the day's custody… not another receptionist's"
**What exists**
- Every payment and refund already records who took it: `payments.received_by` (spec entity `spec:2954`). It is set to the actor
  on payment (`payment.service.ts:75`) and on refund (`:161`, so a refund belongs to the refunder). The Receptionist has no Payments
  Refund (`permissions.ts:113`).
- Cash summary `GET /billing/cash-summary` (Payments Read, `billing.routes.ts:14`) covers one branch and one day
  (`billing.service.ts:65-110`). It shows received / refunded / net, `by_method`, **`by_receiver` (everyone)**, and both row lists.
  The page has a *Print* button (`CashSummary.tsx:73-89`) and the by-receiver card (`:146-154`).
- Payments list `GET /payments` covers the **whole organisation**, with an optional `received_by` filter for anyone
  (`payment.service.ts:99-127`). The page shows a *Received by* column (`Payments.tsx:111,137`).
- **Branch** comes through the invoice: `payments` has no `branch_id` (`schema.prisma:2395-2426`;
  `billing.repository.ts:33`). Indexes: `(organization_id, payment_date)`; nothing on `received_by`.
- **Pitfall 1 (fail-open):** `billing.controller.ts:14` maps every scope except `summary` to `all`. An `own` grant would read
  everything unless this mapping is changed.
- **Pitfall 2:** `payment_date` is accepted from the API as any date (`payment.validator.ts:15`). The UI never sends it, but
  the cash summary keys on it (`billing.repository.ts:33`), so a back-dated payment escapes the day's summary. A custody
  hand-over must not key on `payment_date`.
- **Pitfall 3:** system roles are created once and "never topped up" (`permission.service.ts:124-136`). Editing
  `permissions.ts` alone does not fix the live clinic, so a migration data step is needed (H5).
**Gap**: no per-person view, no hand-over record, and other receptionists' collections are visible.

**Best practice (web, cited at the end)**: give each drawer one person; reconcile at every shift change and at close; count, then
compare with the expected total, with a second person (the manager) checking; keep the saved runs (counted vs expected, the
difference); subtotal by payment type; record cash leaving for other reasons separately. Clinic products (PCC, Athelas, Jane)
reconcile **by the user who posted**, over a **time range**, with **counted vs expected** and saved history. A Dentally user notes
that day-only reports force hand-written carry-over of payments taken after a cash-up. **Blind count** (the cashier counts without
seeing the expected total) is POS practice, but it contradicts the clinic's own wish that the receptionist sees what she
collected. Here the control is the **receiver's** count and confirmation (two-person check), not a blind count.

**D3 — The permission model for "own"** (recommended): Payments Read Receptionist ✅ → ✅ **(a)**, where (a) for Payments means
"the payments and refunds the user recorded (`received_by`)" in `GET /payments` and the cash summary. A **patient's or an invoice's**
payments (`?patient_id=` / `?invoice_id=`, invoice detail, the patient *Billing* tab `BillingTab.tsx:55,64`) and the Today board's
`fee_payments` (§8 rule 25, `spec:1667-1673`) stay whole. This matches 047's "patient file whole, work lists limited" (047 spec
FR-005/006). `SCOPE_RANK.own` already exists (`permissions.ts:207`), and the role editor offers `own` because catalogue qualifiers come
from the matrix cells (`permissions.ts:158-162`).

**D4 — The hand-over** (recommended **B**, built as the feature's second story so slice A can merge on its own)
- **A. View and slip**: *My collections* for a chosen day (default today), keyed by the **recorded instant** (`created_at` in the clinic's
  time zone), not `payment_date`. It shows totals by method (received / refunded / net, **cash to hand over** = cash received − cash
  refunded), the rows with invoice links, and *Print hand-over slip* (cashier, branch, period, totals, signature lines *Handed over by*
  / *Received by*). No table and no migration beyond D5.
- **B. A + a recorded hand-over**: *Hand over* freezes **all my collections not yet handed over** (since the last hand-over, not by
  calendar day, so a mid-day shift change works and no row is lost at midnight). An Owner, Admin or Accountant (Payments Read
  **full**, the branch within their 047 set, **never the cashier**) opens it, enters the **counted cash**, and *Receives* it. A
  difference needs a note. The slip prints with both names. History of past hand-overs.
- C. Full drawer sessions (opening float, petty cash / paid-outs, blind count, X/Z reports): post-MVP (§23).

**D5 — Existing clinics** (recommended **apply**): a data step sets the **system** Receptionist role's `payments:read` from
`all` to `own` (only where it is still the default `all`). It grants `income:read` to the system Owner, Admin and Accountant (all)
and Doctor (own), and to every **custom** role that holds `invoices:read` (all → all, summary → own), so no one loses access silently.
The release note asks the Owner to review custom roles in *Roles*. Alternative: new clinics only (the clinic that complained would
still see everything).

## 3. "Is it necessary to have three entries (cash box, payments, invoices)?" → **No: two** (D6, recommended **a**)
- **a. Two entries**: *Invoices* (unchanged: issue, *Pay* from the list, *Visits to invoice*) and *My collections* = the Cash
  summary route in own mode. *Payments* is hidden (`fullScope: true`, the 023 mechanism `navigation.ts:13-14,131`). *Receivables* and
  *Provider income* go with D1/D2. The Owner, Admin and Accountant keep their five entries as today.
- b. One entry with tabs *To collect* (the invoice list) | *My collections*, using the 2026-10-19 workspace-tabs pattern
  (`navigation.ts:101-119`). This is closest to the clinic's words but means more client work.
- c. Three entries, each narrowed to own: least work, still three clicks to understand one shift.

## 4. Proposed design
**Server**
- `permissions.ts`: payments:read receptionist cell `true` → `'own'`; new row `income:read` (`true,true,'own',false,false,true`).
  `modules.ts`: `income` → `core.billing`. Gates: `/billing/provider-income`, `/insurance-companies/:id/receivables` and `GET /insurer-payments`
  → `requirePermission('income','read')`, with `own` → the provider themselves (the old `summary` branch).
- Scope mapping: in the billing and payment controllers, map `own` explicitly. Never default a non-`summary` scope to `all` (pitfall 1).
- `GET /payments` with own scope: `received_by` is forced to the caller **unless** `patient_id` or `invoice_id` is given. A
  `received_by` of another person under own scope → empty list (no 403, so no probing).
- `GET /billing/cash-summary`: own → only the caller's rows; `by_receiver` only self. Full scope gains an optional `received_by` filter
  (the Accountant prints one receptionist's slip). The 047 branch comes from `branchInScope`.
- *(B)* New table `cash_handovers` (forced RLS, tenant-tables KEEP): `handover_number` CH-00001 per organisation (`nextSequenceTx`),
  `branch_id`, `cashier_id`, `handed_over_at`, `status` (`submitted` → `received`), snapshot by method (received / refunded / net per
  `cash`/`card`/`bank_transfer`/`other`), `cash_expected`, `payment_count`, `note`, `counted_cash`, `difference`, `received_by_id`,
  `received_at`, `receiver_note`, timestamps. Plus `payments.cash_handover_id` (nullable FK) and index `(organization_id, received_by,
  cash_handover_id)`. Additive migration; amount precision follows 045.
- *(B)* Module `cash-handover`. `GET /cash-handovers/open` returns my open rows and totals in the active branch (Payments Create).
  `POST /cash-handovers` stamps my open rows **in one transaction** (`UPDATE … WHERE cash_handover_id IS NULL RETURNING`) and computes
  the snapshot from the stamped rows; with nothing open → 409 `cash_handover.nothing_open`. `GET /cash-handovers` and `/:id` (Payments
  Read; own → mine, others 404). `POST /:id/receive` `{counted_cash, note}` (Payments Read full; cashier → 403
  `cash_handover.self_receive`; compare-and-set → 409 `cash_handover.already_received`; difference without a note → 422).
  Self-audited, `invalidateDashboard` not needed. Optional: a bell notice to the branch's full Payments Read holders.
**Client**
- `navigation.ts`: Payments `fullScope: true`; Receivables and Provider income gated on `income:read`. The Cash summary item gets
  `ownLabelKey: 'nav.my_collections'` (Sidebar picks it when the grant is not full scope). Route guards `App.tsx:202-205` follow.
- `CashSummary.tsx` own mode: title *My collections* / «تحصيلاتي», no receiver card or branch picker beyond 047's, *Print
  hand-over slip* (a `CashSummaryReport` variant with signature lines). *(B)*: an *Open (not handed over)* card + *Hand over cash* /
  «تسليم العهدة»; for full scope, a *Waiting to be received* card with *Receive* (`ReceiveHandoverDialog`) and a receiver filter.
- `MyIncome`, `MyCard.tsx:51`, `FinanceDashboard.tsx:78`, `Invoices.tsx:68` → `can('income','read')`. Help: new topic `my_collections`
  for the receptionist (`helpTopics.ts:47` stays for the others; `help.json` en/ar).
- i18n en + ar: `nav.my_collections`, `resources.income`, `cashSummary.mine_*`, `handover.*` (title, open, hand_over, receive,
  counted, difference, note_required, slip_*, statuses), error keys on the server (`cash_handover.*`).
**Clicks (§6a)**: collecting is unchanged. *Check in and pay* / *Take payment* (037/039) need only Invoices Create + Payments Create
(`useTodayActions.tsx:115-137`, `AppointmentDialog.tsx:185`); the Invoices list *Pay* and the patient Billing tab still read the whole
invoice and patient. End of shift today: Cash summary (1) → find yourself among the receivers → Payments (2) → filter by date. The
Receptionist cannot filter by receiver in the UI and can see everyone. Proposed: *My collections* (1) → *Hand over cash* (2) →
confirm (3) → slip (optional 4). Receiver: Cash summary (1) → *Receive* (2) → counted, confirm (3).

## 5. Conflicts and fit
- **§20**: Payments Read Receptionist ✅ → (a). A new row needs the owner (recipes.md §"A permission": a new pair is Lane 3).
- **§12 rule 25** (cash summary "by method and receiver"; provider income "Invoices Read") and **rule 22** (receivables "Invoices
  Read") are amended. §15 *Reporting Amendment* rule 16 (`spec:3963`) refers to rule 25, so the wording follows.
- **§8 rule 25** (`fee_payments` to Payments Read holders) is kept for any scope: state this explicitly, because it is per patient.
- **§6 Default roles** (`spec:885-886`): "Receptionist → Billing (read/create invoices)" → "+ collect payments; reads only own
  collections".
- **047** (branch access): consistent. Accountant, Owner and Admin keep all branches (`branches:access_all`, 047 FR-002) and full
  Payments Read. Own collections are within the active branch (047 FR-003). A hand-over belongs to one branch, and the receiver must
  have that branch. 047 T009 edits the same list services, so build after it.
- **045** (3-decimal currencies): hand-over amounts and `toCents` math must use 045's minor-unit helpers. Build after it.
- **037 D6 / §12 rule 31**: doctors (b) keep their own invoice list. *My income* moves to `income:read` (a), which is the same data.
- `docs/todo-later.md:277` (Receptionist discount grant): not affected. No other earlier owner decision conflicts.
- **Custom roles** copied from Receptionist keep `all` unless the Owner edits them (D5 changes only the system role).

## 6. Spec amendment outline (v1.46, "Front-desk cash amendment")
- §6 *Default Roles*: Receptionist line updated (above).
- §12 new **rule 36 — Own collections**: the (a) meaning for Payments Read; *My collections* (the day's rows by recorded instant,
  totals by method, cash to hand over, slip); a back-dated `payment_date` never moves a row out of the custody.
- §12 new **rule 37 — Cash hand-over (B)**: entity `CashHandover` + `Payment.cash_handover_id`. Open = mine, not handed over, in the
  branch; hand-over freezes and snapshots; receive with counted cash and a note on difference; never self-received; a refund belongs
  to the refunder's custody; numbering CH-00001; endpoints block.
- §12 rules 22 and 25 amended: provider income, receivables and the insurer-payment list need **Income Read**; the cash summary
  narrows to the reader under (a) and gains `received_by` for full scope.
- §18 *State Machines Summary*: CashHandover `submitted → received`. §19: the payments index above, plus the `cash_handovers` indexes.
- §20: Payments Read Receptionist ✅ (a). New row **Income — Read** ✅ ✅ ✅(a) ❌ ❌ ✅. Note *v1.46*: what (a) means for
  Payments, what Income Read covers, hand-over grants (Payments Create hands over own; Payments Read full receives), and the data step
  (D5).
- §21 *Billing*: hand-over with nothing open; two hand-overs at once; a payment recorded during a hand-over goes to the next one; a
  receiver who is also the cashier.

## 7. Tests to write first
Server:
- `tests/rbac/matrix.test.ts` + `auth-matrix CONTRACT`: the new row and the receptionist (a).
- Provider income, receivables and insurer payments → 403 for the receptionist; 200 own for the doctor; 200 all for the accountant.
- **`own` never reads as `all`** (the controller regression).
- `/payments` own = own rows only. `?received_by=<other>` → empty. `?patient_id=` / `?invoice_id=` → the patient's or invoice's payments whole.
- Cash summary own: totals and `by_receiver` = self.
- `tests/migrations/income-grants.test.ts` (pattern `derm-grants.test.ts`): system receptionist all→own only when default; custom
  roles with invoices:read get income:read; idempotent.
- *(B)*: stamps only my open rows of the branch (409 when none); a concurrent payment lands in the next hand-over; receive by
  the accountant 200, by the cashier 403, twice 409, difference without note 422; RLS/isolation, tenant-tables class, audit.
Client:
- `navigation` tests: receptionist Billing = Invoices + My collections; accountant unchanged.
- CashSummary own mode: no receiver card; the slip has signature lines.
- MyCard / FinanceDashboard / Invoices provider filter follow `income:read`.
- Today *Check in and pay* / *Take payment* suites unchanged and green; locale parity; `permission-labels.test.ts`.

## 8. Lane and size
**Lane 3** (H1, H4, H5; B adds a table, which is additive). After "go", a Lane 2-style Spec Kit feature 048 with the full gate (§3).
- Slice A (D1–D3, D5, D6, view + slip): server ~10 files / 250 lines + a ~40-line SQL data step; client ~10 files / 250; 4 locale
  files; tests ~10 files / 500; spec + docs ~80. **≈ 30 files, ≈ 1,100 lines.**
- Slice B (recorded hand-over): 1 table + 1 column, module 6 files / ~400, client ~5 files / ~400, tests ~450. **≈ 20 files, ≈ 1,300.**

## 9. Ordered task list
1. Owner answers D1–D6 (recommended: D1 a, D2 hide, D3 own, D4 B in two slices, D5 apply, D6 two entries).
2. Wait for 045 and 047 to merge. Branch `048-front-desk-cash`. `/speckit-specify` citing §6, §12 rules 22/25/36/37, §20, §8 rule 25,
   and the phases.md items.
3. Spec amendment v1.46 (§6, §12, §18, §19, §20, §21) and a CLAUDE.md block.
4. Tests first (section 7, slice A). Then `permissions.ts`, `modules.ts`, gates, controller scope mapping, payments and cash-summary own
   narrowing.
5. Migration data step (D5) plus its replay test.
6. Client: navigation `fullScope` / `ownLabelKey`, route guards, CashSummary own mode + hand-over slip, `income:read` call sites, help
   topic, en/ar.
7. Gate (server, client, e2e reception journey), walk as Receptionist and Accountant in both languages, then merge slice A.
8. Slice B: schema + RLS migration, tenant-tables, `cash-handover` module, audit, client dialogs and cards, slip with both names,
   tests, gate, walk, then merge.
9. Update `docs/status-report.md` and `phases.md`; add an owner item in `docs/todo-later.md` to review custom roles after D5.

## Sources
- Shopify, balancing a cash drawer (count before comparing, manager double-checks, one person per drawer, each shift, paid-outs):
  https://www.shopify.com/retail/balancing-a-cash-drawer · PlumPOS, blind count: https://plumpos.com/glossary/blind-cash-count.html
- PCC (group by the user who posted, subtotal per type): https://learn.pcc.com/help/end-of-day-payment-reconciliation-for-the-front-desk/
- Athelas (users + time range, counted vs expected, saved runs): https://docs.athelas.com/insights_front_desk/daily_operations/how_to_reconcile_your_cash_drawer.md
- Jane (run at mid-day hand-over and at close): https://jane.app/guide/transaction-or-cash-out-report
- Dentally community (day-only reports force hand-written carry-over): https://community.dentally.com/practice-admin-45/end-of-day-cashing-up-801
