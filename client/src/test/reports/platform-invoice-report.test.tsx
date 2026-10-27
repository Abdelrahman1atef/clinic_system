import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine — mocked at the module boundary so the element tree reads as props.
vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    Svg: passthrough('Svg'),
    Path: passthrough('Path'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import { PlatformInvoiceReport } from '../../reports/PlatformInvoiceReport';
import type { PlatformInvoice } from '../../api/subscription';

const t = (key: string) => key;
const party = { name: 'Seller', name_ar: null, vat_number: '310123456700003', address: 'Olaya', city: 'Riyadh', country: 'SA' };
const invoice = (einvoice: Partial<PlatformInvoice['einvoice']> = {}): PlatformInvoice => ({
  id: 'i1', number: 'PINV-2026-00001', kind: 'subscription', status: 'paid', issue_date: '2026-10-26T00:00:00.000Z', due_date: null,
  period_start: '2026-10-26', period_end: '2026-11-25', seller: party, buyer: party,
  lines: [{ description: 'Clinic plan', description_ar: 'باقة العيادة', quantity: '1', unit_amount: '299.00', amount: '299.00' }],
  subtotal: '299.00', vat_rate: '15', vat_amount: '44.85', total: '343.85', amount_paid: '343.85', currency: 'SAR', paid_at: null,
  einvoice: { type: 'simplified', status: 'reported', uuid: null, icv: '1', qr: null, ...einvoice },
  credit_notes: [],
});

/**
 * 044 (MVP v1.42 rule B18; audit 2026-10-25 FIN-03): a document issued through the sandbox e-invoicing provider is not a
 * tax invoice — the provider reports "cleared" / "reported" without ZATCA. Its PDF says so in the title and a notice.
 */
describe('PlatformInvoiceReport — sandbox documents (FIN-03)', () => {
  it('titles a sandbox document "Test document — not a tax invoice" and explains it', () => {
    const report = PlatformInvoiceReport({ invoice: invoice({ sandbox: true }), rtl: false, language: 'en', t, qr: null });
    expect(report.props.title).toBe('reports.platform_invoice.title_sandbox PINV-2026-00001');
    expect(JSON.stringify(report)).toContain('reports.platform_invoice.sandbox_notice');
  });

  it('keeps the tax-invoice titles for a document of a real provider', () => {
    const simplified = PlatformInvoiceReport({ invoice: invoice({ sandbox: false }), rtl: false, language: 'en', t, qr: null });
    expect(simplified.props.title).toBe('reports.platform_invoice.title_simplified PINV-2026-00001');
    expect(JSON.stringify(simplified)).not.toContain('sandbox_notice');
    const standard = PlatformInvoiceReport({ invoice: invoice({ type: 'standard', sandbox: false }), rtl: false, language: 'en', t, qr: null });
    expect(standard.props.title).toBe('reports.platform_invoice.title_standard PINV-2026-00001');
  });
});
