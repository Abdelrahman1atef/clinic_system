/**
 * 062 export harness, money group: plain-data fixtures typed with the client's API types (type imports only, so nothing of the client runs when the registry reads the
 * constants it needs). The numbers add up the way the server's do: prices are VAT-exclusive, the invoice discount is taken off the subtotal, VAT is 15 % of what is left.
 */
import type { Invoice, InvoiceCreditNote, InvoiceItem, InvoicePayment, Statement, StatementRow, StatementTable, StatementTotals } from '@client/api/invoices';
import type { CashSummary, Collections, CollectionRow } from '@client/api/billing';
import type { CashCount } from '@client/api/cash-counts';
import type { PaymentTicket } from '@client/api/payments';
import type { PlatformInvoice } from '@client/api/subscription';
import type { EInvoicePrint, EInvoiceSeller } from '@client/api/einvoicing';

export const CLINIC_NAME = { en: 'Smile Clinic', ar: 'عيادة الابتسامة' };

export const ORGANIZATION = { name: CLINIC_NAME.en, name_ar: CLINIC_NAME.ar, tax_id: '300012345600003' };

export const PATIENT = {
  id: 'p1',
  patient_number: 'P-00001',
  first_name: 'Sara',
  last_name: 'Ali',
  first_name_ar: 'سارة',
  last_name_ar: 'علي',
};

const CASHIER = { id: 'u5', name: 'Rana Nader', name_ar: 'رنا نادر' };

// ---- invoice -------------------------------------------------------------------------------------------------------------------------------------

const item = (over: Partial<InvoiceItem> & Pick<InvoiceItem, 'id' | 'description' | 'unit_price' | 'total' | 'patient_tax'>): InvoiceItem => ({
  invoice_id: 'inv1',
  service_id: null,
  procedure_id: null,
  planned_procedure_id: null,
  line_kind: 'procedure',
  quantity: 1,
  discount: '0.00',
  tooth_number: null,
  vat_exempt: false,
  patient_share: over.total,
  insurer_share: '0.00',
  insurer_tax: '0.00',
  ...over,
});

const PAYMENT_300: InvoicePayment = {
  id: 'pay7',
  payment_number: 'PAY-00007',
  kind: 'payment',
  refund_of_payment_id: null,
  amount: '300.00',
  // what the invoice owed right after this payment (the server's `balance_after`, the ticket's own figure); a later payment has since brought the live balance to 386.60
  balance_after: '486.60',
  payment_method: 'card',
  payment_date: '2026-11-05',
  reference_number: 'AUTH-4821',
  notes: null,
  refund_reason: null,
  status: 'completed',
  refunded: '0.00',
  received_by_user: { ...CASHIER, employee_number: 'E-204' },
};

/** A normal issued invoice: a consultation, a filling on tooth 16 with a line discount, two scalings; 10 % off the invoice; VAT 15 %; 300 paid so far. */
export const INVOICE: Invoice = {
  id: 'inv1',
  invoice_number: 'INV-2026-00042',
  invoice_date: '2026-11-05',
  due_date: '2026-11-19',
  status: 'partially_paid',
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter_id: 'e1',
  treatment_plan_id: null,
  provider: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي' },
  insurance_company: null,
  file_type: 'cash',
  total: '786.60',
  patient_total: '786.60',
  insurer_total: '0.00',
  patient_balance: '486.60',
  insurer_balance: '0.00',
  currency: 'SAR',
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', visit_category: 'new_consultation' },
  discount_pct: null,
  copay_pct: null,
  medication_copay_pct: null,
  coverage_expired: false,
  vat_rate: '15.00',
  vat_exempt_reason: 'none',
  discount_amount: '76.00',
  discount_type: 'percentage',
  subtotal: '760.00',
  tax_amount: '102.60',
  patient_paid: '300.00',
  insurer_paid: '0.00',
  credit_patient: '0.00',
  credit_insurer: '0.00',
  issued_at: '2026-11-05T09:30:00.000Z',
  cancelled_at: null,
  cancellation_reason: null,
  notes: null,
  items: [
    item({ id: 'l1', line_kind: 'consultation', description: 'New consultation', unit_price: '100.00', total: '100.00', patient_tax: '13.50' }),
    item({ id: 'l2', description: 'Composite filling', unit_price: '400.00', discount: '40.00', total: '360.00', tooth_number: 16, patient_tax: '48.60' }),
    item({ id: 'l3', description: 'Scaling and polishing', quantity: 2, unit_price: '150.00', total: '300.00', patient_tax: '40.50' }),
  ],
  warnings: [],
  payments: [PAYMENT_300],
  credit_notes: [],
} as Invoice;

/**
 * A long invoice: forty lines, so the line table runs past the first page and the continuation page has to carry the column headers itself (#463).
 * The figures go with forty lines at 100.00 each: 4000.00 taxable, no discount, 15 % VAT (600.00), 4600.00 due, nothing paid yet.
 */
export const INVOICE_LONG: Invoice = {
  ...INVOICE,
  id: 'inv-long',
  invoice_number: 'INV-2026-00099',
  status: 'issued',
  subtotal: '4000.00',
  discount_amount: '0.00',
  discount_pct: null,
  discount_type: null,
  tax_amount: '600.00',
  total: '4600.00',
  patient_total: '4600.00',
  patient_balance: '4600.00',
  patient_paid: '0.00',
  items: Array.from({ length: 40 }, (_, i) =>
    item({
      id: `long-l${i + 1}`,
      description: `Composite filling, tooth ${11 + (i % 8)}`,
      unit_price: '100.00',
      total: '100.00',
      tooth_number: 11 + (i % 8),
      patient_tax: '15.00',
    }),
  ),
  payments: [],
  credit_notes: [],
} as Invoice;

// ---- clinic e-invoice (Phase 2) ------------------------------------------------------------------------------------------------------------------

export const SELLER: EInvoiceSeller = {
  name: 'عيادة الابتسامة',
  name_en: 'Smile Clinic',
  vat_number: '300012345600003',
  cr_number: '1010123456',
  address: { building: '1234', street: 'King Fahd Road', district: 'Olaya', city: 'Riyadh', postal: '12211' },
};

export const EINVOICE_PRINT: EInvoicePrint = {
  lines: [
    { id: 1, name: 'New consultation', quantity: '1', unit_price: '100.00', discount: '10.00', taxable: '90.00', vat_rate: '15', vat_amount: '13.50', total: '103.50' },
    { id: 2, name: 'Composite filling', quantity: '1', unit_price: '400.00', discount: '76.00', taxable: '324.00', vat_rate: '15', vat_amount: '48.60', total: '372.60' },
    { id: 3, name: 'Scaling and polishing', quantity: '2', unit_price: '150.00', discount: '30.00', taxable: '270.00', vat_rate: '15', vat_amount: '40.50', total: '310.50' },
  ],
  subtotals: [{ category: 'S', rate: '15.00', taxable: '684.00', vat: '102.60', exemption: null }],
  totals: { taxable: '684.00', vat: '102.60', total: '786.60' },
  buyer: null,
};

/** A ZATCA-style base64 TLV text: only drawn as a QR, never printed as text. */
export const EINVOICE_QR_TEXT = 'AQ1TbWlsZSBDbGluaWMCDzMwMDAxMjM0NTYwMDAwMwMUMjAyNi0xMS0wNVQwOTozMDowMFoEBzc4Ni42MAUGMTAyLjYw';

// ---- credit note ---------------------------------------------------------------------------------------------------------------------------------

export const CREDIT_NOTE: Pick<InvoiceCreditNote, 'credit_number' | 'reason' | 'patient_amount' | 'insurer_amount' | 'patient_tax' | 'insurer_tax'> & { created_at: string } = {
  credit_number: 'CN-2026-00003',
  reason: 'Service not performed',
  patient_amount: '115.00',
  insurer_amount: '0.00',
  patient_tax: '15.00',
  insurer_tax: '0.00',
  created_at: '2026-11-05T10:00:00.000Z',
};

// ---- statement -----------------------------------------------------------------------------------------------------------------------------------

const KHALED = { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي' };
const MONA = { id: 'd2', name: 'Mona Saad', name_ar: 'منى سعد' };

const pad = (n: number, width = 5) => String(n).padStart(width, '0');
const money = (cents: number) => (cents / 100).toFixed(2);
const sum = (values: string[]) => money(values.reduce((total, v) => total + Math.round(Number(v) * 100), 0));

const SERVICES = [['Composite filling'], ['Scaling and polishing', 'Panoramic X-ray'], ['Root canal treatment'], ['New consultation', 'Composite filling']];

/** The n-th invoice of the generated account: billed in whole riyals, paid in full, in half, or not at all; every ninth has a credit note. */
const statementRow = (n: number, scope: 'all' | 'summary'): StatementRow => {
  const billed = 200 + ((n * 37) % 300);
  const paid = n % 4 === 0 ? 0 : n % 4 === 2 ? Math.floor(billed / 2) : billed;
  const credited = n % 9 === 0 ? 50 : 0;
  const owing = Math.max(0, billed - paid - credited);
  const creditDue = Math.max(0, paid + credited - billed);
  const day = 1 + ((n * 2) % 28);
  const date = `2026-${n % 2 === 0 ? '10' : '11'}-${pad(day, 2)}`;
  const doctorRow = scope === 'all';
  return {
    invoice_id: `inv-${n}`,
    invoice_number: `INV-2026-${pad(n)}`,
    status: owing > 0 ? 'partially_paid' : 'paid',
    date,
    time: `${pad(8 + (n % 9), 2)}:${pad((n * 7) % 60, 2)}`,
    visit: { id: `e${n}`, number: `ENC-${pad(n)}` },
    lines: SERVICES[n % SERVICES.length],
    billed: money(billed * 100),
    paid: doctorRow ? money(paid * 100) : null,
    credited: doctorRow ? money(credited * 100) : null,
    owing: money(owing * 100),
    credit_due: money(creditDue * 100),
    insurer: { billed: '0.00', balance: '0.00' },
    payments:
      doctorRow && paid > 0
        ? [{ payment_number: `PAY-${pad(n)}`, kind: 'payment', amount: money(paid * 100), payment_method: n % 3 === 0 ? 'card' : 'cash', date, time: '10:05', received_by: { name: 'Rana Nader', name_ar: 'رنا نادر' }, status: 'completed' }]
        : [],
    credit_notes: doctorRow && credited > 0 ? [{ id: `cn-${n}`, credit_number: `CN-2026-${pad(n)}`, date, amount: money(credited * 100) }] : [],
    return_requested: [],
  };
};

const totalsOf = (rows: StatementRow[], scope: 'all' | 'summary'): StatementTotals => ({
  billed: sum(rows.map((r) => r.billed)),
  paid: scope === 'all' ? sum(rows.map((r) => r.paid ?? '0')) : null,
  credited: scope === 'all' ? sum(rows.map((r) => r.credited ?? '0')) : null,
  owing: sum(rows.map((r) => r.owing)),
  credit_due: sum(rows.map((r) => r.credit_due)),
});

const tableOf = (number: number, doctor: StatementTable['doctor'], first: number, count: number, scope: 'all' | 'summary'): StatementTable => {
  const rows = Array.from({ length: count }, (_, i) => statementRow(first + i, scope));
  return { number, doctor, rows, totals: totalsOf(rows, scope) };
};

const statementOf = (tables: StatementTable[], scope: 'all' | 'summary'): Statement => ({
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  currency: 'SAR',
  period: { from: null, to: null },
  scope,
  truncated: false,
  limit: 500,
  generated_at: '2026-11-05T10:00:00.000Z',
  tables,
  totals: totalsOf(tables.flatMap((t) => t.rows), scope),
});

/** A long account, every provider: three tables (two doctors and invoices of no doctor), about forty invoices. */
export const STATEMENT_LONG: Statement = statementOf([tableOf(1, KHALED, 1, 20, 'all'), tableOf(2, MONA, 21, 14, 'all'), tableOf(3, null, 35, 6, 'all')], 'all');

/** The doctor's own copy: one table, no Paid / Credits columns, no payments. */
export const STATEMENT_SUMMARY: Statement = statementOf([tableOf(1, KHALED, 1, 12, 'summary')], 'summary');

// ---- cash summary / collections / cash counts -----------------------------------------------------------------------------------------------------

export const CASH_SUMMARY: CashSummary = {
  date: '2026-11-05',
  branch_id: 'br1',
  currency: 'SAR',
  by_method: [
    { method: 'cash', received: '1250.00', refunded: '100.00', net: '1150.00' },
    { method: 'card', received: '800.00', refunded: '0.00', net: '800.00' },
    { method: 'bank_transfer', received: '300.00', refunded: '0.00', net: '300.00' },
  ],
  by_receiver: [
    { receiver: CASHIER, received: '1550.00', refunded: '100.00', net: '1450.00' },
    { receiver: { id: 'u6', name: 'Omar Khalid', name_ar: 'عمر خالد' }, received: '800.00', refunded: '0.00', net: '800.00' },
  ],
  payments: [],
  refunds: [],
  total_received: '2350.00',
  total_refunded: '100.00',
  net: '2250.00',
};

const collectionRow = (over: Partial<CollectionRow>): CollectionRow => ({
  id: 'pay1',
  payment_number: 'PAY-00001',
  kind: 'payment',
  amount: '300.00',
  payment_method: 'cash',
  reference_number: null,
  refund_reason: null,
  recorded_at: '2026-11-05T06:15:00.000Z',
  recorded_time: '09:15',
  recorded_date: '2026-11-05',
  payment_date: '2026-11-05',
  back_dated: false,
  invoice: { id: 'i1', invoice_number: 'INV-2026-00042' },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  refund_of: null,
  ...over,
});

export const COLLECTIONS: Collections = {
  date: '2026-11-05',
  from: '2026-11-05',
  to: '2026-11-05',
  by_day: [{ date: '2026-11-05', received: '650.00', refunded: '100.00', net: '550.00', cash_to_hand_over: '450.00', count: 4 }],
  branch: { id: 'br1', name: 'Downtown', name_ar: 'وسط المدينة' },
  cashier: { ...CASHIER, employee_number: 'E-204' },
  currency: 'SAR',
  by_method: [
    { method: 'cash', received: '550.00', refunded: '100.00', net: '450.00', count: 3 },
    { method: 'card', received: '100.00', refunded: '0.00', net: '100.00', count: 1 },
  ],
  cash_to_hand_over: '450.00',
  total_received: '650.00',
  total_refunded: '100.00',
  net: '550.00',
  payment_count: 3,
  refund_count: 1,
  invoice_count: 3,
  payments: [
    collectionRow({}),
    collectionRow({ id: 'pay2', payment_number: 'PAY-00002', amount: '250.00', recorded_time: '11:40', invoice: { id: 'i2', invoice_number: 'INV-2026-00043' }, patient: { id: 'p2', name: 'Omar Zaki', name_ar: 'عمر زكي', patient_number: 'P-00002' } }),
    collectionRow({ id: 'pay3', payment_number: 'PAY-00003', amount: '100.00', payment_method: 'card', reference_number: 'AUTH-77', recorded_time: '13:05', invoice: { id: 'i3', invoice_number: 'INV-2026-00044' }, patient: { id: 'p3', name: 'Layla Nasser', name_ar: 'ليلى ناصر', patient_number: 'P-00003' } }),
  ],
  refunds: [collectionRow({ id: 'ref1', payment_number: 'PAY-00004', kind: 'refund', amount: '100.00', recorded_time: '15:00', refund_of: { id: 'pay2', payment_number: 'PAY-00002' }, invoice: { id: 'i2', invoice_number: 'INV-2026-00043' }, patient: { id: 'p2', name: 'Omar Zaki', name_ar: 'عمر زكي', patient_number: 'P-00002' } })],
  generated_at: '2026-11-05T15:30:00.000Z',
};

/** A count with a shortage of 15.00 (counted 485.00 against 500.00 expected). */
export const CASH_COUNT: CashCount = {
  id: 'cc1',
  branch: { id: 'br1', name: 'Downtown', name_ar: 'وسط المدينة' },
  cashier: CASHIER,
  counted_by: { id: 'u1', name: 'Dina Doctor', name_ar: 'دينا' },
  counted_at: '2026-11-05T15:00:00.000Z',
  period_from: '2026-11-04T15:00:00.000Z',
  is_baseline: false,
  state: 'open',
  opening_amount: '100.00',
  cash_received: '550.00',
  cash_refunded: '150.00',
  expected_amount: '500.00',
  counted_amount: '485.00',
  handed_over_amount: '400.00',
  float_amount: '85.00',
  difference: '-15.00',
  note: 'Short at close',
  resolution: null,
  voided: null,
  created_at: '2026-11-05T15:00:00.000Z',
};

export const CASH_COUNT_BASELINE: CashCount = {
  ...CASH_COUNT,
  id: 'cc0',
  is_baseline: true,
  state: 'baseline',
  period_from: null,
  opening_amount: null,
  cash_received: null,
  cash_refunded: null,
  expected_amount: null,
  difference: null,
  counted_amount: '200.00',
  handed_over_amount: '50.00',
  float_amount: '150.00',
  note: null,
};

// ---- collection ticket (80 mm) -------------------------------------------------------------------------------------------------------------------

/** Everything the ticket can print: licence and VAT numbers, ticket and room, doctor licence, reference, employee number, discount, file discount, insurer share, QR. */
export const TICKET: PaymentTicket = {
  kind: 'payment',
  organization: { name: CLINIC_NAME.en, name_ar: CLINIC_NAME.ar, tax_id: '300012345600003', license_number: 'LIC-77' },
  currency: 'SAR',
  visit: { ticket_number: 14, room: 'Room 2' },
  doctor: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي', license_number: 'DR-5521' },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  payment: {
    id: 'pay7', payment_number: 'PAY-00007', method: 'card', amount: '300.00', reference_number: 'AUTH-4821', payment_date: '2026-11-05', collected_date: '2026-11-05', collected_time: '10:15', back_dated: false,
  },
  received_by: { ...CASHIER, employee_number: 'E-204' },
  invoice: { id: 'inv1', invoice_number: 'INV-2026-00042', check_in: false },
  breakdown: {
    total: '786.60',
    discount: { type: 'percentage', value: '10.000' },
    file_discount: null,
    insurer: null,
    patient_share: '786.60',
  },
  standing: { paid_so_far: '300.00', remaining: '486.60' },
  qr: { text: EINVOICE_QR_TEXT, test: false },
};

// ---- platform invoice (the operator's invoice to a clinic, in a currency other than SAR) ------------------------------------------------------------

const PLATFORM_SELLER = { name: 'Clinic Platform Co.', name_ar: 'شركة منصة العيادة', vat_number: '300098765400003', cr_number: '1010987654', address: 'Olaya Street', city: 'Riyadh', country: 'SA' };

export const PLATFORM_INVOICE: PlatformInvoice = {
  id: 'pinv1',
  number: 'PINV-2026-00012',
  kind: 'subscription',
  status: 'paid',
  issue_date: '2026-11-05T09:00:00.000Z',
  due_date: null,
  period_start: '2026-11-05',
  period_end: '2026-12-04',
  seller: PLATFORM_SELLER,
  buyer: { name: CLINIC_NAME.en, name_ar: CLINIC_NAME.ar, vat_number: '300012345600003', cr_number: '1010123456', address: '1234 King Fahd Road', city: 'Riyadh', country: 'SA' },
  lines: [{ description: 'Clinic plan - monthly', description_ar: 'باقة العيادة - شهري', quantity: '1', unit_amount: '299.00', amount: '299.00' }],
  subtotal: '299.00',
  vat_rate: '15',
  vat_amount: '44.85',
  total: '343.85',
  amount_paid: '343.85',
  currency: 'USD',
  paid_at: '2026-11-05T09:05:00.000Z',
  einvoice: { type: 'simplified', status: 'reported', uuid: null, icv: '12', qr: EINVOICE_QR_TEXT, sandbox: false },
  credit_notes: [],
} as PlatformInvoice;

export const BUSINESS_FILTERS = { from: '2026-10-01', to: '2026-10-03', group_by: 'day' as const, branch: null, provider: null };

