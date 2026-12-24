import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as accounting from '../../api/accounting';
import AccountingCostAllocations from '../../components/accounting/AccountingCostAllocations';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

/**
 * 079 (#136): the monthly close counts cost allocations still in draft, and a month cannot be published while one is there. Until this screen the
 * only way to approve one was an API call nobody could see - a refusal with no exit in the app. These cases pin the two things that make it an
 * exit: the count is shown in words, and approving calls the API and re-reads the list.
 */
vi.mock('../../api/accounting', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/accounting')>(),
  getCostAllocations: vi.fn(),
  approveCostAllocation: vi.fn(),
}));

const allocation = (over: Partial<accounting.CostAllocation> = {}): accounting.CostAllocation => ({
  id: 'ca1',
  status: 'draft',
  reason: 'Shared electricity',
  source_effective_day: '2026-12-10',
  source_amount_minor: '120000',
  source_branch_id: 'b1',
  lines: [
    { id: 'l1', line_number: 1, dimension: 'branch', dimension_id: 'b1', label_en: 'Main', label_ar: 'الرئيسي', weight: '60000', amount_minor: '60000' },
    { id: 'l2', line_number: 2, dimension: 'branch', dimension_id: 'b2', label_en: 'Nasr City', label_ar: 'مدينة نصر', weight: '60000', amount_minor: '60000' },
  ],
  source_line: { id: 'jl1', effective_day: '2026-12-10', branch_id: 'b1', account: { code: '5200', name_en: 'Utilities', name_ar: 'مرافق' }, source: null },
  ...over,
});

afterEach(() => vi.resetAllMocks());

describe('<AccountingCostAllocations>', () => {
  it('says in words that the month is held, and approving clears it', async () => {
    await switchLanguage('en');
    vi.mocked(accounting.getCostAllocations).mockResolvedValueOnce([allocation()]).mockResolvedValueOnce([allocation({ status: 'approved' })]);
    vi.mocked(accounting.approveCostAllocation).mockResolvedValue(allocation({ status: 'approved' }));
    const user = userEvent.setup();
    // An approver: the accounting grants are Owner-only, so the button only exists for a user who holds the pair.
    renderPage(<AccountingCostAllocations />, { user: { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:approve'] } });

    expect(await screen.findByText(/the month cannot be closed until these are approved/i)).toBeInTheDocument();
    expect(screen.getByText(/5200 · Utilities/)).toBeInTheDocument();
    // The split is on the screen, not only the total: an allocation is the judgement of who shares the cost.
    expect(screen.getByText(/Nasr City/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await answerConfirm(user, 'Approve this allocation? It releases the split into the cost-allocation and profitability reports, and the month can then be closed. It does not post anything to the accounts.');

    await waitFor(() => expect(accounting.approveCostAllocation).toHaveBeenCalledWith('ca1'));
    expect(await screen.findByText(/Nothing is waiting for approval/i)).toBeInTheDocument();
  });

  it('says the books are not activated, instead of showing a bare error', async () => {
    await switchLanguage('en');
    vi.mocked(accounting.getCostAllocations).mockRejectedValue(new Error('accounting.book_not_activated'));
    renderPage(<AccountingCostAllocations />);

    expect(await screen.findByText(/books are not activated yet/i)).toBeInTheDocument();
  });

  it('speaks Arabic on the Arabic screen', async () => {
    await switchLanguage('ar');
    vi.mocked(accounting.getCostAllocations).mockResolvedValue([allocation()]);
    renderPage(<AccountingCostAllocations />);

    // The banner, by its own marker: the status column says the same words, and a query for the sentence would match both.
    expect(await screen.findByTestId('cost-allocations-waiting')).toHaveTextContent('بانتظار الموافقة: 1');
    expect(screen.getByText(/مدينة نصر/)).toBeInTheDocument();
  });
});
