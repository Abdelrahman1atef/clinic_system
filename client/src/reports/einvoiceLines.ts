import type { ReportLine } from './builders';
import type { EInvoiceSeller } from '../api/einvoicing';
import { dateLocale } from '../utils/date';

type Translate = (key: string) => string;

/** The address parts in reading order, joined with the language's own comma (Arabic uses the Arabic comma). */
export const addressText = (address: EInvoiceSeller['address'], language: string): string =>
  [address.building, address.street, address.district, address.city, address.postal].filter(Boolean).join(language === 'ar' ? '، ' : ', ');

/** ZATCA documents are dated in Saudi time (UTC+3, no daylight saving), whatever the clinic's own zone - the server's `KSA_TIME_ZONE` (research R11). */
export const KSA_TIME_ZONE = 'Asia/Riyadh';

/**
 * The instant of a document in Saudi time (DD/MM/YYYY and HH:MM:SS, 24 h) - the same date and time the signed XML (IssueDate, IssueTime) and the QR (tag 3)
 * carry, from any device: the zone is named here, never the device's.
 */
export const issueTimeText = (issuedAt: string, language: string): string => {
  const instant = new Date(issuedAt);
  if (Number.isNaN(instant.getTime())) return issuedAt;
  return instant.toLocaleString(dateLocale(language), { timeZone: KSA_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};

/**
 * 063 (spec FR-033, Annex 2 of the E-Invoicing Resolution): the seller block and the date and time of issue printed on an e-invoice - the seller's name,
 * address and VAT number and the instant of the signed document (Saudi time), in both languages whatever the print language. They come from the document itself (its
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
  if (issuedAt) lines.push({ label: t('reports.einvoice.issued_at'), value: issueTimeText(issuedAt, language) });
  return lines;
};
