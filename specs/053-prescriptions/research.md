# G5 — Prescriptions (clinic feedback 2026-10-28): design brief

Status: design only. Nothing in the repo was changed, and nothing was built or run. **Lane 3** (AGENTS.md §0): H1 because it is a new module with its own permissions and screens; H6 if a public verification page is added; H7 for any pharmacy or national integration. The owner says "go" first.

## 1. What exists today (master 1083624)

- **No prescription module.** There is no table, permission resource, route, report kind or screen.
- The spec mentions "Prescriptions" only in the §7 timeline sketch (~line 1187). `docs/user-stories-and-workflows.md:188` lists prescribing as a Doctor duty. Audit 2026-10-25 C4-17 says: "no allergy–treatment check (and no prescribing module)".
- **§23 excludes "External Integrations — Pharmacy".** The pharmacy button therefore needs a §23 amendment. Prescribing itself is not excluded.
- **Patient medical lists:** `patients.allergies`, `chronic_conditions` and `current_medications` are free-text `String[]`. They are usually picked as bilingual "English / العربية" pairs from `client/src/components/patients/medical-options.ts` (Penicillin, Amoxicillin, Ibuprofen, Sulfa; Pregnancy, CKD, Bleeding disorder, Heart valve; Warfarin, Clopidogrel, Bisphosphonates). They cannot say "none known" (C4-17).
- **Other fields already stored:** patient `date_of_birth`, `gender`, `preferred_language`; `users.license_number` and `users.specialty`; `organizations.license_number`, `tax_id`, `logo`; the intake weight (`intakeService.latestForPatient` / `forEncounter`, 020); the coverage (insurer, member number, expiry, `medication_copay_pct`); billing `line_kind = medication` (022); `DocumentCategory.prescription` (used today for scanned prescriptions).
- **Seams to reuse:** the `clinical-catalog.seed.ts` insert-only `seed_key` with `foldSearchText`; `shared/specialty-seeders.ts` (038); `nextSequenceTx` + `yearlySequenceName` (INV-YYYY); `registerTimelineSource` / `registerSummarySource`; `REPORT_KINDS` + `report-events` (print, PDF, save to documents, all audited); React-PDF `ReportDocument` with a vector QR (`PlatformInvoiceReport`); the 040 personal and clinic-wide rows; the 023 template types and placeholders.
- **Visit page:** `client/src/pages/Encounter.tsx`, `PANEL_ORDER` = history, complaint, findings, procedures, chart, skin, perio, plan, documents, summary. `VisitPanelBar` shows ticks and counts; `visitSteps.ts` gives the steps; findings are `encounters/findings/FindingRow.tsx`. The hub already has 11 tabs (`hubTabs.ts`).
- **Channels are text only** (`shared/channels/types.ts`). WhatsApp sends plain text or an approved template with text parameters; there are no PDF attachments.
- **The FHIR export has no MedicationRequest** (`clinical-exchange/fhir.ts`).

## 2. Owner decisions (★ = recommended)

| # | Decision | Options | ★ and why |
|---|---|---|---|
| D1 | When a prescription can be issued | A in-progress visit only · B also on the visit's own day after completion, by its provider · C any time ("late entry") | **B.** Doctors often write the Rx after *Complete visit*. This mirrors §9 rule 20 (follow-up stays editable) and keeps rule 9 for everything else. |
| D2 | Prescriber identity | A any provider · B provider **plus** `license_number` (issue refused without it) · C by role name | **B.** Saudi prescriptions carry the prescriber's identity and licence, and the field already exists. |
| D3 | Receptionist | A none · B `prescriptions:print`: issued prescriptions of today's visits only (print / send from the Today card) · C full read | **B.** Checkout is where the paper or WhatsApp is handed over. Drafts and clinical detail stay hidden. |
| D4 | Assistant | A read + print · B also prepare drafts | **A** in phase 1 (fewer rules). |
| D5 | Safety checks | A info only · B warnings; *high* ones need one click "Issue anyway" (optional reason, recorded) · C hard block on an allergy match | **B.** See §6. |
| D6 | Print | A patient's language only · B **bilingual**: Latin generic name + instructions in the patient's language. Paper A5, A4 as a setting | **B + A5.** The MOH requires scientific (generic) names (2017). Pharmacists read Latin names; patients read Arabic. |
| D7 | Send to patient | A drug lines in the message text · B link to a PDF / verification page (public route, H6) · C none in phase 1 | **A** now, **B** in phase 2. |
| D8 | Packaging | `core.prescriptions` (records, core) on every plan · higher plans only | **Every plan.** It is basic clinical work; prices stay an owner item. |
| D9 | Controlled drugs | A excluded: catalogue flag, not issuable here, with a hint to the national platform · B special form | **A.** The MOH moved narcotic and controlled prescriptions to a national e-platform. Dentistry rarely needs them. |
| D10 | "Send to linked pharmacy" | A phase 2 partner record, sent by WhatsApp / e-mail through the clinic's channels with the patient's consent · B partner API (e.g. Yodawy, Egypt) under contract (H7) · C national e-Rx | **A, then B on demand.** C is not open to private dental software as far as I could verify (§8). |
| D11 | Prescriptions per visit | one · several | **Several** (e.g. one cash and one insurance). |

## 3. Data model

Every row carries `organization_id` under forced RLS. Child tables get it from the 028 BEFORE INSERT trigger.

- **`drug_catalog_items`** is separate from `clinical_catalog_items`, because a drug needs about 20 fields of its own:
  - Search: `seed_key` (unique per org), `generic_name`, `generic_name_ar`, `brand_names[]`, `search_text`.
  - Product: `form` enum (tablet, capsule, suspension, syrup, mouthwash, gel, paste, ointment, cream, drops, lozenge, spray, injection, other); `strength` text ("250 mg/5 mL") with `strength_mg` and `per_ml` for dose maths; `route` (oral, oromucosal, topical, sublingual, other); `atc_code`; `national_code` (SFDA / EDA, phase 3).
  - Defaults: `default_dose` + `dose_unit`, `default_frequency`, `default_duration_days`, `default_instructions_en` / `_ar`.
  - Limits: `max_daily_mg_adult`, `paed_mg_per_kg_dose_min` / `_max`, `paed_max_mg_per_kg_day`, `paed_max_single_mg`, `min_age_years`.
  - Safety: `safety_classes[]` (penicillin, beta_lactam, macrolide, nitroimidazole, tetracycline, nsaid, azole…), `pregnancy` (avoid / caution / none), `controlled` (D9).
  - Status: `is_system`, `is_active`. Entries are deactivated, never deleted.
- **`prescriptions`:**
  - Links: `branch_id`, `patient_id`, `encounter_id` (required: "the same visit"), `prescriber_id`.
  - Number: RX-YYYY-NNNNN, yearly per organisation, given **at issue** (partial unique where the number is not null).
  - Status: draft / issued / cancelled, with `issued_at`, `cancelled_at` / `_by` / `cancel_reason` (3–300). `supersedes_id` supports *Correct* = cancel plus a new draft copy.
  - Coverage: `payment_route` (cash / insurance, defaulted from the file type) and `coverage_snapshot`.
  - Snapshots: `patient_age_years`, `weight_kg`, `allergies_snapshot[]`.
  - Other: `notes`, `print_language`, `verification_code` (8 characters, unique per org), and `safety_acknowledgements` JSON (the warnings shown plus `ack_reason`).
  - Indexes: (patient_id, issued_at desc) and (encounter_id).
- **`prescription_diagnoses`** (prescription_id, diagnosis_id): diagnosis-kind findings of the **same** encounter. The visit's primary confirmed diagnoses are pre-ticked. The ICD-10 codes print, because insurers' pharmacy claims ask for a diagnosis.
- **`prescription_items`:**
  - Drug: `position`, `drug_catalog_item_id` (optional; free text is allowed, as §9 rule 12 allows for findings), and a snapshot of the generic name (AR/EN), form, strength and route.
  - Dose: `dose` + `dose_unit`; `frequency` (once_daily, bid, tid, qid, q4h, q6h, q8h, q12h, at_bedtime, stat); `prn` + `prn_reason`; `duration_days`; `quantity` + unit (a computed default the doctor can edit); `mg_per_kg`.
  - Text: `instructions_en` / `_ar`, `substitution_allowed` (default true), `indication`.
- **`prescription_sets`** (favourites): `owner_user_id` (NULL = clinic-wide), name (AR/EN), `diagnosis_codes[]` (shown first for those ICD codes), `items` JSON (validated), `seed_key`, `is_active`, `position`, soft delete.
- **Phase 2 tables:**
  - `pharmacy_partners`: branch, name (AR/EN), WhatsApp / phone, e-mail, `accepts_cash`, `accepted_insurers[]`, `is_default`, `is_active`.
  - `prescription_deliveries`: prescription, patient or pharmacy, channel, `message_id`, `patient_consent_at` / `_by`, status.
  - `prescriptions.dispensed_at` / `_by_partner_id`.
- **Tenant tables:** all go in **DELETE** and are exported (clinical record and clinic configuration). Issued prescriptions are never deleted; drafts can be.

## 4. Screens and clicks (docs/rules.md §6a)

1. **Visit:** a new panel button **Prescription** (Pill icon), placed after *Services* in `PANEL_ORDER`. It shows a count of prescriptions and a tick once one is issued. It is not a summary warning, because many visits need no prescription.
2. **Panel layout:**
   - Diagnosis chips.
   - **Set chips**: sets matching the visit's diagnoses first, then personal sets, then clinic-wide ones.
   - A drug `Combobox` that shows the 10 most-used drugs on focus (as in 017).
   - Inline item rows prefilled from the catalogue (dose, frequency, days, quantity, and AR/EN instructions in the 040 `SuggestedTextarea`).
   - A warnings box.
   - Buttons: **Issue and print** (primary), *Save draft*, *Issue and send*.
3. **Click counts:** a set = panel (1) → chip (2) → *Issue and print* (3). One drug = panel (1) → pick from most-used (2) → issue (3). A high warning adds one click (*Issue anyway*).
4. **From a diagnosis:** a *Prescribe* action on each diagnosis `FindingRow` opens the panel with that diagnosis linked and its matching sets first.
5. **After the visit:** `VisitSummaryCard` shows "Prescription RX-… (n items) — Print". `NextStepsPanel` offers *Print prescription* and *Send to patient*. `VisitReport` lists the issued items.
6. **Hub (no 12th tab):**
   - The *Overview* card "Recent prescriptions" shows the last three, with *Print*, and *Repeat* when an open visit exists.
   - Timeline type `prescription`.
   - A strip / header chip "On course: Amoxicillin until 3 Nov" shows while the course lasts. It is read-only and never written into `current_medications`.
7. **Front desk (D3-B):** a "Prescription ready" chip with *Print* / *Send* on the Today card and `AppointmentDialog`, for today's completed visits.
8. **Admin:** `/admin/drugs` (search, add, edit, deactivate; seeded rows keep generic name, form, strength and route fixed) and `/admin/prescription-sets`. Personal sets come from *Save as my set*. Help topic `prescriptions`.

## 5. Server (the 038 pattern; Prisma only in repositories; validator and audit on every write)

- **`modules/drug-catalog`:** `GET /drug-catalog?q=` (most-used when q is empty), `POST`, `PUT /:id`, `POST /:id/activate|deactivate`. The seed goes through `registerSpecialtySeeder('dentistry', …)`, so dermatology can add its own list later.
- **`modules/prescription`:**
  - Visit routes: `GET|POST /encounters/:encounterId/prescriptions`, mounted before the encounter router as intake is.
  - Prescription routes: `GET|PUT|DELETE /prescriptions/:id` (PUT and DELETE on drafts only); `POST /:id/check` (each draft response also carries `warnings`); `POST /:id/issue {acknowledged[], ack_reason?}`, which answers 409 `prescription.warnings_unacknowledged`; `POST /:id/cancel {reason}`; `POST /:id/repeat {encounter_id}`; `POST /:id/send {channel}` through the message service.
  - Patient route: `GET /patients/:patientId/prescriptions`.
  - It reuses the encounter access scope (own records, plus the v1.29 hub continuity note). The number is taken inside the issue transaction, with compare-and-set on the status. Timeline and summary sources are registered; the summary key `prescriptions` is the active course.
- **`shared/prescription-safety.ts`:** pure functions, with a client mirror and a parity test against `tests/fixtures/prescription-safety-reference.json` (the billing-math / perio pattern).
  - Term maps on folded AR/EN text: allergy terms → drug class; conditions (pregnancy, lactation, CKD, liver, asthma, bleeding disorder, peptic ulcer, heart valve); medications (warfarin / DOACs, antiplatelets, methotrexate, lithium, ACEi / ARB / diuretics, statins).
  - Example rules: metronidazole or miconazole oral gel + warfarin = high; NSAID + anticoagulant / antiplatelet / CKD / ulcer / 3rd-trimester pregnancy = high; NSAID + asthma = caution; clarithromycin + simvastatin or atorvastatin = high; a tetracycline under 8 years or in pregnancy = high; paracetamol + liver disease = lower maximum; two drugs of one class = high; daily total above the adult maximum or a child's mg/kg out of range = high; heart valve → "consider prophylaxis per guideline" (info).
  - **All rule content needs a named clinician's review** (an owner item, as for the 038 catalogue).
- **`shared/dose.ts`:** `quantityFor`; `doseFromWeight` (mL rounded to 0.5, capped at the adult single dose). It has a client mirror and a fixture.
- **Registries:**
  - `config/permissions.ts`: resources `prescriptions` (read / write / print) and `drug_catalog` (write).
  - `config/modules.ts`: `mod('core.prescriptions','records','core',['prescriptions','drug_catalog'])`, with locale names.
  - `audit.registry.ts` entries.
  - `REPORT_KINDS += 'prescription'` (allowed with print or read).
  - Message type `prescription` with placeholders `prescription_number`, `prescription_lines`, `verify_code`, `doctor_name` (server, client mirror, fixture), and a seeded bilingual template.
  - The §20 matrix replay and the isolation, entitlement and architecture tests list every new route.
- **Migration `…_prescriptions`:** enums, 5 tables, forced RLS, child triggers, §19 indexes, a grants data step, and a plan data step adding `core.prescriptions` (D8). Plus `tenant-tables.ts` and `rls-check`.

## 6. Why the safety checks warn instead of block (D5)

- **The data are unreliable.** Allergies, conditions and medications are free text, may be stale, and have no "none known" state (C4-17). A block would fire on noise and still miss real cases.
- **Allergy labels are often wrong.** About 10 % of patients report a penicillin allergy, but fewer than 1 % are truly allergic (CDC). The prescriber must be able to decide.
- **Hard stops are overridden in practice.** Drug alerts are overridden 49–96 % of the time (van der Sijs 2006 review; 91 % in a 2009 study; 95 % in Bryant 2014). A doctor facing a block types the drug as free text, and then nothing is checked at all.
- **Warnings stay accountable.** Responsibility stays with the prescriber. The system records what it showed and what was acknowledged (snapshot + audit), which protects the clinic better than a block that gets bypassed.
- **What does block:** a controlled drug (D9), no items, an inactive or deceased patient, a prescriber who is not a provider or has no licence (D2), a visit outside D1, a deactivated catalogue entry.
- **Why the rule table is in-house:** NLM retired the free RxNav interaction API in January 2024. A licensed knowledge base (DrugBank, FDB) would be H7 and paid.

## 7. Print and send

- **`client/src/reports/PrescriptionReport.tsx`** (A5, light, right-to-left in Arabic, on `ReportDocument`):
  - Letterhead: logo, clinic name AR/EN, licence, branch address and phone.
  - "℞ Prescription / وصفة طبية", the RX number and the date.
  - Patient: name, file number, age, gender, ID / Iqama when set, and weight when the dose was weight-based.
  - An insurance box (insurer, member number, expiry).
  - ICD-10 diagnoses, and an allergies line ("Not recorded" when the list is empty).
  - Numbered items: generic name, form, strength; dose · frequency · duration · quantity; instructions in the patient's language.
  - Prescriber name, specialty and licence, with signature and stamp boxes.
  - A QR with the verification code.
  - A "CANCELLED" watermark when a cancelled prescription is reprinted.
- **Save to documents** uses category `prescription`. `ReportMenu` hard-codes `report` today, so it needs a category prop.
- **Send (D7-A):** through the message service: the patient's contact, the clinic's channels, Messages Send, a `messages` row and audit.
  - WhatsApp outside the 24-hour window needs an approved template, and getting it approved is an owner action.
  - Template parameters may not contain newlines, tabs or more than 4 spaces in a row (error 132018), so `prescription_lines` is one line joined with " ؛ ".
  - SMS allows 1,000 characters.
- **QR:**
  - Phase 1: the QR carries "RX-2026-00042 · code".
  - Phase 2: it becomes `https://<clinic host>/rx/<code>`, a public page that shows initials, date, drugs, prescriber and a status (valid / cancelled / dispensed), never the full name. That page needs a public route and a rate limit on the 034 tenant-host seam (H6).

## 8. Pharmacy integration: research and phases

- **Saudi Arabia (Wasfaty):** Wasfaty is an MOH programme run by NUPCO. It forwards prescriptions from **MOH facilities** to contracted community pharmacies for eligible public-sector patients. I found no route for private clinic software to submit to it.
- **Saudi Arabia (NPHIES):**
  - NPHIES (CHI) is the insurance exchange. Its FHIR Financial Services IG has claim types institutional, professional, **pharmacy**, oral and vision.
  - **The pharmacy files the pharmacy claim**, with days-supply on outpatient lines. Integrators publish NPHIES GTIN lists (Waseel).
  - So "insurance" from the clinic means **printing what the pharmacy's claim needs**: ICD-10 diagnosis, prescriber licence, insurer and member number, generic drug lines and days of supply. Phase 1 does this; claims stay out of scope (§23).
  - The MOH also has older e-Rx interoperability standards (UC0008 / IS0008 / IS0009, 2015). Controlled drugs run on a separate MOH national platform.
- **Egypt:** I found no national private-sector e-prescription network. The Egyptian Healthcare Authority partnered with **Yodawy**, whose e-prescription gateway (~2,000 e-Rx a day; 7+ insurers / HMOs; 2,500–3,000 pharmacies) handles insurance medication approval. A commercial partner API, not a state API, is the realistic insurance path.

| Phase | What | Needs | Lane |
|---|---|---|---|
| **1** | Prescribe in the visit, warnings, sets, repeat, child dosing, an A5 insurance-ready print, save to documents, send the text to the patient, QR with code | Spec amendment; clinical review of the drugs, sets and rules | 3 (H1), then built as Lane 2 |
| **2** | `pharmacy_partners` per branch; *Send to pharmacy* (cash / insurance) by WhatsApp / e-mail with the **patient's consent recorded**; public verification page where the pharmacy marks *Dispensed*; PDF link; FHIR MedicationRequest; "dispensed here" → a `medication` invoice line | §23 amendment (messaging only, no claims); a non-patient message recipient; an H6 public route | 3 (H1, H6) |
| **3** | A partner API (Yodawy-type, or a Saudi pharmacy chain / e-Rx aggregator) under contract; SFDA / EDA codes in the catalogue; NPHIES data only if a pharmacy-side partner needs it | Contract, credentials and secrets, a sandbox, a DPA / PDPL review | 3 (H7). Do not start without an owner-signed partner |

## 9. More suggestions for the clinic (ranked by value against effort)

| # | Suggestion | Value | Effort | Phase |
|---|---|---|---|---|
| 1 | Favourite sets per diagnosis (post-extraction, abscess, penicillin-allergic abscess, pericoronitis, dry socket, child post-extraction) | high | low | 1 |
| 2 | Repeat or reprint a previous prescription | high | low | 1 |
| 3 | A "no known allergies" state (`allergy_status` unknown / none_known / listed). It fixes C4-17 and makes the checks meaningful | high | low | 1 |
| 4 | Allergy, condition, medication and duplicate-class warnings (§6) | high | medium | 1 |
| 5 | Max-dose warning (adult daily; child mg/kg and single-dose cap) | high | low | 1 |
| 6 | Child dosing from the intake weight (020) and age, mL rounded and capped. AAPD editions differ, so a clinician reviews the table | high | medium | 1 |
| 7 | Standard Arabic instructions ("after food", "rinse 30 s, do not swallow", "complete the course") as 040 suggestions | high | low | 1 |
| 8 | Pregnancy / lactation as a structured, dated flag (today it is only a chronic-condition text) | med-high | low | 1 |
| 9 | An "on course" chip until the course ends | medium | low | 1 |
| 10 | An antibiotic-stewardship report (antibiotic prescriptions per 100 visits per doctor). SDCEP and CGDent prefer phenoxymethylpenicillin, with antibiotics only as an adjunct to drainage | medium | low | 2 |
| 11 | A course-end check-in message, as a follow-up source | low-med | low | 2 |
| 12 | A verification QR page where the pharmacy marks the prescription dispensed | medium | medium | 2 |
| 13 | "Dispensed in clinic" → a medication invoice line (the existing `line_kind`, `medication_copay_pct`) | medium | medium (near H4) | 2 |
| 14 | FHIR MedicationRequest in the clinical export | low | low | 2 |
| 15 | A licensed drug-interaction knowledge base | medium | high (H7, paid) | 3 |
| 16 | Controlled drugs | — | — | excluded (D9) |

## 10. Spec amendment outline (the next free version after 045's v1.43)

- **§9 *Prescription Amendment*, rules RX1–RX14:**
  - RX1 entities.
  - RX2 draft and issue in a visit (D1).
  - RX3 diagnosis links (same encounter, diagnosis kind).
  - RX4 the prescriber is the signed-in provider with a licence (D2).
  - RX5 numbering at issue, yearly per organisation.
  - RX6 issued prescriptions are immutable: cancel with a reason; correct = cancel + copy.
  - RX7 snapshots.
  - RX8 safety rules, severities and acknowledgement (D5).
  - RX9 controlled drugs (D9).
  - RX10 dose maths and child dosing.
  - RX11 the catalogue (seeded insert-only per specialty, never deleted).
  - RX12 sets (personal / clinic-wide).
  - RX13 print content and languages (D6).
  - RX14 send to the patient (D7).
- **Other sections:**
  - **§7:** `allergy_status`, the pregnancy / lactation flag, the hub Overview card, timeline type, "on course" chip and summary key.
  - **§13:** template type `prescription` with 4 placeholders.
  - **§16:** report kind `prescription`; saved prints in category `prescription`.
  - **§19:** 5 tables and their indexes.
  - **§25:** the L-rules export / delete classes, and module `core.prescriptions` under P31.
- **§20 rows:**

| Resource : action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| Prescriptions : Read | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Prescriptions : Write (draft, issue, cancel, repeat, personal sets) | ✅* | ✅* | ✅ | ❌ | ❌ | ❌ |
| Prescriptions : Print (issued only; print / send) | ✅ | ✅ | ✅ | ✅ | ✅ today's visits (D3) | ❌ |
| Drug Catalog : Write (catalogue + clinic-wide sets) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

\* Issuing also needs `is_provider` and a licence. Sending also needs Messages Send.

- **§21 edge cases:**
  - A visit is cancelled with a draft: drafts are deleted; an issued prescription stays and is flagged.
  - A diagnosis is removed after linking: the link goes, the snapshot code stays.
  - Catalogue edits never change issued items.
  - The patient is inactive or deceased.
  - The weight is older than 30 days: warning.
  - Coverage has expired on the insurance route: warning, cash suggested.
  - An Admin reopens the visit.
  - Two tabs issue at once: compare-and-set.
  - Support sessions: writes refused.
  - Module not entitled: read only, writes 403.
- **§22:** a critical-path step "issue and print a prescription". **§23:** pharmacy *messaging* moves in (phase 2); claims, national e-Rx and controlled drugs stay out.

## 11. Lane and size

- **Lane 3:** H1; phase 2 adds H6; phase 3 adds H7. The owner signs off on the clinical content.
- **Phase 1:** about 95–110 files and 9–10k added lines, about 5k of them source. For comparison, 038 dermatology was 97 files and 8.3k lines (4.3k source). Split it into two features:
  - **1a "prescriptions core"** (~70 files / 6.5k): catalogue and seed, prescription, links, numbering, safety, print, visit panel, `FindingRow` action, admin catalogue.
  - **1b "prescribing speed"** (~35 files / 3k): sets, repeat, child dosing, send, the Today chip, hub card and chip, `allergy_status`, the pregnancy flag.
- **Phase 2:** about 45 files / 3.5k lines.
- **Phase 3:** not sized until a partner exists.

## 12. Ordered task list

1. **Owner:** answer D1–D11. Name a clinician to review the drugs, sets and rule table (SDCEP, the CGDent synopsis, AAPD *Useful Medications*, Saudi MOH dental guidance). Confirm the Saudi and Egyptian print fields. Get Meta's approval for the template.
2. `/speckit-specify` with the §10 amendment, then clarify, plan, tasks and analyze.
3. Migration and schema (5 tables, RLS, triggers, indexes, grants step, plan step), `tenant-tables.ts`, `rls-check`.
4. `shared/prescription-safety.ts` and `shared/dose.ts` with the fixture and client mirrors (tests first).
5. The `drug-catalog` module and its dentistry seed: about 30 entries, none controlled.
   - Antibiotics: amoxicillin capsules / suspension, amoxicillin-clavulanate tablet / suspension, phenoxymethylpenicillin, clindamycin, metronidazole tablet / suspension, azithromycin, clarithromycin, cefalexin.
   - Pain relief: ibuprofen tablet / suspension, paracetamol tablet / suspension, diclofenac potassium, naproxen.
   - Mouth: chlorhexidine 0.12 / 0.2 %, benzydamine, miconazole oral gel, nystatin, triamcinolone oral paste, lidocaine 2 % gel, NaF 5000 ppm.
   - Systemic antifungal / antiviral: fluconazole, aciclovir.
6. The `prescription` module: draft, issue, cancel, repeat, numbering, links, snapshots, scope, audit, timeline and summary.
7. Sets, plus the seeded clinic-wide sets (after review).
8. Permissions, module, entitlement, report kind, message type and template. §20 replay, isolation, entitlement and architecture tests.
9. Client:
   - API helpers.
   - `components/prescriptions/*`: Panel, ItemRow, DrugCombobox, SetChips, SafetyWarnings, Issue / Cancel / Send dialogs, RecentPrescriptionsCard, OnCourseChip.
   - The visit panel, *Prescribe* on `FindingRow`, the summary, next steps and `VisitReport`.
   - `PrescriptionReport` and the `ReportMenu` category.
   - The hub card, timeline and the Today chip.
   - Admin pages, help topic, en / ar keys.
10. e2e: a doctor prescribes from a set, acknowledges a warning and prints; a receptionist sends. Plus an Arabic print check.
11. Docs: status-report, phases.md, the CLAUDE.md `# NNN` block, user stories, todo-later (review, template, pricing).
12. Phase 2 goes to the owner as a new Lane 3 notice.

## 13. Phase 1a — what was decided while building (2026-10-28)

All three are **draft clinical content pending the named clinician's review** (`docs/todo-later.md` *053*); the global
flag `core.prescriptions` can keep the module off until then.

- **R1 — Seed list.** `server/src/modules/drug-catalog/drug-catalog.seed.ts`, 30 entries, each `seed_key`
  `dental:<slug>`, none controlled: 12 antibiotics (the ten of §12 step 5 with both amoxicillin and metronidazole forms,
  plus doxycycline 100 mg), 6 pain relief (ibuprofen and paracetamol tablet / suspension, diclofenac potassium,
  naproxen), 9 mouth (chlorhexidine 0.12 % / 0.2 % / 1 % gel, benzydamine, miconazole oral gel, nystatin, triamcinolone
  oral paste, lidocaine 2 % gel, NaF 5000 ppm) and 3 antiviral / antifungal (aciclovir cream and tablet, fluconazole).
  Each carries an ATC code, default regimen and bilingual directions, an adult daily maximum where it applies (e.g.
  ibuprofen 2,400 mg, paracetamol 4,000 mg, doxycycline 200 mg), a minimum age where one applies, the pregnancy advice and
  the safety classes; the paediatric mg/kg columns are stored for 1b. Sources for review: SDCEP *Drug Prescribing for
  Dentistry*, the CGDent antimicrobial synopsis, AAPD *Useful Medications*. The seeder runs once per clinic holding any
  dental slug (`DENTAL_SPECIALTY_SLUGS`), insert-only by `seed_key`.
- **R2 — Rule table.** `server/src/shared/prescription-safety.ts` (`SAFETY_CLASSES` 15, `ALLERGY_GROUPS` with the
  penicillin → cephalosporin cross caution, folded Arabic / English `CONDITION_TERMS` and `MEDICATION_TERMS`,
  `INTERACTIONS`, `CONDITION_RULES`, `DUPLICATE_CLASSES`) — exactly the examples of §28 RX9, plus lithium +
  metronidazole (caution) and erythromycin with a statin (high). Every rule has a fixture case
  (`server/tests/fixtures/prescription-safety-reference.json`). Pregnancy and breastfeeding are read from the
  chronic-condition text until 1b adds the dated flag. Warning keys are stable (`<rule>[:<position>[:<class>]]`), so an
  acknowledgement names exactly what was shown.
- **R3 — Print fields.** A5 (A4 by setting): letterhead with the clinic's licence (`organizations.license_number`), the
  branch address and phone; number, date, the patient (name, file number, age, gender, national ID when set); the
  insurance box on the insurance route; ICD-10 diagnoses; the allergies line; numbered lines; notes; prescriber name,
  specialty and licence with signature and stamp boxes; a QR of "RX-… · code". Open questions for the clinician: whether
  Saudi MOH / SCFHS or the Egyptian syndicate require a validity period, a prescriber national ID or a pharmacy box —
  the layout has room for one more line in the footer.

## Sources

- Wasfaty: https://www.moh.gov.sa/en/ministry/mediacenter/news/pages/news-2021-12-29-001.aspx · https://moh.gov.sa/en/Ministry/Partnerships/Pages/private-sector.aspx · https://www.mdpi.com/2227-9032/13/8/946/htm
- NPHIES IG: https://portal.nphies.sa/ig/ · https://portal.nphies.sa/ig/usecase-claims.html · GTIN list: https://support.waseel.com/en/support/solutions/articles/47001277044-nphies-gtin-codes
- MOH e-Rx standard UC0008: https://www.moh.gov.sa/en/Ministry/ehealthstd/Documents/eHealth%20Standards%20Files/Medication%201/UC0008%20Saudi%20eHealth%20Medication%20Interoperability%20Use%20Case%20v1.0.pdf
- MOH generic names: https://www.moh.gov.sa/en/ministry/mediacenter/news/pages/news-2017-07-29-001.aspx · Controlled e-platform: https://alriyadhdaily.com/article/068ec211b8924a91a36ea32016d72092
- Yodawy: https://en.amwalalghad.com/?p=188919 · https://www.wamda.com/2023/02/yodawy-raises-16-million-initial-close-series-b-round
- Alert overrides: https://pmc.ncbi.nlm.nih.gov/articles/PMC1447540 · https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7400042/ · https://www.doi.org/10.4338/ACI-2013-12-RA-0103
- CDC penicillin: https://www.cdc.gov/antibiotic-use/media/images/mp4s/Penicillin-Allergy-Video-Text-Alt.txt
- RxNav retired: https://www.lhncbc.nlm.nih.gov/RxNav/news/news.html · https://blog.drugbank.com/nih-discontinues-their-drug-interaction-api/
- Dental prescribing: https://www.sdcep.org.uk/published-guidance/drug-prescribing/ · https://cgdent.uk/wp-content/uploads/securepdfs/2022/11/Antimicrobial-Prescribing-in-Dentistry-chairside-synopsis-version-1.0.pdf · https://www.aapd.org/globalassets/media/policies_guidelines/r_usefulmeds.pdf
- WhatsApp error 132018: https://help.datacrazy.io/en/articles/10670783-error-132018-invalid-parameters-in-template-whats-app-api · https://live.docs.dev.twilio.com/docs/whatsapp/tutorial/message-template-approvals-statuses.md
