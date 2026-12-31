import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import PlanUsage from '../../pages/PlanUsage';
import * as planApi from '../../api/plan';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/plan');

const usage = (over: Partial<planApi.PlanUsage> = {}): planApi.PlanUsage => ({
  plan: { id: 'p1', code: 'clinic', name: 'Clinic', name_ar: 'عيادة' },
  modules: [
    { key: 'core.patients', name: 'Patients', kind: 'essential', entitled: true, read_only: false },
    { key: 'core.billing', name: 'Billing', kind: 'records', entitled: false, read_only: true },
    { key: 'core.followups', name: 'Follow-ups', kind: 'tool', entitled: false, read_only: false },
  ],
  limits: [
    { key: 'users', allowed: 5, used: 5 },
    { key: 'providers', allowed: 4, used: 1 },
    { key: 'branches', allowed: 3, used: 3 },
    { key: 'messages_per_month', allowed: 500, used: 420 },
    { key: 'storage_bytes', allowed: null, used: 3_145_728 },
  ],
  overrides: [{ limit_key: 'branches', value: 3, ends_at: '2030-05-01T00:00:00.000Z', reason: 'Pilot' }],
  trial_days_left: 9,
  upgrade_hint: { phone: '+966500000000', whatsapp: null, email: 'support@platform.test' },
  ...over,
});

const render = () => renderPage(<PlanUsage />, { route: '/admin/plan', path: '/admin/plan', user: { ...adminUser, permissions: [...adminUser.permissions, 'plan:read'] } });

/** 028 T052 (FR-022, contracts/ui.md *Plan and usage*): the clinic's plan, modules, limits and where to ask for more. */
describe('<PlanUsage>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(planApi.get).mockReset().mockResolvedValue(usage());
    vi.mocked(planApi.store).mockReset().mockResolvedValue([]);
  });

  it('shows the plan name and the trial days left', async () => {
    render();
    expect(await screen.findByText('Clinic')).toBeInTheDocument();
    expect(screen.getByText('Your trial ends in 9 days.')).toBeInTheDocument();
  });

  it('shows a bar per limit, with the near and reached states', async () => {
    render();
    const users = await screen.findByTestId('limit-users');
    expect(within(users).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '5');
    expect(within(users).getByText('5 of 5')).toBeInTheDocument();
    expect(within(users).getByText('Limit reached')).toBeInTheDocument();
    const messages = screen.getByTestId('limit-messages_per_month');
    expect(within(messages).getByText('Near the limit')).toBeInTheDocument();
    const providers = screen.getByTestId('limit-providers');
    expect(within(providers).queryByText('Near the limit')).not.toBeInTheDocument();
    expect(within(providers).queryByText('Limit reached')).not.toBeInTheDocument();
  });

  it('shows an unlimited limit as used with no bar, in megabytes for stored files', async () => {
    render();
    const storage = await screen.findByTestId('limit-storage_bytes');
    expect(within(storage).getByText('3 MB used, no limit')).toBeInTheDocument();
    expect(within(storage).queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('groups the modules: included, read only and not included', async () => {
    render();
    await screen.findByText('Patients');
    const readOnly = screen.getByRole('heading', { name: /^Read only/ }).closest('section') as HTMLElement;
    expect(within(readOnly).getByText('Billing')).toBeInTheDocument();
    const excluded = screen.getByRole('heading', { name: 'Not included' }).closest('section') as HTMLElement;
    expect(within(excluded).getByText('Follow-ups')).toBeInTheDocument();
    const included = screen.getByRole('heading', { name: 'Included' }).closest('section') as HTMLElement;
    expect(within(included).getByText('Patients')).toBeInTheDocument();
  });

  it('lists the raised limits and the support contacts', async () => {
    render();
    expect(await screen.findByText(/Active branches: 3 until/)).toBeInTheDocument();
    expect(screen.getByText('To change your plan, contact support: +966500000000 · support@platform.test.')).toBeInTheDocument();
  });

  it('says to ask the account manager when no contact is configured, and hides the trial line without a trial', async () => {
    vi.mocked(planApi.get).mockResolvedValue(usage({ upgrade_hint: { phone: null, whatsapp: null, email: null }, trial_days_left: null, overrides: [] }));
    render();
    expect(await screen.findByText('Ask your account manager to change your plan.')).toBeInTheDocument();
    expect(screen.queryByText(/Your trial ends/)).not.toBeInTheDocument();
  });

  it('shows the Arabic plan name and Arabic text', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByText('عيادة')).toBeInTheDocument();
    expect(screen.getByText('الحدود')).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('shows the error when the plan cannot be read', async () => {
    vi.mocked(planApi.get).mockRejectedValue(makeApiError(500, 'Server down'));
    render();
    expect(await screen.findByRole('alert')).toHaveTextContent('Server down');
  });

  it('shows the store in the four states the server answered, with the prerequisite named', async () => {
    vi.mocked(planApi.store).mockResolvedValue([
      { key: 'core.patients', kind: 'essential', specialty: 'core', name_key: 'modules.core.patients.name', state: 'owned', missing_prerequisite: null, withheld_by: null, flag_state: null },
      { key: 'core.followups', kind: 'tool', specialty: 'core', name_key: 'modules.core.followups.name', state: 'eligible', missing_prerequisite: null, withheld_by: null, flag_state: null },
      { key: 'dental.perio', kind: 'records', specialty: 'dentistry', name_key: 'modules.dental.perio.name', state: 'dependent', missing_prerequisite: 'dental.chart', withheld_by: null, flag_state: null },
      { key: 'dental.chart', kind: 'records', specialty: 'dentistry', name_key: 'modules.dental.chart.name', state: 'withheld', missing_prerequisite: null, withheld_by: 'specialty', flag_state: null },
    ]);
    render();

    const owned = await screen.findByTestId('store-group-owned');
    expect(within(owned).getByText('Patients')).toBeInTheDocument();
    const dependent = screen.getByTestId('store-group-dependent');
    expect(within(dependent).getByText('Periodontal charting')).toBeInTheDocument();
    expect(within(dependent).getByText('Requires Dental chart first.')).toBeInTheDocument();
    const withheld = screen.getByTestId('store-group-withheld');
    expect(within(withheld).getByText("Your clinic's specialty does not cover this module.")).toBeInTheDocument();
    expect(screen.getByTestId('store-group-eligible')).toBeInTheDocument();
  });

  it('reads a switch that has not started as not yet in force, and an off one as off', async () => {
    vi.mocked(planApi.store).mockResolvedValue([
      { key: 'core.inventory', kind: 'records', specialty: 'core', name_key: 'modules.core.inventory.name', state: 'withheld', missing_prerequisite: null, withheld_by: 'flag', flag_state: 'not_started' },
      { key: 'core.billing', kind: 'records', specialty: 'core', name_key: 'modules.core.billing.name', state: 'withheld', missing_prerequisite: null, withheld_by: 'flag', flag_state: 'off' },
    ]);
    render();

    const inventory = await screen.findByTestId('store-core.inventory');
    expect(within(inventory).getByText('Switched on, but not in force yet.')).toBeInTheDocument();
    const billing = screen.getByTestId('store-core.billing');
    expect(within(billing).getByText('Switched off by the platform.')).toBeInTheDocument();
    expect(within(billing).queryByText('Switched on, but not in force yet.')).not.toBeInTheDocument();
  });

  it('offers no purchase anywhere in the store, whatever the state', async () => {
    // T141 owns the checkout and this slice has none: a state the clinic could buy still shows only its state, and nothing that reads as a button or a
    // link to buy. A withheld module is the case that must never acquire one.
    vi.mocked(planApi.store).mockResolvedValue([
      { key: 'core.patients', kind: 'essential', specialty: 'core', name_key: 'modules.core.patients.name', state: 'owned', missing_prerequisite: null, withheld_by: null, flag_state: null },
      { key: 'core.followups', kind: 'tool', specialty: 'core', name_key: 'modules.core.followups.name', state: 'eligible', missing_prerequisite: null, withheld_by: null, flag_state: null },
      { key: 'dental.chart', kind: 'records', specialty: 'dentistry', name_key: 'modules.dental.chart.name', state: 'withheld', missing_prerequisite: null, withheld_by: 'specialty', flag_state: null },
    ]);
    render();

    await screen.findByTestId('store-group-eligible');
    expect(screen.queryAllByRole('button', { name: /buy|purchase|upgrade|add|subscribe/i })).toEqual([]);
    expect(screen.queryAllByRole('link', { name: /buy|purchase|upgrade|add|subscribe/i })).toEqual([]);
  });

  it('keeps the plan page working when the store cannot be read, which an older server answers', async () => {
    vi.mocked(planApi.store).mockRejectedValue(makeApiError(404, 'Not found'));
    render();
    expect(await screen.findByText('Clinic')).toBeInTheDocument();
    expect(screen.queryByTestId('store-group-owned')).not.toBeInTheDocument();
  });

  it('has a navigation entry for Plan Read holders', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/admin/plan');
    expect(item).toMatchObject({ labelKey: 'nav.plan_usage', permissions: ['plan:read'] });
  });
});
