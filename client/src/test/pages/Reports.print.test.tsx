import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Reports from '../../pages/Reports';
import * as billingApi from '../../api/billing';
import * as branchesApi from '../../api/branches';
import * as reportsApi from '../../api/reports';
import * as reportHeaders from '../../components/billing/reportHeaders';
import * as businessReport from '../../reports/BusinessReport';
import * as download from '../../utils/download';
import {
  appointmentsAnswer, byDoctorAnswer, byServiceAnswer, noShowsAnswer, outstandingAnswer, patientsAnswer, revenueAnswer,
} from '../components/reports/fixtures';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { accountantUser, doctorWithReports, ownerWithReports } from '../components/reports/users';

vi.mock('../../api/billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/billing')>();
  return { ...actual, providerIncome: vi.fn() };
});
// Owner decision 2026-12-22: the reports read the clinic's first day of the week from its settings (Saturday here).
vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  get: vi.fn(async (id: string) => ({ id, name: 'Clinic', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en', status: 'active' as const, week_starts_on: 6 })),
}));
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reports')>();
  return {
    ...actual, revenue: vi.fn(), revenueByDoctor: vi.fn(), revenueByService: vi.fn(), patients: vi.fn(), appointments: vi.fn(), noShows: vi.fn(),
    outstanding: vi.fn(), recordPrint: vi.fn(), downloadCsv: vi.fn(),
  };
});
vi.mock('../../components/billing/reportHeaders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/billing/reportHeaders')>();
  return { ...actual, printPdf: vi.fn(), loadOrganizationHeader: vi.fn() };
});
vi.mock('../../reports/BusinessReport', () => ({ buildBusinessReportBlob: vi.fn() }));
// A browser download must never start in the tests.
vi.mock('../../utils/download', () => ({ saveBlob: vi.fn() }));

const BRANCHES = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Main', name_ar: 'الرئيسي' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'North', name_ar: null },
] as unknown as branchesApi.Branch[];

const renderReports = (user = ownerWithReports, route = '/reports') => renderPage(<Reports />, { route, path: '/reports', user });
const printButton = () => screen.getByRole('button', { name: t('reports.print.button') });
const csvButton = (table: string) => screen.findByRole('button', { name: t('reports.csv.download_named', { table }) });

/**
 * 025 US7 (FR-035, FR-036; contracts/ui.md *PrintReportButton*, *CsvButton*, click counts): *Print* in the page header
 * prints the open tab in one click (recorded first), and every table of the four tabs has its *Download CSV* (one click,
 * the screen's filters).
 */
describe('<Reports> print and download', () => {
  let blobs: Blob[];

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.revenue).mockReset().mockResolvedValue(revenueAnswer());
    vi.mocked(reportsApi.revenueByDoctor).mockReset().mockResolvedValue(byDoctorAnswer());
    vi.mocked(reportsApi.revenueByService).mockReset().mockResolvedValue(byServiceAnswer());
    vi.mocked(reportsApi.patients).mockReset().mockResolvedValue(patientsAnswer());
    vi.mocked(reportsApi.appointments).mockReset().mockResolvedValue(appointmentsAnswer());
    vi.mocked(reportsApi.noShows).mockReset().mockResolvedValue(noShowsAnswer());
    vi.mocked(reportsApi.outstanding).mockReset().mockResolvedValue(outstandingAnswer());
    vi.mocked(reportsApi.recordPrint).mockReset().mockResolvedValue(undefined);
    vi.mocked(reportsApi.downloadCsv).mockReset().mockResolvedValue({ blob: new Blob(['csv']), fileName: 'report.csv' });
    vi.mocked(download.saveBlob).mockReset();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue(BRANCHES);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: [{ id: '33333333-3333-4333-8333-333333333333', name: 'Sara Ali', name_ar: null }], from: '', to: '', currency: 'SAR',
      billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
    blobs = [];
    vi.mocked(reportHeaders.loadOrganizationHeader).mockReset().mockResolvedValue(null);
    vi.mocked(reportHeaders.printPdf).mockReset().mockImplementation(async (build) => {
      blobs.push(await build());
    });
    vi.mocked(businessReport.buildBusinessReportBlob).mockReset().mockResolvedValue(new Blob(['%PDF']));
  });

  it('prints the revenue tab in one click — recorded first, with every table and the branch by name', async () => {
    renderReports(ownerWithReports, `/reports?tab=revenue&period=custom&from=2026-10-01&to=2026-10-03&branch_id=${BRANCHES[1].id}`);
    await waitFor(() => expect(printButton()).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(printButton());
    await waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });
    expect(reportsApi.recordPrint).toHaveBeenCalledWith({ report: 'revenue', from: '2026-10-01', to: '2026-10-03' });
    expect(vi.mocked(reportsApi.recordPrint).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(reportHeaders.printPdf).mock.invocationCallOrder[0]);
    // *By doctor* and *By service* are fetched for the PDF even before they were scrolled into view.
    expect(businessReport.buildBusinessReportBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'revenue',
        filters: { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch: 'North', provider: null },
        data: { revenue: expect.objectContaining({ totals: revenueAnswer().totals }), byDoctor: byDoctorAnswer(), byService: byServiceAnswer() },
      })
    );
    expect(reportsApi.revenueByDoctor).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-10-01', to: '2026-10-03', branch_id: BRANCHES[1].id }));
  });

  it('prints the appointment tab with its no-show list (the first 100 rows)', async () => {
    renderReports(ownerWithReports, '/reports?tab=appointments');
    await waitFor(() => expect(printButton()).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(printButton());
    await waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });
    expect(reportsApi.noShows).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 100 }));
    expect(businessReport.buildBusinessReportBlob).toHaveBeenCalledWith(expect.objectContaining({ tab: 'appointments', data: { appointments: expect.anything(), noShows: noShowsAnswer() } }));
  });

  it('prints the doctor\'s own practice under their name', async () => {
    renderReports(doctorWithReports, '/reports?tab=patients');
    await waitFor(() => expect(printButton()).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(printButton());
    await waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });
    expect(reportsApi.recordPrint).toHaveBeenCalledWith(expect.objectContaining({ report: 'patients' }));
    expect(businessReport.buildBusinessReportBlob).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'patients', filters: expect.objectContaining({ provider: `${doctorWithReports.first_name} ${doctorWithReports.last_name}` }) })
    );
  });

  it('prints the accountant\'s outstanding list without a period', async () => {
    renderReports(accountantUser, '/reports?tab=outstanding');
    await waitFor(() => expect(printButton()).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(printButton());
    await waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });
    expect(reportsApi.recordPrint).toHaveBeenCalledWith({ report: 'outstanding' });
    expect(reportsApi.outstanding).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 0, take: 100 }));
  });

  it('offers Download CSV on every revenue table, with the screen\'s filters (one click)', async () => {
    renderReports(ownerWithReports, '/reports?tab=revenue&period=custom&from=2026-10-01&to=2026-10-03');
    for (const table of [t('reports.revenue.by_period'), t('reports.revenue.by_doctor'), t('reports.revenue.by_service'), t('reports.revenue.by_method')]) {
      expect(await csvButton(table)).toBeInTheDocument();
    }
    await userEvent.click(await csvButton(t('reports.revenue.by_period')));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledTimes(1));
    expect(reportsApi.downloadCsv).toHaveBeenCalledWith('revenue', expect.objectContaining({ from: '2026-10-01', to: '2026-10-03', group_by: 'day', part: 'periods' }));
    await userEvent.click(await csvButton(t('reports.revenue.by_doctor')));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenLastCalledWith('revenue/by-doctor', expect.objectContaining({ from: '2026-10-01' })));
    await userEvent.click(await csvButton(t('reports.revenue.by_service')));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenLastCalledWith('revenue/by-service', expect.objectContaining({ group: 'service' })));
    await userEvent.click(await csvButton(t('reports.revenue.by_method')));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenLastCalledWith('revenue', expect.objectContaining({ part: 'methods' })));
  });

  it('offers Download CSV on every patient, appointment and outstanding table', async () => {
    renderReports(ownerWithReports, '/reports?tab=patients');
    expect(await csvButton(t('reports.patients.trend'))).toBeInTheDocument();
    expect(await csvButton(t('reports.patients.acquisition'))).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Appointments' }));
    for (const table of [
      t('reports.appointments.trend'), t('reports.appointments.by_status'), t('reports.appointments.by_doctor'), t('reports.appointments.no_show_list'),
      t('reports.appointments.repeat'),
    ]) {
      expect(await csvButton(table)).toBeInTheDocument();
    }
    await userEvent.click(await csvButton(t('reports.appointments.no_show_list')));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenLastCalledWith('no-shows', expect.objectContaining({ part: 'list' })));

    await userEvent.click(screen.getByRole('tab', { name: 'Outstanding' }));
    const list = await screen.findByRole('region', { name: t('reports.outstanding.list') });
    await userEvent.click(within(list).getByRole('button', { name: t('reports.csv.download_named', { table: t('reports.outstanding.list') }) }));
    await waitFor(() => expect(reportsApi.downloadCsv).toHaveBeenLastCalledWith('outstanding', expect.anything()));
  });
});
