import { useTranslation } from 'react-i18next';
import type { TodayCard } from '../../api/appointments';
import { SegmentedControl } from '../ui';
import { groupOf } from './todayGroups';
import { WAITING_FILTERS, WAITING_GROUPS, type WaitingFilter } from './waitingShared';

interface WaitingFiltersProps {
  cards: TodayCard[];
  value: WaitingFilter;
  onChange: (filter: WaitingFilter) => void;
}

export function WaitingFilters({ cards, value, onChange }: WaitingFiltersProps) {
  const { t } = useTranslation();
  const groups = cards.map((card) => groupOf(card.appointment.status));
  return (
    <SegmentedControl
      name="waiting_filter"
      aria-label={t('waiting.filter_label')}
      size="sm"
      value={value}
      wrap
      options={WAITING_FILTERS.map((filter) => ({
        value: filter,
        label: (
          <span className="inline-flex items-center gap-ds-1">
            {t(`waiting.filters.${filter}`)}
            <span className="tabular-nums">{groups.filter((group) => WAITING_GROUPS[filter].includes(group)).length}</span>
          </span>
        ),
      }))}
      onChange={(filter) => filter && onChange(filter)}
    />
  );
}
