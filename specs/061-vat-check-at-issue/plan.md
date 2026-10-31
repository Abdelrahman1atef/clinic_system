# Plan — 061 VAT checked at issue

Server, `modules/invoice`:
1. `invoice.service.ts`: `vatTermsOf(snapshot, items, services)` pure helper → `{ vat_rate, vat_exempt_reason, lines }`; `vatDiff(draft, current)`.
2. `issueInvoice`: inside the existing transaction after the lock and the existing refusals, read the patient, the settings (already
   read), the branch country (`snapshotOn`), the items and their services (`repo.findServices` + `repo.findItems`) and throw
   `AppError(409, 'invoice.vat_changed', { before, after })` when the diff is non-empty. Same code path serves every draft kind.
3. `refreshInvoice`: after `snapshotColumns`, for every draft kind (not only `enc`), set each service-linked item's `vat_exempt`
   from its service (`repo.updateItem`); `onDraft` reprices. Visit drafts keep rebuilding their own lines first.
4. Audit: `issue` becomes self-audited (`selfAudited: ['refresh', 'issue']`, like the refresh): the entry records status, number and
   `vat_terms { vat_rate, vat_exempt_reason, exempt_lines }`; credit notes and cancel are untouched (FR-006, FR-007). Listing `issue` in `selfAudited` stops the generic middleware from writing its own entry, so the issue is recorded once.
Locales (server en + ar): `invoice.vat_changed`. No migration, no new permission, no endpoint.

Draft kinds: `plan_agreement` (057) — lines have no service, so only the header is compared and refreshed; Refresh never reprices
the agreement line (FR-008). The client detects the refusal by `details.code === 'vat_changed'` (like `setup_required`).

Client: `pages/Invoice.tsx` (and `PaymentDialog` *Issue and save payment*) — on `ApiError` code `invoice.vat_changed` show the message in an
Alert with a *Refresh* button (`invoicesApi.refresh` then reload); locale keys `invoice.vat_changed_refresh` en + ar; help topic note.

Docs: MVP v1.61 header, §12 rules 15–17 notes, §21 Billing edge case, `phases.md`, `specs/README.md`, status report.
Constitution check: no new table; message keys en + ar; tokens only; layering unchanged (Prisma in the repository); audit unchanged.

Hand-set tax flag (pending the owner): service-linked line = service's flag, toggle hidden; a line without a service keeps its own.
No code is written until the owner has answered the cross-check.
