import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { RevenueTab } from '../../../components/reports/RevenueTab';
import type { ReportTabFilters, ReportTabProps } from '../../../components/reports/reportTabs';
import * as reportsApi from '../../../api/reports';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { GENERATED_AT, OMAR, SARA, byCategoryAnswer, byDoctorAnswer, byServiceAnswer, revenueAnswer } from './fixtures';
import { accountantUser, doctorWithReports, ownerWithReports } from './users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, revenue: vi.fn(), revenueByDoctor: vi.fn(), revenueByService: vi.fn() };
});

const FILTERS: ReportTabFilters = { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: null, provider_id: null };

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

const render = (props: Partial<ReportTabProps> = {}, user = ownerWithReports) => {
  const all: ReportTabProps = { filters: FILTERS, scope: 'all', onGenerated: vi.fn(), onError: vi.fn(), onFilter: vi.fn(), ...props };
  renderPage(<RevenueTab {...all} />, { route: '/reports', path: '/reports', user, extraRoutes: <Route path="*" element={<Where />} /> });
  return all;
};

const section = (name: string) => screen.findByRole('region', { name });
/** The table row naming `text` (the chart beside the table repeats the period labels). */
const rowOf = (container: HTMLElement, text: string | RegExp) =>
  within(container)
    .getAllByText(text)
    .map((el) => el.closest('tr'))
    .find((row): row is HTMLTableRowElement => row !== null) as HTMLElement;

/**
 * 025 US2 (FR-008–FR-015; contracts/ui.md *RevenueTab*): the totals with their change, the chart beside the period table
 * (a day row opens that day's cash summary), *By doctor* (a name filters the page; the doctor's own row and *Open My
 * income*), *By service* (services / categories with the reconciling rows) and *By payment method*.
 */
describe('<RevenueTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.revenue).mockReset().mockResolvedValue(revenueAnswer());
    vi.mocked(reportsApi.revenueByDoctor).mockReset().mockResolvedValue(byDoctorAnswer());
    vi.mocked(reportsApi.revenueByService).mockReset().mockImplementation(async (params) => (params?.group === 'category' ? byCategoryAnswer() : byServiceAnswer()));
  });

  it('shows the totals with their change against the comparison period (FR-008, FR-010)', async () => {
    render();
    // A StatCard: the label, then the value (`dir="ltr"`), then the hint.
    const stat = (label: string) =>
      screen.getAllByText(label).find((el) => el.nextElementSibling?.getAttribute('dir') === 'ltr')?.parentElement as HTMLElement;
    await waitFor(() => expect(stat('Net billed')).toBeTruthy());
    expect(reportsApi.revenue).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: undefined, provider_id: undefined, fresh: false });
    expect(stat('Net billed')).toHaveTextContent(/1,100\.00/);
    expect(stat('Net billed')).toHaveTextContent(/▲ Up 10% vs 1\s?–\s?3 Sept 2026/);
    expect(stat('Collected')).toHaveTextContent(/▲ Up 60%/);
    expect(stat('Collected')).toHaveTextContent(/From patients SAR\s?500\.00 · From insurers SAR\s?300\.00/);
    expect(stat('Collection ratio')).toHaveTextContent('72.7%');
    expect(stat('Collection ratio')).toHaveTextContent(/▲ Up 22\.7 pts/);
  });

  it('draws the chart beside the period table; a day opens that day\'s cash summary (FR-015)', async () => {
    render();
    const periods = await section(t('reports.revenue.by_period'));
    expect(within(periods).getByRole('img', { name: /Net billed and collected/ })).toBeInTheDocument();
    const first = rowOf(periods, '1 Oct');
    expect(first).toHaveTextContent(/1,150\.00/);
    expect(rowOf(periods, 'Total')).toHaveTextContent(/1,100\.00/);
    expect(rowOf(periods, 'Total')).toHaveTextContent('72.7%');
    await userEvent.click(within(first).getByRole('link', { name: '1 Oct' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/billing/cash-summary?date=2026-10-01');
  });

  it('carries the report\'s branch to the cash summary', async () => {
    render({ filters: { ...FILTERS, branch_id: 'b2' } });
    const periods = await section(t('reports.revenue.by_period'));
    expect(within(rowOf(periods, '2 Oct')).getByRole('link')).toHaveAttribute('href', '/billing/cash-summary?date=2026-10-02&branch_id=b2');
  });

  it('shows no day link to a reader without Payments Read', async () => {
    render({ scope: 'summary' }, doctorWithReports);
    const periods = await section(t('reports.revenue.by_period'));
    expect(within(rowOf(periods, '1 Oct')).queryByRole('link')).toBeNull();
  });

  it('links only day rows (a week is not one day)', async () => {
    vi.mocked(reportsApi.revenue).mockResolvedValue(
      revenueAnswer({ rows: [{ ...revenueAnswer().rows[0], period: '2026-09-27', from: '2026-10-01', to: '2026-10-03' }] })
    );
    render({ filters: { ...FILTERS, group_by: 'week' } });
    const periods = await section(t('reports.revenue.by_period'));
    expect(within(rowOf(periods, /1\s?–\s?3 Oct/)).queryByRole('link')).toBeNull();
  });

  it('hands the page its generated time and a refresh that recomputes every loaded section', async () => {
    const props = render();
    await waitFor(() => expect(props.onGenerated).toHaveBeenLastCalledWith(GENERATED_AT, expect.any(Function)));
    await section(t('reports.revenue.by_doctor'));
    await waitFor(() => expect(reportsApi.revenueByDoctor).toHaveBeenCalledTimes(1));
    const refresh = vi.mocked(props.onGenerated).mock.calls.at(-1)![1] as () => void;
    refresh();
    await waitFor(() => expect(reportsApi.revenue).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
    await waitFor(() => expect(reportsApi.revenueByDoctor).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
    await waitFor(() => expect(reportsApi.revenueByService).toHaveBeenLastCalledWith(expect.objectContaining({ fresh: true })));
  });

  it('lists the doctors with Not linked and Insurance companies; a name filters the page (FR-011, FR-015)', async () => {
    const props = render();
    const doctors = await section(t('reports.revenue.by_doctor'));
    await waitFor(() => expect(within(doctors).getByText('Not linked to a provider')).toBeInTheDocument());
    expect(rowOf(doctors, 'Sara Ali')).toHaveTextContent(/850\.00/);
    expect(rowOf(doctors, 'Sara Ali')).toHaveTextContent(/212\.50/);
    expect(rowOf(doctors, 'Omar Hasan')).toHaveTextContent('Inactive');
    expect(rowOf(doctors, 'Insurance companies')).toHaveTextContent(/300\.00/);
    expect(rowOf(doctors, 'Total')).toHaveTextContent(/800\.00/);
    await userEvent.click(within(doctors).getByRole('button', { name: 'Sara Ali' }));
    expect(props.onFilter).toHaveBeenCalledWith({ provider_id: SARA.id });
    expect(OMAR.is_active).toBe(false);
  });

  it('gives the doctor their own row and Open My income', async () => {
    vi.mocked(reportsApi.revenueByDoctor).mockResolvedValue(
      byDoctorAnswer({ scope: 'summary', rows: [byDoctorAnswer().rows[0]], not_linked: null, insurers: null })
    );
    render({ scope: 'summary' }, doctorWithReports);
    const doctors = await section(t('reports.revenue.by_doctor'));
    await waitFor(() => expect(within(doctors).getByText('Sara Ali')).toBeInTheDocument());
    expect(within(doctors).queryByRole('button', { name: 'Sara Ali' })).toBeNull();
    expect(within(doctors).queryByText('Not linked to a provider')).toBeNull();
    expect(within(doctors).getByRole('link', { name: 'Open My income' })).toHaveAttribute('href', '/billing/income');
  });

  it('lists the services with the reconciling rows, and the categories on request (FR-013)', async () => {
    render();
    const services = await section(t('reports.revenue.by_service'));
    await waitFor(() => expect(within(services).getByText('Composite filling')).toBeInTheDocument());
    expect(rowOf(services, 'Composite filling')).toHaveTextContent('Restorative');
    expect(rowOf(services, 'Composite filling')).toHaveTextContent('60%');
    expect(within(services).getByText('New consultation')).toBeInTheDocument();
    expect(within(services).getByText('Night guard')).toBeInTheDocument();
    expect(rowOf(services, 'Credit notes')).toHaveTextContent(/-SAR\s?50\.00|SAR\s?-50\.00/);
    expect(rowOf(services, 'Net billed')).toHaveTextContent(/1,100\.00/);
    await userEvent.click(within(services).getByRole('radio', { name: 'Categories' }));
    await waitFor(() => expect(reportsApi.revenueByService).toHaveBeenLastCalledWith(expect.objectContaining({ group: 'category' })));
    expect(await within(services).findByText('Uncategorised')).toBeInTheDocument();
  });

  it('splits the money by payment method plus the insurance companies (FR-014)', async () => {
    render();
    const methods = await section(t('reports.revenue.by_method'));
    expect(rowOf(methods, 'Cash')).toHaveTextContent(/400\.00/);
    expect(rowOf(methods, 'Bank transfer')).toHaveTextContent(/0\.00/);
    expect(rowOf(methods, 'Insurance companies')).toHaveTextContent(/300\.00/);
    expect(rowOf(methods, 'Total')).toHaveTextContent(/800\.00/);
  });

  it('reports a failed first load to the page (field errors under the filters)', async () => {
    const failure = new Error('bad range');
    vi.mocked(reportsApi.revenue).mockRejectedValue(failure);
    const props = render({}, accountantUser);
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith(failure));
    expect(await screen.findByText(t('reports.load_failed'))).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await section('المفوتر والمحصّل')).toBeInTheDocument();
    expect(await screen.findByText('حسب الطبيب')).toBeInTheDocument();
  });
});
