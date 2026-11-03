import type { ReportLine } from './builders';
import type { InvoiceEInvoice } from '../api/einvoicing';

type Translate = (key: string) => string;

/**
 * 063 (spec FR-033, Annex 2 of the E-Invoicing Resolution): the seller block and the date and time of issue printed on an e-invoice - the seller's name,
 * address and VAT number and the instant of the signed document, in both languages whatever the print language. Empty when the clinic has not entered its details.
 */
export const sellerLines = (seller: InvoiceEInvoice['seller'], issuedAt: string | undefined, locale: string, t: Translate): ReportLine[] => {
  const lines: ReportLine[] = [];
  if (seller) {
    lines.push({ label: t('reports.einvoice.seller_name'), value: seller.name_en ? `${seller.name} / ${seller.name_en}` : seller.name });
    if (seller.vat_number) lines.push({ label: t('reports.einvoice.seller_vat'), value: seller.vat_number });
    if (seller.address) lines.push({ label: t('reports.einvoice.seller_address'), value: seller.address });
    if (seller.cr_number) lines.push({ label: t('reports.einvoice.seller_cr'), value: seller.cr_number });
  }
  if (issuedAt) lines.push({ label: t('reports.einvoice.issued_at'), value: new Date(issuedAt).toLocaleString(locale) });
  return lines;
};
