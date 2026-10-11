import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { PatientsTab } from '../../../components/reports/PatientsTab';
import type { ReportTabFilters, ReportTabProps } from '../../../components/reports/reportTabs';
import * as reportsApi from '../../../api/reports';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { GENERATED_AT, patientsAnswer } from './fixtures';
import { doctorWithReports, ownerWithReports } from './users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, patients: vi.fn() };
});

const FILTERS: ReportTabFilters = { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: null, provider_id: null };

const render = (props: Partial<ReportTabProps> = {}, user = ownerWithReports) => {
  const all: ReportTabProps = { filters: FILTERS, scope: 'all', onGenerated: vi.fn(), onError: vi.fn(), onFilter: vi.fn(), ...props };
  renderPage(<PatientsTab {...all} />, { route: '/reports', path: '/reports', user });
  return all;
};

const section = (name: string) => screen.findByRole('region', { name });
const rowOf = (container: HTMLElement, text: string) =>
  within(container)
    .getAllByText(text)
    .map((el) => el.closest('tr'))
    .find((row): row is HTMLTableRowElement => row !== null) as HTMLElement;
const stat = (label: string) =>
  screen.getAllByText(label).find((el) => el.nextElementSibling?.getAttribute('dir') === 'ltr')?.parentElement as HTMLElement;

/**
 * 025 US5 (FR-023–FR-024; contracts/ui.md *PatientsTab*): seen / new / returning / registrations with their change, the
 * chart beside the trend table (totals count each patient once), and *Where patients come from* for Owner and Admin only.
 */
describe('<PatientsTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.patients).mockReset().mockResolvedValue(patientsAnswer());
  });

  it('shows the totals with their change; registrations with how many had a first visit (FR-023)', async () => {
    const props = render();
    await waitFor(() => expect(stat('Patients seen')).toBeTruthy());
    expect(reportsApi.patients).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: undefined, fresh: false });
    expect(stat('Patients seen')).toHaveTextContent('40');
    expect(stat('Patients seen')).toHaveTextContent(/▲ Up 11\.1%/);
    expect(stat('New')).toHaveTextContent('12');
    expect(stat('New')).toHaveTextContent(/▲ Up 33\.3%/);
    expect(stat('Returning')).toHaveTextContent('28');
    expect(stat('Registrations')).toHaveTextContent('15');
    expect(stat('Registrations')).toHaveTextContent('9 have had a first visit');
    await waitFor(() => expect(props.onGenerated).toHaveBeenLastCalledWith(GENERATED_AT, expect.any(Function)));
  });

  it('draws new and returning beside the trend table; the total counts each patient once', async () => {
    render();
    const trend = await section('New and returning patients');
    expect(within(trend).getByRole('img', { name: /New and returning patients, 1\s?–\s?3 Oct/ })).toBeInTheDocument();
    expect(rowOf(trend, '2 Oct')).toHaveTextContent(/20\s*5\s*15/);
    // 14 + 20 + 9 = 43 visits by row; 40 distinct patients in the period.
    expect(rowOf(trend, 'Total')).toHaveTextContent(/40\s*12\s*28/);
    expect(within(trend).getByText(t('reports.patients.trend_note'))).toBeInTheDocument();
  });

  it('shows where patients come from — every source and not recorded — with share bars (FR-024)', async () => {
    render();
    const acquisition = await section('Where patients come from');
    expect(rowOf(acquisition, 'Social media')).toHaveTextContent(/6\s*40%\s*4/);
    expect(rowOf(acquisition, 'Insurance')).toHaveTextContent(/0\s*0%\s*0/);
    expect(rowOf(acquisition, 'Not recorded')).toHaveTextContent(/5\s*33\.3%\s*2/);
    expect(rowOf(acquisition, 'Total')).toHaveTextContent(/15\s*9/);
    expect(within(acquisition).getByRole('img', { name: /Registrations by referral source/ })).toBeInTheDocument();
  });

  it('gives the doctor their own patients without the acquisition', async () => {
    vi.mocked(reportsApi.patients).mockResolvedValue(patientsAnswer({ scope: 'summary', converted: null, acquisition: null }));
    render({ scope: 'summary' }, doctorWithReports);
    await waitFor(() => expect(stat('Registrations')).toBeTruthy());
    expect(stat('Registrations')).not.toHaveTextContent('first visit');
    expect(screen.queryByRole('region', { name: 'Where patients come from' })).toBeNull();
  });

  it('reports a failed first load to the page', async () => {
    const failure = new Error('boom');
    vi.mocked(reportsApi.patients).mockRejectedValue(failure);
    const props = render();
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith(failure));
    expect(await screen.findByText(t('reports.load_failed'))).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await section('المرضى الجدد والعائدون')).toBeInTheDocument();
    expect(await section('من أين يأتي المرضى')).toBeInTheDocument();
    expect(screen.getAllByText('وسائل التواصل الاجتماعي').length).toBeGreaterThan(0);
  });
});
