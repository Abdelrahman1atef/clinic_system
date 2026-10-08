import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrintReportButton } from '../../../components/reports/PrintReportButton';
import type { PrintSource } from '../../../components/reports/reportTabs';
import * as reportsApi from '../../../api/reports';
import * as reportHeaders from '../../../components/billing/reportHeaders';
import * as businessReport from '../../../reports/BusinessReport';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { outstandingAnswer, revenueAnswer } from './fixtures';
import { ownerWithReports } from './users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, recordPrint: vi.fn() };
});
// No browser print and no PDF rendering in the tests: the print step and the PDF builder are stubs.
vi.mock('../../../reports/BusinessReport', () => ({ buildBusinessReportBlob: vi.fn() }));
vi.mock('../../../components/billing/reportHeaders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../components/billing/reportHeaders')>();
  return { ...actual, printPdf: vi.fn(), loadOrganizationHeader: vi.fn() };
});

const FILTERS = { from: '2026-10-01', to: '2026-10-08', group_by: 'day' as const, branch: null, provider: null };
const revenueSource: PrintSource = async () => ({ tab: 'revenue', data: { revenue: revenueAnswer(), byDoctor: null, byService: null } });

const render = (props: Partial<Parameters<typeof PrintReportButton>[0]> = {}) =>
  renderPage(<PrintReportButton tab="revenue" source={revenueSource} filters={FILTERS} {...props} />, { route: '/reports', path: '/reports', user: ownerWithReports });

const button = () => screen.getByRole('button', { name: t('reports.print.button') });

/**
 * 025 US7 (FR-036, FR-037; contracts/ui.md *PrintReportButton*): one click records the print (`POST /report-events`
 * `business_report` with the tab and its period) and then prints the tab's PDF; a failed record still prints (as
 * `ReportMenu`); the button waits for the tab's figures.
 */
describe('<PrintReportButton>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.recordPrint).mockReset().mockResolvedValue(undefined);
    vi.mocked(reportHeaders.printPdf).mockReset().mockResolvedValue(undefined);
    vi.mocked(reportHeaders.loadOrganizationHeader).mockReset().mockResolvedValue(null);
    vi.mocked(businessReport.buildBusinessReportBlob).mockReset().mockResolvedValue(new Blob(['%PDF']));
  });

  it('records the print with the tab and its period, then prints', async () => {
    render();
    await userEvent.click(button());
    await waitFor(() => expect(reportHeaders.printPdf).toHaveBeenCalledTimes(1));
    expect(reportsApi.recordPrint).toHaveBeenCalledWith({ report: 'revenue', from: '2026-10-01', to: '2026-10-08' });
    expect(vi.mocked(reportsApi.recordPrint).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(reportHeaders.printPdf).mock.invocationCallOrder[0]);
  });

  it('still prints when the print cannot be recorded', async () => {
    vi.mocked(reportsApi.recordPrint).mockRejectedValue(new Error('offline'));
    render();
    await userEvent.click(button());
    await waitFor(() => expect(reportHeaders.printPdf).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(t('reports.menu.error'))).toBeNull();
  });

  it('records the outstanding list without a period (balances as they stand)', async () => {
    render({ tab: 'outstanding', source: async () => ({ tab: 'outstanding', data: { outstanding: outstandingAnswer() } }) });
    await userEvent.click(button());
    await waitFor(() => expect(reportsApi.recordPrint).toHaveBeenCalledWith({ report: 'outstanding' }));
  });

  it('builds the PDF from the tab\'s figures, the letterhead and the filters', async () => {
    const source = vi.fn(revenueSource);
    let blob: Blob | null = null;
    vi.mocked(reportHeaders.printPdf).mockImplementation(async (build) => {
      blob = await build();
    });
    render({ source });
    await userEvent.click(button());
    await waitFor(() => expect(blob).not.toBeNull());
    expect(source).toHaveBeenCalledTimes(1);
    expect(reportHeaders.loadOrganizationHeader).toHaveBeenCalledWith(undefined, t('reports.tax_number'));
    expect(businessReport.buildBusinessReportBlob).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'revenue', filters: FILTERS, organization: null, rtl: false, language: 'en', data: expect.objectContaining({ byDoctor: null }) })
    );
  });

  it('waits for the tab\'s figures', () => {
    render({ source: null });
    expect(button()).toBeDisabled();
  });

  it('says so when the PDF cannot be made', async () => {
    vi.mocked(reportHeaders.printPdf).mockRejectedValue(new Error('pdf'));
    render();
    await userEvent.click(button());
    expect(await screen.findByText(t('reports.menu.error'))).toBeInTheDocument();
  });
});
