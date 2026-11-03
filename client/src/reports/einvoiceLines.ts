import type { ReportLine } from './builders';
import type { EInvoiceSeller } from '../api/einvoicing';
import { dateLocale } from '../utils/date';

type Translate = (key: string) => string;

/** The address parts in reading order, joined with the language's own comma (Arabic uses the Arabic comma). */
export const addressText = (address: EInvoiceSeller['address'], language: string): string =>
  [address.building, address.street, address.district, address.city, address.postal].filter(Boolean).join(language === 'ar' ? '، ' : ', ');

/**
 * The instant of a document as the clinic's wall clock shows it (DD/MM/YYYY and HH:MM:SS, 24 h): written in the clinic's time zone, never the device's,
 * so the same invoice prints the same time from any computer. A time zone the browser does not know falls back to Riyadh.
 */
export const issueTimeText = (issuedAt: string, timezone: string, language: string): string => {
  const instant = new Date(issuedAt);
  if (Number.isNaN(instant.getTime())) return issuedAt;
  const format = (timeZone: string) =>
    instant.toLocaleString(dateLocale(language), { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  try {
    return format(timezone);
  } catch {
    return format('Asia/Riyadh');
  }
};

/**
 * 063 (spec FR-033, Annex 2 of the E-Invoicing Resolution): the seller block and the date and time of issue printed on an e-invoice - the seller's name,
 * address and VAT number and the instant of the signed document, in both languages whatever the print language. They come from the document itself (its
 * snapshot at issue), so a reprint matches the signed XML and QR even after the clinic changed its details.
 */
export const sellerLines = (seller: EInvoiceSeller | null | undefined, issuedAt: string | undefined, language: string, t: Translate): ReportLine[] => {
  const lines: ReportLine[] = [];
  if (seller) {
    lines.push({ label: t('reports.einvoice.seller_name'), value: seller.name_en ? `${seller.name} / ${seller.name_en}` : seller.name });
    if (seller.vat_number) lines.push({ label: t('reports.einvoice.seller_vat'), value: seller.vat_number });
    const address = addressText(seller.address, language);
    if (address) lines.push({ label: t('reports.einvoice.seller_address'), value: address });
    if (seller.cr_number) lines.push({ label: t('reports.einvoice.seller_cr'), value: seller.cr_number });
  }
  if (issuedAt) lines.push({ label: t('reports.einvoice.issued_at'), value: issueTimeText(issuedAt, seller?.timezone ?? 'Asia/Riyadh', language) });
  return lines;
};
