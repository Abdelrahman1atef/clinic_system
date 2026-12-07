import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import * as catalogApi from '../../api/clinical-catalog';
import * as perioApi from '../../api/perio';
import * as coverageApi from '../../api/coverage';
import { intakeApi } from '../../api/intake';
import { visitDocumentsApi } from '../../api/visit-documents';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { documentList, visitDocument } from '../components/visit-documents/fixtures';

vi.mock('../../api/dental');
vi.mock('../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/patients')>()), get: vi.fn(async () => ({ id: 'p1', photo_url: null }) as never), appointments: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })) }));
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn(async () => null), history: vi.fn(async () => []) }));
vi.mock('../../api/perio', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/perio')>()), create: vi.fn(), list: vi.fn() }));
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/documents')>()), list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn(),
}));
vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/treatment-plans')>()), listForPatient: vi.fn() }));
vi.mock('../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/providers')>()), list: vi.fn() }));
vi.mock('../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/encounters')>()), get: vi.fn(), list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 20 })), update: vi.fn(), findingSuggestions: vi.fn(async () => []),
}));
vi.mock('../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/services')>()), list: vi.fn() }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});
vi.mock('../../api/visit-documents', () => ({
  visitDocumentsApi: {
    forEncounter: vi.fn(), forPatient: vi.fn(), get: vi.fn(), issue: vi.fn(), cancel: vi.fn(), correct: vi.fn(), reviewNotice: vi.fn(), detailedReport: vi.fn(),
    templates: vi.fn(), updateTemplate: vi.fn(), confirmTemplate: vi.fn(),
  },
}));
vi.mock('../../components/visit-documents/print', () => ({
  printMedicalReport: vi.fn(async () => undefined),
  medicalReportPdf: vi.fn(async () => new Blob()),
  medicalReportFileName: () => 'medical-report.pdf',
  printReviewNotice: vi.fn(async () => undefined),
  reviewNoticePdf: vi.fn(async () => new Blob()),
  printDetailedReport: vi.fn(async () => undefined),
  detailedReportPdf: vi.fn(async () => new Blob()),
}));

const GRANTS = ['visit_documents:read', 'visit_documents:write', 'visit_documents:print'];
const documentist = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, ...GRANTS],
  scopes: { ...doctorUser.scopes, 'visit_documents:read': 'all', 'visit_documents:write': 'own', 'visit_documents:print': 'all' } as Record<string, string>,
};

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-28', start_time: '2026-10-28T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Swelling', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [],
  procedures: [],
  ...over,
});

const renderEncounter = (user: typeof doctorUser = documentist, route = '/encounters/e1') =>
  renderPage(<ToastProvider><Encounter /></ToastProvider>, { route, path: '/encounters/:id', user });

/** v1.63.14 (MVP §29 VD12): visit documents from the visit-history row and summary. */
describe('<Encounter> - visit documents', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({
      items: [{
        id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-28T00:00:00.000Z', status: 'in_progress', chief_complaint: 'Swelling', rest_available: true,
        follow_up_needed: false, follow_up_date: null, patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' },
        provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, appointment: null, counts: { diagnoses: 0, procedures: 0 }, created_at: '', updated_at: '',
      }], total: 1,
    } as never);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(visitDocumentsApi.forEncounter).mockReset().mockResolvedValue(documentList({ documents: [visitDocument(), visitDocument({ id: 'd2', number: 'MR-2026-00002', status: 'cancelled' })] }));
  });

  it('opens the medical report dialog from the visit-history row menu', async () => {
    renderEncounter(documentist, '/encounters/e1?panel=history');
    await screen.findByTestId('patient-visit-history');
    await userEvent.click(await screen.findByRole('button', { name: 'Documents of visit ENC-00001' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Review notice', 'Medical report', 'Medical rest recommendation', 'Detailed report',
    ]);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Medical report' }));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(await screen.findByRole('dialog', { name: 'Medical report' }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('lists the issued medical reports (not the cancelled ones) in the summary', async () => {
    renderEncounter(documentist, '/encounters/e1?panel=summary');
    const list = await screen.findByTestId('summary-visit-documents');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['MR-2026-00001 · Issued']);
    expect(visitDocumentsApi.forEncounter).toHaveBeenCalledWith('e1');
  });

  it('issues an Egypt rest recommendation from the Arabic History panel', async () => {
    await switchLanguage('ar');
    vi.mocked(visitDocumentsApi.forEncounter).mockResolvedValue(documentList({
      rest_available: true, can_recommend_rest: true, encounter_date: '2026-10-28',
    }));
    vi.mocked(visitDocumentsApi.issue).mockResolvedValue(visitDocument({ kind: 'medical_rest_recommendation', number: 'RR-2026-00001' }));
    renderEncounter(documentist, '/encounters/e1?panel=history');
    await screen.findByRole('region', { name: 'الزيارات' });
    await userEvent.click(await screen.findByRole('button', { name: 'مستندات الزيارة ENC-00001' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'توصية باجازة مرضي' }));
    const dialog = await screen.findByRole('dialog', { name: 'توصية باجازة مرضي' });
    const start = await within(dialog).findByLabelText(/تاريخ بدء الراحة/);
    fireEvent.change(start, { target: { value: '2026-10-28' } });
    fireEvent.change(within(dialog).getByLabelText(/تاريخ انتهاء الراحة/), { target: { value: '2026-10-28' } });
    await userEvent.click(within(dialog).getByRole('button', { name: /^إصدار/ }));
    expect(visitDocumentsApi.issue).toHaveBeenCalledWith('e1', {
      kind: 'medical_rest_recommendation', rest_start: '2026-10-28', rest_end: '2026-10-28',
    });
  });

  it('has no Documents button and reads no reports for a member without Visit Documents Read or Print', async () => {
    renderEncounter(doctorUser);
    const header = await screen.findByTestId('visit-header');
    // (The step bar has a *Documents* section button of its own - the header must not.)
    expect(within(header).queryByRole('button', { name: 'Documents' })).toBeNull();
    expect(visitDocumentsApi.forEncounter).not.toHaveBeenCalled();
    await waitFor(() => expect(encountersApi.get).toHaveBeenCalled());
  });
});
