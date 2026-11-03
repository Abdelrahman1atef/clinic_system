# Data model: Clinic e-invoicing (063)

All four tables are tenant tables: `organization_id uuid` (default from the transaction-local setting, like every clinic table), forced RLS with `tenant_isolation` and `rls_bypass` policies in the migration, UUID keys, `created_at` / `updated_at`. Snake_case plural names; enums UPPER_SNAKE in the spec, lower_snake values in the database like the rest of the schema.

## Enums

| Enum | Values |
|---|---|
| `EInvoiceEnvironment` | `sandbox`, `simulation`, `production` |
| `EInvoiceUnitStatus` | `registered` (CSR made, no CSID yet), `compliance` (compliance CSID held, checks running), `onboarded` (production CSID held), `expired`, `revoked` |
| `EInvoiceDocKind` | `invoice`, `credit_note` |
| `EInvoiceBuyerKind` | `patient`, `insurer` |
| `EInvoiceDocType` | `simplified`, `standard` |
| `EInvoiceDocStatus` | `pending` (not accepted yet), `reported` (simplified accepted), `cleared` (standard accepted), `rejected` (refused by ZATCA, reason kept) |
| `InsurerShareMode` | `patient_only`, `split` — Open decision A seam |
| `InvoiceEInvoiceMode` | `none` (before onboarding / switch off, no document), `phase1` (issued without a signed document: pre-onboarding or emergency), `phase2` (has a document) |

## `einvoice_settings` — one row per clinic

| Column | Type | Notes |
|---|---|---|
| `organization_id` | uuid, **unique** | the clinic |
| `enabled` | boolean, default false | the switch (FR-007); can turn on only with an onboarded unit |
| `environment` | `EInvoiceEnvironment`, default `sandbox` | the environment the switch and the issue seam use |
| `vat_number` | varchar(15) null | 15 digits (FR-002), validated; null until entered |
| `legal_name` / `legal_name_en` | varchar(200) null | Arabic required before onboarding |
| `address_building`, `address_street`, `address_district`, `address_city`, `address_postal` | varchar null | national address; exact format per research R10 item 1 |
| `cr_number` | varchar(20) null | optional |
| `insurer_share_mode` | `InsurerShareMode`, default `patient_only` | **seam A**; default becomes `split` when the owner decides |
| `emergency_phase1` | boolean, default false | **seam Q4**: audited Owner-only switch; invoices go out Phase 1 with a warning while on |
| `emergency_phase1_since` / `_by` | timestamptz / uuid null | audit of the switch |
| `updated_at`, `updated_by` | | |

No secret is stored here.

## `einvoice_units` — the solution unit (one per clinic and environment; branch left empty in the first release)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `organization_id` | uuid | |
| `branch_id` | uuid null | reserved (Q5): null = the whole clinic. Unique index on `(organization_id, environment, coalesce(branch_id, zero-uuid))` |
| `environment` | `EInvoiceEnvironment` | |
| `status` | `EInvoiceUnitStatus` | |
| `common_name` / `serial` | varchar | the CSR's identity fields (`1-<solution>|2-<model>|3-<uuid>` per ZATCA's CSR convention — research R10 item 1) |
| `private_key_box` | jsonb (`SecretBox`) | sealed, AAD `einvoice:<org>:<unit>:key`; never selected into any DTO |
| `csr_pem` | text | public request |
| `compliance_certificate`, `production_certificate` | text null | PEM (public) |
| `compliance_secret_box`, `production_secret_box` | jsonb null | sealed API secrets |
| `compliance_request_id`, `production_request_id` | varchar null | ZATCA ids |
| `compliance_checks` | jsonb | which test documents passed (names only) |
| `certificate_expires_at` | timestamptz null | read from the certificate |
| `last_icv` | bigint, default 0 | the chain counter |
| `last_hash` | text, default `INITIAL_PIH` | the chain's last hash |
| `onboarded_at`, `revoked_at` | timestamptz null | |

**The chain lives on this row.** Taking a place = `SELECT … FROM einvoice_units WHERE id = $1 FOR UPDATE`, then `UPDATE … SET last_icv = $icv, last_hash = $hash` in the same transaction as the document insert and the invoice issue.

## `einvoice_documents`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `organization_id`, `unit_id` | uuid | |
| `invoice_id` / `credit_note_id` | uuid null (exactly one set; CHECK) | the clinic record |
| `kind` | `EInvoiceDocKind` | |
| `buyer_kind` | `EInvoiceBuyerKind` | |
| `doc_type` | `EInvoiceDocType` | simplified / standard |
| `uuid` | uuid | in the XML (KSA-1) |
| `icv` | bigint | KSA-16; **unique `(unit_id, icv)`** |
| `pih` | text | KSA-13 |
| `hash` | text | invoice hash, base64 |
| `xml` | text | the signed UBL XML (the cleared XML for a standard document once ZATCA stamped it) |
| `qr` | text | Base64 TLV |
| `total`, `vat_total` | numeric(13,2) | equal to the clinic record (FR-015) |
| `issued_at` | timestamptz | server clock |
| `status` | `EInvoiceDocStatus` | |
| `first_pending_at` | timestamptz | start of the 24-hour clock = `issued_at` |
| `next_attempt_at` | timestamptz null | the worker's due time |
| `attempts` | int, default 0 | |
| `reported_at` | timestamptz null | |
| `zatca_message` | text null | ZATCA's last answer (reason on rejection); no secret |
| `warned_20h_at`, `warned_24h_at` | timestamptz null | once-per-episode notice marks |
| `environment` | `EInvoiceEnvironment` | copied; sandbox documents are test documents |

Constraints: one live document per `(invoice_id, buyer_kind)` and per `(credit_note_id, buyer_kind)`; a document is never updated except status / attempts / answers / next time (no column of the signed content changes after insert — enforced by a trigger as the immutability guard the audit log already uses). Indexes: `(organization_id, status, first_pending_at)`, `(organization_id, invoice_id)`, `(unit_id, icv)` unique, `(status, next_attempt_at)` for the worker.

## `einvoice_attempts` — audit of each try

`id`, `organization_id`, `document_id`, `at`, `action` (`report` / `clear` / `compliance`), `outcome` (`accepted` / `rejected` / `unavailable` / `duplicate`), `http_status` int null, `message` text null (ZATCA's text, scrubbed). Retained 13 months by the existing cleanup job pattern.

## Additions to existing tables (additive, nullable or defaulted)

- `invoices.einvoice_mode InvoiceEInvoiceMode` default `none`; `credit_notes.einvoice_mode` likewise — stamped at issue (`none` before the feature, `phase1` for a pre-onboarding / emergency issue, `phase2` when a document was made). This is what shows *Issued before e-invoicing* and picks the QR on prints.
- Nothing else changes on invoices, payments, or credit notes; their totals remain the source of truth.

## State machines

**Unit**: `registered → compliance → onboarded`; `onboarded → expired` (by date) ; `onboarded|expired → revoked`; a revoked or expired unit can be replaced by a new onboarding of the same environment (the chain stays on the unit that issued it; the new unit starts a new chain — ZATCA gives a new unit its own sequence). **Renewal** keeps the unit and the chain (new certificate, same sequence).

**Document**: `pending → reported | cleared | rejected`; `pending → pending` (retry); `rejected` is terminal (correction = credit note, then a new document). Never deleted.

## Locking order (resolves the chain-lock design point)

`invoice row` (existing) → `patient billing lock` (existing, when taken) → **`einvoice_units` row** (new, last). The unit lock is taken last and held only for the few statements that take the place and insert the document, so it cannot invert an existing order and its contention window is milliseconds. Credit notes: `invoice row` → `einvoice_units row`.

## Seams (the two undecided rules)

- **`InsurerShareStrategy`** (`clinic-einvoice.strategy.ts`): `plan(invoice, settings) → DocumentPlan[]` where a plan is `{ buyer_kind, doc_type, lines, totals }`. `patient_only` returns one simplified document for the whole amount; `split` returns one standard document (insurer share, needs the insurer's VAT number on the insurance company record) plus one simplified document (patient share). Changing the owner's answer changes this file and the default in settings, nothing else.
- **`CertificateGate`** (`clinic-einvoice.gate.ts`): `decide(settings, unit, now) → 'allow' | 'block' | 'allow_phase1'`. Recommended behaviour: `block` when no valid certificate, `allow_phase1` while `emergency_phase1` is on. Changing the owner's answer changes this file only.
