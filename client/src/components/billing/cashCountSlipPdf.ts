import type { CashCount } from '../../api/cash-counts';
import { recordReportEvent } from '../../api/report-events';
import { localToday } from '../../utils/date';
import { clockTime } from '../reports/format';
import { loadOrganizationHeader, printPdf } from './reportHeaders';
import type { Translate } from './status';

export interface CashCountSlipInput {
  count: CashCount;
  currency: string;
  /** Known from the cash position when the count was just made; a count itself does not carry it. */
  employeeNumber?: string | null;
  organization: { id: string; name: string; name_ar: string | null; tax_id?: string | null } | null | undefined;
  rtl: boolean;
  language: string;
  formatTime: (hhmm: string) => string;
  t: Translate;
}

/**
 * v1.63.13 (MVP §12 rule 47): prints the hand-over slip of a cash count (not about a patient). 062 (FR-052): the `cash_count_slip` event is
 * recorded first (subject = the count), never blocking the print.
 * `@react-pdf/renderer` stays a lazy chunk: the report is imported only here, when someone prints.
 */
export const printCashCountSlip = ({ count, currency, employeeNumber, organization, rtl, language, formatTime, t }: CashCountSlipInput): Promise<void> => {
  void recordReportEvent({ kind: 'cash_count_slip', subject_id: count.id, format: 'pdf' }).catch(() => undefined);
  return printPdf(async () => {
    const [{ buildCashCountSlipBlob }, header] = await Promise.all([import('../../reports/CollectionsSlipReport'), loadOrganizationHeader(organization, t('reports.tax_number'))]);
    return buildCashCountSlipBlob({
      count,
      currency,
      employeeNumber,
      organization: header,
      rtl,
      language,
      printedAt: `${localToday()} ${formatTime(clockTime(new Date().toISOString()))}`,
      formatTime,
      t,
    });
  });
};
