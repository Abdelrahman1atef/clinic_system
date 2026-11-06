import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CashCountDialog } from '../../../components/billing/CashCountDialog';
import * as cashApi from '../../../api/cash-counts';
import * as slipPdf from '../../../components/billing/cashCountSlipPdf';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/cash-counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/cash-counts')>()),
  cashCountsApi: { position: vi.fn(), list: vi.fn(), get: vi.fn(), count: vi.fn(), review: vi.fn(), void: vi.fn() },
}));
vi.mock('../../../components/billing/cashCountSlipPdf', () => ({ printCashCountSlip: vi.fn(async () => undefined) }));

const api = vi.mocked(cashApi.cashCountsApi);

const position = (over: Partial<cashApi.CashPosition> = {}): cashApi.CashPosition => ({
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي' },
  cashier: { id: 'u5', name: 'Rana Desk', name_ar: 'رنا', employee_number: 'R-07' },
  currency: 'SAR',
  previous_count_id: 'c0',
  period_from: '2026-11-01T06:00:00.000Z',
  baseline: false,
  opening_amount: '20.00',
  cash_received: '100.00',
  cash_refunded: '20.00',
  expected_amount: '100.00',
  non_cash: [{ method: 'card', received: '60.00', refunded: '0.00', net: '60.00' }],
  ...over,
});

const count = (over: Partial<cashApi.CashCount> = {}): cashApi.CashCount => ({
  id: 'c1',
  branch: { id: 'br1', name: 'Main', name_ar: null },
  cashier: { id: 'u5', name: 'Rana Desk', name_ar: null },
  counted_by: { id: 'u1', name: 'Admin User', name_ar: null },
  counted_at: '2026-11-02T10:00:00.000Z',
  period_from: '2026-11-01T06:00:00.000Z',
  is_baseline: false,
  state: 'open',
  opening_amount: '20.00',
  cash_received: '100.00',
  cash_refunded: '20.00',
  expected_amount: '100.00',
  counted_amount: '95.00',
  handed_over_amount: '20.00',
  float_amount: '75.00',
  difference: '-5.00',
  note: null,
  resolution: null,
  voided: null,
  created_at: '2026-11-02T10:00:00.000Z',
  ...over,
});

const show = (onSaved = vi.fn()) =>
  renderPage(<CashCountDialog open cashier={{ id: 'u5', name: 'Rana Desk' }} branchId="br1" onClose={vi.fn()} onSaved={onSaved} />);

const type = async (u: ReturnType<typeof userEvent.setup>, label: RegExp, value: string) => {
  const input = await screen.findByLabelText(label);
  await u.clear(input);
  await u.type(input, value);
};

/** v1.63.13 (MVP §12 rule 47): the *Count cash* dialog - position, two amounts, live difference and float, result and the slip. */
describe('<CashCountDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    api.position.mockReset().mockResolvedValue(position());
    api.count.mockReset().mockResolvedValue(count());
    vi.mocked(slipPdf.printCashCountSlip).mockClear();
  });

  it('reads the position of that cashier in that branch and shows opening, received, refunded, expected and the other methods', async () => {
    show();
    expect(await screen.findByText('Expected cash')).toBeInTheDocument();
    expect(api.position).toHaveBeenCalledWith({ cashier_id: 'u5', branch_id: 'br1' });
    expect(screen.getByText('Opening (float of the last count)').parentElement).toHaveTextContent(/20\.00/);
    expect(screen.getByText('Cash received').parentElement).toHaveTextContent(/100\.00/);
    expect(screen.getByText('Cash refunded').parentElement).toHaveTextContent(/20\.00/);
    expect(screen.getByText('Expected cash').parentElement).toHaveTextContent(/100\.00/);
    expect(screen.getByText(/Card: .*60\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/Baseline — nothing to compare yet/)).toBeNull();
  });

  it('a first count is worded as a baseline: nothing to compare, no expected amount, and no live difference', async () => {
    const u = userEvent.setup();
    api.position.mockResolvedValue(position({ baseline: true, opening_amount: null, cash_received: null, cash_refunded: null, expected_amount: null, previous_count_id: null, period_from: null }));
    show();
    expect(await screen.findByText(/Baseline — nothing to compare yet, this count fixes the float\./)).toBeInTheDocument();
    expect(screen.queryByText('Expected cash')).toBeNull();
    await type(u, /Counted cash/, '95');
    expect(screen.queryByText(/Shortage|Surplus/)).toBeNull();
    expect(screen.getByText(/Float left in the drawer:/)).toHaveTextContent(/95\.00/);
  });

  it('shows the live difference and the float left as amounts are typed', async () => {
    const u = userEvent.setup();
    show();
    await type(u, /Counted cash/, '95');
    await type(u, /Handed over/, '20');
    expect(screen.getByText(/Shortage/)).toHaveTextContent(/5\.00/);
    expect(screen.getByText(/Float left in the drawer:/)).toHaveTextContent(/75\.00/);
    await type(u, /Counted cash/, '110');
    expect(screen.getByText(/Surplus/)).toHaveTextContent(/10\.00/);
    await type(u, /Counted cash/, '100');
    expect(screen.getByText('Balanced')).toBeInTheDocument();
  });

  it('refuses a handed-over amount above the counted cash before any request', async () => {
    const u = userEvent.setup();
    show();
    await type(u, /Counted cash/, '50');
    await type(u, /Handed over/, '60');
    expect(screen.getAllByText('The amount handed over cannot be more than the counted cash').length).toBeGreaterThan(0);
    await u.click(screen.getByRole('button', { name: 'Save count' }));
    expect(api.count).not.toHaveBeenCalled();
  });

  it('needs the counted cash; handed over starts at zero', async () => {
    const u = userEvent.setup();
    show();
    expect(await screen.findByLabelText(/Handed over/)).toHaveValue(0);
    await u.click(screen.getByRole('button', { name: 'Save count' }));
    expect(await screen.findByText('Enter the counted cash')).toBeInTheDocument();
    expect(api.count).not.toHaveBeenCalled();
  });

  it('saves the count, then shows the result with its figures and offers the hand-over slip', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    show(onSaved);
    await type(u, /Counted cash/, '95');
    await type(u, /Handed over/, '20');
    await u.type(screen.getByLabelText('Note'), 'Short at close');
    await u.click(screen.getByRole('button', { name: 'Save count' }));
    await waitFor(() => expect(api.count).toHaveBeenCalledWith({ cashier_id: 'u5', branch_id: 'br1', counted_amount: '95', handed_over_amount: '20', note: 'Short at close' }));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
    expect(await screen.findByText('The count is saved.')).toBeInTheDocument();
    expect(screen.getByText(/Shortage/)).toHaveTextContent(/5\.00/);
    expect(screen.getByText('Float left in the drawer').parentElement).toHaveTextContent(/75\.00/);
    await u.click(screen.getByRole('button', { name: 'Print hand-over slip' }));
    await waitFor(() => expect(slipPdf.printCashCountSlip).toHaveBeenCalledTimes(1));
    expect(vi.mocked(slipPdf.printCashCountSlip).mock.calls[0][0]).toMatchObject({ currency: 'SAR', employeeNumber: 'R-07', rtl: false, language: 'en' });
  });

  it('a baseline result reads Baseline, with no expected amount', async () => {
    const u = userEvent.setup();
    api.position.mockResolvedValue(position({ baseline: true, opening_amount: null, cash_received: null, cash_refunded: null, expected_amount: null }));
    api.count.mockResolvedValue(count({ is_baseline: true, state: 'baseline', expected_amount: null, difference: null, opening_amount: null, cash_received: null, cash_refunded: null }));
    show();
    await type(u, /Counted cash/, '95');
    await u.click(screen.getByRole('button', { name: 'Save count' }));
    expect(await screen.findByText('Baseline')).toBeInTheDocument();
    expect(screen.queryByText('Expected cash')).toBeNull();
  });

  it('shows the server field error on the handed-over amount and stays open', async () => {
    const u = userEvent.setup();
    api.count.mockRejectedValue(makeApiError(422, 'Handed over is more than counted', { handed_over_amount: 'Handed over is more than counted' }));
    show();
    await type(u, /Counted cash/, '95');
    await u.click(screen.getByRole('button', { name: 'Save count' }));
    expect((await screen.findAllByText('Handed over is more than counted')).length).toBeGreaterThan(0);
    expect(screen.queryByText('The count is saved.')).toBeNull();
  });
});
