import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { DocumentsMenu } from '../../../components/visit-documents/DocumentsMenu';
import { ReviewNoticeDialog } from '../../../components/visit-documents/ReviewNoticeDialog';
import { VisitDocumentDialogs, type VisitDocumentTarget } from '../../../components/visit-documents/VisitDocumentDialogs';
import { downloadReviewNotice, printReviewNotice } from '../../../components/visit-documents/print';
import { saveReportToDocuments } from '../../../components/visit-documents/saveReport';
import { useState } from 'react';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { holding, reviewNotice } from './fixtures';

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
  downloadReviewNotice: vi.fn(async () => undefined),
  reviewNoticePdf: vi.fn(async () => new Blob()),
  reviewNoticeFileName: () => 'review-notice.pdf',
  printDetailedReport: vi.fn(async () => undefined),
  detailedReportPdf: vi.fn(async () => new Blob()),
}));
vi.mock('../../../components/visit-documents/saveReport', () => ({ saveReportToDocuments: vi.fn(async () => undefined) }));

const api = vi.mocked(visitDocumentsApi);
const printer = holding('visit_documents:print', 'visit_documents:read', 'encounters:read', 'appointments:create');

/** v1.63.14 (MVP §29 VD6): the review notice - the follow-up date and the clinic's wording, then *Print*; no date = refused, with *Book follow-up*. */
describe('<ReviewNoticeDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('saves a review notice to the patient documents and links the visit', async () => {
    api.reviewNotice.mockResolvedValue(reviewNotice());
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} />, {
      user: holding('visit_documents:print', 'documents:upload'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Save to documents' }));
    expect(saveReportToDocuments).toHaveBeenCalledWith({ patientId: 'p1', encounterId: 'e1', blob: expect.any(Blob), fileName: 'review-notice.pdf' });
  });

  it('previews the wording in both languages with the date and prints it', async () => {
    const notice = reviewNotice();
    api.reviewNotice.mockResolvedValue(notice);
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} />, { user: printer });
    expect(await screen.findByTestId('review-notice-en')).toHaveTextContent('Please visit us again on 2026-11-19 for a review.');
    expect(screen.getByTestId('review-notice-ar')).toHaveTextContent('يرجى مراجعتنا بتاريخ 2026-11-19.');
    expect(screen.getByText(/Review on/)).toHaveTextContent('Check the filling');
    expect(screen.getByText('The date is the follow-up date of this visit.')).toBeInTheDocument();
    expect(api.reviewNotice).toHaveBeenCalledWith('e1');
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printReviewNotice).toHaveBeenCalledWith(notice, 'p1'));
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(downloadReviewNotice).toHaveBeenCalledWith(notice, 'p1'));
  });

  it('says where the date came from when it is the next booked appointment', async () => {
    api.reviewNotice.mockResolvedValue(reviewNotice({ follow_up: { date: '2026-11-20', time: '10:30', reason: null, source: 'appointment' } }));
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} />, { user: printer });
    expect(await screen.findByText("The date is the patient's next booked appointment.")).toBeInTheDocument();
    expect(screen.getByText(/Review on/)).toHaveTextContent('10:30');
  });

  it('shows the no-follow-up refusal with a Book follow-up button that goes where the visit books', async () => {
    api.reviewNotice.mockRejectedValue(makeApiError(409, 'The visit has no follow-up date and the patient has no later booked appointment'));
    const onBook = vi.fn();
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} onBookFollowUp={onBook} />, { user: printer });
    expect(await screen.findByText('The visit has no follow-up date and the patient has no later booked appointment')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Book follow-up' }));
    expect(onBook).toHaveBeenCalled();
  });

  it('offers no booking when the host gives none (the member cannot book appointments)', async () => {
    api.reviewNotice.mockRejectedValue(makeApiError(409, 'The visit has no follow-up date and the patient has no later booked appointment'));
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} />, { user: printer });
    expect(await screen.findByTestId('review-notice-error')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
  });

  it('shows a read failure that is not a refusal as an error without the booking button', async () => {
    api.reviewNotice.mockRejectedValue(makeApiError(404, 'Not found'));
    renderPage(<ReviewNoticeDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} onBookFollowUp={vi.fn()} />, { user: printer });
    expect(await screen.findByText('Not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
  });
});

/** The menu and the dialogs wired the way a host (the visit page, a visit row) wires them. */
function Host({ onBook }: { onBook?: () => void }) {
  const [target, setTarget] = useState<VisitDocumentTarget | null>(null);
  return (
    <>
      <DocumentsMenu onChoose={(kind) => setTarget({ kind, encounterId: 'e1', patientId: 'p1' })} />
      <VisitDocumentDialogs target={target} onClose={() => setTarget(null)} onBookFollowUp={onBook} />
    </>
  );
}

describe('<VisitDocumentDialogs> behind the Documents menu', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('opens the review notice from the menu and books a follow-up through the host', async () => {
    api.reviewNotice.mockRejectedValue(makeApiError(409, 'No follow-up'));
    const onBook = vi.fn();
    renderPage(<Host onBook={onBook} />, { user: printer });
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Review notice' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book follow-up' }));
    expect(onBook).toHaveBeenCalled();
  });

  it('hides Book follow-up from a member who cannot book appointments', async () => {
    api.reviewNotice.mockRejectedValue(makeApiError(409, 'No follow-up'));
    renderPage(<Host onBook={vi.fn()} />, { user: holding('visit_documents:print') });
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Review notice' }));
    expect(await screen.findByText('No follow-up')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book follow-up' })).toBeNull();
  });
});
