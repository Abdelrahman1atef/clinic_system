# Feature 061 — VAT is checked again when an invoice is issued

**Branch**: `061-vat-check-at-issue` · **Lane**: 3 (MVP §12 rules 15–17 and the billing edge cases — a money rule) — owner "go"
relayed by `clinic-system-64`; merge only on "merge". **MVP version**: v1.61.

## Owner decision (2026-10-31, verbatim, "VAT option b")

> «الضريبة تحسب وفق أهلية المريض والقواعد المعتمدة وقت إصدار الفاتورة»

As put to the owner: *at Issue, check VAT eligibility again for all invoices; if it changed since the draft, refuse to issue
with a clear message and a one-click Refresh, so amounts never change silently.*

## Today (v1.60)

A draft freezes its tax terms when it is made: `vat_rate`, `vat_exempt_reason` (`citizen` when the clinic exempts citizens and
the patient's nationality equals the branch country) and each line's `vat_exempt` (from its service). They are read again only
by **Refresh** — and only a visit's draft rebuilds its lines, so a manual, plan or check-in draft keeps stale line tax flags
after a refresh. *Issue* does not look at them, so a draft made before the patient's nationality was corrected, the clinic's VAT
rate changed or a service became exempt is issued at the old tax.

## User stories

- **US1 (P1) — Issue refuses a stale VAT.** Under the invoice lock, *Issue* recomputes the tax inputs a refresh would use — the
  clinic's `vat_rate`, `vat_exempt_citizens` with the patient's nationality and the branch country (→ `vat_exempt_reason`), and each
  service-linked line's `vat_exempt` — and compares them with the draft. If any differs: **409 `invoice.vat_changed`** with
  `details { before, after }`; nothing is issued, no number is taken. Unchanged → issued as before. Every draft kind goes through it
  (visit, manual, plan, check-in, and `plan_agreement` once 057 lands); so does *Issue and save payment* (it issues first).
- **US2 (P1) — Refresh re-reads the VAT on every draft kind.** *Refresh* re-snapshots `vat_rate`, `vat_exempt_reason` and every
  service-linked line's `vat_exempt` even where it does not rebuild the lines (a hand-added line without a service is untouched);
  the totals follow. After a refresh the issue succeeds with the new VAT.
- **US3 (P1) — One click on the invoice page.** On that 409 the invoice page (and the payment dialog's *Issue and save payment*)
  shows the message — *The tax terms changed since this draft was made (VAT 15 % → 0 %, citizen exemption). Refresh the draft to
  issue it with the current terms.* — and a *Refresh* button that refreshes and leaves the draft ready to issue again.

## Functional requirements

- **FR-001** The comparison covers: `vat_rate` (numeric), `vat_exempt_reason`, and for each line with a `service_id`, `vat_exempt`
  against the service's current value. `before` / `after` carry `{ vat_rate, vat_exempt_reason, lines: [{ id, vat_exempt }] }` for
  what differs only.
- **FR-002** Nothing changes silently: the check never edits the draft; only *Refresh* does.
- **FR-003** An invoice with a zero total is checked too (a zero total can hide an exemption that no longer holds).
- **FR-004** Audit: *Refresh* is already self-audited (header fields incl. `vat_rate`, `vat_exempt_reason`); the refusal writes none.
- **FR-005** Bilingual message `invoice.vat_changed` (en + ar) naming the change; `billing.no_nationality` warning is unchanged.

- **FR-006 — The issued invoice keeps the terms it was checked against.** At issue `vat_rate`, `vat_exempt_reason` and every line's
  `vat_exempt` are frozen. A later change to the patient's nationality, the clinic's rate or a service never changes an issued invoice,
  its totals or its PDF data. The issue audit entry carries the checked terms (`vat_rate`, `vat_exempt_reason`, the lines that are
  exempt). *Today* the issue is audited by the generic middleware, which records only the columns that changed (status, number, dates),
  so the terms are **not** in the entry — 061 adds them (a self-audited issue entry, plan step 5).
- **FR-007 — Credit notes and cancellation.** A credit note takes the original invoice's frozen VAT, never today's (the code already
  derives its tax from the invoice's and lines' stored tax — `invoice.credit.ts`), and the at-issue check does not run on credit notes.
  Cancelling a draft or an issued invoice is not affected.
- **FR-008 — 057 compatibility.** 057's agreed price and plan cap are before VAT (the cap counts the `total` of `plan_agreement`
  lines, tax kept apart in `patient_tax` / `insurer_tax`, minus the net of their credit notes), so a VAT change never moves the cap.
  `plan_agreement` lines have `service_id` null: the line check skips them and only the header terms apply. On such a draft *Refresh*
  changes the header VAT only and never reprices the agreement line (locked by 057 D1). 057 keeps a `vat_snapshot` on the agreement and
  shows *VAT for this patient now* on the plan card — the same at-issue rule; there is no second VAT logic.

## Open owner question (pending)

A tax flag set by hand on a **service-linked** line: with 061 the issue check would always refuse such a line (it differs from its
service) and *Refresh* would overwrite it. Recommendation put to the owner: **a service line's tax follows its service**, the
toggle is hidden on service-linked lines, and a line **without** a service keeps its own flag. Until the owner answers, the spec
assumes this; nothing is built before the owner has seen the cross-check against 057.

## Out of scope

Issued invoices never change (credit note rule 20); the hand-set tax flag question above; changing how a visit's lines are priced.
