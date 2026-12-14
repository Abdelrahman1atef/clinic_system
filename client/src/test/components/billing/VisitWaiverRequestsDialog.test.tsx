import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as invoicesApi from '../../../api/invoices';
import { VisitWaiverRequestsDialog } from '../../../components/billing/VisitWaiverRequestsDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/invoices');

const request: invoicesApi.VisitWaiverRequestResult = {
  id: 'wr1', episode_id: 'ep1', encounter_id: 'enc1', request_type: 'waiver', status: 'pending', reason: 'Staff family',
  requester_id: 'requester1', requester: { first_name: 'Sam', last_name: 'Provider', first_name_ar: null, last_name_ar: null },
  expires_at: '2026-12-08T12:00:00.000Z',
};

describe('<VisitWaiverRequestsDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.visitWaiverRequests).mockReset().mockResolvedValue([request]);
    vi.mocked(invoicesApi.decideVisitWaiverRequest).mockReset().mockResolvedValue(request);
  });

  it('shows the exact reason and executes a financial decision', async () => {
    const user = userEvent.setup();
    renderPage(<VisitWaiverRequestsDialog userId="approver1" canApprove canRequest={false} onClose={vi.fn()} />);
    expect(await screen.findByText('Sam Provider')).toBeInTheDocument();
    expect(screen.getByText('Staff family')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve waiver' }));
    await user.click(screen.getAllByRole('button', { name: 'Approve waiver' })[1]);
    await waitFor(() => expect(invoicesApi.decideVisitWaiverRequest).toHaveBeenCalledWith('wr1', 'approve', undefined));
  });

  it('lets the requester withdraw their pending request', async () => {
    const user = userEvent.setup();
    renderPage(<VisitWaiverRequestsDialog userId="requester1" canApprove={false} canRequest onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getAllByRole('button', { name: 'Withdraw' })[1]);
    await waitFor(() => expect(invoicesApi.decideVisitWaiverRequest).toHaveBeenCalledWith('wr1', 'withdraw', undefined));
  });

  it('discards a pending approval when finance decision access is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canApprove, setCanApprove] = useState(true);
      return <>
        <button onClick={() => setCanApprove(false)}>Revoke waiver approval</button>
        <VisitWaiverRequestsDialog userId="approver1" canApprove={canApprove} canRequest={false} onClose={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await screen.findByText('Sam Provider');
    await user.click(screen.getByRole('button', { name: 'Approve waiver' }));
    await user.click(screen.getByRole('button', { name: 'Revoke waiver approval' }));
    expect(screen.queryByRole('button', { name: 'Approve waiver' })).not.toBeInTheDocument();
    expect(invoicesApi.decideVisitWaiverRequest).not.toHaveBeenCalled();
  });

  it('removes requester withdrawal after financial request access is revoked', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [canRequest, setCanRequest] = useState(true);
      return <>
        <button onClick={() => setCanRequest(false)}>Revoke waiver request</button>
        <VisitWaiverRequestsDialog userId="requester1" canApprove={false} canRequest={canRequest} onClose={vi.fn()} />
      </>;
    };
    renderPage(<Harness />);
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getByRole('button', { name: 'Revoke waiver request' }));
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    expect(invoicesApi.decideVisitWaiverRequest).not.toHaveBeenCalled();
  });
});
