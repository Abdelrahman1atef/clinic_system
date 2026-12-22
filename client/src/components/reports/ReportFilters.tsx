import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { GroupBy, PersonRef } from '../../api/reports';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { namePair } from '../../utils/names';
import { Alert, FilterBar, FilterBarItem, Input, SegmentedControl, Select } from '../ui';
import {
  GROUP_BY, MAX_DAY_GROUPING_DAYS, PERIOD_CHOICES, defaultGrouping, isPeriodPreset, periodLength, presetRange, type PeriodChoice,
} from './periods';

export interface ReportFiltersValue {
  period: PeriodChoice;
  from: string;
  to: string;
  /** `null` = the default for the period's length (day up to 31 days, week up to 92, else month). */
  group_by: GroupBy | null;
  /** `''` = every branch. */
  branch_id: string;
  /** `''` = every provider. */
  provider_id: string;
}

export interface BranchOption {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface ReportFiltersProps {
  value: ReportFiltersValue;
  onChange: (patch: Partial<ReportFiltersValue>) => void;
  /** The clinic's today (`YYYY-MM-DD`) — the presets' end. */
  today: string;
  /** The clinic's first day of the week (0 Sunday … 6 Saturday) — where *This week* starts (owner decision 2026-12-22). */
  weekStartsOn: number;
  /** The organisation's branches; the branch control shows only when there is more than one. */
  branches: readonly BranchOption[];
  /** `null` hides the provider control (a doctor's own practice, tabs without a provider filter). */
  providers: readonly PersonRef[] | null;
  /** The period and grouping controls (Outstanding has no period). */
  showPeriod?: boolean;
  showGrouping?: boolean;
  /** The last failed report request — its field errors show under the controls. */
  error?: unknown;
}

/**
 * 025 contracts/ui.md (*ReportFilters*, FR-029, FR-031, D6, D7): the filter bar of every report tab — the period (*Today*,
 * *This week*, *This month*, *Last month*, *This year*, *Custom* with two dates), the grouping (*Day* is offered up to
 * 92 days), the branch (only for an organisation with several) and the provider (Owner, Admin and the accountant, on
 * the tabs that take one). Every change goes straight to the page's address; the server's field errors show under the
 * control they name.
 */
export function ReportFilters({ value, onChange, today, weekStartsOn, branches, providers, showPeriod = true, showGrouping = true, error }: ReportFiltersProps) {
  const { t, i18n } = useTranslation();
  const { fieldErrors, setFromError, reset } = useFieldErrors();

  useEffect(() => {
    if (error) setFromError(error);
    else reset();
  }, [error, setFromError, reset]);

  const choosePeriod = (choice: PeriodChoice | null) => {
    if (!choice) return;
    if (isPeriodPreset(choice)) onChange({ period: choice, ...presetRange(choice, today, weekStartsOn), group_by: null });
    else onChange({ period: 'custom' });
  };

  const length = periodLength(value.from, value.to);
  const dayTooLong = length > MAX_DAY_GROUPING_DAYS;
  const grouping = value.group_by ?? (value.from <= value.to ? defaultGrouping(value.from, value.to) : 'day');
  const custom = value.period === 'custom';
  const name = (p: BranchOption | PersonRef) => namePair(p.name, p.name_ar, i18n.language).primary;

  // A server error about a control that is not on screen (e.g. the dates of a preset) still needs saying.
  const hiddenErrors = [
    !custom || !showPeriod ? fieldErrors.from : undefined,
    !custom || !showPeriod ? fieldErrors.to : undefined,
    !showGrouping ? fieldErrors.group_by : undefined,
  ].filter(Boolean);

  // Nothing to choose (e.g. *Outstanding* in a one-branch clinic for the accountant): no empty bar.
  const anyControl = showPeriod || branches.length > 1 || providers !== null;

  return (
    <>
      {anyControl && (
        <FilterBar>
          {showPeriod && (
            <FilterBarItem>
              <SegmentedControl<PeriodChoice>
                name="report-period"
                label={t('reports.filters.period')}
                wrap
                options={PERIOD_CHOICES.map((choice) => ({ value: choice, label: t(`reports.periods.${choice}`) }))}
                value={value.period}
                onChange={choosePeriod}
              />
            </FilterBarItem>
          )}
          {showPeriod && custom && (
            <>
              <FilterBarItem>
                <Input
                  type="date"
                  name="from"
                  dir="ltr"
                  label={t('reports.filters.from')}
                  value={value.from}
                  max={value.to || undefined}
                  error={fieldErrors.from}
                  onChange={(e) => e.target.value && onChange({ from: e.target.value, group_by: null })}
                />
              </FilterBarItem>
              <FilterBarItem>
                <Input
                  type="date"
                  name="to"
                  dir="ltr"
                  label={t('reports.filters.to')}
                  value={value.to}
                  min={value.from || undefined}
                  error={fieldErrors.to}
                  onChange={(e) => e.target.value && onChange({ to: e.target.value, group_by: null })}
                />
              </FilterBarItem>
            </>
          )}
          {showPeriod && showGrouping && (
            <FilterBarItem>
              <SegmentedControl<GroupBy>
                name="report-group-by"
                label={t('reports.filters.group_by')}
                options={GROUP_BY.map((g) => ({ value: g, label: t(`reports.grouping.${g}`), disabled: g === 'day' && dayTooLong }))}
                value={grouping}
                hint={dayTooLong ? t('reports.filters.day_limit') : undefined}
                error={fieldErrors.group_by}
                onChange={(g) => g && onChange({ group_by: g })}
              />
            </FilterBarItem>
          )}
          {branches.length > 1 && (
            <FilterBarItem>
              <Select
                name="branch_id"
                label={t('reports.filters.branch')}
                value={value.branch_id}
                error={fieldErrors.branch_id}
                options={[{ value: '', label: t('reports.filters.all_branches') }, ...branches.map((b) => ({ value: b.id, label: name(b) }))]}
                onChange={(e) => onChange({ branch_id: e.target.value })}
              />
            </FilterBarItem>
          )}
          {providers && (
            <FilterBarItem>
              <Select
                name="provider_id"
                label={t('reports.filters.provider')}
                value={value.provider_id}
                error={fieldErrors.provider_id}
                options={[{ value: '', label: t('reports.filters.all_providers') }, ...providers.map((p) => ({ value: p.id, label: name(p) }))]}
                onChange={(e) => onChange({ provider_id: e.target.value })}
              />
            </FilterBarItem>
          )}
        </FilterBar>
      )}
      {hiddenErrors.length > 0 && (
        <Alert variant="error" className="mb-ds-4">
          {hiddenErrors.join(' ')}
        </Alert>
      )}
    </>
  );
}

export default ReportFilters;
