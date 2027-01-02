/**
 * Which API resources the audit middleware knows about (spec §17 "middleware that automatically
 * captures"). Later modules append their resource here — nothing else is needed to be audited.
 */
export interface AuditedResource {
  /** First path segment after /api/v1 (kebab-case plural, App. A). */
  route: string;
  /** Stored as `entity_type` (singular). */
  entityType: string;
  /** Prisma delegate used to snapshot the record before an update/delete. */
  model:
    | 'organization' | 'branch' | 'user' | 'role' | 'patient' | 'room' | 'workingHours' | 'holiday' | 'appointment'
    | 'waitlistEntry' | 'encounter' | 'diagnosis' | 'procedure' | 'dentalChart' | 'toothRecord' | 'toothCondition'
    | 'treatmentPlan' | 'treatmentPhase' | 'plannedProcedure' | 'document' | 'clinicalCatalogItem' | 'perioExam' | 'insuranceCompany'
    | 'microbiologySample' | 'service' | 'serviceCategory' | 'invoice' | 'invoiceItem' | 'payment' | 'creditNote' | 'insurerPayment'
    | 'messageTemplate' | 'savedSegment' | 'campaign' | 'dermLesion' | 'dermBiopsy' | 'dermPhotoConsent' | 'textSuggestion'
    | 'prescription' | 'drugCatalogItem' | 'prescriptionSet' | 'additionalCostRequest' | 'cashCount' | 'cashDisbursement' | 'visitDocument' | 'careEpisode' | 'careFinancialRequest' | 'department' | 'clinicDevice' | 'devicePairingCode';
  /** Relations to load into the snapshot so the diff sees what the API payload exposes. */
  include?: Record<string, unknown>;
  /** Spec §17: single-record reads of sensitive data (patient records, financial data) are recorded. */
  sensitiveRead: boolean;
  /** 011 research R11: parent-scoped sub-route -> route, consulted before the global lookup
   * (e.g. `treatment-plans/:id/phases` creates a `treatment_phase`, not a `treatment_plan` update). */
  nested?: Record<string, string>;
  /** 012-documents research R9: sub-paths under GET /:id that count as a sensitive read (e.g. `download`) — recorded as a read of
   * the record even when single-record reads of the resource are not (022: an insurer's receivables). */
  readSubs?: string[];
  /** 012-documents research R9: DELETE on this resource archives (soft-deletes); take a before-snapshot and diff. */
  softDelete?: boolean;
  /** 022: DELETE removes the row; take a before-snapshot and keep every field of it in the entry (`before` → `null`). */
  hardDelete?: boolean;
  /** 013 K1: collection sub-paths that are reads sent as POST (e.g. `POST /patients/search`) — never recorded. */
  unaudited?: string[];
  /** 020 research R6: sub-paths under /:id whose writes are recorded by their own service (it knows the before and
   * after values) — the middleware skips them instead of recording an update of the parent with an empty diff. */
  selfAudited?: string[];
}

export const AUDITED_RESOURCES: readonly AuditedResource[] = [
  // 079 WP-04 T132-01 (multi-device): the list of admitted machines is a plain read. Minting and joining are recorded by their own service,
  // inside the transaction that writes the row, because the actor of each is not the caller of the route (the mint's actor is the Owner, the
  // join's is the code's minter) and the entity is the row that transaction creates. Both are listed in unresolved-routes.json with that reason.
  { route: 'devices', entityType: 'clinic_device', model: 'clinicDevice', sensitiveRead: false },
  { route: 'care-episodes', entityType: 'care_episode', model: 'careEpisode', sensitiveRead: false },
  { route: 'organizations', entityType: 'organization', model: 'organization', sensitiveRead: false },
  // 044 (§8 rule 26): hall-screen links are recorded by their service — the key must never reach the log.
  // 079 WP-12 T079-01: the branch's specialty set is recorded by the specialty service as `branch_specialty` - it knows the
  // before and after sets, which the middleware's branch snapshot would not.
  { route: 'branches', entityType: 'branch', model: 'branch', sensitiveRead: false, selfAudited: ['displays', 'specialties'] },
  // 079 WP-12 T080-01: a department is its own record, so the middleware snapshots it for update and delete. Its member and
  // service joins are recorded by the department service, which knows the before and after of the join.
  { route: 'departments', entityType: 'department', model: 'department', sensitiveRead: false, selfAudited: ['members', 'services'] },
  {
    route: 'users',
    entityType: 'user',
    model: 'user',
    include: { user_roles: { select: { role: { select: { id: true, name: true, slug: true } } } } },
    sensitiveRead: false,
    // 028 (MVP v1.23 §6 rule 22, §17 rule 9): POST /users/:id/factor/reset is recorded by the factor service as an `update`
    // of the user (no secret, no code in the entry); the self-service `/users/me/factor*` routes and `/auth/factor/*`
    // lie outside the middleware's resource paths and are recorded by the same service.
    selfAudited: ['factor', 'invitation'],
    // 031 (§6 rule 25): POST /users/invitations is recorded by the user service as a `create` of the user (description
    // `invite`), POST /users/:id/invitation as an `update` (`invite_resend`); accepting on the public router is
    // `invite_accept` (auth.service signInAfterPasswordSet).
    unaudited: ['invitations'],
  },
  {
    route: 'roles',
    entityType: 'role',
    model: 'role',
    include: { role_permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } } },
    sensitiveRead: false,
  },
  // 021 US19: PUT /:id/coverage is recorded by the coverage service — a `patient_coverage` create for the new row and
  // an update of the one it replaced — not as an update of the patient.
  // 021 US14 (clinical_exchange): clinical-export is a read recorded by the export service itself; clinical-imports
  // (preview) is recorded by the import service as a `clinical_import` create.
  // 022 (§17 financial data): what the patient owes (`/balance`, `/outstanding`) and their credit notes are a read of the patient.
  // 023 (R7): PUT /:id/consent is recorded by the consent service as a `marketing_consent` update (entity id = the patient).
  {
    route: 'patients',
    entityType: 'patient',
    model: 'patient',
    sensitiveRead: true,
    unaudited: ['search'],
    selfAudited: ['coverage', 'clinical-export', 'clinical-imports', 'consent'],
    // Audit 2026-10-19 (A3-3, spec §17): the hub reads the patient through `/summary` (the record plus its clinical
    // parts), so opening a patient's file is recorded like `GET /patients/:id`.
    // 053 (MVP v1.51 §28): the patient's prescriptions list is a read of the patient too.
    readSubs: ['balance', 'outstanding', 'credit-notes', 'statement', 'summary', 'skin', 'prescriptions', 'visit-documents'],
    // 038 (MVP v1.34 §27.4): POST /:id/lesions and /:id/photo-consents create a dermatology lesion / photo consent;
    // GET /:id/skin (the skin record) is a read of the patient.
    nested: { lesions: 'derm-lesions', 'photo-consents': 'derm-photo-consents' },
  },
  { route: 'rooms', entityType: 'room', model: 'room', sensitiveRead: false },
  { route: 'working-hours', entityType: 'working_hours', model: 'workingHours', sensitiveRead: false },
  { route: 'holidays', entityType: 'holiday', model: 'holiday', sensitiveRead: false },
  // 020: PUT /:id/intake is recorded by the intake service as a `visit_intake` create / update (and its
  // appointment-side read as a `visit_intake` read); reading the intake in a visit is a sensitive read of that visit.
  // 037 (MVP v1.33 §12 rule 28): POST /:id/invoice — the check-in invoice — is recorded by the invoice service.
  // Owner 2026-10-23 (MVP v1.37 §8 rule 23): POST /walk-in records its own create + check-in entries.
  // 046 (MVP v1.44 §8 rule 30): the bulk reschedule records each appointment it moves or cancels itself.
  { route: 'appointments', entityType: 'appointment', model: 'appointment', sensitiveRead: false, selfAudited: ['intake', 'invoice'], unaudited: ['walk-in', 'bulk-reschedule'] },
  { route: 'waitlist', entityType: 'waitlist_entry', model: 'waitlistEntry', sensitiveRead: false },
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): POST /:id/no-charge (a waiver) is the generic update of the visit — the no-charge
  // columns before and after, note included; a reason billing sets or clears on completion is in the completion's own update entry
  // (the completion response carries the columns as they now stand).
  // 052 (MVP v1.50 §12 rule 38): POST /:id/bill (*Send bill*) is recorded by the invoice service — the draft's create (with its route)
  // or update (header and lines before and after), or a read of the invoice it answers with; never an update of the visit.
  // 053 (MVP v1.51 §28): POST /:id/prescriptions creates a `prescription` (nested); the visit's list is not recorded.
  {
    route: 'encounters', entityType: 'encounter', model: 'encounter', sensitiveRead: true, readSubs: ['intake'], selfAudited: ['intake', 'invoice', 'bill', 'no-charge'],
    nested: { prescriptions: 'prescriptions', 'visit-documents': 'visit-documents' },
  },
  { route: 'diagnoses', entityType: 'diagnosis', model: 'diagnosis', include: { catalog_item: { select: { dental_condition: true, tooth_status: true } } }, sensitiveRead: false },
  // 038: PUT /:id/derm-settings is recorded by the dermatology service as a `derm_procedure_settings` create / update.
  // v1.63.8: POST /:id/return-requests is recorded by the invoice return service as a `procedure_return_request` (never as a procedure write).
  { route: 'procedures', entityType: 'procedure', model: 'procedure', sensitiveRead: false, selfAudited: ['derm-settings', 'return-requests', 'remove'] },
  { route: 'dental-chart', entityType: 'dental_chart', model: 'dentalChart', sensitiveRead: false },
  { route: 'dental-charts', entityType: 'dental_chart', model: 'dentalChart', sensitiveRead: false },
  { route: 'teeth', entityType: 'tooth_record', model: 'toothRecord', sensitiveRead: false },
  { route: 'conditions', entityType: 'tooth_condition', model: 'toothCondition', sensitiveRead: false },
  { route: 'tooth-conditions', entityType: 'tooth_condition', model: 'toothCondition', sensitiveRead: false },
  {
    route: 'treatment-plans',
    entityType: 'treatment_plan',
    model: 'treatmentPlan',
    sensitiveRead: true, // spec §17 / constitution VII — patient record carrying financial data
    nested: { phases: 'treatment-phases', amend: 'treatment-plans' },
    // 022: GET /:id/invoices (billed / paid / remaining) is a read of the plan; POST /:id/invoices is recorded by the invoice
    // service as the `invoice` create (the middleware would record it a second time).
    readSubs: ['invoices'],
    // 058: POST /:id/additional-costs is recorded by the additional-cost service as the request's create (with the actor).
    selfAudited: ['invoices', 'additional-costs'],
  },
  // 058 (MVP v1.58 AU-001): consent, decision and withdrawal are recorded by their service - the recorder and the consenter are separate facts.
  { route: 'additional-costs', entityType: 'additional_cost_request', model: 'additionalCostRequest', sensitiveRead: false, selfAudited: ['consent', 'decision', 'withdraw'] },
  {
    route: 'treatment-phases',
    entityType: 'treatment_phase',
    model: 'treatmentPhase',
    sensitiveRead: false,
    nested: { procedures: 'planned-procedures' },
  },
  { route: 'planned-procedures', entityType: 'planned_procedure', model: 'plannedProcedure', sensitiveRead: false },
  {
    route: 'documents',
    entityType: 'document',
    model: 'document',
    sensitiveRead: true,
    readSubs: ['download'],
    softDelete: true,
  },
  // 019: start = create (nested under /patients/:id), complete / reopen = update with a before-snapshot (the old summary
  // stays in the trail), DELETE = soft delete; the 5-segment tooth PUT is recorded by the service.
  // 021 US10 (R21): POST/DELETE /:id/copy touch nested readings only (an empty top-level diff), so the service
  // records its own audit entry, same as the tooth PUT.
  { route: 'perio-exams', entityType: 'perio_exam', model: 'perioExam', sensitiveRead: true, softDelete: true, selfAudited: ['copy', 'assessment'] },
  // 021 US15 (FR-096): microbiology samples, nested under /patients/:id for create/list, standalone for read/update/
  // delete; DELETE soft-deletes (service sets deleted_at).
  { route: 'microbiology-samples', entityType: 'microbiology_sample', model: 'microbiologySample', sensitiveRead: true, softDelete: true },
  // 038 (MVP v1.34 §27): a lesion is a sensitive read; POST /:id/biopsies creates a biopsy; observations and photographs
  // are recorded by the dermatology service (with the document they create); biopsy and consent actions are updates.
  { route: 'derm-lesions', entityType: 'derm_lesion', model: 'dermLesion', sensitiveRead: true, softDelete: true, nested: { biopsies: 'derm-biopsies' }, selfAudited: ['observations', 'photos'] },
  { route: 'derm-biopsies', entityType: 'derm_biopsy', model: 'dermBiopsy', sensitiveRead: false },
  { route: 'derm-photo-consents', entityType: 'derm_photo_consent', model: 'dermPhotoConsent', sensitiveRead: false },
  // 017: POST /:id/deactivate|activate count as an update of the entry (generic sub-route rule).
  { route: 'clinical-catalog', entityType: 'clinical_catalog_item', model: 'clinicalCatalogItem', sensitiveRead: false, selfAudited: ['content-updates'] },
  // 053 (MVP v1.51 §28 RX7–RX10, §17): a prescription is a sensitive read; PUT (a draft's lines and links, in the snapshot),
  // issue (number, snapshots, the warnings shown and acknowledged with the reason), cancel and correct are updates with a
  // before-snapshot; DELETE discards a draft (soft). *Correct*'s new draft and the drafts a cancelled visit discards are
  // recorded by the prescription service. The drug list: add = create, edit / (de)activate = update; never deleted.
  // Phase 1b (RX17): POST /:id/send is recorded by the message service (a `message` create related to the prescription — where it
  // went, never its text); POST /:id/send/preview is a read (two sub-segments: never matched).
  {
    route: 'prescriptions', entityType: 'prescription', model: 'prescription', sensitiveRead: true, softDelete: true,
    include: { items: { orderBy: { position: 'asc' } }, diagnoses: { select: { diagnosis_id: true, code: true, name: true } } },
    selfAudited: ['send'],
  },
  { route: 'drug-catalog', entityType: 'drug_catalog_item', model: 'drugCatalogItem', sensitiveRead: false },
  // 053 phase 1b (RX18): favourite sets — add = create, edit = update with a before-snapshot, DELETE = soft delete (`deleted_at`
  // in the diff); `GET /manage` and the visit's list are reads, never recorded.
  { route: 'prescription-sets', entityType: 'prescription_set', model: 'prescriptionSet', sensitiveRead: false, softDelete: true },
  // 040 (MVP v1.36 §3 S9): add = create, edit / reorder / (de)activate = update with a before-snapshot, DELETE = soft
  // delete (`deleted_at` in the diff); `GET /manage` is a list and never recorded.
  { route: 'text-suggestions', entityType: 'text_suggestion', model: 'textSuggestion', sensitiveRead: false, softDelete: true, selfAudited: ['content-updates'] },
  // 021 US19 (FR-099): add = create, edit / (de)activate = update with a before-snapshot; never deleted.
  // 022 US8: GET /:id/receivables (what the company owes, per invoice) is a financial read of the company.
  { route: 'insurance-companies', entityType: 'insurance_company', model: 'insuranceCompany', sensitiveRead: false, readSubs: ['receivables'] },
  // 022 (R13): the price list — add = create, edit = update with a before-snapshot, DELETE = deactivate (an update, never a row removal).
  { route: 'services', entityType: 'service', model: 'service', sensitiveRead: false, softDelete: true, selfAudited: ['copy-from-branch'] },
  { route: 'service-categories', entityType: 'service_category', model: 'serviceCategory', sensitiveRead: false },
  // 022 (R13): an invoice is never deleted (cancelled instead). POST /invoices = create, PUT / issue / cancel = update with a
  // before-snapshot, POST /:id/items = an invoice_item create; the automatic draft and POST /encounters/:id/invoice are recorded by the
  // invoice service (the encounter's selfAudited `invoice`), and so is a refresh (it knows which lines it rebuilt). Reading one, or
  // its credit notes, is a sensitive read (financial data, §17).
  {
    route: 'invoices',
    entityType: 'invoice',
    model: 'invoice',
    sensitiveRead: true,
    nested: { items: 'invoice-items', payments: 'payments' },
    readSubs: ['credit-notes'],
    selfAudited: ['refresh', 'issue', 'credit-and-reissue', 'settlements', 'credit-requests'],
  },
  // 066: discount decisions audit the related invoice through the discount request service.
  { route: 'invoice-discount-requests', entityType: 'invoice', model: 'invoice', sensitiveRead: false, selfAudited: ['approve', 'decline', 'withdraw'] },
  { route: 'invoice-credit-requests', entityType: 'care_financial_request', model: 'careFinancialRequest', sensitiveRead: false, selfAudited: ['approve', 'decline', 'withdraw'] },
  // A draft's line is removed for good: the entry keeps the removed line.
  { route: 'invoice-items', entityType: 'invoice_item', model: 'invoiceItem', sensitiveRead: false, hardDelete: true },
  // 022 US3: POST /invoices/:id/payments = a `payment` create (nested above); a refund is `POST /payments/:id/refund` — an update of the payment.
  // POST /payments/:id/refund creates the refund row — a `payment` create, like the payment itself.
  { route: 'payments', entityType: 'payment', model: 'payment', sensitiveRead: false, nested: { refund: 'payments' } },
  // 022 US7: POST /invoices/:id/credit-notes = a `credit_note` create. US8: POST /insurer-payments = an `insurer_payment` create.
  { route: 'credit-notes', entityType: 'credit_note', model: 'creditNote', sensitiveRead: false },
  { route: 'insurer-payments', entityType: 'insurer_payment', model: 'insurerPayment', sensitiveRead: false, selfAudited: ['reverse', 'adjudication-requests', 'allocation-requests', 'reversal-requests'] },
  // v1.63.13 (§12 rule 47): POST /cash-counts is the create; the review and the void are recorded by the cash-count service with their before and after.
  { route: 'cash-counts', entityType: 'cash_count', model: 'cashCount', sensitiveRead: false, selfAudited: ['review', 'void'] },
  { route: 'cash-disbursements', entityType: 'cash_disbursement', model: 'cashDisbursement', sensitiveRead: true, selfAudited: ['approve'] },
  // v1.63.14 (§29 VD13): a medical report is a sensitive read; POST /encounters/:id/visit-documents is the nested create; cancel and correct are recorded by the service with their reason;
  // the wording templates are addressed by kind, not by id: their service records the edit and the confirmation itself (entity type `visit_document_template`).
  { route: 'visit-documents', entityType: 'visit_document', model: 'visitDocument', sensitiveRead: true, selfAudited: ['cancel', 'correct'] },
  // 022: PUT /billing-settings has no id in its path — the billing-settings service records it as a `billing_settings` update;
  // PUT /users/:id/fees is the generic `user` update (the fee fields before and after).
  // 023 (R8, R14): a template is never deleted — add = create, edit / (de)activate / default = update with a before-snapshot.
  { route: 'message-templates', entityType: 'message_template', model: 'messageTemplate', sensitiveRead: false },
  // 024 (R5, R18): a saved segment — add = create, edit = update with a before-snapshot and diff, DELETE = soft delete (the
  // before-snapshot kept). POST /segments/preview reads (never recorded); the export (`POST /:id/export`, action `export`) and
  // the campaign created by `POST /:id/send-message` are recorded by their services (their dry run `/:id/send-message/preview`
  // lies deeper than the middleware's paths and is not recorded).
  {
    route: 'segments',
    entityType: 'segment',
    model: 'savedSegment',
    sensitiveRead: false,
    softDelete: true,
    unaudited: ['preview'],
    selfAudited: ['export', 'send-message'],
  },
  // 024 (R13): POST /campaigns/:id/cancel is the generic update of the campaign (status, cancelled_at / _by, reason); the
  // runner's start, release, completion and system cancel are not audited — the campaign and its recipients are the trail.
  { route: 'campaigns', entityType: 'campaign', model: 'campaign', sensitiveRead: false },
];

export const findResource = (route: string) => AUDITED_RESOURCES.find((r) => r.route === route);

// 021 US8: `finding_suggestion_dismissal` is recorded by the encounter service (POST /encounters/:id/finding-suggestions/dismiss
// lies deeper than the middleware's resource paths).
// 023 (R14): recorded by their own services — `message` (a manual send or resend, without the text), `communication_settings`
// (PUT /communication-settings), `marketing_consent` (PUT /patients/:id/consent), `notification` (read / read-all). Automatic
// messages, worker transitions and delivery reports are not audited: the `messages` row is their trail.
export const ENTITY_TYPES = [
  ...new Set([
    ...AUDITED_RESOURCES.map((r) => r.entityType),
    'tooth_procedure', 'visit_intake', 'patient_coverage', 'finding_suggestion_dismissal', 'report_event', 'clinical_import', 'cohort', 'billing_settings',
    // 079 WP-12 T079-01: a branch's specialty set - recorded by the specialty service, so it is not a route in AUDITED_RESOURCES.
    'branch_specialty',
    // 079 WP-04 T132-01: the pairing code a machine is admitted with - recorded by `mintCode`, not by a route.
    'device_pairing_code',
    // 079 (licence): the licence file an Owner imports, and the refusals. Recorded by the licence service, so - like the entry above - it is not a
    // route in AUDITED_RESOURCES: the service knows the outcome, and the middleware could only guess at it.
    'licence',
    // 044 (MVP v1.42 §8 rule 26): hall-screen links.
    'waiting_display',
    // v1.63.14 (MVP §29 VD7): the wording templates of the visit documents (edited and confirmed by their service).
    'visit_document_template',
    // 063 (MVP v1.63 §12 rule 43): clinic e-invoicing settings, onboarding, switch and XML downloads (self-audited, never a secret).
    'einvoice',
    'message', 'communication_settings', 'marketing_consent', 'notification',
    // 079 WP-14 T092-03: a person's own notification switch, written by the notification service on PUT — so, like the
    // entry above, it is not a route in AUDITED_RESOURCES. Its own type and not `notification`, because a row that exists
    // in the log and cannot be filtered for is the state this list exists to prevent.
    'notification_preference',
    'staff_chat',
    // 025 (MVP v1.20 §15 rule 15): report CSV downloads (`export`) and prints (`print`) — recorded by the report and
    // clinical-exchange services. 066 records reads of the Owner's historical refund review in its service.
    'report',
    // 026 US5 (R32, FR-047, FR-049): a patient import's every write — apply's per-patient `create` entries and its
    // own completion `update`, undo's per-patient `delete` entries and its own `update` — is recorded by
    // `patient-import.service.ts` directly; `patient-imports` is never in `AUDITED_RESOURCES` (the preview and
    // discard writes are not audited — nothing clinical exists yet to record).
    'patient_import',
    // 038 (MVP v1.34 §27): written by the dermatology service (observations, photograph links, procedure settings).
    'derm_lesion_observation', 'derm_lesion_photo', 'derm_procedure_settings',
    // 028 (MVP v1.23 §17 rule 9, §25 P45-P52): recorded by their own services, never by the middleware — `support_access`
    // (PUT /support-access: the clinic's setting), `support_session` (a platform operator's session: start, request,
    // approve, decline, end, and — with the operator in `impersonator_id` — every request made inside it) and
    // `announcement_dismissal` (POST /announcements/:id/dismiss). Second-factor events are `update`s of the `user`.
    'support_access', 'support_session', 'announcement_dismissal',
    // 079 WP-18 T108/T109: purchasing, recorded by `procurement.service.ts` inside each write's transaction - the request,
    // its quote, the order and the revision a decision is bound to. The routes are in unresolved-routes.json for the same
    // reason: there is no AUDITED_RESOURCES entry, because the middleware records a row after the fact while the service
    // records it as part of the write.
    'procurement_request', 'procurement_quote', 'procurement_order', 'procurement_order_revision',
    // 079 WP-16 T102-01: a stock hold and its release, recorded by the stock-availability service inside the release's transaction. Not a route in
    // AUDITED_RESOURCES: the middleware records a row after the fact, while this one is written as part of the write it describes.
    'accounting_stock_hold',
    // 032 (MVP v1.27 §25 part 3): recorded by the subscription service — `subscription` (checkout, change, cancel,
    // resume, card) and `platform_invoice` (the Owner's download of a tax invoice is not recorded; issues and payments are).
    'subscription', 'platform_invoice',
    // 034 (MVP v1.30 §25 L20): recorded by their own services — whole-clinic exports (request `export`, download `read`),
    // deletion steps, data-subject requests, the address name and custom domains.
    'tenant_export', 'tenant_deletion', 'data_subject_request', 'organization_address', 'tenant_domain',
    // B4 (audit AUDT-01): a provider's weekly schedule (PUT /providers/:id/schedule) - recorded by the provider service.
    'provider_schedule',
    // The accounting book and its parts, written by the accounting services and the payment, cash-count and insurer services rather
    // than by the middleware. They were recorded but never named here, so the audit screen could neither offer nor filter them.
    'accounting_report', 'accounting_source_event', 'accounting_stock_item', 'accounting_stock_movement', 'accounting_stock_receipt',
    'accounting_supplier', 'accounting_supplier_bill', 'accounting_supplier_payment', 'treatment_plan_allocation',
    'bank_statement', 'bank_statement_line', 'cash_custody_movement', 'insurer_adjudication',
    'accounting_book', 'accounting_journal', 'accounting_manual_entry', 'accounting_period', 'accounting_payroll_batch',
    'accounting_compensation_version', 'accounting_contract_schedule', 'accounting_fixed_asset', 'accounting_cost_allocation',
    'patient_advance', 'patient_advance_application', 'patient_advance_refund', 'patient_advance_reversal',
    // The audit log's own rows: a whole-clinic export, and the reads the patient service records.
    'audit_log',
    // 079 WP-16 (G57, FR-058, FR-059): the item catalogue - the item, its category, its barcodes and its units, all recorded by `catalog.service`.
    'catalog_category', 'catalog_item', 'catalog_item_barcode', 'catalog_item_unit',
    // 079 T139: the two switches an Owner makes on "What the clinic runs" - a module or specialty switched on or off for this clinic, written by
    // `entitlement.service` inside the write's transaction (`feature_override`) and by the specialty service (`organization_specialty`). Named here
    // for the reason above: a row that exists in the log and cannot be filtered for is the state this list exists to prevent.
    'feature_override', 'organization_specialty',
    // Written by their own services: the commercial access transition, the dental chart's tooth readings, a returned procedure and the
    // treatment-plan allocation the accounting controller records.
    'organization_access', 'perio_tooth_reading', 'procedure_return_request',
  ]),
];
