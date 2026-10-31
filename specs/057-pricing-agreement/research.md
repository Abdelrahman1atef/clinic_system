# Research — 057 Pricing agreement

**R1 — Net, not gross.** Decision: the agreed total, a phase amount and the *billed* figure are net of VAT; a `plan_agreement` line is
`quantity 1 × unit_price = amount`, VAT added by the existing invoice maths (a VAT-exempt clinic stays exempt). Rationale: the owner's
"agreed total" is the price of the work; invoice VAT is a clinic setting. Alternatives: gross totals (rejected — a VAT change would move
the agreement), line-by-line VAT inside the agreement (rejected — a package is one price).

**R2 — Credit notes free the amount.** Decision: billed = Σ live `plan_agreement` line totals − Σ net of the credit notes of those
invoices (`patient_amount + insurer_amount − patient_tax − insurer_tax`). Rationale: spec SC-001 (credit 400 → bill 400 again). Each
plan-agreement invoice carries exactly one line, so a credit note belongs to that line's phase.

**R3 — One line kind.** Decision: `LineKind.plan_agreement` (own enum migration) with `invoice_items.plan_agreement_id` and
`treatment_phase_id`. Alternative: reuse `other` + a description (rejected — reports and enforcement need to find the lines).

**R4 — Locking.** Decision: inside `persistDraft`'s `build(tx)` (already under the patient billing lock) take `SELECT … FOR UPDATE` on the
plan row, then read billed in the same transaction. Rationale: two desks pressing *Bill full amount* serialise (SC-003); the plan lock is
also taken by `acceptPlan`, with no patient lock, so the order patient → plan cannot deadlock with it.

**R5 — Idempotency.** A repeated request finds `remaining = 0` and answers `409 plan.agreement_exceeded`; it never adds a second line.

**R6 — Cash only.** Decision: the draft is made with `file_type` cash snapshot (no insurer) whatever the patient's coverage: reuse
`snapshotOn(patient, …)` and override to cash for a fixed plan, as `bill_as = cash` does for visits (052). Insurance on fixed plans is a
later feature (#12).

**R7 — Defaults at acceptance.** Total defaults to the plan's `total_final`; by-phase amounts default in proportion to each live phase's final
prices, rounded to the currency's digits with the remainder on the last phase; the dialog shows a running sum and the server re-checks the sum.

**R8 — Who may choose.** Whoever may accept (Treatment Plans Write). No new permission pair.

**R9 — Per-session plans.** The agreement row version 1 stores the plan total as a reference; `pricing_mode = per_session` changes nothing
in billing, so SC-004 holds by construction (the per-session branch of `invoiceForPlan` and `encounterLines` is not edited).
