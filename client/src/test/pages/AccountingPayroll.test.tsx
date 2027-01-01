import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import { localToday } from '../../utils/date';
import * as providersApi from '../../api/providers';
import AccountingPayroll from '../../components/accounting/AccountingPayroll';
import { adminUser } from '../mocks/api';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listPayrollBatches: vi.fn(), setPayrollCompensation: vi.fn(), previewPayroll: vi.fn(), applyPayroll: vi.fn(),
}));
vi.mock('../../api/providers', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/providers')>(), list: vi.fn() }));

/**
 * #1221: the page defaulted its payroll period to the UTC month (`new Date().toISOString().slice(0, 7)`), so a clinic east of UTC
 * opening it in the first hours of its own morning was handed the previous month. Cairo is UTC+2 and 22:30 UTC on 31 December is
 * 00:30 on 1 January there - the instant where a UTC slice and the clinic's day disagree, and the only kind of instant that can
 * tell the two implementations apart. A case that ran in UTC would pass against the defect, so the process is put in Cairo for
 * this file, the way `MoneyDateDefaults.test.tsx` does for #1021.
 */
const originalTz = process.env.TZ;
beforeAll(() => { process.env.TZ = 'Africa/Cairo'; });
afterAll(() => { process.env.TZ = originalTz; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** The period the page opens on, read when the case runs: the zone is set in `beforeAll`, after this module's body has loaded. */
const openPeriod = () => `${localToday().slice(0, 7)}-01`;
const atCairoMidnight = () => {
  // Only Date is faked: rendering and user events keep their own timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T22:30:00Z'));
  // The defect, stated: at this instant UTC is still December, and December is the month the page used to open.
  expect(new Date().toISOString().slice(0, 7)).toBe('2026-12');
  expect(localToday().slice(0, 7)).toBe('2027-01');
};

const provider = { id: 'provider-1', first_name: 'Nora', last_name: 'Doctor', first_name_ar: 'نورا', last_name_ar: 'طبيبة', email: 'nora@example.test', specialty: 'dentistry', branch_id: 'branch-1' };
const user = { ...adminUser, permissions: [...adminUser.permissions, 'accounting_payroll:read', 'accounting_payroll:prepare'] };

it('opens on the clinic month, not the UTC month, when the two disagree', async () => {
  vi.mocked(accounting.listPayrollBatches).mockResolvedValue([]);
  vi.mocked(providersApi.list).mockResolvedValue([provider]);
  atCairoMidnight();
  await switchLanguage('en');
  renderPage(<AccountingPayroll />, { user });
  await screen.findByRole('heading', { name: 'Payroll accounting' });

  expect(document.querySelector<HTMLInputElement>('input[name="payroll_period"]')!.value).toBe('2027-01-01');
  // The compensation's start date is seeded from the same period, so it moves with it.
  expect(document.querySelector<HTMLInputElement>('input[name="payroll_effective_from"]')!.value).toBe('2027-01-01');
});

it('previews and applies payroll rows with review outcomes and bilingual labels', async () => {
  const period = openPeriod();
  vi.mocked(accounting.listPayrollBatches).mockResolvedValue([]);
  vi.mocked(providersApi.list).mockResolvedValue([provider]);
  vi.mocked(accounting.previewPayroll).mockResolvedValue({ period_start: period, currency: 'SAR', rows: [
    { provider_id: provider.id, branch_id: provider.branch_id, component_key: 'dec-doctor', amount_minor: '5000', expected_minor: '5000', outcome: 'create_accrual' },
    { provider_id: provider.id, branch_id: provider.branch_id, component_key: 'dec-conflict', amount_minor: '5001', expected_minor: '5000', outcome: 'review_conflict' },
  ] });
  vi.mocked(accounting.applyPayroll).mockResolvedValue({ id: 'batch-1', batch_key: 'batch-key', period_start: period, rows: [] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingPayroll />, { user });
  await screen.findByRole('heading', { name: 'Payroll accounting' });
  await actor.selectOptions(screen.getAllByLabelText('Provider')[0], provider.id);
  await actor.type(screen.getByLabelText('Payroll component key'), 'dec-doctor');
  await actor.type(screen.getByLabelText('Imported amount'), '50.00');
  await actor.click(screen.getByRole('button', { name: 'Add import row' }));
  await actor.type(screen.getByLabelText('Payroll component key'), 'dec-conflict');
  await actor.type(screen.getByLabelText('Imported amount'), '50.01');
  await actor.click(screen.getByRole('button', { name: 'Add import row' }));
  await actor.click(screen.getByRole('button', { name: 'Preview amounts' }));
  expect(await screen.findByText('Ready to accrue')).toBeInTheDocument();
  expect(screen.getByText('Amount differs from approved terms')).toBeInTheDocument();
  await actor.click(screen.getByRole('button', { name: 'Apply valid rows' }));
  await answerConfirm(actor, 'Apply the reviewed payroll rows? Valid rows will create payroll accruals; review rows remain unapplied.');
  await waitFor(() => expect(accounting.applyPayroll).toHaveBeenCalledWith(period, [
    expect.objectContaining({ provider_id: provider.id, branch_id: provider.branch_id, component_key: 'dec-doctor', amount_minor: '5000' }),
    expect.objectContaining({ provider_id: provider.id, branch_id: provider.branch_id, component_key: 'dec-conflict', amount_minor: '5001' }),
  ], expect.any(String)));
  await switchLanguage('ar');
  expect(document.documentElement.dir).toBe('rtl');
  expect(await screen.findByRole('heading', { name: 'محاسبة الرواتب' })).toBeInTheDocument();
});

it('keeps preparation and import controls hidden from payroll readers', async () => {
  vi.mocked(accounting.listPayrollBatches).mockResolvedValue([]);
  vi.mocked(providersApi.list).mockResolvedValue([provider]);
  await switchLanguage('en');
  renderPage(<AccountingPayroll />, { user: { ...user, permissions: user.permissions.filter((permission) => permission !== 'accounting_payroll:prepare') } });
  expect(await screen.findByRole('heading', { name: 'Payroll accounting' })).toBeInTheDocument();
  expect(screen.queryByText('Compensation terms')).not.toBeInTheDocument();
  expect(screen.queryByText('Review payroll import')).not.toBeInTheDocument();
});

/**
 * #991: the fixed compensation field is money now. A case that types a value which is valid in BOTH units - "1" is 1.00
 * and also 1 minor unit - proves nothing about the conversion, so this one types a value that cannot be mistaken and pins
 * what reaches the wire.
 */
it('sends the fixed compensation in minor units when it is typed as money', async () => {
  vi.mocked(accounting.listPayrollBatches).mockResolvedValue([]);
  vi.mocked(providersApi.list).mockResolvedValue([provider]);
  vi.mocked(accounting.setPayrollCompensation).mockResolvedValue({ id: 'comp-1' } as never);
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<AccountingPayroll />, { user });

  await screen.findByRole('heading', { name: 'Payroll accounting' });
  await actor.selectOptions(screen.getAllByLabelText('Provider')[0], provider.id);
  await actor.type(screen.getByLabelText(/Fixed amount/), '1500.00');
  await actor.type(screen.getByLabelText(/Signed agreement or reason/), 'annual agreement');
  await actor.click(screen.getByRole('button', { name: 'Save compensation version' }));

  await waitFor(() => expect(accounting.setPayrollCompensation).toHaveBeenCalledWith(expect.objectContaining({ fixed_minor: '150000' })));
});
