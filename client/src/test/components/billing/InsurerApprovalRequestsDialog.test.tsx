import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as insurerApi from '../../../api/insurer-payments';
import { InsurerApprovalRequestsDialog } from '../../../components/billing/InsurerApprovalRequestsDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/insurer-payments');

const request: insurerApi.InsurerApprovalRequest = {
  id: 'iar1', episode_id: 'ep1', invoice_id: 'inv12345678', request_type: 'insurer_allocation', status: 'pending',
  payload: { insurer_payment_id: 'payment12345678', allocations: [{ invoice_id: 'inv12345678', amount: '45.00', expected_insurer_balance: '80.00' }] },
  reason: 'Allocate the verified receipt', requester_id: 'requester1',
  requester: { first_name: 'Sam', last_name: 'Provider', first_name_ar: null, last_name_ar: null },
  decision_reason: null, expires_at: '2026-12-10T12:00:00.000Z', created_at: '2026-12-09T12:00:00.000Z',
  decided_at: null, executed_at: null,
};
const adjudicationRequest: insurerApi.InsurerApprovalRequest = {
  ...request, id: 'iar-adjudication', request_type: 'insurer_adjudication', invoice_id: 'invoice-adjudication',
  payload: { invoice_id: 'invoice-adjudication', allocations: [], adjudication: {
    decision: 'transfer_to_patient', amount: '25.00', payer_reason: 'Coverage limit reached', contract_reference: 'POLICY-ADJ-25',
  } },
};

describe('<InsurerApprovalRequestsDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(insurerApi.insurerApprovalRequests).mockReset().mockResolvedValue([request]);
    vi.mocked(insurerApi.decideInsurerRequest).mockReset().mockResolvedValue(request);
  });

  it('shows the exact allocation and refreshes the independent approval queue after execution', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderPage(<InsurerApprovalRequestsDialog userId="approver1" canApprove canRequest={false} onClose={vi.fn()} onChanged={onChanged} />);

    expect(await screen.findByText('Sam Provider')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /inv12345.*45\.00/i })).toHaveAttribute('href', '/billing/invoices/inv12345678');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await user.click(screen.getAllByRole('button', { name: 'Approve' })[1]);

    await waitFor(() => expect(insurerApi.decideInsurerRequest).toHaveBeenCalledWith('allocation', 'iar1', 'approve', undefined));
    await waitFor(() => expect(insurerApi.insurerApprovalRequests).toHaveBeenCalledTimes(2));
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('requires a reason before a finance approver can reject the request', async () => {
    const user = userEvent.setup();
    renderPage(<InsurerApprovalRequestsDialog userId="approver1" canApprove canRequest={false} onClose={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('Sam Provider');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const submit = screen.getAllByRole('button', { name: 'Reject' })[1];
    const decisionReason = screen.getByRole('textbox', { name: 'Reason' });
    expect(decisionReason).toBeRequired();
    await user.click(submit);
    expect(insurerApi.decideInsurerRequest).not.toHaveBeenCalled();
    await user.type(decisionReason, 'Receipt evidence is incomplete');
    await user.click(submit);
    await waitFor(() => expect(insurerApi.decideInsurerRequest).toHaveBeenCalledWith('allocation', 'iar1', 'reject', 'Receipt evidence is incomplete'));
  });

  it('shows only the requester withdrawal action in the personal queue', async () => {
    const user = userEvent.setup();
    renderPage(<InsurerApprovalRequestsDialog userId="requester1" canApprove={false} canRequest onClose={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('You');
    expect(insurerApi.insurerApprovalRequests).toHaveBeenCalledWith('allocation', true);
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getAllByRole('button', { name: 'Withdraw' })[1]);
    await waitFor(() => expect(insurerApi.decideInsurerRequest).toHaveBeenCalledWith('allocation', 'iar1', 'withdraw', undefined));
  });

  it('shows payer adjudication requests in the same review queue and allows the requester to withdraw', async () => {
    const user = userEvent.setup();
    vi.mocked(insurerApi.insurerApprovalRequests).mockImplementation(async (kind) => kind === 'adjudication' ? [adjudicationRequest] : [request]);
    renderPage(<InsurerApprovalRequestsDialog userId="requester1" canApprove={false} canRequest onClose={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('You');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Request type' }), 'adjudication');
    expect(await screen.findByRole('link', { name: 'invoice-' })).toBeInTheDocument();
    await waitFor(() => expect(insurerApi.insurerApprovalRequests).toHaveBeenLastCalledWith('adjudication', true));
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getAllByRole('button', { name: 'Withdraw' })[1]);
    await waitFor(() => expect(insurerApi.decideInsurerRequest).toHaveBeenCalledWith('adjudication', 'iar-adjudication', 'withdraw', undefined));
  });

  it('discards a pending finance decision when approval access is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canApprove, setCanApprove] = useState(true);
      return <>
        <button onClick={() => setCanApprove(false)}>Revoke insurer approval</button>
        <InsurerApprovalRequestsDialog userId="approver1" canApprove={canApprove} canRequest={false} onClose={vi.fn()} onChanged={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await screen.findByText('Sam Provider');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Revoke insurer approval' }));
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(insurerApi.decideInsurerRequest).not.toHaveBeenCalled();
  });

  it('removes requester withdrawal after request access is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canRequest, setCanRequest] = useState(true);
      return <>
        <button onClick={() => setCanRequest(false)}>Revoke insurer request</button>
        <InsurerApprovalRequestsDialog userId="requester1" canApprove={false} canRequest={canRequest} onClose={vi.fn()} onChanged={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await screen.findByText('You');
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(screen.getAllByRole('button', { name: 'Withdraw' })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Revoke insurer request' }));
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    expect(insurerApi.decideInsurerRequest).not.toHaveBeenCalled();
  });
});
