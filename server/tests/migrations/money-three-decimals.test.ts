import { prisma, disconnectDb } from '../setup/db';

/**
 * 045 (MVP v1.43 §12 rule 36, §19): every clinic money column is `numeric(13,3)` — three decimals for KWD / BHD / OMR / JOD,
 * a two-decimal currency's values unchanged. Every other `numeric` column must be on the list below with its reason, so a
 * new clinic money column at two decimals fails here instead of rounding fils away.
 */
const NOT_CLINIC_MONEY: Record<string, string> = {
  // Percentages (two decimals whatever the currency).
  'invoices.copay_pct': '5,2', 'invoices.discount_pct': '5,2', 'invoices.medication_copay_pct': '5,2', 'invoices.vat_rate': '5,2',
  'organizations.max_discount_pct': '5,2', 'organizations.vat_rate': '5,2',
  'patient_coverages.copay_pct': '5,2', 'patient_coverages.discount_pct': '5,2', 'patient_coverages.medication_copay_pct': '5,2',
  // Clinical measurements.
  'derm_lesion_observations.size_mm': '4,1', 'derm_lesions.pos_x': '4,3', 'derm_lesions.pos_y': '4,3', 'derm_lesions.size_mm': '4,1',
  'perio_assessments.hba1c': '4,1', 'visit_intakes.height': '4,1', 'visit_intakes.temperature': '3,1', 'visit_intakes.weight': '5,2',
  // 053 (§28): drug strengths, doses and weights — measurements, not money.
  'drug_catalog_items.default_dose': '8,2', 'drug_catalog_items.max_daily_mg_adult': '10,2', 'drug_catalog_items.min_age_years': '4,1',
  'drug_catalog_items.paed_max_mg_per_kg_day': '8,2', 'drug_catalog_items.paed_max_single_mg': '8,2',
  'drug_catalog_items.paed_mg_per_kg_dose_max': '8,2', 'drug_catalog_items.paed_mg_per_kg_dose_min': '8,2',
  'drug_catalog_items.strength_mg': '10,3', 'drug_catalog_items.strength_per_ml': '10,3',
  'prescription_items.dose': '8,2', 'prescription_items.mg_per_kg': '6,2', 'prescription_items.quantity': '8,2', 'prescriptions.weight_kg': '5,2',
  'treatment_plan_allocations.progress_percent': '5,2',
  // Platform (SaaS) billing — SAR, two decimals (FR-007).
  'plans.price_monthly': '12,2', 'plans.price_yearly': '12,2',
  'platform_credit_notes.subtotal': '12,2', 'platform_credit_notes.total': '12,2', 'platform_credit_notes.vat_amount': '12,2',
  'platform_invoice_lines.amount': '12,2', 'platform_invoice_lines.quantity': '10,4', 'platform_invoice_lines.unit_amount': '12,2',
  // 063: a clinic e-invoice document is in SAR only (ZATCA documents are), two decimals like the signed XML's amounts.
  'einvoice_documents.total': '13,2', 'einvoice_documents.vat_total': '13,2',
  'platform_invoices.amount_paid': '12,2', 'platform_invoices.subtotal': '12,2', 'platform_invoices.total': '12,2',
  'platform_invoices.vat_amount': '12,2', 'platform_invoices.vat_rate': '5,2',
  'platform_payments.amount': '12,2', 'platform_payments.refunded_amount': '12,2',
  'revenue_movements.mrr_after': '12,2', 'revenue_movements.mrr_before': '12,2',
};

interface NumericColumn { name: string; size: string }

describe('migration money_three_decimals: clinic money columns carry three decimals', () => {
  let columns: NumericColumn[];

  beforeAll(async () => {
    columns = await prisma.$queryRaw<NumericColumn[]>`
      SELECT table_name || '.' || column_name AS name, numeric_precision || ',' || numeric_scale AS size
      FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'numeric'
      ORDER BY 1`;
  });
  afterAll(disconnectDb);

  it('widens the 66 clinic money columns to numeric(13,3)', () => {
    const widened = columns.filter((c) => c.size === '13,3').map((c) => c.name);
    // 054 (owner review 2026-10-31): follow_up_entitlements.fee_snapshot is the 43rd clinic money column - the consultation fee of the arrival's day.
    // 057 (MVP v1.57): plan_agreements.agreed_total is the 44th - the agreed price of a fixed plan.
    // 058 (MVP v1.58): additional_cost_requests.proposed_amount is the 45th.
    // v1.63.8 (paid services locked): procedure_return_requests.insurer_amount / patient_amount are the 46th and 47th.
    // v1.63.13 (cash count): cash_counts.{opening,cash_received,cash_refunded,expected,counted,difference,handed_over,float}_amount are the 48th to the 55th
    // (found by the Phase 6 retest 2026-11-09: the count had stayed at 45 after those two merges).
    // 066 (MVP v1.65 §12 rule 49): invoice_settlements.amount, invoice_discount_requests.{discount_value,patient_amount} and
    // patient_credit_applications.amount are the 56th to the 59th (discount_value holds a percentage at the same scale).
    // Accounting additions: the three patient-advance amounts, insurer adjudications, and cash custody movement amount.
    // Owner decision 2026-12-29 (the follow-up ladder): follow_up_fees.amount is the 66th - the clinic's price for one numbered follow-up, at the same
    // scale as every other clinic amount, so a KWD clinic can price a follow-up in fils.
    expect(widened).toHaveLength(66);
    expect(widened).toEqual(expect.arrayContaining([
      'procedure_return_requests.patient_amount', 'procedure_return_requests.insurer_amount', 'cash_counts.counted_amount', 'cash_counts.expected_amount',
      'invoice_settlements.amount', 'invoice_discount_requests.discount_value', 'invoice_discount_requests.patient_amount', 'patient_credit_applications.amount',
      'organizations.default_new_consultation_fee', 'users.new_consultation_fee', 'services.default_price', 'procedures.total_price',
      'treatment_plans.total_final', 'planned_procedures.final_price', 'invoices.patient_balance', 'invoice_items.patient_tax',
      'payments.amount', 'credit_notes.patient_amount', 'insurer_payments.amount', 'insurer_payment_allocations.amount',
      'patient_advances.amount', 'patient_advance_applications.amount', 'patient_advance_refunds.amount',
      'patient_advance_reversals.amount', 'insurer_adjudications.amount', 'cash_custody_movements.amount', 'follow_up_fees.amount',
    ]));
  });

  it('leaves no other numeric column off the list of percentages, measurements and platform money', () => {
    const others = Object.fromEntries(columns.filter((c) => c.size !== '13,3').map((c) => [c.name, c.size]));
    expect(others).toEqual(NOT_CLINIC_MONEY);
  });

  it('keeps a stored value exactly and holds a fils amount', async () => {
    const [row] = await prisma.$queryRaw<{ two: string; three: string; big: string }[]>`
      SELECT 12.5::numeric(13,3)::text AS two, 12.345::numeric(13,3)::text AS three, 9999999999.999::numeric(13,3)::text AS big`;
    expect(row).toEqual({ two: '12.500', three: '12.345', big: '9999999999.999' });
  });
});
