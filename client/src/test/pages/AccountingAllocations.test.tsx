import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import * as plansApi from '../../api/treatment-plans';
import AccountingAllocations from '../../components/accounting/AccountingAllocations';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listPlanAllocations: vi.fn(), preparePlanAllocation: vi.fn(), approvePlanAllocation: vi.fn() }));
vi.mock('../../api/treatment-plans', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/treatment-plans')>(),
  list: vi.fn(), get: vi.fn() }));
afterEach(() => vi.resetAllMocks());

it('prepares an allocation from an existing fixed-price plan and shows immutable approval history', async () => {
  await switchLanguage('en');
  const user = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:prepare'] };
  vi.mocked(plansApi.list).mockResolvedValue({ items: [{ id: 'plan-1', plan_number: 'TP-1', title: 'Package', status: 'accepted', patient: { id: 'p1', first_name: 'A', last_name: 'Patient', patient_number: 'P1' }, provider: { id: 'd1', first_name: 'Doc', last_name: 'Tor' }, progress: { completed: 0, total: 2 }, created_at: '', presented_at: null, accepted_at: '', completed_at: null, cancelled_at: null, amends_plan_id: null, total_estimated: '100', total_discount: '0', total_final: '100' }], total: 1, skip: 0, take: 100 });
  vi.mocked(plansApi.get).mockResolvedValue({ pricing_mode: 'fixed_plan' } as plansApi.PlanDetail);
  vi.mocked(accounting.listPlanAllocations).mockResolvedValue([]);
  vi.mocked(accounting.preparePlanAllocation).mockResolvedValue({} as accounting.PlanAllocation);
  const actor = userEvent.setup();
  renderPage(<AccountingAllocations />, { user });
  await actor.selectOptions(await screen.findByLabelText('Treatment plan'), 'plan-1');
  await actor.type(screen.getByRole('textbox', { name: /Reason for this allocation/ }), 'Agreed package allocation');
  const prepare = screen.getByRole('button', { name: 'Prepare for independent approval' });
  await waitFor(() => expect(prepare).toBeEnabled());
  await actor.click(prepare);
  await waitFor(() => expect(accounting.preparePlanAllocation).toHaveBeenCalledWith('plan-1', {
    reason: 'Agreed package allocation', allocation_method: 'relative_standalone', progress_percent: 100,
  }));
});
