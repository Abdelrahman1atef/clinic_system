# Feature Specification: Compact diagnosis workspace

**Feature Branch**: `064-compact-diagnosis`  
**Created**: 2026-11-03  
**Status**: Planned; the MVP amendment (v1.63.10) is applied; implementation and red/green verification pending  
**Scope**: One existing visit screen, displaying existing patient, coverage and intake records (client), plus the required-entries rule (User Story 4: one setting, one server check).

## Source and owner decision

Implements MVP §7 rules 12–13 (patient photo/fallback and coverage), §9 rules 10, 14, 16–19 (visit workspace,
drafts, clinical findings and intake), §12 rule 16 (coverage versus cash billing), §20 existing permissions;
extends the Phase 6 doctor's visit flow item (051) in `phases.md` with a more compact presentation.

Owner request 2026-11-02: patient and visit cards first, a gender figure without a patient photo, coverage type
and insurance-policy details, compact vitals, complaint beside symptoms/signs and diagnosis, notes below, fewer
duplicated values. Owner clarification 2026-11-03, verbatim: «اتفاق خصم للشركة».

This clarification means the existing `discount` coverage. No fourth `FileType`, corporate payer, employer field,
contract management, subscription, payment responsibility or billing calculation is introduced. The existing data
does not identify whether a discount was negotiated with a company; do not label every discount a company agreement.
Show the recorded Discount/Cash with discount label and percentage. Identifying individual companies is outside
this request's implementation scope and would need its own decision and data design.

The prior handoff treated company subscription as an undefined new type. That concern is resolved. MVP §9 rule 16's
presentation text still needs the layout amendment below before implementation. Its business rules stay unchanged.

## User Scenarios & Testing

### User Story 1 — Recognize the patient and visit once (P1)

**EN:** As a clinician, I see the patient's identity and photo or gender figure beside this visit's details, with
clinical alerts still visible and no repeated identity or appointment information.

**AR:** بصفتي طبيبًا، أرى بيانات المريض وصورته أو الأيقونة الموافقة لجنسه بجانب بيانات الزيارة، مع بقاء التنبيهات
الطبية واضحة ودون تكرار بيانات الهوية والموعد.

**Independent test:** Open an in-progress visit; inspect the patient/visit cards and the retained clinical alerts.

1. A stored photo is shown through the existing authorized image loader. Without a readable photo, male/female
   patients show the existing matching figure; other/unknown genders show initials.
2. Name, file number, phone, age and gender appear in the patient card once; the name still opens the patient hub.
3. Date, provider, appointment, consultation/follow-up category and existing visit actions remain available. The
   consultation/follow-up category is separately labelled from the financial file type.
4. Allergies, chronic conditions, medicines, medical notes, no-show flag, incomplete-patient marker, active medication
   courses and the read-only notice remain available. Removing duplication must not remove clinical context.

### User Story 2 — Read existing coverage and policy details (P1)

**EN:** As a permitted clinician, I see the recorded cash, discount or insurance file type and can open the policy
details in one click without leaving the visit.

**AR:** بصفتي طبيبًا لديه صلاحية الاطلاع، أرى نوع الملف المسجل: نقدي أو خصم أو تأمين، وأفتح تفاصيل البوليصة بضغطة
واحدة دون مغادرة الزيارة. اتفاق خصم الشركة يستخدم نوع الخصم الموجود.

**Independent test:** Render the visit with each coverage response, then open and close the insurance details.

1. A successful coverage read returning null means Cash; `discount` shows the existing discount label and percentage;
   insurance shows its company and recorded status. A failed or forbidden read never implies Cash.
2. Insurance details show the recorded company, class, policy name/number, member number, expiry, copay and medicine
   copay where present, in a read-only kit Modal. Expired coverage remains inspectable with its warning.
3. Without Patients Read, do not request extra patient/photo/coverage data or offer the policy action. Retain the
   identity and gender already authorized through Encounters Read.
4. A current patient coverage is not proof that this visit was billed through insurance. Keep existing invoice/bill
   state and explicit cash billing visible in their existing authorized locations; never recalculate or relabel them.

### User Story 3 — Record the consultation with less scrolling (P1)

**EN:** As a clinician, I read compact vital signs below the cards, record complaint, symptoms/signs and diagnosis
beside each other on a wide screen, then add clinical and examination notes below them.

**AR:** بصفتي طبيبًا، أقرأ القياسات الحيوية بصورة مختصرة أسفل البطاقات، ثم أسجل الشكوى والأعراض والعلامات والتشخيص
بجوار بعضها على الشاشة الواسعة، والملاحظات السريرية وملاحظات الفحص أسفلها.

**Independent test:** Check document order, record/edit action, assistant restrictions and unsaved drafts across panels.

1. One intake reader/editor remains. Recorded values retain labels, units and BMI; notes and recorder/update details
   remain reachable through a compact details disclosure. No duplicate intake summary in the header strip.
2. Complaint, Signs and symptoms, Diagnosis form three columns at the existing large breakpoint. Notes follow as a
   separate row, with the clinical/examination fields side by side when space permits and one existing Save notes.
3. At 390 px, everything stacks in this reading order without horizontal overflow; at 1366 px, the three consultation
   columns are visible. Both themes and Arabic/English remain readable.
4. Assistants retain symptoms/signs and intake permissions only; completed/cancelled visits retain current controls.
   Panel and language changes preserve typed text and the existing stale-write/reload behavior.

### User Story 4 — No service before the consultation is recorded (P1, owner decision 2026-11-05)

**EN:** As the Owner, I can require that a visit has its chief complaint, a sign or symptom and a diagnosis before any service is recorded on it. The requirement is off unless I turn it on.

**AR:** بصفتي المالك، أستطيع اشتراط تسجيل الشكوى والأعراض أو العلامات والتشخيص في الزيارة قبل تسجيل أي خدمة عليها، وهذا الشرط غير مفعّل ما لم أفعّله.

**Independent test:** With the setting on, add a service to a visit with, in turn, nothing recorded, only a complaint, a complaint and a sign, and all three; read the Services section's message.

1. A new setting `Organization.services_need_record` (default false, Owner only, a sibling of `services_need_diagnosis` which stays on in every clinic) gates the creation of a procedure.
2. The server refuses a new procedure (one or one per tooth) with a 400 validation error, one field failure per missing part (`chief_complaint`, `signs_symptoms`, `diagnosis`); nothing is saved. A routine visit records the seeded sign *No signs or symptoms* (planner decision 2026-11-06).
3. `GET /encounters/:id` carries `services_need_record` and `missing_for_services`; the Services section disables *Add service*, lists the missing parts and links to *Diagnosis*.
4. Edits, cancels, revives and removing a sign or symptom after the fact are not gated; services recorded earlier stay; no override per visit.

## Functional Requirements

- **FR-001**: Consolidate duplicate identity, appointment, category and vital-sign display while retaining alerts.
- **FR-002**: Reuse `ImageAvatar` and the existing image loader; prefer the stored photo with gender/initial fallback.
- **FR-003**: Display recorded cash/discount/insurance coverage separately from consultation/follow-up category.
- **FR-004**: Map the owner's company discount to existing `discount`; create no corporate state or field.
- **FR-005**: Load extra patient/coverage data only with existing Patients Read; distinguish loading, failure and null.
- **FR-006**: Offer a read-only insurance-policy Modal from the visit card, preserving status and missing-field handling.
- **FR-007**: Keep one compact intake card immediately below the context cards; preserve all intake data/actions.
- **FR-008**: Lay out complaint, symptoms/signs and diagnosis in one desktop row, notes beneath, mobile stacked.
- **FR-009**: Preserve clinical alerts, active courses, notices, draft guards, panel addresses and stale-write controls.
- **FR-010**: Use existing kit components, design tokens and bilingual keys; any necessary new keys ship in EN and AR.
- **FR-011**: Do not change billing, permissions, dependencies or production configuration. (User Story 4 adds one boolean column and one field on the visit read; no route and no permission.)
- **FR-012**: With `services_need_record` on, refuse a new procedure until the visit has a non-blank chief complaint, a live sign or symptom and a live diagnosis finding; name what is missing (MVP §9 rule 31).
- **FR-013**: `services_need_record` is off for every existing clinic and for new ones; the Owner turns it on in clinic settings beside *Services need a diagnosis*.
- **FR-014**: Compute the missing parts in one server function used by both the write and the visit read; the client only displays them.

## Edge Cases

- Missing or unreadable photo; male/female/other/unknown gender; long bilingual names and phone/file numbers.
- Null versus failed/loading coverage; missing Patients Read; insurance expiring/expired or insurer now inactive.
- Discount 0% or 100%, without inferring a company name or contract from the percentage.
- Insurance file with a visit deliberately billed as cash; multiple/supplementary invoices.
- No intake, intake containing only a note, partially recorded measurements and missing BMI inputs.
- Long clinical alerts, notes and finding names; no findings; assistant-only access; cancelled/completed visits.
- Route changes while extra reads are in flight; panel/language changes with unsaved notes; stale visit revision.

## Success Criteria

- **SC-001**: The patient identity, appointment and vitals are not repeated in an extra strip on Diagnosis.
- **SC-002**: Policy inspection is one click to open and one click to close; it sends no write request.
- **SC-003**: At 1366 px, complaint, symptoms/signs and diagnosis are side by side, with notes below.
- **SC-004**: At 390 px there is no page-level horizontal overflow in Arabic/English or light/dark themes.
- **SC-005**: Existing permission, clinical-context, draft-preservation and stale-write tests remain green alongside
  new photo/coverage/layout tests; full client gate passes before merge.

## Proposed MVP presentation amendment

In §9 rule 16, retain the existing section navigation and business rules. Clarify that the top cards contain the
patient photo/fallback and identity beside visit details; financial file type is the existing §7 coverage type,
separate from consultation/follow-up category. Within Diagnosis, compact intake follows the cards; complaint,
symptoms/signs and diagnoses share a desktop row, followed by notes. Consolidate repeated strip values while keeping
clinical alerts, active courses and read-only notices visible. No §20 or §12 change is required.

**Applied 2026-11-06** as MVP v1.63.10 (§9 rules 16 and 31, §5, §21 Encounter 15–20); the overlapping branch `063-clinic-einvoicing` has merged.
