import { deletionOrder, modelInfo, organisationModels } from '../src/shared/tenant-tables';

/** Records removed by the Render cleanup. Patients, staff, setup, catalogues and the immutable audit history stay. */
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
  'EInvoiceDocument', 'EInvoiceAttempt',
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
export function outsideLinks(): { optional: Array<{ model: string; columns: string[] }>; required: string[] } {
  const scope = new Set(CLEAR_MODELS);
  const optional: Array<{ model: string; columns: string[] }> = [];
  const required: string[] = [];
  for (const name of organisationModels()) {
    if (scope.has(name)) continue;
    for (const field of modelInfo(name).fields) {
      if (field.kind !== 'object' || !(field.relationFromFields?.length) || !scope.has(field.type)) continue;
      if (field.isRequired) required.push(`${name}.${field.relationFromFields.join(',')} -> ${field.type}`);
      else optional.push({ model: name, columns: field.relationFromFields as string[] });
    }
  }
  return { optional, required };
}

/** Delete order among the cleared models, children first. */
export const clearOrder = (): string[] => deletionOrder(CLEAR_MODELS);
