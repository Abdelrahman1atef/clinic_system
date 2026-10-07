/**
 * 021 US13/US14 — `clinical-exchange` module skeleton (spec §16, contracts/endpoints.md `POST /report-events`).
 * US14 extends this module with the FHIR/CSV/XLSX/QR export and JSON import routes (research R29).
 */

export const REPORT_KINDS = ['chart', 'perio_exam', 'visit', 'stability', 'chart_image', 'perio_image', 'invoice', 'receipt', 'credit_note', 'statement'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_FORMATS = ['pdf', 'png', 'svg'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** US14 (FR-088) export surface. */
export const EXPORT_FORMATS = ['json', 'csv', 'fhir'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_PARTS = ['chart', 'perio'] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

export const COHORT_KINDS = ['chart', 'perio', 'stability'] as const;
export type CohortKind = (typeof COHORT_KINDS)[number];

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
};
