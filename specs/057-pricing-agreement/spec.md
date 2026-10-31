# Feature 057 — Pricing agreement (per session or fixed plan price)

**Branch**: `057-pricing-agreement` · **Lane**: 3 (H1 §11 + §12; **H4 clinic billing** — new invoice line source, the
agreed-total check) · **Status: APPROVED by the owner 2026-10-30 ("all three specs approved"), including its "Decided by the planner" list**. Order: 054 → 056 →
**057** → 058.

**Source**: `docs/feedback/2026-10-30-treatment-sessions-followup-billing.md` (§2, §6, §9.3 PlanPricingAgreement, §9.4–9.5,
§10 TR-004–TR-007, BL-001–BL-003, §13.2, §13.5, §14) and the owner's decisions of 2026-10-30 (#3, #11, #12).

## Owner decisions that bind this spec (2026-10-30, verbatim)

| # | Decision |
|---|---|
| 3 | «Fixed Plan: الطبيب يختار عند قبول الخطة بين الدفع الكامل أو الدفع حسب المراحل. يسمح بالدفع على دفعات، ولا يجوز تجاوز إجمالي الاتفاق.» |
| 11 | «الخطط المقبولة القديمة تستمر بنظام Per Session دون تغيير أو إعادة تسعير.» |
| 12 | «Fixed Plan مع Insurance مؤجل لمرحلة لاحقة. الإصدار الأول يدعم Cash وقواعد التأمين الحالية لـ Per Session.» |

## Today (v1.53)

Each planned procedure has `estimated_price − discount = final_price`, locked once the plan is accepted (§11 rule 12); plan
invoices bill chosen items at `final_price` and never bill an item twice (§12 rule 21); a visit's procedures linked to a
planned item already on a plan invoice are left off the visit invoice (`covered_by_plan`, §12 rule 27). That **is** per-session
(per-item) pricing. There is no package price and no payment schedule.

## User stories

- **US1 (P1)** Accepting a plan, the doctor chooses **Per session** (today's behaviour, the default) or **Fixed price**.
- **US2 (P1)** Fixed price: the doctor enters the **agreed total** (default = the plan's total) and the billing schedule —
  **Full** (one invoice for the whole amount) or **By phase** (an amount per phase; defaults split in proportion to each
  phase's items; must add up to the agreed total).
- **US3 (P1)** The desk bills a fixed-price plan: *Full* → one plan invoice for the agreed total (issued at acceptance or
  later); *By phase* → one invoice per phase when the doctor or desk chooses *Bill phase 2*. The patient may pay any invoice
  in several payments (existing partial payments).
- **US4 (P1)** The visits of a fixed-price plan never bill the plan's procedures one by one (they are covered by the
  agreement); a procedure **outside** the plan in the same visit is billed as usual.
- **US5 (P1)** Nothing billed for a fixed-price plan ever goes above its agreed total — a second full invoice, a phase invoice
  above its amount, or invoices adding up to more are refused; a credit note frees the amount again.
- **US6 (P2)** Old accepted plans keep billing per session, unchanged and not re-priced (#11).

## Functional requirements

- **FR-001** `treatment_plans.pricing_mode` enum `per_session` | `fixed_plan` (default `per_session`; every existing plan
  stays `per_session` — #11). Chosen in the accept step (`POST /treatment-plans/:id/accept` gains `pricing_mode`,
  `agreed_total`, `billing_schedule`, `phase_amounts`). After acceptance it changes only through an amendment (§11 rule 14)
  or an approved additional cost (058) — TR-005.
- **FR-002** Agreement history — table `plan_agreements` (forced RLS, tenant-tables **KEEP**, exported): `id`,
  `treatment_plan_id`, `version` (1, 2, …), `pricing_mode`, `agreed_total` (numeric(13,3), the currency's digits), `currency`
  (snapshot), `billing_schedule` `full` | `by_phase` (fixed only), `phase_amounts` JSON `[{ phase_id, amount }]` (by phase
  only; sum = agreed total), `vat_snapshot` (the clinic's VAT settings of the day, BL / PR-006), `accepted_by` (the user who
  recorded it), `accepted_at`, `reason` (version ≥ 2), `superseded_at`. The plan's live agreement = the latest version
  without `superseded_at`. Version 1 is written at acceptance for **both** modes (per session records the plan total as a
  reference only). Old accepted plans get **no** row (read as per session, no reference total).
- **FR-003** Agreed total for fixed plans: any amount ≥ 0 in the currency's digits (§12 rule 36); it may differ from the
  items' sum (a package price). The items keep their prices for reports only (document §6.2: never split into per-session
  charges automatically).
- **FR-004** Billing (`POST /treatment-plans/:id/invoices` extended, Invoices Create):
  - per session → unchanged (§12 rule 21).
  - fixed, `full` → one line `line_kind = plan_agreement` for `agreed_total − already billed` (full schedule) referencing the
    plan and the agreement version (`invoice_items.plan_agreement_id`, `treatment_phase_id` NULL).
  - fixed, `by_phase` → `{ phase_id }`: one `plan_agreement` line for that phase's amount `− already billed for that phase`.
  - `LineKind` += `plan_agreement`; the line is **cash only** (#12): the invoice's `bill_as` is forced `cash` and no
    insurance share is computed; VAT as for a service line under the snapshot (a VAT-exempt clinic stays exempt). If any
    `billing-math.ts` change is needed it is limited to recognising the new line kind — no rule change.
- **FR-005** Enforcement (BL-001/002): billed = sum of the plan's live `plan_agreement` lines (issued or draft, not cancelled)
  minus their credit notes. A new or edited line that would make billed > live agreed total (or > a phase's amount) is
  refused `409 plan.agreement_exceeded` with `{ agreed_total, billed, remaining }`; checked under a row lock on the plan (two
  desks at once cannot both bill it). Re-trying the same request never adds a second line.
- **FR-006** Visits of a fixed plan: `encounterLines` leaves out procedures linked to planned procedures of a `fixed_plan`
  plan (as `covered_by_plan`); a visit with nothing else to bill gets `no_charge_reason = covered_by_plan`. With 056 the
  session visit already charges no consultation fee.
- **FR-007** Plan read gains `pricing_mode`, the live agreement and `billing: { agreed_total, billed, paid, remaining,
  phases: [{ phase_id, amount, billed, paid }] }` (Invoices Read only — as §12 rule 21's billed/paid/remaining).
- **FR-008** Client: accept dialog (*Pricing* segmented control, agreed total, *Full / By phase* with phase amounts and a
  running sum); plan page *Agreement* card (mode, agreed total, version, billed / paid / remaining, *Bill full amount* or
  *Bill phase n*); plan invoice dialog follows the mode; every string en + ar; help topic.
- **FR-009** Migration `<ts>_pricing_agreement` (enums `PlanPricingMode`, `PlanBillingSchedule`, `LineKind` += `plan_agreement`
  in its own enum migration; `treatment_plans.pricing_mode`; table `plan_agreements`; `invoice_items.plan_agreement_id`,
  `invoice_items.treatment_phase_id`; no data step — #11). Rollback file (only before the first `plan_agreement` line).

## Success criteria

- **SC-001** Fixed 3,000 by phase (1,000 / 2,000): *Bill phase 1* → 1,000; again → 409; credit note 400 → *Bill phase 1*
  bills 400; phase 2 → 2,000; a third → 409. Partial payments on each invoice work as today.
- **SC-002** A fixed-plan session visit with a planned crown and an unplanned filling → the visit invoice holds the filling only.
- **SC-003** Two simultaneous *Bill full amount* → one invoice.
- **SC-004** Per-session plans, old and new, bill exactly as before (existing plan-invoice tests unchanged).
- **SC-005** Changing the clinic's VAT later does not change issued plan invoices (PR-006 — already true of issued invoices).

## Decided by the planner — please confirm at review

1. A fixed agreed total may be **lower or higher** than the items' sum (package price).
2. *By phase* defaults to amounts **in proportion** to each phase's items; the doctor can edit them.
3. Fixed-plan invoices are **cash only** in v1 (#12), even for an insured patient.
4. Who chooses the pricing = whoever may accept the plan today (Treatment Plans Write — the doctor on own plans, Owner/Admin).
5. A deposit before acceptance is **not** in v1 (document §6.4 mentions it — later).

## Out of scope

Insurance on fixed plans (#12); deposits before acceptance; automatic phase billing when a phase starts (the desk or the doctor
presses *Bill phase n*); changing the agreement other than by amendment or 058.

## Owner review 2026-10-31

The owner's decisions, verbatim:

- «مكان البيانات مقبول، لكن يجب أن يظهر ملخص مالي واضح داخل بطاقة الخطة نفسها» — the plan page's *Agreement* card shows agreed / billed / VAT / total / remaining itself (the figures
  still come from `GET /treatment-plans/:id/invoices`, Invoices Read).
- «لا أقبل عرض مبلغ باسم Billed So Far أو Remaining دون توضيح أنه قبل الضريبة… يجب أن نميز بين Net / VAT / Gross… يجب تحديد هل Agreed Plan Price شامل VAT أم غير شاملها، ثم تطبيق حد الفوترة على الأساس نفسه…
  إذا كان غير شاملها، يجب أن تكون طريقة الحساب موثقة بوضوح.»
- «Remaining = Agreed Price (Excl. VAT) − Net Billed (Excl. VAT)», showing «Agreed Price (Before VAT) / VAT / Total Including VAT».
- «يجب ألا يؤدي إصدار Credit Note إلى خصم الضريبة مرتين أو تحرير مبلغ غير صحيح من سقف الاتفاق».
- «ماذا يحدث إذا كان المريض معفى من VAT ثم أُصدرت فاتورة لمريض غير معفى أو العكس؟ يجب أن يكون سقف الخطة ثابتًا قبل VAT، بينما الضريبة تحسب وفق أهلية المريض والقواعد المعتمدة وقت إصدار الفاتورة.»

Planner decision (the basis the code already used and every service price uses): the agreed price is **before VAT**, because VAT depends on the patient; the cap is on the net.

Built: labels everywhere ("Agreed price (before VAT)", accept dialog: *VAT is added on each invoice as for any service*); `GET /treatment-plans/:id/invoices` `agreement` adds `vat_billed`,
`total_billed` and `vat_now { vat_rate, exempt, agreed_vat, agreed_total_incl_vat }` (the VAT of the agreed price *for this patient now*; the VAT actually billed is shown separately); the card
shows them with the note that the limit stays on the amount before VAT; formula documented in MVP §12 rule 41. Tests: a partial credit note on an invoice with VAT frees exactly its net amount;
exempt citizen then non-exempt (and the reverse) - each invoice's VAT follows its own day, earlier invoices do not change, the cap stays on the net; card and accept-dialog labels;
`plan_agreements` isolation between two clinics (`tests/rls/follow-up-isolation.test.ts`).
