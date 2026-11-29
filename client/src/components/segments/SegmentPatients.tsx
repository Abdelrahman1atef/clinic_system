import { useTranslation } from 'react-i18next';
import { SearchX } from 'lucide-react';
import type * as segmentsApi from '../../api/segments';
import { Badge, EmptyState, Pagination, Skeleton, TableCard } from '../ui';
import { PatientRowsTable } from './SegmentPreview';

/**
 * 024 contracts/ui.md `SegmentPatients` (FR-007): a saved segment's patients, evaluated when the page is opened, 25 a
 * page by patient number; each row opens the patient's file.
 */
export interface SegmentPatientsProps {
  page: segmentsApi.Page<segmentsApi.PatientRow> | null;
  loading: boolean;
  onPageChange: (page: number) => void;
}

export default function SegmentPatients({ page, loading, onPageChange }: SegmentPatientsProps) {
  const { t } = useTranslation();
  const current = page ? Math.floor(page.skip / page.take) + 1 : 1;
  const pageCount = page ? Math.max(1, Math.ceil(page.total / page.take)) : 1;
  return (
    <TableCard
      title={t('segments.patients.title')}
      actions={page && <Badge variant="secondary">{t('segments.patients_count', { count: page.total })}</Badge>}
      footer={pageCount > 1 ? <Pagination page={current} pageCount={pageCount} onChange={onPageChange} /> : undefined}
    >
      {!page ? (
        <div className="flex flex-col gap-ds-2 p-ds-4">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton />
          <Skeleton />
        </div>
      ) : page.total === 0 ? (
        <EmptyState icon={<SearchX />} title={t('segments.preview.empty')} />
      ) : (
        <div aria-busy={loading || undefined} data-testid="segment-patients">
          <PatientRowsTable items={page.items} rowOffset={page.skip} />
        </div>
      )}
    </TableCard>
  );
}
