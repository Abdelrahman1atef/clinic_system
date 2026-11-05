import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import NeedsAttention from '../../../components/einvoicing/NeedsAttention';
import type { EInvoiceStatus } from '../../../api/einvoicing';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const attention: NonNullable<EInvoiceStatus['attention']> = {
  exempt_lines: [{ invoice_id: 'i1', services: ['Whitening', 'Bleaching'] }],
  missing_buyer_ids: [{ invoice_id: 'i2', patient_id: 'p7', patient_number: 'P-0007', name: 'Sara Ali' }],
};

/** 063 T045 (spec FR-029, FR-032): the worklist of drafts that would refuse an issue. */
describe('<NeedsAttention>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('names the exempt services and the citizen without an ID, each with the way to fix it', () => {
    renderPage(<NeedsAttention attention={attention} />);
    expect(screen.getByText(/Whitening, Bleaching/)).toBeInTheDocument();
    expect(screen.getByText(/Sara Ali \(P-0007\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the invoice' })).toHaveAttribute('href', '/billing/invoices/i1');
    expect(screen.getByRole('link', { name: 'Fix the patient file' })).toHaveAttribute('href', '/patients/p7/edit');
  });

  it('shows nothing when there is nothing to fix', () => {
    const { container } = renderPage(<NeedsAttention attention={{ exempt_lines: [], missing_buyer_ids: [] }} />);
    expect(container.textContent).toBe('');
    const missing = renderPage(<NeedsAttention attention={undefined} />);
    expect(missing.container.textContent).toBe('');
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<NeedsAttention attention={attention} />);
    expect(screen.getByRole('link', { name: 'فتح الفاتورة' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'تصحيح ملف المريض' })).toBeInTheDocument();
  });
});
