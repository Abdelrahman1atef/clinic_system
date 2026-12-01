/**
 * 021 US13/US14 — `clinical-exchange` module skeleton (spec §16, contracts/endpoints.md `POST /report-events`).
 * US14 extends this module with the FHIR/CSV/XLSX/QR export and JSON import routes (research R29).
 */

export const REPORT_KINDS = [
  'chart', 'perio_exam', 'visit', 'stability', 'chart_image', 'perio_image', 'invoice', 'receipt', 'ticket', 'credit_note', 'statement', 'business_report',
  // 038 (MVP v1.34 §27.3 DM10): the dermatology lesion summary and the photo consent form.
  'skin_summary', 'photo_consent',
  // 053 (MVP v1.51 §16, §28 RX15): a prescription's print (Prescriptions Print).
  'prescription',
  // v1.63.14 (MVP §29 VD9, VD10): the medical report, the review notice and the detailed doctor's report.
  'medical_report', 'review_notice', 'detailed_report', 'medical_rest_recommendation',
  // v1.63.16 (062 FR-052): the perio 3D model (GLB, about one patient) and the money slips and summary (about no patient: the cash summary, a collections slip, a cash count slip).
  'perio_model', 'cash_summary', 'collections_slip', 'cash_count_slip',
  // 062 FR-030: the treatment plan's PDF (Treatment Plans Read).
  'treatment_plan',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** 025 (MVP v1.20 §15 rule 15): the one kind about no patient — a *Reports* tab printed as a PDF. */
export const BUSINESS_REPORT = 'business_report' satisfies ReportKind;

/**
 * v1.63.16 (062 FR-052): the kinds about no patient - a printed *Reports* tab and the money documents of a branch's day. They need no `patient_id` and print as a PDF;
 * the audit entry is a `report` print of the organisation (or of the named subject), never a patient's.
 */
export const NON_PATIENT_KINDS = ['business_report', 'cash_summary', 'collections_slip', 'cash_count_slip'] as const satisfies readonly ReportKind[];
export const isNonPatientKind = (kind: string): boolean => (NON_PATIENT_KINDS as readonly string[]).includes(kind);

/** 025: the *Reports* tabs that print as a business report (`report` of the event). */
export const PRINTABLE_TABS = ['revenue', 'patients', 'appointments', 'outstanding'] as const;
export type PrintableTab = (typeof PRINTABLE_TABS)[number];

/**
 * 025 research R5 (MVP v1.20 §15 rule 3): the tabs each Reports Read scope may print — Owner/Admin every tab, the doctor's
 * own practice (no outstanding list), the accountant the money only. Any other qualifier reads as `summary`.
 */
export const PRINTABLE_TABS_BY_SCOPE: Readonly<Record<'all' | 'summary' | 'financial', readonly PrintableTab[]>> = {
  all: PRINTABLE_TABS,
  summary: ['revenue', 'patients', 'appointments'],
  financial: ['revenue', 'outstanding'],
};

/** `glb` (v1.63.16): the perio 3D model. */
export const REPORT_FORMATS = ['pdf', 'png', 'svg', 'glb'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** US14 (FR-088) export surface. */
export const EXPORT_FORMATS = ['json', 'csv', 'fhir'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_PARTS = ['chart', 'perio'] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

export const COHORT_KINDS = ['chart', 'perio', 'stability'] as const;
export type CohortKind = (typeof COHORT_KINDS)[number];

/** Audit F-004: the cohort optional perio exam type filter (spec X2: filters by date range and exam type). */
export const COHORT_EXAM_TYPES = ['initial', 're_evaluation', 'maintenance', 'custom'] as const;

export const COHORT_FORMATS = ['json', 'csv'] as const;
export type CohortFormat = (typeof COHORT_FORMATS)[number];

export const PERIO_EXPORT_FORMATS = ['qr'] as const;

export const MAX_IMPORT_FILE_SIZE = 5 * 1024 * 1024;

/** The subject's read grant the server checks before recording the `print` audit entry. */
export const REPORT_KIND_PERMISSION: Record<ReportKind, { resource: string; action: string }> = {
  chart: { resource: 'dental_chart', action: 'read' },
  chart_image: { resource: 'dental_chart', action: 'read' },
  perio_exam: { resource: 'perio_chart', action: 'read' },
  perio_image: { resource: 'perio_chart', action: 'read' },
  visit: { resource: 'encounters', action: 'read' },
  stability: { resource: 'perio_chart', action: 'read' },
  // 022 R12: billing documents — the invoice, its credit note and the statement need Invoices Read; a receipt needs Payments Read.
  invoice: { resource: 'invoices', action: 'read' },
  credit_note: { resource: 'invoices', action: 'read' },
  statement: { resource: 'invoices', action: 'read' },
  receipt: { resource: 'payments', action: 'read' },
  // v1.63.12 (§12 rule 46): the 80 mm collection ticket (*Payment receipt*) of a payment needs Payments Read, like the A4 receipt.
  ticket: { resource: 'payments', action: 'read' },
  // 025 rule 15: a printed *Reports* tab needs Reports Read (and the tab rule of its scope).
  business_report: { resource: 'reports', action: 'read' },
  // 038: both dermatology prints need Dermatology Read.
  skin_summary: { resource: 'derm_chart', action: 'read' },
  photo_consent: { resource: 'derm_chart', action: 'read' },
  // 053: printing, saving or re-printing a prescription needs Prescriptions Print.
  prescription: { resource: 'prescriptions', action: 'print' },
  // v1.63.14 (§29): the medical report and the review notice need Visit Documents Print; the detailed report (the visit's own data) needs Encounters Read.
  medical_report: { resource: 'visit_documents', action: 'print' },
  medical_rest_recommendation: { resource: 'visit_documents', action: 'print' },
  review_notice: { resource: 'visit_documents', action: 'print' },
  detailed_report: { resource: 'encounters', action: 'read' },
  // v1.63.16 (062 FR-052): the 3D model is the perio chart's; the cash summary and a collections slip need Payments Read (as the screens); a cash count slip needs Cash Counts Read.
  perio_model: { resource: 'perio_chart', action: 'read' },
  // 062 FR-030: the plan's PDF needs Treatment Plans Read, as the plan's page.
  treatment_plan: { resource: 'treatment_plans', action: 'read' },
  cash_summary: { resource: 'payments', action: 'read' },
  collections_slip: { resource: 'payments', action: 'read' },
  cash_count_slip: { resource: 'cash_counts', action: 'read' },
};
