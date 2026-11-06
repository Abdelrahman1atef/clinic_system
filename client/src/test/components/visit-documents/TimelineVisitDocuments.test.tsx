import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimelineTab } from '../../../components/patients/hub/TimelineTab';
import * as patientsApi from '../../../api/patients';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { documentList, holding, visitDocument } from './fixtures';

vi.mock('../../../api/patients');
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

type Item = patientsApi.TimelineItemData;

const issued: Item = {
  id: 'd1', type: 'visit_document', date: '2026-11-05T10:00:00.000Z', title_key: 'timeline.visit_document_issued', title_params: { number: 'MR-2026-00001' }, status: 'issued',
  actor: { id: 'u2', name: 'Dina Doctor' }, ref: { entity_type: 'visit_document', id: 'd1' },
};
const cancelled: Item = {
  id: 'd2', type: 'visit_document', date: '2026-11-04T10:00:00.000Z', title_key: 'timeline.visit_document_cancelled', title_params: { number: 'MR-2026-00000' }, status: 'cancelled',
  description: 'Wrong patient', actor: { id: 'u2', name: 'Dina Doctor' }, ref: { entity_type: 'visit_document', id: 'd2' },
};

/** v1.63.14 (MVP §29 VD12): the patient timeline gets the type `visit_document` - issued and cancelled medical reports. */
describe('<TimelineTab> medical reports', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(patientsApi.timeline).mockResolvedValue({ items: [issued, cancelled], types: ['encounter', 'visit_document'], next_cursor: null });
    vi.mocked(visitDocumentsApi.forEncounter).mockResolvedValue(documentList({ documents: [visitDocument()] }));
    vi.mocked(visitDocumentsApi.get).mockResolvedValue({ ...visitDocument(), letterhead: documentList().letterhead });
  });

  const render = () =>
    renderPage(<TimelineTab patientId="p1" onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />, {
      route: '/patients/p1?tab=timeline',
      path: '/patients/:id',
      user: holding('visit_documents:read', 'visit_documents:print', 'patients:read'),
    });

  it('lists an issued and a cancelled report with their number, status and the cancel reason, and a filter chip for the type', async () => {
    render();
    const issuedRow = (await screen.findByText('Medical report MR-2026-00001 issued')).closest('li') as HTMLElement;
    expect(within(issuedRow).getByText('Issued')).toBeInTheDocument();
    const cancelledRow = screen.getByText('Medical report MR-2026-00000 cancelled').closest('li') as HTMLElement;
    expect(within(cancelledRow).getByText('Cancelled')).toBeInTheDocument();
    expect(within(cancelledRow).getByText('Wrong patient')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Medical reports' })).toBeInTheDocument();
  });

  it('opens the medical report dialog of the report visit from Open', async () => {
    render();
    const row = (await screen.findByText('Medical report MR-2026-00001 issued')).closest('li') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(visitDocumentsApi.get).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(visitDocumentsApi.forEncounter).toHaveBeenCalledWith('e1'));
    expect(await screen.findByRole('dialog', { name: 'Medical report' })).toBeInTheDocument();
  });
});
