import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { downloadCsv, type ReportPath } from '../../api/reports';
import { isApiError } from '../../api/client';
import { saveBlob } from '../../utils/download';
import { Button, useToast } from '../ui';

export interface CsvButtonProps {
  /** The report route the table comes from. */
  path: ReportPath;
  /** The same filters as the table on screen (period, grouping, branch, provider, …). */
  params: Record<string, unknown>;
  /** Which table of the report (`periods`, `methods`, `list`, …); the route's first table when left out. */
  part?: string;
  /** The table's name, for the button's accessible name (*Download By doctor as CSV*). */
  table?: string;
}

/**
 * 025 contracts/ui.md (*CsvButton*, FR-035, D13): one click downloads a report table as a CSV file — the server builds
 * it with the same filters and scope as the screen, in the user's language, and records the download in the audit log.
 * A refusal (e.g. more than 10 000 rows) shows the server's reason.
 */
export function CsvButton({ path, params, part, table }: CsvButtonProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = async (excel = false) => {
    setBusy(true);
    try {
      const file = await downloadCsv(path, part ? { ...params, part } : params);
      if (excel) {
        // 062 FR-041: the same table as an Excel file (typed cells, right-to-left in Arabic), built from the file the server just produced
        const { buildXlsxFromCsv } = await import('../exchange/buildXlsx');
        await buildXlsxFromCsv(file.blob, file.fileName.replace(/\.csv$/i, '.xlsx'), { rtl: i18n.language === 'ar' });
      } else saveBlob(file.blob, file.fileName);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected'), duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        isLoading={busy}
        onClick={() => void run()}
        aria-label={table ? t('reports.csv.download_named', { table }) : undefined}
      >
        {!busy && <Download className="h-4 w-4" aria-hidden="true" />}
        {t('reports.csv.download')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        isLoading={busy}
        onClick={() => void run(true)}
        aria-label={table ? t('reports.csv.download_xlsx_named', { table }) : undefined}
      >
        {!busy && <Download className="h-4 w-4" aria-hidden="true" />}
        {t('reports.csv.download_xlsx')}
      </Button>
    </>
  );
}

export default CsvButton;
