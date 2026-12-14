import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InsurerReceivables from '../../pages/InsurerReceivables';
import * as insurerApi from '../../api/insurer-payments';
import * as insuranceApi from '../../api/insurance-companies';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError, receptionistUser } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/insurer-payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/insurer-payments')>()),
  receivables: vi.fn(), create: vi.fn(), list: vi.fn(), reverse: vi.fn(), submitAllocationRequest: vi.fn(), submitReversalRequest: vi.fn(),
  insurerApprovalRequests: vi.fn(), decideInsurerRequest: vi.fn(),
}));
vi.mock('../../api/insurance-companies');

const inv = (id: string, number: string, balance: string, age: number): insurerApi.ReceivableInvoice => ({
  id, invoice_number: number, invoice_date: '2026-09-01', due_date: null, status: 'issued', patient: { id: 'p1', name: `Patient ${number}`, name_ar: null, patient_number: 'P-1' },
  total: '115.00', insurer_total: balance, insurer_paid: '0.00', insurer_balance: balance, age_days: age,
});

const data = (): insurerApi.Receivables => ({
  company: { id: 'c1', name: 'Bupa', name_ar: 'بوبا' },
  invoices: [inv('i1', 'INV-2026-00001', '92.00', 70), inv('i2', 'INV-2026-00002', '60.00', 5)],
  ageing: { d0_30: '60.00', d31_60: '0.00', d61_90: '92.00', d90_plus: '0.00' },
  total: '152.00',
  credit_due: '0.00',
  net: '152.00',
  currency: 'SAR',
});

/** MVP v1.17 §12 rule 20: a credit note on a share the insurer had already paid — the clinic owes the insurer 40.00 back. */
const withCredit = (): insurerApi.Receivables => ({
  ...data(),
  invoices: [...data().invoices, { ...inv('i3', 'INV-2026-00003', '-40.00', 12), status: 'paid', insurer_total: '92.00', insurer_paid: '92.00' }],
  credit_due: '40.00',
  net: '112.00',
});

const payment = (over: Partial<insurerApi.InsurerPayment> = {}): insurerApi.InsurerPayment => ({
  id: 'ip1', insurance_company_id: 'c1', payment_number: 'IP-00001', amount: '100.00', payment_date: '2026-09-20', method: 'bank_transfer', reference_number: null, notes: null,
  allocations: [{ id: 'a1', invoice_id: 'i1', amount: '100.00' }], can_reverse_directly: true, reversed_at: null, reversal_reason: null, ...over,
});
const page = (items: insurerApi.InsurerPayment[]): insurerApi.InsurerPaymentPage => ({ items, total: items.length, skip: 0, take: 20 });

const accounts = (update = true) => ({
  ...adminUser,
  // 050 (MVP v1.48 §20): the receivables are Income Read.
  permissions: [...adminUser.permissions, 'invoices:read', 'income:read', ...(update ? ['invoices:update'] : [])],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'income:read': 'all', ...(update ? { 'invoices:update': 'all' } : {}) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});

const accountsWithEpisodeFinance = () => {
  const base = accounts();
  return {
    ...base,
    permissions: [...base.permissions, 'care_episodes:financial_request', 'care_episodes:financial_decide'],
    scopes: { ...base.scopes, 'care_episodes:financial_request': 'all', 'care_episodes:financial_decide': 'all' },
  };
};

const render = (user = accounts()) => renderPage(<InsurerReceivables />, { route: '/billing/receivables', path: '/billing/receivables', user: user as typeof adminUser });

/** 022 US8 (contracts/ui.md *InsurerReceivables*, *InsurerPaymentDialog*): ageing, open invoices, and recording an insurer payment. */
describe('<InsurerReceivables>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(insuranceApi.list).mockReset().mockResolvedValue([{ id: 'c1', name: 'Bupa', name_ar: 'بوبا', is_active: true } as insuranceApi.InsuranceCompany, { id: 'c2', name: 'Tawuniya', name_ar: null, is_active: true } as insuranceApi.InsuranceCompany]);
    vi.mocked(insurerApi.receivables).mockReset().mockResolvedValue(data());
    vi.mocked(insurerApi.create).mockReset().mockResolvedValue({ id: 'ip1', payment_number: 'IP-00001' } as insurerApi.InsurerPayment);
    vi.mocked(insurerApi.list).mockReset().mockResolvedValue(page([]));
    vi.mocked(insurerApi.reverse).mockReset().mockResolvedValue(payment({ reversed_at: '2026-09-21T10:00:00Z', reversal_reason: 'Paid twice' }));
    vi.mocked(insurerApi.submitAllocationRequest).mockReset().mockResolvedValue({} as insurerApi.InsurerApprovalRequest);
    vi.mocked(insurerApi.submitReversalRequest).mockReset().mockResolvedValue({} as insurerApi.InsurerApprovalRequest);
    vi.mocked(insurerApi.insurerApprovalRequests).mockReset().mockResolvedValue([]);
    vi.mocked(insurerApi.decideInsurerRequest).mockReset().mockResolvedValue({} as insurerApi.InsurerApprovalRequest);
  });

  it('loads the first company: ageing buckets, the total and its open invoices', async () => {
    render();
    expect(await screen.findByText('INV-2026-00001')).toBeInTheDocument();
    // An inactive company can still owe money: the picker lists every company.
    expect(insuranceApi.list).toHaveBeenCalledWith(true);
    expect(insurerApi.receivables).toHaveBeenCalledWith('c1');
    expect(screen.getByText('61-90 days')).toBeInTheDocument();
    expect(screen.getByText(/Total owed/)).toHaveTextContent(/152\.00/);
    expect(screen.getByText('70 days')).toBeInTheDocument();
    // Nothing is due back: no credit or net figures.
    expect(screen.queryByText(/Credit due to the insurer/)).toBeNull();
    expect(screen.queryByText('Credit due')).toBeNull();
  });

  it('a credit due to the insurer: a Credit due chip with the amount shown positive, and the owed, credit-due and net totals', async () => {
    vi.mocked(insurerApi.receivables).mockResolvedValue(withCredit());
    render();
    const row = (await screen.findByText('INV-2026-00003')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Credit due')).toBeInTheDocument();
    expect(row).toHaveTextContent(/40\.00/);
    expect(row).not.toHaveTextContent(/-\s*SAR|SAR\s*-|−/);
    // The owed rows carry no chip.
    expect(within(screen.getByText('INV-2026-00001').closest('tr') as HTMLElement).queryByText('Credit due')).toBeNull();
    expect(screen.getByText(/Total owed/)).toHaveTextContent(/152\.00/);
    expect(screen.getByText(/Credit due to the insurer/)).toHaveTextContent(/40\.00/);
    expect(screen.getByText(/^Net owed/)).toHaveTextContent(/112\.00/);
  });

  it('a net credit (the clinic owes the insurer more than it is owed) is named as such, in a positive amount', async () => {
    vi.mocked(insurerApi.receivables).mockResolvedValue({ ...withCredit(), credit_due: '200.00', net: '-48.00' });
    render();
    expect(await screen.findByText(/Net credit due to the insurer/)).toHaveTextContent(/48\.00/);
    expect(screen.getByText(/Net credit due to the insurer/)).not.toHaveTextContent(/-|−/);
  });

  it('the payment dialog never lists a credit row for allocation', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.receivables).mockResolvedValue(withCredit());
    render();
    await u.click(await screen.findByRole('button', { name: 'Record insurer payment' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByLabelText(/^Amount/)[0]).toHaveValue(152);
    expect(within(dialog).queryByLabelText('Amount for invoice INV-2026-00003')).toBeNull();
    expect(within(dialog).queryByText('INV-2026-00003')).toBeNull();
    await u.click(within(dialog).getByRole('button', { name: 'Save insurer payment' }));
    await waitFor(() =>
      expect(insurerApi.create).toHaveBeenCalledWith(expect.objectContaining({ allocations: [{ invoice_id: 'i1', amount: '92.00' }, { invoice_id: 'i2', amount: '60.00' }] }))
    );
  });

  it('names the credit row and the totals in Arabic', async () => {
    vi.mocked(insurerApi.receivables).mockResolvedValue(withCredit());
    await switchLanguage('ar');
    render();
    const row = (await screen.findByText('INV-2026-00003')).closest('tr') as HTMLElement;
    expect(within(row).getByText('رصيد دائن')).toBeInTheDocument();
    expect(screen.getByText(/رصيد دائن لشركة التأمين/)).toBeInTheDocument();
    expect(screen.getByText(/^صافي المستحق/)).toBeInTheDocument();
  });

  it('only credit rows: Record insurer payment stays off (nothing to allocate)', async () => {
    vi.mocked(insurerApi.receivables).mockResolvedValue({ ...withCredit(), invoices: withCredit().invoices.slice(2), total: '0.00', net: '-40.00' });
    render();
    await screen.findByText('INV-2026-00003');
    expect(screen.getByRole('button', { name: 'Record insurer payment' })).toBeDisabled();
  });

  it('switching company reads that company', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('INV-2026-00001');
    await u.selectOptions(screen.getByRole('combobox', { name: 'Insurance company' }), 'c2');
    await waitFor(() => expect(insurerApi.receivables).toHaveBeenLastCalledWith('c2'));
  });

  it('Record insurer payment lists the open invoices with the amount spread oldest first; Save sends the allocations', async () => {
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Record insurer payment' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByLabelText(/^Amount/)[0]).toHaveValue(152);
    expect(within(dialog).getByLabelText('Amount for invoice INV-2026-00001')).toHaveValue(92);
    expect(within(dialog).getByLabelText('Amount for invoice INV-2026-00002')).toHaveValue(60);

    await u.clear(within(dialog).getAllByLabelText(/^Amount/)[0]);
    await u.type(within(dialog).getAllByLabelText(/^Amount/)[0], '100');
    expect(within(dialog).getByLabelText('Amount for invoice INV-2026-00001')).toHaveValue(92);
    expect(within(dialog).getByLabelText('Amount for invoice INV-2026-00002')).toHaveValue(8);

    await u.click(within(dialog).getByRole('button', { name: 'Save insurer payment' }));
    await waitFor(() =>
      expect(insurerApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ insurance_company_id: 'c1', amount: '100', method: 'bank_transfer', allocations: [{ invoice_id: 'i1', amount: '92.00' }, { invoice_id: 'i2', amount: '8.00' }] })
      )
    );
    await waitFor(() => expect(insurerApi.receivables).toHaveBeenCalledTimes(2));
  });

  it('shows the server refusal inside the dialog and keeps it open', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.create).mockRejectedValue(makeApiError(422, 'The allocations are more than the payment or the insurer balance', { allocations: 'The allocations are more than the payment or the insurer balance' }));
    render();
    await u.click(await screen.findByRole('button', { name: 'Record insurer payment' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save insurer payment' }));
    expect((await screen.findAllByText(/more than the payment or the insurer balance/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a reader without Invoices Update has no Record button; an empty company shows the empty state', async () => {
    const first = render(accounts(false));
    await screen.findByText('INV-2026-00001');
    expect(screen.queryByRole('button', { name: 'Record insurer payment' })).toBeNull();
    first.unmount();
    vi.mocked(insurerApi.receivables).mockResolvedValue({ ...data(), invoices: [], total: '0.00' });
    render();
    expect(await screen.findByText('This company owes nothing')).toBeInTheDocument();
  });

  // Audit C5-17 (D15): an insurer payment is reversed with a reason, never deleted - the list shows it marked.
  it('lists the payments: Reverse asks for a reason (3-300), sends it and reloads; a reversed row shows a Reversed badge and its reason with no button', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment(), payment({ id: 'ip2', payment_number: 'IP-00002', reversed_at: '2026-09-21T10:00:00Z', reversal_reason: 'Wrong company' })]));
    render();
    const open = (await screen.findByText('IP-00001')).closest('tr') as HTMLElement;
    expect(insurerApi.list).toHaveBeenCalledWith('c1');
    const done = screen.getByText('IP-00002').closest('tr') as HTMLElement;
    expect(within(done).getByText('Reversed')).toBeInTheDocument();
    expect(within(done).getByText('Wrong company')).toBeInTheDocument();
    expect(within(done).queryByRole('button', { name: 'Reverse' })).toBeNull();

    await u.click(within(open).getByRole('button', { name: 'Reverse' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText(/Reason/), 'Paid twice');
    await u.click(within(dialog).getByRole('button', { name: 'Reverse payment' }));
    await waitFor(() => expect(insurerApi.reverse).toHaveBeenCalledWith('ip1', 'Paid twice'));
    await waitFor(() => expect(insurerApi.receivables).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the server refusal of a reversal inside the dialog and keeps it open', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment()]));
    vi.mocked(insurerApi.reverse).mockRejectedValue(makeApiError(422, 'Enter at least 3 characters', { reason: 'Enter at least 3 characters' }));
    render();
    await u.click(within((await screen.findByText('IP-00001')).closest('tr') as HTMLElement).getByRole('button', { name: 'Reverse' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText(/Reason/), 'x');
    await u.click(within(dialog).getByRole('button', { name: 'Reverse payment' }));
    expect((await screen.findAllByText('Enter at least 3 characters')).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('uses the approval request flow instead of showing a direct reversal for a strict-mode allocated receipt', async () => {
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment({ can_reverse_directly: false })]));
    render(accountsWithEpisodeFinance());
    const row = (await screen.findByText('IP-00001')).closest('tr') as HTMLElement;
    expect(within(row).queryByRole('button', { name: 'Reverse' })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Request reversal' })).toBeInTheDocument();
  });

  it('submits an exact allocation request for an on-account insurer receipt', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment({ allocations: [] })]));
    render(accountsWithEpisodeFinance());
    const row = (await screen.findByText('IP-00001')).closest('tr') as HTMLElement;
    await u.click(within(row).getByRole('button', { name: 'Request allocation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request insurer receipt allocation' });
    await u.type(within(dialog).getByLabelText('Amount for invoice INV-2026-00001'), '25');
    await u.type(within(dialog).getByLabelText(/Reason/), 'Apply receipt to this visit invoice');
    await u.click(within(dialog).getByRole('button', { name: 'Send allocation request' }));
    await waitFor(() => expect(insurerApi.submitAllocationRequest).toHaveBeenCalledWith('ip1', expect.objectContaining({
      allocations: [{ invoice_id: 'i1', amount: '25' }], reason: 'Apply receipt to this visit invoice', idempotency_key: expect.any(String),
    })));
  });

  it('submits a reversal request and allows an independent approver to execute from the queue', async () => {
    const u = userEvent.setup();
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment()]));
    vi.mocked(insurerApi.insurerApprovalRequests).mockResolvedValue([{
      id: 'request1', episode_id: 'ep1', invoice_id: 'i1', request_type: 'insurer_reversal', status: 'pending',
      payload: { insurer_payment_id: 'ip1', allocations: [{ allocation_id: 'a1', invoice_id: 'i1', amount: '25.00', expected_insurer_balance: '40.00' }] },
      reason: 'Duplicate insurer receipt', requester_id: 'provider1', requester: { first_name: 'Sam', last_name: 'Doctor', first_name_ar: null, last_name_ar: null },
      decision_reason: null, expires_at: '2026-12-08T12:00:00Z', created_at: '2026-12-07T12:00:00Z', decided_at: null, executed_at: null,
    }]);
    render(accountsWithEpisodeFinance());
    const row = (await screen.findByText('IP-00001')).closest('tr') as HTMLElement;
    await u.click(within(row).getByRole('button', { name: 'Request reversal' }));
    const reversal = await screen.findByRole('dialog', { name: 'Request insurer receipt reversal' });
    await u.type(within(reversal).getByLabelText(/Reason/), 'Duplicate receipt posted to this episode');
    await u.click(within(reversal).getByRole('button', { name: 'Send reversal request' }));
    await waitFor(() => expect(insurerApi.submitReversalRequest).toHaveBeenCalledWith('ip1', expect.objectContaining({
      reason: 'Duplicate receipt posted to this episode', idempotency_key: expect.any(String),
    })));

    await u.click(screen.getByRole('button', { name: 'Insurer approval requests' }));
    const queue = await screen.findByRole('dialog', { name: 'Insurer approval requests' });
    await u.selectOptions(within(queue).getByRole('combobox', { name: 'Request type' }), 'reversal');
    expect(within(queue).getByText('Sam Doctor')).toBeInTheDocument();
    expect(within(queue).getByText('Duplicate insurer receipt')).toBeInTheDocument();
    await u.click(within(queue).getByRole('button', { name: 'Approve' }));
    await u.click(within(queue).getAllByRole('button', { name: 'Approve' })[1]);
    await waitFor(() => expect(insurerApi.decideInsurerRequest).toHaveBeenCalledWith('reversal', 'request1', 'approve', undefined));
  });

  it('a reader without Invoices Update sees the payments but no Reverse button; Arabic names the action and the badge', async () => {
    vi.mocked(insurerApi.list).mockResolvedValue(page([payment(), payment({ id: 'ip2', payment_number: 'IP-00002', reversed_at: '2026-09-21T10:00:00Z', reversal_reason: 'x' })]));
    const first = render(accounts(false));
    await screen.findByText('IP-00001');
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeNull();
    first.unmount();
    await switchLanguage('ar');
    render();
    const row = (await screen.findByText('IP-00001')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'عكس' })).toBeInTheDocument();
    expect(within(screen.getByText('IP-00002').closest('tr') as HTMLElement).getByText('تم العكس')).toBeInTheDocument();
  });

  it('is reachable from the sidebar: a Receivables item behind income:read (050 — never the Receptionist)', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/receivables');
    expect(item).toMatchObject({ labelKey: 'nav.receivables', permissions: ['income:read'] });
    expect(receptionistUser.permissions).not.toContain('invoices:update');
  });
});
