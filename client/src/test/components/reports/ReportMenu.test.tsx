import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderPage } from '../../render';
import { ReportMenu } from '../../../components/reports/ReportMenu';
import * as documentsApi from '../../../api/documents';
import * as reportEventsApi from '../../../api/report-events';

vi.mock('../../../api/documents');
vi.mock('../../../api/report-events');

describe('ReportMenu (021 US13) — Print / Save PDF / Save to documents', () => {
  beforeEach(() => {
    vi.mocked(reportEventsApi.recordReportEvent).mockResolvedValue(undefined);
    vi.mocked(documentsApi.upload).mockResolvedValue({ id: 'doc1' } as unknown as documentsApi.DocumentDto);
  });

  const buildPdfBlob = vi.fn().mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));

  it('uploads with category report and the given encounter_id, after recording the report event', async () => {
    renderPage(
      <ReportMenu kind="visit" patientId="p1" subjectId="e1" encounterId="e1" fileName="visit.pdf" buildPdfBlob={buildPdfBlob} />
    );
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    fireEvent.click(await screen.findByText(/save to documents/i));

    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalled());
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'visit', patient_id: 'p1', subject_id: 'e1', format: 'pdf' })
    );
    const form = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(form.get('category')).toBe('report');
    expect(form.get('encounter_id')).toBe('e1');
    expect(form.get('patient_id')).toBe('p1');
  });

  it('calls window.print for the Print item and still records the report event', async () => {
    const onPrint = vi.fn();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(onPrint);
    renderPage(<ReportMenu kind="chart" patientId="p1" fileName="chart.pdf" buildPdfBlob={buildPdfBlob} onPrint={() => window.print()} />);
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    fireEvent.click(await screen.findByText(/^print$/i));
    expect(printSpy).toHaveBeenCalled();
    await waitFor(() => expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chart', format: 'pdf' })));
  });
});
