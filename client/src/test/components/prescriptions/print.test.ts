import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as reportEventsApi from '../../../api/report-events';
import { printPdf } from '../../../components/billing/reportHeaders';
import { printPrescription } from '../../../components/prescriptions/print';
import { issued, letterhead } from './fixtures';

vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/reportHeaders', () => ({ printPdf: vi.fn(async () => undefined) }));

/** 062 (FR-025): the prescription's report event is recorded before the print starts, and a failed record never stops the print. */
describe('printPrescription', () => {
  beforeEach(() => {
    vi.mocked(printPdf).mockClear();
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('records the prescription event, then prints', async () => {
    const rx = issued({ id: 'rx1' });
    await printPrescription(rx, letterhead);
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'prescription', patient_id: rx.patient_id, subject_id: 'rx1', format: 'pdf' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printPdf).mock.invocationCallOrder[0]);
  });

  it('prints even when the event cannot be recorded', async () => {
    vi.mocked(reportEventsApi.recordReportEvent).mockRejectedValue(new Error('offline'));
    await printPrescription(issued(), letterhead);
    expect(printPdf).toHaveBeenCalledTimes(1);
  });
});
