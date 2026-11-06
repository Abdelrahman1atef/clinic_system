import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReturnRequestDialog } from '../../../components/billing/ReturnRequestDialog';
import * as invoicesApi from '../../../api/invoices';
import * as returnsApi from '../../../api/returns';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';

vi.mock('../../../api/invoices', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/invoices')>()), get: vi.fn() }));
vi.mock('../../../api/returns', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/returns')>()), request: vi.fn() }));

const invoiceWith = (insurerShare: string) =>
  ({
    id: 'inv1',
    items: [{ id: 'it1', procedure_id: 'pr1', patient_share: '100.00', patient_tax: '15.00', insurer_share: insurerShare, insurer_tax: '0.00' }],
  }) as unknown as invoicesApi.Invoice;

const sent = { id: 'rr1', status: 'requested', kind: 'whole' } as returnsApi.ReturnRequest;

const renderDialog = () => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  renderPage(
    <ReturnRequestDialog open procedure={{ id: 'pr1', name: 'Filling' }} invoice={{ id: 'inv1', invoice_number: 'INV-2026-00012' }} onClose={onClose} onSaved={onSaved} />,
    { user: adminUser }
  );
  return { onSaved, onClose };
};

/** v1.63.8 (MVP §12 rule 44): *Request return* - the reason (3-500 characters), whole line or a part, the server's 422s on the fields. */
describe('<ReturnRequestDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoiceWith('0.00'));
    vi.mocked(returnsApi.request).mockReset().mockResolvedValue(sent);
  });

  it('asks for a reason before sending anything', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(await dialog.findByText('Give a reason of at least 3 characters')).toBeInTheDocument();
    await user.type(dialog.getByLabelText(/Reason/), 'ab');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(await dialog.findByText('Give a reason of at least 3 characters')).toBeInTheDocument();
    expect(returnsApi.request).not.toHaveBeenCalled();
  });

  it('sends the whole line by default: the reason and kind `whole`, nothing else', async () => {
    const user = userEvent.setup();
    const { onSaved } = renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    expect(await dialog.findByText(/The line is .*115\.00 with VAT/)).toBeInTheDocument();
    await user.type(dialog.getByLabelText(/Reason/), '  Wrong tooth  ');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(returnsApi.request).toHaveBeenCalledWith('pr1', { reason: 'Wrong tooth', kind: 'whole' }));
    expect(onSaved).toHaveBeenCalledWith(sent);
  });

  it('A part asks for the patient amount only when the line has no insurer share, and sends it as typed', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    await user.click(dialog.getByRole('radio', { name: 'A part' }));
    expect(dialog.getByLabelText('Patient amount')).toBeInTheDocument();
    await waitFor(() => expect(dialog.queryByLabelText('Insurer amount')).toBeNull());

    // No amount: refused before the request.
    await user.type(dialog.getByLabelText(/Reason/), 'Only half was done');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(await dialog.findByText('Enter an amount to return')).toBeInTheDocument();
    expect(returnsApi.request).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText('Patient amount'), '40');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(returnsApi.request).toHaveBeenCalledWith('pr1', { reason: 'Only half was done', kind: 'part', patient_amount: '40' }));
  });

  it('A part also asks for the insurer amount when the line has an insurer share', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoiceWith('60.00'));
    const user = userEvent.setup();
    renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    await user.click(dialog.getByRole('radio', { name: 'A part' }));
    await user.type(await dialog.findByLabelText('Insurer amount'), '25');
    await user.type(dialog.getByLabelText('Patient amount'), '10');
    await user.type(dialog.getByLabelText(/Reason/), 'Coverage corrected');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(returnsApi.request).toHaveBeenCalledWith('pr1', { reason: 'Coverage corrected', kind: 'part', patient_amount: '10', insurer_amount: '25' })
    );
  });

  it('shows the server\'s field errors on the fields and its message above', async () => {
    vi.mocked(returnsApi.request).mockRejectedValue(makeApiError(422, 'Please correct the fields', { reason: 'Reason is too long' }));
    const user = userEvent.setup();
    const { onSaved } = renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    await user.type(dialog.getByLabelText(/Reason/), 'Wrong tooth');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(await dialog.findByText('Reason is too long')).toBeInTheDocument();
    expect(dialog.getByText('Please correct the fields')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows a refusal such as "already requested" and stays open', async () => {
    vi.mocked(returnsApi.request).mockRejectedValue(makeApiError(409, 'A return has already been requested for this service'));
    const user = userEvent.setup();
    const { onSaved } = renderDialog();
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    await user.type(dialog.getByLabelText(/Reason/), 'Wrong tooth');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    expect(await dialog.findByText('A return has already been requested for this service')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    expect(await screen.findByRole('dialog', { name: 'طلب إرجاع' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'جزء منه' })).toBeInTheDocument();
  });
});
