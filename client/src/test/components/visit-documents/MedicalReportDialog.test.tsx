import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as documentsApi from '../../../api/documents';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { MedicalReportDialog } from '../../../components/visit-documents/MedicalReportDialog';
import { medicalReportPdf, printMedicalReport } from '../../../components/visit-documents/print';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { documentList, holding, letterhead, prefill, visitDocument } from './fixtures';

vi.mock('../../../api/visit-documents', () => ({
  visitDocumentsApi: {
    forEncounter: vi.fn(), forPatient: vi.fn(), get: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn(), reviewNotice: vi.fn(), detailedReport: vi.fn(),
    templates: vi.fn(), updateTemplate: vi.fn(), confirmTemplate: vi.fn(),
  },
}));
vi.mock('../../../api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/documents')>()), upload: vi.fn(async (_form: FormData) => ({}) as never) }));
vi.mock('../../../components/visit-documents/print', () => ({
  printMedicalReport: vi.fn(async () => undefined),
  medicalReportPdf: vi.fn(async () => new Blob(['pdf'])),
  medicalReportFileName: (doc: { number: string }) => `medical-report-${doc.number}.pdf`,
  medicalRestFileName: (doc: { number: string }) => `medical-rest-${doc.number}.pdf`,
  printReviewNotice: vi.fn(async () => undefined),
  reviewNoticePdf: vi.fn(async () => new Blob()),
  printDetailedReport: vi.fn(async () => undefined),
  detailedReportPdf: vi.fn(async () => new Blob()),
}));

const api = vi.mocked(visitDocumentsApi);
const doctor = holding('visit_documents:read', 'visit_documents:write', 'visit_documents:print', 'documents:upload');

const render = (user = doctor, onChanged = vi.fn()) => {
  renderPage(<MedicalReportDialog open encounterId="e1" patientId="p1" onClose={vi.fn()} onChanged={onChanged} />, { user });
  return { onChanged };
};

const english = () => screen.findByLabelText('Report text in English') as Promise<HTMLTextAreaElement>;
const issueButton = () => screen.getByRole('button', { name: /^Issue/ });

/** v1.63.14 (MVP §29 VD2, VD3, VD5, VD7, VD11): the visit's medical reports - the list, the editor, issue / cancel / correct, print and save. */
describe('<MedicalReportDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    api.forEncounter.mockResolvedValue(documentList());
  });

  it('explains missing rest recommendation licences and links to their settings', async () => {
    api.forEncounter.mockResolvedValue(documentList({
      can_recommend_rest: false,
      rest_requirements: { treating_provider: true, provider_license: false, clinic_license: false },
    }));
    renderPage(<MedicalReportDialog open kind="medical_rest_recommendation" encounterId="e1" patientId="p1" onClose={vi.fn()} />, {
      user: holding('visit_documents:read', 'visit_documents:write', 'organization:write', 'users:write'),
    });
    expect(await screen.findByText('The treating provider has a licence number in their user details.')).toBeInTheDocument();
    expect(screen.getByText('The clinic has a licence number in Clinic settings.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Clinic settings' })).toHaveAttribute('href', '/clinic-settings');
    expect(screen.getByRole('link', { name: 'Open provider user details' })).toHaveAttribute('href', '/admin/users');
  });

  it('files an already issued rest recommendation under the patient and visit', async () => {
    const doc = visitDocument({ kind: 'medical_rest_recommendation', number: 'RR-2026-00001' });
    api.forEncounter.mockResolvedValue(documentList({ documents: [doc] }));
    renderPage(<MedicalReportDialog open kind="medical_rest_recommendation" encounterId="e1" patientId="p1" onClose={vi.fn()} />, { user: doctor });
    await userEvent.click(await screen.findByRole('button', { name: 'Save to documents' }));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalled());
    const form = vi.mocked(documentsApi.upload).mock.calls[0][0];
    expect(form.get('patient_id')).toBe('p1');
    expect(form.get('encounter_id')).toBe('e1');
    expect(form.get('category')).toBe('report');
    expect((form.get('file') as File).name).toBe('medical-rest-RR-2026-00001.pdf');
  });

  it('fetches the issued image before reprinting a signed report from the list', async () => {
    const doc = visitDocument({ has_provider_assets: true });
    const full = { ...doc, provider_assets: { signature: 'data:image/png;base64,saved', stamp: null }, letterhead };
    api.forEncounter.mockResolvedValue(documentList({ documents: [doc] }));
    api.get.mockResolvedValue(full);
    render();
    await userEvent.click(await screen.findByRole('button', { name: `Print ${doc.number}` }));
    await waitFor(() => expect(printMedicalReport).toHaveBeenCalledWith(full, false));
    expect(api.get).toHaveBeenCalledWith(doc.id);
  });

  it('opens the editor prefilled from the visit, with live counters and no sick-leave wording of its own', async () => {
    render();
    const box = await english();
    expect(box.value).toBe(prefill.body_en);
    expect(screen.getByText(`${prefill.body_en.length} / 4000 characters`)).toBeInTheDocument();
    expect(screen.getByText(/is not a sick leave/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sick leave/i })).toBeNull();
    await userEvent.type(box, '!');
    expect(screen.getByText(`${prefill.body_en.length + 1} / 4000 characters`)).toBeInTheDocument();
  });

  it('needs 20 characters in a language that is written and at least one language', async () => {
    render();
    const box = await english();
    expect(issueButton()).toBeEnabled();
    await userEvent.clear(box);
    // Nothing written: the button stays off and the line says why.
    expect(issueButton()).toBeDisabled();
    await userEvent.type(box, 'Too short');
    expect(screen.getByText('Write at least 20 characters, or leave this language empty.')).toBeInTheDocument();
    expect(issueButton()).toBeDisabled();
    await userEvent.type(box, ' - now it is long enough');
    expect(issueButton()).toBeEnabled();
    // Arabic alone is enough, and it has the same minimum.
    await userEvent.clear(box);
    const arabic = screen.getByLabelText('Report text in Arabic');
    await userEvent.type(arabic, 'قصير');
    expect(issueButton()).toBeDisabled();
    await userEvent.type(arabic, ' - نص طويل بما يكفي للإصدار');
    expect(issueButton()).toBeEnabled();
  });

  it('says the wording is not confirmed yet and issues all the same', async () => {
    api.forEncounter.mockResolvedValue(documentList({ wording_confirmed: { medical_report: false, review_notice: true } }));
    render();
    expect(await screen.findByText(/Reports carry a Sample mark until the owner confirms the wording/)).toBeInTheDocument();
    expect(issueButton()).toBeEnabled();
  });

  it('keeps Issue off and says where the licence number goes when the member has none', async () => {
    api.forEncounter.mockResolvedValue(documentList({ issuer: { is_provider: true, has_license: false } }));
    render();
    expect(await screen.findByText(/Issuing needs your licence number/)).toBeInTheDocument();
    expect(issueButton()).toBeDisabled();
  });

  it('keeps Issue off for a member who is not a provider', async () => {
    api.forEncounter.mockResolvedValue(documentList({ issuer: { is_provider: false, has_license: false } }));
    render();
    expect(await screen.findByText('Only a provider (doctor) issues a medical report.')).toBeInTheDocument();
    expect(issueButton()).toBeDisabled();
  });

  it('turns the editor off when the visit window is closed and keeps the reports readable', async () => {
    api.forEncounter.mockResolvedValue(documentList({ window_open: false, documents: [visitDocument()] }));
    render();
    expect(await screen.findByText(/The visit is closed - a medical report can only be issued/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Report text in English')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Issue/ })).toBeNull();
    const row = screen.getByTestId('medical-report-row');
    expect(within(row).getByText('MR-2026-00001')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Print MR-2026-00001' })).toBeInTheDocument();
    // Correct is for the open window only; Cancel stays.
    expect(within(row).queryByRole('button', { name: /^Correct/ })).toBeNull();
    expect(within(row).getByRole('button', { name: /^Cancel report/ })).toBeInTheDocument();
  });

  it('shows no editor and no cancel to a member who may only read and print', async () => {
    api.forEncounter.mockResolvedValue(documentList({ documents: [visitDocument()] }));
    render(holding('visit_documents:read', 'visit_documents:print'));
    expect(await screen.findByTestId('medical-report-row')).toBeInTheDocument();
    expect(screen.queryByLabelText('Report text in English')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Cancel report/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Correct/ })).toBeNull();
  });

  it('issues the report and offers Print and Save to documents, with the note that it is not a sick leave', async () => {
    const issued = visitDocument({ id: 'd2', number: 'MR-2026-00002', body_en: prefill.body_en });
    api.issue.mockResolvedValue(issued);
    const { onChanged } = render();
    await english();
    await userEvent.click(issueButton());
    await waitFor(() => expect(api.issue).toHaveBeenCalledWith('e1', { kind: 'medical_report', body_en: prefill.body_en }));
    const result = await screen.findByTestId('medical-report-result');
    expect(within(result).getByText('Medical report MR-2026-00002 issued.')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
    // The editor and its button are gone; the new report is in the list.
    expect(screen.queryByLabelText('Report text in English')).toBeNull();
    expect(screen.getByRole('button', { name: 'Print MR-2026-00002' })).toBeInTheDocument();

    await userEvent.click(within(result).getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printMedicalReport).toHaveBeenCalledWith(expect.objectContaining({ id: 'd2', letterhead })));

    await userEvent.click(within(result).getByRole('button', { name: 'Save to documents' }));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalled());
    expect(medicalReportPdf).toHaveBeenCalledWith(expect.objectContaining({ id: 'd2' }), false);
    const form = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(form.get('category')).toBe('report');
    expect(form.get('patient_id')).toBe('p1');
    expect(form.get('encounter_id')).toBe('e1');
    expect((form.get('file') as File).name).toBe('medical-report-MR-2026-00002.pdf');
    expect(await screen.findByText('Report saved to documents')).toBeInTheDocument();
  });

  it('hides Save to documents from a member without Documents Upload', async () => {
    api.issue.mockResolvedValue(visitDocument({ id: 'd2', number: 'MR-2026-00002' }));
    render(holding('visit_documents:read', 'visit_documents:write', 'visit_documents:print'));
    await english();
    await userEvent.click(issueButton());
    const result = await screen.findByTestId('medical-report-result');
    expect(within(result).getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(within(result).queryByRole('button', { name: 'Save to documents' })).toBeNull();
  });

  it('shows the server refusal of an issue (a closed visit, a missing licence) and stays on the editor', async () => {
    api.issue.mockRejectedValue(makeApiError(409, 'The visit is closed: a medical report can only be issued while the visit is in progress'));
    render();
    await english();
    await userEvent.click(issueButton());
    expect(await screen.findByText(/The visit is closed: a medical report can only be issued/)).toBeInTheDocument();
    expect(screen.getByLabelText('Report text in English')).toBeInTheDocument();
    expect(screen.queryByTestId('medical-report-result')).toBeNull();
  });

  it('cancels only with a reason of 3 to 300 characters', async () => {
    api.forEncounter.mockResolvedValue(documentList({ documents: [visitDocument()] }));
    api.cancel.mockResolvedValue(visitDocument({ status: 'cancelled', cancelled: { at: '2026-11-05T11:00:00.000Z', by: null, reason: 'Wrong patient' } }));
    const { onChanged } = render();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel report MR-2026-00001' }));
    const panel = screen.getByTestId('medical-report-reason');
    await userEvent.click(within(panel).getByRole('button', { name: 'Cancel the report' }));
    expect(await screen.findByText('The reason needs 3 to 300 characters.')).toBeInTheDocument();
    expect(api.cancel).not.toHaveBeenCalled();
    await userEvent.type(within(panel).getByLabelText(/Reason/), 'Wrong patient');
    await userEvent.click(within(panel).getByRole('button', { name: 'Cancel the report' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('d1', 'Wrong patient'));
    const row = await screen.findByTestId('medical-report-row');
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'cancelled'));
    expect(within(row).getByText('Cancelled: Wrong patient')).toBeInTheDocument();
    // A cancelled report is still printable (it reprints under CANCELLED) but cannot be cancelled again.
    expect(within(row).getByRole('button', { name: 'Print MR-2026-00001' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Cancel report/ })).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it('corrects: cancels with a reason, reopens the editor with the old text and sends supersedes_id on the next issue', async () => {
    api.forEncounter.mockResolvedValue(documentList({ documents: [visitDocument()] }));
    const cancelled = visitDocument({ status: 'cancelled', cancelled: { at: '2026-11-05T11:00:00.000Z', by: null, reason: 'Typo in the diagnosis' } });
    api.correct.mockResolvedValue({ cancelled, prefill: { supersedes_id: 'd1', body_en: 'The patient was examined and treated for caries.', body_ar: null } });
    api.issue.mockResolvedValue(visitDocument({ id: 'd2', number: 'MR-2026-00002', supersedes_id: 'd1' }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Correct MR-2026-00001' }));
    const panel = screen.getByTestId('medical-report-reason');
    await userEvent.type(within(panel).getByLabelText(/Reason/), 'Typo in the diagnosis');
    await userEvent.click(within(panel).getByRole('button', { name: 'Cancel and correct' }));
    await waitFor(() => expect(api.correct).toHaveBeenCalledWith('d1', 'Typo in the diagnosis'));

    const box = await english();
    expect(box.value).toBe('The patient was examined and treated for caries.');
    expect(screen.getByText('Correction of MR-2026-00001')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Issue the correction' }));
    await waitFor(() => expect(api.issue).toHaveBeenCalledWith('e1', { kind: 'medical_report', body_en: 'The patient was examined and treated for caries.', supersedes_id: 'd1' }));
    // The corrected row now says what replaced it.
    expect(await screen.findByText('Corrected by MR-2026-00002')).toBeInTheDocument();
  });

  it('shows why the list could not be read', async () => {
    api.forEncounter.mockRejectedValue(makeApiError(403, 'You do not have permission to do this'));
    render();
    expect(await screen.findByText('You do not have permission to do this')).toBeInTheDocument();
  });
});
