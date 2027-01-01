import { Prisma } from '@prisma/client';

/**
 * 034 (MVP v1.30 §25 L1, L9; research R2, R4): what happens to every table carrying an organisation when a clinic is
 * exported or deleted. Every Prisma model with `organization_id` must appear in exactly one of KEEP or DELETE, and in
 * EXPORT or NOT_EXPORTED (tests/architecture/tenant-tables.test.ts fails otherwise), so a new table cannot be forgotten.
 * The order of deletion is not written by hand: `deletionOrder()` sorts DELETE children-first from the schema's own
 * relations, and `keptReferencesToClear()` lists the optional links from kept rows to deleted ones that must be emptied
 * first.
 */

/** Kept when a clinic is deleted: the tombstone, the rows its immutable audit history points to, platform records. */
export const KEEP = [
  'Organization', // tombstoned (§25 L9)
  'Branch', // audit_logs.branch_id and users.branch_id point here — contact details cleared
  'User', // audit_logs.user_id points here — anonymised
  'AuditLog', // immutable (§17)
  'PlatformAuditLog', // immutable, operator-side
  'SupportSession', // audit_logs.support_session_id points here
  'Lead', // operator-side (§26), organisation link only
  'OrganizationStatusChange',
  // 079 T031-03: the installation identity carries the clinic it is registered to, but it is one row per database rather than a clinic's row -
  // deleting a clinic must leave the installation unregistered, not delete the machine's identity. Export and deletion order do not apply to it.
  'InstallationIdentity',
  'OrganizationPlanChange',
  'OrganizationAccessSwitch', // 079 T098-04: the record of what a clinic was entitled to and when it changed - kept with the plan changes beside it
  'TenantUsageDaily',
  // 079 WP-07 T067-01: a capability the clinic holds by right rather than by plan. Kept beside the subscriptions it outlives - the right is what a
  // deleted clinic's tombstone has to be able to answer for, and it is the clinic's own commercial record, so it travels in the export.
  'FeatureGrant',
  'Subscription',
  'SubscriptionEvent',
  'PlatformInvoice', // the operator's tax records
  'PlatformInvoiceLine',
  'PlatformCreditNote',
  'PlatformPayment',
  'RevenueMovement',
  'OrganizationSlugHistory', // former names stay reserved (§25 L12)
  'TenantDeletion', // the deletion's own record
] as const;

/** Removed when a clinic is deleted (in `deletionOrder()`). */
export const DELETE = [
  // 079 WP-14 T096: a handover leaves with the notification it belongs to - the cascade removes it, and naming it here is what the deletion-order
  // checker asks for rather than a second decision about it.
  'NotificationDelivery',
  // 079 WP-16 T100-01: the places a clinic keeps stock leave with it. A location points at its warehouse by a cascading foreign key, and the
  // deletion order sorts children first, so naming both is what the checker asks for rather than a choice between them.
  'StorageLocation',
  'Warehouse',
  // 079 WP-21 T041: the record of what a clinic handed to an outside system leaves with it - a deleted clinic's operations are not another clinic's
  // history. The transition events cascade from the operation, so the child is named first.
  'ExternalOperationEvent',
  'ExternalOperation',
  'DepartmentMember', // 079 WP-12 T080-01: the joins leave before the department they point at (deletionOrder sorts children first)
  // 079 WP-04 T132-01: the machines a clinic admitted and the codes that admitted them. Both are clinic content and leave with it - devices
  // before codes, because the device's key to its code is RESTRICT and a code cannot go while a machine still points at it.
  'ClinicDevice',
  'DevicePairingCode',
  'DepartmentService',
  'Department',
  'BranchSpecialty', // 079 WP-12 T079-01: a branch's own specialty subset leaves with the clinic
  // 079 WP-18 T108/T109: purchasing documents leave with the clinic. They are not permanent records - the financial
  // consequence of a purchase lands in accounting's supplier bills, which are kept - so an order is deleted here
  // children-first with the request and quotes it came from.
  'ProcurementOrderApproval', 'ProcurementOrderRevisionLine', 'ProcurementOrderRevision', 'ProcurementOrder',
  'ProcurementQuoteLine', 'ProcurementQuote', 'ProcurementRequestLine', 'ProcurementRequest',
  'Role', 'RolePermission', 'UserRole', 'Room', 'WorkingHours', 'Holiday', 'Service', 'Patient', 'Appointment',
  'ProviderSchedule', 'WaitlistEntry', 'Encounter', 'Diagnosis', 'ClinicalCatalogItem', 'Procedure', 'SequenceCounter',
  'DentalChart', 'ToothRecord', 'ToothCondition', 'ToothProcedure', 'TreatmentPlan', 'TreatmentPhase', 'PlannedProcedure',
  'Document', 'PerioExam', 'PerioToothReading', 'PerioSite', 'PerioAssessment', 'MicrobiologySample', 'VisitIntake',
  // 038 (MVP v1.34 §27 DM11): dermatology records leave with the clinic.
  'DermLesion', 'DermLesionObservation', 'DermLesionPhoto', 'DermBiopsy', 'DermProcedureSettings', 'DermPhotoConsent',
  'FindingSuggestionDismissal', 'InsuranceCompany', 'PatientCoverage', 'ClinicalImport', 'ServiceCategory', 'Invoice',
  'InvoiceItem', 'Payment', 'PatientAdvance', 'PatientAdvanceApplication', 'PatientAdvanceRefund', 'PatientAdvanceReversal', 'CreditNote', 'InsurerPayment', 'InsurerPaymentAllocation', 'MessageTemplate', 'Message',
  'NotificationPreference', 'Notification', 'MessageAutomation', 'MarketingConsent', 'SavedSegment', 'Campaign', 'CampaignRecipient',
  'PatientImport', 'TenantChannelSetting', 'TenantLimitOverride', 'TenantFeatureOverride', 'AnnouncementDismissal',
  // #387: a monthly notice claim is operational state - it leaves with the clinic and is not part of an export.
  'LimitNoticeClaim',
  'OrganizationSpecialty', 'SavedPaymentMethod', 'TenantExport', 'DataSubjectRequest', 'DataSubjectRequestEvent',
  'TenantDomain',
  // 040 (MVP v1.36 §3 S9): the clinic's and its people's text suggestions — exported, and they leave with the clinic.
  'TextSuggestion',
  // 044 (MVP v1.42 §8 rule 26): hall-screen links leave with the clinic; never exported (they hold key hashes).
  'WaitingDisplay',
  // 047 (MVP v1.45 §6 rule 35): the branches each member works in — exported with the staff, leave with the clinic.
  'UserBranch',
  // 053 (MVP v1.51 §28 RX22): the drug list and prescriptions — exported, and they leave with the clinic.
  'DrugCatalogItem', 'Prescription', 'PrescriptionItem', 'PrescriptionDiagnosis',
  // 053 phase 1b (RX18, RX22): the favourite prescription sets (personal and clinic-wide) — clinic configuration, exported.
  'PrescriptionSet',
  // 057 (MVP v1.57 §11): the pricing agreement of a treatment plan - exported, and it leaves with the clinic.
  'PlanAgreement',
  // 058 (MVP v1.58 §11): additional-cost requests with their consent and approval records - exported, and they leave with the clinic.
  'AdditionalCostRequest',
  // v1.63.8 (MVP §12 rule 44): the return requests of billed services - a money record next to its credit notes: exported, and it leaves with the clinic.
  'ProcedureReturnRequest',
  // 066 (MVP v1.65 §12 rule 49): settlement records leave with the other clinic billing records.
  'InvoiceSettlement', 'InvoiceDiscountRequest', 'PatientCreditApplication',
  // v1.63.13 (MVP §12 rule 47): the cash counts and the reviews of their differences - exported, and they leave with the clinic.
  'CashCount', 'CashCustodyMovement', 'CashDisbursement',
  // v1.63.14 (MVP §29 VD13): the issued medical reports and the clinic's wording of them and of the review notice - exported, and they leave with the clinic.
  'VisitDocument', 'VisitDocumentTemplate',
  'ProviderDocumentAssets',
  // 054 (owner review 2026-10-31): the follow-up right of a new-consultation arrival and its redemptions - exported, they leave with the clinic.
  'FollowUpEntitlement', 'FollowUpRedemption',
  // Owner decision 2026-12-29: the clinic's price for each numbered follow-up - a billing setting, exported with the clinic and deleted with it, like the
  // single fee it replaces.
  'FollowUpFee',
  // 063 (MVP v1.63 §12 rule 43; planner decision T057): the clinic's e-invoice settings, signing unit, documents and attempts follow the data lifecycle
  // (deleted with the clinic after the retention period). Documents and settings are exported; the unit holds the sealed signing key and is never exported.
  'EInvoiceSettings', 'EInvoiceUnit', 'EInvoiceDocument', 'EInvoiceAttempt',
  'StaffConversation', 'StaffConversationMember', 'StaffMessage',
  'TreatmentPlanAllocation', 'TreatmentPlanAllocationLine', 'InsurerAdjudication',
  'AccountingBook', 'AccountingAccount', 'AccountingPeriod', 'AccountingSourceEvent', 'AccountingJournal', 'AccountingJournalLine',
  'AccountingSupplier', 'AccountingStockAllocation', 'AccountingStockHold', 'AccountingStockItem', 'AccountingStockBalance', 'AccountingStockLayer', 'AccountingStockReceipt', 'AccountingStockReceiptLine',
  // 079 WP-15 T122-01: the cutover evidence describes this clinic's own stock, so it goes with the stock when the clinic is deleted.
  'AccountingStockCutoverRun', 'AccountingStockCutoverMapping',
  // 079 WP-15 T122-04: the run itself and the steps it carried - the same evidence, for the same reason.
  'AccountingStockCutoverExecution', 'AccountingStockCutoverStep',
  'AccountingStockMovement', 'AccountingStockMovementLine',
  // 079 WP-16 T103-01: the lots a clinic recorded, the lot detail under its shelves, and the lots each movement took. Clinic content, and they leave with the
  // stock they describe; the children are named before the rows they point at, which is the order `deletionOrder()` asks for rather than a choice.
  'AccountingStockLotMovement', 'AccountingStockLotAllocation', 'AccountingStockLot',
  'AccountingSupplierBill', 'AccountingSupplierBillLine', 'AccountingSupplierPayment',
  'AccountingContractSchedule', 'AccountingContractScheduleLine', 'AccountingFixedAsset', 'AccountingAssetScheduleLine',
  'AccountingManualEntry', 'AccountingManualEntryLine',
  'AccountingCostAllocation', 'AccountingCostAllocationLine',
  'AccountingCompensationVersion', 'AccountingPayrollBatch', 'AccountingPayrollRow',
  'BankStatement', 'BankStatementLine', 'BankReconciliationMatch',
  'AccountingPeriodPublication', 'AccountingPeriodReopen',
  // 079: responsibility and approval evidence follows the clinic lifecycle and is part of a patient's record export.
  'CareEpisode', 'CareEpisodeTransferOffer', 'CareEpisodeAssignmentHistory', 'CareFinancialRequest',
  // 079 WP-16 T099-01: the catalogue is the clinic's own data - its item names, SKUs and units go with it in an export and go when it is deleted.
  'CatalogItem', 'CatalogCategory', 'CatalogItemBarcode', 'CatalogItemUnit', // 079 WP-16 T099-02/03: barcodes and units go with the catalogue they describe.
  // 079 WP-07 T069-01: a fulfilment attempt leaves with the clinic beside the payment it describes. Its foreign key is RESTRICT like the payment's, so
  // the deletion removes the rows itself in `deletionOrder()` - a deleted clinic has no callbacks left to answer.
  'FulfilmentAttempt',
] as const;

/** Not in an export: operator-side records (§25 L1). */
export const NOT_EXPORTED = [
  // 079 WP-04 T132-01: nothing in an export needs a pairing code - it is single use, it expires in ten minutes, and a SHA-256 over a
  // 40-bit code is a lookup away, so the hash must not travel. The machine list itself is clinic content and is exported.
  'DevicePairingCode',
  // 079 WP-12 T080-01: a grouping of staff and services, not a record of care - nothing in it exists only here.
  'Department',
  'DepartmentMember',
  'DepartmentService',
  'BranchSpecialty', // 079 WP-12 T079-01: derived from the clinic's own specialties, which the export already carries
  'InstallationIdentity', // 079 T031-03: the machine's identity, not the clinic's record - the export carries the clinic, never the installation
  'PlatformAuditLog', 'Lead', 'RevenueMovement', 'TenantLimitOverride', 'TenantFeatureOverride', 'TenantDeletion',
  'TenantExport', 'SavedPaymentMethod', 'TenantChannelSetting', 'AnnouncementDismissal', 'SubscriptionEvent',
  'LimitNoticeClaim', // #387: operational, like the overrides beside it - never in an export.
  'WaitingDisplay',
  // 063: the unit holds the sealed private key and API secrets; the attempts are operational noise.
  'EInvoiceUnit', 'EInvoiceAttempt',
  // 078: payroll detail requires its explicit payroll permission and does not enter general tenant exports.
  'AccountingCompensationVersion', 'AccountingPayrollBatch', 'AccountingPayrollRow',
  // 070: the reusable originals are private to the provider. Issued copies follow their documents.
  'ProviderDocumentAssets',
  // 065: conversations stay private to their participants, including in clinic-wide exports.
  'StaffConversation', 'StaffConversationMember', 'StaffMessage',
  // 079 WP-07 T069-01: what a payment fulfilment did, and how far it got, is bookkeeping for a callback that arrives while the clinic is live - its
  // `result` holds a gateway charge id, and an export carries the payment itself, not this.
  'FulfilmentAttempt',
] as const;

/** Columns never written to an export, per model (secrets and token hashes, §25 L1). */
export const EXCLUDED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  User: ['password_hash', 'totp_secret', 'recovery_codes', 'totp_last_step', 'identity_id'],
  // Audit FIN-13: the request digest of an Idempotency-Key is bookkeeping for the 24-hour replay window, not clinic data.
  Payment: ['idempotency_hash'],
  PatientAdvance: ['idempotency_hash'],
  PatientAdvanceApplication: ['idempotency_hash'],
  PatientAdvanceRefund: ['idempotency_hash'],
  PatientAdvanceReversal: ['idempotency_hash'],
  InsurerAdjudication: ['idempotency_hash'],
  // 079 #146: the same bookkeeping on a visit's procedure - the digest of the request an Idempotency-Key was first used with.
  Procedure: ['idempotency_hash'],
  Diagnosis: ['idempotency_hash'],
  AccountingSourceEvent: ['payload_hash'],
  AccountingCostAllocation: ['request_hash'],
  // A publication digest is only an internal integrity check; do not expose it through tenant data exports.
  AccountingPeriodPublication: ['snapshot_hash'],
  // Statement content digests support import deduplication and are not part of the clinic's portable business records.
  BankStatement: ['content_hash'],
  AccountingStockReceipt: ['request_hash'],
  AccountingStockMovement: ['request_hash'],
  AccountingSupplierBill: ['request_hash'],
  AccountingSupplierPayment: ['request_hash'],
  AccountingContractSchedule: ['request_hash'],
  AccountingFixedAsset: ['request_hash', 'disposal_request_hash'],
  AccountingManualEntry: ['request_hash'],
  CashDisbursement: ['request_hash'],
  AccountingPayrollBatch: ['request_hash'],
  // 066: the same for a settlement's confirmation digest (rule 49 (d) replay of one confirmed settlement).
  InvoiceSettlement: ['request_hash'],
  CareFinancialRequest: ['payload_hash', 'target_authorizer_grants'],
  // 604: the fingerprint of the content the product last shipped for a seeded row - product provenance, not clinic data.
  ClinicalCatalogItem: ['seed_hash'],
  TextSuggestion: ['seed_hash'],
  TenantDomain: ['verification_token'],
  // 063 (T057): the signed XML goes into the archive as one file per document (einvoice/<place>-<kind>.xml); the table files carry the index without it.
  EInvoiceDocument: ['xml', 'cleared_xml'],
};

export type ModelName = string;

const models = (): readonly Prisma.DMMF.Model[] => Prisma.dmmf.datamodel.models;

/** The organisation itself plus every model that carries an organisation (what the classification must cover). */
export const organisationModels = (): ModelName[] => [
  'Organization',
  ...models().filter((m) => m.fields.some((f) => f.name === 'organization_id')).map((m) => m.name),
];

export const modelInfo = (name: ModelName): Prisma.DMMF.Model => {
  const model = models().find((m) => m.name === name);
  if (!model) throw new Error(`tenant-tables: unknown model ${name}`);
  return model;
};

/** The models an export writes, in schema order. */
export const exportedModels = (): ModelName[] => {
  const skip = new Set<string>(NOT_EXPORTED);
  return organisationModels().filter((name) => !skip.has(name));
};

/** The scalar columns of a model an export writes (excluded columns removed). */
export const exportedColumns = (name: ModelName): string[] => {
  const excluded = new Set(EXCLUDED_COLUMNS[name] ?? []);
  return modelInfo(name).fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map((f) => f.name).filter((f) => !excluded.has(f));
};

/** The links from model `name` to other models it holds a foreign key for: target model, FK columns, required. */
const outgoing = (name: ModelName) =>
  modelInfo(name)
    .fields.filter((f) => f.kind === 'object' && (f.relationFromFields?.length ?? 0) > 0)
    .map((f) => ({ target: f.type, columns: f.relationFromFields as string[], required: f.isRequired }));

/**
 * DELETE sorted children first: a row is removed before the rows it points to — always through a **required** link,
 * and through an optional one too unless a cycle of optional links forbids it (e.g. a plan's acknowledgment document).
 * Only then does one model of the cycle go early, and `optionalLinksToClear()` lists the links emptied before the
 * deletion starts. Emptying links needlessly is not harmless: some rows must keep one of two links (a tooth procedure's
 * visit procedure or import, an intake's appointment or visit — CHECK constraints), so that UPDATE would fail.
 */
export const deletionOrder = (
  scope: readonly ModelName[] = DELETE,
  protectedLinks: Readonly<Record<string, readonly string[]>> = {}
): ModelName[] => {
  const remaining = new Set<string>(scope);
  const order: string[] = [];
  // How many other remaining models still point at `candidate` (through any link, or required links only).
  const pointers = (candidate: string, requiredOnly: boolean) =>
    [...remaining].filter(
      (other) => other !== candidate && outgoing(other).some((link) => link.target === candidate &&
        (!requiredOnly || link.required || link.columns.some((column) => protectedLinks[other]?.includes(column))))
    ).length;
  while (remaining.size > 0) {
    let ready = [...remaining].filter((candidate) => pointers(candidate, false) === 0).sort();
    if (ready.length === 0) {
      // A cycle through optional links: let the one model go that no required link holds and the fewest links point at.
      const free = [...remaining].filter((candidate) => pointers(candidate, true) === 0);
      if (free.length === 0) throw new Error(`tenant-tables: a reference cycle among ${[...remaining].join(', ')}`);
      ready = [free.sort((x, y) => pointers(x, false) - pointers(y, false) || x.localeCompare(y))[0]];
    }
    for (const name of ready) {
      order.push(name);
      remaining.delete(name);
    }
  }
  return order;
};

/**
 * Optional links between deleted rows that would block the order (the target is removed first, or it is the same
 * table): emptied before the deletion starts. A required one would be an error (tests).
 */
export const optionalLinksToClear = (): Array<{ model: ModelName; columns: string[] }> => {
  const order = deletionOrder();
  const at = (name: string) => order.indexOf(name);
  return DELETE.flatMap((name) =>
    outgoing(name)
      .filter((link) => order.includes(link.target) && (link.target === name || at(link.target) < at(name)))
      .map((link) => {
        if (link.required) throw new Error(`tenant-tables: required link ${name}.${link.columns.join(',')} cannot be ordered`);
        // A composite optional relation can share required tenant and parent keys.
        const nullable = new Set(modelInfo(name).fields.filter((field) => !field.isRequired).map((field) => field.name));
        return { model: name, columns: link.columns.filter((column) => nullable.has(column)) };
      })
  );
};

/** Optional links from kept rows to deleted rows — emptied before the deletion (e.g. a user's default room). */
export const keptReferencesToClear = (): Array<{ model: ModelName; columns: string[] }> => {
  const deleted = new Set<string>(DELETE);
  return KEEP.flatMap((name) => outgoing(name).filter((link) => deleted.has(link.target)).map((link) => ({ model: name, columns: link.columns, required: link.required })))
    .map(({ model, columns, required }) => {
      if (required) throw new Error(`tenant-tables: kept ${model} requires a deleted row (${columns.join(', ')})`);
      return { model, columns };
    });
};

/** Prisma delegate name of a model (`PerioToothReading` → `perioToothReading`). */
export const delegateOf = (name: ModelName): string => name.charAt(0).toLowerCase() + name.slice(1);

/** The database table of a model. */
export const tableOf = (name: ModelName): string => modelInfo(name).dbName ?? name;

// ---- retention (079 WP-02 T118; G66, SEC-05) ----------------------------------------------------------------

/**
 * What keeps a row and what removes it. This is the second half of the classification the export registry above
 * carries: KEEP/DELETE say what happens when a clinic is deleted, and this says what happens to the rows before
 * that, and why.
 *
 * - `clinic_record` - part of the clinic's own records. It lives as long as the clinic does and leaves with it.
 * - `platform_record` - kept past the clinic's deletion, because the platform's own history, audit or tax records
 *   point at it.
 * - `expiring` - a clock removes it before the clinic lifecycle reaches it. Every entry names the code that does the
 *   pruning and the period, and `tests/architecture/tenant-retention.test.ts` proves both against that code, so a
 *   claimed expiry that nothing implements fails instead of reading as retention work.
 * - `expires_with_parent` - the row has no clock of its own: it is a child whose meaning ends with its parent, so the
 *   parent's cascade removes it. The entry names the parent, and the test proves the foreign key really cascades - a
 *   classification that says "removed with its parent" about a `RESTRICT` key would be a claim nobody checked.
 */
export const RETENTION_CLASSES = ['clinic_record', 'platform_record', 'expiring', 'expires_with_parent'] as const;
export type RetentionClass = (typeof RETENTION_CLASSES)[number];

export interface RetentionRule {
  class: RetentionClass;
  /** Why these rows are kept, in the clinic's terms. */
  basis: string;
  /** `expiring` only: the module that removes them, written from the repository root (`server/src/...`) - the path a person types. The architecture test resolves it from there. */
  pruned_by?: string;
  /** `expiring` only: the exported function in that module that does it. The test reads that function's own body, so the predicate below is checked against the pruner and not against the file it lives in. */
  pruner?: string;
  /** `expiring` only: the exported constant that holds the period. The test reads it and compares, so the number below is checked against the code rather than restated beside it. */
  period_constant?: string;
  /** `expiring` only: how long the row is kept before the clock takes it. */
  days?: number;
  /** `expiring` only: the predicate the pruner filters on, so "which rows" is checked against the code instead of asserted here. */
  applies_to?: { column: string; value: string | number | boolean };
  /** `expires_with_parent` only: the model whose deletion removes this row, whose foreign key the test reads for ON DELETE CASCADE. */
  parent_model?: ModelName;
}

/**
 * The exception list: rows a clock removes. Everything absent from this table is retained by the KEEP/DELETE split
 * above, so this list is deliberately short and every entry is a claim the architecture test verifies.
 */
export const EXPIRING: Readonly<Record<ModelName, RetentionRule>> = {
  Notification: {
    class: 'expiring',
    basis: 'FR-033: a notification that has been read is operational state, not clinic record; the clinic does not need it and nothing else points at it.',
    pruned_by: 'server/src/modules/notification/notification.repository.ts',
    pruner: 'deleteReadBefore',
    period_constant: 'RETENTION_DAYS',
    days: 90,
    applies_to: { column: 'is_read', value: true },
  },
};

/**
 * Rows removed by their parent's cascade rather than by a clock of their own. Kept separate from `EXPIRING` because the two say different things: an
 * `expiring` row has a policy, a child has a parent.
 */
export const EXPIRES_WITH_PARENT: Readonly<Record<ModelName, RetentionRule>> = {
  NotificationDelivery: {
    class: 'expires_with_parent',
    basis: '079 WP-14 T096: a handover record - which surface was shown which notification - means nothing once its notification is gone, so it is removed by the notification rather than by a retention policy of its own.',
    parent_model: 'Notification',
  },
};

/** The basis of each class, and the models whose basis is materially different from their class default. */
const RETENTION_BASIS: Readonly<Record<string, string>> = {
  default: 'Part of the clinic\'s own records: it lives as long as the clinic does and leaves with it when the clinic is deleted.',
  Patient: 'A patient record: retained with the clinic, and an erasure request records the medical-record retention note instead of removing it (data-request.service.ts).',
  Encounter: 'A patient record: retained with the clinic, and an erasure request records the medical-record retention note instead of removing it (data-request.service.ts).',
  Diagnosis: 'A patient record: retained with the clinic, and an erasure request records the medical-record retention note instead of removing it (data-request.service.ts).',
  Document: 'A patient record: the document and its file are retained with the clinic, and an erasure request records the retention note instead of removing them.',
  Invoice: 'A money record: retained with the clinic, and it leaves with it on deletion like the rest of the billing history.',
  Payment: 'A money record: retained with the clinic, and it leaves with it on deletion like the rest of the billing history.',
  AuditLog: 'Immutable clinic history (MVP §17): retained past the clinic\'s deletion because every later audit read depends on it.',
  PlatformAuditLog: 'Immutable operator history: retained past the clinic\'s deletion because it is the platform\'s own record.',
  PlatformInvoice: 'The operator\'s tax records: retained past the clinic\'s deletion.',
  Organization: 'The clinic\'s tombstone: the row survives deletion, anonymised, so the installation remembers that the clinic existed.',
  TenantDeletion: 'The deletion\'s own record: it survives the deletion it describes.',
  OrganizationSlugHistory: 'A former name stays reserved after the clinic leaves, so a new clinic cannot inherit it.',
  TenantExport: 'An export is operator-side history: it is never in an export, and it is retained past the clinic\'s deletion as the record that an exit happened.',
  DataSubjectRequest: 'A person\'s request and its outcome: retained with the clinic, because the clinic has to be able to show it honoured or refused the request.',
  FulfilmentAttempt: 'A payment fulfilment attempt: operational state beside the payment it describes, answering a callback that arrives while the clinic is live, so it leaves with the clinic instead of outliving it.',
};

const PLATFORM_DEFAULT = 'Kept past the clinic\'s deletion: the platform\'s own history points at it.';

/** The retention class of a model, and the reason for it. Total over `organisationModels()`. */
export const retentionOf = (name: ModelName): RetentionRule => {
  const expiring = EXPIRING[name];
  if (expiring) return expiring;
  const child = EXPIRES_WITH_PARENT[name];
  if (child) return child;
  if ((KEEP as readonly string[]).includes(name)) {
    return { class: 'platform_record', basis: RETENTION_BASIS[name] ?? PLATFORM_DEFAULT };
  }
  return { class: 'clinic_record', basis: RETENTION_BASIS[name] ?? (RETENTION_BASIS.default as string) };
};

/** The classification table: every organisation model, its retention class and the basis. */
export const retentionTable = (): Array<RetentionRule & { model: ModelName }> =>
  organisationModels().map((model) => ({ model, ...retentionOf(model) }));
