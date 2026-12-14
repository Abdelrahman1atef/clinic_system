import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as invoicesApi from '../../../api/invoices';
import { PatientCreditApplicationRequestsDialog } from '../../../components/billing/PatientCreditApplicationRequestsDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/invoices');

const request: invoicesApi.PatientCreditApplicationRequest = {
  id: 'credit-request-1', request_type: 'patient_credit_application', status: 'pending',
  source_episode_id: 'episode-1', target_episode_id: 'episode-2', expected_episode_revision: 2, target_episode_revision: 1,
  target_authorized_by_id: null, target_authorized_at: null, source_invoice_id: 'source-invoice', source_invoice_number: 'INV-SOURCE',
  target_invoice_id: 'target-invoice', amount: '20.00', reason: 'Use retained credit for the second visit', requester_id: 'requester-1',
  requester: { first_name: 'Dana', last_name: 'Doctor', first_name_ar: null, last_name_ar: null }, target_visit_number: 'VISIT-22',
  expires_at: '2026-12-10T12:00:00.000Z', created_at: '2026-12-09T12:00:00.000Z', decided_by_id: null,
  decision_reason: null, executed_at: null, execution_reference: null,
};

describe('<PatientCreditApplicationRequestsDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.patientCreditApplicationRequests).mockReset().mockResolvedValue([request]);
    vi.mocked(invoicesApi.decidePatientCreditApplication).mockReset().mockResolvedValue({});
  });

  it('lets the target visit team decline and requires a reason', async () => {
    const user = userEvent.setup();
    renderPage(<PatientCreditApplicationRequestsDialog userId="target-doctor" canRequest={false} canAuthorize canApprove={false}
      onClose={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText('Use retained credit for the second visit')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV-SOURCE' })).toHaveAttribute('href', '/billing/invoices/source-invoice');
    expect(screen.getByRole('link', { name: 'VISIT-22' })).toHaveAttribute('href', '/billing/invoices/target-invoice');
    await user.click(screen.getByRole('button', { name: 'Decline for this visit' }));
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Keep the balance for another visit');
    await user.click(screen.getByRole('button', { name: 'Decline request' }));
    await waitFor(() => expect(invoicesApi.decidePatientCreditApplication).toHaveBeenCalledWith(
      'credit-request-1', 'decline-target', 'Keep the balance for another visit',
    ));
    expect(invoicesApi.patientCreditApplicationRequests).toHaveBeenCalledWith('target');
  });

  it('shows an independent finance queue and approves the exact pending application', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderPage(<PatientCreditApplicationRequestsDialog userId="finance-user" canRequest={false} canAuthorize={false} canApprove
      onClose={vi.fn()} onChanged={onChanged} />);
    expect(await screen.findByText('Dana Doctor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve and apply credit' }));
    await user.click(screen.getAllByRole('button', { name: 'Approve and apply credit' })[1]);
    await waitFor(() => expect(invoicesApi.decidePatientCreditApplication).toHaveBeenCalledWith(
      'credit-request-1', 'approve-application', undefined,
    ));
    expect(invoicesApi.patientCreditApplicationRequests).toHaveBeenCalledWith('finance');
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('lets the requester withdraw their still-pending application', async () => {
    const user = userEvent.setup();
    renderPage(<PatientCreditApplicationRequestsDialog userId="requester-1" canRequest canAuthorize={false} canApprove={false}
      onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Withdraw request' }));
    await user.click(screen.getAllByRole('button', { name: 'Withdraw request' })[1]);
    await waitFor(() => expect(invoicesApi.decidePatientCreditApplication).toHaveBeenCalledWith(
      'credit-request-1', 'withdraw-application', undefined,
    ));
    expect(invoicesApi.patientCreditApplicationRequests).toHaveBeenCalledWith('mine');
  });

  it('drops finance queue data and a pending decision when the finance grant is removed', async () => {
    const user = userEvent.setup();
    const view = renderPage(<PatientCreditApplicationRequestsDialog userId="finance-user" canRequest={false} canAuthorize={false} canApprove
      onClose={vi.fn()} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Approve and apply credit' }));
    expect(screen.getAllByRole('button', { name: 'Approve and apply credit' })).toHaveLength(2);

    view.rerender(<PatientCreditApplicationRequestsDialog userId="finance-user" canRequest={false} canAuthorize={false} canApprove={false}
      onClose={vi.fn()} onChanged={vi.fn()} />);

    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and apply credit' })).not.toBeInTheDocument();
    expect(invoicesApi.patientCreditApplicationRequests).toHaveBeenCalledTimes(1);
  });
});
