# Feature Specification: Reception Money — own collections, no doctors' income (feedback G2)

- **Feature Branch**: `050-reception-money`, cut from `master` after 045, 046, 047, 048 and 049 are merged.
- **Created**: 2026-10-28.
- **Status**: Spec. AGENTS.md Lane 3: H1 (§20 amendment — a new pair and a new (a) meaning) and H5 (a data step rewriting
  existing grants). The owner answered D1–D6 on 2026-10-28 (final).
- **Input**: design brief `feedback-briefs-2026-10-28/g2-reception-money.md` (the dentist's feedback of 2026-10-27). Code
  read in `clinic_system-047` (master + 046 + the 047 working tree); money helpers from `clinic_system-045`.
- **MVP spec v1.48** (`mvp-amendment.md`): §6 *Default Roles*, §8 r25 note, §12 r22/r25, new §12 r37 *Own collections*
  (drafted as r38; 048 added no §12 rule, so it took the next free number at build time — and §21 *Billing* #17–#23),
  §15 r16, §19 index, §20 row + notes, §21 *Billing*.
- **phases.md**: new item *050 Reception money* (post-audit feedback, G2).

## Owner decisions (2026-10-28, final)
1. **The Receptionist must not see the doctors' income.**
   - *Provider income* («دخل الأطباء») and *Receivables* leave her sidebar, **and the API refuses them**.
   - New §20 row **Income — Read** (`income:read`): Owner ✅, Admin ✅, Doctor ✅ (a) own, Assistant ❌, Receptionist ❌,
     Accountant ✅. It covers provider income, insurer receivables and the insurer-payment list.
2. **My collections**: only the money **this** receptionist recorded, today by default — by method, the refunds she made,
   and the invoices she collected on.
   - The day is the one the payment was **recorded** on (`created_at`, clinic time zone), never the payment date (which
     can be back-dated).
   - A printable **hand-over slip** with signature lines, on the existing report framework.
3. **Other receptionists' payments**: hidden — Payments Read becomes **(a) own** for the Receptionist. A patient's or an
   invoice's payments and the Today board stay **whole**: the patient file is clinic-wide (as in 047).
4. **Sidebar**: two money entries for the Receptionist (*Invoices*, *My collections*). Owner, Admin and Accountant keep
   five.
5. **No hand-over confirmation step** (brief D4 option B is not built).
6. **Existing clinics**: a migration data step narrows the system Receptionist's Payments Read to (a), and grants
   `income:read` to the system roles and to custom roles that already read invoices.
7. *Check in and pay* and *Take payment* (037/039) keep working unchanged.

## User Stories

### US1 — The front desk sees no doctor's income (P1)
Her *Billing* section shows *Invoices* and *My collections* only. Typing `/billing/income` or `/billing/receivables` lands
on the dashboard. A crafted `GET` of provider income, receivables or insurer payments answers **403**.

**Acceptance**: the three routes need `income:read`.
- Receptionist: 403.
- Doctor: 200 for their own figures; 403 when naming another provider; receivables only of their attributed invoices;
  insurer list empty.
- Accountant, Admin, Owner: 200 for anyone (with the picker).
- An `own` holder never reads another person's figures.

### US2 — A receptionist counts her shift and prints the slip (P1)
*My collections* (1 click) shows, for today and her active branch:
- received / refunded / net **by method**, *Cash to hand over* (cash received − cash refunded) and the number of invoices;
- her payments (time, PAY number, invoice link, patient, method, amount) and her refunds; a row whose payment date
  differs from its recorded day carries a *Dated …* chip.

*Print hand-over slip* (2nd click) prints the clinic header, her name and employee number, the branch, the day, the print
time, the totals, cash to hand over, the rows, and two signature blocks: *Handed over by* / *Received by* (name,
signature, time).

**Acceptance**: under (a), `GET /billing/collections` answers only the caller's rows of that local day and branch.
`received_by` naming another person → 403. A payment recorded today with a back-dated `payment_date` counts today.

### US3 — Collecting and the patient file are unchanged (P1)
*Check in and pay*, *Take payment*, the invoice list's *Pay*, the patient *Billing* tab and the invoice page keep working.
The Billing tab and the invoice page list **every** payment of that patient or invoice, with receipts. The Today board's
*Fee taken by* still names the recorder.

**Acceptance**: under (a), `GET /payments?patient_id=` and `?invoice_id=` answer whole. `fee_payments` (§8 r25) is filled
for any Payments Read scope. The 037/039 tests stay green. A check-in payment shows in her collections.

### US4 — Existing clinics upgrade without anyone silently losing access (P1)
After the upgrade the system Receptionist reads Payments with (a). The system Owner, Admin and Accountant hold Income Read
(all), the Doctor holds it with (a), and custom roles that read invoices read income at the matching scope. A release note
asks the Owner to review custom roles.

**Acceptance**: the data-step replay test passes twice in a row with the same result.

### US5 — The accounts desk is unchanged and can read one cashier's collections (P2)
The Accountant keeps *Payments*, *Receivables*, *Cash summary* and *Provider income*. In the cash summary's *By receiver*
card, each name opens that person's collections (`/billing/collections?received_by=…&date=…&branch_id=…`), where the
Accountant can print that slip.

**Acceptance**: full Payments Read names any member; an unknown member → 404. The cash summary's figures are unchanged.

## Edge Cases
- **Back-dated `payment_date`**: counted in the recorder's collections on its recorded day, with the *Dated* chip. The
  cash summary still keys on `payment_date` (rule 25 is unchanged).
- **Recorded at 23:59 or 00:01**: belongs to that local day of the organisation's time zone, whatever the server's zone.
- **Refund of a colleague's payment**: counts in the **refunder's** collections (the cash leaves that drawer). The original
  payment stays in its recorder's. The Receptionist has no Payments Refund by default.
- **Two branches (047)**: collections of the **active** branch; switching shows the other branch's. A branch outside her
  set → 404 (047 FR-003).
- **`GET /payments?received_by=<colleague>` under (a)**: an empty list, because the own filter is ANDed. There is nothing to
  probe.
- **`GET /billing/cash-summary` under (a)**: only her rows, and `by_receiver` = herself (fails closed). The client never
  offers that page to (a).
- **Custom roles**: a custom role with Payments Read (a) behaves like the Receptionist. Custom roles copied from the
  Receptionist keep `all` until the Owner edits them.
- **Nothing recorded that day**: zero totals and an empty state; the slip still prints (a nil hand-over).
- **Grant already changed by the Owner**: if the system Receptionist's Payments Read was removed or set to (a), the data
  step leaves it alone.

## Requirements
- **FR-001** §20 new pair `income:read`: cells `true, true, 'own', false, false, true`; qualifier `own`; module
  `core.billing` (records); label `resources.income` in en and ar.
- **FR-002** The Receptionist's Payments Read cell becomes `'own'`, so the role editor offers `own` on `payments:read`.
- **FR-003** These routes need `income:read`: `GET /billing/provider-income`, `GET /insurance-companies/:id/receivables`,
  `GET /insurer-payments`. `POST /insurer-payments` stays on Invoices Update.
- **FR-004** Explicit scope mapping in billing controllers: `all` → everyone; `own` / `summary` → the caller. A non-`all`
  scope **never** reads as everyone — this removes the fail-open at `billing.controller.ts:14` and
  `insurer-payment.controller.ts:14`.
- **FR-005** `GET /payments` under (a), without `patient_id` or `invoice_id`, adds `received_by = caller`, ANDed with any
  given `received_by`. With either id it answers whole. 047's branch filter is unchanged.
- **FR-006** `GET /billing/cash-summary` under (a): only the caller's rows, `by_receiver` = the caller. Full scope is
  unchanged.
- **FR-007** New `GET /billing/collections` (Payments Read; `date?`, `branch_id?`, `received_by?`):
  - **rows**: `received_by` = the person, `created_at` in that local day, invoices of the branch (`branchInScope`);
  - **who**: under (a) the caller only (another person → 403); under full scope any member, default the caller (unknown →
    404);
  - **answer**: `date`, `branch`, `cashier` (with employee number), `currency`, `by_method[]` (received / refunded / net /
    count), `cash_to_hand_over`, the totals, `payments[]` and `refunds[]` (`recorded_at`, `payment_date`, `back_dated`,
    invoice and patient refs), `invoice_count`, `generated_at`;
  - **amounts**: 045 minor-unit helpers.
- **FR-008** §19 index `payments (organization_id, received_by, created_at)`.
- **FR-009** Read-only: no audit entry, no report event (as the cash summary; the slip is about no patient).
- **FR-010** For any Payments Read scope, the Today board's `fee_payments`, the invoice-detail payments and the receipts
  are unchanged.
- **FR-011** Migration `…_reception_money` (idempotent, replay-tested):
  - adds the index and the permission;
  - grants system Owner, Admin and Accountant `all` and the Doctor `own`;
  - grants custom roles holding `invoices:read` (`all` → `all`, narrower → `own`);
  - sets the system Receptionist `payments:read` from `all` to `own`, only when it is still `all`.
- **FR-012** Client navigation: *Payments* and *Cash summary* get `fullScope`. *Receivables* and *Provider income* need
  `income:read`. New *My collections* (`/billing/collections`) shows only below full Payments Read (`narrowScope`). Route
  guards follow.
- **FR-013** Client:
  - `MyCollections.tsx` with a day filter, titled *My collections* «تحصيلاتي» or *Collections — name*;
  - `CollectionsSlipReport.tsx` with signature lines;
  - receiver links in the cash summary;
  - `MyIncome`, the `Invoices` provider filter, `MyCard` and `FinanceDashboard` follow `income:read`;
  - help topic `my_collections`; strings in en and ar.
- **FR-014** Docs: MVP v1.48, user stories (EN + AR), Help, CLAUDE.md `# 050`, phases, specs/README, status report, todo-later.

**Key entities**: no new table; a `Payment` index (FR-008); the `income:read` permission and grant changes (FR-011).

## Success Criteria
- **SC-001** `tests/rbac/matrix.test.ts` replays every §20 change. The Receptionist gets 403 on the income routes, and no
  `own` holder receives someone else's money. These tests fail on `master`.
- **SC-002** The end-of-shift check takes ≤ 2 clicks (*My collections* → *Print hand-over slip*). Today it takes 3+ and
  shows everyone.
- **SC-003** The 037/039 check-in-and-pay suites (server and client) stay green without edits.

## Assumptions
- **Merge order**: 045 (minor units), 047 (`branchInScope`, active branch), 048 and 049 merge first. Rule 38 and §21
  Billing #20–#26 assume 045 = r36 and 048 = r37 + Billing #17–#19; renumber at merge otherwise. **Renumbered at build
  (2026-10-28)**: 048 added §21 Patient 6–7 only, so the rule is §12 **37** and the edge cases §21 Billing **#17–#23**.
- **Branch**: collections are per active branch, because a cash drawer belongs to one branch.
- **Cash summary**: keeps `payment_date`, for parity with the revenue report's day row (§15 FR-015). Only collections key
  on the recorded instant.
- **Invoices filter**: the provider filter is sourced from provider income, so it disappears for the Receptionist (an
  income view).

## Out of scope
A recorded hand-over confirmed by a second person (brief D4 B); drawer sessions, floats, paid-outs, blind counts (§23);
restricting `payment_date` in the API (it now only stops mattering for collections).
