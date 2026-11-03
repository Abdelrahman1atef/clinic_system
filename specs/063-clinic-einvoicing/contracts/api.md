# Contract: clinic e-invoicing API (063)

Base `/api/v1/einvoicing`. All routes: `authenticate`, tenant-status chain, module `core.billing`; responses in the standard envelope; messages by `req.t()`. Permissions are the new §20 pair **`einvoicing:read`** (Owner, Admin, Accountant — scope all) and **`einvoicing:manage`** (Owner only). Support sessions: read-only, never manage. Nothing here ever returns a private key, a secret, an OTP or a CSR private part.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/status` | read | settings (without secrets), unit state per environment, certificate expiry + days left, counts by status, oldest pending age, last chain number, onboarding step list with each step's state |
| PUT | `/settings` | manage | tax details (`vat_number`, `legal_name`, `legal_name_en`, address, `cr_number`), `insurer_share_mode`, `environment` (only while no onboarded unit of that environment) — 422 with field errors |
| POST | `/onboarding/start` | manage | creates the unit for the chosen environment: generates the key (sealed) and the CSR; answers the unit state |
| POST | `/onboarding/compliance-csid` | manage | body `{ otp }`; exchanges CSR + OTP for the compliance CSID; step → `compliance` |
| POST | `/onboarding/compliance-checks` | manage | runs the test documents ZATCA requires; answers each check's result; test documents are never stored as invoices |
| POST | `/onboarding/production-csid` | manage | requests the production CSID; step → `onboarded` |
| POST | `/certificate/renew` | manage | body `{ otp }`; renews the production certificate on the same unit and chain |
| POST | `/certificate/revoke` | manage | body `{ confirm: true, reason }`; revokes; audited |
| PUT | `/switch` | manage | body `{ enabled }`; `enabled: true` needs an onboarded, unexpired unit (409 `einvoicing.not_onboarded`); audited |
| PUT | `/emergency` | manage | body `{ on, reason }` — the certificate seam's emergency switch (Q4 recommended behaviour); audited, shows a warning banner |
| GET | `/documents` | read | filters `status`, `kind`, `from`, `to`, `invoice_id`; paging; no XML in the list |
| GET | `/documents/:id` | read | one document with status, attempts, ZATCA's last message, `invoice_id` / `credit_note_id`; no XML |
| GET | `/documents/:id/xml` | read (Owner, Accountant) | the signed XML as a file (`fileResponse`); audited as an export |
| POST | `/documents/:id/retry` | manage | forces a retry of a pending document now (no effect on rejected) |

Also (invoice module): `POST /api/v1/invoices/:id/credit-and-reissue` (Invoices Update + Invoices Create) — creates the full credit note and a new draft with the same lines for a rejected or wrong document; and `GET /api/v1/invoices` gains `einvoice_status` (`none|pending|reported|cleared|rejected`); the invoice detail gains `einvoice: { mode, documents: [{ id, credit_note_id, kind, buyer_kind, doc_type, status, qr, test, zatca_message, issued_at, seller }] }` — `seller` is the document's own snapshot (`name`, `name_en`, `vat_number`, `cr_number`, `address` parts, `timezone`), never the live settings.

## Errors (translation keys)

`einvoicing.not_onboarded`, `einvoicing.tax_details_incomplete` (details: list of fields), `einvoicing.otp_invalid`, `einvoicing.compliance_step_failed` (details: ZATCA's reason), `einvoicing.certificate_not_valid` (issue blocked — the certificate gate), `einvoicing.exempt_line_unsupported` (details: services; FR-029), `einvoicing.buyer_id_missing` (patient national ID), `einvoicing.amount_mismatch` (FR-015), `einvoicing.invoice_not_cancellable` (reuses `invoice.issued_not_cancellable`), `einvoicing.unit_exists`.

## Issue-flow behaviour (no new route)

`POST /invoices/:id/issue` and the credit-note create call the seam: **before** (gate, line check, buyer-ID check, totals check) and **after** (documents) inside their transaction. A clinic with the switch off or no unit takes none of this and behaves exactly as today (SC-006). The invoice answer is unchanged except for the `einvoice` block.

## Audit

Registry entries (self-audited, no secret in `changes`): `einvoice.settings`, `einvoice.onboarding.*`, `einvoice.certificate.renew|revoke`, `einvoice.switch`, `einvoice.emergency`, `einvoice.document.xml_download`; document status changes by the worker are recorded as system events (`einvoice.document.reported|rejected|cleared`) with ids and counts only.
