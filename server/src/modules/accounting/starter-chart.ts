import type { SetupAccount } from './book-setup.service';

/**
 * 079 WP-02 (#553): the chart a local installation opens its books with.
 *
 * A clinic that buys a machine and runs its own installation has no accountant to prepare a chart before its first invoice, and no platform
 * administrator to hand it one. So the installation opens the book itself, with this chart and zero opening balances: the accounts exist, the
 * source mappings point where the posting code expects, and the clinic's own opening balances stay its own to post later, which is what #129
 * intends.
 *
 * This is the same chart the setup screen offers (`client/src/components/accounting/AccountingSetup.tsx`, `starterChart`). It is duplicated here
 * because the server cannot import from the client, so `server/tests/accounting/starter-chart.test.ts` reads that file and fails when the two
 * lists differ: two charts that drift are the same defect class as a chart that does not exist.
 */
export const STARTER_CHART: readonly SetupAccount[] = [
  { code: '1000', name_en: 'Cash drawer', name_ar: 'درج النقدية', type: 'asset', statement_key: 'cash', source_mapping: 'cash_drawer', is_control: true },
  { code: '1010', name_en: 'Bank', name_ar: 'البنك', type: 'asset', statement_key: 'cash', source_mapping: 'bank', is_control: true },
  { code: '1020', name_en: 'Processor clearing', name_ar: 'حساب تسوية المدفوعات', type: 'asset', statement_key: 'cash', source_mapping: 'processor_clearing', is_control: true },
  { code: '1100', name_en: 'Patient receivables', name_ar: 'ذمم المرضى المدينة', type: 'asset', statement_key: 'receivables', source_mapping: 'patient_receivable', is_control: true },
  { code: '1110', name_en: 'Insurer receivables', name_ar: 'ذمم شركات التأمين المدينة', type: 'asset', statement_key: 'receivables', source_mapping: 'insurer_receivable', is_control: true },
  { code: '2210', name_en: 'Unapplied insurer receipts', name_ar: 'مقبوضات تأمين غير مخصصة', type: 'liability', statement_key: 'liabilities', source_mapping: 'unapplied_insurer', is_control: true },
  { code: '1200', name_en: 'Inventory', name_ar: 'المخزون', type: 'asset', statement_key: 'inventory', source_mapping: 'inventory', is_control: true },
  { code: '1210', name_en: 'Recoverable purchase tax', name_ar: 'ضريبة مشتريات قابلة للاسترداد', type: 'asset', statement_key: 'tax_assets', source_mapping: 'recoverable_tax', is_control: true },
  { code: '1300', name_en: 'Prepaid expenses', name_ar: 'مصروفات مدفوعة مقدماً', type: 'asset', statement_key: 'prepaid', source_mapping: 'prepaid_expense', is_control: true },
  { code: '1400', name_en: 'Accumulated depreciation', name_ar: 'مجمع الإهلاك', type: 'asset', statement_key: 'fixed_assets', source_mapping: 'accumulated_depreciation', is_control: true },
  { code: '2000', name_en: 'Supplier payables', name_ar: 'ذمم الموردين الدائنة', type: 'liability', statement_key: 'payables', source_mapping: 'supplier_payable', is_control: true },
  { code: '2010', name_en: 'Goods received not invoiced', name_ar: 'بضاعة مستلمة غير مفوترة', type: 'liability', statement_key: 'payables', source_mapping: 'goods_received', is_control: true },
  { code: '2020', name_en: 'Payroll payable', name_ar: 'رواتب مستحقة الدفع', type: 'liability', statement_key: 'payroll', source_mapping: 'payroll_payable', is_control: true },
  { code: '2100', name_en: 'Patient advances', name_ar: 'دفعات المرضى المقدمة', type: 'liability', statement_key: 'advances', source_mapping: 'patient_advance', is_control: true },
  { code: '2110', name_en: 'Deferred service revenue', name_ar: 'إيرادات خدمات مؤجلة', type: 'liability', statement_key: 'deferred_revenue', source_mapping: 'deferred_service', is_control: true },
  { code: '1220', name_en: 'Unbilled services', name_ar: 'خدمات غير مفوترة', type: 'asset', statement_key: 'receivables', source_mapping: 'unbilled_service', is_control: true },
  { code: '2200', name_en: 'Tax payable', name_ar: 'ضرائب مستحقة الدفع', type: 'liability', statement_key: 'taxes', source_mapping: 'tax_payable', is_control: true },
  { code: '2300', name_en: 'Patient credit payable', name_ar: 'أرصدة دائنة للمرضى', type: 'liability', statement_key: 'credits', source_mapping: 'credit_payable', is_control: true },
  { code: '3000', name_en: 'Owner equity', name_ar: 'حقوق الملكية', type: 'equity', statement_key: 'equity', source_mapping: 'owner_equity', is_control: false },
  { code: '3100', name_en: 'Opening balance equity', name_ar: 'حقوق أرصدة الافتتاح', type: 'equity', statement_key: 'equity', source_mapping: 'opening_equity', is_control: false },
  { code: '4000', name_en: 'Service revenue', name_ar: 'إيرادات الخدمات', type: 'revenue', statement_key: 'service_revenue', source_mapping: 'service_revenue', is_control: false },
  { code: '5000', name_en: 'Operating expenses', name_ar: 'مصروفات التشغيل', type: 'expense', statement_key: 'operating_expenses', source_mapping: 'operating_expense', is_control: false },
  { code: '5100', name_en: 'Payroll expense', name_ar: 'مصروفات الرواتب', type: 'expense', statement_key: 'payroll', source_mapping: 'payroll_expense', is_control: false },
  { code: '5200', name_en: 'Depreciation expense', name_ar: 'مصروف الإهلاك', type: 'expense', statement_key: 'depreciation', source_mapping: 'depreciation_expense', is_control: false },
  { code: '5300', name_en: 'Inventory loss', name_ar: 'خسائر المخزون', type: 'expense', statement_key: 'cost_of_sales', source_mapping: 'stock_loss', is_control: false },
  { code: '5400', name_en: 'Processing fees', name_ar: 'رسوم معالجة المدفوعات', type: 'expense', statement_key: 'operating_expenses', source_mapping: 'processing_fee_expense', is_control: false },
];
