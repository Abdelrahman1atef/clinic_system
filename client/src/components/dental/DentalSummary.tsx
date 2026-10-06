import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { CHART_SUMMARY_GROUPINGS, setPreference, usePreference } from '../../preferences/store';
import { Badge, DetailCard, DetailRow, SegmentedControl } from '../ui';
import { describeMouth } from './chartText';
import { summarizeChart } from './summary';
import type { LabelMode } from './teeth';

/** Whole-mouth counts derived from the loaded teeth (FR-027, research R20); 021 US8 (FR-054): and the mouth in words,
 * grouped by jaw, quadrant or sextant as the user chose (`chart_summary_grouping`). */
export function DentalSummary({ teeth, labelMode = 'universal' }: { teeth: Tooth[]; labelMode?: LabelMode }) {
  const { t } = useTranslation();
  const summary = summarizeChart(teeth);
  const grouping = usePreference('chart_summary_grouping');
  const written = describeMouth(teeth, grouping, t, labelMode);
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
      <DetailRow
        full
        label={t('dental.summaryText.title')}
        value={
          <div className="space-y-ds-2">
            <SegmentedControl
              name="chart_summary_grouping"
              aria-label={t('dental.summaryText.grouping')}
              size="sm"
              value={grouping}
              onChange={(next) => next && setPreference('chart_summary_grouping', next)}
              options={CHART_SUMMARY_GROUPINGS.map((g) => ({ value: g, label: t(`dental.summaryText.groupings.${g}`) }))}
            />
            <dl className="space-y-ds-1" data-testid="summary-written">
              {written.map(({ group, label, text }) => (
                <div key={group} className="flex flex-wrap gap-x-ds-2">
                  <dt className="font-semibold text-text">{label}</dt>
                  <dd className="text-text-secondary">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        }
      />
    </DetailCard>
  );
}

export default DentalSummary;
