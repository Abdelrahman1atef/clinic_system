import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ExternalLink, Mail, MessageCircle, MessageSquare, Megaphone, SearchX, Users } from 'lucide-react';
import type * as segmentsApi from '../../api/segments';
import { namePair } from '../../utils/names';
import {
  EmptyState, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow, buttonClassName,
} from '../ui';

/**
 * 024 contracts/ui.md `SegmentPreview` (MVP v1.19 §14 rule 10, FR-004): how many patients match, how many of them agreed
 * to marketing and may be reached on each channel, and the first patients by number with a link to each file. A
 * skeleton while counting; an empty state when nobody matches.
 */
export interface SegmentPreviewProps {
  preview: segmentsApi.Preview | null;
  loading: boolean;
  /** The table's title (the builder: *First patients*). */
  title?: string;
  /** Hide the sample table (a saved segment lists its patients page by page instead). */
  hideSample?: boolean;
}

export const PreviewStats = ({ count, marketing }: { count: number; marketing: segmentsApi.Eligible }) => {
  const { t } = useTranslation();
  return (
    <StatsGrid className="xl:grid-cols-5">
      <StatCard label={t('segments.preview.patients')} value={count} icon={<Users />} />
      <StatCard label={t('segments.preview.agreed')} value={marketing.opted_in} icon={<Megaphone />} iconVariant="amber" />
      <StatCard label={t('segments.preview.whatsapp')} value={marketing.whatsapp} icon={<MessageCircle />} iconVariant="green" />
      <StatCard label={t('segments.preview.sms')} value={marketing.sms} icon={<MessageSquare />} iconVariant="blue" />
      <StatCard label={t('segments.preview.email')} value={marketing.email} icon={<Mail />} iconVariant="neutral" />
    </StatsGrid>
  );
};

/** The patients table shared by the preview's sample and a saved segment's pages. */
export const PatientRowsTable = ({ items, rowOffset = 0 }: { items: segmentsApi.PatientRow[]; rowOffset?: number }) => {
  const { t, i18n } = useTranslation();
  return (
    <Table rowOffset={rowOffset}>
      <TableHead>
        <tr>
          <TableHeaderCell>{t('segments.preview.number')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.preview.name')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.preview.age')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.preview.phone')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.fields.city')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.fields.last_visit_date')}</TableHeaderCell>
          <TableHeaderCell>{t('segments.preview.marketing')}</TableHeaderCell>
          <TableHeaderCell align="end">
            <span className="sr-only">{t('common.actions')}</span>
          </TableHeaderCell>
        </tr>
      </TableHead>
      <TableBody>
        {items.map((p) => {
          const names = namePair(p.name, p.name_ar, i18n.language);
          return (
            <TableRow openOnClick key={p.id} data-testid={`segment-patient-${p.patient_number}`}>
              <TableCell>
                <span dir="ltr" className="tabular-nums">
                  {p.patient_number}
                </span>
              </TableCell>
              <TableCell>
                <div className="font-medium">{names.primary}</div>
                {names.secondary && (
                  <div lang={names.secondaryLang} dir={names.secondaryLang === 'ar' ? 'rtl' : 'ltr'} className="text-sm text-text-secondary">
                    {names.secondary}
                  </div>
                )}
              </TableCell>
              <TableCell>{p.age ?? '—'}</TableCell>
              <TableCell>
                <span dir="ltr">{p.phone}</span>
              </TableCell>
              <TableCell>{p.city ?? '—'}</TableCell>
              <TableCell>
                <span dir="ltr">{p.last_visit_date ?? '—'}</span>
              </TableCell>
              <TableCell>
                {p.marketing_opt_in ? (
                  <Check className="h-4 w-4 text-success" aria-label={t('segments.values.yes')} />
                ) : (
                  <span className="sr-only">{t('segments.values.no')}</span>
                )}
              </TableCell>
              <TableCell align="end">
                <Link data-row-details
                  to={`/patients/${p.id}`}
                  className={buttonClassName({ variant: 'ghost', size: 'sm', iconOnly: true })}
                  aria-label={t('segments.preview.open_patient_named', { name: names.primary })}
                  title={t('segments.preview.open_patient')}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </Link>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
};

export default function SegmentPreview({ preview, loading, title, hideSample }: SegmentPreviewProps) {
  const { t } = useTranslation();
  if (!preview) {
    return (
      <div className="flex flex-col gap-ds-3" aria-busy={loading || undefined} data-testid="segment-preview-loading">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        {!hideSample && <Skeleton variant="block" />}
      </div>
    );
  }
  return (
    <section aria-label={t('segments.preview.title')} aria-busy={loading || undefined} data-testid="segment-preview">
      <span className="sr-only" role="status" aria-live="polite">
        {loading ? t('common.loading') : t('segments.patients_count', { count: preview.count })}
      </span>
      <PreviewStats count={preview.count} marketing={preview.marketing} />
      {!hideSample &&
        (preview.count === 0 ? (
          <EmptyState icon={<SearchX />} title={t('segments.preview.empty')} />
        ) : (
          <TableCard title={title ?? t('segments.preview.sample')}>
            <PatientRowsTable items={preview.sample} />
          </TableCard>
        ))}
    </section>
  );
}
