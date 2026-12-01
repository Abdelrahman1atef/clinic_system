import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as patientImportsApi from '../../api/patient-imports';
import { saveBlob } from '../../utils/download';
import { exportErrorMessage } from '../../utils/exportError';
import { localToday } from '../../utils/date';
import {
  Alert, Button, Checkbox, SegmentedControl, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
  Pagination, useToast,
} from '../ui';

export interface PreviewTableProps {
  preview: patientImportsApi.PatientImportSummary;
  ticked: ReadonlySet<number>;
  onToggleTick: (n: number) => void;
}

const TAKE = 20;

/**
 * 026 US5 (contracts/ui.md *Patient import* Step 2 *Preview*): the counts, the Ready / Possible duplicates / Refused
 * groups paged from the server, duplicate rows ticked to import anyway, and the refused rows downloaded as CSV.
 */
export function PreviewTable({ preview, ticked, onToggleTick }: PreviewTableProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [group, setGroup] = useState<patientImportsApi.RowGroup>('ready');
  const [skip, setSkip] = useState(0);
  const [page, setPage] = useState<patientImportsApi.Page<patientImportsApi.ImportRow>>({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);

  useEffect(() => setSkip(0), [group, preview.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    patientImportsApi
      .rows(preview.id, group, { skip, take: TAKE })
      .then((result) => {
        if (!cancelled) setPage(result);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [preview.id, group, skip]);

  // 062 FR-050/FR-041: the name carries the day, never the preview's id; the same rows are offered as an Excel file too
  const downloadRefused = async (excel = false) => {
    try {
      const blob = await patientImportsApi.refusedRowsCsv(preview.id);
      if (excel) {
        const { buildXlsxFromCsv } = await import('../exchange/buildXlsx');
        await buildXlsxFromCsv(blob, `patient-import-refused-${localToday()}.xlsx`, { rtl: i18n.language === 'ar' });
      } else saveBlob(blob, `patient-import-refused-${localToday()}.csv`);
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    }
  };

  const pageCount = Math.max(1, Math.ceil(page.total / TAKE));
  const colSpan = group === 'duplicate' ? 5 : group === 'refused' ? 5 : 4;

  return (
    <div className="space-y-ds-4">
      <StatsGrid>
        <StatCard label={t('patient_import.stats.ready')} value={preview.ready_count} />
        <StatCard label={t('patient_import.stats.incomplete')} value={preview.incomplete_count} />
        <StatCard label={t('patient_import.stats.duplicate')} value={preview.duplicate_count} />
        <StatCard label={t('patient_import.stats.refused')} value={preview.refused_count} />
      </StatsGrid>

      {preview.ignored_columns.length > 0 && (
        <Alert variant="info">{t('patient_import.ignored_columns', { columns: preview.ignored_columns.join(', ') })}</Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <SegmentedControl
          name="patient-import-group"
          aria-label={t('patient_import.group_label')}
          value={group}
          onChange={(value) => value && setGroup(value as patientImportsApi.RowGroup)}
          options={[
            { value: 'ready', label: `${t('patient_import.groups.ready')} (${preview.ready_count})` },
            { value: 'duplicate', label: `${t('patient_import.groups.duplicate')} (${preview.duplicate_count})` },
            { value: 'refused', label: `${t('patient_import.groups.refused')} (${preview.refused_count})` },
          ]}
        />
        {group === 'refused' && preview.refused_count > 0 && (
          <>
            <Button variant="secondary" size="sm" onClick={() => void downloadRefused()}>
              {t('patient_import.download_refused')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void downloadRefused(true)}>
              {t('patient_import.download_refused_xlsx')}
            </Button>
          </>
        )}
      </div>

      <TableCard>
        <Table rowOffset={skip}>
          <TableHead>
            <TableRow>
              {group === 'duplicate' && <TableHeaderCell aria-label={t('patient_import.include_row')} />}
              <TableHeaderCell>{t('patient_import.column_row')}</TableHeaderCell>
              <TableHeaderCell>{t('patient_import.column_first_name')}</TableHeaderCell>
              <TableHeaderCell>{t('patient_import.column_last_name')}</TableHeaderCell>
              <TableHeaderCell>{t('patient_import.column_phone')}</TableHeaderCell>
              {group === 'duplicate' && <TableHeaderCell>{t('patient_import.match_column')}</TableHeaderCell>}
              {group === 'refused' && <TableHeaderCell>{t('patient_import.column_reason')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={colSpan}>
                  <Skeleton />
                </TableCell>
              </TableRow>
            ) : page.items.length === 0 ? (
              <TableEmpty message={t('patient_import.no_rows')} colSpan={colSpan} />
            ) : (
              page.items.map((row) => (
                <TableRow key={row.n} data-testid={`import-row-${row.n}`}>
                  {group === 'duplicate' && (
                    <TableCell>
                      <Checkbox
                        label=""
                        aria-label={t('patient_import.include_row')}
                        checked={ticked.has(row.n)}
                        onChange={() => onToggleTick(row.n)}
                      />
                    </TableCell>
                  )}
                  <TableCell>{row.n}</TableCell>
                  <TableCell>{row.values.first_name}</TableCell>
                  <TableCell>{row.values.last_name}</TableCell>
                  <TableCell dir="ltr">{row.values.phone}</TableCell>
                  {group === 'duplicate' && (
                    <TableCell>
                      {row.match?.kind === 'existing' && row.match.patient_id ? (
                        <Link to={`/patients/${row.match.patient_id}`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                          {t('patient_import.match_existing', { number: row.match.patient_number })}
                        </Link>
                      ) : row.match?.kind === 'row' ? (
                        <span>{t('patient_import.match_row', { row: row.match.row })}</span>
                      ) : null}
                    </TableCell>
                  )}
                  {group === 'refused' && (
                    <TableCell>{(row.reasons ?? []).map((r) => t(r.key, { ...(r.params ?? {}), defaultValue: r.key })).join('; ')}</TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>
      {pageCount > 1 && <Pagination page={skip / TAKE + 1} pageCount={pageCount} onChange={(p) => setSkip((p - 1) * TAKE)} />}
    </div>
  );
}

export default PreviewTable;
