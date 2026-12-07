import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import TreatmentPlan from '../../pages/TreatmentPlan';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as invoicesApi from '../../api/invoices';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/treatment-plans')>()), get: vi.fn() }));
vi.mock('../../api/invoices');
vi.mock('../../api/additional-costs', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/additional-costs')>()), forPlan: vi.fn(async () => []) }));
vi.mock('../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/services')>()), list: vi.fn().mockResolvedValue({ items: [] }) }));
vi.mock('../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/providers')>()), list: vi.fn().mockResolvedValue([]) }));
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});

const item = (id: string, name: string, price: string): treatmentPlansApi.PlannedProcedureView =>
  ({
    id, treatment_phase_id: 'ph1', service_id: null, service: null, provider_id: null, provider: null, tooth_number: null, tooth_surfaces: [], dental_kind: null, name,
    estimated_price: price, discount: '0.00', final_price: price, status: 'planned', scheduled_date: null, completed_date: null, procedure: null, notes: null, sort_order: 1,
    source_planned_procedure_id: null,
  }) as treatmentPlansApi.PlannedProcedureView;

const plan = (status: treatmentPlansApi.PlanDetail['status']) =>
  ({
    id: 'p1', plan_number: 'TP-00001', title: 'Full mouth plan', status, patient: { id: 'pt1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
    provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' }, progress: { completed: 0, total: 2 }, created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null,
    completed_at: null, cancelled_at: null, amends_plan_id: null, description: null, notes: null, acknowledgment_method: null, acknowledgment_note: null, cancel_reason: null, encounter: null,
    amends: null, amended_by: null, superseded_items: [], total_estimated: '300.00', total_discount: '0.00', total_final: '300.00',
    phases: [
      { id: 'ph1', treatment_plan_id: 'p1', phase_number: 1, name: 'Phase 1', description: null, status: 'pending', sort_order: 1, procedures: [item('i1', 'Filling', '100.00'), item('i2', 'Crown', '200.00')] },
    ],
  }) as unknown as treatmentPlansApi.PlanDetail;

const user = (...extra: string[]) => ({
  ...adminUser,
  permissions: [...adminUser.permissions, 'treatment_plans:read', 'treatment_plans:write', ...extra],
  scopes: { ...adminUser.scopes, ...Object.fromEntries(extra.map((p) => [p, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});

const Where = () => <p>target {useLocation().pathname}</p>;
const render = (u: ReturnType<typeof user>) =>
  renderPage(<TreatmentPlan />, { route: '/treatment-plans/p1', path: '/treatment-plans/:id', user: u as typeof adminUser, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

/** 022 US6 (contracts/ui.md *Treatment plan page*): billed / paid / remaining cards and the *Invoice plan…* action. */
describe('<TreatmentPlan> billing', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue(plan('accepted'));
    vi.mocked(invoicesApi.ofPlan).mockReset().mockResolvedValue({ invoices: [], billed: '345.00', paid: '50.00', remaining: '295.00', currency: 'SAR', invoiced_item_ids: [] });
    vi.mocked(invoicesApi.forPlan).mockReset().mockResolvedValue({ id: 'newinv', skipped: [] } as unknown as invoicesApi.PlanInvoiceResult);
  });

  it('shows billed, paid and remaining with Invoices Read; none without it', async () => {
    const first = render(user('invoices:read'));
    expect(await screen.findByText('Invoiced, including VAT')).toBeInTheDocument();
    expect(screen.getByText(/345\.00/)).toBeInTheDocument();
    expect(screen.getByText(/295\.00/)).toBeInTheDocument();
    first.unmount();
    vi.mocked(invoicesApi.ofPlan).mockClear();
    render(user());
    await screen.findByText('Full mouth plan');
    expect(screen.queryByText('Invoiced, including VAT')).toBeNull();
    expect(invoicesApi.ofPlan).not.toHaveBeenCalled();
  });

  it('Invoice plan… (Invoices Create) invoices one phase in three clicks and opens the new draft', async () => {
    const u = userEvent.setup();
    render(user('invoices:read', 'invoices:create'));
    await u.click(await screen.findByRole('button', { name: 'Invoice plan…' }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('radio', { name: 'One phase' }));
    await u.click(within(dialog).getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(invoicesApi.forPlan).toHaveBeenCalledWith('p1', { scope: 'phase', phase_id: 'ph1' }));
    expect(await screen.findByText('target /billing/invoices/newinv')).toBeInTheDocument();
  });

  it('chosen items are sent as ids, and Create waits for at least one', async () => {
    const u = userEvent.setup();
    render(user('invoices:read', 'invoices:create'));
    await u.click(await screen.findByRole('button', { name: 'Invoice plan…' }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('radio', { name: 'Chosen items' }));
    expect(within(dialog).getByRole('button', { name: 'Create invoice' })).toBeDisabled();
    await u.click(within(dialog).getByRole('checkbox', { name: /Crown/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(invoicesApi.forPlan).toHaveBeenCalledWith('p1', { scope: 'items', planned_procedure_ids: ['i2'] }));
  });

  it('items already invoiced are disabled in the item list', async () => {
    const u = userEvent.setup();
    vi.mocked(invoicesApi.ofPlan).mockResolvedValue({ invoices: [], billed: '115.00', paid: '0.00', remaining: '115.00', currency: 'SAR', invoiced_item_ids: ['i1'] });
    render(user('invoices:read', 'invoices:create'));
    await screen.findByText('Invoiced, including VAT');
    await u.click(await screen.findByRole('button', { name: 'Invoice plan…' }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('radio', { name: 'Chosen items' }));
    expect(within(dialog).getByRole('checkbox', { name: /Filling/ })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /Filling/ })).toHaveAccessibleName(/already invoiced/i);
    expect(within(dialog).getByRole('checkbox', { name: /Crown/ })).toBeEnabled();
  });

  it('after creating, says which items the server skipped', async () => {
    const u = userEvent.setup();
    vi.mocked(invoicesApi.forPlan).mockResolvedValue({ id: 'newinv', skipped: [{ planned_procedure_id: 'i1', name: 'Filling', reason: 'already_invoiced' }] } as unknown as invoicesApi.PlanInvoiceResult);
    render(user('invoices:read', 'invoices:create'));
    await u.click(await screen.findByRole('button', { name: 'Invoice plan…' }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Create invoice' }));
    expect(await screen.findByText('Left out, already invoiced: Filling')).toBeInTheDocument();
    expect(await screen.findByText('target /billing/invoices/newinv')).toBeInTheDocument();
  });

  it('the action is hidden on a draft plan and without Invoices Create', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan('draft'));
    const first = render(user('invoices:read', 'invoices:create'));
    await screen.findByText('Full mouth plan');
    expect(screen.queryByRole('button', { name: 'Invoice plan…' })).toBeNull();
    first.unmount();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan('accepted'));
    render(user('invoices:read'));
    await screen.findByText('Full mouth plan');
    expect(screen.queryByRole('button', { name: 'Invoice plan…' })).toBeNull();
  });
});
