import { ReportDocument, ReportSection, ReportTable } from './ReportDocument';
import type { ReportOrganizationHeader } from './builders';
import type { Translate } from '../components/billing/status';
import { businessReportSections, type BusinessReportFilters, type BusinessReportInput } from './businessReportData';

export type BusinessReportProps = BusinessReportInput & {
  filters: BusinessReportFilters;
  organization: ReportOrganizationHeader | null;
  rtl: boolean;
  /** Interface language code (digits, dates and currency format). */
  language: string;
  t: Translate;
};

/**
 * 025 US7 (FR-036; MVP v1.20 §15 rule 15; research R9): a *Reports* tab as a PDF — the organisation's letterhead, the
 * report's title, its details (period, branch or *All branches*, provider when filtered, generated time), the tab's
 * totals and every table (no charts). Bilingual, right to left in Arabic. Rendered by `BusinessReport.tsx`.
 */
export const BusinessReport = ({ filters, organization, rtl, language, t, ...input }: BusinessReportProps) => {
  const sections = businessReportSections(input as BusinessReportInput, filters, t, language);
  return (
    <ReportDocument title={sections.title} rtl={rtl} organization={organization}>
      <ReportSection title={t('reports.print.details')} lines={sections.details} rtl={rtl} />
      <ReportSection title={t('reports.print.totals')} lines={sections.totals} rtl={rtl} />
      {sections.tables.map((table) => (
        <ReportTable key={table.key} title={table.title} columns={table.columns} rows={table.rows} total={table.total} note={table.note} repeatHead rtl={rtl} />
      ))}
    </ReportDocument>
  );
};
