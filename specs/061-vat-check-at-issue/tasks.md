# Tasks — 061 VAT checked at issue

- [ ] T001 Server tests first (nationality / clinic VAT rate / service `vat_exempt` changed between draft and issue → 409 `invoice.vat_changed`; refresh then issue → new VAT; unchanged → issues; manual, plan and check-in drafts) — seen red.
- [ ] T001b Tests: after issue change nationality, rate and a service → invoice, totals and PDF data unchanged; the issue audit entry carries the checked terms; issue at 15 %, make the patient exempt, credit part → note tax is 15 % of the credited net; cancel unaffected.
- [ ] T001c *Conditional*: `plan_agreement` draft (057) — fixed plan, patient becomes exempt between phase invoices → 409 `invoice.vat_changed` → Refresh → issued at 0 %, the plan's remaining net unchanged, a credit note frees only the net. If 057 is on master when 061 merges, 061 adds it; otherwise 98 adds it in 057.
- [ ] T002 `issueInvoice` check + `vatTermsOf` / `vatDiff`; locale `invoice.vat_changed` (en + ar).
- [ ] T003 `refreshInvoice` re-snapshots line `vat_exempt` on every draft kind (a `plan_agreement` line is skipped; its header only); self-audited issue with `vat_terms`.
- [ ] T003b Per the owner's answer: hide the tax toggle on service-linked lines (client) — blocked on the open question.
- [ ] T004 Client tests first (409 shows the message and Refresh; Refresh then Issue) — seen red.
- [ ] T005 Client: Invoice page + PaymentDialog handling, locales en + ar.
- [ ] T006 MVP v1.61, phases, README, status report.
- [ ] T007 Gate (invoice server files + architecture + rbac, client shards, build:check), push, report to clinic-system-64, wait for "merge".
