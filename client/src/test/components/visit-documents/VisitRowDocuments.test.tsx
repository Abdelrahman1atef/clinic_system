import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { PatientVisitHistory } from '../../../components/encounters/PatientVisitHistory';
import { VisitsTab } from '../../../components/patients/hub/VisitsTab';
import * as encountersApi from '../../../api/encounters';
import * as providersApi from '../../../api/providers';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { encounterRow } from '../patients/hub/fixtures';
import { documentList, holding } from './fixtures';

vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), list: vi.fn() }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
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

const reader = holding('visit_documents:read', 'visit_documents:print', 'encounters:read', 'patients:read');

const Where = () => {
  const location = useLocation();
  return <p>visit page {location.pathname}</p>;
};

/** v1.63.14 (MVP §29 VD12): a *Documents* menu in each visit row of the patient file's visit lists. */
describe('visit rows - the Documents menu', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(providersApi.list).mockResolvedValue([]);
    vi.mocked(visitDocumentsApi.forEncounter).mockResolvedValue(documentList());
  });

  it('opens that visit\'s medical report dialog from a row of the visit page\'s history', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [encounterRow({ id: 'v1', encounter_number: 'ENC-V1' }), encounterRow({ id: 'v2', encounter_number: 'ENC-V2' })], total: 2 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="v1" />, { user: reader });
    await userEvent.click(await screen.findByRole('button', { name: 'Documents of visit ENC-V2' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Medical report' }));
    await waitFor(() => expect(visitDocumentsApi.forEncounter).toHaveBeenCalledWith('v2'));
    expect(await screen.findByRole('dialog', { name: 'Medical report' })).toBeInTheDocument();
  });

  it('shows no Documents button in the history to a member without Visit Documents Read or Print', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [encounterRow({ id: 'v1' })], total: 1 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="v1" />, { user: holding('encounters:read') });
    expect(await screen.findByText('Dina Doctor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Documents of visit/ })).toBeNull();
  });

  it('opens the dialog from a row of the hub Visits tab without opening the visit', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [encounterRow()], total: 1, skip: 0, take: 20 } as never);
    renderPage(<VisitsTab patientId="p1" />, {
      route: '/patients/p1?tab=visits',
      path: '/patients/:id',
      user: reader,
      extraRoutes: <Route path="/encounters/:id" element={<Where />} />,
    });
    const row = (await screen.findByText('ENC-00001')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Documents of visit ENC-00001' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Medical report' }));
    await waitFor(() => expect(visitDocumentsApi.forEncounter).toHaveBeenCalledWith('e1'));
    expect(await screen.findByRole('dialog', { name: 'Medical report' })).toBeInTheDocument();
    expect(screen.queryByText(/visit page/)).toBeNull();
  });

  it('has no Documents column in the hub Visits tab without the grant', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [encounterRow()], total: 1, skip: 0, take: 20 } as never);
    renderPage(<VisitsTab patientId="p1" />, { route: '/patients/p1?tab=visits', path: '/patients/:id', user: holding('encounters:read') });
    await screen.findByText('ENC-00001');
    expect(screen.queryByRole('columnheader', { name: 'Documents' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Documents of visit/ })).toBeNull();
  });
});
