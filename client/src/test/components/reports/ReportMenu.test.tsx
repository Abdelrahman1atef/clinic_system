import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { ReportMenu } from '../../../components/reports/ReportMenu';
import * as documentsApi from '../../../api/documents';
import * as reportEventsApi from '../../../api/report-events';
import { ApiError } from '../../../api/client';
import { printPdf } from '../../../components/billing/reportHeaders';

vi.mock('../../../api/documents');
vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/reportHeaders', () => ({ printPdf: vi.fn() }));

describe('ReportMenu (021 US13) — Print / Save PDF / Save to documents', () => {
  beforeEach(() => {
    vi.mocked(printPdf).mockReset();
    vi.mocked(printPdf).mockResolvedValue(undefined);
    vi.mocked(reportEventsApi.recordReportEvent).mockReset();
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

  // 022 review: *Save to documents* uploads, so it needs Documents Upload (an accountant prints and saves PDFs only).
  it('offers Save to documents only with Documents Upload', async () => {
    const noUpload = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'documents:upload') };
    noUpload.scopes = Object.fromEntries(noUpload.permissions.map((p) => [p, 'all']));
    renderPage(<ReportMenu kind="invoice" patientId="p1" fileName="invoice.pdf" buildPdfBlob={buildPdfBlob} onPrint={() => undefined} />, { user: noUpload });
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    expect(await screen.findByText(/save pdf/i)).toBeInTheDocument();
    expect(screen.queryByText(/save to documents/i)).toBeNull();
  });

  it('runs the caller own print for the Print item and still records the report event', async () => {
    const onPrint = vi.fn();
    renderPage(<ReportMenu kind="chart" patientId="p1" fileName="chart.pdf" buildPdfBlob={buildPdfBlob} onPrint={onPrint} />);
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    fireEvent.click(await screen.findByText(/^print$/i));
    expect(onPrint).toHaveBeenCalled();
    await waitFor(() => expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chart', format: 'pdf' })));
  });

  // 062 (FR-005): without its own onPrint the menu prints the same PDF as Save PDF - never the application page.
  it('prints the built PDF for the Print item when no onPrint is given, recording the event first', async () => {
    const order: string[] = [];
    vi.mocked(reportEventsApi.recordReportEvent).mockImplementation(async () => {
      order.push('record');
    });
    vi.mocked(printPdf).mockImplementation(async () => {
      order.push('print');
    });
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderPage(<ReportMenu kind="chart" patientId="p1" fileName="chart.pdf" buildPdfBlob={buildPdfBlob} />);
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    fireEvent.click(await screen.findByText(/^print$/i));
    // #448: the report is one of the documents that is shown before it is printed, so the call carries the preview option as well as the builder.
    // Asserted here rather than left to the dialog's own cases, because a call site that quietly stopped asking for a preview would still pass a
    // check on the builder alone.
    await waitFor(() => expect(printPdf).toHaveBeenCalledWith(buildPdfBlob, { preview: true }));
    expect(order).toEqual(['record', 'print']);
    expect(printSpy).not.toHaveBeenCalled();
  });

  it('shows the error toast with the reference when the print fails', async () => {
    vi.mocked(printPdf).mockRejectedValue(new ApiError(500, 'boom', {}, undefined, 'ref-77'));
    renderPage(<ReportMenu kind="chart" patientId="p1" fileName="chart.pdf" buildPdfBlob={buildPdfBlob} />);
    fireEvent.click(screen.getByRole('button', { name: /print|save/i }));
    fireEvent.click(await screen.findByText(/^print$/i));
    expect(await screen.findByText(/could not produce the report \(ref-77\)/i)).toBeInTheDocument();
  });
});
