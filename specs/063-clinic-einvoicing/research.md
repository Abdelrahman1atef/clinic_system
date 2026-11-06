# Research: Clinic e-invoicing (063)

Sources are ZATCA's own documents read on 2026-11-03 (text copies in the session scratchpad): **DG** = Detailed Guidelines v2 (May 2023); **XML** = Electronic Invoice XML Implementation Standard v1.2 (2023-05-19); **SEC** = Security Features Implementation Standards v1.2 (2023-05-19); **SG** = Simplified Guide (2022). Secondary = vendor / community.

## Decisions

### R1 — Document types
- **Decision**: clinic invoice → simplified tax invoice (`388`, subtype `02`, transaction code `0200000`); clinic credit note → simplified credit note (`381`, `02`, with the reason in KSA-10 and a reference to the original invoice's number); standard (`01`) only for the insurer's share if Open decision A's split is on; no debit notes offered.
- **Why**: XML §11.2.1 table (388 / 381 / 383, subtypes 01 / 02); BR-KSA-17 (credit / debit notes must carry the reason, KSA-10); DG §4.3 (credit notes must reference the original and follow its type; DG FAQ: a credit note without a reference "would be violating Article 54").
- **Rejected**: one standard invoice for everything (would force clearance at the desk for every patient — DG §4.1.2).

### R2 — Tax categories on lines
- **Decision**: taxable line → category `S` at the clinic's VAT rate; line of a Saudi citizen under the clinic's citizen exemption → category `Z` with exemption reason code `VATEX-SA-HEA` ("Private healthcare to citizen"), buyer name (BR-KSA-25) and buyer **national ID** with scheme NAT (BR-KSA-49) mandatory; any other exempt line → the invoice is **not** issued as an e-invoice (Q3, FR-029).
- **Why (primary)**: XML §11.2.4 code list lists `VATEX-SA-HEA` under zero-rated; BR-KSA-49 and BR-KSA-25 quoted in the spec; BR-KSA-24 (category `O` needs a reason). DG FAQ: an invoice made only of "Not subject to VAT" supplies needs no e-invoice but the counter and hash chain must show no gaps (matters if a clinic ever issues such invoices — they are not in scope).
- **Now primary**: Detailed Guidelines §2.3 footnote 1 says private healthcare to Saudi citizens is treated as zero-rated and "the Kingdom bears the VAT", and Annex 2 requires the buyer name and national ID on those invoices. **Still not stated by ZATCA text**: the exact Royal Order mechanism and anything about an insurer's share — ZATCA's healthcare guide was not reachable (R10, item 3).

### R3 — Chain, counter, UUID
- **Decision**: one `einvoice_units` row per (clinic, environment); `last_icv` and `last_hash` live on it; every document takes `icv = last_icv + 1` and `pih = last_hash` under `SELECT … FOR UPDATE` on that row, inside the issue transaction. First document uses ZATCA's initial PIH, which equals the platform's existing `INITIAL_PIH` constant.
- **Why**: XML BR-KSA-26/-61/-33: PIH must exist and be a base64 SHA-256; the first invoice's PIH is "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==" (base64 of the SHA-256 hex of "0"); DG: the counter must be "tamper-resistant … cannot be reset"; DG §5: no second sequence per unit.
- **Reuse**: `INITIAL_PIH` from `shared/einvoicing/chain.ts`. The platform's `issueInChain` is *pattern* only (counter → chain row `FOR UPDATE`); it is keyed to the global row so the clinic code has its own repository function.

### R4 — Hash, canonicalisation, signature
- **Decision**: hash = SHA-256 of the canonical XML after removing `ext:UBLExtensions`, `cac:AdditionalDocumentReference[cbc:ID='QR']` and `cac:Signature` (XML BR-KSA-26 steps 1–6, SEC §2.3.3); signature = ECDSA over the hash (SEC: SHA-256, ECDSA; `secp256k1` per ZATCA's tooling — **verify**), carried as XAdES-BES in `ext:UBLExtensions` with the full certificate chain; QR tags 1–9 via the existing `encodeTlv`.
- **Canonicalisation**: ZATCA names C14N 1.1. `xml-crypto` ships inclusive and exclusive C14N 1.0 only (no `xml-c14n11` anywhere in its 6.4.0 package — checked). For documents with no `xml:id` and no `xml:base` the 1.0 and 1.1 outputs are identical, and our builder emits neither. **Proof required**: the first task is a vector test — canonicalise and hash ZATCA's SDK sample invoices and compare with the published hashes; if any differ, write a 40-line C14N 1.1 pass for our fixed document shape inside `xades.ts`.
- **Key curve**: SEC's text we extracted says "ECDSA"; community SDKs and the compliance API use secp256k1 and the platform's existing sandbox already uses secp256k1 (`chain.ts`). Confirm against the SDK's `CSR` command output during the simulation walk.

### R5 — QR
- **Decision**: Phase 2 QR = existing `encodeTlv([seller, vat, time, total, vat_total, hash, signature, public_key, stamp])`, with tag 9 = the certificate's own signature (the ECDSA signature of the cryptographic stamp issued by ZATCA's technical CA, taken from the X.509 certificate) for simplified documents; Phase 1 QR = tags 1–5 only. Timestamp = the XML's IssueDate and IssueTime in Saudi local time, `YYYY-MM-DDTHH:mm:ss` with no suffix (R11 - this replaces the first draft's UTC with `Z`). Length ≤ 700 Base64 characters (SEC §4.1) — checked by a test.
- **Why**: SEC Table 3. The sandbox already puts a sandbox stamp in tag 9; real units use the certificate.
- **Printing**: the vector QR component `reports/qr.ts` (already used for platform invoices) draws it; no image data from outside.

### R6 — Reporting and clearance
- **Decision**: simplified documents are **reported** by a worker tick (`einvoice:tick` every 5 minutes, per-organisation units of work, Redis lock) in ICV order; retry delays 5 min, 15 min, 1 h, then hourly; the 24-hour clock starts at `first_pending_at` (generation time); notices at 20 h and 24 h (bell + mail, Redis claim once per episode — `subscription.notices` pattern). Standard documents (split mode only) are **cleared** right after commit with a 5-second budget; until cleared the insurer copy cannot be printed (FR-021) and the worker keeps trying. A duplicate-submission answer is treated as already reported.
- **Why**: DG §4.2.2(c) (report within 24 h; late reports are notified to ZATCA by a form), §4.1.2 (clearance before sharing), DG FAQ (Tax Invoices may be issued within 15 days of the month after supply).
- **Seams**: reporting never runs inside the issue transaction and never fails an issue (FR-020).

### R7 — Gateway and environments
- **Decision**: a `ZatcaGateway` port with `requestComplianceCsid(csr, otp)`, `submitComplianceDocument(doc, creds)`, `requestProductionCsid(requestId, creds)`, `renewProductionCsid(csr, otp, creds)`, `report(doc, creds)`, `clear(doc, creds)`; implementations: **sandbox** (ours, in-process, deterministic behaviours by token) and **zatca** (HTTP, base `https://gw-fatoora.zatca.gov.sa/e-invoicing/{developer-portal|simulation|core}`, Basic auth = certificate + secret, headers `Accept-Version: V2`, `Accept-Language`). Environment → gateway: `sandbox` → ours; `simulation` and `production` → ZATCA.
- **Why**: SEC §5 (Basic auth with the certificate as client id and the secret); endpoints and headers are community-verified (`/compliance`, `/compliance/invoices`, `/production/csids`, `/invoices/reporting/single`, `/invoices/clearance/single`) — to be confirmed on the simulation portal (R10, item 4).
- **Safety**: the real gateway is refused unless the clinic's environment is `simulation` / `production`; `EINVOICE_PROVIDER=sandbox` in production keeps refusing platform documents (existing rule); the clinic sandbox is allowed in production only with `ALLOW_SANDBOX_EINVOICING=true`, mirroring the platform rule, and every sandbox document is marked as a test document.

### R8 — Compliance checks
- **Decision**: run the checks for the document types the clinic issues — simplified invoice + simplified credit note + a simplified debit note (test document only, never saved) = 3; plus the 3 standard ones when split mode is on (6).
- **Why**: community answer (ZATCA forum, December 2025): 3 for simplified only, 3 for standard only, 6 for both; another reply says to send every supported type — the gateway returns the list still required ("Missing-ComplianceSteps"), so the screen follows the API's answer instead of a hard-coded count.

### R9 — Secrets and keys
- **Decision**: the private key is generated in the server process, sealed with `secret-box` (AAD binds `einvoice:<org>:<unit>:key`), and used only inside `xades.ts`/`csr.ts`. Compliance and production secrets likewise. Certificates (public) are stored as PEM. `redact` gets the new key names; DTOs never carry key material (architecture test).
- **Why**: SEC §5 ("store the secret securely"), SG (prohibited: exporting the stamp private key), constitution 1.3.0 (secrets envelope-encrypted, never returned).
- **Backup note**: keys are in the database dump as sealed boxes; the master key is outside the dump (existing property).

### R10 — To verify before the first production clinic (each is a named task)
1. XML BR rules for seller identity and address fields (building number, street, district, city, postal code, 15-digit VAT number starting and ending with 3) — extract the exact rules from XML BR-KSA-08…-10 and the format rules (BR-KSA-F) into the validator.
2. Rounding rules (BR-KSA-DEC) — the document must equal the clinic invoice to the halala (FR-015); decide line-level versus document-level rounding against BR-KSA-DEC and BR-KSA-51.
3. The State-bears-VAT mechanism (ZATCA healthcare guide) and whether the insurer's share of a citizen's visit is zero-rated — a tax adviser question (Open decision A).
4. Endpoint paths, headers and CSID lifetimes against the simulation portal's own API documentation.
5. C14N proof (R4) and the secp256k1 / certificate-chain details with the SDK's sample XML.
6. The XAdES `SigningTime` is kept as UTC with `Z` (R11) - confirm on the Fatoora simulation walk that ZATCA accepts it next to a Saudi-local IssueTime.
7. Rounding warnings: run the multi-line, discount and credit-note fixtures through the Fatoora simulation and record whether BR-S-09 / BR-CO-17 (and BR-KSA-50/51) come back as warnings or errors; errors reopen R12.

### R11 — Date and time of a document: Saudi local time, no suffix (planner decision, 2026-11-04)
- **Decision**: `IssueDate` (BT-2), `IssueTime` (KSA-25) and the QR's tag 3 are written in **Asia/Riyadh** (UTC+3, no daylight saving, never the clinic's own zone), with **no suffix**. One function, `ksaStamp` in `shared/einvoicing/ksa-time.ts`, yields the date, the time and the joined timestamp; the XML and the QR both read it, so the QR's timestamp equals the XML text exactly. The printed invoice shows the same Saudi value (print = XML = QR). The XAdES `SigningTime` stays UTC with `Z`. The platform's own subscription invoices use `chain.ts`, not this builder, and are unchanged.
- **Why**: ZATCA accepts KSA-25 as `hh:mm:ss` for a time in Saudi local time or `hh:mm:ssZ` for UTC; the first draft wrote UTC **without** `Z`, the one wrong form (a reader takes it as local, three hours early). Keeping UTC with `Z` would still date an invoice issued at 01:30 Riyadh on 1 November as 31 October, a wrong calendar date and possibly the wrong VAT period; Saudi local time agrees with the clinic's books (the organisation's local day, MVP §12 I37) and with the SDK samples. Both forum sources are secondary, to be confirmed in the SDK (R10, item 6).
- **Sources** (ZATCA developer forum, moderator replies): https://zatca1.discourse.group/t/signingtime-correct-timezone/4391 and https://zatca1.discourse.group/t/clarification-request-on-qr-code-timestamp-warning-in-b2c-e-invoice-validation/7651
- **Immutability**: stored documents are never rebuilt. `verifyOwnDocument` reads the stored XML; no code path re-creates a document from its data.

### R12 — VAT rounding: the document equals the clinic's record; a halala against the category rule is a ZATCA warning (hardening review item c, 2026-11-04)
- **Decision**: the document reproduces what the patient was charged to the halala (FR-015) and is never bent toward `tax = round(taxable x rate)`. Where the clinic's own per-line rounding leaves the category tax a halala (or, over several lines, a few halalas) away from that rule, the report goes through with ZATCA's warning (BR-S-09 / BR-CO-17 answer HTTP 202 with warning messages, which the gateway already maps to *accepted* with the message shown). `tests/einvoicing/rounding.test.ts` pins this: exact totals, lines that add up to the subtotal, and a bounded distance from the category rule, for one-line, multi-line and discounted invoices.
- **Why**: a document whose total differs from the receipt would be worse than a rounding warning, and no net / tax pair reproduces every gross amount under the category rule (a credit of 1,000.00 at 15 % has none: 869.57 + 130.43 gives 130.44 by rule, 869.56 + 130.44 gives 130.43). The ZATCA developer forum (secondary) reports these two rules as warnings, and a ZATCA reply says to ignore genuine rounding warnings; vendors advise computing tax on the aggregated category base. To be confirmed on the simulation walk (R10): if ZATCA turns them into errors, change the clinic's rounding (tax on the aggregated base) instead of the document.
- **Sources** (secondary): https://zatca1.discourse.group/t/warning-vat-message-br-s-09-br-co-17/1441 and https://zatca1.discourse.group/t/rounding-warning-message/1306

## Findings about the codebase that shape the plan

- `invoices` has one patient share and one insurer share (`patient_total`, `insurer_total`, `file_type`); `issueInvoice` already takes the invoice lock, reads settings, runs the 061 VAT drift check, then numbers it — the on-issued hook goes at the end of that transaction.
- Credit notes are created in `invoice.credit.ts` inside a transaction with their own sequence — same hook shape.
- `cancelInvoice` is already drafts-only (D2, FIN-14); issued invoices have no cancel path — FR-016 needs only a test and the *Credit and reissue* route.
- The clinic has **no VAT registration number** stored (`organizations` and billing settings have none) — FR-002 adds it to `einvoice_settings`.
- The platform's e-invoice columns and chain row are untouched; `shared/einvoicing` already contains `encodeTlv`, `INITIAL_PIH`, `typeFor`, the provider port and the sandbox.
- No XML, XPath or X.509 library exists in `server/package.json` today (justified in the plan).
