import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import ProcedureReturns from '../../pages/ProcedureReturns';
import { RequirePermission } from '../../components/RequirePermission';
import * as returnsApi from '../../api/returns';
import * as invoicesApi from '../../api/invoices';
import * as billingApi from '../../api/billing';
import { NAV_SECTIONS } from '../../layout/navigation';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/returns', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/returns')>()), queue: vi.fn(), approve: vi.fn(), decline: vi.fn() }));
vi.mock('../../api/invoices', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/invoices')>()), get: vi.fn() }));
vi.mock('../../api/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/billing')>()), invoiceDiscountRequests: vi.fn(), decideInvoiceDiscount: vi.fn(),
}));

const person = (id: string, name: string, name_ar: string | null = null) => ({ id, name, name_ar });

const request = (over: Partial<returnsApi.ReturnRequest> = {}): returnsApi.ReturnRequest => ({
  id: 'r1', status: 'requested', kind: 'whole', reason: 'Wrong tooth', patient_amount: null, insurer_amount: null, created_at: '2026-10-22T09:00:00.000Z', expires_at: '2026-10-23T09:00:00.000Z', decided_at: null,
  decision_reason: null,
  invoice: { id: 'inv1', invoice_number: 'INV-2026-00012', patient: { ...person('p1', 'Sara Ali', 'سارة علي'), patient_number: 'P-00001' } },
  line: { id: 'it1', description: 'Filling' },
  procedure: { id: 'pr1', name: 'Filling', status: 'completed', tooth_number: 14, encounter_id: 'e1' },
  requested_by: person('u3', 'Rana Reception'), decided_by: null, credit_note: null, care_financial_request: null, ...over,
});

const FILLING = request();
const SCALING = request({
  id: 'r2', kind: 'part', reason: 'Only half was done', patient_amount: '40.00', created_at: '2026-10-21T09:00:00.000Z',
  invoice: { id: 'inv2', invoice_number: 'INV-2026-00020', patient: { ...person('p2', 'Omar Hassan'), patient_number: 'P-00002' } },
  line: { id: 'it2', description: 'Scaling' }, procedure: { id: 'pr2', name: 'Scaling', status: 'completed', tooth_number: null, encounter_id: 'e2' }, requested_by: person('u2', 'Dina Doctor'),
});

const accountant = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:update'], scopes: { ...adminUser.scopes, 'invoices:update': 'all' } };

const renderQueue = (user: typeof adminUser = accountant as typeof adminUser) =>
  renderPage(
    <RequirePermission permission="invoices:update"><ProcedureReturns /></RequirePermission>,
    { route: '/billing/returns', path: '/billing/returns', user, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
  );

const rowOf = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));

/**
 * v1.63.8 (MVP §12 rule 44): the approvers' queue of return requests - listed oldest first while waiting, approved as asked or for less,
 * declined with a reason; filtered by status; behind Invoices Update.
 */
describe('<ProcedureReturns>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(returnsApi.queue).mockReset().mockResolvedValue({ items: [SCALING, FILLING], total: 2 });
    vi.mocked(returnsApi.approve).mockReset().mockResolvedValue({ request: { ...FILLING, status: 'approved' }, credit_note: { credit_number: 'CN-2026-00003' } });
    vi.mocked(returnsApi.decline).mockReset().mockResolvedValue({ ...FILLING, status: 'declined' });
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue({
      id: 'inv1', items: [{ id: 'it1', procedure_id: 'pr1', patient_share: '100.00', patient_tax: '15.00', insurer_share: '0.00', insurer_tax: '0.00' }],
    } as unknown as invoicesApi.Invoice);
    vi.mocked(billingApi.invoiceDiscountRequests).mockReset().mockResolvedValue({ items: [], total: 0 });
    vi.mocked(billingApi.decideInvoiceDiscount).mockReset().mockResolvedValue({});
  });

  it('shows discount approval controls only to a user with the explicit finance-decision grant', async () => {
    const request = {
      id: 'discount-1', invoice_id: 'inv1', invoice_number: 'INV-2026-00012', requested_by: 'doctor-1',
      patient_amount: '5.00', reason: 'Correction', discount_type: 'fixed' as const, discount_value: '5.00',
      disposition: { kind: 'apply' as const, invoice_id: 'target-invoice', amount: '5.00' },
      status: 'requested' as const, expires_at: '2026-10-23T09:00:00.000Z',
    };
    vi.mocked(billingApi.invoiceDiscountRequests).mockResolvedValue({ items: [request], total: 1 });
    const noDecision = {
      ...accountant,
      id: 'finance-without-decision',
      permissions: [...accountant.permissions.filter((permission) => permission !== 'care_episodes:financial_decide'), 'invoices:discount'],
    };
    const { unmount } = renderQueue(noDecision as typeof adminUser);
    await userEvent.click(screen.getByRole('button', { name: /discount requests/i }));
    await screen.findByRole('heading', { name: 'Invoice discount requests' });
    expect(billingApi.invoiceDiscountRequests).toHaveBeenLastCalledWith(true, 0, 25);
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    unmount();

    const approver = {
      ...accountant,
      id: 'finance-approver',
      permissions: [...accountant.permissions, 'invoices:discount', 'care_episodes:financial_decide'],
    };
    renderQueue(approver as typeof adminUser);
    await userEvent.click(screen.getByRole('button', { name: /discount requests/i }));
    await screen.findByRole('heading', { name: 'Invoice discount requests' });
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.getByText(/Apply to another invoice/)).toBeInTheDocument();
    expect(screen.getByText(/target-invoice/)).toBeInTheDocument();
    expect(billingApi.invoiceDiscountRequests).toHaveBeenLastCalledWith(false, 0, 25);
  });

  it('lists the waiting requests oldest first with patient, invoice, service, what was asked, reason, requester and date', async () => {
    renderQueue();
    const rows = await screen.findAllByTestId('return-request');
    expect(rows).toHaveLength(2);
    expect(screen.getByText('2 pending')).toBeInTheDocument();
    expect(returnsApi.queue).toHaveBeenCalledWith({ status: 'requested', skip: 0, take: 50 });
    // Scaling was asked a day earlier than Filling.
    expect(within(rows[0]).getByText('Omar Hassan')).toBeInTheDocument();
    expect(within(rows[0]).getByText('P-00002')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('link', { name: 'INV-2026-00020' })).toHaveAttribute('href', '/billing/invoices/inv2');
    expect(within(rows[0]).getByText(/Patient .*40\.00/)).toBeInTheDocument();
    expect(within(rows[0]).getByText('Only half was done')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Dina Doctor')).toBeInTheDocument();

    expect(within(rows[1]).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Whole line')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Wrong tooth')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Rana Reception')).toBeInTheDocument();
  });

  it('opens later pages of the queue while keeping the full pending count', async () => {
    vi.mocked(returnsApi.queue)
      .mockResolvedValueOnce({ items: [SCALING], total: 51 })
      .mockResolvedValueOnce({ items: [FILLING], total: 51 });
    renderQueue();
    await screen.findByText('51 pending');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Wrong tooth')).toBeInTheDocument();
    expect(screen.queryByText('Only half was done')).not.toBeInTheDocument();
    expect(screen.getByText('51 pending')).toBeInTheDocument();
    expect(returnsApi.queue).toHaveBeenLastCalledWith({ status: 'requested', skip: 50, take: 50 });
  });

  it('shows the patient\'s Arabic name in Arabic', async () => {
    await switchLanguage('ar');
    renderQueue();
    expect(await screen.findByText('سارة علي')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'طلبات الإرجاع' })).toBeInTheDocument();
  });

  it('Approve as asked sends no amounts, thanks with the credit note and reads the queue again', async () => {
    const user = userEvent.setup();
    renderQueue();
    await screen.findAllByTestId('return-request');
    await user.click(rowOf('Sara Ali').getByRole('button', { name: 'Approve the return of Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve return' }));
    expect(dialog.getByText('Asked for: Whole line')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(returnsApi.approve).toHaveBeenCalledWith('r1', {}));
    expect(await screen.findByText('Return approved - credit note CN-2026-00003 issued')).toBeInTheDocument();
    await waitFor(() => expect(returnsApi.queue).toHaveBeenCalledTimes(2));
  });

  it('keeps an episode-linked financial return approval immutable in the client', async () => {
    const strictRequest = request({
      id: 'strict-return',
      care_financial_request: {
        id: 'financial-1', status: 'pending', expires_at: '2026-10-23T09:00:00.000Z',
        payload: { disposition: { kind: 'retain' } },
      },
    });
    vi.mocked(returnsApi.queue).mockResolvedValue({ items: [strictRequest], total: 1 });
    const user = userEvent.setup();
    renderQueue({
      ...accountant,
      permissions: [...accountant.permissions, 'care_episodes:financial_decide'],
      scopes: { ...accountant.scopes, 'care_episodes:financial_decide': 'all' },
    } as typeof adminUser);
    await screen.findByTestId('return-request');
    await user.click(rowOf('Sara Ali').getByRole('button', { name: 'Approve the return of Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve return' }));
    expect(dialog.getByText('Use of patient credit: Keep as patient credit')).toBeInTheDocument();
    expect(dialog.queryByRole('radio', { name: 'Approve less' })).not.toBeInTheDocument();
    expect(dialog.queryByLabelText('Use of patient credit')).not.toBeInTheDocument();
    expect(invoicesApi.get).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(returnsApi.approve).toHaveBeenCalledWith('strict-return', {}));
  });

  it('hides strict return decisions from invoice editors without the financial-decision grant', async () => {
    const strictRequest = request({
      id: 'strict-return-no-decision',
      care_financial_request: {
        id: 'financial-2', status: 'pending', expires_at: '2026-10-23T09:00:00.000Z',
        payload: { disposition: { kind: 'retain' } },
      },
    });
    vi.mocked(returnsApi.queue).mockResolvedValue({ items: [strictRequest], total: 1 });
    renderQueue();
    await screen.findByTestId('return-request');
    expect(rowOf('Sara Ali').queryByRole('button', { name: 'Approve the return of Filling' })).not.toBeInTheDocument();
    expect(rowOf('Sara Ali').queryByRole('button', { name: 'Decline the return of Filling' })).not.toBeInTheDocument();
    expect(rowOf('Sara Ali').getByText('Financial decision permission required')).toBeInTheDocument();
  });

  it('Approve less sends the stated amount and the note', async () => {
    const user = userEvent.setup();
    renderQueue();
    await screen.findAllByTestId('return-request');
    await user.click(rowOf('Sara Ali').getByRole('button', { name: 'Approve the return of Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve return' }));
    await user.click(dialog.getByRole('radio', { name: 'Approve less' }));

    // No amount stated: refused before the request.
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(await dialog.findByText('Enter an amount to return')).toBeInTheDocument();
    expect(returnsApi.approve).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText('Patient amount'), '30');
    await user.type(dialog.getByLabelText('Note (optional)'), 'Half redone for free');
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(returnsApi.approve).toHaveBeenCalledWith('r1', { patient_amount: '30', note: 'Half redone for free' }));
  });

  it('a part request offers only the shares it named when approving less', async () => {
    const user = userEvent.setup();
    renderQueue();
    await screen.findAllByTestId('return-request');
    await user.click(rowOf('Omar Hassan').getByRole('button', { name: 'Approve the return of Scaling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve return' }));
    expect(dialog.getByText(/Asked for: Patient .*40\.00/)).toBeInTheDocument();
    await user.click(dialog.getByRole('radio', { name: 'Approve less' }));
    expect(dialog.getByLabelText('Patient amount')).toBeInTheDocument();
    expect(dialog.queryByLabelText('Insurer amount')).toBeNull();
  });

  it('shows the server\'s refusal inside the dialog and keeps it open', async () => {
    vi.mocked(returnsApi.approve).mockRejectedValue(makeApiError(409, 'This return request has already been decided'));
    const user = userEvent.setup();
    renderQueue();
    await screen.findAllByTestId('return-request');
    await user.click(rowOf('Sara Ali').getByRole('button', { name: 'Approve the return of Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve return' }));
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(await dialog.findByText('This return request has already been decided')).toBeInTheDocument();
    expect(returnsApi.queue).toHaveBeenCalledTimes(1);
  });

  it('Decline needs a reason, then sends it and reads the queue again', async () => {
    const user = userEvent.setup();
    renderQueue();
    await screen.findAllByTestId('return-request');
    await user.click(rowOf('Sara Ali').getByRole('button', { name: 'Decline the return of Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Decline return' }));
    await user.click(dialog.getByRole('button', { name: 'Decline' }));
    expect(await dialog.findByText('Give a reason of at least 3 characters')).toBeInTheDocument();
    expect(returnsApi.decline).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText(/Reason for declining/), 'Work was done as agreed');
    await user.click(dialog.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(returnsApi.decline).toHaveBeenCalledWith('r1', 'Work was done as agreed'));
    expect(await screen.findByText('Return declined')).toBeInTheDocument();
    await waitFor(() => expect(returnsApi.queue).toHaveBeenCalledTimes(2));
  });

  it('filters by status; a decided request shows its outcome, credit note and reason and has no actions', async () => {
    const user = userEvent.setup();
    vi.mocked(returnsApi.queue).mockImplementation(async (params) => {
      const items = params?.status === 'declined'
        ? [request({ id: 'r3', status: 'declined', decision_reason: 'Work was done as agreed' })]
        : params?.status === 'approved'
          ? [request({ id: 'r4', status: 'approved', credit_note: { id: 'cn1', credit_number: 'CN-2026-00001' } })]
          : [FILLING, SCALING];
      return { items, total: items.length };
    });
    renderQueue();
    await screen.findAllByTestId('return-request');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('requested');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'approved');
    await waitFor(() => expect(returnsApi.queue).toHaveBeenLastCalledWith({ status: 'approved', skip: 0, take: 50 }));
    const approved = within(await screen.findByTestId('return-request'));
    expect(approved.getByText('Approved')).toBeInTheDocument();
    expect(approved.getByText('CN-2026-00001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve the return/ })).toBeNull();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'declined');
    expect(await screen.findByText('Work was done as agreed')).toBeInTheDocument();
    expect(within(screen.getByTestId('return-request')).getByText('Declined')).toBeInTheDocument();
  });

  it('says so when nothing waits', async () => {
    vi.mocked(returnsApi.queue).mockResolvedValue({ items: [], total: 0 });
    renderQueue();
    expect(await screen.findByText('No return requests here')).toBeInTheDocument();
  });

  it('shows a failed load', async () => {
    vi.mocked(returnsApi.queue).mockRejectedValue(makeApiError(500, 'Something went wrong'));
    renderQueue();
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText('No return requests here')).toBeNull();
    vi.mocked(returnsApi.queue).mockResolvedValue({ items: [FILLING], total: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
  });

  it('is behind Invoices Update: without it the route goes to the dashboard', async () => {
    renderQueue(adminUser);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(returnsApi.queue).not.toHaveBeenCalled();
  });

  it('is in the Billing section of the menu behind Invoices Update, next to the additional cost approvals', () => {
    const billing = NAV_SECTIONS.find((s) => s.labelKey === 'nav.billing');
    const paths = billing?.items.map((i) => i.to) ?? [];
    expect(billing?.items.find((i) => i.to === '/billing/returns')).toMatchObject({ labelKey: 'nav.return_requests', permissions: ['invoices:update'] });
    expect(paths.indexOf('/billing/returns')).toBe(paths.indexOf('/billing/approvals') + 1);
  });
});
