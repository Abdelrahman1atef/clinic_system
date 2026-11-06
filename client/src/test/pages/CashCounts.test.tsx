import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CashCounts from '../../pages/CashCounts';
import * as cashApi from '../../api/cash-counts';
import * as branchesApi from '../../api/branches';
import * as slipPdf from '../../components/billing/cashCountSlipPdf';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS, visibleSections } from '../../layout/navigation';

vi.mock('../../api/cash-counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/cash-counts')>()),
  cashCountsApi: { position: vi.fn(), list: vi.fn(), get: vi.fn(), count: vi.fn(), review: vi.fn(), void: vi.fn() },
}));
vi.mock('../../api/branches');
vi.mock('../../components/billing/cashCountSlipPdf', () => ({ printCashCountSlip: vi.fn(async () => undefined) }));

const api = vi.mocked(cashApi.cashCountsApi);

const person = (id: string, name: string) => ({ id, name, name_ar: null });
const count = (over: Partial<cashApi.CashCount> = {}): cashApi.CashCount => ({
  id: 'c1',
  branch: { id: 'br1', name: 'Main', name_ar: null },
  cashier: person('u5', 'Rana Desk'),
  counted_by: person('u1', 'Admin User'),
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
  note: 'Short at close',
  resolution: null,
  voided: null,
  created_at: '2026-11-02T10:00:00.000Z',
  ...over,
});

const counts = (): cashApi.CashCount[] => [
  count(),
  count({ id: 'c2', counted_at: '2026-11-01T10:00:00.000Z', state: 'balanced', difference: '0.00', expected_amount: '95.00', counted_amount: '95.00', note: null }),
  count({
    id: 'c3', cashier: person('u6', 'Omar Doctor'), branch: { id: 'br2', name: 'North', name_ar: null }, is_baseline: true, state: 'baseline', expected_amount: null, difference: null,
    opening_amount: null, cash_received: null, cash_refunded: null, period_from: null, counted_amount: '50.00', handed_over_amount: '0.00', float_amount: '50.00', note: null,
  }),
];

const grants = (...pairs: string[]) => ({
  ...adminUser,
  permissions: [...adminUser.permissions, ...pairs],
  scopes: { ...adminUser.scopes, ...Object.fromEntries(pairs.map((p) => [p, 'all'])) },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
});
const owner = grants('cash_counts:read', 'cash_counts:record', 'cash_counts:review', 'cash_counts:void');
/** An Admin who is not the Owner: reads and reviews, never voids (and is user u9, so a count of theirs can be tested). */
const admin = { ...grants('cash_counts:read', 'cash_counts:review'), id: 'u9', roles: ['admin'] };

const render = (user: typeof adminUser = owner as typeof adminUser) => renderPage(<CashCounts />, { route: '/billing/cash-counts', path: '/billing/cash-counts', user });

const openCount = async (u: ReturnType<typeof userEvent.setup>, name: string) => {
  await u.click((await screen.findAllByRole('button', { name: new RegExp(`Open the count of ${name}`) }))[0]);
  return screen.findByRole('dialog', { name: 'Cash count' });
};

/** v1.63.13 (MVP §12 rule 47, *Where*): the *Cash counts* page - the list, *Open differences*, the detail with review and void. */
describe('<CashCounts>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    api.list.mockReset().mockResolvedValue({ items: counts(), total: 3, skip: 0, take: 20 });
    api.review.mockReset();
    api.void.mockReset();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([{ id: 'br1', name: 'Main' } as branchesApi.Branch, { id: 'br2', name: 'North' } as branchesApi.Branch]);
    vi.mocked(slipPdf.printCashCountSlip).mockClear();
  });

  it('lists the counts with counted, expected, a result badge and a state badge (a baseline has no expected amount)', async () => {
    render();
    const shortage = (await screen.findAllByRole('button', { name: /Open the count of Rana Desk/ }))[0].closest('tr') as HTMLElement;
    expect(within(shortage).getByText(/95\.00/)).toBeInTheDocument();
    expect(within(shortage).getByText(/Shortage/)).toHaveTextContent(/5\.00/);
    expect(within(shortage).getByText('Open')).toBeInTheDocument();
    expect(within(shortage).getByText('Admin User')).toBeInTheDocument();
    const balanced = screen.getAllByText('Balanced')[0].closest('tr') as HTMLElement;
    expect(within(balanced).getAllByText('Balanced')).toHaveLength(2);
    const baseline = (screen.getAllByRole('button', { name: /Open the count of Omar Doctor/ })[0]).closest('tr') as HTMLElement;
    expect(within(baseline).getAllByText('Baseline')).toHaveLength(2);
    expect(within(baseline).getByText('—')).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith({ skip: 0, take: 20, cashier_id: undefined, branch_id: undefined, from: undefined, to: undefined, open: undefined });
  });

  it('*Open differences* reads only the unreviewed ones, and the filters read again', async () => {
    const u = userEvent.setup();
    render();
    await screen.findAllByRole('button', { name: /Open the count of Rana Desk/ });
    await u.click(screen.getByRole('button', { name: 'Open differences' }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ open: true, skip: 0 })));
    await u.selectOptions(await screen.findByRole('combobox', { name: 'Branch' }), 'br2');
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ open: true, branch_id: 'br2' })));
    await u.selectOptions(screen.getByRole('combobox', { name: 'Cashier' }), 'u5');
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cashier_id: 'u5', branch_id: 'br2' })));
    const from = screen.getByLabelText('From');
    await u.type(from, '2026-11-01');
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-11-01' })));
  });

  it('shows the empty state', async () => {
    api.list.mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    render();
    expect(await screen.findByText('No cash counts yet')).toBeInTheDocument();
  });

  it('a row opens the count with every figure, who counted it and the note', async () => {
    const u = userEvent.setup();
    render();
    const dialog = await openCount(u, 'Rana Desk');
    for (const label of ['Cashier', 'Branch', 'Counted at', 'Counted by', 'Opening (float of the last count)', 'Cash received', 'Cash refunded', 'Expected cash', 'Counted cash', 'Difference', 'Handed over', 'Float left in the drawer', 'Note']) {
      expect(within(dialog).getByText(label)).toBeInTheDocument();
    }
    expect(within(dialog).getByText('Float left in the drawer').parentElement).toHaveTextContent(/75\.00/);
    expect(within(dialog).getByText('Short at close')).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Print hand-over slip' }));
    await waitFor(() => expect(slipPdf.printCashCountSlip).toHaveBeenCalledTimes(1));
    expect(vi.mocked(slipPdf.printCashCountSlip).mock.calls[0][0]).toMatchObject({ count: expect.objectContaining({ id: 'c1' }), currency: 'SAR' });
  });

  it('a baseline detail has no expected amount or difference', async () => {
    const u = userEvent.setup();
    render();
    const dialog = await openCount(u, 'Omar Doctor');
    expect(within(dialog).queryByText('Expected cash')).toBeNull();
    expect(within(dialog).queryByText('Difference')).toBeNull();
    expect(within(dialog).getByText('Counted cash')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('Review needs a note of 3 characters, sends the resolution, and the count shows its decision', async () => {
    const u = userEvent.setup();
    const reviewed = count({
      state: 'reviewed',
      resolution: { resolution: 'accepted', note: 'Recovered from salary', resolved_by: person('u1', 'Admin User'), resolved_at: '2026-11-03T08:00:00.000Z' },
    });
    api.review.mockResolvedValue(reviewed);
    render();
    const dialog = await openCount(u, 'Rana Desk');
    await u.click(within(dialog).getByRole('button', { name: 'Review' }));
    const save = within(dialog).getByRole('button', { name: 'Record review' });
    expect(save).toBeDisabled();
    await u.type(within(dialog).getByLabelText(/What became of the difference/), 'ab');
    expect(save).toBeDisabled();
    await u.type(within(dialog).getByLabelText(/What became of the difference/), 'c Recovered from salary');
    await u.click(within(dialog).getByRole('radio', { name: 'Accepted' }));
    await u.click(save);
    await waitFor(() => expect(api.review).toHaveBeenCalledWith('c1', { resolution: 'accepted', note: 'abc Recovered from salary' }));
    expect(await within(dialog).findByText('Recovered from salary')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Accepted').length).toBeGreaterThan(0);
    expect(api.list.mock.calls.length).toBeGreaterThan(1);
    expect(within(dialog).queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('shows the server refusal of a review in the dialog and stays on the form', async () => {
    const u = userEvent.setup();
    api.review.mockRejectedValue(makeApiError(409, 'This count was already reviewed'));
    render();
    const dialog = await openCount(u, 'Rana Desk');
    await u.click(within(dialog).getByRole('button', { name: 'Review' }));
    await u.type(within(dialog).getByLabelText(/What became of the difference/), 'Looked into it');
    await u.click(within(dialog).getByRole('button', { name: 'Record review' }));
    expect(await within(dialog).findByText('This count was already reviewed')).toBeInTheDocument();
  });

  it('a reviewer who recorded the count (not the Owner) is not offered Review, and is told why', async () => {
    const u = userEvent.setup();
    api.list.mockResolvedValue({ items: [count({ counted_by: person('u9', 'Admin Nine') })], total: 1, skip: 0, take: 20 });
    render(admin as typeof adminUser);
    const dialog = await openCount(u, 'Rana Desk');
    expect(within(dialog).queryByRole('button', { name: 'Review' })).toBeNull();
    expect(within(dialog).getByText(/reviewed by someone else/)).toBeInTheDocument();
  });

  it('Review is only for an open count: a balanced one has none', async () => {
    const u = userEvent.setup();
    render();
    const rows = await screen.findAllByRole('button', { name: /Open the count of Rana Desk/ });
    await u.click(rows[1]);
    const dialog = await screen.findByRole('dialog', { name: 'Cash count' });
    expect(within(dialog).queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('Void is for the Owner only, on the latest count: it needs a reason and sends it', async () => {
    const u = userEvent.setup();
    api.void.mockResolvedValue(count({ state: 'voided', voided: { voided_at: '2026-11-03T08:00:00.000Z', voided_by: person('u1', 'Admin User'), reason: 'Counted twice' } }));
    render();
    const dialog = await openCount(u, 'Rana Desk');
    await u.click(within(dialog).getByRole('button', { name: 'Void' }));
    const save = within(dialog).getByRole('button', { name: 'Void count' });
    expect(save).toBeDisabled();
    await u.type(within(dialog).getByLabelText(/Reason/), 'Counted twice');
    await u.click(save);
    await waitFor(() => expect(api.void).toHaveBeenCalledWith('c1', 'Counted twice'));
    expect(await within(dialog).findByText('Counted twice')).toBeInTheDocument();
    expect(within(dialog).getByText('Voided')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Void' })).toBeNull();
  });

  it('no Void for a reviewer who is not the Owner (Review is still there)', async () => {
    const u = userEvent.setup();
    render(admin as typeof adminUser);
    const dialog = await openCount(u, 'Rana Desk');
    expect(within(dialog).queryByRole('button', { name: 'Void' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Review' })).toBeInTheDocument();
  });

  it('the Owner is not offered Void on an older count of a cashier whose later count is listed', async () => {
    const u = userEvent.setup();
    render();
    const rows = await screen.findAllByRole('button', { name: /Open the count of Rana Desk/ });
    await u.click(rows[1]);
    const dialog = await screen.findByRole('dialog', { name: 'Cash count' });
    expect(within(dialog).queryByRole('button', { name: 'Void' })).toBeNull();
  });

  it('shows the read error instead of a list', async () => {
    api.list.mockRejectedValue(makeApiError(403, 'Not allowed'));
    render();
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
  });

  it('is in the sidebar under Billing behind cash_counts:read at full scope, and in the route table', () => {
    const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/cash-counts');
    expect(item).toMatchObject({ labelKey: 'nav.cash_counts', permissions: ['cash_counts:read'], fullScope: true });
    const scopes: Record<string, string> = { 'cash_counts:read': 'own' };
    const canAny = (pairs: string[]) => pairs.some((p) => p in scopes);
    const canFullyAny = (pairs: string[]) => pairs.some((p) => scopes[p] === 'all');
    // A reader of their own counts (a doctor, the receptionist) does not get the page entry: they see them on My collections.
    expect(visibleSections(canAny, canFullyAny).flatMap((s) => s.items).some((i) => i.to === '/billing/cash-counts')).toBe(false);
    scopes['cash_counts:read'] = 'all';
    expect(visibleSections(canAny, canFullyAny).flatMap((s) => s.items).some((i) => i.to === '/billing/cash-counts')).toBe(true);
  });
});
