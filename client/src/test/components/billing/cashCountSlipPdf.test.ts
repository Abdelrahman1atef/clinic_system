import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as reportEventsApi from '../../../api/report-events';
import { printPdf } from '../../../components/billing/reportHeaders';
import { printCashCountSlip } from '../../../components/billing/cashCountSlipPdf';
import type { CashCount } from '../../../api/cash-counts';

vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/reportHeaders', () => ({ printPdf: vi.fn(async () => undefined), loadOrganizationHeader: vi.fn(async () => null) }));

const count = { id: 'cc1' } as CashCount;
const input = { count, currency: 'SAR', organization: null, rtl: false, language: 'en', formatTime: (v: string) => v, t: ((k: string) => k) as never };

/** 062 (FR-052): the hand-over slip's print is recorded (`cash_count_slip`, subject = the count, no patient) before it starts. */
describe('printCashCountSlip', () => {
  beforeEach(() => {
    vi.mocked(printPdf).mockClear();
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('records the cash_count_slip event, then prints', async () => {
    await printCashCountSlip(input);
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'cash_count_slip', subject_id: 'cc1', format: 'pdf' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printPdf).mock.invocationCallOrder[0]);
  });

  it('prints even when the event cannot be recorded', async () => {
    vi.mocked(reportEventsApi.recordReportEvent).mockRejectedValue(new Error('offline'));
    await printCashCountSlip(input);
    expect(printPdf).toHaveBeenCalledTimes(1);
  });
});
