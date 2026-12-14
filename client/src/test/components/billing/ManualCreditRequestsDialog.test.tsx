import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as invoicesApi from '../../../api/invoices';
import { ManualCreditRequestsDialog } from '../../../components/billing/ManualCreditRequestsDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/invoices');

const request: invoicesApi.ManualCreditRequest = {
  id: 'fr1', invoice_id: 'inv1', episode_id: 'ep1', request_type: 'manual_credit', status: 'pending',
  payload: { reason: 'Price correction', patient_amount: '25.00' }, reason: 'Price correction', requester_id: 'requester1',
  requester: { first_name: 'Sam', last_name: 'Provider', first_name_ar: null, last_name_ar: null },
  invoice_number: 'INV-001', expires_at: '2026-12-08T12:00:00.000Z', execution_reference: null,
};

describe('<ManualCreditRequestsDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.manualCreditApprovalRequests).mockReset().mockResolvedValue([request]);
    vi.mocked(invoicesApi.decideManualCreditRequest).mockReset().mockResolvedValue({});
  });

  it('shows the pending request and executes an independent approval', async () => {
    const user = userEvent.setup();
    renderPage(<ManualCreditRequestsDialog userId="approver1" canApprove canRequest={false} onClose={vi.fn()} />);
    expect(await screen.findByText('Sam Provider')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV-001' })).toHaveAttribute('href', '/billing/invoices/inv1');
    await user.click(screen.getByRole('button', { name: 'Approve and issue credit' }));
    await user.click(screen.getAllByRole('button', { name: 'Approve and issue credit' })[1]);
    await waitFor(() => expect(invoicesApi.decideManualCreditRequest).toHaveBeenCalledWith('fr1', 'approve', undefined));
    await waitFor(() => expect(invoicesApi.manualCreditApprovalRequests).toHaveBeenCalledTimes(2));
  });

  it('allows the requester to withdraw their pending request', async () => {
    const user = userEvent.setup();
    renderPage(<ManualCreditRequestsDialog userId="requester1" canApprove={false} canRequest onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getAllByRole('button', { name: 'Withdraw' })[1]);
    await waitFor(() => expect(invoicesApi.decideManualCreditRequest).toHaveBeenCalledWith('fr1', 'withdraw', undefined));
  });

  it('clears a queued decision when the finance grant is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canApprove, setCanApprove] = useState(true);
      return <>
        <button onClick={() => setCanApprove(false)}>Revoke finance decision</button>
        <ManualCreditRequestsDialog userId="approver1" canApprove={canApprove} canRequest onClose={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await screen.findByText('Sam Provider');
    await user.click(screen.getByRole('button', { name: 'Approve and issue credit' }));
    expect(screen.getAllByRole('button', { name: 'Approve and issue credit' })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Revoke finance decision' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve and issue credit' })).toBeNull());
    expect(invoicesApi.decideManualCreditRequest).not.toHaveBeenCalled();
  });
});
