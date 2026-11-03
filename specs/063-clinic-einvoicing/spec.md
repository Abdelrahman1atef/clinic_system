# Feature Specification: Clinic e-invoicing (ZATCA Phase 1 + Phase 2)

**Feature Branch**: `063-clinic-einvoicing`

**Created**: 2026-11-03

**Status**: Draft — **Lane 3 (money)**: this spec and the plan go to the planner (`saudi-provider-portability-plan`) before any implementation. MVP spec version **v1.63** (§12 Billing & Payments; §25 part 3 the platform's own e-invoicing). Finish-plan decisions: **D2** (an issued invoice is never cancelled, only credited), **D3** (build ZATCA Phase 1 + 2 for clinic invoices and credit notes, off per clinic until onboarded), **D18** (a reported or cleared invoice cannot be voided, only credited). Feature number 063 (062 is reserved for export quality).

**Input**: "Clinic e-invoicing (ZATCA Phase 1 + Phase 2) for the clinic's own invoices and credit notes: per-clinic onboarding screen, signed XML, Phase 2 QR, one chain per clinic, reporting within 24 hours, a sandbox provider, off until onboarded; reuse `shared/einvoicing`."

## Clarifications

### Session 2026-11-03

- Q: Should invoices issued before a clinic is onboarded ever be reported to ZATCA? → A: **Never** (planner decision 2026-11-03). They stay Phase 1, are marked "issued before e-invoicing", and their credit notes are Phase 1 too. Phase 2 applies from the clinic's integration date.
- Q: How is a service line exempt for a reason other than the citizen exemption handled in the first release? → A: **Block** e-invoice issue for such an invoice with a clear message naming the service, shown as an item for the Owner / Accountant (planner decision 2026-11-03). The data model stays able to take a per-service category plus reason code later; no picker is built now.
- Q: One ZATCA solution unit per clinic or per branch? → A: **One unit per clinic** — one chain and one lock (planner decision 2026-11-03). The unit is its own record keyed by the clinic with an empty-able branch, so per-branch units can be added later without migrating any chain.
- Q: Insurer share (Open decision A)? → **Owner decision pending.** The plan follows the recommendation (per-clinic setting, default split) behind one named seam (`InsurerShareStrategy`), so a different answer changes one module, not the plan.
- Q: Certificate expired or revoked — may the desk still issue? → **Owner decision pending.** The plan follows the recommendation (block by default, warnings at 30 and 7 days, audited Owner-only emergency switch to Phase 1) behind one named seam (`CertificateGate`).

## Why this exists

A VAT-registered clinic in Saudi Arabia that has been called up by ZATCA must give every patient a tax invoice that ZATCA has seen: signed, numbered in one unbroken chain, carrying a QR code, and reported within 24 hours. Today only the *platform's own* subscription invoices have that code (feature 032). The clinic's own invoices and credit notes are ordinary documents, so a pilot clinic above the wave threshold (wave 24 deadline 30 June 2026 above SAR 375,000; wave 25 from SAR 187,500 with an integration deadline of 1 February 2027 — finish plan, section "One new gap") cannot legally use the product for billing until this is built.

The feature must never get in the way of the front desk: an invoice is issued, printed and paid exactly as today, and the ZATCA side happens beside it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The owner connects the clinic to ZATCA (Priority: P1)

The clinic Owner opens *Administration → ZATCA e-invoicing*, enters the clinic's tax details (VAT registration number, legal name in Arabic, national address), chooses the environment (Sandbox, Simulation or Production) and follows a short guided flow: generate a one-time code in ZATCA's Fatoora portal, paste it, let the system register the clinic's solution unit, run ZATCA's compliance checks, and request the production certificate. At each step the screen says where the clinic is, what happened and what to do next. When the last step succeeds the switch *Send invoices to ZATCA* can be turned on.

**Why this priority**: nothing else works until a clinic is onboarded; and the feature is off until then so no clinic is affected by the rest.

**Independent Test**: with the sandbox provider, an Owner completes the flow end to end and the clinic shows *Onboarded — Sandbox*; with a failing step (wrong code, expired code) the screen shows the reason and the clinic can retry that step without starting over.

**Acceptance Scenarios**:

1. **Given** a clinic that has never onboarded, **When** the Owner opens the screen, **Then** it shows *Not set up*, the e-invoicing switch is off and disabled, and no invoice is changed.
2. **Given** the tax details are incomplete or malformed (VAT number not 15 digits, no national address), **When** the Owner tries to continue, **Then** the screen names each missing item and does not contact ZATCA.
3. **Given** a valid one-time code, **When** the Owner submits it, **Then** the clinic's certificate request and its private key are created, the key is stored sealed and is never shown or exported, and the screen moves to the compliance checks.
4. **Given** the compliance checks pass, **When** the Owner requests the production certificate, **Then** the clinic shows *Onboarded* with the environment, the certificate's expiry date and the number of days left.
5. **Given** a user who is not the Owner (Admin, Accountant, Doctor, Receptionist), **When** they open the screen or call its actions, **Then** they are refused; an Accountant may read the status only.
6. **Given** an onboarded clinic, **When** the Owner renews the certificate, **Then** the old certificate stays valid and invoices keep being issued and signed with it until the new one is installed — nothing waits; **When** the certificate has expired or been revoked, **Then** the certificate rule decides what the desk can do (Clarifications, Q4: by default issuing is blocked with a clear message, or the audited emergency switch lets Phase 1 invoices go out with a warning). Revoking needs the Owner's confirmation and is audited. An invoice is never signed later: its printed copy carries its QR at generation.

---

### User Story 2 - Every invoice gets a ZATCA-compliant document and QR (Priority: P1)

When an invoice (or credit note) is issued in an onboarded clinic, the system builds its e-invoice document at that moment: the next number in the clinic's single chain, the previous document's hash, a unique id, the signed XML and the Phase 2 QR. The printed invoice and the PDF carry the QR. The receptionist sees nothing different except the QR on the paper and a small *e-invoice* status chip on the invoice.

**Why this priority**: this is the legal core; the printed QR is what a patient or an inspector scans.

**Independent Test**: issue an invoice in a sandbox-onboarded clinic; the invoice shows a QR whose nine fields decode to the clinic name, VAT number, issue time, total, VAT, the document hash, signature, public key and the stamp; issue a second invoice and its chain place is the first plus one with the first's hash.

**Acceptance Scenarios**:

1. **Given** an onboarded clinic and a patient paying cash, **When** the invoice is issued, **Then** one simplified tax invoice is created for the patient, in the next chain place, signed, with its QR, and the invoice shows status *Pending report*.
2. **Given** two invoices issued at the same moment from two desks, **When** both are issued, **Then** they receive two different consecutive chain places and the chain has no gap and no fork.
3. **Given** a Saudi citizen covered by the state (the clinic's citizen exemption), **When** the invoice is issued, **Then** the document is zero-rated with the healthcare exemption reason and carries the patient's national ID, and the patient pays no VAT exactly as today.
4. **Given** a non-citizen patient, **When** the invoice is issued, **Then** the document carries the clinic's VAT rate on every taxable line.
5. **Given** a credit note on an issued invoice, **When** it is created, **Then** its document references the original invoice's number and carries the reason, takes the next chain place and has its own QR.
6. **Given** a clinic that is not onboarded or has the switch off, **When** an invoice is issued, **Then** it is issued as before; if the clinic has entered its VAT number the print carries the Phase 1 QR (basic seller / date / total / VAT), otherwise the print is unchanged; nothing is signed or reported and nothing about the issue flow changes.
7. **Given** any issued invoice in an e-invoicing clinic, **When** a user tries to cancel it, **Then** the system refuses and points to *Credit note* (a draft can still be cancelled).
8. **Given** an onboarded clinic and a patient under the citizen exemption who has no national ID, **When** the receptionist opens the Today card, checks the patient in, or opens the payment dialog, **Then** the missing national ID is shown there with a link to fix the patient, and if the invoice is issued anyway the refusal names the missing ID and the ways forward (fix the patient, *Admit unpaid*), so the check-in payment flow is never stuck.

---

### User Story 3 - Reporting to ZATCA within 24 hours, without stopping the desk (Priority: P1)

Issued documents are sent to ZATCA in the background. A document is *Reported* when ZATCA accepts it, *Rejected* when ZATCA refuses it (with ZATCA's reason), and *Pending* while it has not been accepted yet. If ZATCA cannot be reached the document stays pending and is retried automatically; the clinic is warned before a pending document is 24 hours old, and again if it passes 24 hours. The front desk never waits for ZATCA and never sees an error because ZATCA is down.

**Why this priority**: the 24-hour rule is the compliance obligation; a silent failure would make the clinic non-compliant without anyone knowing.

**Independent Test**: with the sandbox provider set to *unavailable*, issue invoices and see them stay pending and be retried; set it to *reject* and see the rejection and its reason on the invoice and in the status screen; set it back and see the pending ones reported.

**Acceptance Scenarios**:

1. **Given** a pending document and ZATCA reachable, **When** the background run happens, **Then** the document becomes *Reported*, with the time and ZATCA's answer kept.
2. **Given** ZATCA unreachable, **When** the run happens, **Then** the document stays *Pending*, the attempt is recorded and it is retried with growing pauses, never dropped.
3. **Given** a pending document that is 20 hours old, **When** the run happens, **Then** the Owner and Admins get one notice (bell and e-mail) naming how many documents are about to pass the deadline; a second notice follows when one passes 24 hours, with a pointer to ZATCA's late-report form.
4. **Given** ZATCA rejects a document, **When** the answer arrives, **Then** the document is *Rejected* with the reason, the Owner is notified, and the rejection is never retried blindly; correcting it follows the rule in Edge Cases.
5. **Given** the clinic's clock is changed on the server, **When** documents are issued, **Then** document times come from the server only and no user can set them (a prohibited function in ZATCA's rules).

---

### User Story 4 - The owner sees where the clinic stands (Priority: P2)

The ZATCA screen also shows the clinic's live position: environment, certificate expiry, the chain's last number, counts of reported / pending / rejected documents, the oldest pending document's age, and a list of documents with their status, filterable, each linking to its invoice. The Accountant can read it. The invoice list gets an *e-invoice status* filter.

**Why this priority**: it is how the owner knows the clinic is compliant today, not just when onboarding finished.

**Independent Test**: with documents in each state, the screen's counts match the list and the filter returns the right invoices.

**Acceptance Scenarios**:

1. **Given** documents in all three states, **When** the Owner opens the screen, **Then** the counts and the oldest pending age are correct and each row opens its invoice.
2. **Given** a certificate expiring in 30 days or less, **When** the Owner opens any ZATCA or billing screen, **Then** a notice says how many days are left and links to renewal.

---

### User Story 5 - Insurance bills (Priority: P2, blocked by Open decision A)

A visit paid partly by an insurer produces one clinic invoice with a patient share and an insurer share. ZATCA needs one buyer per e-invoice. Which documents the clinic must produce for such an invoice is **Open decision A** below; this story is built only after the planner and owner decide. Until then an insurance invoice in an onboarded clinic is issued normally and its e-invoice documents follow the *recommended* option, behind a clinic setting that keeps it visible and reversible.

**Why this priority**: insurance is common in the first pilot clinics but the legal treatment is not settled by ZATCA's published guides.

**Independent Test**: depends on the decision; the acceptance scenarios are written after it.

---

### User Story 6 - Switching on and off, and the time before onboarding (Priority: P2)

E-invoicing is a per-clinic switch, off by default. Turning it on needs an onboarded clinic. Invoices issued before the clinic was onboarded stay in Phase 1 form and are never reported or changed. Turning the switch off (for example for a certificate problem) is allowed for the Owner, is audited, and means new invoices are issued in Phase 1 form *with a visible warning that the clinic may be non-compliant*; the chain is kept and continues from where it stopped when switched on again.

**Why this priority**: clinics must be able to adopt the feature safely, and a clinic below the threshold must be able to leave it off.

**Independent Test**: issue invoices before onboarding, onboard, issue more: only the later ones have documents, and the earlier ones are untouched.

**Acceptance Scenarios**:

1. **Given** invoices issued before onboarding, **When** the clinic is onboarded and the switch turned on, **Then** those invoices are unchanged, carry no ZATCA status, and are not reported.
2. **Given** the switch turned off after being on, **When** a new invoice is issued, **Then** it is a Phase 1 invoice and the invoice shows the non-compliance warning to the Owner; **When** the switch is turned on again, **Then** the chain continues with the next number and the previous hash of the last document.

---

### Edge Cases

- **ZATCA rejects a document (for example a wrong buyer ID).** The clinic invoice is already issued and may not be modified or cancelled (D2). The rejection is shown with ZATCA's reason; the correction is a credit note for the full invoice followed by a new invoice with the right data. The system offers *Credit and reissue* for exactly this case and never edits a stamped document.
- **A draft is cancelled.** A draft has no e-invoice document, so nothing is reported and nothing is reserved in the chain.
- **Two issues at the same instant.** The chain place is taken under a lock; no number is skipped or used twice. If an issue fails after a place was taken, the place is not reused for a different document (the failed document is recorded as such or the whole issue is rolled back so no gap exists — decided in the plan).
- **The clinic's certificate expires or is revoked.** A compliant invoice cannot be printed without a valid signature, so (recommended default, owner decision pending — see Clarifications) issuing is blocked with a message to the desk and the Owner, warnings start 30 and 7 days before expiry, and the Owner has an audited emergency switch that lets invoices go out in Phase 1 form with a visible non-compliance warning until the certificate is renewed. Nothing is ever signed with an expired certificate.
- **The Owner enters a wrong environment** (Production before ZATCA called the clinic up). The screen states clearly what each environment means; switching environment after onboarding needs a new onboarding and keeps the chains of each environment separate.
- **A patient's national ID is missing** for a zero-rated healthcare invoice. The invoice cannot be issued as e-invoice-ready; the desk is told to add the ID (the clinic already requires it for insurance coverage); the invoice is not issued with an invented ID.
- **Mixed lines** (some lines taxable, some exempt). One document, each line carries its own category and reason.
- **Rounding.** The document's totals and VAT equal the clinic invoice's totals to the halala; a mismatch blocks issue with a clear message, never a silent adjustment.
- **Three-decimal currencies** do not apply: e-invoices are in SAR with two decimals; a clinic whose currency is not SAR cannot turn e-invoicing on.
- **A multi-branch clinic.** One chain per clinic (see Open decision E); concurrent branches share the lock.
- **Credit note larger than the invoice or on an invoice from before onboarding.** The first is already refused by billing; a credit note on a pre-onboarding invoice is a Phase 1 credit note (no reference to a stamped document) — see Open decision B.
- **A server restart or a crash during sending.** A document is only ever marked *Reported* after ZATCA's answer is stored; an interrupted attempt is retried and a duplicate submission is recognised as such (ZATCA's duplicate answer is treated as already reported, not as failure).
- **Archive and retention.** Signed XML is kept for as long as the invoice is, is downloadable by Owner/Accountant and is never deleted by users; tenant deletion follows the existing lifecycle rules.

## Requirements *(mandatory)*

### Functional Requirements

**Onboarding and settings**

- **FR-001**: The system MUST provide an Owner-only ZATCA e-invoicing screen in the clinic app that guides the onboarding steps in order: tax details → one-time code → certificate request → compliance checks → production certificate, showing the status of each step and allowing a failed step to be retried.
- **FR-002**: The clinic's tax details MUST be stored and validated before any contact with ZATCA: VAT registration number (15 digits), legal name (Arabic, English optional), national address (building number, street, district, city, postal code), and optionally the commercial registration number. These are new clinic settings; they are not invented from other fields.
- **FR-003**: The system MUST support the three ZATCA environments (sandbox simulation provided by our own sandbox provider, ZATCA's simulation, and production) and keep each environment's certificate, secret and chain separate.
- **FR-004**: The clinic's private key, certificate secret and certificates MUST be stored sealed with the existing secret mechanism, MUST never be returned by any API, shown, logged, exported, or included in a tenant export, and MUST be unusable by platform staff.
- **FR-005**: The system MUST run the compliance checks ZATCA requires for the document types the clinic will issue and show their results; the check documents are generated for the test only, are signed with the *compliance* certificate, use their own throw-away counter and hash chain, and never touch the clinic's production chain or any clinic invoice.
- **FR-006**: The Owner MUST be able to renew and revoke the clinic's certificate; both need confirmation, are audited, and a renewal warning appears 30 days before expiry.
- **FR-007**: The switch *Send invoices to ZATCA* MUST be per clinic, off by default, and turn on only for an onboarded clinic with a valid certificate; turning it off or on MUST be audited.

**Documents**

- **FR-008**: For every invoice and credit note issued while e-invoicing is on, the system MUST create one e-invoice document per buyer as decided in Open decision A, linked to its clinic invoice or credit note, holding its chain place, previous hash, unique id, hash, signed XML, QR, status and ZATCA's answers.
- **FR-009**: Each document MUST be a UBL 2.1 XML invoice or credit note in the form ZATCA's XML Implementation Standard requires, signed with the clinic's production certificate, with the chain place and the previous hash inside the XML.
- **FR-010**: The system MUST keep one single chain per solution unit: consecutive numbers, each document carrying the previous document's hash, the first carrying ZATCA's defined initial value; there MUST be no second sequence and no way for any user to edit a stamped document.
- **FR-011**: Taking a chain place and creating the document MUST happen in the same transaction as issuing the invoice or credit note (so a clinic invoice is never issued without its document in an e-invoicing clinic, and never the reverse), under a lock that serialises concurrent issues.
- **FR-012**: The printed invoice, the invoice PDF and the credit note MUST show the Phase 2 QR (nine TLV fields, Base64, within ZATCA's length limit) for documents of an onboarded clinic. A clinic that has entered its VAT number but has no signed document for an invoice (before onboarding, switch off, emergency) prints the Phase 1 QR (basic fields); a clinic that has not entered its e-invoicing settings prints exactly what it prints today.
- **FR-013**: Each line MUST carry a tax category and, where the category requires it, an exemption reason: standard-rated lines at the clinic's VAT rate; lines for a Saudi citizen covered by the clinic's citizen exemption as zero-rated with the private-healthcare-to-citizen reason and the patient's national ID on the document; any other exempt service line follows the rule decided in the plan (see Assumptions).
- **FR-014**: A credit note's document MUST reference the original invoice's document and carry the credit note's reason; credit notes follow the type of the invoice they credit.
- **FR-015**: The document's amounts MUST equal the clinic invoice's amounts exactly; if they differ the issue MUST be refused with a message naming the difference.
- **FR-016**: An issued invoice in an e-invoicing clinic MUST NOT be cancelled (decision D2/D18); the only correction is a credit note, and *Credit and reissue* MUST be offered when a document was rejected.

**Reporting**

- **FR-017**: The system MUST report simplified documents to ZATCA in the background within 24 hours of generation, store each answer, and move the document to *Reported* or *Rejected* accordingly.
- **FR-018**: When ZATCA cannot be reached the system MUST keep the document pending and retry with increasing pauses until it succeeds or is rejected; a retry MUST be safe to repeat (no duplicate reports, no duplicate chain places).
- **FR-019**: The system MUST warn the Owner and Admins before a pending document passes 24 hours and again when it does, once per episode, in the bell and by e-mail, in the reader's language.
- **FR-020**: Reporting, retries and ZATCA outages MUST never block, slow or fail an issue, a payment, a print or any other front-desk action.
- **FR-021**: Standard (B2B) documents, if Open decision A requires them, MUST be cleared by ZATCA *before* the invoice is given to the buyer; the print is blocked with a clear message until cleared, and the stamped XML ZATCA returns is stored as the document.

**Visibility and control**

- **FR-022**: The system MUST show the e-invoice status on the invoice, in the invoice list (filter) and on the ZATCA screen with counts, the oldest pending age, the chain's last number and the certificate's expiry.
- **FR-023**: Signed XML MUST be downloadable by Owner and Accountant for any document and MUST be kept for as long as the invoice.
- **FR-024**: Every onboarding step, switch, renewal, revocation, submission outcome and download MUST be audited without secrets in the log.
- **FR-025**: Times on documents MUST come from the server clock only; no user action can set or change them.
- **FR-026**: The existing sandbox provider MUST remain the default for tests and demos and MUST be usable per clinic to rehearse the whole flow; a clinic in Sandbox is clearly labelled and its invoices are marked as test documents on screen and on paper.
- **FR-027**: The feature MUST reuse the shared e-invoicing code that serves the platform's own invoices (TLV, chain, provider port, sandbox); it MUST extend it, not copy it, and the platform's behaviour MUST not change.
- **FR-029**: An invoice with a service line exempt for a reason other than the citizen exemption MUST NOT be issued as an e-invoice in an onboarded clinic; the refusal names the service and appears as an item for the Owner and Accountant to fix; no category is guessed (planner decision 2026-11-03).
- **FR-030**: The clinic's solution unit MUST be a record of its own, one per clinic and environment, with an optional branch left empty in the first release, so per-branch units can be added without migrating any chain.
- **FR-031**: The two undecided rules — what documents an insured visit produces (Open decision A) and what happens when the certificate is not valid (Clarifications) — MUST each live in one clearly named place in the product, so the owner's answer changes that one place only.
- **FR-032**: In an onboarded clinic the desk MUST be told *before* issue what would stop an invoice from being issued as an e-invoice: a patient under the citizen exemption with no national ID is flagged on the Today card, at check-in and in the payment dialog; a refused issue (missing national ID, a service line that cannot be e-invoiced, a certificate that is not valid, an amount mismatch) shows a message that points to the existing ways forward (fix the patient, *Admit unpaid*, ask the Owner) and never leaves a patient stuck at the front desk.
- **FR-033**: A printed or PDF simplified invoice MUST show, in Arabic (any other language may be added), every field ZATCA's Annex 2 marks *Required* in human-readable form: the title *Simplified Tax Invoice* (credit note: *Credit Note*), the invoice number, the QR, the issue date, the supply date when it differs, the seller's name, address and VAT number, the buyer's name and national ID for private healthcare to citizens, per line the description, unit price, quantity and the subtotal with the statement *inclusive of VAT*, the taxable amount per rate or exemption, the VAT total, the gross total with the statement *Amount includes VAT* when no VAT total is shown, and for a credit note the reference to the original invoice and the reason.
- **FR-034**: The clinic's signed XML and an index of its e-invoice documents MUST be part of the clinic's data export; key and secret material is never exported. On clinic deletion the documents follow the existing data lifecycle; the deletion confirmation tells the Owner that the clinic, as the taxpayer, must itself keep the archive for the statutory period (planner decision 2026-11-03; the retention article and period to be verified in the VAT Implementing Regulations).
- **FR-028**: Everything new MUST be available in English and Arabic, follow the design system, and be protected by the permission rules (Owner manage; Accountant read; nobody else).

### Key Entities

- **E-invoicing settings (per clinic)**: switch, environment, tax details, certificate expiry and status, the Open-decision-A mode; never any secret in clear.
- **Solution unit (per clinic and environment)**: the clinic's registered signing identity — certificate, sealed private key, sealed secret, chain position (last number and last hash).
- **E-invoice document**: one signed document per buyer for an invoice or credit note — type (simplified / standard), kind (invoice / credit note), chain place, previous hash, id, hash, XML, QR, status (pending / reported / cleared / rejected), attempts, ZATCA's answers and times.
- **Submission attempt**: each try to report or clear — time, outcome, ZATCA's message — kept for audit and for the 24-hour clock.
- **Clinic invoice / credit note (existing)**: unchanged records; they gain a link to their document(s) and a status summary.
- **Platform e-invoicing (existing)**: the shared chain, QR and provider code the platform already uses.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Owner completes onboarding in the sandbox in under 10 minutes, and in ZATCA's simulation in under 30 minutes of active time, without help.
- **SC-002**: 100 % of invoices and credit notes issued in an onboarded clinic have a document with a QR, and 100 % of those QR codes decode to the nine required fields.
- **SC-003**: The chain of every clinic has no gap and no duplicate across 1,000 invoices issued by concurrent users in the tests.
- **SC-004**: Every document is reported or, when ZATCA cannot be reached, is visibly pending with a warning before its 24th hour; no document is silently stuck.
- **SC-005**: The time to issue and print an invoice in an e-invoicing clinic is within 10 % of the time without the feature, and is unaffected when ZATCA is down.
- **SC-006**: A clinic that has not entered its e-invoicing settings sees no change at all in billing, printing, reports or speed.
- **SC-007**: No secret (private key, certificate secret, one-time code) appears in any response, log line, audit entry, export or backup readable by staff, in any test.
- **SC-008**: An issued invoice cannot be cancelled or edited by any role in an e-invoicing clinic; every correction in the tests goes through a credit note.

## Assumptions

- The clinic is VAT-registered and has been or will be called up by ZATCA; a clinic below the threshold keeps the switch off and nothing changes.
- E-invoices are in SAR with two decimals; a non-SAR clinic cannot enable the feature.
- A clinic has one VAT registration number; branches share it.
- The clinic's existing citizen exemption (billing settings; feature 061) is the only source of zero-rated healthcare lines. A service line that is exempt for another reason (set on the service) is exported with the exempt category and a reason chosen by the plan from ZATCA's code list; if no safe mapping exists that line blocks e-invoice issue with a message, rather than guessing.
- The unit record (FR-030) is keyed by the clinic and environment; the optional branch stays empty until a clinic asks for per-branch units.
- The standard (B2B) invoice flow exists only if Open decision A says so; the clinic has no debit notes today and the product will not offer them (Open decision C).
- Platform staff cannot read or use a clinic's keys; only the clinic's own process signs.
- Real contact with ZATCA's simulation and production environments is outside the automated tests; those tests use the sandbox provider and recorded ZATCA answers. The owner or planner runs one real simulation onboarding before the first production clinic.
- Invoice and credit-note prints keep their design but gain the fields ZATCA requires to be *visible* (FR-033), a bilingual title with Arabic always present, the QR and the "test document" mark; this is more than the QR (corrected after the planner's review).

## Cited facts *(from ZATCA's own documents unless marked secondary)*

Read and extracted on 2026-11-03; text copies kept in the session scratchpad.

**ZATCA — Detailed Guidelines for E-Invoicing v2 (May 2023)** — <https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-Invoicing_Detailed__Guideline.pdf>

- §4.2.1 (Phase 1): a simplified tax invoice is "issued mostly for B2C transactions"; it has no prescribed format and is shared as a printed copy. (a) and (b): taxpayers may issue simplified invoices for B2B only when the taxable supplies are under SAR 1,000; B2C simplified invoices have no value limit.
- §4.2.2 (Phase 2): the simplified invoice is generated in XML or PDF/A-3 with embedded XML, stamped with the CSID, with a QR of 9 tags; "shared / presented to the buyer immediately in a printed copy"; and submitted in XML to the Fatoora platform for **reporting within 24 hours of generation** by API.
- §2.15 / §4.1.2: tax (standard) invoices must be **cleared** by ZATCA before they are shared with the buyer; "the process of Clearance is not applicable to Simplified Tax Invoices". A Tax Invoice may be issued up to the 15th of the month after the supply.
- §4.2.2 example: a private university invoices a Saudi citizen with a simplified invoice at zero rate, "the Saudi government will cover the VAT on behalf of the citizen" — the same treatment applies to private healthcare (see secondary sources below).
- §4.3: credit and debit notes are issued for tax and simplified invoices, must reference the original invoice(s), and follow the type of the invoice.
- Tables in §5 and §6: Phase 1 has no cryptographic stamp, no UUID, no hash, no device registration, and a QR with basic invoice and taxpayer information; Phase 2 requires the stamp, UUID and hash in the invoice, and a device registered through onboarding. An EGS unit "must not generate more than one sequence … linked using 'Previous Invoice Hash' into a single chain". "Once invoices are generated, they should not be deleted or altered by any user."
- If a simplified invoice cannot be reported within 24 hours the seller notifies ZATCA "via a dedicated form on ZATCA's website".

**ZATCA — E-Invoicing Resolution, Annex 2 (version of 2023-05-19)** — <https://zatca.gov.sa/en/E-Invoicing/Introduction/LawsAndRegulations/Documents/20230519_E-Invoicing%20Implementation%20Resolution%20English.pdf>

- Simplified Tax Invoice fields with *Visibility on invoice = Required* (items 1.1, 2.1, 2.4, 3.1, 3.3, 4.1–4.3, 5.1, 5.3, 7.1, 7.3, 7.4, 7.11, 8.3–8.5): the document title *Simplified Tax Invoice*; the invoice reference number (unique, sequential); the QR code; issue date (YYYY-MM-DD); supply date when different; seller name, address and VAT number; buyer name and **national ID mandatory for private healthcare to citizens**; line description, unit price, quantity; line subtotal inclusive of VAT "with a statement saying 'inclusive of VAT'"; invoice taxable amount per rate or exemption; VAT total; gross total with the statement "Amount includes VAT" where no VAT total is shown. Issue *time* is mandatory in the data but *not required* on the print. Credit / debit notes add: title *Credit Note* / *Debit Note*, a reference to the original invoice (13.1) and the reason for issuance (13.2, mandatory).
- Detailed Guidelines §2.3 footnote 1 (primary): buyer details "may be required in specific cases where Simplified Tax Invoices are issued towards Supply of Private Education and Private Health Care services to Saudi Citizens. These services are having a special tax treatment (treated as 'Zero Rated') and the Kingdom bears the VAT for such services."
- Detailed Guidelines (human-readable form): "provided that it is in Arabic (in addition to any other language) and Arabic or Hindi numerals can be used"; a PDF e-invoice must be PDF/A-3 with the XML embedded.

**ZATCA — Security Features Implementation Standards v1.2 (2023-05-19)** — <https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf>

- QR tags: 1 seller name; 2 seller VAT number; 3 timestamp (ISO 8601, example 2022-02-21T12:13:57Z); 4 invoice total with VAT; 5 VAT total (BT-110); 6 hash of the XML invoice; 7 ECDSA signature of the hash; 8 ECDSA public key; 9 for simplified invoices and their notes, the ECDSA signature of the cryptographic stamp issued by ZATCA's technical CA. TLV: tag 1 byte, length 1 byte, UTF-8 value; Base64 of up to 700 characters.
- Cryptography: SHA-256; asymmetric key ECDSA; the full certificate chain up to ZATCA's trust anchor is included in the signature. The hash transform excludes `ext:UBLExtensions`, `cac:Signature` and the `cac:AdditionalDocumentReference` whose ID is `QR`. The previous-invoice hash applies the same transform with SHA-256.
- API authentication: OAuth 2 Basic — the issued certificate is the client id and the issued secret the secret ("stored securely and not disclosed").

**ZATCA — Simplified Guide v1 (2022-06-29)** — <https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/Simplified%20guide_En.pdf>

- Phase 1 (generation) from 4 December 2021; Phase 2 (integration) from 1 January 2023 in waves, taxpayers notified at least 6 months in advance. Onboarding through the Fatoora portal: "onboard a device", generate the OTP, enter the OTP in the e-invoicing solution. Prohibited: more than one invoice sequence, changing the solution's date and time, exporting the stamp's private key, deleting invoices.

**ZATCA — Electronic Invoice XML Implementation Standard v1.2 (2023-05-19)** (72 pages, read and extracted 2026-11-03) — <https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf>

- Exemption reason code list (§11.2.4, zero-rated group): **VATEX-SA-HEA — "Private healthcare to citizen"**; also VATEX-SA-EDU (private education), VATEX-SA-35 (medicines and medical equipment), VATEX-SA-OOS (outside scope, free text).
- **BR-KSA-49**: "If the tax exemption reason code (BT-121) is equal to VATEX-SA-EDU or VATEX-SA-HEA, then the other buyer ID (BT-46) is mandatory and must be national ID (BT-46-1 = NAT)." **BR-KSA-25**: for a simplified invoice or its notes with VATEX-SA-EDU / VATEX-SA-HEA the buyer name (BT-44) is mandatory. **BR-KSA-24**: a VAT breakdown with category "Not subject to VAT" needs an exemption reason (BT-121).
- Document types (§11.2.1): invoice 388, credit note 381, debit note 383, each with subtype `01` tax invoice or `02` simplified tax invoice in the transaction code (KSA-2, format `NNPNESB`, position 6 = **summary invoice** flag). **BR-KSA-17**: credit and debit notes must carry the reason for issuing (KSA-10). **BR-KSA-33**: every invoice has an invoice counter (KSA-16). **BR-KSA-26 / BR-KSA-61**: the previous invoice hash (KSA-13) must exist and be a base64 SHA-256. **BR-KSA-71 / 72**: a simplified summary invoice needs the buyer name and a supply date and supply end date.
- A *summary* invoice is defined as one "issued for sales occurring over a period of time … for some types of invoicing arrangements between seller and buyer" (§6).
- The Detailed Guidelines FAQ (above) adds that "Tax Invoices may be issued within 15 days of the month following the month in which supply takes place", while simplified invoices are reported within 24 hours.

**Secondary sources (vendors, community, news) — still to be verified in the plan against the ZATCA SDK:**

- Business rule BR-KSA-CL-04 (an exemption reason is required for categories Z, E, O) — the standard's own rule BR-KSA-24 covers category O; confirm the Z/E rule number in the SDK validation list. — <https://www.cleartax.com/sa/vat-category-code-ksa-invoicing>
- Private healthcare to Saudi nationals is borne by the State under a Royal Order, not charged to the citizen; non-Saudi patients are charged 15 %; government providers are outside VAT. ZATCA's own VAT healthcare guide (section "Mechanism for the State to bear VAT in respect of private health care services provided to Saudi nationals") returned *not found* at the URLs we tried, so this is cited from <https://www.cleartax.com/sa/vat-on-healthcare> and must be checked against ZATCA's current guide.
- Endpoints (community, verify against the simulation portal): `https://gw-fatoora.zatca.gov.sa/e-invoicing/{developer-portal|simulation|core}/` with `/compliance`, `/compliance/invoices`, `/production/csids`, `/invoices/reporting/single`, `/invoices/clearance/single`. — <https://zatca1.discourse.group/t/what-are-the-integration-api-endpoints-for-production-and-simulation/350>
- Compliance checks before the production certificate depend on the invoice types in the certificate request: simplified only = 3 documents (invoice, credit note, debit note); standard only = 3; both = 6 (ZATCA community answer, December 2025; another reply says to send every supported type). — <https://zatca1.discourse.group/t/production-csid-on-boarding-go-live/9283>

## Open decisions *(for the planner and the owner — not built silently)*

**A. The insurer's share.** *Facts*: ZATCA requires one buyer per e-invoice; a tax invoice to a VAT-registered buyer is a standard invoice that must be cleared before it is shared (Detailed Guidelines §4.1.2, §2.15); simplified invoices for B2B are optional and only below SAR 1,000 (§4.2.1). The published guides do not say whether the clinic's claim to an insurer is its own supply (a B2B tax invoice to the insurer) or part of the supply to the patient. Our clinic invoice holds both shares. *Further facts (planner questions a and b)*: (a) ZATCA's standard defines a **summary invoice** flag for "sales occurring over a period of time" (KSA-2 position 6; §6 and BR-KSA-06), and a tax invoice may be issued up to the 15th of the month after the supply (Detailed Guidelines FAQ). Both are primary. So an insurer's tax invoice does *not* have to be produced per visit at the desk: a monthly or per-claim-batch summary invoice per insurer fits ZATCA's own model, cleared at billing time, which means the desk only ever hands the patient the simplified co-pay invoice. What we could *not* confirm from ZATCA's documents is whether a summary invoice is accepted for a clinic's claims in practice, or how it relates to NPHIES claim submission — a question for ZATCA support / a tax adviser. (b) The code VATEX-SA-HEA means "Private healthcare to citizen" and BR-KSA-49 makes the buyer's **national ID** mandatory when it is used. An insurance company has a VAT number, not a national ID, so by ZATCA's own rule the code cannot sit on an invoice whose buyer is the insurer; whether the *insurer's share* of a citizen's visit is zero-rated at all is **not stated in any ZATCA document we could read** (vendor and forum sources conflict) — it must be answered by a tax adviser. *Options*: (1) **split** — one standard invoice to the insurer for the insurer share (cleared) and one simplified invoice to the patient for the patient share (reported); (2) **patient document only** — one simplified invoice to the patient for the whole amount, the insurer claim sent outside the tax invoice; (3) **per clinic setting** choosing (1) or (2); (4) **split with a monthly summary** — as (1) but the insurer's tax invoice is a summary invoice per insurer and period (month or claim batch), cleared at billing time, so clearance never waits at the desk. *Recommendation*: build (3) with (1) as the default, keep (4) as the planned next step once the tax adviser confirms it, and keep (2) available, and ask a Saudi tax adviser or ZATCA's support channel to confirm before a clinic with insurance turns the feature on in production. With (1) clearance adds a synchronous wait before the insurer document may be handed over — hence FR-021; (4) removes that wait.

**B. Invoices issued before onboarding.** *Facts*: Phase 1 requires generating and storing e-invoices with basic fields and a basic QR; Phase 2 requirements attach to documents generated by an onboarded solution; the guides we read do not describe reporting documents from before onboarding. *Recommendation*: leave them in Phase 1 form, never report them, mark them *Issued before e-invoicing*; credit notes on them are Phase 1 credit notes. Confirm with ZATCA's support channel.

**C. Debit notes.** The clinic has none, and the product will not offer them. The compliance checks need debit-note test documents (community answers); the system generates them for the test only. *Recommendation*: as stated.

**D. Who operates the Fatoora portal.** The one-time code is created in the Fatoora portal by a person the VAT-registered taxpayer has authorised; the code is short-lived. *Recommendation*: the clinic's Owner (or the person they delegate in the portal) does this; the screen explains it and the platform's console staff are not involved.

**E. One solution unit per clinic or per branch.** ZATCA allows several registered units, each with its own single chain. Our invoice numbers are per clinic and issue is serialised per patient and per clinic today. *Recommendation*: one unit per clinic (one chain, one lock) for the first release; per-branch units only if a clinic asks, since it multiplies onboarding and certificates.
