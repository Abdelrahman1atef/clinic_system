import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as paymentsApi from '../../../api/payments';
import { RefundRequestsDialog } from '../../../components/billing/RefundRequestsDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/payments');

const request: paymentsApi.RefundApprovalRequest = {
  id: 'refund-request-1', request_type: 'refund', status: 'pending',
  payload: { payment_id: 'pay1', invoice_id: 'inv1', amount: '25.00', reason: 'Duplicate charge', refund_kind: 'credit_due' },
  invoice_id: 'inv1', expires_at: '2026-12-12T12:00:00.000Z', requester_id: 'requester1',
  requester: { id: 'requester1', first_name: 'Sam', last_name: 'Provider', first_name_ar: null, last_name_ar: null },
  invoice: { invoice_number: 'INV-001', patient: { first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null } },
  created_at: '2026-12-10T12:00:00.000Z',
};

describe('<RefundRequestsDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(paymentsApi.refundApprovalRequests).mockReset().mockResolvedValue([request]);
    vi.mocked(paymentsApi.decideRefundRequest).mockReset().mockResolvedValue({});
  });

  it('discards a pending decision when finance approval permission is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canApprove, setCanApprove] = useState(true);
      return <>
        <button onClick={() => setCanApprove(false)}>Revoke finance decision</button>
        <RefundRequestsDialog userId="approver1" canRequest canApprove={canApprove} onClose={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await screen.findByText('Sam Provider');
    await user.click(screen.getByRole('button', { name: 'Approve and refund' }));
    expect(screen.getAllByRole('button', { name: 'Approve and refund' })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Revoke finance decision' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve and refund' })).toBeNull());
    expect(paymentsApi.decideRefundRequest).not.toHaveBeenCalled();
  });
});
