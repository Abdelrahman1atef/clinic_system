import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { Badge, DetailCard, DetailRow } from '../ui';
import { summarizeChart } from './summary';

/** Whole-mouth counts derived from the loaded teeth (FR-027, research R20). */
export function DentalSummary({ teeth }: { teeth: Tooth[] }) {
  const { t } = useTranslation();
  const summary = summarizeChart(teeth);
  return (
    <DetailCard title={t('dental.summary.title')}>
      <DetailRow label={t('dental.summary.present')} value={summary.present} />
      <DetailRow label={t('dental.summary.missing')} value={summary.missing} />
      <DetailRow label={t('dental.summary.implant')} value={summary.implant} />
      <DetailRow label={t('dental.summary.impacted_unerupted')} value={summary.impacted_unerupted} />
      <DetailRow label={t('dental.summary.teeth_with_open')} value={summary.teeth_with_open} full />
      <DetailRow
        full
        label={t('dental.summary.open_by_type')}
        value={
          summary.by_type.length === 0 ? (
            <span className="text-text-secondary">{t('dental.summary.no_open')}</span>
          ) : (
            <ul className="flex flex-wrap gap-ds-2" data-testid="summary-by-type">
              {summary.by_type.map(({ condition, teeth: count }) => (
                <li key={condition}>
                  <Badge variant="danger">{t('dental.summary.type_count', { label: t(`dental.condition_type.${condition}`), count })}</Badge>
                </li>
              ))}
            </ul>
          )
        }
      />
      <DetailRow
        full
        label={t('dental.summary.existing_work')}
        value={
          summary.by_kind.length === 0 ? (
            <span className="text-text-secondary">{t('dental.summary.no_work')}</span>
          ) : (
            <ul className="flex flex-wrap gap-ds-2" data-testid="summary-by-kind">
              {summary.by_kind.map(({ kind, teeth: count }) => (
                <li key={kind}>
                  <Badge variant="secondary">{t('dental.summary.type_count', { label: t(`dental.procedure_kind.${kind}`), count })}</Badge>
                </li>
              ))}
            </ul>
          )
        }
      />
    </DetailCard>
  );
}

export default DentalSummary;
