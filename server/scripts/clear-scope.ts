import { deletionOrder, modelInfo, organisationModels } from '../src/shared/tenant-tables';

/** Records removed by the Render cleanup. Patients, staff, setup, catalogues, the immutable audit history and the signed e-invoice documents stay. */
export const CLEAR_MODELS: string[] = [
  // Visits
  'Appointment', 'WaitlistEntry', 'Encounter', 'Diagnosis', 'Procedure', 'ToothProcedure', 'VisitIntake',
  'FindingSuggestionDismissal', 'DermProcedureSettings',
  'FollowUpEntitlement', 'FollowUpRedemption', 'Prescription', 'PrescriptionItem', 'PrescriptionDiagnosis', 'VisitDocument',
  // Treatment plans (priced and linked to visit procedures)
  'TreatmentPlan', 'TreatmentPhase', 'PlannedProcedure', 'PlanAgreement', 'AdditionalCostRequest',
  // Money
  'Invoice', 'InvoiceItem', 'Payment', 'CreditNote', 'InsurerPayment', 'InsurerPaymentAllocation',
  'ProcedureReturnRequest', 'InvoiceSettlement', 'InvoiceDiscountRequest', 'PatientCreditApplication', 'CashCount',
  // 079 #218: the signed e-invoice documents are NOT here. They are on the permanent list, and a cleanup that removed them would be deleting the record of
  // what was issued. They cannot be deleted or detached either - the immutable-content trigger, the RESTRICT foreign key and the source check all forbid
  // it - so a clinic holding one is refused by name in the tool, before anything runs (#244).
  'EInvoiceAttempt',
  // Patient records (the patients themselves stay): charts, perio, skin, microbiology, imported chart data, documents and images
  'DentalChart', 'ToothRecord', 'ToothCondition', 'PerioExam', 'PerioToothReading', 'PerioSite', 'PerioAssessment',
  'MicrobiologySample', 'DermLesion', 'DermLesionObservation', 'DermLesionPhoto', 'DermBiopsy', 'DermPhotoConsent',
  'ClinicalImport', 'Document',
  // Other data: sent messages, bell notices, campaigns
  'Message', 'Notification', 'Campaign', 'CampaignRecipient',
];

/** Every counter restarts except patient numbers: the patients stay, and a new one must not get an existing file number. */
export const KEPT_COUNTERS = (name: string) => name === 'patients';

/**
 * Links from a model that stays to a model that goes. Optional ones are emptied (they would be set to null by the
 * database anyway); a required one means the model that stays must go too, so the cleanup refuses to start.
 */
export interface OutsideLink { model: string; columns: string[]; target: string; required: boolean }

/**
 * Every link from a model that stays to a model the cleanup deletes. The schema decides which links exist; whether one of them **blocks this clinic** is a
 * question about rows, and `clear-patient-records.ts` asks it per organisation (#244). A link with no rows is not a link, and a schema-shaped answer to a data
 * question is how this tool refused every clinic for a week.
 */
export function outsideLinkList(): OutsideLink[] {
  const scope = new Set(CLEAR_MODELS);
  const links: OutsideLink[] = [];
  for (const name of organisationModels()) {
    if (scope.has(name)) continue;
    for (const field of modelInfo(name).fields) {
      if (field.kind !== 'object' || !(field.relationFromFields?.length) || !scope.has(field.type)) continue;
      links.push({ model: name, columns: field.relationFromFields as string[], target: field.type, required: Boolean(field.isRequired) });
    }
  }
  return links;
}

/** The same list in the two shapes callers already read: optional links the cleanup nulls, and the required ones as sentences. */
export function outsideLinks(): { optional: Array<{ model: string; columns: string[] }>; required: string[] } {
  const links = outsideLinkList();
  return {
    optional: links.filter((link) => !link.required).map(({ model, columns }) => ({ model, columns })),
    required: links.filter((link) => link.required).map((link) => `${link.model}.${link.columns.join(',')} -> ${link.target}`),
  };
}

/** Delete order among the cleared models, children first. */
export const clearOrder = (): string[] => deletionOrder(CLEAR_MODELS);
