import type { ReportFiltersValue } from './ReportFilters';
import { DEFAULT_PRESET, GROUP_BY, PERIOD_CHOICES, defaultGrouping, isPeriodPreset, presetRange, type GroupBy, type PeriodChoice } from './periods';
import { DEFAULT_WEEK_STARTS_ON } from '../../utils/date';
import type { ReportTab, ReportTabFilters } from './reportTabs';

/**
 * 025 research R12 (FR-031): the *Reports* page keeps its filters in the address — `tab`, `period`, `from`, `to`,
 * `group_by`, `branch_id`, `provider_id` — so a report can be bookmarked and shared. A preset period is stored by name
 * only (*This month* opened next month is next month's), a custom one by its dates.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[0-9a-fA-F-]{8,64}$/;

const isDate = (value: string | null): value is string => !!value && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** The filters an address describes on `today` (anything malformed falls back to *This month*, every branch and provider). */
export const readFilters = (params: URLSearchParams, today: string, weekStartsOn: number = DEFAULT_WEEK_STARTS_ON): ReportFiltersValue => {
  const requested = params.get('period');
  let period: PeriodChoice = requested && (PERIOD_CHOICES as readonly string[]).includes(requested) ? (requested as PeriodChoice) : DEFAULT_PRESET;
  let range = isPeriodPreset(period) ? presetRange(period, today, weekStartsOn) : null;
  if (!range) {
    const from = params.get('from');
    const to = params.get('to');
    if (isDate(from) && isDate(to)) range = { from, to };
    else {
      period = DEFAULT_PRESET;
      range = presetRange(DEFAULT_PRESET, today, weekStartsOn);
    }
  }
  const groupBy = params.get('group_by');
  const branch = params.get('branch_id');
  const provider = params.get('provider_id');
  return {
    period,
    ...range,
    group_by: groupBy && (GROUP_BY as readonly string[]).includes(groupBy) ? (groupBy as GroupBy) : null,
    branch_id: branch && ID.test(branch) ? branch : '',
    provider_id: provider && ID.test(provider) ? provider : '',
  };
};

export type AddressPatch = Partial<ReportFiltersValue> & { tab?: ReportTab };

/** The address after a change of tab or filters (other parameters kept). */
export const writeFilters = (previous: URLSearchParams, patch: AddressPatch): URLSearchParams => {
  const next = new URLSearchParams(previous);
  const put = (key: string, value: string | null | undefined) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  if (patch.tab !== undefined) put('tab', patch.tab);
  if (patch.period !== undefined && patch.period !== 'custom') {
    // A preset is stored by name: its dates follow the day the address is opened.
    next.set('period', patch.period);
    next.delete('from');
    next.delete('to');
  } else if (patch.period === 'custom' || patch.from !== undefined || patch.to !== undefined) {
    // Custom, or dates given while a preset is on: the period becomes custom with the dates written.
    next.set('period', 'custom');
    if (patch.from !== undefined) put('from', patch.from);
    if (patch.to !== undefined) put('to', patch.to);
  }
  if (patch.group_by !== undefined) put('group_by', patch.group_by);
  if (patch.branch_id !== undefined) put('branch_id', patch.branch_id);
  if (patch.provider_id !== undefined) put('provider_id', patch.provider_id);
  return next;
};

/** Switching to *Custom* keeps the dates on screen: they are written with it. */
export const customPatch = (current: ReportFiltersValue): AddressPatch => ({ period: 'custom', from: current.from, to: current.to });

/** What a tab body runs with: the grouping resolved, the branch and provider as ids or `null`. */
export const tabFilters = (value: ReportFiltersValue, withProvider: boolean): ReportTabFilters => ({
  from: value.from,
  to: value.to,
  group_by: value.group_by ?? (value.from <= value.to ? defaultGrouping(value.from, value.to) : 'day'),
  branch_id: value.branch_id || null,
  provider_id: withProvider ? value.provider_id || null : null,
});
