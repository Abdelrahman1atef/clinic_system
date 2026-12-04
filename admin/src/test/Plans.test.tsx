import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Plans from '../pages/Plans';
import * as plansApi from '../api/plans';
import type { ModuleInfo, Plan } from '../api/plans';
import { ApiError } from '../api/client';
import { ROLE_PERMISSIONS } from '../permissions';

vi.mock('../api/plans', async (orig) => ({
  ...(await orig<typeof import('../api/plans')>()),
  list: vi.fn(), modules: vi.fn(), create: vi.fn(), update: vi.fn(), retire: vi.fn(), unretire: vi.fn(), remove: vi.fn(),
}));

const LIMITS = { users: 5, providers: 2, branches: null, messages_per_month: 500, storage_bytes: null };
const plan = (over: Partial<Plan> = {}): Plan => ({
  id: 'p1', code: 'clinic', name: 'Clinic', name_ar: 'عيادة', price_monthly: 549, price_yearly: 5490, currency: 'SAR', limits: LIMITS,
  module_keys: ['core.patients', 'core.billing'], is_public: true, sort_order: 1, status: 'active', tenants_count: 3, updated_at: '2026-10-10T10:00:00.000Z', ...over,
});
const MODULES: ModuleInfo[] = [
  { key: 'core.patients', name: 'Patients', name_ar: 'المرضى', kind: 'essential', specialty: 'core', resources: ['patients'], sub_features: [] },
  { key: 'core.billing', name: 'Billing', name_ar: 'الفواتير', kind: 'records', specialty: 'core', resources: ['invoices'], sub_features: [] },
  { key: 'core.segmentation', name: 'Segmentation', name_ar: 'التجزئة', kind: 'tool', specialty: 'core', resources: ['segmentation'], sub_features: [] },
];

const finance = { ...owner, id: 'f-1', role: 'platform_finance' as const };

/** 028 T042 (§25 P34): the Plans page lists plans with the placeholder badge and lets an owner create, edit and retire them. */
describe('<Plans>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(plansApi.list).mockResolvedValue([plan(), plan({ id: 'p2', code: 'old', name: 'Old', name_ar: 'قديمة', status: 'retired', tenants_count: 0 })]);
    vi.mocked(plansApi.modules).mockResolvedValue(MODULES);
  });

  it('lists the plans with prices marked as placeholders, limits, module count and clinics', async () => {
    renderPage(<Plans />);
    const row = await screen.findByTestId('plan-clinic');
    expect(within(row).getByText('Placeholder')).toBeInTheDocument();
    expect(within(row).getByText(/549/)).toBeInTheDocument();
    expect(within(row).getByText(/Users: 5/)).toBeInTheDocument();
    expect(within(row).getByText(/Branches: Unlimited/)).toBeInTheDocument();
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-old')).getByText('Retired')).toBeInTheDocument();
  });

  it('hides the write actions from a role that only reads', async () => {
    renderPage(<Plans />, { admin: finance });
    await screen.findByTestId('plan-clinic');
    expect(ROLE_PERMISSIONS.platform_finance).not.toContain('plans:write');
    expect(screen.queryByRole('button', { name: 'New plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('creates a plan from the drawer with its names and ticked modules', async () => {
    vi.mocked(plansApi.create).mockResolvedValue(plan({ id: 'p3', code: 'growth' }));
    renderPage(<Plans />);
    await screen.findByTestId('plan-clinic');
    await userEvent.click(screen.getByRole('button', { name: 'New plan' }));
    await userEvent.type(screen.getByLabelText('Code'), 'growth');
    await userEvent.type(screen.getByLabelText('Name (English)'), 'Growth');
    await userEvent.type(screen.getByLabelText('Name (Arabic)'), 'نمو');
    await userEvent.click(screen.getByLabelText(/Segmentation/));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(plansApi.create).toHaveBeenCalled());
    const sent = vi.mocked(plansApi.create).mock.calls[0][0];
    expect(sent).toMatchObject({ code: 'growth', name: 'Growth', name_ar: 'نمو' });
    expect(sent.module_keys).toEqual(expect.arrayContaining(['core.patients', 'core.segmentation']));
    expect(sent.limits.users).toBeNull();
    await waitFor(() => expect(plansApi.list).toHaveBeenCalledTimes(2));
  });

  it('edits with the updated_at that was read and shows a stale-version refusal', async () => {
    vi.mocked(plansApi.update).mockRejectedValue(new ApiError(409, 'This item was changed by someone else — reload and try again'));
    renderPage(<Plans />);
    const row = await screen.findByTestId('plan-clinic');
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    const code = screen.getByRole('textbox', { name: 'Code' });
    expect(code).toHaveValue('clinic');
    expect(code).toBeDisabled();
    expect(screen.queryByText('Code', { selector: 'label' })).not.toBeInTheDocument();
    const name = screen.getByLabelText('Name (English)');
    await userEvent.clear(name);
    await userEvent.type(name, 'Clinic Plus');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(plansApi.update).toHaveBeenCalledWith('p1', '2026-10-10T10:00:00.000Z', expect.objectContaining({ name: 'Clinic Plus' })));
    expect(await screen.findByText(/changed by someone else/)).toBeInTheDocument();
  });

  it('retires after a confirmation; Restore is offered for a retired plan and Delete only for an unused one', async () => {
    vi.mocked(plansApi.retire).mockResolvedValue(plan({ status: 'retired' }));
    renderPage(<Plans />);
    const row = await screen.findByTestId('plan-clinic');
    expect(within(row).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('plan-old')).getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(within(screen.getByTestId('plan-old')).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Retire' }));
    expect(await screen.findByText('Retire Clinic?')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retire' }));
    await waitFor(() => expect(plansApi.retire).toHaveBeenCalledWith('p1'));
  });

  it('is available in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Plans />);
    expect(await screen.findByRole('heading', { name: 'الخطط' })).toBeInTheDocument();
    expect(within(await screen.findByTestId('plan-clinic')).getByText('مؤقت')).toBeInTheDocument();
  });
});
