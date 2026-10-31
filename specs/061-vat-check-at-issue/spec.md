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

## Out of scope

Issued invoices never change (credit note rule 20). A line's tax flag set by hand on a service-linked line is replaced by the
service's value on refresh (a line's tax status follows its service) — to be confirmed with the owner.
