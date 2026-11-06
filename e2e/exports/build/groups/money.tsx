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
    return bytes(await buildInvoiceReportBlob({ invoice: fx.INVOICE, patient: patientHeader, ...c, einvoice: null }));
  },
  'invoice-einvoice': async (lang) => {
    const [{ buildInvoiceReportBlob }, c, e] = await Promise.all([import('@client/reports/InvoiceReport'), context(lang), einvoice()]);
    return bytes(await buildInvoiceReportBlob({ invoice: fx.INVOICE, patient: patientHeader, ...c, einvoice: e }));
  },
  // pages/Invoice.tsx buildReceiptPdf: the receipt of the first payment, reprinted after a second one (live balance 386.60) - the page hands over the balance right after
  // THAT payment, worked out by the same helper (486.60).
  receipt: async (lang) => {
    const [{ buildReceiptReportBlob }, { balanceAfterPayment }, c] = await Promise.all([
      import('@client/reports/ReceiptReport'),
      import('@client/components/billing/receiptBalance'),
      context(lang),
    ]);
    const second = { ...fx.INVOICE.payments[0], id: 'pay-second', payment_number: 'PAY-00008', amount: '100.00' };
    const live = { ...fx.INVOICE, payments: [fx.INVOICE.payments[0], second], patient_paid: '400.00', patient_balance: '386.60' };
    return bytes(
      await buildReceiptReportBlob({
        payment: live.payments[0],
        invoice: { invoice_number: live.invoice_number, patient_balance: balanceAfterPayment(live, live.payments[0].id) ?? live.patient_balance, currency: live.currency },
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
