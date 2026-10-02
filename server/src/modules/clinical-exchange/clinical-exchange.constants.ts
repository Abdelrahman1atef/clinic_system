/**
 * 021 US13/US14 — `clinical-exchange` module skeleton (spec §16, contracts/endpoints.md `POST /report-events`).
 * US14 extends this module with the FHIR/CSV/XLSX/QR export and JSON import routes (research R29).
 */

export const REPORT_KINDS = ['chart', 'perio_exam', 'visit', 'stability', 'chart_image', 'perio_image'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_FORMATS = ['pdf', 'png', 'svg'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** The subject's read grant the server checks before recording the `print` audit entry. */
export const REPORT_KIND_PERMISSION: Record<ReportKind, { resource: string; action: string }> = {
  chart: { resource: 'dental_chart', action: 'read' },
  chart_image: { resource: 'dental_chart', action: 'read' },
  perio_exam: { resource: 'perio_chart', action: 'read' },
  perio_image: { resource: 'perio_chart', action: 'read' },
  visit: { resource: 'encounters', action: 'read' },
  stability: { resource: 'perio_chart', action: 'read' },
};
