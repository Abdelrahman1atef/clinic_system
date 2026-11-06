import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { DetailedReportDialog } from '../../../components/visit-documents/DetailedReportDialog';
import { printDetailedReport } from '../../../components/visit-documents/print';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { attachment, detailedReport, holding } from './fixtures';

vi.mock('../../../api/visit-documents', () => ({
  visitDocumentsApi: {
    forEncounter: vi.fn(), forPatient: vi.fn(), get: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn(), reviewNotice: vi.fn(), detailedReport: vi.fn(),
    templates: vi.fn(), updateTemplate: vi.fn(), confirmTemplate: vi.fn(),
  },
}));
vi.mock('../../../components/visit-documents/print', () => ({
  printMedicalReport: vi.fn(async () => undefined),
  medicalReportPdf: vi.fn(async () => new Blob()),
  medicalReportFileName: () => 'medical-report.pdf',
  printReviewNotice: vi.fn(async () => undefined),
  reviewNoticePdf: vi.fn(async () => new Blob()),
  printDetailedReport: vi.fn(async () => undefined),
  detailedReportPdf: vi.fn(async () => new Blob()),
}));

const api = vi.mocked(visitDocumentsApi);
const reader = holding('encounters:read', 'visit_documents:read');

const render = () => renderPage(<DetailedReportDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} />, { user: reader });

const images = (count: number) => Array.from({ length: count }, (_, i) => attachment(`img${i + 1}`));

/** v1.63.14 (MVP §29 VD10): the detailed report - the sections that print and the attachments the doctor ticks (images only, at most 10). */
describe('<DetailedReportDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('lists the sections that will print and leaves out the ones the printer may not read', async () => {
    api.detailedReport.mockResolvedValue(detailedReport({ prescriptions: null, attachments: null }));
    render();
    const sections = await screen.findByTestId('detailed-sections');
    expect(within(sections).getByText('Visit')).toBeInTheDocument();
    expect(within(sections).getByText('Complaint and notes')).toBeInTheDocument();
    expect(within(sections).getByText('Diagnoses (1)')).toBeInTheDocument();
    // No procedures, no prescriptions (not readable), no intake, no follow-up: not mentioned.
    expect(within(sections).queryByText(/Procedures/)).toBeNull();
    expect(within(sections).queryByText(/Prescriptions/)).toBeNull();
    expect(within(sections).queryByText('Intake')).toBeNull();
    expect(screen.queryByTestId('detailed-attachments')).toBeNull();
    expect(screen.getByText('Fees and payments are never part of this report.')).toBeInTheDocument();
  });

  it('lets only embeddable images be ticked and lists every other file by name only', async () => {
    api.detailedReport.mockResolvedValue(
      detailedReport({
        attachments: [
          attachment('img1', { tooth_numbers: [] }),
          attachment('doc1', { title: 'Referral letter', file_name: 'referral.pdf', mime_type: 'application/pdf', embeddable: false }),
          attachment('img2', { is_private: true }),
          attachment('big', { title: 'Panoramic scan', file_name: 'pano.png', mime_type: 'image/png', file_size: 9_000_000, embeddable: false }),
        ],
      }),
    );
    render();
    const list = await screen.findByTestId('detailed-attachments');
    expect(within(list).getAllByRole('checkbox')).toHaveLength(2);
    const rows = within(list).getAllByTestId('detailed-attachment');
    expect(rows.map((row) => row.getAttribute('data-embeddable'))).toEqual(['true', 'false', 'true', 'false']);
    expect(within(rows[1]).getByText('Referral letter')).toBeInTheDocument();
    expect(within(rows[1]).getByText(/Listed by name only · referral.pdf/)).toBeInTheDocument();
    expect(within(rows[1]).queryByRole('checkbox')).toBeNull();
    expect(within(rows[3]).getByText(/Listed by name only · pano.png/)).toBeInTheDocument();
    // A private document appears as the server returned it, marked.
    expect(within(rows[2]).getByText('Private')).toBeInTheDocument();
  });

  it('disables the 11th image with a hint and sends the ticked ids to the print', async () => {
    const all = [...images(11), attachment('pdf1', { file_name: 'a.pdf', mime_type: 'application/pdf', embeddable: false })];
    const report = detailedReport({ attachments: all });
    api.detailedReport.mockResolvedValue(report);
    render();
    const list = await screen.findByTestId('detailed-attachments');
    const boxes = within(list).getAllByRole('checkbox');
    expect(boxes).toHaveLength(11);
    for (const box of boxes.slice(0, 10)) await userEvent.click(box);
    expect(screen.getByText('10 of 10 images ticked')).toBeInTheDocument();
    expect(boxes[10]).toBeDisabled();
    expect(within(list).getAllByText('Up to 10 images').length).toBeGreaterThan(0);
    // An image that is ticked can be unticked, which frees the slot.
    await userEvent.click(boxes[0]);
    expect(boxes[10]).toBeEnabled();
    await userEvent.click(boxes[10]);

    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printDetailedReport).toHaveBeenCalled());
    const [sent, patientId, ids] = vi.mocked(printDetailedReport).mock.calls[0];
    expect(sent).toBe(report);
    expect(patientId).toBe('p1');
    expect(ids).toEqual(['img2', 'img3', 'img4', 'img5', 'img6', 'img7', 'img8', 'img9', 'img10', 'img11']);
  });

  it('prints with no image when none is ticked', async () => {
    api.detailedReport.mockResolvedValue(detailedReport({ attachments: images(2) }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printDetailedReport).toHaveBeenCalledWith(expect.anything(), 'p1', []));
  });

  it('shows why the report could not be read', async () => {
    api.detailedReport.mockRejectedValue(makeApiError(404, 'Visit not found'));
    render();
    expect(await screen.findByText('Visit not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
  });
});
