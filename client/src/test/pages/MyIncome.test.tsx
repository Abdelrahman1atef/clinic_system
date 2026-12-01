import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MyIncome from '../../pages/MyIncome';
import * as billingApi from '../../api/billing';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, doctorUser } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import { localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';

vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), providerIncome: vi.fn() }));

const dina = { id: 'u2', name: 'Dina Doctor', name_ar: null };
const omar = { id: 'u4', name: 'Omar Doctor', name_ar: null };

const income = (over: Partial<billingApi.ProviderIncome> = {}): billingApi.ProviderIncome => ({
  provider: dina,
  providers: [],
  from: '2026-10-01',
  to: '2026-10-07',
  currency: 'SAR',
  billed: '115.00',
  collected: '50.00',
  by_day: [{ date: '2026-10-05', billed: '115.00', collected: '50.00' }],
  by_service: [{ description: 'Filling', quantity: 1, amount: '100.00' }],
  ...over,
});

const accounts = {
  ...adminUser,
  id: 'u9',
  roles: ['accountant'],
  is_provider: false,
  permissions: ['invoices:read', 'income:read'],
  scopes: { 'invoices:read': 'all', 'income:read': 'all' } as Record<string, string> | undefined,
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};
// 050 (MVP v1.48 §20): the doctor's Income Read is (a) — their own.
const doctor = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, 'invoices:read', 'income:read'],
  scopes: { ...doctorUser.scopes, 'invoices:read': 'summary', 'income:read': 'own' },
};

const render = (user: typeof adminUser = doctor as typeof adminUser) => renderPage(<MyIncome />, { route: '/billing/income', path: '/billing/income', user });

/** 022 US10 (contracts/ui.md *MyIncome*): billed and collected for a period, by day and service; a doctor is locked to themselves. */
describe('<MyIncome>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue(income());
  });

  it('a doctor reads their own income for today without choosing a provider (no provider filter shown)', async () => {
    render();
    expect(await screen.findByRole('cell', { name: 'Filling' })).toBeInTheDocument();
    const call = vi.mocked(billingApi.providerIncome).mock.calls[0][0];
    expect(call).toMatchObject({ provider_id: undefined, from: localToday(), to: localToday() });
    expect(screen.queryByRole('combobox', { name: 'Provider' })).toBeNull();
    expect(screen.getAllByText('Billed')[0].nextElementSibling?.textContent).toBe(formatMoney('115.00', 'SAR', 'en'));
    expect(screen.getAllByText('Collected')[0].nextElementSibling?.textContent).toBe(formatMoney('50.00', 'SAR', 'en'));
  });

  it('last month and a custom range re-read with those dates', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByRole('cell', { name: 'Filling' });
    await u.click(screen.getByRole('radio', { name: 'Last month' }));
    await waitFor(() => {
      const last = vi.mocked(billingApi.providerIncome).mock.calls.at(-1)?.[0];
      expect(last?.from).toMatch(/^\d{4}-\d{2}-01$/);
      expect((last?.to ?? '') < localToday()).toBe(true);
    });
    await u.click(screen.getByRole('radio', { name: 'Custom' }));
    await u.clear(screen.getByLabelText(/^from/i));
    await u.type(screen.getByLabelText(/^from/i), '2026-02-01');
    await waitFor(() => expect(vi.mocked(billingApi.providerIncome).mock.calls.at(-1)?.[0]?.from).toBe('2026-02-01'));
  });

  it('the accounts desk gets a provider Select from the first answer and asks for the chosen provider', async () => {
    const u = userEvent.setup();
    vi.mocked(billingApi.providerIncome).mockResolvedValueOnce(income({ provider: null, providers: [dina, omar], billed: '0.00', collected: '0.00', by_day: [], by_service: [] }));
    render(accounts as unknown as typeof adminUser);
    expect(await screen.findByText('Choose a provider to see their income.')).toBeInTheDocument();
    await u.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), 'u4');
    await waitFor(() => expect(vi.mocked(billingApi.providerIncome).mock.calls.at(-1)?.[0]?.provider_id).toBe('u4'));
    expect(await screen.findByRole('cell', { name: 'Filling' })).toBeInTheDocument();
  });

  it('names the consultation rows in the interface language from their visit category', async () => {
    await switchLanguage('ar');
    vi.mocked(billingApi.providerIncome).mockResolvedValue(
      income({ by_service: [{ description: 'Follow-up consultation', quantity: 2, amount: '100.00', visit_category: 'follow_up' }, { description: 'Filling', quantity: 1, amount: '100.00', visit_category: null }] })
    );
    render();
    expect(await screen.findByRole('cell', { name: 'استشارة متابعة' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Filling' })).toBeInTheDocument();
    expect(screen.queryByText('Follow-up consultation')).toBeNull();
  });

  it('is reachable from the sidebar: a Provider income item behind income:read (050 — never the Receptionist)', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/income');
    expect(item).toMatchObject({ labelKey: 'nav.provider_income', permissions: ['income:read'] });
  });

  it('050: a full Invoices Read without full Income Read gets no provider picker (the request names nobody)', async () => {
    const desk = { ...accounts, permissions: ['invoices:read', 'income:read'], scopes: { 'invoices:read': 'all', 'income:read': 'own' } };
    render(desk as unknown as typeof adminUser);
    expect(await screen.findByRole('cell', { name: 'Filling' })).toBeInTheDocument();
    expect(vi.mocked(billingApi.providerIncome).mock.calls[0][0]).toMatchObject({ provider_id: undefined });
    expect(screen.queryByRole('combobox', { name: 'Provider' })).toBeNull();
  });
});
