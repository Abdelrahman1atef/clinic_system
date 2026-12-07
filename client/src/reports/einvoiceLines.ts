import type { ReportLine } from './builders';
import type { EInvoicePrint, EInvoiceSeller } from '../api/einvoicing';
import { formatMoney } from '../utils/money';
import { fromMinor, minorDigits, toMinor } from '../utils/currencyUnits';
import { dateLocale } from '../utils/date';
import { ident, localDigits, verbatim } from './digits';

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
    if (seller.vat_number) lines.push({ label: t('reports.einvoice.seller_vat'), value: ident(seller.vat_number, language === 'ar') });
    const address = addressText(seller.address, language);
    if (address) lines.push({ label: t('reports.einvoice.seller_address'), value: verbatim(address, language === 'ar') });
    if (seller.cr_number) lines.push({ label: t('reports.einvoice.seller_cr'), value: ident(seller.cr_number, language === 'ar') });
  }
  if (issuedAt) lines.push({ label: t('reports.einvoice.issued_at'), value: issueTimeText(issuedAt, language) });
  return lines;
};

/** Annex 2: the buyer's name and national ID, printed only where the document carries them (private healthcare to a citizen). */
export const buyerLines = (print: EInvoicePrint | null | undefined, t: Translate): ReportLine[] =>
  print?.buyer ? [{ label: t('reports.einvoice.buyer_name'), value: print.buyer.name }, { label: t('reports.einvoice.buyer_id'), value: print.buyer.national_id }] : [];

/** One tax rate of a document: the taxable amount and the VAT at that rate, and the reason when the rate is zero by exemption. */
export interface VatRateRow {
  rate: string;
  taxable: string;
  vat: string;
  exemption: string | null;
}

/** Phase 1 has no signed breakdown: the whole record is one rate - taxable = total less VAT, at the invoice's rate (zero for a citizen). */
export const phase1RateRows = (totalInclVat: string, vat: string, rate: string, citizenExempt: boolean, currency = 'SAR'): VatRateRow[] => {
  const digits = minorDigits(currency);
  return [{
    rate: citizenExempt ? '0.00' : Number(rate).toFixed(2),
    taxable: fromMinor(toMinor(totalInclVat, digits) - toMinor(vat, digits), digits),
    vat: fromMinor(toMinor(vat, digits), digits),
    exemption: null,
  }];
};
/** The VAT-by-rate lines of a print (Annex 2: taxable amount and tax amount per rate), as report lines. */
export const rateLines = (rows: VatRateRow[], currency: string, language: string, t: (key: string, options?: Record<string, unknown>) => string): ReportLine[] =>
  rows.map((row) => ({
    label: t('reports.einvoice.rate_row', { rate: localDigits(row.rate, language === 'ar') }),
    value: `${t('reports.einvoice.taxable_amount')} ${formatMoney(row.taxable, currency, language)} / ${t('reports.einvoice.vat_amount')} ${formatMoney(row.vat, currency, language)}${row.exemption ? ` (${row.exemption})` : ''}`,
  }));
