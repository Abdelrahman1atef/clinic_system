/**
 * The money documents (§12): invoice, clinic e-invoice, receipt, credit note, statement (all providers and the doctor's summary), cash summary, collections slip, cash-count slips,
 * the 80 mm collection ticket, the platform invoice and the two business reports. Each is built by the report's own `build...Blob` with the props its page passes: the interface
 * language decides `rtl`, `language` and the translator, as `i18n.language` does in the app.
 */
import { bytes, translator, type Builder, type Lang } from '../common';
import * as fx from '../../fixtures/money';

/** What every billing page passes next to its data: the translator, the direction, the language code and the clinic's letterhead (no logo in the harness). */
const context = async (lang: Lang) => {
  const [t, { buildOrganizationHeader }] = await Promise.all([translator(lang), import('@client/reports/builders')]);
  return { t, rtl: lang === 'ar', language: lang, organization: buildOrganizationHeader(fx.ORGANIZATION, null, t('reports.tax_number')) };
};

/**
 * #466: the invoice is the document whose foot prints the clinic's address and payment line, and it prints the one in its own
 * language. Only the invoice builders take this, so no other document's page changes.
 */
const invoiceOrganization = (organization: ReturnType<typeof Object> | null) => ({
  ...(organization as Record<string, unknown>),
  address: '12 Nile Street, Mansoura',
  address_ar: '١٢ شارع النيل، المنصورة',
  payment_instructions: 'InstaPay smile@instapay',
  payment_instructions_ar: 'فودافون كاش 01001234567',
});

/** `components/billing/reportHeaders.ts` patientHeaderOf: a display name only becomes the first name. */
const patientHeader = {
  id: fx.PATIENT.id,
  patient_number: fx.PATIENT.patient_number,
  first_name: 'Sara Ali',
  last_name: '',
  first_name_ar: 'سارة علي',
  last_name_ar: '',
};

/** pages/Invoice.tsx: the einvoice prop of a clinic e-invoice with its Phase 2 signed print. */
const einvoice = async () => {
  const { qrPathOf } = await import('@client/reports/qr');
  return { qr: await qrPathOf(fx.EINVOICE_QR_TEXT), test: false, seller: fx.SELLER, issuedAt: fx.INVOICE.issued_at ?? undefined, print: fx.EINVOICE_PRINT };
};

const PRINTED_AT = '2026-11-20T12:42:00';

export const builders: Record<string, Builder> = {
  invoice: async (lang) => {
    const [{ buildInvoiceReportBlob }, c] = await Promise.all([import('@client/reports/InvoiceReport'), context(lang)]);
    return bytes(await buildInvoiceReportBlob({ invoice: fx.INVOICE, patient: patientHeader, ...c, organization: invoiceOrganization(c.organization), einvoice: null }));
  },
  'invoice-einvoice': async (lang) => {
    const [{ buildInvoiceReportBlob }, c, e] = await Promise.all([import('@client/reports/InvoiceReport'), context(lang), einvoice()]);
    return bytes(await buildInvoiceReportBlob({ invoice: fx.INVOICE, patient: patientHeader, ...c, einvoice: e }));
  },
  // #463: a forty-line invoice, so the line table continues onto a second page and the column headers have to be repeated there.
  'invoice-long': async (lang) => {
    const [{ buildInvoiceReportBlob }, c] = await Promise.all([import('@client/reports/InvoiceReport'), context(lang)]);
    return bytes(await buildInvoiceReportBlob({ invoice: fx.INVOICE_LONG, patient: patientHeader, ...c, einvoice: null }));
  },
  // pages/Invoice.tsx buildReceiptPdf: the receipt of the first payment, reprinted after a second one (live balance 386.60) - the page hands over the balance right after
  // THAT payment, the server's `balance_after` of the payment row (486.60).
  receipt: async (lang) => {
    const [{ buildReceiptReportBlob }, c] = await Promise.all([import('@client/reports/ReceiptReport'), context(lang)]);
    const live = { ...fx.INVOICE, patient_paid: '400.00', patient_balance: '386.60' };
    const payment = fx.INVOICE.payments[0];
    return bytes(
      await buildReceiptReportBlob({
        payment,
        invoice: { invoice_number: live.invoice_number, patient_balance: payment.balance_after, currency: live.currency },
        patient: patientHeader,
        ...c,
      })
    );
  },
  'credit-note': async (lang) => {
    const [{ buildCreditNoteReportBlob }, c] = await Promise.all([import('@client/reports/CreditNoteReport'), context(lang)]);
    return bytes(
      await buildCreditNoteReportBlob({
        note: fx.CREDIT_NOTE,
        invoice: { invoice_number: fx.INVOICE.invoice_number, currency: fx.INVOICE.currency, vat_rate: fx.INVOICE.vat_rate },
        patient: patientHeader,
        ...c,
        einvoice: null,
      })
    );
  },
  statement: async (lang) => {
    const [{ buildStatementReportBlob }, c] = await Promise.all([import('@client/reports/StatementReport'), context(lang)]);
    return bytes(await buildStatementReportBlob({ statement: fx.STATEMENT_LONG, patient: patientHeader, currency: fx.STATEMENT_LONG.currency, ...c }));
  },
  'statement-summary': async (lang) => {
    const [{ buildStatementReportBlob }, c] = await Promise.all([import('@client/reports/StatementReport'), context(lang)]);
    return bytes(await buildStatementReportBlob({ statement: fx.STATEMENT_SUMMARY, patient: patientHeader, currency: fx.STATEMENT_SUMMARY.currency, ...c }));
  },
  'cash-summary': async (lang) => {
    const [{ buildCashSummaryReportBlob }, c] = await Promise.all([import('@client/reports/CashSummaryReport'), context(lang)]);
    return bytes(await buildCashSummaryReportBlob({ summary: fx.CASH_SUMMARY, ...c }));
  },
  'collections-slip': async (lang) => {
    const [{ buildCollectionsSlipBlob }, c] = await Promise.all([import('@client/reports/CollectionsSlipReport'), context(lang)]);
    return bytes(await buildCollectionsSlipBlob({ collections: fx.COLLECTIONS, printedAt: PRINTED_AT, formatTime: (hhmm) => hhmm, ...c }));
  },
  'cash-count-slip': async (lang) => {
    const [{ buildCashCountSlipBlob }, c] = await Promise.all([import('@client/reports/CollectionsSlipReport'), context(lang)]);
    return bytes(await buildCashCountSlipBlob({ count: fx.CASH_COUNT, currency: 'SAR', employeeNumber: 'E-204', printedAt: PRINTED_AT, formatTime: (hhmm) => hhmm, ...c }));
  },
  'cash-count-slip-baseline': async (lang) => {
    const [{ buildCashCountSlipBlob }, c] = await Promise.all([import('@client/reports/CollectionsSlipReport'), context(lang)]);
    return bytes(await buildCashCountSlipBlob({ count: fx.CASH_COUNT_BASELINE, currency: 'SAR', employeeNumber: 'E-204', printedAt: PRINTED_AT, formatTime: (hhmm) => hhmm, ...c }));
  },
  // components/billing/ticketPdf.ts: the ticket read from the API, the QR drawn from its text, a first print (not a copy).
  ticket: async (lang) => {
    const [{ buildTicketReportBlob }, { qrPathOf }, c] = await Promise.all([import('@client/reports/TicketReport'), import('@client/reports/qr'), context(lang)]);
    return bytes(await buildTicketReportBlob({ ticket: fx.TICKET, organization: c.organization, qr: await qrPathOf(fx.TICKET.qr?.text), copy: false, rtl: c.rtl, language: c.language, t: c.t }));
  },
  'platform-invoice': async (lang) => {
    const [{ buildPlatformInvoiceBlob }, c] = await Promise.all([import('@client/reports/PlatformInvoiceReport'), context(lang)]);
    return bytes(await buildPlatformInvoiceBlob({ invoice: fx.PLATFORM_INVOICE, rtl: c.rtl, language: c.language, t: c.t }));
  },
  // components/reports/PrintReportButton.tsx: the open tab's answers + the page's filters.
  'business-report-revenue': async (lang) => {
    const [{ buildBusinessReportBlob }, answers, c] = await Promise.all([import('@client/reports/BusinessReport'), import('@client/test/components/reports/fixtures'), context(lang)]);
    return bytes(
      await buildBusinessReportBlob({
        tab: 'revenue',
        data: { revenue: answers.revenueAnswer(), byDoctor: answers.byDoctorAnswer(), byService: answers.byServiceAnswer() },
        filters: fx.BUSINESS_FILTERS,
        ...c,
      })
    );
  },
  'business-report-patients': async (lang) => {
    const [{ buildBusinessReportBlob }, answers, c] = await Promise.all([import('@client/reports/BusinessReport'), import('@client/test/components/reports/fixtures'), context(lang)]);
    return bytes(await buildBusinessReportBlob({ tab: 'patients', data: { patients: answers.patientsAnswer() }, filters: fx.BUSINESS_FILTERS, ...c }));
  },
};
