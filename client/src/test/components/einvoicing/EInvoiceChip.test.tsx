import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EInvoiceChip, { worstStatus } from '../../../components/einvoicing/EInvoiceChip';
import EInvoiceBanner from '../../../components/einvoicing/EInvoiceBanner';
import CertificateNotice, { certificateWarning } from '../../../components/einvoicing/CertificateNotice';
import type { EInvoiceStatus, InvoiceEInvoice } from '../../../api/einvoicing';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const SELLER: InvoiceEInvoice['documents'][number]['seller'] = {
  name: 'Test Clinic', name_en: null, vat_number: '399999999900003', cr_number: null, address: { building: '1', street: 's', district: 'd', city: 'Riyadh', postal: '12345' },
};
const doc = (status: InvoiceEInvoice['documents'][number]['status'], extra: Partial<InvoiceEInvoice['documents'][number]> = {}): InvoiceEInvoice['documents'][number] => ({
  id: `d-${status}`, credit_note_id: null, kind: 'invoice', buyer_kind: 'patient', doc_type: 'simplified', status, qr: 'QR', test: false, zatca_message: null, issued_at: '2026-11-03T09:41:08.000Z', seller: SELLER, print: null, ...extra,
});
const einvoice = (documents: InvoiceEInvoice['documents'], mode: InvoiceEInvoice['mode'] = 'phase2'): InvoiceEInvoice => ({ mode, documents });

/** 063 T037/T042/T045: the invoice's e-invoice chip, the waiting / refused banner with credit-and-reissue, and the certificate notice. */
describe('e-invoice chip and banner', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('picks the worst state: refused, then waiting, then reported, else cleared', () => {
    expect(worstStatus([])).toBeNull();
    expect(worstStatus([doc('cleared'), doc('pending')])).toBe('pending');
    expect(worstStatus([doc('pending'), doc('rejected')])).toBe('rejected');
    expect(worstStatus([doc('reported'), doc('cleared')])).toBe('reported');
    expect(worstStatus([doc('cleared')])).toBe('cleared');
  });

  it('shows the state, marks a test document, and labels an invoice issued without a signed document', () => {
    const { unmount } = renderPage(<EInvoiceChip einvoice={einvoice([doc('reported', { test: true })])} />);
    expect(screen.getByText(/E-invoice: reported/)).toHaveTextContent('test');
    unmount();
    renderPage(<EInvoiceChip einvoice={einvoice([], 'phase1')} />);
    expect(screen.getByText('Issued without a signed e-invoice')).toBeInTheDocument();
  });

  it('shows nothing for a clinic without the feature or a doctor summary view', () => {
    const { container } = renderPage(<EInvoiceChip einvoice={null} />);
    // the page wrapper's empty toast region stays; the chip adds no text and no element of its own
    expect(container.textContent).toBe('');
  });

  it('a refused document shows ZATCA words and Credit and reissue, which asks for a reason first', async () => {
    const onReissue = vi.fn();
    renderPage(<EInvoiceBanner einvoice={einvoice([doc('rejected', { zatca_message: 'BR-KSA-12 seller address' })])} canReissue busy={false} onReissue={onReissue} />);
    expect(screen.getByText('BR-KSA-12 seller address')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Credit and reissue' }));
    const confirm = screen.getAllByRole('button', { name: 'Confirm' })[0];
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reason'), 'Wrong address');
    await userEvent.click(confirm);
    expect(onReissue).toHaveBeenCalledWith('Wrong address');
  });

  it('a waiting document says it is sent on its own; nobody without the grants gets the button', () => {
    const { unmount } = renderPage(<EInvoiceBanner einvoice={einvoice([doc('pending')])} canReissue busy={false} onReissue={vi.fn()} />);
    expect(screen.getByText(/sent automatically/)).toBeInTheDocument();
    unmount();
    renderPage(<EInvoiceBanner einvoice={einvoice([doc('rejected')])} canReissue={false} busy={false} onReissue={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Credit and reissue' })).not.toBeInTheDocument();
  });
});

describe('certificate notice', () => {
  const status = (days: number | null, expired = false, unit: 'onboarded' | 'registered' = 'onboarded'): EInvoiceStatus => ({
    settings: null,
    unit: { id: 'u', environment: 'production', status: unit, certificate_expires_at: null, compliance_checks: [], last_icv: '0', onboarded_at: null, revoked_at: null },
    decision: 'allow',
    certificate: { expires_at: null, days_left: days, notice_days: [30, 7], expired },
    counts: { pending: 0, reported: 0, cleared: 0, rejected: 0 },
    oldest_pending_at: null,
    steps: [],
    missing_tax_details: [],
  });

  it('warns inside the notice window and when expired, never otherwise', () => {
    expect(certificateWarning(status(200))).toBeNull();
    expect(certificateWarning(status(25))).toBe('expiring');
    expect(certificateWarning(status(-2, true))).toBe('expired');
    expect(certificateWarning(status(5, false, 'registered'))).toBeNull();
    expect(certificateWarning(null)).toBeNull();
  });

  it('says how many days are left', async () => {
    await switchLanguage('en');
    renderPage(<CertificateNotice status={status(12)} />);
    expect(screen.getByText(/expires in 12 day/)).toBeInTheDocument();
  });
});
