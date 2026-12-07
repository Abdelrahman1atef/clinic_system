import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { VisitsTab } from '../../../../components/patients/hub/VisitsTab';
import * as encountersApi from '../../../../api/encounters';
import * as providersApi from '../../../../api/providers';
import { renderPage } from '../../../render';
import { switchLanguage } from '../../../setup';
import { adminUser } from '../../../mocks/api';
import { encounterRow } from './fixtures';

vi.mock('../../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../api/encounters')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

const drA = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة', email: 'd@c', specialty: null, branch_id: 'br1' } as providersApi.Provider;
const drB = { ...drA, id: 'u3', first_name: 'Omar', last_name: 'Ortho', first_name_ar: null, last_name_ar: null } as providersApi.Provider;

const Where = () => {
  const location = useLocation();
  return <p>visit page {location.pathname}{location.search}</p>;
};

const render = (user: typeof adminUser = adminUser) =>
  renderPage(<VisitsTab patientId="p1" />, {
    route: '/patients/p1?tab=visits',
    path: '/patients/:id',
    extraRoutes: <Route path="/encounters/:id" element={<Where />} />,
    user,
  });

/** 021 US1 (FR-006, ui §2): the hub's *Visits* tab. */
describe('<VisitsTab>', () => {
  beforeEach(() => {
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({
      items: [encounterRow(), encounterRow({ id: 'e2', encounter_number: 'ENC-00002', status: 'cancelled', chief_complaint: null, counts: { diagnoses: 0, procedures: 0 } })],
      total: 2, skip: 0, take: 20,
    });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([drA, drB]);
  });

  it('lists the patient\'s visits, newest first from the server, with provider, status, complaint and counts', async () => {
    render();
    const row = (await screen.findByText('ENC-00001')).closest('tr') as HTMLElement;
    expect(encountersApi.list).toHaveBeenCalledWith({ patient_id: 'p1', skip: 0, take: 20, summary: true });
    expect(within(row).getByText('Dina Doctor')).toBeInTheDocument();
    expect(within(row).getByText('Completed')).toBeInTheDocument();
    expect(within(row).getByText('Pain on 14')).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    const headers = table.getAllByRole('columnheader');
    const cells = within(row).getAllByRole('cell');
    expect(cells[headers.indexOf(table.getByRole('columnheader', { name: 'Findings' }))]).toHaveTextContent(/^2$/);
    expect(cells[headers.indexOf(table.getByRole('columnheader', { name: 'Procedures' }))]).toHaveTextContent(/^1$/);
    expect(screen.getByText('ENC-00002').closest('tr')).toHaveTextContent('Cancelled');
  });

  it('shows the sick leave action on an older visit row when available from the list API', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [encounterRow(), encounterRow({ id: 'e2', encounter_number: 'ENC-00002', rest_available: true })],
      total: 2, skip: 0, take: 20,
    });
    const user = { ...adminUser, permissions: [...adminUser.permissions, 'visit_documents:read'] };
    render(user);
    const row = (await screen.findByText('ENC-00002')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Documents of visit ENC-00002' }));
    expect(await screen.findByRole('menuitem', { name: 'Medical rest recommendation' })).toBeInTheDocument();
  });

  it('shows the diagnosis names and the notes excerpt beside each visit, and a dash when the server sent none', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [
        encounterRow({ summary: { diagnoses: ['Deep caries', 'Pulpitis'], excerpt: 'Pain on the lower right.' } }),
        encounterRow({ id: 'e2', encounter_number: 'ENC-00002', summary: { diagnoses: ['Gingivitis'], excerpt: null } }),
        encounterRow({ id: 'e3', encounter_number: 'ENC-00003', summary: { diagnoses: [], excerpt: null } }),
      ],
      total: 3, skip: 0, take: 20,
    });
    render();
    const first = (await screen.findByText('ENC-00001')).closest('tr') as HTMLElement;
    expect(within(first).getByTestId('visit-summary')).toHaveTextContent('Deep caries, Pulpitis');
    expect(within(first).getByTestId('visit-summary')).toHaveTextContent('Pain on the lower right.');
    const second = screen.getByText('ENC-00002').closest('tr') as HTMLElement;
    expect(within(second).getByTestId('visit-summary')).toHaveTextContent('Gingivitis');
    expect(within(second).queryByText('Pain on the lower right.')).not.toBeInTheDocument();
    expect(within(screen.getByText('ENC-00003').closest('tr') as HTMLElement).queryByTestId('visit-summary')).not.toBeInTheDocument();
  });

  it('filters by status and by provider', async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText('ENC-00001');
    await user.selectOptions(screen.getByLabelText('Status'), 'completed');
    await waitFor(() => expect(encountersApi.list).toHaveBeenLastCalledWith({ patient_id: 'p1', status: 'completed', skip: 0, take: 20, summary: true }));
    await waitFor(() => expect(screen.getByLabelText('Provider')).toHaveTextContent('Omar Ortho'));
    await user.selectOptions(screen.getByLabelText('Provider'), 'u3');
    await waitFor(() => expect(encountersApi.list).toHaveBeenLastCalledWith({ patient_id: 'p1', status: 'completed', provider_id: 'u3', skip: 0, take: 20, summary: true }));
  });

  it('pages through the visits', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [encounterRow()], total: 45, skip: 0, take: 20 });
    render();
    await screen.findByText('ENC-00001');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(encountersApi.list).toHaveBeenLastCalledWith({ patient_id: 'p1', skip: 20, take: 20, summary: true }));
  });

  it('opens the visit from its row, remembering it came from the visits tab', async () => {
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByText('ENC-00001'));
    expect(await screen.findByText('visit page /encounters/e1?from=visits')).toBeInTheDocument();
  });

  it('links to the visits list filtered to the patient (FR-024)', async () => {
    const user = userEvent.setup();
    renderPage(<VisitsTab patientId="p1" />, {
      route: '/patients/p1?tab=visits',
      path: '/patients/:id',
      extraRoutes: <Route path="/encounters" element={<Where />} />,
    });
    await screen.findByText('ENC-00001');
    await user.click(screen.getByRole('link', { name: 'Open in the visits list' }));
    expect(await screen.findByText('visit page /encounters?patient_id=p1')).toBeInTheDocument();
  });

  it('says so when there is no visit, in Arabic too', async () => {
    await switchLanguage('ar');
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    render();
    expect(await screen.findByText('لا توجد زيارات لهذا المريض')).toBeInTheDocument();
  });
});
