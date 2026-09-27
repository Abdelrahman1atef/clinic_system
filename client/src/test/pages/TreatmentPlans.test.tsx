import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import TreatmentPlans from '../../pages/TreatmentPlans';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn(), search: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

const ownerUser = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
/** A caller with `treatment_plans:read` but no `appointments:read` (research R16). */
const accountantUser = { ...adminUser, id: 'u3', roles: ['accountant'], permissions: ['patients:read', 'treatment_plans:read'] };

const provider = { id: 'u1', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@test.clinic', specialty: null, branch_id: 'br1' };

const item = (over: Partial<treatmentPlansApi.PlanSummary> = {}): treatmentPlansApi.PlanSummary => ({
  id: 'p1', plan_number: 'TP-00001', title: 'Full mouth plan', status: 'draft',
  patient: { id: 'pt1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
  provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' },
  progress: { completed: 0, total: 2 },
  created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
  total_estimated: '350.00', total_discount: '0.00', total_final: '350.00',
  ...over,
});

const renderList = (user = ownerUser) => renderPage(<TreatmentPlans />, { route: '/treatment-plans', path: '/treatment-plans', user });

describe('<TreatmentPlans>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.list).mockReset().mockResolvedValue({ items: [item()], total: 1, skip: 0, take: 20 });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([provider]);
  });

  it('lists plans with number, patient, provider, status and total', async () => {
    renderList();
    expect(await screen.findByText('TP-00001')).toBeInTheDocument();
    expect(screen.getByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getAllByText('Dina Doctor').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Draft').length).toBeGreaterThan(0);
    expect(screen.getByText('350.00')).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('TP-00001');
    await user.selectOptions(screen.getByLabelText('Status'), 'accepted');
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'accepted' })));
  });

  it('filters by the provider (shown for a caller with appointments:read)', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('TP-00001');
    expect(providersApi.list).toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('Provider'), 'u1');
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenCalledWith(expect.objectContaining({ provider_id: 'u1' })));
  });

  it('paginates', async () => {
    vi.mocked(treatmentPlansApi.list).mockResolvedValue({ items: [item()], total: 25, skip: 0, take: 20 });
    renderList();
    await screen.findByText('TP-00001');
    const nextButtons = screen.getAllByRole('button', { name: /next/i });
    await userEvent.setup().click(nextButtons[0]);
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenCalledWith(expect.objectContaining({ skip: 20 })));
  });

  it('navigates to the plan on row click', async () => {
    const user = userEvent.setup();
    renderPage(<TreatmentPlans />, {
      route: '/treatment-plans',
      path: '/treatment-plans',
      user: ownerUser,
      extraRoutes: <Route path="/treatment-plans/:id" element={<div>Plan detail page</div>} />,
    });
    await user.click(await screen.findByText('TP-00001'));
    expect(await screen.findByText('Plan detail page')).toBeInTheDocument();
  });

  it('shows an empty state when there are no plans', async () => {
    vi.mocked(treatmentPlansApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    renderList();
    expect(await screen.findByText('No treatment plans yet.')).toBeInTheDocument();
  });

  it('hides the provider filter and skips GET /providers for an accountant without appointments:read', async () => {
    renderList(accountantUser);
    expect(await screen.findByText('TP-00001')).toBeInTheDocument();
    expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument();
    expect(providersApi.list).not.toHaveBeenCalled();
  });

  // ---- 013 B011-4 ---------------------------------------------------------------------------------
  it('filters by the patient in the address, shows who, and clears it', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({ id: 'pt1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    renderPage(<TreatmentPlans />, { route: '/treatment-plans?patient_id=pt1', path: '/treatment-plans', user: ownerUser });
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'pt1' })));
    expect(await screen.findByTestId('patient-filter')).toHaveTextContent('Sara Ali · P-00001');
    await userEvent.click(screen.getByRole('button', { name: 'Clear patient' }));
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: undefined })));
  });

  it('filters by a patient picked from the search', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([{ id: 'pt9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' }]);
    renderList();
    await screen.findByText('TP-00001');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patient' }), 'Nour{enter}');
    await userEvent.click(await screen.findByRole('option', { name: /Nour Said/ }));
    await waitFor(() => expect(treatmentPlansApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: 'pt9' })));
  });
});
