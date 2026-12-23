import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import * as reportsApi from '../../api/reports';
import { useAuth } from '../../context/AuthContext';
import type { BusinessReportFilters } from '../../reports/businessReportData';
import { loadOrganizationHeader, printPdf } from '../billing/reportHeaders';
import { exportErrorMessage } from '../../utils/exportError';
import { Button, useToast } from '../ui';
import type { PrintSource, ReportTab } from './reportTabs';

export interface PrintReportButtonProps {
  /** The open tab. */
  tab: ReportTab;
  /** The open tab's figures for the PDF; `null` until the tab has loaded (the button waits). */
  source: PrintSource | null;
  /** The page's filters, by name (period, grouping, branch, provider). */
  filters: BusinessReportFilters;
}

/**
 * 025 US7 (FR-036, FR-037; MVP v1.20 §15 rule 15; contracts/ui.md *PrintReportButton*): one click prints the open tab as
 * a bilingual PDF — the print is recorded first (`POST /report-events` kind `business_report`, audit `print` with the tab
 * and its period), then the PDF is built in the browser (letterhead, details, totals and every table) and handed to the
 * print dialog. A failed record never stops the print (as `ReportMenu`); a failed print says so.
 */
export function PrintReportButton({ tab, source, filters }: PrintReportButtonProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const print = async () => {
    if (!source) return;
    setBusy(true);
    try {
      // The outstanding list has no period: balances as they stand.
      const period = tab === 'outstanding' ? {} : { from: filters.from, to: filters.to };
      await reportsApi.recordPrint({ report: tab, ...period }).catch(() => undefined);
      await printPdf(async () => {
        const [input, organization, { buildBusinessReportBlob }] = await Promise.all([
          source(),
          loadOrganizationHeader(user?.organization, t('reports.tax_number')),
          import('../../reports/BusinessReport'),
        ]);
        return buildBusinessReportBlob({ ...input, filters, organization, rtl: i18n.language === 'ar', language: i18n.language, t });
      }, { preview: true });
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="secondary" size="sm" disabled={!source} isLoading={busy} onClick={() => void print()}>
      {!busy && <Printer className="h-4 w-4" aria-hidden="true" />}
      {t('reports.print.button')}
    </Button>
  );
}

export default PrintReportButton;
