import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { visitDocumentsApi } from '../../api/visit-documents';
import AdminDocumentWording from '../../pages/AdminDocumentWording';
import { NAV_SECTIONS, visibleSections } from '../../layout/navigation';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { makeApiError } from '../mocks/api';
import { holding, template } from '../components/visit-documents/fixtures';

vi.mock('../../reports/pdf', () => ({
  renderPdfBlob: vi.fn(() => Promise.resolve(new Blob(['%PDF-1.4 sample'], { type: 'application/pdf' }))),
}));

vi.mock('../../api/visit-documents', () => ({
  visitDocumentsApi: {
    forEncounter: vi.fn(), forPatient: vi.fn(), get: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn(), reviewNotice: vi.fn(), detailedReport: vi.fn(),
    templates: vi.fn(), updateTemplate: vi.fn(), confirmTemplate: vi.fn(), medicalRestCatalog: vi.fn(), selectMedicalRestTemplate: vi.fn(),
  },
}));

const api = vi.mocked(visitDocumentsApi);
const owner = holding('visit_documents:wording', 'visit_documents:confirm');
const admin = holding('visit_documents:wording');
const catalogTemplate = {
  id: 'EG_MEDICAL_REST_RECOMMENDATION_V1', country: 'EG' as const, document_type: 'medical_rest_recommendation' as const, layout: 'standard' as const,
  title_en: 'Egypt · Medical rest recommendation', title_ar: 'مصر · توصية بالراحة الطبية',
  purpose_en: 'Record the clinician recommendation.', purpose_ar: 'تسجيل توصية الطبيب.',
  required_fields_en: ['Patient name', 'Rest period'], required_fields_ar: ['اسم المريض', 'فترة الراحة'],
  use_notes_en: 'This is not proof of statutory sick leave.', use_notes_ar: 'ليست إثباتاً لإجازة مرضية قانونية.',
  wording_en: 'The clinician recommends rest.', wording_ar: 'يوصي الطبيب بالراحة.',
  sections: { patient: true as const, recommendation_period: true as const, treating_clinician: true as const },
};

const render = (user = owner) => renderPage(<AdminDocumentWording />, { user });

const card = async (kind: 'medical_report' | 'review_notice') => within(await screen.findByTestId(`wording-${kind}`));

/** v1.63.14 (MVP §29 VD7, VD8): Administration > *Document wording* - edit, preview, save (clears the confirmation), the Owner's confirmation. */
describe('<AdminDocumentWording>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:document-preview');
    URL.revokeObjectURL = vi.fn();
    api.templates.mockResolvedValue([template('medical_report'), template('review_notice', { confirmed: true, confirmed_at: '2026-11-04T09:00:00.000Z' })]);
    api.medicalRestCatalog.mockResolvedValue({ country: 'EG', templates: [catalogTemplate], selected_id: catalogTemplate.id });
  });

  it('shows wording to a reader without save, confirmation or selection controls', async () => {
    render(holding());
    const medical = await card('medical_report');
    expect(medical.getByLabelText('English wording')).toHaveAttribute('readonly');
    expect(medical.getByLabelText('Arabic wording')).toHaveAttribute('readonly');
    expect(medical.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(api.updateTemplate).not.toHaveBeenCalled();
    expect(api.confirmTemplate).not.toHaveBeenCalled();
  });

  it('explains that the sick leave is not offered and shows the confirmation state of each template', async () => {
    render();
    expect(await screen.findByText(/A sick leave is not offered/)).toBeInTheDocument();
    const medical = await card('medical_report');
    expect(medical.getByText('Not confirmed - reports carry a Sample mark')).toBeInTheDocument();
    const notice = await card('review_notice');
    expect(notice.getByText(/^Confirmed on /)).toBeInTheDocument();
    // Both languages are editable.
    expect(medical.getByLabelText('English wording')).toHaveValue(template('medical_report').body_en);
    expect(medical.getByLabelText('Arabic wording')).toHaveValue(template('medical_report').body_ar);
  });

  it('previews the wording with sample data in both languages', async () => {
    render();
    const medical = await card('medical_report');
    await waitFor(() => expect(medical.getByTitle('Document preview (A4)')).toHaveAttribute('src', expect.stringMatching(/^blob:/)));
    await waitFor(() => expect(medical.getByTestId('wording-medical_report-preview-en')).toHaveTextContent('Report on Sara Ahmed Al-Qahtani at Smile Dental Clinic.'));
    expect(medical.getByTestId('wording-medical_report-preview-en')).toHaveTextContent('Examination found a cavity');
    expect(medical.getByTestId('wording-medical_report-preview-ar')).toHaveTextContent('تقرير عن سارة أحمد القحطاني في عيادة الابتسامة.');
    const notice = await card('review_notice');
    await waitFor(() => expect(notice.getByTitle('Document preview (A4)')).toHaveAttribute('src', expect.stringMatching(/^blob:/)));
    const arabic = medical.getByRole('radio', { name: 'Arabic' });
    const previewsBeforeSwitch = vi.mocked(URL.createObjectURL).mock.calls.length;
    await userEvent.click(arabic);
    await waitFor(() => expect(arabic).toHaveAttribute('aria-checked', 'true'));
    await waitFor(() => expect(vi.mocked(URL.createObjectURL).mock.calls.length).toBeGreaterThan(previewsBeforeSwitch));
    await userEvent.click(medical.getByRole('radio', { name: 'English' }));
    // The preview follows what is typed.
    const english = medical.getByLabelText('English wording');
    await userEvent.type(english, ' End.');
    expect(medical.getByTestId('wording-medical_report-preview-en')).toHaveTextContent('End.');
  });

  it('offers the statement placeholder in the medical report only, and inserts a placeholder into the text', async () => {
    render();
    const medical = await card('medical_report');
    const notice = await card('review_notice');
    expect(medical.getByRole('button', { name: '{{statement}}' })).toBeInTheDocument();
    expect(notice.queryByRole('button', { name: '{{statement}}' })).toBeNull();
    for (const name of ['patient_name', 'patient_id', 'doctor_name', 'clinic_name', 'date', 'follow_up_date']) {
      expect(notice.getByRole('button', { name: `{{${name}}}` })).toBeInTheDocument();
    }
    await userEvent.click(notice.getByRole('button', { name: '{{doctor_name}}' }));
    const text = (notice.getByLabelText('English wording') as HTMLTextAreaElement).value;
    expect(text).toContain('{{doctor_name}}');
    expect(text.replace('{{doctor_name}}', '')).toBe(template('review_notice').body_en);
  });

  it('keeps Save off until the text changes, then saves both languages and says the confirmation is cleared', async () => {
    const saved = template('medical_report', { body_en: 'Report on {{patient_name}}.\n\n{{statement}}' });
    api.updateTemplate.mockResolvedValue(saved);
    render();
    const medical = await card('medical_report');
    expect(medical.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(medical.getByText('Saving clears the confirmation: the owner confirms again.')).toBeInTheDocument();
    fireEvent.change(medical.getByLabelText('English wording'), { target: { value: 'Report on {{patient_name}}.\n\n{{statement}}' } });
    await userEvent.click(medical.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalledWith('medical_report', { body_en: 'Report on {{patient_name}}.\n\n{{statement}}', body_ar: template('medical_report').body_ar }));
    expect(await screen.findByText("Wording saved - it needs the owner's confirmation again")).toBeInTheDocument();
  });

  it('shows the refusal of a medical report text that lost the statement placeholder', async () => {
    api.updateTemplate.mockRejectedValue(
      makeApiError(422, 'Validation failed', { body_en: "The medical report wording must keep the statement placeholder, where the doctor's text goes" }),
    );
    render();
    const medical = await card('medical_report');
    await userEvent.type(medical.getByLabelText('English wording'), ' more');
    await userEvent.click(medical.getByRole('button', { name: 'Save' }));
    expect(await medical.findByText("The medical report wording must keep the statement placeholder, where the doctor's text goes")).toBeInTheDocument();
    expect(await screen.findByText('Validation failed')).toBeInTheDocument();
  });

  it('lets the Owner confirm once the statement is ticked and no edit is waiting', async () => {
    api.confirmTemplate.mockResolvedValue(template('medical_report', { confirmed: true, confirmed_at: '2026-11-06T09:00:00.000Z' }));
    render();
    const medical = await card('medical_report');
    const confirm = medical.getByRole('button', { name: 'Confirm this wording' });
    expect(confirm).toBeDisabled();
    await userEvent.click(medical.getByRole('checkbox', { name: 'I confirm this wording has been reviewed' }));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(api.confirmTemplate).toHaveBeenCalledWith('medical_report'));
    expect(await medical.findByText(/^Confirmed on /)).toBeInTheDocument();
    expect(medical.queryByText('Not confirmed - reports carry a Sample mark')).toBeNull();
  });

  it('asks to save first when there is an unsaved edit', async () => {
    render();
    const medical = await card('medical_report');
    await userEvent.type(medical.getByLabelText('English wording'), ' more');
    expect(medical.getByText('Save your changes before confirming.')).toBeInTheDocument();
    expect(medical.getByRole('checkbox', { name: 'I confirm this wording has been reviewed' })).toBeDisabled();
  });

  it('gives an Admin the editor but no confirmation', async () => {
    render(admin);
    const medical = await card('medical_report');
    expect(medical.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(medical.queryByRole('button', { name: 'Confirm this wording' })).toBeNull();
    expect(medical.queryByRole('checkbox', { name: 'I confirm this wording has been reviewed' })).toBeNull();
    expect(await screen.findByText('This is not proof of statutory sick leave.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this template' })).toBeNull();
  });

  it('shows country guidance and lets the Owner select the reviewed layout', async () => {
    const other = { ...catalogTemplate, id: 'EG_MEDICAL_REST_PATIENT_COPY_V1', title_en: 'Egypt · Patient copy' };
    api.medicalRestCatalog.mockResolvedValue({ country: 'EG', templates: [catalogTemplate, other], selected_id: catalogTemplate.id });
    api.selectMedicalRestTemplate.mockResolvedValue({ country: 'EG', templates: [catalogTemplate, other], selected_id: other.id });
    render();
    expect(await screen.findByText('Egypt · Medical rest recommendation')).toBeInTheDocument();
    expect(screen.getAllByText('This is not proof of statutory sick leave.')).toHaveLength(2);
    expect(screen.getAllByText('Patient name · Rest period')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Selected for this clinic' })).toBeDisabled();
    await userEvent.click(await screen.findByRole('button', { name: 'Use this template' }));
    await waitFor(() => expect(api.selectMedicalRestTemplate).toHaveBeenCalledWith(other.id));
  });

  it('shows why the templates could not be read', async () => {
    api.templates.mockRejectedValue(makeApiError(403, 'You do not have permission to do this'));
    render();
    expect(await screen.findByText('You do not have permission to do this')).toBeInTheDocument();
  });

  it('is reached through the clinical content entry by users without edit grants', () => {
    const canAny = (pairs: string[]) => pairs.includes('services:read');
    expect(visibleSections(canAny, canAny).flatMap((section) => section.items).some((item) => item.to === '/admin/clinical-content')).toBe(true);
    expect(NAV_SECTIONS.flatMap((section) => section.items).find((item) => item.to === '/admin/clinical-content')?.permissions).toContain('services:write');
  });
});
