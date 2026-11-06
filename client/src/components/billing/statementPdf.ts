import * as invoicesApi from '../../api/invoices';
import type { ReportPatientHeader } from '../../reports/builders';
import { loadOrganizationHeader } from './reportHeaders';
import type { Translate } from './status';

export interface PatientStatementPdfInput {
  patient: ReportPatientHeader;
  /** The session's organisation (letterhead). */
  organization: { id: string; name: string; name_ar: string | null; tax_id?: string | null } | null | undefined;
  t: Translate;
  language: string;
  /** The visit the statement is opened from (its row is starred). */
  highlightVisitId?: string;
}

/**
 * v1.63.11 (MVP §12 rule 45): the patient's account statement as a PDF - read from the API (a doctor gets their own tables only), with the
 * clinic's letterhead. `@react-pdf/renderer` stays a lazy chunk: the report is imported only here, when a menu item needs it.
 */
export const buildPatientStatementBlob = async ({ patient, organization, t, language, highlightVisitId }: PatientStatementPdfInput): Promise<Blob> => {
  const [{ buildStatementReportBlob }, header, statement] = await Promise.all([
    import('../../reports/StatementReport'),
    loadOrganizationHeader(organization, t('reports.tax_number')),
    invoicesApi.statement(patient.id),
  ]);
  return buildStatementReportBlob({
    statement,
    patient,
    organization: header,
    currency: statement.currency,
    rtl: language === 'ar',
    language,
    t,
    highlightVisitId,
  });
};
