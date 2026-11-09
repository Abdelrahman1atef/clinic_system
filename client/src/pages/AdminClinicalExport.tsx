import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { usePermissions } from '../hooks/usePermissions';
import { exportCohort, type CohortFormat } from '../api/exchange';
import { isApiError } from '../api/client';
import { localToday } from '../utils/date';
import { jsonBlob, saveBlob } from '../utils/download';
import { exchangeHeaders } from '../components/exchange/exchangeHeaders';
import { Alert, Button, Input, PageHeader, Select } from '../components/ui';

const KINDS = ['chart', 'perio', 'stability'] as const;
const EXAM_TYPES = ['initial', 're_evaluation', 'maintenance', 'custom'] as const;

/**
 * 021 US14 (clinical_exchange) FR-088/FR-089: the cohort (multi-patient) export page — always anonymised,
 * gated behind `clinical_data:export_cohort` (Owner/Admin only). Gated both by the route (RequirePermission)
 * and internally, since the page may be rendered directly in tests without the route guard.
 */
export default function AdminClinicalExport() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();

  const [kind, setKind] = useState<string>(KINDS[0]);
  const [from, setFrom] = useState(localToday());
  const [to, setTo] = useState(localToday());
  const [examType, setExamType] = useState('');
  const [format, setFormat] = useState<CohortFormat | 'xlsx'>('json');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!can('clinical_data', 'export_cohort')) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Audit F-004 (spec X2): the exam type filter belongs to the perio data sets only.
      const filter = kind !== 'chart' && examType ? { exam_type: examType } : {};
      if (format === 'xlsx') {
        const rows = (await exportCohort({ kind, from, to, format: 'json', ...filter })) as Record<string, unknown>[];
        const { buildXlsx } = await import('../components/exchange/buildXlsx');
        await buildXlsx(rows, `cohort-export-${kind}-${localToday()}.xlsx`, { rtl: i18n.language === 'ar', headers: exchangeHeaders(rows, t) });
      } else {
        const result = await exportCohort({ kind, from, to, format, ...filter });
        // Audit 2026-10-19 (A6-02): the default JSON answer was fetched (and audited as an export) but never saved.
        if (result instanceof Blob) saveBlob(result, `cohort-export-${kind}-${localToday()}.csv`);
        else saveBlob(jsonBlob(result), `cohort-export-${kind}-${localToday()}.json`);
      }
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title={t('exchange.cohort.title')} icon={<Download />} subtitle={t('exchange.cohort.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex max-w-[520px] flex-col gap-ds-4">
        <Select
          name="cohort_kind"
          label={t('exchange.cohort.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={KINDS.map((k) => ({ value: k, label: t(`exchange.cohort.kind_${k}`) }))}
        />
        {kind !== 'chart' && (
          <Select
            name="cohort_exam_type"
            label={t('exchange.cohort.exam_type')}
            value={examType}
            onChange={(e) => setExamType(e.target.value)}
            options={[{ value: '', label: t('exchange.cohort.exam_type_any') }, ...EXAM_TYPES.map((k) => ({ value: k, label: t(`perio.exam_type.${k}`) }))]}
          />
        )}
        <Input name="cohort_from" type="date" label={t('exchange.cohort.from')} value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input name="cohort_to" type="date" label={t('exchange.cohort.to')} value={to} onChange={(e) => setTo(e.target.value)} />
        <Select
          name="cohort_format"
          label={t('exchange.cohort.format')}
          value={format}
          onChange={(e) => setFormat(e.target.value as CohortFormat | 'xlsx')}
          // Audit 2026-10-19 (A6-02): no FHIR — a cohort export answers JSON or CSV only (the API refused every FHIR request).
          options={[
            { value: 'json', label: t('exchange.export.format_json') },
            { value: 'csv', label: t('exchange.export.format_csv') },
            { value: 'xlsx', label: t('exchange.export.format_xlsx') },
          ]}
        />
        <div>
          <Button type="submit" isLoading={busy}>
            {t('exchange.cohort.export')}
          </Button>
        </div>
      </form>
    </div>
  );
}
