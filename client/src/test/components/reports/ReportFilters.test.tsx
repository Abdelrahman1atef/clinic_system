import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReportFilters, type ReportFiltersProps, type ReportFiltersValue } from '../../../components/reports/ReportFilters';
import { makeApiError } from '../../mocks/api';
import { switchLanguage, t } from '../../setup';
import { DEFAULT_WEEK_STARTS_ON } from '../../../utils/date';

const TODAY = '2026-10-08';
const thisMonth: ReportFiltersValue = { period: 'this_month', from: '2026-10-01', to: TODAY, group_by: null, branch_id: '', provider_id: '' };
const BRANCHES = [
  { id: 'b1', name: 'Main', name_ar: 'الرئيسي' },
  { id: 'b2', name: 'North', name_ar: null },
];
const PROVIDERS = [
  { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي' },
  { id: 'p2', name: 'Omar Saleh', name_ar: null },
];

const renderFilters = (props: Partial<ReportFiltersProps> = {}) => {
  const onChange = vi.fn();
  const utils = render(
    <ReportFilters value={thisMonth} onChange={onChange} today={TODAY} weekStartsOn={DEFAULT_WEEK_STARTS_ON} branches={[BRANCHES[0]]} providers={null} {...props} />
  );
  return { onChange, ...utils };
};

const group = (label: string) => screen.getByRole('radiogroup', { name: label });

/** 025 contracts/ui.md (*ReportFilters*, FR-029, FR-031, D6, D7). */
describe('<ReportFilters>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('offers the five presets and Custom, the chosen one checked', () => {
    renderFilters();
    const periods = within(group(t('reports.filters.period'))).getAllByRole('radio');
    expect(periods.map((r) => r.textContent)).toEqual(['Today', 'This week', 'This month', 'Last month', 'This year', 'Custom']);
    expect(within(group(t('reports.filters.period'))).getByRole('radio', { name: 'This month' })).toHaveAttribute('aria-checked', 'true');
  });

  it('sets a preset’s dates and returns the grouping to its default', async () => {
    const { onChange } = renderFilters({ value: { ...thisMonth, group_by: 'month' } });
    await userEvent.click(screen.getByRole('radio', { name: 'Last month' }));
    expect(onChange).toHaveBeenCalledWith({ period: 'last_month', from: '2026-09-01', to: '2026-09-30', group_by: null });
    // Owner decision 2026-12-22: *This week* starts on the clinic's first day of the week — Saturday by default (8 October is a Thursday).
    await userEvent.click(screen.getByRole('radio', { name: 'This week' }));
    expect(onChange).toHaveBeenLastCalledWith({ period: 'this_week', from: '2026-10-03', to: TODAY, group_by: null });
  });

  it('starts *This week* on the clinic\'s own first day of the week', async () => {
    const { onChange } = renderFilters({ weekStartsOn: 0 });
    await userEvent.click(screen.getByRole('radio', { name: 'This week' }));
    expect(onChange).toHaveBeenLastCalledWith({ period: 'this_week', from: '2026-10-04', to: TODAY, group_by: null });
  });

  it('shows two left-to-right date fields for Custom and sends each change', async () => {
    const { onChange, rerender } = renderFilters();
    expect(screen.queryByLabelText(t('reports.filters.from'))).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    expect(onChange).toHaveBeenCalledWith({ period: 'custom' });
    rerender(
      <ReportFilters value={{ ...thisMonth, period: 'custom' }} onChange={onChange} today={TODAY} weekStartsOn={DEFAULT_WEEK_STARTS_ON} branches={[]} providers={null} />
    );
    const from = screen.getByLabelText(t('reports.filters.from'));
    expect(from).toHaveAttribute('dir', 'ltr');
    expect(from).toHaveValue('2026-10-01');
    expect(screen.getByLabelText(t('reports.filters.to'))).toHaveValue(TODAY);
    fireEvent.change(from, { target: { value: '2026-09-15' } });
    expect(onChange).toHaveBeenLastCalledWith({ from: '2026-09-15', group_by: null });
  });

  it('checks the default grouping for the length and lets the user change it', async () => {
    const { onChange } = renderFilters({ value: { ...thisMonth, period: 'custom', from: '2026-09-01', to: TODAY } });
    const grouping = group(t('reports.filters.group_by'));
    expect(within(grouping).getByRole('radio', { name: 'Week' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(grouping).getByRole('radio', { name: 'Month' }));
    expect(onChange).toHaveBeenCalledWith({ group_by: 'month' });
  });

  it('turns Day off over 92 days and says why', () => {
    renderFilters({ value: { ...thisMonth, period: 'this_year', from: '2026-01-01', to: TODAY } });
    const grouping = group(t('reports.filters.group_by'));
    expect(within(grouping).getByRole('radio', { name: 'Day' })).toBeDisabled();
    expect(within(grouping).getByRole('radio', { name: 'Month' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(t('reports.filters.day_limit'))).toBeInTheDocument();
  });

  it('hides the grouping and the period where the tab has none', () => {
    const { unmount } = renderFilters({ showGrouping: false });
    expect(screen.queryByRole('radiogroup', { name: t('reports.filters.group_by') })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: t('reports.filters.period') })).toBeInTheDocument();
    unmount();
    // Outstanding: no period, so no grouping either — the branch stays.
    renderFilters({ showPeriod: false, branches: BRANCHES });
    expect(screen.queryAllByRole('radiogroup')).toHaveLength(0);
    expect(screen.getByLabelText(t('reports.filters.branch'))).toBeInTheDocument();
  });

  it('offers the branch only when the organisation has more than one', async () => {
    const { onChange, unmount } = renderFilters({ branches: BRANCHES });
    const select = screen.getByLabelText(t('reports.filters.branch'));
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All branches', 'Main', 'North']);
    await userEvent.selectOptions(select, 'b2');
    expect(onChange).toHaveBeenCalledWith({ branch_id: 'b2' });
    unmount();
    renderFilters({ branches: [BRANCHES[0]] });
    expect(screen.queryByLabelText(t('reports.filters.branch'))).toBeNull();
  });

  it('offers the provider only when given the list (never to a doctor)', async () => {
    const { onChange, unmount } = renderFilters({ providers: PROVIDERS });
    const select = screen.getByLabelText(t('reports.filters.provider'));
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All providers', 'Sara Ali', 'Omar Saleh']);
    await userEvent.selectOptions(select, 'p1');
    expect(onChange).toHaveBeenCalledWith({ provider_id: 'p1' });
    unmount();
    renderFilters({ providers: null });
    expect(screen.queryByLabelText(t('reports.filters.provider'))).toBeNull();
  });

  it('shows the server’s field errors under the control they name', () => {
    const error = makeApiError(422, 'Validation failed', { to: 'A report can cover at most 366 days', group_by: 'Daily rows are available for periods of up to 92 days' });
    renderFilters({ value: { ...thisMonth, period: 'custom', from: '2025-01-01', to: TODAY }, error });
    expect(screen.getByLabelText(t('reports.filters.to'))).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('A report can cover at most 366 days')).toBeInTheDocument();
    expect(group(t('reports.filters.group_by'))).toHaveAttribute('aria-invalid', 'true');
  });

  it('says a date error out loud when the dates are not on screen (a preset)', () => {
    renderFilters({ error: makeApiError(422, 'Validation failed', { to: 'The end date cannot be before the start date' }) });
    expect(screen.getByRole('alert')).toHaveTextContent('The end date cannot be before the start date');
  });

  it('renders in Arabic with Arabic names', async () => {
    await switchLanguage('ar');
    renderFilters({ branches: BRANCHES, providers: PROVIDERS });
    expect(screen.getByRole('radio', { name: 'هذا الشهر' })).toHaveAttribute('aria-checked', 'true');
    expect(within(screen.getByLabelText(t('reports.filters.provider'))).getByRole('option', { name: 'سارة علي' })).toBeInTheDocument();
    expect(within(screen.getByLabelText(t('reports.filters.branch'))).getByRole('option', { name: 'الرئيسي' })).toBeInTheDocument();
  });
});
