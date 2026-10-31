# Tasks — 061 VAT checked at issue

- [ ] T001 Server tests first (nationality / clinic VAT rate / service `vat_exempt` changed between draft and issue → 409 `invoice.vat_changed`; refresh then issue → new VAT; unchanged → issues; manual, plan and check-in drafts) — seen red.
- [ ] T002 `issueInvoice` check + `vatTermsOf` / `vatDiff`; locale `invoice.vat_changed` (en + ar).
- [ ] T003 `refreshInvoice` re-snapshots line `vat_exempt` on every draft kind.
- [ ] T004 Client tests first (409 shows the message and Refresh; Refresh then Issue) — seen red.
- [ ] T005 Client: Invoice page + PaymentDialog handling, locales en + ar.
- [ ] T006 MVP v1.61, phases, README, status report.
- [ ] T007 Gate (invoice server files + architecture + rbac, client shards, build:check), push, report to clinic-system-64, wait for "merge".
