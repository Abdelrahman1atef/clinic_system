import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { Alert, Button, Checkbox, Popover, Select } from '../ui';
import { usePermissions } from '../../hooks/usePermissions';
import { exportPatientData, type ExchangeFormat, type ExchangePart } from '../../api/exchange';
import { isApiError } from '../../api/client';
import { jsonBlob, saveBlob } from '../../utils/download';
import { localToday } from '../../utils/date';
import { exchangeHeaders } from './exchangeHeaders';

export interface ExportMenuProps {
  patientId: string;
  /** 062 FR-040: what the page it is opened on is about - the chart tab sends `chart` (the default), the perio exam page `perio`. */
  parts?: ExchangePart[];
  /** The patient's file number, in the name of an identified file (an anonymised file carries no number). */
  fileNumber?: string;
}

/**
 * 021 US14 (clinical_exchange) FR-088/FR-089: the entry point to exporting one patient's chart/perio data.
 * Hidden unless the user holds `clinical_data:export` or `clinical_data:export_anonymised`; a user with only
 * the anonymised grant cannot turn the *anonymise* toggle off.
 */
export const ExportMenu = ({ patientId, parts = ['chart'], fileNumber }: ExportMenuProps) => {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canExport = can('clinical_data', 'export');
  const canExportAnonymised = can('clinical_data', 'export_anonymised');

  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [anonymise, setAnonymise] = useState(true);
  const [format, setFormat] = useState<ExchangeFormat | 'xlsx'>('json');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canExport && !canExportAnonymised) return null;

  const anonymiseLocked = !canExport;

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const anonymised = anonymiseLocked ? true : anonymise;
      // 062 FR-040: `clinical-export-<file number | anonymised>-<parts>-<day>.<ext>` - whose file, what it holds, when; never the patient's id
      const fileName = (extension: string) => `${['clinical-export', anonymised ? 'anonymised' : fileNumber, parts.join('+'), localToday()].filter(Boolean).join('-')}.${extension}`;
      if (format === 'xlsx') {
        const rows = (await exportPatientData(patientId, { format: 'json', parts, anonymise: anonymised })) as Record<string, unknown>[];
        const { buildXlsx } = await import('./buildXlsx');
        await buildXlsx(rows, fileName('xlsx'), { rtl: i18n.language === 'ar', headers: exchangeHeaders(rows, t) });
      } else {
        const result = await exportPatientData(patientId, { format, parts, anonymise: anonymised });
        // Audit 2026-10-19 (A6-02): the JSON and FHIR answers were fetched (and audited as an export) but never saved.
        if (result instanceof Blob) saveBlob(result, fileName('csv'));
        else if (format === 'fhir') saveBlob(jsonBlob(result, 'application/fhir+json'), fileName('fhir.json'));
        else saveBlob(jsonBlob(result), fileName('json'));
      }
      setOpen(false);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button ref={anchorRef} variant="secondary" onClick={() => setOpen((v) => !v)}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {t('exchange.export.title')}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchorRef} label={t('exchange.export.title')} trapFocus>
        <div className="flex min-w-[220px] flex-col gap-ds-3">
          {error && <Alert variant="error">{error}</Alert>}
          <Select
            name="exchange_format"
            label={t('exchange.export.format')}
            value={format}
            onChange={(e) => setFormat(e.target.value as ExchangeFormat | 'xlsx')}
            options={[
              { value: 'json', label: t('exchange.export.format_json') },
              { value: 'csv', label: t('exchange.export.format_csv') },
              { value: 'fhir', label: t('exchange.export.format_fhir') },
              { value: 'xlsx', label: t('exchange.export.format_xlsx') },
            ]}
          />
          <Checkbox
            label={t('exchange.export.anonymise')}
            checked={anonymiseLocked ? true : anonymise}
            disabled={anonymiseLocked}
            onChange={(e) => setAnonymise(e.target.checked)}
          />
          <p className="max-w-xs text-sm text-text-secondary">{t('exchange.export.pseudonymised_note')}</p>
          <Button onClick={() => void handleExport()} isLoading={busy}>
            {t('exchange.export.download')}
          </Button>
        </div>
      </Popover>
    </>
  );
};

export default ExportMenu;
