import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { PlanFormDialog } from '../../../components/treatment-plans/PlanFormDialog';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as providersApi from '../../../api/providers';
import { flushRouteCommit, renderPage } from '../../render';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, create: vi.fn(), addPhase: vi.fn() };
});
vi.mock('../../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

const renderCreate = () =>
  renderPage(<PlanFormDialog open patientId="pt1" onClose={() => undefined} onSaved={() => undefined} />, {
    route: '/patients/pt1',
    path: '/patients/:id',
    user: adminUser,
    extraRoutes: <Route path="/treatment-plans/:id" element={<p>Plan page</p>} />,
  });

/** 014 US6 — S011-1: a new plan starts with its first phase. */
describe('<PlanFormDialog> — create', () => {
  beforeEach(() => {
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(treatmentPlansApi.create).mockReset().mockResolvedValue({ id: 'newplan' } as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockReset();
  });

  it('creates the plan with Phase 1 and opens it', async () => {
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'ph1' } as treatmentPlansApi.TreatmentPhase);
    renderCreate();
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Title/), 'Full mouth');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.addPhase).toHaveBeenCalledWith('newplan', { name: 'Phase 1' }));
    expect(treatmentPlansApi.create).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'pt1', title: 'Full mouth' }));
    await flushRouteCommit(() => screen.queryByText('Plan page') !== null);
    expect(await screen.findByText('Plan page')).toBeInTheDocument();
  });

  it('still opens the plan, with a warning, when the first phase cannot be added', async () => {
    vi.mocked(treatmentPlansApi.addPhase).mockRejectedValue(new Error('boom'));
    renderCreate();
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Title/), 'Full mouth');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await flushRouteCommit(() => screen.queryByText('Plan page') !== null);
    expect(await screen.findByText('Plan page')).toBeInTheDocument();
    expect(await screen.findByText(/first phase could not be added/)).toBeInTheDocument();
  });
});
