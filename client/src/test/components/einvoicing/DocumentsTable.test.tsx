import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DocumentsTable from '../../../components/einvoicing/DocumentsTable';
import type { EInvoiceDocumentRow } from '../../../api/einvoicing';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const row = (over: Partial<EInvoiceDocumentRow> = {}): EInvoiceDocumentRow => ({
  id: 'd1', invoice_id: 'i1', credit_note_id: null, kind: 'invoice', buyer_kind: 'patient', doc_type: 'simplified', icv: '7', total: '115.00', vat_total: '15.00',
  issued_at: '2026-11-03T21:30:08.000Z', status: 'pending', first_pending_at: '2026-11-03T21:30:08.000Z', attempts: 2, reported_at: null, zatca_message: null, environment: 'production', ...over,
});

const show = (items: EInvoiceDocumentRow[], canManage = true) => {
  const handlers = { onRetry: vi.fn(), onDownload: vi.fn() };
  renderPage(<DocumentsTable items={items} canManage={canManage} busyId={null} {...handlers} />);
  return handlers;
};

/** 063 T045 (spec FR-017..FR-019, FR-023): the documents list - state, chain place, ZATCA's last word, retry for the Owner, the signed XML, Saudi time. */
describe('<DocumentsTable>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('says so when there are no documents', () => {
    show([]);
    expect(screen.getByText('No e-invoice documents yet.')).toBeInTheDocument();
  });

  it('shows place, total, state and ZATCA message, and the issue time in Saudi time', () => {
    show([row({ status: 'rejected', zatca_message: 'BR-KSA-12 seller address' })]);
    const line = screen.getByText('7').closest('tr')!;
    expect(within(line).getByText('115.00')).toBeInTheDocument();
    expect(within(line).getByText('BR-KSA-12 seller address')).toBeInTheDocument();
    // 21:30 UTC is 00:30 the next day in Riyadh, the value the XML carries
    expect(within(line).getByText('04/11/2026, 00:30:08')).toBeInTheDocument();
  });

  it('marks a sandbox document as a test document', () => {
    show([row({ environment: 'sandbox' })]);
    expect(screen.getByText(/test/i, { selector: 'td' })).toBeInTheDocument();
  });

  it('offers a retry only on a waiting document, and only to the Owner', async () => {
    const handlers = show([row({ id: 'a', status: 'pending' }), row({ id: 'b', icv: '8', status: 'reported' })]);
    expect(screen.getAllByRole('button', { name: /Retry/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(handlers.onRetry).toHaveBeenCalledWith('a');
  });

  it('hides the retry from a reader but still lets them download the XML', async () => {
    const handlers = show([row()], false);
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /XML/ }));
    expect(handlers.onDownload).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
  });
});
