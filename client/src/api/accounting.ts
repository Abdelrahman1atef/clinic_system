import api from './client';

export const reminders = ['deposit_tax', 'prior_corrections', 'payer_terms', 'doctor_contracts'] as const;
export type AccountingReminder = typeof reminders[number];
export type StockMethod = 'fifo' | 'moving_average';
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type SourceMappingKey = 'bank' | 'cash_drawer' | 'processor_clearing' | 'patient_receivable' | 'insurer_receivable' | 'unapplied_insurer'
  | 'inventory' | 'recoverable_tax' | 'prepaid_expense' | 'patient_advance' | 'deferred_service' | 'tax_payable' | 'credit_payable'
  | 'supplier_payable' | 'goods_received' | 'payroll_payable' | 'owner_equity' | 'opening_equity' | 'service_revenue'
  | 'operating_expense' | 'payroll_expense' | 'depreciation_expense' | 'accumulated_depreciation' | 'stock_loss'
  | 'processing_fee_expense' | 'unbilled_service';

export interface ChartAccount {
  code: string;
  name_en: string;
  name_ar: string;
  type: AccountType;
  statement_key: string;
  source_mapping?: SourceMappingKey | null;
  is_control: boolean;
}

export interface BookSetup {
  cutover_day: string;
  fiscal_start_month: number;
  stock_method: StockMethod;
  accounts: ChartAccount[];
}

export interface AccountingBook extends Omit<BookSetup, 'accounts'> {
  id: string;
  currency: string;
  minor_digits: number;
  activated_at: string | null;
  pending_reminders: AccountingReminder[];
  accounts: Array<ChartAccount & { id: string; balance_minor: string }>;
}

export const getBook = async () => (await api.get<AccountingBook | null>('/accounting/book', { cache: false })).data;
export interface AccountingChartAccount { id: string; code: string; name_en: string; name_ar: string; type: AccountType; source_mapping: SourceMappingKey | null; allows_posting: boolean; is_control: boolean }
export const listAccountingChartAccounts = async () => (await api.get<AccountingChartAccount[]>('/accounting/accounts', { cache: false })).data;

export interface BankStatement { id: string; account_id: string; statement_ref: string; line_count: number; unmatched_count: number; partial_count: number; matched_count: number; imported_at: string }
export interface BankStatementLine { id: string; account_id: string; line_number: number; transaction_id: string | null; transaction_day: string; amount_minor: string; reference: string | null; description: string | null; status: 'unmatched' | 'partial' | 'matched' | 'review'; matched_minor: string }
export interface BankMatchCandidate { journal_line_id: string; journal_id: string; effective_day: string; debit_minor: string; credit_minor: string; remaining_minor: string; event_kind: string }
export const listBankStatements = async () => (await api.get<BankStatement[]>('/accounting/bank-statements', { cache: false })).data;
export const importBankStatement = async (input: { account_id: string; statement_ref: string; csv: string }) =>
  (await api.post<{ id: string; replayed: boolean; lines: BankStatementLine[] }>('/accounting/bank-statements', input)).data;
export const listBankStatementLines = async (id: string) => (await api.get<BankStatementLine[]>(`/accounting/bank-statements/${id}/lines`, { cache: false })).data;
export const listBankMatchCandidates = async (id: string) => (await api.get<BankMatchCandidate[]>(`/accounting/bank-statement-lines/${id}/candidates`, { cache: false })).data;
export const matchBankStatementLine = async (id: string, allocations: Array<{ journal_line_id: string; amount_minor: string }>) =>
  (await api.post<{ line_id: string; status: string; matched_minor: string; amount_minor: string }>(`/accounting/bank-statement-lines/${id}/matches`, { allocations })).data;
export interface ManualAccountingEntry { id: string; description: string; reason: string; status: 'draft' | 'approved'; effective_day: string; prepared_by: string; approved_by: string | null }
export const listManualAccountingEntries = async () => (await api.get<{ items: ManualAccountingEntry[] }>('/accounting/manual-entries', { cache: false })).data.items;
export const prepareManualAccountingEntry = async (input: { branch_id: string; effective_day: string; description: string; reason: string; lines: Array<{ account_id: string; debit_minor: string; credit_minor: string }> }, key: string) =>
  (await api.post<ManualAccountingEntry>('/accounting/manual-entries', input, { headers: { 'Idempotency-Key': key } })).data;
export const prepareProcessorFee = async (input: { branch_id: string; effective_day: string; processor_account_id: string; fee_account_id: string; amount_minor: string; reference: string; reason: string }, key: string) =>
  (await api.post<ManualAccountingEntry>('/accounting/processor-fees', input, { headers: { 'Idempotency-Key': key } })).data;
export const approveManualAccountingEntry = async (id: string) =>
  (await api.post(`/accounting/manual-entries/${id}/approve`)).data;
export const prepareBook = async (setup: BookSetup) => (await api.post<AccountingBook>('/accounting/book', setup)).data;
export const activateZeroOpening = async (bookId: string) =>
  api.post('/accounting/openings', { bookId, lines: [], items: [] });
export const saveReminders = async (pending_reminders: AccountingReminder[]) =>
  (await api.put<{ pending_reminders: AccountingReminder[] }>('/accounting/book/reminders', { pending_reminders })).data;

export type AccountingStatementKind = 'trial_balance' | 'income_statement' | 'balance_sheet' | 'direct_cash_flow' | 'branch_profitability' | 'receivable_aging' | 'payable_aging' |
  'cost_allocation_detail' | 'service_profitability' | 'doctor_profitability' | 'department_profitability';
export interface PeriodChecklist { period: { id: string; status: string } | null; month_start: string; pending_events: number; review_events: number;
  unbalanced_journals: number; unreconciled_bank_lines: number; unresolved_cash_differences: number; pending_approvals: number;
  /** 079 WP-16 T101-02: balances whose shelves do not add up to them. A count with the rows behind it, because the screen has to name what to place. */
  stock_allocation_differences: number;
  stock_allocation_rows: Array<{ item_id: string; branch_id: string; balance_milli: string; allocated_milli: string; difference_milli: string }>;
  ready: boolean }
export interface AccountingStatement { kind: AccountingStatementKind; from: string | null; through: string;
  rows: Array<Record<string, string | Array<{ dimension_id: string; dimension_name: string; amount_minor: string }>>>; totals: Record<string, string> }
export const getPeriodChecklist = async (monthStart: string) =>
  (await api.get<PeriodChecklist>(`/accounting/periods/checklist?month_start=${monthStart}`, { cache: false })).data;
export const closeAccountingPeriod = async (monthStart: string) =>
  (await api.post('/accounting/periods/close', { month_start: monthStart })).data;
export const reopenAccountingPeriod = async (monthStart: string, reason: string) =>
  (await api.post('/accounting/periods/reopen', { month_start: monthStart, reason })).data;
export const getFinancialStatement = async (kind: AccountingStatementKind, through: string, from?: string) =>
  (await api.get<AccountingStatement>(`/accounting/reports/${kind}`, { params: { through, ...(from ? { from } : {}) }, cache: false })).data;
export const downloadFinancialStatement = async (kind: AccountingStatementKind, through: string, from?: string) =>
  (await api.get<Blob>(`/accounting/reports/${kind}`, { params: { through, ...(from ? { from } : {}), format: 'csv' }, responseType: 'blob', cache: false })).data;

export interface AccountingEvent {
  id: string;
  book_id: string;
  source_kind: string;
  source_id: string;
  event_kind: string;
  source_version: number;
  effective_day: string;
  status: 'pending' | 'review';
  attempt_count: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  last_error_code: string | null;
  captured_at: string;
  branch_id: string | null;
}

export const listAccountingEvents = async (status: 'review' | 'pending' = 'review') =>
  (await api.get<{ items: AccountingEvent[] }>(`/accounting/events?status=${status}`, { cache: false })).data.items;
export const retryAccountingEvent = async (id: string) => api.post(`/accounting/events/${id}/retry`);

export interface PlanAllocation {
  id: string; treatment_plan_id: string; version: number; allocation_method: string; progress_percent: string;
  reason: string; status: string; prepared_by: string | null; approved_by: string | null; created_at: string;
  plan: { plan_number: string; title: string; branch_id: string; patient: { first_name: string; last_name: string; patient_number: string } };
  lines: Array<{ planned_procedure_id: string; amount_minor: string }>;
}
export const listPlanAllocations = async () => (await api.get<{ items: PlanAllocation[] }>('/accounting/allocations', { cache: false })).data.items;
export const preparePlanAllocation = async (planId: string, input: { reason: string; allocation_method: 'relative_standalone' | 'equal'; progress_percent: number }) =>
  (await api.post<PlanAllocation>(`/accounting/treatment-plans/${planId}/allocations`, input)).data;
export const approvePlanAllocation = async (id: string) => api.post(`/accounting/allocations/${id}/approve`);

export interface PatientAdvanceRecord {
  id: string; receipt_number: string; patient_id: string; branch_id: string; amount: string; available: string; applied: string; refunded: string; reversed: string;
  payment_method: string; received_on: string; reference_number: string | null; received_by: string; posting_status: 'pending' | 'posted' | 'review' | 'not_captured'; posting_error_code: string | null;
  patient: { id: string; patient_number: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
  applications: Array<{ id: string; invoice_id: string; invoice_number: string; amount: string; applied_on: string }>;
  refunds: Array<{ id: string; amount: string; reason: string; refunded_on: string }>;
  reversals: Array<{ id: string; amount: string; reason: string; reversed_on: string }>;
}
export const listPatientAdvances = async () => (await api.get<{ items: PatientAdvanceRecord[] }>('/payments/advances?take=100', { cache: false })).data.items;
export const createPatientAdvance = async (patientId: string, input: { amount: string; payment_method: 'cash' | 'card' | 'bank_transfer' | 'other'; reference_number?: string }, key: string) =>
  (await api.post(`/payments/advances/${patientId}`, input, { headers: { 'Idempotency-Key': key } })).data;
export const applyPatientAdvance = async (id: string, input: { invoice_id: string; amount: string }, key: string) =>
  (await api.post(`/payments/advances/${id}/applications`, input, { headers: { 'Idempotency-Key': key } })).data;
export const refundPatientAdvance = async (id: string, input: { amount: string; payment_method: 'cash' | 'card' | 'bank_transfer' | 'other'; reason: string }, key: string) =>
  (await api.post(`/payments/advances/${id}/refunds`, input, { headers: { 'Idempotency-Key': key } })).data;
export const reversePatientAdvance = async (id: string, input: { amount: string; reason: string }, key: string) =>
  (await api.post(`/payments/advances/${id}/reversals`, input, { headers: { 'Idempotency-Key': key } })).data;

export interface PayrollImportLine { provider_id: string; branch_id: string; component_key: string; amount_minor: string }
export interface PayrollRowResult extends PayrollImportLine { id?: string; outcome: string; expected_minor?: string; event_id?: string | null }
export interface PayrollBatch { id: string; batch_key: string; period_start: string; rows: PayrollRowResult[] }
export const listPayrollBatches = async () => (await api.get<PayrollBatch[]>('/accounting/payroll', { cache: false })).data;
export const setPayrollCompensation = async (input: { provider_id: string; effective_from: string; effective_to?: string; component: 'fixed' | 'percentage';
  fixed_minor?: string; rate_basis_points?: number; basis?: 'net_earned' | 'allocated_collections'; reason: string }) => api.post('/accounting/payroll/compensation', input);
export const previewPayroll = async (period_start: string, rows: PayrollImportLine[]) =>
  (await api.post<{ period_start: string; currency: string; rows: PayrollRowResult[] }>('/accounting/payroll/imports/preview', { period_start, rows })).data;
export const applyPayroll = async (period_start: string, rows: PayrollImportLine[], key: string) =>
  (await api.post<PayrollBatch>('/accounting/payroll/imports', { period_start, rows }, { headers: { 'Idempotency-Key': key } })).data;

export interface AccountingSupplier { id: string; code: string; name: string; tax_reference: string | null }
export interface AccountingStockBalance { id: string; branch_id: string; quantity_milli: string; value_minor: string;
  item: { id: string; sku: string; name: string; unit: string }; branch: { id: string; name: string; name_ar: string | null } }
export interface AccountingStockItem { id: string; sku: string; name: string; unit: string }
export interface AccountingStockReceipt { id: string; lines: Array<{ id: string; item_id: string; quantity_milli: string; unit_cost_minor: string }> }
export interface AccountingSupplierBill { id: string; supplier_number: string; total_minor: string; paid_minor: string; credited_minor: string; outstanding_minor: string; due_day: string;
  supplier: { id: string; code: string; name: string }; payments: Array<{ id: string; amount_minor: string; paid_on: string }> }
export const listAccountingSuppliers = async () => (await api.get<{ items: AccountingSupplier[] }>('/accounting/suppliers', { cache: false })).data.items;
export const createAccountingSupplier = async (input: { code: string; name: string; tax_reference?: string }) => api.post('/accounting/suppliers', input);
export const listAccountingStockBalances = async () => (await api.get<{ items: AccountingStockBalance[] }>('/accounting/stock-balances', { cache: false })).data.items;
export const listAccountingStockItems = async () => (await api.get<{ items: AccountingStockItem[] }>('/accounting/stock-items', { cache: false })).data.items;
export const createAccountingStockItem = async (input: { sku: string; name: string; unit: string }) => (await api.post<AccountingStockItem>('/accounting/stock-items', input)).data;
/**
 * #1002: where a receipt's stock came from. `purchase` is the default on the wire, so a caller that names nothing keeps today's
 * meaning - and only a purchase has a supplier and a receipt number, which is why both are optional here rather than required.
 */
export const RECEIPT_SOURCES = ['purchase', 'gift_or_sample', 'return', 'transfer'] as const;
export type ReceiptSource = (typeof RECEIPT_SOURCES)[number];
export const receiveAccountingStock = async (input: { source?: ReceiptSource; supplier_id?: string; branch_id: string; receipt_number?: string;
  received_on: string; lines: Array<{ item_id: string; quantity_milli: string; unit_cost_minor: string }> }, key: string) =>
  (await api.post<AccountingStockReceipt>('/accounting/receipts', input, { headers: { 'Idempotency-Key': key } })).data;
export const createAccountingStockMovement = async (input: { branch_id: string; target_branch_id?: string; movement_kind: 'consumption' | 'transfer' | 'write_down' | 'loss';
  effective_day: string; reason: string; lines: Array<{ item_id: string; quantity_milli: string }> }, key: string) =>
  api.post('/accounting/stock-movements', input, { headers: { 'Idempotency-Key': key } });
/** #990: the receipts still waiting for a supplier bill. The bill step outlives the tab that received the stock, so the
 *  accounting page reads what is outstanding instead of remembering the receipt it just created. */
export interface AccountingPendingReceiptLine { id: string; item_id: string; quantity_milli: string; unit_cost_minor: string; billed_milli: string;
  item: { sku: string; name: string; unit: string } }
/** #1002: a receipt can arrive without a supplier - a sample, a gift, a return - and the server then sends `supplier: null`
 *  with the `source` that says how it arrived. The list has to render that row rather than read `supplier.code` off nothing. */
export type AccountingReceiptSource = 'purchase' | 'gift_or_sample' | 'return' | 'transfer';
export interface AccountingPendingReceipt { id: string; supplier_id: string | null; branch_id: string; receipt_number: string; received_on: string;
  source: AccountingReceiptSource; received_milli: string; billed_milli: string; pending_milli: string;
  supplier: { id: string; code: string; name: string } | null; branch: { id: string; name: string }; lines: AccountingPendingReceiptLine[] }
export const listAccountingPendingReceipts = async () =>
  (await api.get<{ items: AccountingPendingReceipt[]; total: number }>('/accounting/receipts', { cache: false })).data;
export const listAccountingStockMovements = async () => (await api.get<{ items: Array<{ id: string; movement_kind: string; effective_day: string; reason: string; total_minor: string }> }>('/accounting/stock-movements?take=50', { cache: false })).data.items;
export const listAccountingSupplierBills = async () => (await api.get<{ items: AccountingSupplierBill[] }>('/accounting/supplier-bills', { cache: false })).data.items;
export const createAccountingSupplierBill = async (input: { receipt_id: string; supplier_number: string; invoice_day: string; due_day: string; net_minor: string; tax_minor: string;
  lines: Array<{ receipt_line_id: string; quantity_milli: string; net_minor: string; tax_minor: string }> }, key: string) =>
  api.post('/accounting/supplier-bills', input, { headers: { 'Idempotency-Key': key } });
export const payAccountingSupplierBill = async (id: string, input: { amount_minor: string; payment_method: 'bank_transfer'; paid_on: string }, key: string) =>
  api.post(`/accounting/supplier-bills/${id}/payments`, input, { headers: { 'Idempotency-Key': key } });
export interface AccountingContractSchedule { id: string; name: string; mode: string; total_minor: string; start_month: string; end_month: string;
  lines: Array<{ amount_minor: string; posting?: { status: string; error_code: string | null } }> }
export interface AccountingFixedAsset { id: string; asset_number: string; name: string; cost_minor: string; residual_minor: string; acquired_on: string;
  in_service_on: string; useful_months: number; disposed_on: string | null; acquisition_posting?: { status: string; error_code: string | null };
  schedule_lines: Array<{ amount_minor: string; period_start: string; posting?: { status: string; error_code: string | null } }> }
export const listAccountingCostSchedules = async () => (await api.get<{ contracts: AccountingContractSchedule[]; assets: AccountingFixedAsset[] }>('/accounting/cost-schedules', { cache: false })).data;
export const createAccountingContract = async (input: { branch_id: string; name: string; mode: 'prepaid' | 'accrual'; start_month: string; end_month: string;
  total_minor: string; expense_account_id: string; prepayment_account_id?: string; funding_account_id?: string }, key: string) =>
  api.post('/accounting/cost-contracts', input, { headers: { 'Idempotency-Key': key } });
export const createAccountingAsset = async (input: { branch_id: string; asset_number: string; name: string; location?: string; asset_account_id: string; funding_account_id: string;
  cost_minor: string; residual_minor: string; acquired_on: string; in_service_on: string; useful_months: number }, key: string) =>
  api.post('/accounting/fixed-assets', input, { headers: { 'Idempotency-Key': key } });

export type AdjudicationDecision = 'await_appeal' | 'appeal_upheld' | 'transfer_to_patient' | 'credit_loss' | 'reprice_service';
export interface InsurerAdjudication {
  id: string; invoice_id: string; decision: AdjudicationDecision; amount: string; payer_reason: string; contract_reference: string; decided_on: string;
  resolves_adjudication_id: string | null; credit_note_id: string | null; posting_status: 'pending' | 'posted' | 'review' | 'not_captured'; posting_error_code: string | null;
  invoice: { id: string; invoice_number: string; status: string; branch_id: string; patient_balance: string; insurer_balance: string;
    patient: { id: string; patient_number: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
    insurance_company: { id: string; name: string; name_ar: string | null } | null };
  actor: { first_name: string; last_name: string };
  resolutions: Array<{ id: string; decision: AdjudicationDecision; amount: string; payer_reason: string; contract_reference: string; decided_on: string; credit_note_id: string | null; posting_status: 'pending' | 'posted' | 'review' | 'not_captured'; posting_error_code: string | null }>;
}
export const listInsurerAdjudications = async () => (await api.get<{ items: InsurerAdjudication[] }>('/insurer-payments/adjudications', { cache: false })).data.items;
export const resolveAppeal = async (invoiceId: string, input: { resolves_adjudication_id: string; decision: Exclude<AdjudicationDecision, 'await_appeal'>; amount: string; payer_reason: string; contract_reference: string; invoice_item_id?: string }, key: string) =>
  (await api.post(`/insurer-payments/adjudications/${invoiceId}`, input, { headers: { 'Idempotency-Key': key } })).data;
export const recordInsurerDecision = async (invoiceId: string, input: { decision: Exclude<AdjudicationDecision, 'appeal_upheld'>; amount: string; payer_reason: string; contract_reference: string; invoice_item_id?: string }, key: string) =>
  (await api.post<InsurerAdjudication>(`/insurer-payments/adjudications/${invoiceId}`, input, { headers: { 'Idempotency-Key': key } })).data;

/** 079 (#136): the cost allocations the monthly close counts. A draft is a queue item with no screen until this one. */
export type CostAllocationDimension = 'branch' | 'department' | 'service' | 'doctor';

export interface CostAllocationLine {
  id: string;
  line_number: number;
  dimension: CostAllocationDimension;
  dimension_id: string;
  label_en: string;
  label_ar: string;
  weight: string;
  amount_minor: string;
}

export interface CostAllocation {
  id: string;
  status: 'draft' | 'approved';
  reason: string;
  source_effective_day: string;
  source_amount_minor: string;
  source_branch_id: string;
  lines: CostAllocationLine[];
  source_line: {
    id: string;
    effective_day: string;
    branch_id: string;
    account: { code: string; name_en: string; name_ar: string };
    source: { id: string; source_kind: string; source_id: string; event_kind: string } | null;
  };
}

export const getCostAllocations = async () => (await api.get<{ items: CostAllocation[] }>('/accounting/cost-allocations', { cache: false })).data.items;

export const approveCostAllocation = async (id: string) => (await api.post<CostAllocation>(`/accounting/cost-allocations/${id}/approve`, {})).data;
