# Implementation Plan: Clinic e-invoicing (ZATCA Phase 1 + Phase 2)

**Branch**: `063-clinic-einvoicing` | **Date**: 2026-11-03 | **Spec**: [spec.md](spec.md) | **MVP version**: v1.63 | **Lane**: 3 (money) — this plan goes to the planner before `/speckit-implement`.

**Input**: Feature specification from `/specs/063-clinic-einvoicing/spec.md` (Clarifications of 2026-11-03: Q2 never report pre-onboarding invoices, Q3 block other exempt lines, Q5 one unit per clinic; Q1 insurer share and Q4 certificate problems await the owner and are planned behind one seam each).

## Summary

Add ZATCA Phase 2 e-invoicing to the clinic's own invoices and credit notes, per clinic, off until onboarded. A new server module `clinic-einvoice` owns onboarding (CSR → compliance CSID → compliance checks → production CSID), the clinic's sealed signing identity (one *solution unit* per clinic and environment, with the ICV/PIH chain on its own row), the e-invoice *documents* (UBL 2.1 XML, XAdES-BES signature, Phase 2 QR), and the reporting worker (24-hour clock, retries, notices). The invoice module is not edited beyond two small seams: a **before-issue gate** (certificate gate, FR-029 line check, buyer-ID check) and an **on-issued hook** that creates the documents *in the same transaction* as the issue (FR-011), following the existing `shared/*-hooks` pattern so billing never imports the new module. The platform's own `shared/einvoicing` (tlv, chain constants, provider port, sandbox) is **extended, not forked** (FR-027): the port gains a `ZatcaGateway` with onboarding calls, the sandbox implements it, and a real HTTP gateway is added beside it. The two undecided rules sit behind `InsurerShareStrategy` (Open decision A) and `CertificateGate` (Q4). The client gets an Owner-only onboarding/status page, an e-invoice chip and QR on invoice and credit-note prints, and an invoice-list filter. No clinic that leaves the switch off sees any change (SC-006).

## Technical Context

**Language/Version**: TypeScript 5 on Node 20 (server: Express 5, Prisma 5 + PostgreSQL 15 with forced row-level security, BullMQ on Redis 7); client: React 19 + Vite, `@react-pdf` reports on `packages/ui`.

**Primary Dependencies**: existing — `shared/einvoicing` (tlv, chain constants `INITIAL_PIH`, `typeFor`), `shared/secret-box` (AES-256-GCM envelope, AAD-bound), `shared/sequence`, BullMQ queue helpers (`shared/queue`, `shared/log/jobs`), notification + mailer, `reports/qr.ts` (vector QR). **New (justified in Complexity Tracking)**: `jsrsasign` (X.509 CSR with ECDSA secp256k1), `xml-crypto` + `@xmldom/xmldom` (XML DOM and canonicalisation for the document hash and the XAdES digests).

**Storage**: PostgreSQL — four new tenant tables with forced RLS and `rls_bypass` policies (`einvoice_settings`, `einvoice_units`, `einvoice_documents`, `einvoice_attempts`) and a small additive column set on `invoices` / `credit_notes`; the signed XML in a text column of `einvoice_documents`; private keys and secrets only as `SecretBox` JSON.

**Testing**: Jest + Supertest against the disposable test database (one file per process), Vitest + RTL on the client; the sandbox gateway with failure modes for reporting tests; ZATCA's published sample invoices (SDK) as hash/QR test vectors where the licence allows, otherwise vectors built from the standard's worked examples; one real simulation walk by the planner/owner (not automated).

**Target Platform**: the existing server image and web client; no new service. Outbound HTTPS to ZATCA through `timedCall('zatca', …)`.

**Project Type**: web application (server + client; admin console unchanged).

**Performance Goals**: issue-and-print time within 10 % of today (SC-005) — building a document is pure CPU (XML plus one ECDSA signature, milliseconds); no network call inside the issue transaction; the optional standard-invoice clearance runs after commit with a 5-second budget.

**Constraints**: one chain per unit with no gap or fork under concurrency (SC-003) → row lock on the unit; server clock only (FR-025); keys never leave the process unsealed and never reach any response, log, audit entry, export or backup readable by staff (SC-007); SAR two decimals only; Arabic + English everywhere; module gated like billing (`core.billing`).

**Scale/Scope**: a clinic issues tens to a few hundred invoices a day; a 24-hour reporting backlog is small; one worker tick per 5 minutes is ample.

## Constitution Check

*GATE: passes before Phase 0 and again after Phase 1 design.*

- [x] Spec §§ cited; entities/endpoints/transitions match the MVP spec (I) — §12 Billing, §25 part 3; the MVP spec is amended to **v1.63** first (task T001) with the §12 rules, the permission pair `einvoicing:read|manage`, the data model and the new states, **before** any code.
- [x] `phases.md` items identified (II) — a new e-invoicing block added with the feature; ticked honestly (⚠ for anything waiting on the owner: Open decision A, Q4, the real simulation walk).
- [x] All new strings keyed in `en` **and** `ar`; API messages via `req.t()` (III) — an `einvoicing.*` namespace on both sides, covered by the existing locale parity tests.
- [x] No raw form/button tags; new primitives added to `components/ui/` (IV) — the page uses kit components only; the chip reuses `Badge`.
- [x] All responses through `utils/response.ts` (V) — the XML download uses `fileResponse`.
- [x] Routes → controller → service → repository; validator on every write; Prisma migration committed; enums typed (VI) — Prisma only in `clinic-einvoice.repository.ts`; enums `EInvoiceEnvironment`, `EInvoiceUnitStatus`, `EInvoiceDocStatus`, `EInvoiceDocKind`, `EInvoiceBuyerKind`, `InsurerShareMode`, `InvoiceEInvoiceMode`.
- [x] JWT + RBAC per §20 on every new route; audit entries for writes (VII) — `einvoicing:read` (Owner, Admin, Accountant) and `einvoicing:manage` (Owner only); the audit registry covers every write and the XML download; no secret in any entry.
- [x] UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes (VIII) — documents are never deleted (tax records), units are revoked not deleted; indexes on (organization_id, status, first_pending_at) for the worker and (unit_id, icv) unique.
- [x] Tests for acceptance criteria, state transitions and §21 edge cases (IX) — see Testing; red-first on the money rules.
- [x] New runtime dependencies justified in Complexity Tracking.
- [x] *1.2.0*: migrations additive and compatible with the previous release (new tables, nullable/defaulted columns), rollback file provided; no new public route; nothing sensitive logged (extend `shared/redact` keys: `private_key`, `csid`, `secret`, `otp`, `csr`).
- [x] *1.3.0*: organisation required in every repository function; two-organisation isolation tests; organisation status respected (the worker skips non-active organisations like the other jobs); secrets envelope-encrypted via `secret-box` and never returned; no platform route touches clinic keys.
- [x] *1.4.0*: all four tables carry `organization_id` with forced RLS and an `rls_bypass` policy in the migration (`tests/architecture/rls-bypass-migrations.test.ts`); queries run in the transaction-local organisation; the worker runs each unit of work as its organisation; the new resource is mapped to module `core.billing` and narrowed by entitlements; tenant-tables classification added (documents KEEP-as-tax-records per the lifecycle rule, key and secret columns `NOT_EXPORTED`).

*Post-design re-check*: no gate changed; the one design point that needed care — the chain lock against the existing invoice and patient-billing locks — is resolved by a fixed lock order recorded in `data-model.md`.

## Project Structure

### Documentation (this feature)

```text
specs/063-clinic-einvoicing/
├── plan.md              # This file
├── research.md          # Phase 0: decisions, ZATCA facts verified, what remains to verify
├── data-model.md        # Phase 1: tables, enums, state machines, locking order
├── quickstart.md        # Phase 1: how to run and validate end to end
├── contracts/
│   ├── api.md           # clinic routes, permissions, shapes
│   └── gateway.md       # the ZatcaGateway port and the sandbox behaviour
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── prisma/
│   ├── schema.prisma                      # + enums, 4 models, columns on invoices / credit_notes
│   ├── migrations/2026110x…_clinic_einvoicing/   # tables, RLS + rls_bypass policies, grants data step, indexes
│   └── rollback/…_clinic_einvoicing.sql   # only before the first document exists
├── src/
│   ├── shared/einvoicing/                 # EXTENDED, not forked
│   │   ├── provider.ts                    # + ZatcaGateway port (onboarding, report, clear); the platform's EInvoicingProvider unchanged
│   │   ├── sandbox.ts                     # + sandbox ZatcaGateway with failure modes (existing ones kept)
│   │   ├── ubl.ts                         # NEW: UBL 2.1 builder (invoice 388, credit note 381; subtype 01 / 02)
│   │   ├── xades.ts                       # NEW: hash transform, XAdES-BES signing, certificate chain in the signature
│   │   ├── csr.ts                         # NEW: ECDSA secp256k1 key + CSR with ZATCA's subject fields (jsrsasign)
│   │   ├── zatca-gateway.ts               # NEW: HTTP gateway (simulation / core) behind the port, timedCall'ed
│   │   └── index.ts                       # re-exports
│   ├── shared/einvoice-hooks.ts           # NEW seam: beforeIssue / onIssued / onCreditIssued (billing calls, clinic-einvoice registers)
│   ├── modules/clinic-einvoice/
│   │   ├── clinic-einvoice.{routes,controller,service,repository,validator,constants}.ts
│   │   ├── clinic-einvoice.onboarding.ts  # step machine; talks to the gateway; seals keys
│   │   ├── clinic-einvoice.documents.ts   # builds documents in the issue transaction; chain place under the unit lock
│   │   ├── clinic-einvoice.gate.ts        # CertificateGate (seam for Q4)
│   │   ├── clinic-einvoice.strategy.ts    # InsurerShareStrategy: patient_only | split (seam for Open decision A)
│   │   ├── clinic-einvoice.report.ts      # runReportTick: pending → reported / rejected, retries, 24 h notices
│   │   └── clinic-einvoice.queue.ts       # scheduler `einvoice:tick` + worker registration (server.ts), one unit of work per organisation
│   ├── modules/invoice/                   # touched minimally: call the seam in issueInvoice / createCreditNote; cancel stays drafts-only; credit-and-reissue route
│   ├── config/{permissions,modules}.ts    # + einvoicing:read | manage, resource → core.billing
│   ├── shared/{tenant-tables,redact}.ts   # + the four tables; + secret key names
│   └── config/locales/{en,ar}/translation.json
├── tests/
│   ├── einvoicing/                        # ubl, xades, csr, chain-concurrency, documents, issue-flow, report-worker, onboarding, permissions, isolation, no-secret-leak
│   ├── migrations/clinic-einvoicing.test.ts
│   └── architecture/clinic-einvoice.test.ts   # billing never imports the module; Prisma only in the repository; no secret column in any DTO; shared/einvoicing not duplicated
client/
├── src/
│   ├── api/einvoicing.ts
│   ├── pages/AdminEInvoicing.tsx          # Owner onboarding + status (Accountant read); lazy route /admin/einvoicing
│   ├── components/einvoicing/             # OnboardingSteps, TaxDetailsForm, StatusPanel, DocumentsTable, EInvoiceChip, CertificateNotice
│   ├── reports/{InvoiceReport,CreditNoteReport}.tsx   # + Phase 1 / Phase 2 QR (vector), "test document" mark in Sandbox
│   ├── pages/{Invoices,Invoice}.tsx       # + status filter; chip; Credit-and-reissue
│   └── layout/navigation.ts, public/locales/{en,ar}
docs/mvp-specification-v1.md               # amended to v1.63 first
```

**Structure Decision**: the existing web-application layout; one new server module plus an extension of `shared/einvoicing`, one new client page. No new service, container or worker process — the reporting tick joins the existing BullMQ workers (the `queue-registry` architecture test lists it).

## Phasing (maps to the spec's stories; each increment is releasable behind the off-by-default switch)

1. **Foundations**: spec v1.63 amendment; enums, tables, migration, RLS, permissions, module mapping, redaction keys, tenant-tables; the extended port and sandbox gateway; tax-details settings (part of US1).
2. **Onboarding (US1)**: CSR, compliance CSID, compliance checks (test documents never saved), production CSID, renew, revoke; the Owner page.
3. **Documents, chain, print (US2, US6)**: UBL, hash, XAdES, QR; chain under the unit lock; the issue and credit seams; the `einvoice_mode` stamp (none / phase1 / phase2); cancel stays drafts-only; Phase 1 and Phase 2 QR on prints.
4. **Reporting (US3)**: tick, retries, 24-hour notices, rejection handling, *Credit and reissue*.
5. **Visibility (US4)**: status panel, document list, XML download, invoice-list filter, certificate-expiry notice.
6. **Insurer share (US5)**: `InsurerShareStrategy` — `patient_only` first (one simplified document), then `split` with clearance and the print block (FR-021); the summary-invoice step stays a documented follow-up (Open decision A, option 4).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New dependency `jsrsasign` (MIT, ~0.9 MB) | ZATCA requires a PKCS#10 CSR on **secp256k1** with specific subject and extension fields; Node's `crypto` can make the key and sign, but cannot build or sign a CSR | Hand-rolling ASN.1 for a CSR is error-prone security code; `@peculiar/x509` and `pkijs` go through WebCrypto, which does not offer secp256k1 |
| New dependencies `xml-crypto` + `@xmldom/xmldom` (MIT) — pinned to the latest releases (`jsrsasign` ≥ 11.1.x, `xml-crypto` 6.x, `@xmldom/xmldom` latest at implementation time). **Safe-use rule (planner review 2026-11-03):** we only canonicalise and sign **our own** documents; `xml-crypto` is never used to *verify* a signature from outside, and no untrusted XML is ever parsed — ZATCA's answers are JSON; all three libraries have had CVEs | The document hash and the XAdES digests are computed over a **canonicalised** XML tree after three elements are removed by XPath; wrong canonical form makes ZATCA reject every document | "Canonical by construction" strings avoid the libraries but tie correctness to our formatter alone; the libraries are an independent, widely used canonicaliser, used behind `xades.ts` so they can be swapped. `xml-crypto` has no C14N 1.1 module (checked in its package); for documents without `xml:id` / `xml:base` inclusive C14N 1.0 gives the same bytes — to be proven against ZATCA's sample vectors first (research R4) |
| A per-clinic chain record (`einvoice_units`) beside the platform's global chain row | The platform keeps one global chain (`einvoice_chains`, id 1); a clinic needs its own chain per clinic and environment, org-scoped and RLS-protected | Reusing the global row would put clinics into the platform's chain (illegal: one sequence per unit) and break tenant isolation |
